export type FulfillmentType = 'PICKUP' | 'DELIVERY';

export type OrderStatus =
  | 'AWAITING_STAFF_CONFIRMATION'
  | 'CONFIRMED'
  | 'PROCESSING'
  | 'READY_FOR_PICKUP'
  | 'OUT_FOR_DELIVERY'
  | 'SHIPPED'
  | 'COMPLETED'
  | 'CANCELLED';

export type PaymentMethod =
  | 'PAY_AT_PICKUP'
  | 'PAY_CARRIER_AT_ARRIVAL'
  | 'PAYPAL_BRAINTREE'
  | 'CHAPA_TELEBIRR';

export type PaymentStatus =
  | 'UNPAID_ON_ARRIVAL'
  | 'PENDING_PAYMENT'
  | 'PENDING_BRAINTREE'
  | 'PENDING_CHAPA'
  | 'PAID'
  | 'REFUNDED'
  | 'CANCELLED';

export type DisplayCurrency = 'USD' | 'ETB';

export interface CoordinatesPoint {
  lng: number;
  lat: number;
}

export interface OrderLineItem {
  productId: string;
  name: string;
  sku: string;
  size: string;
  quantity: number;
  unitPriceCents: number;
  lineTotalCents: number;
  /** Legacy whole-dollar compatibility field derived cleanly from lineTotalCents. */
  lineTotal: number;
}

export interface SharedOrderRecord {
  id: string;
  orderNumber: string;
  buyerUid: string;
  buyerAuthProvider: string;
  customerName: string;
  email: string;
  customerPhone?: string;
  shippingAddress: string;
  deliveryNote?: string;
  fulfillmentType: FulfillmentType;
  paymentMethod: PaymentMethod;
  paymentStatus: PaymentStatus;
  paymentGateway?: 'PAYPAL_BRAINTREE' | 'CHAPA' | 'COD';
  braintreeTransactionId?: string;
  braintreePaymentInstrument?: string;
  chapaTxRef?: string;
  chapaReferenceId?: string;
  refundReferenceId?: string;
  refundedAtMs?: number;
  paidAtMs?: number;
  branchId: string;
  branchName?: string;
  verificationCode: string;
  phoneConfirmed?: boolean;
  itemCount: number;
  subtotalCents: number;
  bundleDiscountCents: number;
  shippingCents: number;
  driverDeliveryFeeCents: number;
  totalCents: number;
  /** Compatibility decimal/dollar representations backed by integer cents. */
  subtotal: number;
  bundleDiscount: number;
  shipping: number;
  deliveryDistanceKm: number;
  driverDeliveryFee: number;
  total: number;
  currency: 'USD' | 'ETB';
  items: OrderLineItem[];
  status: OrderStatus;
  createdAtMs: number;
  updatedAtMs: number;
  cancelledAtMs?: number;
  cancelledBy?: string;
  cancelReason?: string;
  handoffSettledAtMs?: number;
  handoffSettledBy?: string;
  deliveryCoordinates?: CoordinatesPoint;
  isGuestOrder: boolean;
  idempotencyKey?: string;
}

export interface PublicOrderTrackView {
  id: string;
  orderNumber: string;
  verificationCode: string;
  status: OrderStatus;
  branchId: string;
  branchName?: string;
  fulfillmentType: FulfillmentType;
  paymentMethod: PaymentMethod;
  paymentStatus: PaymentStatus;
  paidAtMs?: number;
  refundedAtMs?: number;
  customerFirstName: string;
  deliveryArea: string;
  deliveryNote: string;
  deliveryDistanceKm: number;
  driverDeliveryFeeCents: number;
  subtotalCents: number;
  bundleDiscountCents: number;
  totalCents: number;
  driverDeliveryFee: number;
  subtotal: number;
  bundleDiscount: number;
  total: number;
  itemCount: number;
  items: OrderLineItem[];
  createdAtMs: number;
  updatedAtMs: number;
  cancelledAtMs?: number;
  cancelReason?: string;
  handoffSettledAtMs?: number;
}

export type TeamMemberRole = 'ADMIN' | 'TEAM';
export type TeamMemberStatus = 'ACTIVE' | 'PAUSED';

export interface SharedTeamMember {
  email: string;
  name?: string;
  role: TeamMemberRole;
  status: TeamMemberStatus;
  branchId: string;
  branchName?: string;
  addedBy?: string;
  addedByEmail?: string;
  createdAtMs?: number;
  updatedAtMs?: number;
}

export interface StockReservationLine {
  productId: string;
  size: string;
  quantity: number;
}

export interface ProductStockEntry {
  productId: string;
  stock: number;
  sizeStock?: Record<string, number>;
  updatedAtMs: number;
}
