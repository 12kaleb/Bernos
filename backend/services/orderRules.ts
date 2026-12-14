import crypto from 'crypto';
import { calculateDeliveryFeeCents } from '../../shared/money.ts';
import type {
  CoordinatesPoint,
  FulfillmentType,
  OrderStatus,
  PaymentStatus,
  PublicOrderTrackView,
  SharedOrderRecord,
} from '../../shared/types.ts';
import { DEFAULT_BACKEND_SHOP_ID } from '../store.ts';

export const MAX_COURIER_DELIVERY_RADIUS_KM = 40;

function toRadians(deg: number): number {
  return (deg * Math.PI) / 180;
}

export function calculateHaversineKmServer(
  a: CoordinatesPoint,
  b: CoordinatesPoint
): number {
  const earthRadiusKm = 6371;
  const dLat = toRadians(b.lat - a.lat);
  const dLng = toRadians(b.lng - a.lng);
  const lat1 = toRadians(a.lat);
  const lat2 = toRadians(b.lat);
  const sinDLat = Math.sin(dLat / 2);
  const sinDLng = Math.sin(dLng / 2);
  const h =
    sinDLat * sinDLat + Math.cos(lat1) * Math.cos(lat2) * sinDLng * sinDLng;
  return earthRadiusKm * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

export function parseDeliveryCoordinates(
  raw: unknown
): CoordinatesPoint | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  const lng = Number(rec.lng);
  const lat = Number(rec.lat);
  if (
    !Number.isFinite(lng) ||
    !Number.isFinite(lat) ||
    lng < -180 ||
    lng > 180 ||
    lat < -85 ||
    lat > 85
  ) {
    return null;
  }
  return {
    lng: Math.round(lng * 100000) / 100000,
    lat: Math.round(lat * 100000) / 100000,
  };
}

export function resolveServerDeliveryQuote(params: {
  fulfillmentType: FulfillmentType;
  shopCoordinates: CoordinatesPoint;
  deliveryCoordinates?: unknown;
  claimedDistanceKm?: unknown;
}):
  | {
      ok: true;
      distanceKm: number;
      driverDeliveryFeeCents: number;
      deliveryCoordinates?: CoordinatesPoint;
    }
  | {
      ok: false;
      code: 'DELIVERY_COORDINATES_REQUIRED' | 'DELIVERY_OUT_OF_ZONE';
      error: string;
    } {
  if (params.fulfillmentType === 'PICKUP') {
    return {
      ok: true,
      distanceKm: 0,
      driverDeliveryFeeCents: 0,
    };
  }

  const coords = parseDeliveryCoordinates(params.deliveryCoordinates);
  if (!coords) {
    return {
      ok: false,
      code: 'DELIVERY_COORDINATES_REQUIRED',
      error:
        'Pin your delivery destination on the map so the server can verify delivery distance and courier fee.',
    };
  }

  const straightKm = calculateHaversineKmServer(params.shopCoordinates, coords);
  const serverFloorKm =
    straightKm < 0.05 ? 0.5 : Math.round(straightKm * 1.28 * 10) / 10;

  if (
    straightKm > MAX_COURIER_DELIVERY_RADIUS_KM ||
    serverFloorKm > MAX_COURIER_DELIVERY_RADIUS_KM
  ) {
    return {
      ok: false,
      code: 'DELIVERY_OUT_OF_ZONE',
      error: `Delivery destination exceeds our ${MAX_COURIER_DELIVERY_RADIUS_KM} km courier delivery zone.`,
    };
  }

  const claimedNum = Number(params.claimedDistanceKm);
  if (
    Number.isFinite(claimedNum) &&
    claimedNum > MAX_COURIER_DELIVERY_RADIUS_KM
  ) {
    return {
      ok: false,
      code: 'DELIVERY_OUT_OF_ZONE',
      error: `Delivery destination exceeds our ${MAX_COURIER_DELIVERY_RADIUS_KM} km courier delivery zone.`,
    };
  }

  const minAllowedKm = Math.round(serverFloorKm * 0.9 * 10) / 10;
  const maxReasonableKm = Math.min(
    MAX_COURIER_DELIVERY_RADIUS_KM,
    Math.round((serverFloorKm * 2.5 + 2) * 10) / 10
  );

  const distanceKm =
    Number.isFinite(claimedNum) &&
    claimedNum >= minAllowedKm &&
    claimedNum <= maxReasonableKm
      ? Math.round(claimedNum * 10) / 10
      : serverFloorKm;

  return {
    ok: true,
    distanceKm,
    driverDeliveryFeeCents: calculateDeliveryFeeCents(distanceKm),
    deliveryCoordinates: coords,
  };
}

const CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

function randomTokenFromAlphabet(length: number): string {
  let out = '';
  for (let i = 0; i < length; i++) {
    out += CODE_ALPHABET[crypto.randomInt(0, CODE_ALPHABET.length)];
  }
  return out;
}

export function generateServerOrderId(): string {
  return `ord_${Date.now().toString(36)}_${crypto.randomBytes(6).toString('hex')}`;
}

export function generateServerOrderNumber(existingNumbers: Set<string>): string {
  for (let attempt = 0; attempt < 16; attempt++) {
    const candidate = `BRN-${randomTokenFromAlphabet(6)}`;
    if (!existingNumbers.has(candidate)) {
      return candidate;
    }
  }
  return `BRN-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
}

export function generateServerVerificationCode(existingCodes: Set<string>): string {
  for (let attempt = 0; attempt < 16; attempt++) {
    const candidate = `BRN-${randomTokenFromAlphabet(8)}`;
    if (!existingCodes.has(candidate)) {
      return candidate;
    }
  }
  return `BRN-${crypto.randomBytes(5).toString('hex').toUpperCase()}`;
}

export function canTransitionOrderStatus(params: {
  fromStatus: OrderStatus;
  toStatus: OrderStatus;
  fulfillmentType: FulfillmentType;
  paymentStatus: PaymentStatus;
  isAdminManager: boolean;
}): { allowed: boolean; reason?: string } {
  const { fromStatus, toStatus, fulfillmentType, paymentStatus, isAdminManager } = params;

  if (fromStatus === toStatus) {
    return { allowed: true };
  }

  if (fromStatus === 'COMPLETED' || fromStatus === 'CANCELLED') {
    if (!isAdminManager) {
      return { allowed: false, reason: 'Only Admins can modify finalized orders.' };
    }
    return { allowed: false, reason: `Finalized orders (${fromStatus}) cannot transition to ${toStatus}.` };
  }

  if (toStatus === 'CANCELLED') {
    if (!isAdminManager) {
      return { allowed: false, reason: 'Only Admins can mark an order cancelled.' };
    }
    return { allowed: true };
  }

  if (fulfillmentType === 'PICKUP' && (toStatus === 'OUT_FOR_DELIVERY' || toStatus === 'SHIPPED')) {
    return {
      allowed: false,
      reason: 'Studio pick-up orders cannot move to courier delivery status.',
    };
  }

  if (fulfillmentType === 'DELIVERY' && toStatus === 'READY_FOR_PICKUP') {
    return {
      allowed: false,
      reason: 'Courier delivery orders cannot move to studio pick-up status.',
    };
  }

  if (
    toStatus === 'COMPLETED' &&
    fulfillmentType === 'PICKUP' &&
    paymentStatus !== 'PAID'
  ) {
    return {
      allowed: false,
      reason: 'Studio pick-up orders must be PAID before completion.',
    };
  }

  if (
    toStatus === 'COMPLETED' &&
    paymentStatus === 'PENDING_BRAINTREE'
  ) {
    return {
      allowed: false,
      reason: 'Online payment is still pending confirmation before completing this order.',
    };
  }

  if (
    toStatus === 'COMPLETED' &&
    paymentStatus === 'PENDING_CHAPA'
  ) {
    return {
      allowed: false,
      reason: 'Chapa payment is still pending verification before completing this order.',
    };
  }

  if (
    toStatus === 'COMPLETED' &&
    paymentStatus === 'PENDING_PAYMENT'
  ) {
    return {
      allowed: false,
      reason: 'Order payment has not settled yet.',
    };
  }

  if (
    fromStatus === 'AWAITING_STAFF_CONFIRMATION' &&
    !isAdminManager &&
    toStatus !== 'CONFIRMED'
  ) {
    return {
      allowed: false,
      reason: 'Guest cash-on-delivery orders must first be confirmed by studio staff.',
    };
  }

  const allowedByStage: Record<OrderStatus, OrderStatus[]> = {
    AWAITING_STAFF_CONFIRMATION: ['CONFIRMED', 'PROCESSING', 'CANCELLED'],
    CONFIRMED:
      fulfillmentType === 'PICKUP'
        ? ['PROCESSING', 'READY_FOR_PICKUP', 'CANCELLED']
        : ['PROCESSING', 'OUT_FOR_DELIVERY', 'SHIPPED', 'CANCELLED'],
    PROCESSING:
      fulfillmentType === 'PICKUP'
        ? ['READY_FOR_PICKUP', 'COMPLETED', 'CANCELLED']
        : ['OUT_FOR_DELIVERY', 'SHIPPED', 'CANCELLED'],
    READY_FOR_PICKUP: ['COMPLETED', 'CANCELLED'],
    OUT_FOR_DELIVERY: ['COMPLETED', 'SHIPPED', 'CANCELLED'],
    SHIPPED: ['OUT_FOR_DELIVERY', 'COMPLETED', 'CANCELLED'],
    COMPLETED: [],
    CANCELLED: [],
  };

  const validNext = allowedByStage[fromStatus] ?? [];
  if (!validNext.includes(toStatus)) {
    return {
      allowed: false,
      reason: `Cannot transition ${fulfillmentType} order directly from ${fromStatus} to ${toStatus}.`,
    };
  }

  return { allowed: true };
}

export const MAX_OPEN_GUEST_COD_ORDERS_PER_PHONE = 2;
export const MAX_OPEN_GUEST_COD_ORDERS_PER_ADDRESS = 2;

export function normalizePhoneKey(phone: string | undefined): string {
  return (phone ?? '').replace(/\D/g, '');
}

export function normalizeAddressKey(address: string | undefined): string {
  return (address ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

export function checkGuestCodAbuseLimits(
  orders: SharedOrderRecord[],
  customerPhone: string,
  shippingAddress: string
): { allowed: true } | { allowed: false; error: string } {
  const phoneKey = normalizePhoneKey(customerPhone);
  const addrKey = normalizeAddressKey(shippingAddress);

  if (phoneKey.length < 6) {
    return {
      allowed: false,
      error: 'A valid contact phone number (at least 6 digits) is required for cash-on-delivery orders.',
    };
  }

  const openCodOrders = orders.filter(
    (order) =>
      order.isGuestOrder &&
      order.paymentMethod === 'PAY_CARRIER_AT_ARRIVAL' &&
      order.status !== 'COMPLETED' &&
      order.status !== 'CANCELLED'
  );

  const matchingPhoneCount = openCodOrders.filter(
    (order) => normalizePhoneKey(order.customerPhone) === phoneKey
  ).length;
  if (matchingPhoneCount >= MAX_OPEN_GUEST_COD_ORDERS_PER_PHONE) {
    return {
      allowed: false,
      error:
        'Open cash-on-delivery order limit reached for this phone number. Complete or cancel an existing order first.',
    };
  }

  const matchingAddressCount = openCodOrders.filter(
    (order) => normalizeAddressKey(order.shippingAddress) === addrKey
  ).length;
  if (addrKey.length >= 6 && matchingAddressCount >= MAX_OPEN_GUEST_COD_ORDERS_PER_ADDRESS) {
    return {
      allowed: false,
      error:
        'Open cash-on-delivery order limit reached for this delivery address. Wait for active deliveries to complete.',
    };
  }

  return { allowed: true };
}

function maskAddressForPublicTracker(address: string): string {
  const parts = address
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length <= 1) return address;
  return parts.slice(1).join(', ');
}

export function buildPublicOrderView(order: SharedOrderRecord): PublicOrderTrackView {
  // Never leak gateway transaction IDs or full customer email/phone/street in the public tracker response.
  return {
    id: order.id,
    orderNumber: order.orderNumber,
    verificationCode: order.verificationCode,
    status: order.status,
    branchId: order.branchId || DEFAULT_BACKEND_SHOP_ID,
    branchName: order.branchName,
    fulfillmentType: order.fulfillmentType,
    paymentMethod: order.paymentMethod,
    paymentStatus: order.paymentStatus,
    paidAtMs: order.paidAtMs,
    refundedAtMs: order.refundedAtMs,
    customerFirstName: order.customerName.split(/\s+/)[0] || 'Customer',
    deliveryArea:
      order.fulfillmentType === 'PICKUP'
        ? order.shippingAddress
        : maskAddressForPublicTracker(order.shippingAddress),
    deliveryNote: order.deliveryNote ?? '',
    deliveryDistanceKm: order.deliveryDistanceKm,
    driverDeliveryFeeCents: order.driverDeliveryFeeCents,
    subtotalCents: order.subtotalCents,
    bundleDiscountCents: order.bundleDiscountCents,
    totalCents: order.totalCents,
    driverDeliveryFee: order.driverDeliveryFee,
    subtotal: order.subtotal,
    bundleDiscount: order.bundleDiscount,
    total: order.total,
    itemCount: order.itemCount,
    items: order.items,
    createdAtMs: order.createdAtMs,
    updatedAtMs: order.updatedAtMs,
    cancelledAtMs: order.cancelledAtMs,
    cancelReason: order.cancelReason,
    handoffSettledAtMs: order.handoffSettledAtMs,
  };
}
