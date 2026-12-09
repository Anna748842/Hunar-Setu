import crypto from 'node:crypto';

/**
 * Constant-time hex string comparison to prevent timing attacks on HMAC signatures.
 */
export function timingSafeHexEqual(expectedHex, providedHex) {
  if (typeof expectedHex !== 'string' || typeof providedHex !== 'string') {
    return false;
  }
  const cleanExpected = expectedHex.trim().toLowerCase();
  const cleanProvided = providedHex.trim().toLowerCase();
  if (cleanExpected.length === 0 || cleanExpected.length !== cleanProvided.length) {
    return false;
  }
  const expectedBuf = Buffer.from(cleanExpected, 'hex');
  const providedBuf = Buffer.from(cleanProvided, 'hex');
  if (expectedBuf.length === 0 || expectedBuf.length !== providedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(expectedBuf, providedBuf);
}

export function verifyCheckoutSignature({
  razorpayOrderId,
  razorpayPaymentId,
  razorpaySignature,
  keySecret
}) {
  if (!razorpayOrderId || !razorpayPaymentId || !razorpaySignature || !keySecret) {
    return false;
  }
  const payload = `${razorpayOrderId}|${razorpayPaymentId}`;
  const expectedSignature = crypto
    .createHmac('sha256', keySecret)
    .update(payload)
    .digest('hex');

  return timingSafeHexEqual(expectedSignature, razorpaySignature);
}

export function verifyWebhookSignature({ rawBody, signature, webhookSecret }) {
  if (!rawBody || !signature || !webhookSecret) {
    return false;
  }
  const bodyBuffer = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(String(rawBody), 'utf8');
  const expectedSignature = crypto
    .createHmac('sha256', webhookSecret)
    .update(bodyBuffer)
    .digest('hex');

  return timingSafeHexEqual(expectedSignature, signature);
}

export function createRazorpayClient({ keyId, keySecret, apiBaseUrl = 'https://api.razorpay.com/v1' }) {
  function getAuthHeader() {
    if (!keyId || !keySecret) {
      const err = new Error(
        'Razorpay credentials are not configured. Set RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET in backend environment variables.'
      );
      err.statusCode = 503;
      throw err;
    }
    const token = Buffer.from(`${keyId}:${keySecret}`).toString('base64');
    return `Basic ${token}`;
  }

  async function request(path, options = {}) {
    const url = `${apiBaseUrl}${path}`;
    const response = await fetch(url, {
      ...options,
      headers: {
        Authorization: getAuthHeader(),
        'Content-Type': 'application/json',
        ...(options.headers || {})
      }
    });

    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const message =
        data?.error?.description ||
        data?.error?.reason ||
        data?.message ||
        `Razorpay API request failed (${response.status})`;
      const err = new Error(message);
      err.statusCode = response.status >= 400 && response.status < 500 ? 400 : 502;
      err.razorpayError = data?.error || null;
      throw err;
    }

    return data;
  }

  return {
    createOrder({ amountInPaise, currency = 'INR', receipt, notes = {} }) {
      return request('/orders', {
        method: 'POST',
        body: JSON.stringify({
          amount: amountInPaise,
          currency,
          receipt,
          notes,
          payment_capture: 1
        })
      });
    },

    fetchPayment(paymentId) {
      return request(`/payments/${encodeURIComponent(paymentId)}`, {
        method: 'GET'
      });
    },

    fetchOrderPayments(razorpayOrderId) {
      return request(`/orders/${encodeURIComponent(razorpayOrderId)}/payments`, {
        method: 'GET'
      });
    },

    createUpiQrCode({ amountInPaise, name = 'Hunar-Setu', description = '', closeBy, notes = {} }) {
      return request('/payments/qr_codes', {
        method: 'POST',
        body: JSON.stringify({
          type: 'upi_qr',
          name,
          usage: 'single_use',
          fixed_amount: true,
          payment_amount: amountInPaise,
          description: description.slice(0, 200),
          close_by: closeBy,
          notes
        })
      });
    },

    fetchQrPayments(qrCodeId) {
      return request(`/payments/qr_codes/${encodeURIComponent(qrCodeId)}/payments`, {
        method: 'GET'
      });
    }
  };
}
