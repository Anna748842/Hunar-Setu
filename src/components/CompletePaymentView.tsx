import React, { useState, useEffect, useRef } from 'react';
import { OrderItem, Product } from '../types';
import {
  ArrowLeft,
  Lock,
  ThumbsUp,
  QrCode,
  CreditCard,
  Banknote,
  Gift,
  CalendarClock,
  Landmark,
  ChevronUp,
  ChevronDown,
  CheckCircle2,
  Clock,
  AlertCircle,
  RefreshCw,
  ShieldCheck,
  MapPin,
  Edit3,
  Plus,
  Minus,
  Tag,
  Sparkles,
  Smartphone
} from 'lucide-react';
import {
  createPaymentOrder,
  verifyPayment,
  reportPaymentFailure,
  checkPaymentStatus,
  validateCoupon,
  placeCodOrder,
  openRazorpayUpiCheckout
} from '../lib/razorpayService';

type PaymentTab = 'recommended' | 'upi' | 'card' | 'netbanking' | 'cod' | 'coupon';
type CheckoutPaymentPhase =
  | 'idle'
  | 'creating_order'
  | 'pending'
  | 'verifying'
  | 'success'
  | 'failed';

export interface CompletePaymentViewProps {
  product: Product;
  initialQuantity: number;
  buyerName: string;
  buyerEmail: string;
  buyerPhone: string;
  buyerAddress: string;
  onChangeBuyerDetails: (details: {
    buyerName: string;
    buyerEmail: string;
    buyerPhone: string;
    buyerAddress: string;
  }) => void;
  onPlaceOrder: (orderData: {
    id?: string;
    product: Product;
    quantity: number;
    artisanTip?: number;
    couponCode?: string;
    discountAmount?: number;
    totalAmount?: number;
    buyerName: string;
    buyerEmail: string;
    buyerPhone: string;
    buyerAddress: string;
    paymentStatus?: OrderItem['paymentStatus'];
    paymentMethod?: string;
    razorpayOrderId?: string;
    razorpayPaymentId?: string;
    paymentError?: string;
    orderDate?: string;
  }) => Promise<OrderItem>;
  onUpdateOrderPayment: (
    orderId: string,
    patch: Partial<
      Pick<
        OrderItem,
        'paymentStatus' | 'paymentMethod' | 'razorpayOrderId' | 'razorpayPaymentId' | 'paymentError'
      >
    >
  ) => Promise<void>;
  onOrderSuccess: () => void;
  onBack: () => void;
  onDone: () => void;
}

const PRESET_COUPONS = [
  { code: 'HUNAR5', desc: '5% off up to ₹200 (Min ₹100)' },
  { code: 'ARTISAN50', desc: 'Flat ₹50 off (Min ₹500)' },
  { code: 'FIRST10', desc: '10% off up to ₹300 (Min ₹250)' }
];

export const CompletePaymentView: React.FC<CompletePaymentViewProps> = ({
  product,
  initialQuantity,
  buyerName,
  buyerEmail,
  buyerPhone,
  buyerAddress,
  onChangeBuyerDetails,
  onPlaceOrder,
  onUpdateOrderPayment,
  onOrderSuccess,
  onBack,
  onDone
}) => {
  const [selectedTab, setSelectedTab] = useState<PaymentTab>('upi');
  const [quantity, setQuantity] = useState<number>(initialQuantity);
  const [artisanTip, setArtisanTip] = useState<number>(0);
  const [customTipInput, setCustomTipInput] = useState<string>('');
  const [showCustomTip, setShowCustomTip] = useState<boolean>(false);

  // Delivery edit toggle
  const [editingDelivery, setEditingDelivery] = useState<boolean>(false);
  const [formError, setFormError] = useState<string>('');

  // Right-side Price Details accordion states (matching screenshot)
  const [feesOpen, setFeesOpen] = useState<boolean>(true);
  const [discountsOpen, setDiscountsOpen] = useState<boolean>(true);

  // Coupon states
  const [couponInput, setCouponInput] = useState<string>('');
  const [appliedCoupon, setAppliedCoupon] = useState<string>('');
  const [discountAmount, setDiscountAmount] = useState<number>(0);
  const [couponFeedback, setCouponFeedback] = useState<string>('');
  const [couponLoading, setCouponLoading] = useState<boolean>(false);

  // Payment lifecycle states
  const [paymentPhase, setPaymentPhase] = useState<CheckoutPaymentPhase>('idle');
  const [paymentMessage, setPaymentMessage] = useState<string>('');
  const [activeOrderId, setActiveOrderId] = useState<string>('');
  const [razorpayOrderId, setRazorpayOrderId] = useState<string>('');
  const [razorpayPaymentId, setRazorpayPaymentId] = useState<string>('');
  const [paidAmountInInr, setPaidAmountInInr] = useState<number>(0);
  const [paymentMethodUsed, setPaymentMethodUsed] = useState<string>('upi');
  const [isTestMode, setIsTestMode] = useState<boolean>(true);
  const [checkingStatus, setCheckingStatus] = useState<boolean>(false);

  // Live QR & countdown timer (04:59 style from e-commerce UPI screens)
  const [qrImageUrl, setQrImageUrl] = useState<string>('');
  const [qrSecondsLeft, setQrSecondsLeft] = useState<number>(299);

  const checkoutTerminalRef = useRef<'none' | 'success' | 'failed'>('none');

  const subtotal = Math.round(product.price * quantity * 100) / 100;
  const effectiveDiscount = Math.min(discountAmount, Math.max(0, subtotal - 1));
  const totalPayable = Math.max(
    1,
    Math.round((subtotal + artisanTip - effectiveDiscount) * 100) / 100
  );

  // Re-validate applied coupon whenever quantity changes
  useEffect(() => {
    if (!appliedCoupon) return;
    let cancelled = false;
    validateCoupon({ couponCode: appliedCoupon, subtotal })
      .then((res) => {
        if (!cancelled) {
          setDiscountAmount(res.discount);
          setCouponFeedback(`Applied ${res.couponCode}: -₹${res.discount}`);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setAppliedCoupon('');
          setDiscountAmount(0);
          setCouponFeedback('');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [subtotal, appliedCoupon]);

  // Countdown timer for QR validity
  useEffect(() => {
    if (selectedTab !== 'upi' && selectedTab !== 'recommended') return;
    if (paymentPhase === 'success') return;
    const timer = window.setInterval(() => {
      setQrSecondsLeft((prev) => (prev > 0 ? prev - 1 : 299));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [selectedTab, paymentPhase]);

  // Auto-poll payment status when a live Razorpay QR is displayed and payment is Pending
  useEffect(() => {
    if (!qrImageUrl || paymentPhase !== 'pending' || !activeOrderId) return;
    const interval = window.setInterval(async () => {
      try {
        const res = await checkPaymentStatus(activeOrderId);
        if (res.paymentStatus === 'Paid') {
          await onUpdateOrderPayment(activeOrderId, {
            paymentStatus: 'Paid',
            razorpayOrderId: res.razorpayOrderId,
            razorpayPaymentId: res.razorpayPaymentId,
            paymentMethod: res.paymentMethod || 'upi',
            paymentError: ''
          });
          setRazorpayPaymentId(res.razorpayPaymentId);
          setPaymentMethodUsed(res.paymentMethod || 'upi');
          setPaidAmountInInr(totalPayable);
          setPaymentPhase('success');
          onOrderSuccess();
        } else if (res.paymentStatus === 'Failed') {
          setPaymentPhase('failed');
          setPaymentMessage(res.paymentError || 'UPI payment failed.');
        }
      } catch {
        // Ignore transient poll errors
      }
    }, 3500);
    return () => window.clearInterval(interval);
  }, [qrImageUrl, paymentPhase, activeOrderId, onUpdateOrderPayment, onOrderSuccess, totalPayable]);

  const formatTimer = (sec: number) => {
    const mins = Math.floor(sec / 60);
    const rem = sec % 60;
    return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  };

  const validateBuyerFields = (): boolean => {
    if (!buyerName.trim()) {
      setFormError('Please enter buyer full name.');
      setEditingDelivery(true);
      return false;
    }
    if (!buyerEmail.trim() || !buyerEmail.includes('@')) {
      setFormError('Please enter a valid email address.');
      setEditingDelivery(true);
      return false;
    }
    if (buyerPhone.replace(/\D/g, '').length < 10) {
      setFormError('Please enter a valid 10-digit mobile number for UPI payment.');
      setEditingDelivery(true);
      return false;
    }
    if (!buyerAddress.trim()) {
      setFormError('Please enter a delivery address.');
      setEditingDelivery(true);
      return false;
    }
    setFormError('');
    return true;
  };

  const handleApplyCoupon = async (codeToApply?: string) => {
    const code = (codeToApply ?? couponInput).trim().toUpperCase();
    if (!code) {
      setAppliedCoupon('');
      setDiscountAmount(0);
      setCouponFeedback('');
      return;
    }
    setCouponLoading(true);
    setCouponFeedback('');
    try {
      const res = await validateCoupon({ couponCode: code, subtotal });
      setAppliedCoupon(res.couponCode);
      setCouponInput(res.couponCode);
      setDiscountAmount(res.discount);
      setCouponFeedback(`Coupon ${res.couponCode} applied! You save ₹${res.discount}.`);
    } catch (err) {
      setAppliedCoupon('');
      setDiscountAmount(0);
      setCouponFeedback(err instanceof Error ? err.message : 'Unable to apply coupon.');
    } finally {
      setCouponLoading(false);
    }
  };

  const handleRemoveCoupon = () => {
    setAppliedCoupon('');
    setCouponInput('');
    setDiscountAmount(0);
    setCouponFeedback('');
  };

  const handleStartRazorpayPayment = async (
    method: 'upi' | 'card' | 'netbanking' | 'wallet' = 'upi'
  ) => {
    if (!validateBuyerFields()) return;

    setPaymentMessage('');
    setPaymentPhase('creating_order');
    checkoutTerminalRef.current = 'none';

    const localOrderId = `order_${Date.now()}`;

    try {
      const orderResponse = await createPaymentOrder({
        orderId: localOrderId,
        productId: product.id,
        productTitle: product.title,
        productPrice: product.price,
        productImage: product.imageUrl,
        quantity,
        artisanTip,
        couponCode: appliedCoupon,
        includeQr: method === 'upi',
        buyerName: buyerName.trim(),
        buyerEmail: buyerEmail.trim(),
        buyerPhone: buyerPhone.trim(),
        buyerAddress: buyerAddress.trim()
      });

      setActiveOrderId(orderResponse.orderId);
      setRazorpayOrderId(orderResponse.razorpayOrderId);
      setPaidAmountInInr(orderResponse.amountInInr);
      setIsTestMode(orderResponse.mode === 'test');
      if (orderResponse.qrCode?.imageUrl) {
        setQrImageUrl(orderResponse.qrCode.imageUrl);
        setQrSecondsLeft(299);
      }

      await onPlaceOrder({
        id: orderResponse.orderId,
        product,
        quantity,
        artisanTip,
        couponCode: orderResponse.couponCode || appliedCoupon,
        discountAmount: orderResponse.discountAmount || effectiveDiscount,
        totalAmount: orderResponse.amountInInr,
        buyerName: buyerName.trim(),
        buyerEmail: buyerEmail.trim(),
        buyerPhone: buyerPhone.trim(),
        buyerAddress: buyerAddress.trim(),
        paymentStatus: 'Pending',
        paymentMethod: method,
        razorpayOrderId: orderResponse.razorpayOrderId,
        orderDate: orderResponse.orderDate
      });

      setPaymentPhase('pending');
      setPaymentMessage('Complete your payment in the Razorpay window or via UPI QR.');

      await openRazorpayUpiCheckout({
        order: orderResponse,
        productTitle: product.title,
        quantity,
        buyerName: buyerName.trim(),
        buyerEmail: buyerEmail.trim(),
        buyerPhone: buyerPhone.trim(),
        preferredMethod: method,
        onSuccess: async (rzpSuccess) => {
          checkoutTerminalRef.current = 'success';
          setPaymentPhase('verifying');
          setPaymentMessage('Verifying payment signature securely with backend...');
          setRazorpayPaymentId(rzpSuccess.razorpay_payment_id);

          try {
            const verification = await verifyPayment({
              orderId: orderResponse.orderId,
              razorpay_order_id: rzpSuccess.razorpay_order_id,
              razorpay_payment_id: rzpSuccess.razorpay_payment_id,
              razorpay_signature: rzpSuccess.razorpay_signature
            });

            await onUpdateOrderPayment(orderResponse.orderId, {
              paymentStatus: verification.paymentStatus,
              razorpayOrderId: verification.razorpayOrderId,
              razorpayPaymentId: verification.razorpayPaymentId,
              paymentMethod: verification.method || method,
              paymentError: verification.error || ''
            });

            if (verification.verified && verification.paymentStatus === 'Paid') {
              setPaymentMethodUsed(verification.method || method);
              setPaidAmountInInr(verification.amountInInr || orderResponse.amountInInr);
              setPaymentPhase('success');
              onOrderSuccess();
            } else if (verification.paymentStatus === 'Pending') {
              setPaymentPhase('pending');
              setPaymentMessage(
                'Transaction is awaiting bank/UPI confirmation. Click "Check Payment Status" below.'
              );
            } else {
              setPaymentPhase('failed');
              setPaymentMessage(verification.error || 'Payment verification failed.');
            }
          } catch (verifyErr) {
            const msg =
              verifyErr instanceof Error ? verifyErr.message : 'Unable to verify payment.';
            setPaymentPhase('pending');
            setPaymentMessage(
              `Payment submitted (${rzpSuccess.razorpay_payment_id}). Click "Check Payment Status" to reconcile: ${msg}`
            );
          }
        },
        onFailure: async (rzpFailure) => {
          checkoutTerminalRef.current = 'failed';
          const errDesc =
            rzpFailure?.error?.description ||
            rzpFailure?.error?.reason ||
            'Payment was declined or cancelled.';
          const failedPaymentId = rzpFailure?.error?.metadata?.payment_id || '';
          setRazorpayPaymentId(failedPaymentId);

          try {
            await reportPaymentFailure({
              orderId: orderResponse.orderId,
              razorpayOrderId:
                rzpFailure?.error?.metadata?.order_id || orderResponse.razorpayOrderId,
              razorpayPaymentId: failedPaymentId,
              errorCode: rzpFailure?.error?.code,
              errorDescription: errDesc,
              errorReason: rzpFailure?.error?.reason
            });
            await onUpdateOrderPayment(orderResponse.orderId, {
              paymentStatus: 'Failed',
              razorpayPaymentId: failedPaymentId,
              paymentError: errDesc
            });
          } catch {
            // Non-blocking report
          }

          setPaymentPhase('failed');
          setPaymentMessage(errDesc);
        },
        onDismiss: () => {
          if (checkoutTerminalRef.current === 'none') {
            setPaymentPhase('pending');
            setPaymentMessage(
              'Checkout window closed. If you approved the UPI request in GPay, PhonePe, or Paytm, click "Check Payment Status" or retry payment.'
            );
          }
        }
      });
    } catch (err) {
      setPaymentPhase('failed');
      setPaymentMessage(err instanceof Error ? err.message : 'Failed to initiate Razorpay payment.');
    }
  };

  const handleConfirmCod = async () => {
    if (!validateBuyerFields()) return;
    setPaymentMessage('');
    setPaymentPhase('creating_order');

    const localOrderId = `order_${Date.now()}`;
    try {
      const codRes = await placeCodOrder({
        orderId: localOrderId,
        productId: product.id,
        productTitle: product.title,
        productPrice: product.price,
        productImage: product.imageUrl,
        quantity,
        artisanTip,
        couponCode: appliedCoupon,
        buyerName: buyerName.trim(),
        buyerEmail: buyerEmail.trim(),
        buyerPhone: buyerPhone.trim(),
        buyerAddress: buyerAddress.trim()
      });

      await onPlaceOrder({
        id: codRes.orderId,
        product,
        quantity,
        artisanTip,
        couponCode: codRes.couponCode || appliedCoupon,
        discountAmount: codRes.discountAmount || effectiveDiscount,
        totalAmount: codRes.amountInInr,
        buyerName: buyerName.trim(),
        buyerEmail: buyerEmail.trim(),
        buyerPhone: buyerPhone.trim(),
        buyerAddress: buyerAddress.trim(),
        paymentStatus: 'Pending',
        paymentMethod: 'cod',
        orderDate: codRes.orderDate
      });

      setActiveOrderId(codRes.orderId);
      setPaidAmountInInr(codRes.amountInInr);
      setPaymentMethodUsed('cod');
      setPaymentPhase('success');
      onOrderSuccess();
    } catch (err) {
      setPaymentPhase('failed');
      setPaymentMessage(err instanceof Error ? err.message : 'Unable to place Cash on Delivery order.');
    }
  };

  const handleCheckPaymentStatus = async () => {
    if (!activeOrderId) return;
    setCheckingStatus(true);
    try {
      const res = await checkPaymentStatus(activeOrderId);
      await onUpdateOrderPayment(activeOrderId, {
        paymentStatus: res.paymentStatus,
        razorpayOrderId: res.razorpayOrderId,
        razorpayPaymentId: res.razorpayPaymentId,
        paymentMethod: res.paymentMethod || 'upi',
        paymentError: res.paymentError || ''
      });

      if (res.razorpayPaymentId) setRazorpayPaymentId(res.razorpayPaymentId);
      if (res.paymentMethod) setPaymentMethodUsed(res.paymentMethod);

      if (res.paymentStatus === 'Paid') {
        setPaymentPhase('success');
        onOrderSuccess();
      } else if (res.paymentStatus === 'Failed') {
        setPaymentPhase('failed');
        setPaymentMessage(res.paymentError || 'Payment failed.');
      } else {
        setPaymentPhase('pending');
        setPaymentMessage('Still awaiting confirmation from your UPI app or bank.');
      }
    } catch (err) {
      setPaymentMessage(err instanceof Error ? err.message : 'Could not check payment status.');
    } finally {
      setCheckingStatus(false);
    }
  };

  const handleTipPreset = (tip: number) => {
    setShowCustomTip(false);
    setCustomTipInput('');
    setArtisanTip(tip);
  };

  const handleCustomTipChange = (val: string) => {
    setCustomTipInput(val);
    const n = Number(val);
    if (!Number.isNaN(n) && n >= 0 && n <= 50000) {
      setArtisanTip(Math.round(n));
    } else if (!val.trim()) {
      setArtisanTip(0);
    }
  };

  const leftMethods: Array<{
    id: PaymentTab;
    title: string;
    subtitle?: string;
    highlight?: string;
    icon: React.ReactNode;
  }> = [
    {
      id: 'recommended',
      title: 'Recommended for You',
      subtitle: 'Instant UPI • Fastest checkout',
      icon: <ThumbsUp className="w-4 h-4 text-slate-700" />
    },
    {
      id: 'upi',
      title: 'UPI',
      subtitle: 'Pay by any UPI app (GPay, PhonePe, Paytm)',
      icon: (
        <span className="px-1.5 py-0.5 text-[10px] font-extrabold border border-slate-400 rounded text-slate-800 leading-none">
          UPI
        </span>
      )
    },
    {
      id: 'card',
      title: 'Credit / Debit / ATM Card',
      subtitle: 'Add and secure cards as per RBI guidelines',
      highlight: 'Visa, Mastercard & RuPay supported',
      icon: <CreditCard className="w-4 h-4 text-slate-700" />
    },
    {
      id: 'netbanking',
      title: 'NetBanking & Wallets',
      subtitle: 'Pay via SBI, HDFC, ICICI, Axis & Wallets',
      icon: <Landmark className="w-4 h-4 text-slate-700" />
    },
    {
      id: 'cod',
      title: 'Cash on Delivery',
      subtitle: 'Pay upon delivery to your doorstep',
      icon: <Banknote className="w-4 h-4 text-slate-700" />
    },
    {
      id: 'coupon',
      title: 'Have a Hunar-Setu Coupon?',
      subtitle: appliedCoupon ? `Applied: ${appliedCoupon} (-₹${effectiveDiscount})` : 'Apply HUNAR5 or ARTISAN50',
      icon: <Gift className="w-4 h-4 text-slate-700" />
    }
  ];

  const qrProgressPercent = Math.max(4, Math.min(100, Math.round((qrSecondsLeft / 299) * 100)));

  return (
    <div className="fixed inset-0 z-60 bg-slate-100/95 backdrop-blur-xs overflow-y-auto">
      {/* Top E-Commerce Payment Header */}
      <header className="sticky top-0 z-20 bg-white border-b border-slate-200 shadow-2xs">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              id="complete-payment-back-btn"
              type="button"
              onClick={onBack}
              className="p-2 -ml-2 rounded-lg text-slate-700 hover:bg-slate-100 transition-colors"
              aria-label="Back to product"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
            <div className="min-w-0">
              <h2 className="text-base sm:text-lg font-bold text-slate-900 truncate">
                Complete Payment
              </h2>
              <p className="text-[11px] text-slate-500 truncate">
                {product.title} • {quantity} unit(s)
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-100 border border-slate-200 text-xs font-semibold text-slate-700">
              <Lock className="w-3.5 h-3.5 text-emerald-700" />
              100% Secure
            </span>
          </div>
        </div>
      </header>

      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-5 space-y-4">
        {/* Compact Delivery & Quantity Strip */}
        <div className="bg-white rounded-xl border border-slate-200 px-4 py-3 shadow-2xs">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 text-xs min-w-0">
              <div className="w-7 h-7 rounded-lg bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0">
                <MapPin className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className="font-semibold text-slate-900 truncate">
                  Delivering to {buyerName || 'Buyer'} •{' '}
                  <span className="font-normal text-slate-600">{buyerPhone}</span>
                </div>
                <div className="text-[11px] text-slate-500 truncate max-w-xl">
                  {buyerAddress || 'Add delivery address'} ({buyerEmail})
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <div className="flex items-center border border-slate-200 rounded-lg bg-slate-50 overflow-hidden text-xs">
                <button
                  type="button"
                  onClick={() => setQuantity(Math.max(1, quantity - 1))}
                  className="px-2 py-1 text-slate-600 hover:bg-slate-200/70"
                  title="Decrease quantity"
                >
                  <Minus className="w-3 h-3" />
                </button>
                <span className="px-2.5 py-1 font-bold text-slate-900">Qty: {quantity}</span>
                <button
                  type="button"
                  onClick={() => setQuantity(quantity + 1)}
                  className="px-2 py-1 text-slate-600 hover:bg-slate-200/70"
                  title="Increase quantity"
                >
                  <Plus className="w-3 h-3" />
                </button>
              </div>

              <button
                id="toggle-edit-delivery-btn"
                type="button"
                onClick={() => setEditingDelivery((v) => !v)}
                className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold text-emerald-700 hover:bg-emerald-50 flex items-center gap-1"
              >
                <Edit3 className="w-3.5 h-3.5" />
                {editingDelivery ? 'Done' : 'Change'}
              </button>
            </div>
          </div>

          {editingDelivery && (
            <div className="mt-3 pt-3 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Full Name</label>
                <input
                  id="buyer-modal-name"
                  type="text"
                  value={buyerName}
                  onChange={(e) => onChangeBuyerDetails({ buyerName: e.target.value, buyerEmail, buyerPhone, buyerAddress })}
                  className="w-full px-3 py-1.5 border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Email</label>
                <input
                  id="buyer-modal-email"
                  type="email"
                  value={buyerEmail}
                  onChange={(e) => onChangeBuyerDetails({ buyerName, buyerEmail: e.target.value, buyerPhone, buyerAddress })}
                  className="w-full px-3 py-1.5 border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Phone (UPI)</label>
                <input
                  id="buyer-modal-phone"
                  type="text"
                  value={buyerPhone}
                  onChange={(e) => onChangeBuyerDetails({ buyerName, buyerEmail, buyerPhone: e.target.value, buyerAddress })}
                  className="w-full px-3 py-1.5 border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Delivery Address</label>
                <input
                  id="buyer-modal-address"
                  type="text"
                  value={buyerAddress}
                  onChange={(e) => onChangeBuyerDetails({ buyerName, buyerEmail, buyerPhone, buyerAddress: e.target.value })}
                  className="w-full px-3 py-1.5 border border-slate-300 rounded-lg"
                />
              </div>
            </div>
          )}

          {formError && (
            <div className="mt-2.5 p-2 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium flex items-center gap-1.5">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{formError}</span>
            </div>
          )}
        </div>

        {/* Main 3-Column E-Commerce Checkout Layout */}
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-4 sm:p-6 grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* LEFT COLUMN: Payment Methods List */}
          <div className="lg:col-span-4 space-y-2.5">
            {leftMethods.map((item) => {
              const active = selectedTab === item.id;
              return (
                <button
                  key={item.id}
                  id={`payment-tab-${item.id}`}
                  type="button"
                  onClick={() => {
                    setSelectedTab(item.id);
                    if (paymentPhase === 'failed') {
                      setPaymentPhase('idle');
                      setPaymentMessage('');
                    }
                  }}
                  className={`w-full text-left p-3.5 rounded-xl border transition-all flex items-start gap-3 ${
                    active
                      ? 'bg-slate-50 border-emerald-600 shadow-2xs ring-1 ring-emerald-600/20'
                      : 'bg-white border-slate-200 hover:border-slate-300 hover:bg-slate-50/60'
                  }`}
                >
                  <div className="mt-0.5 shrink-0">{item.icon}</div>
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-bold text-slate-900">{item.title}</div>
                    {item.subtitle && (
                      <div className="text-xs text-slate-500 mt-0.5">{item.subtitle}</div>
                    )}
                    {item.highlight && (
                      <div className="text-[11px] font-semibold text-emerald-700 mt-1">
                        {item.highlight}
                      </div>
                    )}
                  </div>
                </button>
              );
            })}

            {/* Disabled EMI Row matching e-commerce layout */}
            <div className="w-full text-left p-3.5 rounded-xl border border-slate-200 bg-slate-50/50 opacity-60 flex items-center justify-between gap-3 cursor-not-allowed">
              <div className="flex items-center gap-3">
                <CalendarClock className="w-4 h-4 text-slate-400" />
                <span className="text-sm font-semibold text-slate-500">EMI</span>
              </div>
              <span className="text-xs text-slate-500 font-medium">Unavailable</span>
            </div>
          </div>

          {/* CENTER COLUMN: Active Payment Workspace */}
          <div className="lg:col-span-4 bg-slate-50/70 rounded-2xl border border-slate-200/90 p-5 min-h-[410px] flex flex-col justify-between">
            {paymentPhase === 'success' ? (
              <div className="text-center my-auto py-4">
                <div className="w-14 h-14 bg-emerald-100 text-emerald-600 rounded-full flex items-center justify-center mx-auto mb-3">
                  <CheckCircle2 className="w-8 h-8" />
                </div>
                <span className="inline-block text-[10px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 mb-2">
                  {paymentMethodUsed === 'cod'
                    ? 'COD Order Confirmed'
                    : `Payment Verified ${isTestMode ? '• Test Mode' : ''}`}
                </span>
                <h3 className="text-lg font-bold text-slate-900 mb-1">
                  {paymentMethodUsed === 'cod' ? 'Order Placed (Cash on Delivery)!' : 'Payment Successful!'}
                </h3>
                <p className="text-xs text-slate-600 mb-4">
                  Order for <span className="font-semibold text-slate-900">{quantity}x {product.title}</span>{' '}
                  (₹{paidAmountInInr.toLocaleString('en-IN')}) has been sent to Hunar-Setu Admin for SHG production allocation.
                </p>

                <div className="bg-white border border-slate-200 rounded-xl p-3 text-left text-xs space-y-1.5 mb-4">
                  <div className="flex justify-between">
                    <span className="text-slate-500">Order ID:</span>
                    <span className="font-mono font-semibold text-slate-800">{activeOrderId}</span>
                  </div>
                  {razorpayPaymentId && (
                    <div className="flex justify-between">
                      <span className="text-slate-500">Payment ID:</span>
                      <span className="font-mono font-semibold text-emerald-700">{razorpayPaymentId}</span>
                    </div>
                  )}
                  <div className="flex justify-between">
                    <span className="text-slate-500">Mode:</span>
                    <span className="font-semibold uppercase text-slate-800">{paymentMethodUsed}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">Status:</span>
                    <span className="font-bold text-emerald-700">
                      {paymentMethodUsed === 'cod' ? 'Pending (Pay on Delivery)' : 'Paid'}
                    </span>
                  </div>
                </div>

                <button
                  id="payment-success-continue-btn"
                  type="button"
                  onClick={onDone}
                  className="w-full py-2.5 px-4 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl shadow-sm transition-all"
                >
                  Continue Shopping
                </button>
              </div>
            ) : paymentPhase === 'verifying' ? (
              <div className="text-center my-auto py-8">
                <div className="w-12 h-12 bg-teal-50 text-teal-600 rounded-full flex items-center justify-center mx-auto mb-3 border border-teal-200">
                  <RefreshCw className="w-6 h-6 animate-spin" />
                </div>
                <h3 className="text-base font-bold text-slate-900 mb-1">Verifying Payment...</h3>
                <p className="text-xs text-slate-500">{paymentMessage}</p>
              </div>
            ) : paymentPhase === 'pending' && !qrImageUrl ? (
              <div className="my-auto space-y-4">
                <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 text-xs text-amber-900 space-y-2">
                  <div className="flex items-center gap-2 font-bold text-sm">
                    <Clock className="w-4 h-4 text-amber-600" />
                    Payment Pending
                  </div>
                  <p className="leading-relaxed text-amber-800">{paymentMessage}</p>
                  {activeOrderId && (
                    <div className="pt-2 border-t border-amber-200/70 font-mono text-[11px] space-y-0.5">
                      <div>Order: {activeOrderId}</div>
                      {razorpayOrderId && <div>Razorpay: {razorpayOrderId}</div>}
                    </div>
                  )}
                </div>

                <button
                  id="check-payment-status-btn"
                  type="button"
                  disabled={checkingStatus}
                  onClick={handleCheckPaymentStatus}
                  className="w-full py-2.5 px-4 bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-xs font-bold rounded-xl flex items-center justify-center gap-2"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${checkingStatus ? 'animate-spin' : ''}`} />
                  {checkingStatus ? 'Checking Status...' : 'Check Payment Status'}
                </button>

                <button
                  id="retry-pay-now-pending-btn"
                  type="button"
                  onClick={() =>
                    handleStartRazorpayPayment(
                      selectedTab === 'card'
                        ? 'card'
                        : selectedTab === 'netbanking'
                        ? 'netbanking'
                        : 'upi'
                    )
                  }
                  className="w-full py-2.5 px-4 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white text-xs font-bold rounded-xl shadow-sm"
                >
                  Retry Pay Now • ₹{totalPayable.toLocaleString('en-IN')}
                </button>
              </div>
            ) : paymentPhase === 'failed' ? (
              <div className="my-auto space-y-4">
                <div className="bg-rose-50 border border-rose-200 rounded-xl p-4 text-xs text-rose-900 space-y-1.5">
                  <div className="flex items-center gap-2 font-bold text-sm text-rose-700">
                    <AlertCircle className="w-4 h-4" />
                    Payment Failed
                  </div>
                  <p className="leading-relaxed text-rose-800">
                    {paymentMessage || 'Payment could not be completed. No money was deducted.'}
                  </p>
                  {activeOrderId && (
                    <div className="font-mono text-[11px] text-rose-700 pt-1">
                      Ref: {activeOrderId}
                    </div>
                  )}
                </div>

                <button
                  id="retry-pay-now-btn"
                  type="button"
                  onClick={() =>
                    handleStartRazorpayPayment(
                      selectedTab === 'card'
                        ? 'card'
                        : selectedTab === 'netbanking'
                        ? 'netbanking'
                        : 'upi'
                    )
                  }
                  className="w-full py-3 px-4 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white text-xs font-bold rounded-xl shadow-sm flex items-center justify-center gap-2"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Retry Pay Now • ₹{totalPayable.toLocaleString('en-IN')}
                </button>
              </div>
            ) : selectedTab === 'upi' || selectedTab === 'recommended' ? (
              <div className="flex flex-col items-center text-center my-auto w-full">
                <h3 className="text-lg font-bold text-slate-900 mb-3">Scan QR and Pay</h3>

                <div className="w-full max-w-[270px] bg-white rounded-2xl border border-blue-200/80 shadow-xs p-5 flex flex-col items-center">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                    Amount
                  </span>
                  <div className="text-2xl font-extrabold text-slate-900 mt-0.5 mb-3">
                    ₹{totalPayable.toLocaleString('en-IN')}
                  </div>

                  {qrImageUrl ? (
                    <div className="p-2 bg-white rounded-xl border border-slate-200 mb-3">
                      <img
                        src={qrImageUrl}
                        alt="Razorpay UPI QR Code"
                        className="w-36 h-36 object-contain"
                      />
                    </div>
                  ) : (
                    <div className="w-36 h-36 rounded-xl border border-dashed border-slate-300 bg-slate-50 flex flex-col items-center justify-center p-3 mb-3">
                      <QrCode className="w-16 h-16 text-slate-800 mb-1.5" />
                      <span className="text-[10px] font-semibold text-slate-500 leading-tight">
                        Live Razorpay UPI QR & Apps open on Pay Now
                      </span>
                    </div>
                  )}

                  {/* Supported UPI App Badges (GPay, PhonePe, Paytm, BHIM) */}
                  <div className="flex items-center justify-center gap-2 mb-1.5">
                    <span className="w-7 h-7 rounded-full bg-blue-50 border border-blue-200 text-[9px] font-extrabold text-blue-700 flex items-center justify-center" title="Google Pay">
                      GPay
                    </span>
                    <span className="w-7 h-7 rounded-full bg-purple-600 text-white text-[11px] font-extrabold flex items-center justify-center" title="PhonePe">
                      पे
                    </span>
                    <span className="w-7 h-7 rounded-full bg-sky-500 text-white text-[8px] font-extrabold flex items-center justify-center" title="Paytm">
                      Paytm
                    </span>
                    <span className="w-7 h-7 rounded-full bg-indigo-600 text-white text-[8px] font-extrabold flex items-center justify-center" title="BHIM UPI">
                      BHIM
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500">or any other UPI app</p>
                </div>

                <div className="w-full max-w-[240px] mt-4 mb-4">
                  <p className="text-[11px] text-slate-600 mb-1.5">
                    QR valid for{' '}
                    <span className="font-bold text-slate-900">{formatTimer(qrSecondsLeft)}</span>{' '}
                    minutes
                  </p>
                  <div className="w-full h-1 bg-slate-200 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-blue-600 transition-all duration-1000"
                      style={{ width: `${qrProgressPercent}%` }}
                    />
                  </div>
                </div>

                {qrImageUrl && paymentPhase === 'pending' ? (
                  <button
                    id="check-payment-status-btn"
                    type="button"
                    disabled={checkingStatus}
                    onClick={handleCheckPaymentStatus}
                    className="w-full py-3 px-4 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold flex items-center justify-center gap-2 mb-2"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${checkingStatus ? 'animate-spin' : ''}`} />
                    {checkingStatus ? 'Verifying Scan...' : 'I Have Paid — Verify Status'}
                  </button>
                ) : null}

                <button
                  id="razorpay-pay-now-btn"
                  type="button"
                  disabled={paymentPhase === 'creating_order'}
                  onClick={() => handleStartRazorpayPayment('upi')}
                  className="w-full py-3.5 px-4 rounded-xl bg-gradient-to-r from-emerald-600 via-teal-600 to-emerald-700 hover:from-emerald-700 hover:via-teal-700 hover:to-emerald-800 disabled:opacity-60 text-white font-bold text-sm shadow-lg shadow-emerald-600/25 active:scale-[0.99] transition-all flex items-center justify-center gap-2"
                >
                  {paymentPhase === 'creating_order' ? (
                    <>
                      <RefreshCw className="w-4 h-4 animate-spin" />
                      Connecting Razorpay UPI...
                    </>
                  ) : (
                    <>
                      <Smartphone className="w-4 h-4" />
                      Pay Now • ₹{totalPayable.toLocaleString('en-IN')}
                    </>
                  )}
                </button>
              </div>
            ) : selectedTab === 'card' ? (
              <div className="my-auto space-y-4">
                <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-2">
                  <div className="flex items-center gap-2 font-bold text-sm text-slate-900">
                    <CreditCard className="w-4 h-4 text-emerald-700" />
                    Credit / Debit / ATM Card
                  </div>
                  <p className="text-xs text-slate-500 leading-relaxed">
                    Enter your Visa, Mastercard, or RuPay card securely inside Razorpay&apos;s PCI-DSS &amp; RBI-compliant checkout window.
                  </p>
                </div>

                <button
                  id="razorpay-pay-now-btn"
                  type="button"
                  disabled={paymentPhase === 'creating_order'}
                  onClick={() => handleStartRazorpayPayment('card')}
                  className="w-full py-3.5 px-4 rounded-xl bg-gradient-to-r from-emerald-600 via-teal-600 to-emerald-700 hover:from-emerald-700 hover:via-teal-700 hover:to-emerald-800 disabled:opacity-60 text-white font-bold text-sm shadow-lg shadow-emerald-600/25 flex items-center justify-center gap-2"
                >
                  <Lock className="w-4 h-4" />
                  {paymentPhase === 'creating_order'
                    ? 'Preparing Card Checkout...'
                    : `Pay Now • ₹${totalPayable.toLocaleString('en-IN')}`}
                </button>
              </div>
            ) : selectedTab === 'netbanking' ? (
              <div className="my-auto space-y-4">
                <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-2">
                  <div className="flex items-center gap-2 font-bold text-sm text-slate-900">
                    <Landmark className="w-4 h-4 text-emerald-700" />
                    NetBanking &amp; Wallets
                  </div>
                  <p className="text-xs text-slate-500 leading-relaxed">
                    Pay directly from SBI, HDFC, ICICI, Axis, Kotak, or supported wallets via Razorpay.
                  </p>
                </div>

                <button
                  id="razorpay-pay-now-btn"
                  type="button"
                  disabled={paymentPhase === 'creating_order'}
                  onClick={() => handleStartRazorpayPayment('netbanking')}
                  className="w-full py-3.5 px-4 rounded-xl bg-gradient-to-r from-emerald-600 via-teal-600 to-emerald-700 hover:from-emerald-700 hover:via-teal-700 hover:to-emerald-800 disabled:opacity-60 text-white font-bold text-sm shadow-lg shadow-emerald-600/25 flex items-center justify-center gap-2"
                >
                  <Lock className="w-4 h-4" />
                  {paymentPhase === 'creating_order'
                    ? 'Opening NetBanking...'
                    : `Pay Now • ₹${totalPayable.toLocaleString('en-IN')}`}
                </button>
              </div>
            ) : selectedTab === 'cod' ? (
              <div className="my-auto space-y-4">
                <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-2">
                  <div className="flex items-center gap-2 font-bold text-sm text-slate-900">
                    <Banknote className="w-4 h-4 text-emerald-700" />
                    Cash on Delivery
                  </div>
                  <p className="text-xs text-slate-500 leading-relaxed">
                    Place your artisan order now and pay ₹{totalPayable.toLocaleString('en-IN')} in cash or UPI upon delivery.
                  </p>
                </div>

                <button
                  id="confirm-cod-order-btn"
                  type="button"
                  disabled={paymentPhase === 'creating_order'}
                  onClick={handleConfirmCod}
                  className="w-full py-3.5 px-4 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white font-bold text-sm shadow-md flex items-center justify-center gap-2"
                >
                  {paymentPhase === 'creating_order'
                    ? 'Confirming COD Order...'
                    : `Confirm COD Order • ₹${totalPayable.toLocaleString('en-IN')}`}
                </button>
              </div>
            ) : (
              <div className="my-auto space-y-4">
                <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
                  <div className="flex items-center gap-2 font-bold text-sm text-slate-900">
                    <Tag className="w-4 h-4 text-emerald-700" />
                    Apply Coupon / Artisan Offer
                  </div>
                  <div className="flex gap-2">
                    <input
                      id="coupon-code-input"
                      type="text"
                      value={couponInput}
                      onChange={(e) => setCouponInput(e.target.value.toUpperCase())}
                      placeholder="Enter code (e.g. HUNAR5)"
                      className="flex-1 px-3 py-2 text-xs border border-slate-300 rounded-lg uppercase font-mono"
                    />
                    <button
                      id="apply-coupon-btn"
                      type="button"
                      disabled={couponLoading}
                      onClick={() => handleApplyCoupon()}
                      className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-lg"
                    >
                      {couponLoading ? '...' : 'Apply'}
                    </button>
                  </div>

                  {couponFeedback && (
                    <p
                      className={`text-xs font-medium ${
                        appliedCoupon ? 'text-emerald-700' : 'text-rose-600'
                      }`}
                    >
                      {couponFeedback}
                    </p>
                  )}

                  <div className="space-y-1.5 pt-2 border-t border-slate-100">
                    <span className="text-[11px] font-semibold text-slate-500">
                      Available Hunar-Setu Offers:
                    </span>
                    {PRESET_COUPONS.map((c) => (
                      <button
                        key={c.code}
                        type="button"
                        onClick={() => handleApplyCoupon(c.code)}
                        className="w-full text-left px-3 py-2 rounded-lg border border-dashed border-emerald-300 bg-emerald-50/50 hover:bg-emerald-50 flex items-center justify-between text-xs"
                      >
                        <div>
                          <span className="font-mono font-bold text-emerald-800">{c.code}</span>
                          <span className="block text-[11px] text-slate-600">{c.desc}</span>
                        </div>
                        <span className="text-[11px] font-bold text-emerald-700">Tap to Apply</span>
                      </button>
                    ))}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setSelectedTab('upi')}
                  className="w-full py-3 px-4 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 text-white font-bold text-xs shadow-sm"
                >
                  Proceed to Pay ₹{totalPayable.toLocaleString('en-IN')} via UPI
                </button>
              </div>
            )}
          </div>

          {/* RIGHT COLUMN: Price Details + Cashback Offer Card */}
          <div className="lg:col-span-4 space-y-4">
            <div className="bg-indigo-50/60 border border-indigo-100 rounded-2xl p-5 text-xs space-y-3">
              <div className="flex justify-between items-center text-slate-800 text-sm">
                <span>Selling price ({quantity} item{quantity > 1 ? 's' : ''})</span>
                <span className="font-semibold">₹{subtotal.toLocaleString('en-IN')}</span>
              </div>

              {/* Expandable Fees */}
              <div className="pt-2 border-t border-indigo-100/90">
                <button
                  type="button"
                  onClick={() => setFeesOpen((v) => !v)}
                  className="w-full flex items-center justify-between font-bold text-slate-800 py-1"
                >
                  <span className="flex items-center gap-1">
                    Fees {feesOpen ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                  </span>
                  <span className="font-semibold text-slate-700">
                    {artisanTip > 0 ? `+₹${artisanTip.toLocaleString('en-IN')}` : '₹0'}
                  </span>
                </button>

                {feesOpen && (
                  <div className="mt-2 space-y-2 text-slate-600">
                    <div className="flex justify-between">
                      <span>Platform Fee</span>
                      <span className="text-emerald-700 font-semibold">₹0 (Free)</span>
                    </div>
                    <div>
                      <div className="flex justify-between mb-1.5">
                        <span>Artisan Welfare Tip (Optional)</span>
                        <span className="font-semibold text-slate-800">₹{artisanTip}</span>
                      </div>
                      <div className="flex items-center gap-1.5 flex-wrap">
                        {[0, 50, 100].map((preset) => (
                          <button
                            key={preset}
                            type="button"
                            onClick={() => handleTipPreset(preset)}
                            className={`px-2 py-0.5 rounded-md border text-[11px] font-semibold ${
                              !showCustomTip && artisanTip === preset
                                ? 'bg-emerald-600 text-white border-emerald-600'
                                : 'bg-white text-slate-600 border-slate-200 hover:border-emerald-400'
                            }`}
                          >
                            {preset === 0 ? '₹0' : `+₹${preset}`}
                          </button>
                        ))}
                        <button
                          type="button"
                          onClick={() => setShowCustomTip(true)}
                          className={`px-2 py-0.5 rounded-md border text-[11px] font-semibold ${
                            showCustomTip
                              ? 'bg-emerald-600 text-white border-emerald-600'
                              : 'bg-white text-slate-600 border-slate-200 hover:border-emerald-400'
                          }`}
                        >
                          Custom
                        </button>
                        {showCustomTip && (
                          <input
                            id="buyer-custom-tip-input"
                            type="number"
                            min={0}
                            max={50000}
                            placeholder="₹"
                            value={customTipInput}
                            onChange={(e) => handleCustomTipChange(e.target.value)}
                            className="w-16 px-2 py-0.5 text-[11px] bg-white border border-emerald-400 rounded-md"
                          />
                        )}
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Expandable Discounts */}
              <div className="pt-2 border-t border-indigo-100/90">
                <button
                  type="button"
                  onClick={() => setDiscountsOpen((v) => !v)}
                  className="w-full flex items-center justify-between font-bold text-slate-800 py-1"
                >
                  <span className="flex items-center gap-1">
                    Discounts {discountsOpen ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                  </span>
                  <span className="font-semibold text-emerald-700">
                    {effectiveDiscount > 0 ? `-₹${effectiveDiscount.toLocaleString('en-IN')}` : '₹0'}
                  </span>
                </button>

                {discountsOpen && (
                  <div className="mt-2 space-y-1.5 text-slate-600">
                    <div className="flex justify-between">
                      <span>Direct SHG Fair Pricing</span>
                      <span className="text-emerald-700 font-semibold">Included</span>
                    </div>
                    <div className="flex justify-between items-center">
                      <span>
                        Coupons for you{' '}
                        {appliedCoupon && (
                          <span className="font-mono font-bold text-emerald-800">
                            ({appliedCoupon})
                          </span>
                        )}
                      </span>
                      {appliedCoupon ? (
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-emerald-700">
                            -₹{effectiveDiscount.toLocaleString('en-IN')}
                          </span>
                          <button
                            type="button"
                            onClick={handleRemoveCoupon}
                            className="text-[10px] text-rose-600 hover:underline font-semibold"
                          >
                            Remove
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setSelectedTab('coupon')}
                          className="text-[11px] font-semibold text-blue-600 hover:underline"
                        >
                          Apply coupon
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* Total Amount */}
              <div className="pt-3 border-t border-indigo-200 flex items-center justify-between text-base font-extrabold">
                <span className="text-blue-700">Total Amount</span>
                <span className="text-blue-700">₹{totalPayable.toLocaleString('en-IN')}</span>
              </div>
            </div>

            {/* Cashback / Offer Banner matching screenshot */}
            <div className="bg-emerald-50 border border-emerald-200/80 rounded-2xl p-4 flex items-center justify-between gap-3">
              <div>
                <div className="text-sm font-bold text-emerald-800 flex items-center gap-1.5">
                  <Sparkles className="w-4 h-4 text-emerald-600" />
                  5% Instant Discount
                </div>
                <p className="text-xs text-emerald-700 mt-0.5">
                  {appliedCoupon
                    ? `Saving ₹${effectiveDiscount} with ${appliedCoupon}`
                    : 'Claim now with code HUNAR5 on UPI orders'}
                </p>
                {!appliedCoupon && (
                  <button
                    id="quick-apply-hunar5-btn"
                    type="button"
                    onClick={() => handleApplyCoupon('HUNAR5')}
                    className="mt-2 px-2.5 py-1 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-bold transition-colors"
                  >
                    Apply HUNAR5
                  </button>
                )}
              </div>

              <div className="flex items-center gap-1 shrink-0">
                <span className="w-7 h-7 rounded-full bg-white border border-emerald-200 text-[9px] font-extrabold text-blue-700 flex items-center justify-center shadow-2xs">
                  UPI
                </span>
                <span className="w-7 h-7 rounded-full bg-white border border-emerald-200 text-[9px] font-extrabold text-purple-700 flex items-center justify-center shadow-2xs">
                  पे
                </span>
                <span className="w-7 h-7 rounded-full bg-white border border-emerald-200 text-[9px] font-extrabold text-emerald-700 flex items-center justify-center shadow-2xs">
                  <ShieldCheck className="w-3.5 h-3.5" />
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
