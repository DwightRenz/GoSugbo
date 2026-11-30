import { request } from "@/lib/api";
import type { AddressResponse } from "@/services/rideService";
import type {
  AvailableDeliveryOrder,
  CheckoutResponse,
  DeliveryDetail,
  DeliveryStatus,
  OrderDetail,
  OrderSummary,
  Page,
  PaymentMethod,
  Product,
  Store,
} from "@/types/order";

export type { AddressResponse };

/** Public: only stores with status 'active'. */
export function fetchStores(page = 0, size = 50) {
  return request<Page<Store>>(
    `/api/stores?page=${page}&size=${size}&sort=name,asc`,
  );
}

/** Public: only products with isActive=true for the given store. */
export function fetchProducts(storeId: number, page = 0, size = 100) {
  return request<Page<Product>>(
    `/api/stores/${storeId}/products?page=${page}&size=${size}&sort=name,asc`,
  );
}

/** The customer's saved addresses; their ids are required by POST /api/orders. */
export function fetchAddresses() {
  return request<AddressResponse[]>("/api/addresses", { auth: true });
}

export type PlaceOrderInput = {
  addressId: number;
  items: { productId: number; quantity: number }[];
  paymentMethod: PaymentMethod;
  /** Flat rider delivery fee; the total is subtotal + this fee. */
  deliveryFee?: number;
  notes?: string;
};

/** Customer only. Stock is reserved immediately and the order starts as 'pending'. */
export function placeOrder(input: PlaceOrderInput) {
  return request<OrderDetail>("/api/orders", {
    method: "POST",
    auth: true,
    body: {
      addressId: input.addressId,
      items: input.items,
      deliveryFee: input.deliveryFee ?? 0,
      discount: 0,
      paymentMethod: input.paymentMethod,
      notes: input.notes,
    },
  });
}

export function fetchMyOrders(page = 0, size = 20) {
  return request<Page<OrderSummary>>(
    `/api/orders/mine?page=${page}&size=${size}`,
    { auth: true },
  );
}

export function fetchOrder(orderId: number) {
  return request<OrderDetail>(`/api/orders/${orderId}`, { auth: true });
}

export function cancelOrder(orderId: number, reason?: string) {
  return request<OrderSummary>(`/api/orders/${orderId}/cancel`, {
    method: "PATCH",
    auth: true,
    body: { reason },
  });
}

export function initiateOrderCheckout(
  orderId: number,
  successUrl: string,
  cancelUrl: string,
) {
  return request<CheckoutResponse>(
    `/api/orders/${orderId}/pay?successUrl=${encodeURIComponent(successUrl)}` +
      `&cancelUrl=${encodeURIComponent(cancelUrl)}`,
    { method: "POST", auth: true },
  );
}

/** Verify payment status against PayMongo after returning from checkout. */
export function verifyOrderCheckout(orderId: number) {
  return request<OrderDetail>(
    `/api/orders/${orderId}/pay/verify`,
    { method: "POST", auth: true },
  );
}

/** 404 means no rider has been assigned yet — that is a valid state. */
export function fetchOrderDelivery(orderId: number) {
  return request<DeliveryDetail>(`/api/deliveries/orders/${orderId}`, {
    auth: true,
  });
}

// ---------------------------------------------------------------- rider

/** Rider job board: food orders in ready_for_pickup with no rider yet. */
export function fetchAvailableDeliveries(page = 0, size = 20) {
  return request<Page<AvailableDeliveryOrder>>(
    `/api/deliveries/available?page=${page}&size=${size}`,
    { auth: true },
  );
}

/** Accept returns a delivery already in 'accepted'. Backend enforces one active task. */
export function acceptDeliveryOrder(orderId: number) {
  return request<DeliveryDetail>(`/api/deliveries/orders/${orderId}/accept`, {
    method: "POST",
    auth: true,
  });
}

/** Rider's delivery history, most recent first. */
export function fetchMyDeliveries(page = 0, size = 100) {
  return request<Page<DeliveryDetail>>(
    `/api/deliveries/mine?page=${page}&size=${size}`,
    { auth: true },
  );
}

/** 404 means the rider has no active delivery — a valid state. */
export function fetchActiveDelivery() {
  return request<DeliveryDetail>("/api/deliveries/mine/active", { auth: true });
}

export function updateDeliveryStatus(
  deliveryId: number,
  status: DeliveryStatus,
  opts?: { notes?: string; distanceKm?: number; proofImage?: string },
) {
  return request<DeliveryDetail>(`/api/deliveries/${deliveryId}/status`, {
    method: "PATCH",
    auth: true,
    body: { status, ...opts },
  });
}
