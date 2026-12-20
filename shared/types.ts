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
  | 'PAYPAL_BRAINTREE';

export type PaymentStatus =
  | 'UNPAID_ON_ARRIVAL'
  | 'PENDING_PAYMENT'
  | 'PENDING_BRAINTREE'
  | 'PAID'
  | 'REFUNDED'
  | 'CANCELLED';

export interface CoordinatesPoint {
  lng: number;
  lat: number;
}

export interface OrderLineItem {
  productId: string;
  name: string;
  sku: string;
  size: string;
  colorVariantId?: string;
  colorName?: string;
  quantity: number;
  unitPriceCents: number;
  lineTotalCents: number;
  /** Legacy whole-dollar compatibility field derived cleanly from lineTotalCents. */
  lineTotal: number;
}

export interface ExclusiveOrderClaim {
  userId: string;
  dropId: string;
  units: number;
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
  paymentGateway?: 'PAYPAL_BRAINTREE' | 'COD';
  braintreeTransactionId?: string;
  braintreePaymentInstrument?: string;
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
  promoCode?: string;
  promoDiscountCents?: number;
  shippingCents: number;
  driverDeliveryFeeCents: number;
  totalCents: number;
  /** Compatibility decimal/dollar representations backed by integer cents. */
  subtotal: number;
  bundleDiscount: number;
  promoDiscount?: number;
  shipping: number;
  deliveryDistanceKm: number;
  driverDeliveryFee: number;
  total: number;
  currency: 'USD';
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
  exclusiveClaim?: ExclusiveOrderClaim;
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
  promoCode?: string;
  promoDiscountCents?: number;
  totalCents: number;
  driverDeliveryFee: number;
  subtotal: number;
  bundleDiscount: number;
  promoDiscount?: number;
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
  colorVariantId?: string;
  quantity: number;
}

export interface ProductStockEntry {
  productId: string;
  stock: number;
  sizeStock?: Record<string, number>;
  /** Optional per-color-variant stock map: colorVariantId -> size -> count. */
  variantStock?: Record<string, Record<string, number>>;
  updatedAtMs: number;
}

export type PromoDiscountType = 'PERCENT' | 'FIXED_CENTS';

export interface PromoCodeRecord {
  code: string;
  label: string;
  type: PromoDiscountType;
  /** Percent (1-90) when type is PERCENT, or integer cents when type is FIXED_CENTS. */
  value: number;
  minSubtotalCents: number;
  maxUses?: number;
  usedCount: number;
  expiresAtMs?: number;
  active: boolean;
  createdBy: string;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface PromoValidationQuote {
  code: string;
  label: string;
  type: PromoDiscountType;
  value: number;
  discountCents: number;
  discount: number;
  finalSubtotalCents: number;
  finalSubtotal: number;
}

export interface RestockAlertRecord {
  id: string;
  productId: string;
  productName: string;
  size: string;
  email: string;
  userId?: string;
  createdAtMs: number;
  notifiedAtMs?: number;
}

export type ReturnRequestKind = 'RETURN' | 'EXCHANGE';
export type ReturnRequestStatus = 'PENDING' | 'APPROVED' | 'DECLINED' | 'COMPLETED';

export interface ReturnRequestRecord {
  id: string;
  orderNumber: string;
  branchId: string;
  customerEmail: string;
  customerName: string;
  kind: ReturnRequestKind;
  productId: string;
  productName: string;
  size: string;
  colorVariantId?: string;
  colorName?: string;
  requestedSize?: string;
  reason: string;
  status: ReturnRequestStatus;
  staffNote?: string;
  stockAdjustedAtMs?: number;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface AnalyticsTrendPoint {
  date: string;
  label: string;
  revenueCents: number;
  revenue: number;
  orders: number;
  units: number;
}

export interface AnalyticsBranchRow {
  branchId: string;
  branchName: string;
  revenueCents: number;
  revenue: number;
  orderCount: number;
  aovCents: number;
  aov: number;
  pendingCount: number;
}

export interface AnalyticsBreakdownRow {
  label: string;
  units: number;
  revenueCents: number;
  revenue: number;
}

export interface AnalyticsTopProductRow {
  productId: string;
  name: string;
  sku: string;
  units: number;
  revenueCents: number;
  revenue: number;
}

export type StockUrgencyLevel = 'OUT' | 'CRITICAL' | 'LOW' | 'HEALTHY';

export interface AnalyticsLowStockVelocityRow {
  productId: string;
  name: string;
  sku: string;
  size: string;
  currentStock: number;
  soldInWindow: number;
  dailyVelocity: number;
  daysOfCover: number | null;
  urgency: StockUrgencyLevel;
}

export interface AdminAnalyticsSummary {
  windowDays: number;
  generatedAtMs: number;
  totals: {
    revenueCents: number;
    revenue: number;
    orderCount: number;
    unitsSold: number;
    aovCents: number;
    aov: number;
    cancelledCount: number;
    returnedCount: number;
  };
  dailyTrend: AnalyticsTrendPoint[];
  branchBreakdown: AnalyticsBranchRow[];
  topProducts: AnalyticsTopProductRow[];
  topSizes: AnalyticsBreakdownRow[];
  topColors: AnalyticsBreakdownRow[];
  lowStockVelocity: AnalyticsLowStockVelocityRow[];
}


