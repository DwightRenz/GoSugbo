/** Shapes mirror the Spring Boot DTOs in backend/src/main/java/.../dto/OrderDtos.java,
 *  StoreDtos.java, ProductDtos.java and DeliveryDtos.java. */

export type Page<T> = {
  content: T[];
  totalElements: number;
  totalPages: number;
  number: number;
  size: number;
};

export type StoreStatus = "active" | "inactive" | "closed";

export type Store = {
  id: number;
  ownerId: number;
  name: string;
  description: string | null;
  phone: string | null;
  logoImage: string | null;
  addressId: number | null;
  latitude: number | null;
  longitude: number | null;
  status: StoreStatus;
  createdAt: string;
};

export type Product = {
  id: number;
  storeId: number;
  name: string;
  description: string | null;
  price: number;
  stock: number;
  image: string | null;
  category: string | null;
  isActive: boolean;
  createdAt: string;
};

export type OrderStatus =
  | "pending"
  | "confirmed"
  | "preparing"
  | "ready_for_pickup"
  | "picked_up"
  | "in_transit"
  | "delivered"
  | "cancelled"
  | "refunded";

export type PaymentMethod =
  | "cod"
  | "cash"
  | "card"
  | "gcash"
  | "maya"
  | "bank_transfer";

export type PaymentStatus = "pending" | "paid" | "failed" | "refunded";

export type OrderItem = {
  id: number;
  productId: number;
  productName: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
};

export type PaymentSummary = {
  id: number;
  method: PaymentMethod;
  amount: number;
  status: PaymentStatus;
  referenceNo: string | null;
  paidAt: string | null;
};

export type OrderSummary = {
  id: number;
  orderCode: string;
  customerId: number;
  storeId: number;
  addressId: number;
  riderId: number | null;
  status: OrderStatus;
  subtotal: number;
  deliveryFee: number;
  discount: number;
  totalAmount: number;
  notes: string | null;
  placedAt: string;
  updatedAt: string;
  paymentStatus: PaymentStatus;
};

export type OrderDetail = Omit<OrderSummary, "paymentStatus"> & {
  items: OrderItem[];
  payment: PaymentSummary | null;
};

export type CheckoutResponse = {
  checkoutUrl: string;
  orderCode: string;
};

export type DeliveryStatus =
  | "assigned"
  | "accepted"
  | "arrived_store"
  | "picked_up"
  | "in_transit"
  | "arrived_customer"
  | "completed"
  | "failed"
  | "cancelled";

export type PickupInfo = {
  storeId: number;
  storeName: string;
  storePhone: string | null;
  line1: string | null;
  line2: string | null;
  city: string | null;
  latitude: number | null;
  longitude: number | null;
};

export type DropoffInfo = {
  customerId: number | null;
  customerName: string | null;
  customerPhone: string | null;
  label: string | null;
  line1: string | null;
  line2: string | null;
  city: string | null;
  province: string | null;
  postalCode: string | null;
  latitude: number | null;
  longitude: number | null;
};

/** A food order waiting on the rider job board (customer details hidden). */
export type AvailableDeliveryOrder = {
  id: number;
  orderCode: string;
  totalAmount: number;
  deliveryFee: number;
  placedAt: string;
  pickup: PickupInfo | null;
  dropoffCity: string | null;
};

export type DeliveryDetail = {
  id: number;
  orderId: number;
  orderCode: string;
  orderStatus: OrderStatus;
  riderId: number | null;
  status: DeliveryStatus;
  orderTotal: number;
  /** The rider's pay for this delivery (falls back to order total on older rows). */
  deliveryFee: number | null;
  pickup: PickupInfo | null;
  dropoff: DropoffInfo | null;
  pickupAt: string | null;
  deliveredAt: string | null;
  distanceKm: number | null;
  proofImage: string | null;
  notes: string | null;
  createdAt: string;
};
