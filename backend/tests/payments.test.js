import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import { createApp } from '../src/app.js';
import { getConfig } from '../src/config.js';

function createMockRazorpayServer(state) {
  return http.createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
    });
    req.on('end', () => {
      res.setHeader('Content-Type', 'application/json');

      if (req.method === 'POST' && req.url === '/orders') {
        const body = JSON.parse(raw || '{}');
        const order = {
          id: `order_rzp_${++state.orderSeq}`,
          entity: 'order',
          amount: body.amount,
          currency: body.currency || 'INR',
          receipt: body.receipt,
          status: 'created',
          notes: body.notes || {}
        };
        state.orders.set(order.id, order);
        res.statusCode = 200;
        res.end(JSON.stringify(order));
        return;
      }

      if (req.method === 'POST' && req.url === '/payments/qr_codes') {
        const body = JSON.parse(raw || '{}');
        const qr = {
          id: `qr_rzp_${++state.orderSeq}`,
          entity: 'qr_code',
          payment_amount: body.payment_amount,
          close_by: body.close_by,
          image_url: `https://rzp.io/i/mock_${state.orderSeq}.png`,
          notes: body.notes || {}
        };
        res.statusCode = 200;
        res.end(JSON.stringify(qr));
        return;
      }

      const qrPaymentsMatch = req.url?.match(/^\/payments\/qr_codes\/([^/]+)\/payments$/);
      if (req.method === 'GET' && qrPaymentsMatch) {
        res.statusCode = 200;
        res.end(JSON.stringify({ entity: 'collection', count: 0, items: [] }));
        return;
      }

      const paymentMatch = req.url?.match(/^\/payments\/([^/]+)$/);
      if (req.method === 'GET' && paymentMatch) {
        const payment = state.payments.get(paymentMatch[1]);
        if (!payment) {
          res.statusCode = 404;
          res.end(JSON.stringify({ error: { description: 'Payment not found' } }));
          return;
        }
        res.statusCode = 200;
        res.end(JSON.stringify(payment));
        return;
      }

      const orderPaymentsMatch = req.url?.match(/^\/orders\/([^/]+)\/payments$/);
      if (req.method === 'GET' && orderPaymentsMatch) {
        const list = Array.from(state.payments.values()).filter(
          (p) => p.order_id === orderPaymentsMatch[1]
        );
        res.statusCode = 200;
        res.end(JSON.stringify({ entity: 'collection', count: list.length, items: list }));
        return;
      }

      res.statusCode = 404;
      res.end(JSON.stringify({ error: { description: 'Not found' } }));
    });
  });
}

function createMockFirestore() {
  const products = new Map([
    ['prod_1', { id: 'prod_1', title: 'Terracotta Carafe', price: 649, imageUrl: 'https://example.com/1.jpg' }],
    ['prod_2', { id: 'prod_2', title: 'Moonj Basket', price: 899, imageUrl: 'https://example.com/2.jpg' }]
  ]);
  const orders = new Map();

  return {
    products,
    orders,
    async getProduct(id) {
      return products.get(id) || null;
    },
    async getOrder(id) {
      return orders.get(id) || null;
    },
    async patchOrder(id, patch) {
      const existing = orders.get(id) || {};
      orders.set(id, { ...existing, ...patch });
      return true;
    }
  };
}

function signCheckout(orderId, paymentId, secret) {
  return crypto.createHmac('sha256', secret).update(`${orderId}|${paymentId}`).digest('hex');
}

function signWebhook(rawBody, secret) {
  return crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
}

test('example webhook secret placeholder is treated as unconfigured', () => {
  const config = getConfig({
    razorpayWebhookSecret: 'your_razorpay_webhook_secret_here'
  });
  assert.equal(config.razorpayWebhookSecret, '');
});

async function startTestHarness() {
  const rzpState = {
    orderSeq: 0,
    orders: new Map(),
    payments: new Map()
  };
  const rzpServer = createMockRazorpayServer(rzpState);
  await new Promise((resolve) => rzpServer.listen(0, '127.0.0.1', resolve));
  const rzpPort = rzpServer.address().port;

  const keySecret = 'test_secret_123456';
  const webhookSecret = 'test_webhook_secret_789';
  const firestore = createMockFirestore();

  const config = getConfig({
    nodeEnv: 'test',
    razorpayKeyId: 'rzp_test_mock_key',
    razorpayKeySecret: keySecret,
    razorpayWebhookSecret: webhookSecret,
    razorpayApiBaseUrl: `http://127.0.0.1:${rzpPort}`,
    allowedOrigins: ['http://localhost:3000']
  });

  const app = createApp({ config, firestore });
  const apiServer = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const apiBase = `http://127.0.0.1:${apiServer.address().port}`;

  return {
    apiBase,
    rzpState,
    firestore,
    keySecret,
    webhookSecret,
    async close() {
      await new Promise((r) => apiServer.close(r));
      await new Promise((r) => rzpServer.close(r));
    }
  };
}

test('Razorpay UPI payment flow: create-order, verify, failure, status reconciliation, webhook', async (t) => {
  const h = await startTestHarness();
  t.after(() => h.close());

  // 1. Health check
  const healthRes = await fetch(`${h.apiBase}/api/health`);
  assert.equal(healthRes.status, 200);
  const health = await healthRes.json();
  assert.equal(health.ok, true);
  assert.equal(health.mode, 'test');
  assert.equal(health.razorpayConfigured, true);
  assert.equal(health.webhookConfigured, true);

  // 2. Dynamic order creation using authoritative server price (prod_1 = ₹649 * 2 + ₹50 tip = ₹1348)
  const createRes = await fetch(`${h.apiBase}/api/payments/create-order`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      orderId: 'order_test_1',
      productId: 'prod_1',
      productTitle: 'Tampered Title',
      productPrice: 1, // Attempted price tampering should be ignored because prod_1 is in Firestore
      quantity: 2,
      artisanTip: 50,
      buyerName: 'Ananya',
      buyerEmail: 'ananya@example.com',
      buyerPhone: '9876543210',
      buyerAddress: 'Jaipur'
    })
  });
  assert.equal(createRes.status, 201);
  const created = await createRes.json();
  assert.equal(created.ok, true);
  assert.equal(created.amountInInr, 1348);
  assert.equal(created.amount, 134800);
  assert.equal(created.currency, 'INR');
  assert.equal(created.keyId, 'rzp_test_mock_key');
  assert.equal(h.firestore.orders.get('order_test_1')?.paymentStatus, 'Pending');

  // 3. Invalid signature is rejected
  const badVerifyRes = await fetch(`${h.apiBase}/api/payments/verify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      orderId: 'order_test_1',
      razorpay_order_id: created.razorpayOrderId,
      razorpay_payment_id: 'pay_test_1',
      razorpay_signature: 'deadbeef'.repeat(8)
    })
  });
  assert.equal(badVerifyRes.status, 400);
  const badVerify = await badVerifyRes.json();
  assert.equal(badVerify.verified, false);
  assert.equal(badVerify.paymentStatus, 'Failed');

  // 4. Valid signature + captured UPI payment succeeds
  h.rzpState.payments.set('pay_test_1', {
    id: 'pay_test_1',
    order_id: created.razorpayOrderId,
    amount: 134800,
    currency: 'INR',
    status: 'captured',
    method: 'upi'
  });

  const validSig = signCheckout(created.razorpayOrderId, 'pay_test_1', h.keySecret);
  const verifyRes = await fetch(`${h.apiBase}/api/payments/verify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      orderId: 'order_test_1',
      razorpay_order_id: created.razorpayOrderId,
      razorpay_payment_id: 'pay_test_1',
      razorpay_signature: validSig
    })
  });
  assert.equal(verifyRes.status, 200);
  const verified = await verifyRes.json();
  assert.equal(verified.verified, true);
  assert.equal(verified.paymentStatus, 'Paid');
  assert.equal(verified.method, 'upi');
  assert.equal(h.firestore.orders.get('order_test_1')?.paymentStatus, 'Paid');

  // 5. Failed event cannot overwrite already Paid order
  const failPaidRes = await fetch(`${h.apiBase}/api/payments/failed`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      orderId: 'order_test_1',
      razorpayOrderId: created.razorpayOrderId,
      errorDescription: 'Late failure signal'
    })
  });
  assert.equal(failPaidRes.status, 200);
  const failPaid = await failPaidRes.json();
  assert.equal(failPaid.paymentStatus, 'Paid');

  // 6. Status reconciliation picks up captured UPI payment asynchronously
  const pendingCreateRes = await fetch(`${h.apiBase}/api/payments/create-order`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      orderId: 'order_test_2',
      productId: 'prod_2',
      quantity: 1,
      buyerName: 'Vikram',
      buyerEmail: 'vikram@example.com'
    })
  });
  const pendingCreated = await pendingCreateRes.json();
  assert.equal(pendingCreated.amountInInr, 899);

  h.rzpState.payments.set('pay_test_2', {
    id: 'pay_test_2',
    order_id: pendingCreated.razorpayOrderId,
    amount: 89900,
    currency: 'INR',
    status: 'captured',
    method: 'upi'
  });

  const statusRes = await fetch(`${h.apiBase}/api/payments/status/order_test_2`);
  assert.equal(statusRes.status, 200);
  const statusData = await statusRes.json();
  assert.equal(statusData.paymentStatus, 'Paid');
  assert.equal(statusData.razorpayPaymentId, 'pay_test_2');

  // 7. Webhook verification (invalid signature rejected, valid payment.failed & payment.captured processed)
  const webhookOrderRes = await fetch(`${h.apiBase}/api/payments/create-order`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      orderId: 'order_test_3',
      productId: 'prod_1',
      quantity: 1,
      buyerName: 'Rhea',
      buyerEmail: 'rhea@example.com'
    })
  });
  const webhookCreated = await webhookOrderRes.json();

  const failedWebhookBody = JSON.stringify({
    event: 'payment.failed',
    payload: {
      payment: {
        entity: {
          id: 'pay_test_3_fail',
          order_id: webhookCreated.razorpayOrderId,
          method: 'upi',
          error_description: 'UPI collect expired',
          notes: { hunarOrderId: 'order_test_3' }
        }
      }
    }
  });

  const invalidWebhookRes = await fetch(`${h.apiBase}/api/payments/webhook`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-razorpay-signature': '00'.repeat(32)
    },
    body: failedWebhookBody
  });
  assert.equal(invalidWebhookRes.status, 400);

  const validFailSig = signWebhook(failedWebhookBody, h.webhookSecret);
  const failWebhookRes = await fetch(`${h.apiBase}/api/payments/webhook`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-razorpay-signature': validFailSig,
      'x-razorpay-event-id': 'evt_fail_1'
    },
    body: failedWebhookBody
  });
  assert.equal(failWebhookRes.status, 200);
  assert.equal(h.firestore.orders.get('order_test_3')?.paymentStatus, 'Failed');
  assert.equal(h.firestore.orders.get('order_test_3')?.paymentError, 'UPI collect expired');

  // Duplicate event id is handled idempotently
  const dupRes = await fetch(`${h.apiBase}/api/payments/webhook`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-razorpay-signature': validFailSig,
      'x-razorpay-event-id': 'evt_fail_1'
    },
    body: failedWebhookBody
  });
  const dupData = await dupRes.json();
  assert.equal(dupData.duplicate, true);

  // Subsequent payment.captured webhook flips order to Paid
  const capturedBody = JSON.stringify({
    event: 'payment.captured',
    payload: {
      payment: {
        entity: {
          id: 'pay_test_3_ok',
          order_id: webhookCreated.razorpayOrderId,
          method: 'upi',
          notes: { hunarOrderId: 'order_test_3' }
        }
      }
    }
  });
  const capturedRes = await fetch(`${h.apiBase}/api/payments/webhook`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-razorpay-signature': signWebhook(capturedBody, h.webhookSecret),
      'x-razorpay-event-id': 'evt_ok_1'
    },
    body: capturedBody
  });
  assert.equal(capturedRes.status, 200);
  assert.equal(h.firestore.orders.get('order_test_3')?.paymentStatus, 'Paid');
});

test('Coupons, Razorpay QR generation, and Cash on Delivery flow', async (t) => {
  const h = await startTestHarness();
  t.after(() => h.close());

  // 1. Validate coupon ARTISAN50 on subtotal 649 -> ₹50 off
  const couponRes = await fetch(`${h.apiBase}/api/payments/validate-coupon`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ couponCode: 'ARTISAN50', subtotal: 649 })
  });
  assert.equal(couponRes.status, 200);
  const couponData = await couponRes.json();
  assert.equal(couponData.discount, 50);

  // 2. Create order with coupon + QR code requested (649 - 50 = 599)
  const qrOrderRes = await fetch(`${h.apiBase}/api/payments/create-order`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      orderId: 'order_qr_1',
      productId: 'prod_1',
      quantity: 1,
      couponCode: 'ARTISAN50',
      includeQr: true,
      buyerName: 'Meera',
      buyerEmail: 'meera@example.com'
    })
  });
  assert.equal(qrOrderRes.status, 201);
  const qrOrder = await qrOrderRes.json();
  assert.equal(qrOrder.amountInInr, 599);
  assert.equal(qrOrder.discountAmount, 50);
  assert.ok(qrOrder.qrCode?.imageUrl);

  // 3. qr_code.credited webhook marks order Paid
  const qrWebhookBody = JSON.stringify({
    event: 'qr_code.credited',
    payload: {
      payment: {
        entity: {
          id: 'pay_qr_1',
          method: 'upi',
          notes: { hunarOrderId: 'order_qr_1' }
        }
      },
      qr_code: {
        entity: {
          id: qrOrder.qrCode.id,
          notes: { hunarOrderId: 'order_qr_1' }
        }
      }
    }
  });
  const qrWebhookRes = await fetch(`${h.apiBase}/api/payments/webhook`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-razorpay-signature': signWebhook(qrWebhookBody, h.webhookSecret),
      'x-razorpay-event-id': 'evt_qr_1'
    },
    body: qrWebhookBody
  });
  assert.equal(qrWebhookRes.status, 200);
  assert.equal(h.firestore.orders.get('order_qr_1')?.paymentStatus, 'Paid');

  // 4. Cash on Delivery order placement
  const codRes = await fetch(`${h.apiBase}/api/payments/cod`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      orderId: 'order_cod_1',
      productId: 'prod_2',
      quantity: 1,
      couponCode: 'HUNAR5',
      buyerName: 'Kiran',
      buyerEmail: 'kiran@example.com',
      buyerPhone: '9876543210',
      buyerAddress: 'Lucknow'
    })
  });
  assert.equal(codRes.status, 201);
  const codData = await codRes.json();
  assert.equal(codData.paymentMethod, 'cod');
  assert.equal(codData.paymentStatus, 'Pending');
  assert.equal(codData.discountAmount, 45);
  assert.equal(codData.amountInInr, 854);
});
