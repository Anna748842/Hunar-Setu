import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { getConfig } from './config.js';
import {
  createRazorpayClient,
  verifyCheckoutSignature,
  verifyWebhookSignature
} from './razorpayClient.js';
import { createFirestoreSync } from './firestoreSync.js';
import { createOrderStore } from './orderStore.js';

function mapRazorpayStatus(rzpStatus) {
  if (rzpStatus === 'captured' || rzpStatus === 'authorized') return 'Paid';
  if (rzpStatus === 'created') return 'Pending';
  if (rzpStatus === 'failed') return 'Failed';
  return 'Pending';
}

const VALID_COUPONS = {
  HUNAR5: {
    code: 'HUNAR5',
    label: '5% Artisan Direct Offer (up to ₹200)',
    type: 'percent',
    value: 5,
    maxDiscount: 200,
    minSubtotal: 100
  },
  ARTISAN50: {
    code: 'ARTISAN50',
    label: '₹50 Off on orders ₹500+',
    type: 'flat',
    value: 50,
    maxDiscount: 50,
    minSubtotal: 500
  },
  FIRST10: {
    code: 'FIRST10',
    label: '10% Welcome Offer (up to ₹300)',
    type: 'percent',
    value: 10,
    maxDiscount: 300,
    minSubtotal: 250
  }
};

function computeCouponDiscount(subtotal, rawCode) {
  const code = String(rawCode || '')
    .trim()
    .toUpperCase();
  if (!code) {
    return { valid: true, couponCode: '', discount: 0, label: '' };
  }
  const rule = VALID_COUPONS[code];
  if (!rule) {
    return { valid: false, couponCode: code, discount: 0, error: `Invalid coupon code "${code}".` };
  }
  if (subtotal < rule.minSubtotal) {
    return {
      valid: false,
      couponCode: code,
      discount: 0,
      error: `Coupon "${code}" requires a minimum order of ₹${rule.minSubtotal}.`
    };
  }
  const rawDiscount =
    rule.type === 'percent' ? Math.round((subtotal * rule.value) / 100) : rule.value;
  const discount = Math.min(rawDiscount, rule.maxDiscount, Math.max(0, subtotal - 1));
  return { valid: true, couponCode: code, discount, label: rule.label };
}

export function createApp(deps = {}) {
  const config = deps.config || getConfig();
  const razorpay =
    deps.razorpay ||
    createRazorpayClient({
      keyId: config.razorpayKeyId,
      keySecret: config.razorpayKeySecret,
      apiBaseUrl: config.razorpayApiBaseUrl
    });
  const firestore = deps.firestore || createFirestoreSync(config);
  const store = deps.store || createOrderStore();

  const app = express();
  app.set('trust proxy', 1);

  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' }
    })
  );

  app.use(
    cors({
      origin(origin, callback) {
        if (!origin) return callback(null, true);
        const normalized = origin.trim().toLowerCase().replace(/\/+$/, '');
        if (
          config.allowedOrigins.includes('*') ||
          config.allowedOrigins.includes(normalized) ||
          (config.nodeEnv !== 'production' &&
            /^https?:\/\/(localhost|127\.0\.0\.1|192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)(:\d+)?$/i.test(
              normalized
            ))
        ) {
          return callback(null, true);
        }
        return callback(new Error(`Origin ${origin} is not allowed by CORS policy.`));
      },
      methods: ['GET', 'POST', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization', 'x-razorpay-signature']
    })
  );

  // Webhook MUST receive raw Buffer body before express.json() parses the stream.
  app.post(
    '/api/payments/webhook',
    express.raw({ type: 'application/json', limit: '1mb' }),
    async (req, res) => {
      try {
        if (!config.razorpayWebhookSecret) {
          return res.status(503).json({
            ok: false,
            error: 'RAZORPAY_WEBHOOK_SECRET is not configured on the server.'
          });
        }

        const signature = req.get('x-razorpay-signature');
        const eventId = req.get('x-razorpay-event-id');
        const rawBody = Buffer.isBuffer(req.body)
          ? req.body
          : Buffer.from(typeof req.body === 'string' ? req.body : JSON.stringify(req.body || {}));

        const valid = verifyWebhookSignature({
          rawBody,
          signature,
          webhookSecret: config.razorpayWebhookSecret
        });

        if (!valid) {
          return res.status(400).json({ ok: false, error: 'Invalid webhook signature' });
        }

        if (eventId && store.hasProcessedWebhookEvent(eventId)) {
          return res.status(200).json({ ok: true, duplicate: true });
        }

        const payload = JSON.parse(rawBody.toString('utf8'));
        const eventType = payload?.event || '';
        const paymentEntity = payload?.payload?.payment?.entity || null;
        const orderEntity = payload?.payload?.order?.entity || null;
        const qrEntity = payload?.payload?.qr_code?.entity || null;

        const razorpayOrderId = paymentEntity?.order_id || orderEntity?.id || '';
        const razorpayPaymentId = paymentEntity?.id || '';
        const notes = paymentEntity?.notes || orderEntity?.notes || qrEntity?.notes || {};
        const existingOrder = razorpayOrderId
          ? store.getOrderByRazorpayOrderId(razorpayOrderId)
          : null;
        const hunarOrderId = notes?.hunarOrderId || existingOrder?.orderId || '';

        if (hunarOrderId) {
          let nextStatus = null;
          let paymentError = '';

          if (
            eventType === 'payment.captured' ||
            eventType === 'payment.authorized' ||
            eventType === 'order.paid' ||
            eventType === 'qr_code.credited'
          ) {
            nextStatus = 'Paid';
          } else if (eventType === 'payment.failed') {
            const current = store.getOrder(hunarOrderId);
            if (current?.paymentStatus !== 'Paid') {
              nextStatus = 'Failed';
              paymentError =
                paymentEntity?.error_description ||
                paymentEntity?.error_reason ||
                'Payment failed at UPI provider';
            }
          }

          if (nextStatus) {
            const patch = {
              paymentStatus: nextStatus,
              razorpayOrderId: razorpayOrderId || existingOrder?.razorpayOrderId || '',
              razorpayPaymentId: razorpayPaymentId || existingOrder?.razorpayPaymentId || '',
              paymentMethod: paymentEntity?.method || existingOrder?.paymentMethod || 'upi',
              paymentError
            };
            store.saveOrder({ orderId: hunarOrderId, ...patch });
            await firestore.patchOrder(hunarOrderId, patch);
          }
        }

        if (eventId) {
          store.markWebhookEventProcessed(eventId);
        }

        return res.status(200).json({ ok: true, event: eventType, processed: Boolean(hunarOrderId) });
      } catch (err) {
        console.error('[webhook] Error processing webhook:', err);
        return res.status(500).json({ ok: false, error: 'Webhook processing failed' });
      }
    }
  );

  app.use(express.json({ limit: '256kb' }));

  const paymentLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 120,
    standardHeaders: true,
    legacyHeaders: false
  });
  app.use('/api/payments', paymentLimiter);

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'hunar-setu-payment-backend',
      mode: !config.isConfigured ? 'unconfigured' : config.isTestMode ? 'test' : 'live',
      razorpayConfigured: config.isConfigured,
      webhookConfigured: Boolean(config.razorpayWebhookSecret)
    });
  });

  app.post('/api/payments/validate-coupon', (req, res) => {
    const { couponCode, subtotal } = req.body || {};
    const numericSubtotal = Number(subtotal || 0);
    if (!Number.isFinite(numericSubtotal) || numericSubtotal <= 0) {
      return res.status(400).json({ ok: false, error: 'Valid subtotal is required.' });
    }
    const result = computeCouponDiscount(numericSubtotal, couponCode);
    if (!result.valid) {
      return res.status(400).json({ ok: false, error: result.error });
    }
    return res.json({
      ok: true,
      couponCode: result.couponCode,
      discount: result.discount,
      label: result.label
    });
  });

  app.post('/api/payments/create-order', async (req, res) => {
    try {
      const {
        orderId,
        productId,
        productTitle,
        productPrice,
        productImage,
        quantity = 1,
        artisanTip = 0,
        couponCode = '',
        includeQr = false,
        customAmount,
        buyerName,
        buyerEmail,
        buyerPhone,
        buyerAddress
      } = req.body || {};

      const parsedQty = Number(quantity);
      const parsedTip = Number(artisanTip || 0);

      if (!Number.isInteger(parsedQty) || parsedQty < 1 || parsedQty > 500) {
        return res.status(400).json({ ok: false, error: 'Quantity must be an integer between 1 and 500.' });
      }
      if (!Number.isFinite(parsedTip) || parsedTip < 0 || parsedTip > 50000) {
        return res.status(400).json({ ok: false, error: 'Artisan support tip must be between ₹0 and ₹50,000.' });
      }
      if (!buyerName || !String(buyerName).trim()) {
        return res.status(400).json({ ok: false, error: 'Buyer name is required.' });
      }
      if (!buyerEmail || !String(buyerEmail).includes('@')) {
        return res.status(400).json({ ok: false, error: 'Valid buyer email is required.' });
      }

      // Compute authoritative amount on the server
      let unitPrice = 0;
      let resolvedTitle = String(productTitle || 'Hunar-Setu Artisan Order').trim();
      let resolvedImage = String(productImage || '').trim();

      if (productId && productId !== 'custom') {
        const cloudProduct = await firestore.getProduct(String(productId));
        if (cloudProduct && Number(cloudProduct.price) > 0) {
          unitPrice = Number(cloudProduct.price);
          resolvedTitle = cloudProduct.title || resolvedTitle;
          resolvedImage = cloudProduct.imageUrl || resolvedImage;
        } else if (Number(productPrice) > 0) {
          unitPrice = Number(productPrice);
        }
      } else if (Number(customAmount) > 0) {
        unitPrice = Number(customAmount) / parsedQty;
      } else if (Number(productPrice) > 0) {
        unitPrice = Number(productPrice);
      }

      const subtotalInr = Math.round(unitPrice * parsedQty * 100) / 100;
      const couponResult = computeCouponDiscount(subtotalInr, couponCode);
      if (!couponResult.valid) {
        return res.status(400).json({ ok: false, error: couponResult.error });
      }

      const amountInInr =
        Math.round((subtotalInr + parsedTip - couponResult.discount) * 100) / 100;
      if (!Number.isFinite(amountInInr) || amountInInr < 1 || amountInInr > 500000) {
        return res.status(400).json({
          ok: false,
          error: 'Order amount must be between ₹1 and ₹5,00,000.'
        });
      }

      const amountInPaise = Math.round(amountInInr * 100);
      const hunarOrderId =
        orderId && /^order_[a-zA-Z0-9_-]{3,40}$/.test(String(orderId))
          ? String(orderId)
          : `order_${Date.now()}`;
      const orderDate = new Date().toISOString();

      const rzpOrder = await razorpay.createOrder({
        amountInPaise,
        currency: 'INR',
        receipt: hunarOrderId.slice(0, 40),
        notes: {
          hunarOrderId,
          productId: String(productId || 'custom'),
          productTitle: resolvedTitle.slice(0, 120),
          quantity: String(parsedQty),
          artisanTip: String(parsedTip),
          couponCode: couponResult.couponCode,
          couponDiscount: String(couponResult.discount),
          buyerEmail: String(buyerEmail).trim(),
          buyerName: String(buyerName).trim()
        }
      });

      // Optionally generate a real Razorpay single-use UPI QR code if supported by merchant account
      let qrCode = null;
      if (includeQr) {
        const closeBy = Math.floor(Date.now() / 1000) + 300;
        try {
          const qrRes = await razorpay.createUpiQrCode({
            amountInPaise,
            name: 'Hunar-Setu',
            description: `${parsedQty}x ${resolvedTitle}`,
            closeBy,
            notes: {
              hunarOrderId,
              razorpayOrderId: rzpOrder.id
            }
          });
          if (qrRes?.id && qrRes?.image_url) {
            qrCode = {
              id: qrRes.id,
              imageUrl: qrRes.image_url,
              closeBy: qrRes.close_by || closeBy
            };
          }
        } catch (qrErr) {
          // Many test accounts do not have QR API enabled; fallback cleanly to Standard Checkout QR
          console.info('[create-order] Inline QR API unavailable, using Standard Checkout:', qrErr.message);
        }
      }

      const orderRecord = {
        id: hunarOrderId,
        orderId: hunarOrderId,
        productId: String(productId || 'custom'),
        productTitle: resolvedTitle,
        productImage: resolvedImage,
        productPrice: unitPrice,
        quantity: parsedQty,
        artisanTip: parsedTip,
        couponCode: couponResult.couponCode,
        discountAmount: couponResult.discount,
        totalAmount: amountInInr,
        amountInPaise,
        currency: rzpOrder.currency || 'INR',
        buyerEmail: String(buyerEmail).trim(),
        buyerName: String(buyerName).trim(),
        buyerPhone: String(buyerPhone || '').trim(),
        buyerAddress: String(buyerAddress || '').trim(),
        paymentStatus: 'Pending',
        productionStatus: 'Unassigned',
        razorpayOrderId: rzpOrder.id,
        razorpayQrId: qrCode?.id || '',
        paymentMethod: 'upi',
        orderDate
      };

      store.saveOrder(orderRecord);
      await firestore.patchOrder(hunarOrderId, {
        id: hunarOrderId,
        productId: orderRecord.productId,
        productTitle: orderRecord.productTitle,
        productImage: orderRecord.productImage,
        productPrice: orderRecord.productPrice,
        quantity: orderRecord.quantity,
        artisanTip: orderRecord.artisanTip,
        couponCode: orderRecord.couponCode,
        discountAmount: orderRecord.discountAmount,
        totalAmount: orderRecord.totalAmount,
        buyerEmail: orderRecord.buyerEmail,
        buyerName: orderRecord.buyerName,
        buyerPhone: orderRecord.buyerPhone,
        buyerAddress: orderRecord.buyerAddress,
        paymentStatus: 'Pending',
        productionStatus: 'Unassigned',
        razorpayOrderId: rzpOrder.id,
        orderDate
      });

      return res.status(201).json({
        ok: true,
        orderId: hunarOrderId,
        razorpayOrderId: rzpOrder.id,
        amount: rzpOrder.amount,
        amountInInr,
        discountAmount: couponResult.discount,
        couponCode: couponResult.couponCode,
        currency: rzpOrder.currency || 'INR',
        keyId: config.razorpayKeyId,
        mode: config.isTestMode ? 'test' : 'live',
        qrCode,
        orderDate
      });
    } catch (err) {
      const statusCode = err.statusCode || 500;
      console.error('[create-order] Error:', err.message);
      return res.status(statusCode).json({
        ok: false,
        error: err.message || 'Unable to create Razorpay payment order.'
      });
    }
  });

  app.post('/api/payments/cod', async (req, res) => {
    try {
      const {
        orderId,
        productId,
        productTitle,
        productPrice,
        productImage,
        quantity = 1,
        artisanTip = 0,
        couponCode = '',
        buyerName,
        buyerEmail,
        buyerPhone,
        buyerAddress
      } = req.body || {};

      const parsedQty = Number(quantity);
      const parsedTip = Number(artisanTip || 0);
      if (!Number.isInteger(parsedQty) || parsedQty < 1 || parsedQty > 500) {
        return res.status(400).json({ ok: false, error: 'Quantity must be an integer between 1 and 500.' });
      }
      if (!buyerName || !String(buyerName).trim()) {
        return res.status(400).json({ ok: false, error: 'Buyer name is required.' });
      }
      if (!buyerEmail || !String(buyerEmail).includes('@')) {
        return res.status(400).json({ ok: false, error: 'Valid buyer email is required.' });
      }

      let unitPrice = Number(productPrice || 0);
      let resolvedTitle = String(productTitle || 'Hunar-Setu Artisan Order').trim();
      let resolvedImage = String(productImage || '').trim();
      if (productId && productId !== 'custom') {
        const cloudProduct = await firestore.getProduct(String(productId));
        if (cloudProduct && Number(cloudProduct.price) > 0) {
          unitPrice = Number(cloudProduct.price);
          resolvedTitle = cloudProduct.title || resolvedTitle;
          resolvedImage = cloudProduct.imageUrl || resolvedImage;
        }
      }

      const subtotalInr = Math.round(unitPrice * parsedQty * 100) / 100;
      const couponResult = computeCouponDiscount(subtotalInr, couponCode);
      if (!couponResult.valid) {
        return res.status(400).json({ ok: false, error: couponResult.error });
      }

      const amountInInr = Math.round((subtotalInr + parsedTip - couponResult.discount) * 100) / 100;
      if (!Number.isFinite(amountInInr) || amountInInr < 1) {
        return res.status(400).json({ ok: false, error: 'Invalid order total.' });
      }

      const hunarOrderId =
        orderId && /^order_[a-zA-Z0-9_-]{3,40}$/.test(String(orderId))
          ? String(orderId)
          : `order_${Date.now()}`;
      const orderDate = new Date().toISOString();

      const orderRecord = {
        id: hunarOrderId,
        orderId: hunarOrderId,
        productId: String(productId || 'custom'),
        productTitle: resolvedTitle,
        productImage: resolvedImage,
        productPrice: unitPrice,
        quantity: parsedQty,
        artisanTip: parsedTip,
        couponCode: couponResult.couponCode,
        discountAmount: couponResult.discount,
        totalAmount: amountInInr,
        buyerEmail: String(buyerEmail).trim(),
        buyerName: String(buyerName).trim(),
        buyerPhone: String(buyerPhone || '').trim(),
        buyerAddress: String(buyerAddress || '').trim(),
        paymentStatus: 'Pending',
        paymentMethod: 'cod',
        productionStatus: 'Unassigned',
        orderDate
      };

      store.saveOrder(orderRecord);
      await firestore.patchOrder(hunarOrderId, orderRecord);

      return res.status(201).json({
        ok: true,
        orderId: hunarOrderId,
        amountInInr,
        discountAmount: couponResult.discount,
        couponCode: couponResult.couponCode,
        paymentStatus: 'Pending',
        paymentMethod: 'cod',
        orderDate
      });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err.message });
    }
  });

  app.post('/api/payments/verify', async (req, res) => {
    try {
      const {
        orderId,
        razorpay_order_id: razorpayOrderId,
        razorpay_payment_id: razorpayPaymentId,
        razorpay_signature: razorpaySignature
      } = req.body || {};

      if (!razorpayOrderId || !razorpayPaymentId || !razorpaySignature) {
        return res.status(400).json({
          ok: false,
          verified: false,
          paymentStatus: 'Failed',
          error: 'Missing Razorpay payment verification parameters.'
        });
      }

      const validSignature = verifyCheckoutSignature({
        razorpayOrderId,
        razorpayPaymentId,
        razorpaySignature,
        keySecret: config.razorpayKeySecret
      });

      const resolvedOrderId =
        orderId || store.getOrderByRazorpayOrderId(razorpayOrderId)?.orderId || '';

      if (!validSignature) {
        if (resolvedOrderId) {
          const patch = {
            paymentStatus: 'Failed',
            razorpayOrderId,
            razorpayPaymentId,
            paymentError: 'Signature verification failed'
          };
          store.saveOrder({ orderId: resolvedOrderId, ...patch });
          await firestore.patchOrder(resolvedOrderId, patch);
        }
        return res.status(400).json({
          ok: false,
          verified: false,
          paymentStatus: 'Failed',
          error: 'Payment signature verification failed.'
        });
      }

      // Cross-check payment state and amount directly with Razorpay
      const payment = await razorpay.fetchPayment(razorpayPaymentId);
      if (payment.order_id && payment.order_id !== razorpayOrderId) {
        return res.status(400).json({
          ok: false,
          verified: false,
          paymentStatus: 'Failed',
          error: 'Payment order ID mismatch.'
        });
      }

      const storedOrder = resolvedOrderId ? store.getOrder(resolvedOrderId) : null;
      if (
        storedOrder?.amountInPaise &&
        Number(payment.amount) !== Number(storedOrder.amountInPaise)
      ) {
        return res.status(400).json({
          ok: false,
          verified: false,
          paymentStatus: 'Failed',
          error: 'Payment amount does not match order amount.'
        });
      }

      const paymentStatus = mapRazorpayStatus(payment.status);
      const patch = {
        paymentStatus,
        razorpayOrderId,
        razorpayPaymentId,
        paymentMethod: payment.method || 'upi',
        paymentError: payment.error_description || ''
      };

      if (resolvedOrderId) {
        store.saveOrder({ orderId: resolvedOrderId, ...patch });
        await firestore.patchOrder(resolvedOrderId, patch);
      }

      return res.json({
        ok: true,
        verified: paymentStatus === 'Paid',
        paymentStatus,
        orderId: resolvedOrderId,
        razorpayOrderId,
        razorpayPaymentId,
        method: payment.method || 'upi',
        amountInInr: Number(payment.amount || 0) / 100
      });
    } catch (err) {
      const statusCode = err.statusCode || 500;
      console.error('[verify] Error:', err.message);
      return res.status(statusCode).json({
        ok: false,
        verified: false,
        paymentStatus: 'Pending',
        error: err.message || 'Payment verification failed.'
      });
    }
  });

  app.post('/api/payments/failed', async (req, res) => {
    try {
      const {
        orderId,
        razorpayOrderId,
        razorpayPaymentId,
        errorDescription,
        errorReason,
        errorCode
      } = req.body || {};

      const resolvedOrderId =
        orderId ||
        (razorpayOrderId ? store.getOrderByRazorpayOrderId(razorpayOrderId)?.orderId : '') ||
        '';

      if (!resolvedOrderId) {
        return res.status(400).json({ ok: false, error: 'orderId is required.' });
      }

      const existing = store.getOrder(resolvedOrderId);
      if (existing?.paymentStatus === 'Paid') {
        return res.json({ ok: true, orderId: resolvedOrderId, paymentStatus: 'Paid' });
      }

      const message =
        errorDescription || errorReason || errorCode || 'Payment was declined or cancelled.';
      const patch = {
        paymentStatus: 'Failed',
        razorpayOrderId: razorpayOrderId || existing?.razorpayOrderId || '',
        razorpayPaymentId: razorpayPaymentId || existing?.razorpayPaymentId || '',
        paymentError: String(message)
      };

      store.saveOrder({ orderId: resolvedOrderId, ...patch });
      await firestore.patchOrder(resolvedOrderId, patch);

      return res.json({ ok: true, orderId: resolvedOrderId, ...patch });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err.message });
    }
  });

  app.get('/api/payments/status/:orderId', async (req, res) => {
    try {
      const { orderId } = req.params;
      let order = store.getOrder(orderId);
      if (!order) {
        const cloudOrder = await firestore.getOrder(orderId);
        if (cloudOrder) {
          order = store.saveOrder({ orderId, ...cloudOrder });
        }
      }

      if (!order) {
        return res.status(404).json({ ok: false, error: 'Order not found.' });
      }

      // Reconcile pending payments directly with Razorpay API (Order payments + QR payments)
      if (order.paymentStatus !== 'Paid' && config.isConfigured) {
        try {
          let items = [];
          if (order.razorpayOrderId) {
            const rzpPayments = await razorpay.fetchOrderPayments(order.razorpayOrderId);
            if (Array.isArray(rzpPayments?.items)) {
              items = items.concat(rzpPayments.items);
            }
          }
          if (order.razorpayQrId) {
            const qrPayments = await razorpay.fetchQrPayments(order.razorpayQrId).catch(() => null);
            if (Array.isArray(qrPayments?.items)) {
              items = items.concat(qrPayments.items);
            }
          }

          const paidItem = items.find(
            (p) => p.status === 'captured' || p.status === 'authorized'
          );
          const pendingItem = items.find((p) => p.status === 'created');
          const failedItem = items[0];

          if (paidItem) {
            const patch = {
              paymentStatus: 'Paid',
              razorpayPaymentId: paidItem.id,
              paymentMethod: paidItem.method || 'upi',
              paymentError: ''
            };
            order = store.saveOrder({ orderId, ...patch });
            await firestore.patchOrder(orderId, patch);
          } else if (pendingItem) {
            const patch = {
              paymentStatus: 'Pending',
              razorpayPaymentId: pendingItem.id,
              paymentMethod: pendingItem.method || 'upi'
            };
            order = store.saveOrder({ orderId, ...patch });
          } else if (failedItem && failedItem.status === 'failed') {
            const patch = {
              paymentStatus: 'Failed',
              razorpayPaymentId: failedItem.id,
              paymentMethod: failedItem.method || 'upi',
              paymentError: failedItem.error_description || failedItem.error_reason || 'Payment failed'
            };
            order = store.saveOrder({ orderId, ...patch });
            await firestore.patchOrder(orderId, patch);
          }
        } catch (reconcileErr) {
          console.warn('[status] Reconciliation warning:', reconcileErr.message);
        }
      }

      return res.json({
        ok: true,
        orderId,
        paymentStatus: order.paymentStatus || 'Pending',
        razorpayOrderId: order.razorpayOrderId || '',
        razorpayPaymentId: order.razorpayPaymentId || '',
        paymentMethod: order.paymentMethod || 'upi',
        paymentError: order.paymentError || ''
      });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err.message });
    }
  });

  app.use((err, _req, res, _next) => {
    if (err?.message?.includes('CORS')) {
      return res.status(403).json({ ok: false, error: err.message });
    }
    return res.status(500).json({ ok: false, error: 'Internal server error' });
  });

  return app;
}
