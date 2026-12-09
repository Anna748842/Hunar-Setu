export interface CreateRazorpayOrderRequest {
  orderId: string;
  productId: string;
  productTitle: string;
  productPrice: number;
  productImage?: string;
  quantity: number;
  artisanTip: number;
  couponCode?: string;
  includeQr?: boolean;
  buyerName: string;
  buyerEmail: string;
  buyerPhone: string;
  buyerAddress: string;
}

export interface CreateRazorpayOrderResponse {
  ok: boolean;
  orderId: string;
  razorpayOrderId: string;
  amount: number;
  amountInInr: number;
  discountAmount?: number;
  couponCode?: string;
  currency: string;
  keyId: string;
  mode: 'test' | 'live';
  qrCode?: {
    id: string;
    imageUrl: string;
    closeBy: number;
  } | null;
  orderDate: string;
  error?: string;
}

export interface CouponValidationResponse {
  ok: boolean;
  couponCode: string;
  discount: number;
  label: string;
  error?: string;
}

export interface CodOrderResponse {
  ok: boolean;
  orderId: string;
  amountInInr: number;
  discountAmount?: number;
  couponCode?: string;
  paymentStatus: 'Pending';
  paymentMethod: 'cod';
  orderDate: string;
  error?: string;
}

export interface VerifyPaymentResponse {
  ok: boolean;
  verified: boolean;
  paymentStatus: 'Paid' | 'Pending' | 'Failed' | 'Processing';
  orderId: string;
  razorpayOrderId: string;
  razorpayPaymentId: string;
  method?: string;
  amountInInr?: number;
  error?: string;
}

export interface PaymentStatusResponse {
  ok: boolean;
  orderId: string;
  paymentStatus: 'Paid' | 'Pending' | 'Failed' | 'Processing';
  razorpayOrderId: string;
  razorpayPaymentId: string;
  paymentMethod?: string;
  paymentError?: string;
  error?: string;
}

interface RazorpayCheckoutSuccessPayload {
  razorpay_payment_id: string;
  razorpay_order_id: string;
  razorpay_signature: string;
}

interface RazorpayCheckoutFailurePayload {
  error?: {
    code?: string;
    description?: string;
    source?: string;
    step?: string;
    reason?: string;
    metadata?: {
      order_id?: string;
      payment_id?: string;
    };
  };
}

interface RazorpayInstance {
  open: () => void;
  on: (event: 'payment.failed', cb: (response: RazorpayCheckoutFailurePayload) => void) => void;
}

declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => RazorpayInstance;
  }
}

let razorpayScriptPromise: Promise<void> | null = null;

export function getApiBaseUrl(): string {
  const configured = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.trim();
  const isDev = import.meta.env.DEV;
  const browserHost = typeof window !== 'undefined' ? window.location.hostname : 'localhost';

  if (configured) {
    // In dev, if configured points to localhost but user opened the app via LAN IP (e.g. 192.168.x.x),
    // automatically route API calls to that same LAN host on port 5000.
    if (
      isDev &&
      browserHost !== 'localhost' &&
      browserHost !== '127.0.0.1' &&
      /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(configured)
    ) {
      return `http://${browserHost}:5000`;
    }
    return configured.replace(/\/+$/, '');
  }
  if (isDev) {
    return `http://${browserHost}:5000`;
  }
  throw new Error(
    'Payment backend URL is not configured. Set VITE_API_BASE_URL during frontend build.'
  );
}

export function loadRazorpayCheckoutScript(): Promise<void> {
  if (typeof window !== 'undefined' && typeof window.Razorpay === 'function') {
    return Promise.resolve();
  }
  if (razorpayScriptPromise) {
    return razorpayScriptPromise;
  }

  razorpayScriptPromise = new Promise<void>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.async = true;
    script.onload = () => {
      if (typeof window.Razorpay === 'function') {
        resolve();
      } else {
        razorpayScriptPromise = null;
        reject(new Error('Razorpay Checkout SDK loaded but window.Razorpay is unavailable.'));
      }
    };
    script.onerror = () => {
      razorpayScriptPromise = null;
      script.remove();
      reject(new Error('Failed to load Razorpay Checkout script. Check your internet connection.'));
    };
    document.body.appendChild(script);
  });

  return razorpayScriptPromise;
}

async function postJson<T>(path: string, body: unknown): Promise<T> {
  const baseUrl = getApiBaseUrl();
  const response = await fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });

  const data = (await response.json().catch(() => ({}))) as T & { error?: string };
  if (!response.ok) {
    throw new Error(data.error || `Payment request failed (${response.status})`);
  }
  return data;
}

export function createPaymentOrder(
  payload: CreateRazorpayOrderRequest
): Promise<CreateRazorpayOrderResponse> {
  return postJson<CreateRazorpayOrderResponse>('/api/payments/create-order', payload);
}

export function validateCoupon(payload: {
  couponCode: string;
  subtotal: number;
}): Promise<CouponValidationResponse> {
  return postJson<CouponValidationResponse>('/api/payments/validate-coupon', payload);
}

export function placeCodOrder(
  payload: Omit<CreateRazorpayOrderRequest, 'includeQr'>
): Promise<CodOrderResponse> {
  return postJson<CodOrderResponse>('/api/payments/cod', payload);
}

export function verifyPayment(payload: {
  orderId: string;
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
}): Promise<VerifyPaymentResponse> {
  return postJson<VerifyPaymentResponse>('/api/payments/verify', payload);
}

export function reportPaymentFailure(payload: {
  orderId: string;
  razorpayOrderId?: string;
  razorpayPaymentId?: string;
  errorCode?: string;
  errorDescription?: string;
  errorReason?: string;
}): Promise<{ ok: boolean; paymentStatus: string }> {
  return postJson('/api/payments/failed', payload);
}

export async function checkPaymentStatus(orderId: string): Promise<PaymentStatusResponse> {
  const baseUrl = getApiBaseUrl();
  const response = await fetch(`${baseUrl}/api/payments/status/${encodeURIComponent(orderId)}`);
  const data = (await response.json().catch(() => ({}))) as PaymentStatusResponse;
  if (!response.ok) {
    throw new Error(data.error || `Failed to check payment status (${response.status})`);
  }
  return data;
}

export function normalizeIndianPhone(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (digits.length === 10) return `+91${digits}`;
  if (digits.length === 12 && digits.startsWith('91')) return `+${digits}`;
  return phone.trim();
}

export async function openRazorpayUpiCheckout(params: {
  order: CreateRazorpayOrderResponse;
  productTitle: string;
  quantity: number;
  buyerName: string;
  buyerEmail: string;
  buyerPhone: string;
  preferredMethod?: 'upi' | 'card' | 'netbanking' | 'wallet';
  onSuccess: (payload: RazorpayCheckoutSuccessPayload) => void;
  onFailure: (payload: RazorpayCheckoutFailurePayload) => void;
  onDismiss: () => void;
}): Promise<void> {
  await loadRazorpayCheckoutScript();
  if (!window.Razorpay) {
    throw new Error('Razorpay SDK is not available.');
  }

  const preferred = params.preferredMethod || 'upi';
  const methodLabel =
    preferred === 'card'
      ? 'Credit / Debit / ATM Card'
      : preferred === 'netbanking'
      ? 'NetBanking'
      : preferred === 'wallet'
      ? 'Wallets'
      : 'Pay via UPI (Google Pay, PhonePe, Paytm)';

  const options: Record<string, unknown> = {
    key: params.order.keyId,
    amount: params.order.amount,
    currency: params.order.currency || 'INR',
    name: 'Hunar-Setu',
    description: `${params.quantity}x ${params.productTitle}`.slice(0, 120),
    order_id: params.order.razorpayOrderId,
    prefill: {
      name: params.buyerName,
      email: params.buyerEmail,
      contact: normalizeIndianPhone(params.buyerPhone)
    },
    notes: {
      hunarOrderId: params.order.orderId,
      platform: 'Hunar-Setu SHG Marketplace'
    },
    config: {
      display: {
        blocks: {
          preferred: {
            name: methodLabel,
            instruments: [{ method: preferred }]
          }
        },
        sequence: ['block.preferred'],
        preferences: {
          show_default_blocks: true
        }
      }
    },
    theme: {
      color: '#0f766e'
    },
    handler: (response: RazorpayCheckoutSuccessPayload) => {
      params.onSuccess(response);
    },
    modal: {
      confirm_close: true,
      ondismiss: () => {
        params.onDismiss();
      }
    }
  };

  const rzp = new window.Razorpay(options);
  rzp.on('payment.failed', (failureResponse) => {
    params.onFailure(failureResponse);
  });
  rzp.open();
}
