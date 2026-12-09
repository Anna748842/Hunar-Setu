/**
 * In-memory ledger for orders, Razorpay order mappings, and webhook idempotency.
 * Paired with Firestore sync so status remains consistent across restarts and async webhooks.
 */
export function createOrderStore() {
  const ordersById = new Map();
  const orderIdByRazorpayOrderId = new Map();
  const processedWebhookEvents = new Set();

  return {
    saveOrder(order) {
      const existing = ordersById.get(order.orderId) || {};
      const merged = {
        ...existing,
        ...order,
        updatedAt: new Date().toISOString()
      };
      ordersById.set(order.orderId, merged);
      if (merged.razorpayOrderId) {
        orderIdByRazorpayOrderId.set(merged.razorpayOrderId, order.orderId);
      }
      return merged;
    },

    getOrder(orderId) {
      return ordersById.get(orderId) || null;
    },

    getOrderByRazorpayOrderId(razorpayOrderId) {
      const orderId = orderIdByRazorpayOrderId.get(razorpayOrderId);
      if (!orderId) return null;
      return ordersById.get(orderId) || null;
    },

    hasProcessedWebhookEvent(eventId) {
      return Boolean(eventId && processedWebhookEvents.has(eventId));
    },

    markWebhookEventProcessed(eventId) {
      if (eventId) {
        processedWebhookEvents.add(eventId);
      }
    }
  };
}
