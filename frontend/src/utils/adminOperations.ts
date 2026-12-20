import { emailToMemberKey } from '../../../shared/catalog';
import type { FitSlotCategory, ProductItem } from '../data/collection';
import {
  ADMIN_EMAIL,
  isAdminEmail,
  sumSizeStockMap,
} from './adminCatalog';
import {
  STUDIO_PICKUP_LOCATION,
  type BagEntry,
  type DetailedBagItem,
  type FitSelectionMap,
  type FulfillmentType,
  type PaymentMethod,
  type PaymentStatus,
} from './catalog';
import type { LngLatPoint } from './mapboxDelivery';

import type { OrderStatus as SharedOrderStatus } from '../../../shared/types';

export type TeamMemberRole = 'ADMIN' | 'TEAM';
export type TeamMemberStatus = 'ACTIVE' | 'PAUSED';
export type OrderStatus = SharedOrderStatus;

export const ORDER_STATUS_OPTIONS: OrderStatus[] = [
  'AWAITING_STAFF_CONFIRMATION',
  'CONFIRMED',
  'PROCESSING',
  'READY_FOR_PICKUP',
  'OUT_FOR_DELIVERY',
  'SHIPPED',
  'COMPLETED',
  'CANCELLED',
];

export function formatOrderStatusLabel(status: OrderStatus): string {
  switch (status) {
    case 'AWAITING_STAFF_CONFIRMATION':
      return 'AWAITING STAFF CONFIRMATION';
    case 'CONFIRMED':
      return 'CONFIRMED';
    case 'PROCESSING':
      return 'PREPARING';
    case 'READY_FOR_PICKUP':
      return 'READY FOR PICK UP';
    case 'OUT_FOR_DELIVERY':
      return 'OUT FOR DELIVERY';
    case 'SHIPPED':
      return 'DISPATCHED';
    case 'COMPLETED':
      return 'HANDED OFF · COMPLETED';
    case 'CANCELLED':
      return 'CANCELLED · RESTOCKED';
  }
}

export const DEFAULT_BRANCH_ID = 'addis-bole';
export const DEFAULT_BRANCH_NAME = 'ADDIS STUDIO';

export function normalizeBranchId(raw?: unknown): string {
  if (typeof raw !== 'string') return DEFAULT_BRANCH_ID;
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return cleaned || DEFAULT_BRANCH_ID;
}

export function resolveBranchShortLabel(
  branchId: string | undefined,
  shops: Array<{ id: string; shortLabel?: string; name?: string }> = []
): string {
  const normalized = normalizeBranchId(branchId);
  const found = shops.find((s) => s.id === normalized);
  if (found) {
    return (found.shortLabel || found.name || normalized).trim().toUpperCase();
  }
  if (normalized === DEFAULT_BRANCH_ID) return DEFAULT_BRANCH_NAME;
  return normalized.replace(/-/g, ' ').toUpperCase();
}

export function orderMatchesBranch(
  orderBranchId: string | undefined,
  targetBranchId: string
): boolean {
  if (!targetBranchId || targetBranchId === 'ALL') return true;
  const effectiveOrderBranch =
    typeof orderBranchId === 'string' && orderBranchId.trim()
      ? normalizeBranchId(orderBranchId)
      : DEFAULT_BRANCH_ID;
  return effectiveOrderBranch === normalizeBranchId(targetBranchId);
}

export interface TeamMemberRecord {
  id: string;
  email: string;
  name: string;
  role: TeamMemberRole;
  status: TeamMemberStatus;
  branchId?: string;
  branchName?: string;
  addedBy: string;
  addedByEmail: string;
  createdAtMs?: number;
}

export interface NewTeamMemberInput {
  name: string;
  email: string;
  role: TeamMemberRole;
  branchId?: string;
  branchName?: string;
}

export interface TeamMemberFormErrors {
  name?: string;
  email?: string;
}

export interface TeamMemberWritePayload {
  id: string;
  email: string;
  name: string;
  role: TeamMemberRole;
  status: TeamMemberStatus;
  branchId: string;
  branchName?: string;
  addedBy: string;
  addedByEmail: string;
}

export interface ProductStatsRecord {
  productId: string;
  likesCount: number;
  salesCount: number;
  revenueTotal: number;
  stockOverride?: number;
  sizeStock?: Record<string, number>;
  lastOrderId?: string;
  updatedAtMs?: number;
}

export interface OrderLineItemPayload {
  productId: string;
  name: string;
  sku: string;
  size: string;
  colorVariantId?: string;
  colorName?: string;
  quantity: number;
  lineTotal: number;
}

export interface OrderRecordSummary {
  id: string;
  orderNumber: string;
  buyerUid: string;
  customerName: string;
  email: string;
  customerPhone?: string;
  shippingAddress: string;
  deliveryNote?: string;
  fulfillmentType: FulfillmentType;
  paymentMethod: PaymentMethod;
  paymentStatus?: PaymentStatus;
  braintreeTransactionId?: string;
  branchId?: string;
  branchName?: string;
  verificationCode: string;
  itemCount: number;
  subtotal: number;
  bundleDiscount: number;
  shipping: number;
  deliveryDistanceKm?: number;
  driverDeliveryFee?: number;
  deliveryCoordinates?: LngLatPoint;
  total: number;
  items: OrderLineItemPayload[];
  status: OrderStatus;
  createdAtMs?: number;
  isLocalGuestPreview?: boolean;
}

export interface ProductMetricRow {
  product: ProductItem;
  stock: number;
  salesCount: number;
  revenueTotal: number;
  likesCount: number;
}

export interface StorefrontSummaryMetrics {
  totalInventoryUnits: number;
  activeSkuCount: number;
  lowStockCount: number;
  outOfStockCount: number;
  totalUnitsSold: number;
  totalSalesRevenue: number;
  totalOrdersCount: number;
  totalLikesCount: number;
  activeTeamCount: number;
  topLikedProduct: ProductMetricRow | null;
  topSellingProduct: ProductMetricRow | null;
  perProductMetrics: ProductMetricRow[];
}

export type StorefrontSummary = StorefrontSummaryMetrics;

const SIMPLE_EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export { emailToMemberKey };

export function validateTeamMemberInput(
  input: NewTeamMemberInput,
  rootAdminEmailHint?: string
): { isValid: boolean; errors: TeamMemberFormErrors } {
  const errors: TeamMemberFormErrors = {};
  const name = input.name.trim();
  const email = input.email.trim().toLowerCase();
  const effectiveRoot = rootAdminEmailHint ?? (ADMIN_EMAIL || undefined);

  if (name.length < 1 || name.length > 80) {
    errors.name = 'Enter a team member name (1–80 characters).';
  }

  if (
    email.length < 3 ||
    email.length > 120 ||
    !SIMPLE_EMAIL_PATTERN.test(email)
  ) {
    errors.email = 'Enter a valid email address.';
  } else if (isAdminEmail(email, effectiveRoot)) {
    errors.email = `${effectiveRoot || email} is already the primary root admin.`;
  }

  return {
    isValid: Object.keys(errors).length === 0,
    errors,
  };
}

export function buildTeamMemberPayload(
  input: NewTeamMemberInput,
  addedByUid: string,
  addedByEmail: string
): TeamMemberWritePayload {
  const email = input.email.trim().toLowerCase().slice(0, 120);
  const name = input.name.trim().slice(0, 80);
  const role: TeamMemberRole = input.role === 'ADMIN' ? 'ADMIN' : 'TEAM';
  const branchId = normalizeBranchId(input.branchId);
  const branchName =
    typeof input.branchName === 'string' && input.branchName.trim()
      ? input.branchName.trim().slice(0, 64)
      : undefined;

  return {
    id: emailToMemberKey(email),
    email,
    name,
    role,
    status: 'ACTIVE',
    branchId,
    ...(branchName ? { branchName } : {}),
    addedBy: addedByUid,
    addedByEmail: addedByEmail.trim().toLowerCase().slice(0, 120),
  };
}

export function parseTeamMemberDoc(
  docId: string,
  data: Record<string, unknown>
): TeamMemberRecord | null {
  if (typeof data.email !== 'string' || !data.email.trim()) return null;
  if (typeof data.name !== 'string' || !data.name.trim()) return null;
  const role =
    data.role === 'ADMIN' || data.role === 'TEAM' ? data.role : 'TEAM';
  const status =
    data.status === 'ACTIVE' || data.status === 'PAUSED'
      ? data.status
      : 'ACTIVE';
  const branchId =
    typeof data.branchId === 'string' && data.branchId.trim()
      ? normalizeBranchId(data.branchId)
      : DEFAULT_BRANCH_ID;
  const branchName =
    typeof data.branchName === 'string' && data.branchName.trim()
      ? data.branchName.trim().slice(0, 64)
      : undefined;
  const createdAtRaw = data.createdAt as { toMillis?: () => number } | undefined;

  return {
    id: typeof data.id === 'string' && data.id ? data.id : docId,
    email: data.email.trim().toLowerCase(),
    name: data.name.trim(),
    role,
    status,
    branchId,
    ...(branchName ? { branchName } : {}),
    addedBy: typeof data.addedBy === 'string' ? data.addedBy : '',
    addedByEmail:
      typeof data.addedByEmail === 'string' ? data.addedByEmail : '',
    createdAtMs:
      createdAtRaw && typeof createdAtRaw.toMillis === 'function'
        ? createdAtRaw.toMillis()
        : undefined,
  };
}

export function parseProductStatsDoc(
  docId: string,
  data: Record<string, unknown>
): ProductStatsRecord | null {
  const productId =
    typeof data.productId === 'string' && data.productId
      ? data.productId
      : docId;
  if (!productId) return null;

  const likesCount =
    typeof data.likesCount === 'number' && Number.isFinite(data.likesCount)
      ? Math.max(0, Math.round(data.likesCount))
      : 0;
  const salesCount =
    typeof data.salesCount === 'number' && Number.isFinite(data.salesCount)
      ? Math.max(0, Math.round(data.salesCount))
      : 0;
  const revenueTotal =
    typeof data.revenueTotal === 'number' && Number.isFinite(data.revenueTotal)
      ? Math.max(0, Math.round(data.revenueTotal))
      : 0;
  const updatedAtRaw = data.updatedAt as { toMillis?: () => number } | undefined;

  return {
    productId,
    likesCount,
    salesCount,
    revenueTotal,
    lastOrderId:
      typeof data.lastOrderId === 'string' ? data.lastOrderId : undefined,
    updatedAtMs:
      updatedAtRaw && typeof updatedAtRaw.toMillis === 'function'
        ? updatedAtRaw.toMillis()
        : undefined,
  };
}

export function parseOrderRecordDoc(
  docId: string,
  data: Record<string, unknown>
): OrderRecordSummary | null {
  if (typeof data.orderNumber !== 'string' || !data.orderNumber) return null;
  if (typeof data.customerName !== 'string' || !data.customerName) return null;
  if (typeof data.total !== 'number' || !Number.isFinite(data.total)) {
    return null;
  }

  const rawItems = Array.isArray(data.items) ? data.items : [];
  const items: OrderLineItemPayload[] = rawItems
    .filter(
      (item): item is Record<string, unknown> =>
        typeof item === 'object' && item !== null
    )
    .map((item) => ({
      productId: typeof item.productId === 'string' ? item.productId : '',
      name: typeof item.name === 'string' ? item.name : 'GARMENT',
      sku: typeof item.sku === 'string' ? item.sku : '000',
      size: typeof item.size === 'string' ? item.size : 'M',
      quantity:
        typeof item.quantity === 'number' && Number.isFinite(item.quantity)
          ? Math.max(1, Math.round(item.quantity))
          : 1,
      lineTotal:
        typeof item.lineTotal === 'number' && Number.isFinite(item.lineTotal)
          ? Math.max(0, Math.round(item.lineTotal))
          : 0,
    }))
    .filter((item) => item.productId.length > 0);

  const status: OrderStatus =
    data.status === 'AWAITING_STAFF_CONFIRMATION' ||
    data.status === 'PROCESSING' ||
    data.status === 'READY_FOR_PICKUP' ||
    data.status === 'OUT_FOR_DELIVERY' ||
    data.status === 'SHIPPED' ||
    data.status === 'COMPLETED' ||
    data.status === 'CANCELLED'
      ? data.status
      : 'CONFIRMED';

  const shippingAddress =
    typeof data.shippingAddress === 'string' ? data.shippingAddress : '';

  const fulfillmentType: FulfillmentType =
    data.fulfillmentType === 'PICKUP' || data.fulfillmentType === 'DELIVERY'
      ? data.fulfillmentType
      : shippingAddress === STUDIO_PICKUP_LOCATION
        ? 'PICKUP'
        : 'DELIVERY';

  const paymentMethod: PaymentMethod =
    data.paymentMethod === 'PAY_AT_PICKUP' ||
    data.paymentMethod === 'PAY_CARRIER_AT_ARRIVAL' ||
    data.paymentMethod === 'PAYPAL_BRAINTREE'
      ? data.paymentMethod
      : fulfillmentType === 'PICKUP'
        ? 'PAYPAL_BRAINTREE'
        : 'PAY_CARRIER_AT_ARRIVAL';

  const paymentStatus: PaymentStatus =
    data.paymentStatus === 'PAID' ||
    data.paymentStatus === 'REFUNDED' ||
    data.paymentStatus === 'PENDING_PAYMENT' ||
    data.paymentStatus === 'PENDING_BRAINTREE' ||
    data.paymentStatus === 'UNPAID_ON_ARRIVAL' ||
    data.paymentStatus === 'CANCELLED'
      ? data.paymentStatus
      : paymentMethod === 'PAYPAL_BRAINTREE'
        ? 'PENDING_BRAINTREE'
        : 'UNPAID_ON_ARRIVAL';

  const braintreeTransactionId =
    typeof data.braintreeTransactionId === 'string' &&
    /^[a-zA-Z0-9_-]{4,64}$/.test(data.braintreeTransactionId.trim())
      ? data.braintreeTransactionId.trim()
      : undefined;

  const verificationCode =
    typeof data.verificationCode === 'string'
      ? data.verificationCode.trim().toUpperCase()
      : '';

  const rawCoords =
    data.deliveryCoordinates &&
    typeof data.deliveryCoordinates === 'object' &&
    !Array.isArray(data.deliveryCoordinates)
      ? (data.deliveryCoordinates as Record<string, unknown>)
      : null;
  const deliveryCoordinates: LngLatPoint | undefined =
    rawCoords &&
    typeof rawCoords.lng === 'number' &&
    typeof rawCoords.lat === 'number' &&
    Number.isFinite(rawCoords.lng) &&
    Number.isFinite(rawCoords.lat) &&
    rawCoords.lng >= -180 &&
    rawCoords.lng <= 180 &&
    rawCoords.lat >= -90 &&
    rawCoords.lat <= 90
      ? { lng: rawCoords.lng, lat: rawCoords.lat }
      : undefined;

  const createdAtRaw = data.createdAt as { toMillis?: () => number } | undefined;

  const customerPhone =
    typeof data.customerPhone === 'string' && data.customerPhone.trim().length >= 6
      ? data.customerPhone.trim().slice(0, 32)
      : undefined;
  const deliveryNote =
    typeof data.deliveryNote === 'string' && data.deliveryNote.trim().length > 0
      ? data.deliveryNote.trim().slice(0, 240)
      : undefined;
  const branchId =
    typeof data.branchId === 'string' && data.branchId.trim().length > 0
      ? normalizeBranchId(data.branchId)
      : undefined;
  const branchName =
    typeof data.branchName === 'string' && data.branchName.trim().length > 0
      ? data.branchName.trim().slice(0, 64)
      : undefined;

  return {
    id: typeof data.id === 'string' && data.id ? data.id : docId,
    orderNumber: data.orderNumber,
    buyerUid: typeof data.buyerUid === 'string' ? data.buyerUid : '',
    customerName: data.customerName,
    email: typeof data.email === 'string' ? data.email : '',
    ...(customerPhone ? { customerPhone } : {}),
    shippingAddress,
    ...(deliveryNote ? { deliveryNote } : {}),
    fulfillmentType,
    paymentMethod,
    paymentStatus,
    ...(braintreeTransactionId ? { braintreeTransactionId } : {}),
    ...(branchId ? { branchId } : {}),
    ...(branchName ? { branchName } : {}),
    verificationCode,
    itemCount:
      typeof data.itemCount === 'number' && Number.isFinite(data.itemCount)
        ? Math.max(1, Math.round(data.itemCount))
        : items.reduce((sum, item) => sum + item.quantity, 0),
    subtotal:
      typeof data.subtotal === 'number' && Number.isFinite(data.subtotal)
        ? Math.max(0, Math.round(data.subtotal))
        : Math.round(data.total),
    bundleDiscount:
      typeof data.bundleDiscount === 'number' &&
      Number.isFinite(data.bundleDiscount)
        ? Math.max(0, Math.round(data.bundleDiscount))
        : 0,
    shipping:
      typeof data.shipping === 'number' && Number.isFinite(data.shipping)
        ? Math.max(0, Math.round(data.shipping))
        : 0,
    deliveryDistanceKm:
      typeof data.deliveryDistanceKm === 'number' &&
      Number.isFinite(data.deliveryDistanceKm)
        ? Math.max(0, Math.round(data.deliveryDistanceKm * 100) / 100)
        : undefined,
    driverDeliveryFee:
      typeof data.driverDeliveryFee === 'number' &&
      Number.isFinite(data.driverDeliveryFee)
        ? Math.max(0, Math.round(data.driverDeliveryFee * 100) / 100)
        : undefined,
    deliveryCoordinates,
    total: Math.max(0, Math.round(data.total)),
    items,
    status,
    createdAtMs:
      createdAtRaw && typeof createdAtRaw.toMillis === 'function'
        ? createdAtRaw.toMillis()
        : undefined,
  };
}

const VERIFICATION_CHARSET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

export function generateVerificationCode(): string {
  const length = 6;
  let suffix = '';
  const cryptoApi = globalThis.crypto;
  if (cryptoApi && typeof cryptoApi.getRandomValues === 'function') {
    const bytes = new Uint8Array(length);
    cryptoApi.getRandomValues(bytes);
    for (let i = 0; i < length; i++) {
      const byteVal = bytes[i] ?? 0;
      suffix += VERIFICATION_CHARSET.charAt(byteVal % VERIFICATION_CHARSET.length);
    }
  } else {
    for (let i = 0; i < length; i++) {
      const idx = Math.floor(Math.random() * VERIFICATION_CHARSET.length);
      suffix += VERIFICATION_CHARSET.charAt(idx);
    }
  }
  return `BRN-${suffix}`;
}

export function normalizeVerificationCode(raw: string): string {
  const stripped = raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!stripped) return '';
  if (stripped.startsWith('BRN') && stripped.length > 3) {
    return `BRN-${stripped.slice(3, 12)}`;
  }
  if (stripped.length === 6) {
    return `BRN-${stripped}`;
  }
  return raw
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 16);
}

export function findOrderByVerificationCode(
  orders: OrderRecordSummary[],
  rawCode: string
): OrderRecordSummary | null {
  const canonical = normalizeVerificationCode(rawCode);
  const compactQuery = canonical.replace(/[^A-Z0-9]/g, '');
  if (!compactQuery) return null;

  for (const order of orders) {
    if (!order.verificationCode) continue;
    const candidateCanonical = normalizeVerificationCode(order.verificationCode);
    const candidateCompact = candidateCanonical.replace(/[^A-Z0-9]/g, '');
    if (
      candidateCanonical === canonical ||
      candidateCompact === compactQuery
    ) {
      return order;
    }
  }

  return null;
}

export function getEffectiveSizeStockMap(
  product: ProductItem,
  statsMap: Record<string, ProductStatsRecord>
): Record<string, number> | null {
  const stats = statsMap[product.id];
  if (stats?.sizeStock && Object.keys(stats.sizeStock).length > 0) {
    return stats.sizeStock;
  }
  if (product.sizeStock && Object.keys(product.sizeStock).length > 0) {
    return product.sizeStock;
  }
  return null;
}

export function getEffectiveProductStock(
  product: ProductItem,
  statsMap: Record<string, ProductStatsRecord>
): number {
  const stats = statsMap[product.id];
  if (stats && typeof stats.stockOverride === 'number') {
    return Math.max(0, stats.stockOverride);
  }
  if (stats?.sizeStock && Object.keys(stats.sizeStock).length > 0) {
    return sumSizeStockMap(stats.sizeStock);
  }
  if (typeof product.stock === 'number') {
    return Math.max(0, product.stock);
  }
  if (product.sizeStock && Object.keys(product.sizeStock).length > 0) {
    return sumSizeStockMap(product.sizeStock);
  }
  return 0;
}

export function getEffectiveStockForSize(
  product: ProductItem,
  size: string | undefined,
  statsMap: Record<string, ProductStatsRecord>
): number {
  const sizeMap = getEffectiveSizeStockMap(product, statsMap);
  if (size && sizeMap) {
    return Math.max(0, sizeMap[size] ?? 0);
  }
  return getEffectiveProductStock(product, statsMap);
}

export function getEffectiveProductLikes(
  productId: string,
  statsMap: Record<string, ProductStatsRecord>,
  unsyncedLikedIds?: Set<string>
): number {
  const remoteLikes = statsMap[productId]?.likesCount ?? 0;
  const extraGuestLike = unsyncedLikedIds?.has(productId) ? 1 : 0;
  return remoteLikes + extraGuestLike;
}

export function computeStorefrontSummary(params: {
  products: ProductItem[];
  statsMap: Record<string, ProductStatsRecord>;
  orders: OrderRecordSummary[];
  teamMembers: TeamMemberRecord[];
  unsyncedLikedIds?: Set<string>;
}): StorefrontSummaryMetrics {
  const { products, statsMap, orders, teamMembers, unsyncedLikedIds } = params;

  const perProductMetrics: ProductMetricRow[] = products.map((product) => {
    const stats = statsMap[product.id];
    return {
      product,
      stock: getEffectiveProductStock(product, statsMap),
      salesCount: stats?.salesCount ?? 0,
      revenueTotal: stats?.revenueTotal ?? 0,
      likesCount: getEffectiveProductLikes(
        product.id,
        statsMap,
        unsyncedLikedIds
      ),
    };
  });

  let totalInventoryUnits = 0;
  let lowStockCount = 0;
  let outOfStockCount = 0;
  let totalUnitsSold = 0;
  let totalSalesRevenue = 0;
  let totalLikesCount = 0;

  let topLikedProduct: ProductMetricRow | null = null;
  let topSellingProduct: ProductMetricRow | null = null;

  for (const row of perProductMetrics) {
    totalInventoryUnits += row.stock;
    if (row.stock === 0) {
      outOfStockCount += 1;
    } else if (row.stock <= 5) {
      lowStockCount += 1;
    }
    totalUnitsSold += row.salesCount;
    totalSalesRevenue += row.revenueTotal;
    totalLikesCount += row.likesCount;

    if (
      row.likesCount > 0 &&
      (!topLikedProduct || row.likesCount > topLikedProduct.likesCount)
    ) {
      topLikedProduct = row;
    }
    if (
      row.salesCount > 0 &&
      (!topSellingProduct || row.salesCount > topSellingProduct.salesCount)
    ) {
      topSellingProduct = row;
    }
  }

  // Include any stats entries for custom products that may not currently be in products list
  const activeProductIds = new Set(products.map((p) => p.id));
  for (const [productId, stats] of Object.entries(statsMap)) {
    if (!activeProductIds.has(productId)) {
      totalUnitsSold += stats.salesCount;
      totalSalesRevenue += stats.revenueTotal;
      totalLikesCount += stats.likesCount;
    }
  }

  const activeTeamCount =
    1 + teamMembers.filter((member) => member.status === 'ACTIVE').length;

  return {
    totalInventoryUnits,
    activeSkuCount: products.length,
    lowStockCount,
    outOfStockCount,
    totalUnitsSold,
    totalSalesRevenue,
    totalOrdersCount: orders.length,
    totalLikesCount,
    activeTeamCount,
    topLikedProduct,
    topSellingProduct,
    perProductMetrics,
  };
}

export interface ProductSaleDelta {
  productId: string;
  unitsSold: number;
  revenueDelta: number;
  sizeCounts: Record<string, number>;
}

export function buildProductSaleDeltas(
  detailedItems: DetailedBagItem[]
): ProductSaleDelta[] {
  const byProduct = new Map<string, ProductSaleDelta>();

  for (const item of detailedItems) {
    const existing = byProduct.get(item.product.id);
    if (existing) {
      existing.unitsSold += item.entry.quantity;
      existing.revenueDelta += Math.round(item.lineTotal);
      existing.sizeCounts[item.entry.size] =
        (existing.sizeCounts[item.entry.size] ?? 0) + item.entry.quantity;
    } else {
      byProduct.set(item.product.id, {
        productId: item.product.id,
        unitsSold: item.entry.quantity,
        revenueDelta: Math.round(item.lineTotal),
        sizeCounts: { [item.entry.size]: item.entry.quantity },
      });
    }
  }

  return Array.from(byProduct.values());
}

export function getBagQuantityForProduct(
  bag: BagEntry[],
  productId: string,
  size?: string
): number {
  return bag.reduce((sum, entry) => {
    if (entry.productId !== productId || entry.quantity <= 0) {
      return sum;
    }
    if (size && entry.size !== size) {
      return sum;
    }
    return sum + entry.quantity;
  }, 0);
}

export function getRemainingStockForProduct(
  product: ProductItem,
  bag: BagEntry[],
  statsMap: Record<string, ProductStatsRecord>,
  size?: string
): number {
  const sizeMap = getEffectiveSizeStockMap(product, statsMap);
  if (size && sizeMap) {
    const available = Math.max(0, sizeMap[size] ?? 0);
    const inBag = getBagQuantityForProduct(bag, product.id, size);
    return Math.max(0, available - inBag);
  }
  const available = getEffectiveProductStock(product, statsMap);
  const inBag = getBagQuantityForProduct(bag, product.id);
  return Math.max(0, available - inBag);
}

export interface AddToBagEligibility {
  allowed: boolean;
  availableStock: number;
  inBagQuantity: number;
  remainingStock: number;
  reason?: 'SOLD_OUT' | 'STOCK_LIMIT' | 'EXCLUSIVE_LOCKED';
}

export function getExclusiveBagQuantity(
  bag: BagEntry[],
  exclusiveProductIds: Set<string>
): number {
  return bag.reduce((sum, entry) => {
    if (entry.quantity <= 0 || !exclusiveProductIds.has(entry.productId)) {
      return sum;
    }
    return sum + entry.quantity;
  }, 0);
}

export function canAddProductToBag(params: {
  product: ProductItem;
  size?: string;
  bag: BagEntry[];
  statsMap: Record<string, ProductStatsRecord>;
  addQuantity?: number;
  hasExclusiveAccess?: boolean;
  remainingDropUnits?: number;
  exclusiveProductIds?: Set<string>;
}): AddToBagEligibility {
  const {
    product,
    size,
    bag,
    statsMap,
    hasExclusiveAccess = true,
    remainingDropUnits,
    exclusiveProductIds,
  } = params;
  const addQuantity = Math.max(1, Math.round(params.addQuantity ?? 1));
  const sizeMap = getEffectiveSizeStockMap(product, statsMap);
  const trackBySize = Boolean(size && sizeMap);

  const availableStock = trackBySize
    ? Math.max(0, sizeMap?.[size!] ?? 0)
    : getEffectiveProductStock(product, statsMap);
  const inBagQuantity = trackBySize
    ? getBagQuantityForProduct(bag, product.id, size)
    : getBagQuantityForProduct(bag, product.id);
  const remainingStock = Math.max(0, availableStock - inBagQuantity);

  if (product.isExclusive) {
    if (!hasExclusiveAccess) {
      return {
        allowed: false,
        availableStock,
        inBagQuantity,
        remainingStock,
        reason: 'EXCLUSIVE_LOCKED',
      };
    }
    if (typeof remainingDropUnits === 'number') {
      const exclusiveIds = exclusiveProductIds ?? new Set([product.id]);
      const exclusiveInBag = getExclusiveBagQuantity(bag, exclusiveIds);
      if (
        remainingDropUnits <= 0 ||
        exclusiveInBag + addQuantity > remainingDropUnits
      ) {
        return {
          allowed: false,
          availableStock,
          inBagQuantity,
          remainingStock,
          reason: 'EXCLUSIVE_LOCKED',
        };
      }
    }
  }

  if (availableStock <= 0) {
    return {
      allowed: false,
      availableStock: 0,
      inBagQuantity,
      remainingStock: 0,
      reason: 'SOLD_OUT',
    };
  }

  if (inBagQuantity + addQuantity > availableStock) {
    return {
      allowed: false,
      availableStock,
      inBagQuantity,
      remainingStock,
      reason: 'STOCK_LIMIT',
    };
  }

  return {
    allowed: true,
    availableStock,
    inBagQuantity,
    remainingStock,
  };
}

export interface FitBundleStockEligibility {
  allowed: boolean;
  soldOutNames: string[];
  limitReachedNames: string[];
  exclusiveLockedNames: string[];
}

export function canAddFitBundleToBag(
  selections: FitSelectionMap,
  products: ProductItem[],
  bag: BagEntry[],
  statsMap: Record<string, ProductStatsRecord>,
  hasExclusiveAccess = true,
  remainingDropUnits?: number
): FitBundleStockEligibility {
  const productMap = new Map(products.map((p) => [p.id, p]));
  const exclusiveProductIds = new Set(
    products.filter((p) => p.isExclusive).map((p) => p.id)
  );
  const countByBucket = new Map<
    string,
    { productId: string; size?: string; qty: number }
  >();
  let bundleExclusiveQty = 0;

  (['OUTERWEAR', 'TOPS', 'BOTTOMS'] as FitSlotCategory[]).forEach((slot) => {
    const choice = selections[slot];
    if (!choice) return;
    const product = productMap.get(choice.productId);
    if (!product) return;
    if (product.isExclusive) {
      bundleExclusiveQty += 1;
    }
    const sizeMap = getEffectiveSizeStockMap(product, statsMap);
    const bucketKey = sizeMap ? `${product.id}__${choice.size}` : product.id;
    const existing = countByBucket.get(bucketKey);
    if (existing) {
      existing.qty += 1;
    } else {
      countByBucket.set(bucketKey, {
        productId: product.id,
        size: sizeMap ? choice.size : undefined,
        qty: 1,
      });
    }
  });

  const soldOutNames: string[] = [];
  const limitReachedNames: string[] = [];
  const exclusiveLockedNames: string[] = [];
  const exclusiveInBag = getExclusiveBagQuantity(bag, exclusiveProductIds);
  const dropAllocationExceeded =
    bundleExclusiveQty > 0 &&
    typeof remainingDropUnits === 'number' &&
    exclusiveInBag + bundleExclusiveQty > remainingDropUnits;

  for (const bucket of countByBucket.values()) {
    const product = productMap.get(bucket.productId);
    if (!product) continue;
    const check = canAddProductToBag({
      product,
      size: bucket.size,
      bag,
      statsMap,
      addQuantity: bucket.qty,
      hasExclusiveAccess,
      remainingDropUnits,
      exclusiveProductIds,
    });
    const displayLabel = bucket.size
      ? `${product.name} (${bucket.size})`
      : product.name;
    if (!check.allowed || (product.isExclusive && dropAllocationExceeded)) {
      if (
        check.reason === 'EXCLUSIVE_LOCKED' ||
        (product.isExclusive && dropAllocationExceeded)
      ) {
        if (!exclusiveLockedNames.includes(product.name)) {
          exclusiveLockedNames.push(product.name);
        }
      } else if (check.reason === 'SOLD_OUT') {
        soldOutNames.push(displayLabel);
      } else {
        limitReachedNames.push(displayLabel);
      }
    }
  }

  return {
    allowed:
      soldOutNames.length === 0 &&
      limitReachedNames.length === 0 &&
      exclusiveLockedNames.length === 0,
    soldOutNames,
    limitReachedNames,
    exclusiveLockedNames,
  };
}

export interface BagStockIssue {
  entry: BagEntry;
  product: ProductItem;
  availableStock: number;
  requestedTotalForProduct: number;
  reason: 'SOLD_OUT' | 'INSUFFICIENT_STOCK' | 'EXCLUSIVE_LOCKED';
}

export interface BagStockValidationResult {
  isValid: boolean;
  soldOutProductIds: Set<string>;
  overStockProductIds: Set<string>;
  exclusiveLockedProductIds: Set<string>;
  issues: BagStockIssue[];
  blockingMessage: string | null;
}

export function validateBagStock(
  bag: BagEntry[],
  products: ProductItem[],
  statsMap: Record<string, ProductStatsRecord>,
  hasExclusiveAccess = true,
  remainingDropUnits?: number
): BagStockValidationResult {
  const productMap = new Map(products.map((p) => [p.id, p]));
  const exclusiveProductIds = new Set(
    products.filter((p) => p.isExclusive).map((p) => p.id)
  );
  const qtyByProduct = new Map<string, number>();
  const qtyByProductSize = new Map<string, number>();

  for (const entry of bag) {
    if (entry.quantity <= 0 || !productMap.has(entry.productId)) continue;
    qtyByProduct.set(
      entry.productId,
      (qtyByProduct.get(entry.productId) ?? 0) + entry.quantity
    );
    const sizeKey = `${entry.productId}__${entry.size}`;
    qtyByProductSize.set(
      sizeKey,
      (qtyByProductSize.get(sizeKey) ?? 0) + entry.quantity
    );
  }

  const totalExclusiveUnitsInBag = getExclusiveBagQuantity(
    bag,
    exclusiveProductIds
  );
  const dropQuotaExceeded =
    typeof remainingDropUnits === 'number' &&
    totalExclusiveUnitsInBag > remainingDropUnits;

  const soldOutProductIds = new Set<string>();
  const overStockProductIds = new Set<string>();
  const exclusiveLockedProductIds = new Set<string>();
  const issues: BagStockIssue[] = [];
  const soldOutNames: string[] = [];
  const overStockNames: string[] = [];
  const exclusiveLockedNames: string[] = [];

  for (const entry of bag) {
    if (entry.quantity <= 0) continue;
    const product = productMap.get(entry.productId);
    if (!product) continue;

    const sizeMap = getEffectiveSizeStockMap(product, statsMap);
    const availableStock = sizeMap
      ? Math.max(0, sizeMap[entry.size] ?? 0)
      : getEffectiveProductStock(product, statsMap);
    const requestedTotalForProduct = sizeMap
      ? (qtyByProductSize.get(`${product.id}__${entry.size}`) ?? entry.quantity)
      : (qtyByProduct.get(product.id) ?? entry.quantity);
    const issueLabel = sizeMap ? `${product.name} (${entry.size})` : product.name;

    if (product.isExclusive && (!hasExclusiveAccess || dropQuotaExceeded)) {
      if (!exclusiveLockedProductIds.has(product.id)) {
        exclusiveLockedProductIds.add(product.id);
        exclusiveLockedNames.push(product.name);
      }
      issues.push({
        entry,
        product,
        availableStock,
        requestedTotalForProduct,
        reason: 'EXCLUSIVE_LOCKED',
      });
    } else if (availableStock <= 0) {
      if (!soldOutProductIds.has(product.id)) {
        soldOutProductIds.add(product.id);
        soldOutNames.push(issueLabel);
      }
      issues.push({
        entry,
        product,
        availableStock: 0,
        requestedTotalForProduct,
        reason: 'SOLD_OUT',
      });
    } else if (requestedTotalForProduct > availableStock) {
      if (!overStockProductIds.has(product.id)) {
        overStockProductIds.add(product.id);
        overStockNames.push(`${issueLabel} (${availableStock} left)`);
      }
      issues.push({
        entry,
        product,
        availableStock,
        requestedTotalForProduct,
        reason: 'INSUFFICIENT_STOCK',
      });
    }
  }

  let blockingMessage: string | null = null;
  if (exclusiveLockedNames.length > 0) {
    blockingMessage =
      hasExclusiveAccess && dropQuotaExceeded
        ? `Drop allocation limit (${remainingDropUnits} piece${remainingDropUnits === 1 ? '' : 's'} remaining) exceeded for ${exclusiveLockedNames.join(', ')}. Reduce exclusive pieces before checkout.`
        : `Exclusive garment${exclusiveLockedNames.length === 1 ? '' : 's'} reserved for invited Top Customers (${exclusiveLockedNames.join(', ')}). Sign in with an invited account or remove before checkout.`;
  } else if (soldOutNames.length > 0) {
    blockingMessage = `Sold-out garment${soldOutNames.length === 1 ? '' : 's'} in bag (${soldOutNames.join(', ')}). Remove sold-out items before checkout.`;
  } else if (overStockNames.length > 0) {
    blockingMessage = `Quantity exceeds available stock for ${overStockNames.join(', ')}.`;
  }

  return {
    isValid: issues.length === 0,
    soldOutProductIds,
    overStockProductIds,
    exclusiveLockedProductIds,
    issues,
    blockingMessage,
  };
}

export const GUEST_PREVIEW_ORDERS_STORAGE_KEY = 'bernos_guest_orders_v1';
export const GUEST_ORDER_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
export const DELIVERY_SELECTION_STORAGE_KEY = 'bernos_delivery_selection_v1';

interface StoredGuestOrderRecord extends OrderRecordSummary {
  savedAtMs?: number;
}

export function getLocalGuestOrders(nowMs: number = Date.now()): OrderRecordSummary[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(GUEST_PREVIEW_ORDERS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const validRecords: OrderRecordSummary[] = [];
    let prunedExpired = false;

    for (const entry of parsed) {
      if (
        !entry ||
        typeof entry !== 'object' ||
        typeof (entry as StoredGuestOrderRecord).id !== 'string' ||
        typeof (entry as StoredGuestOrderRecord).verificationCode !== 'string'
      ) {
        prunedExpired = true;
        continue;
      }
      const typed = entry as StoredGuestOrderRecord;
      const anchorMs =
        typeof typed.savedAtMs === 'number' && Number.isFinite(typed.savedAtMs)
          ? typed.savedAtMs
          : typeof typed.createdAtMs === 'number' && Number.isFinite(typed.createdAtMs)
            ? typed.createdAtMs
            : 0;

      if (anchorMs <= 0 || nowMs - anchorMs > GUEST_ORDER_TTL_MS) {
        prunedExpired = true;
        continue;
      }
      validRecords.push({ ...typed, isLocalGuestPreview: true });
    }

    if (prunedExpired) {
      if (validRecords.length === 0) {
        window.localStorage.removeItem(GUEST_PREVIEW_ORDERS_STORAGE_KEY);
      } else {
        window.localStorage.setItem(
          GUEST_PREVIEW_ORDERS_STORAGE_KEY,
          JSON.stringify(validRecords)
        );
      }
    }
    return validRecords;
  } catch (err) {
    console.warn('Could not read local guest orders:', err instanceof Error ? err.message : err);
    return [];
  }
}

export function saveLocalGuestOrder(
  order: OrderRecordSummary,
  nowMs: number = Date.now()
): void {
  if (typeof window === 'undefined') return;
  try {
    const existing = getLocalGuestOrders(nowMs).filter(
      (item) => item.id !== order.id
    );
    const stamped: StoredGuestOrderRecord = {
      ...order,
      savedAtMs: nowMs,
      isLocalGuestPreview: true,
    };
    const next = [stamped, ...existing].slice(0, 20);
    window.localStorage.setItem(
      GUEST_PREVIEW_ORDERS_STORAGE_KEY,
      JSON.stringify(next)
    );
  } catch (err) {
    console.warn('Could not save local guest order:', err instanceof Error ? err.message : err);
  }
}

export function clearLocalGuestOrders(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(GUEST_PREVIEW_ORDERS_STORAGE_KEY);
  } catch (err) {
    console.warn('Could not clear local guest orders:', err instanceof Error ? err.message : err);
  }
}

export function clearPersistedDeliverySelection(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(DELIVERY_SELECTION_STORAGE_KEY);
  } catch (err) {
    console.warn('Could not clear persisted delivery selection:', err instanceof Error ? err.message : err);
  }
}

export function findLocalGuestOrderByCode(
  rawCode: string
): OrderRecordSummary | null {
  return findOrderByVerificationCode(getLocalGuestOrders(), rawCode);
}

export function updateLocalGuestOrderStatus(
  orderId: string,
  status: OrderStatus
): void {
  if (typeof window === 'undefined') return;
  try {
    const existing = getLocalGuestOrders();
    const updated = existing.map((order) =>
      order.id === orderId ? { ...order, status } : order
    );
    window.localStorage.setItem(
      GUEST_PREVIEW_ORDERS_STORAGE_KEY,
      JSON.stringify(updated)
    );
  } catch (err) {
    console.warn('Could not update local guest order status:', err instanceof Error ? err.message : err);
  }
}
