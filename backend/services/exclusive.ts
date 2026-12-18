import { ALL_CLOTHES, type ProductItem } from '../../shared/catalog.ts';
import type { ExclusiveOrderClaim } from '../../shared/types.ts';
import type { VerifiedCaller } from '../middleware/auth.ts';
import type { ServerOrderRecord, ServerWaitlistEntry } from '../store.ts';

export const TOP_CUSTOMER_MIN_ORDERS = 2;
export const TOP_CUSTOMER_MIN_SPENT = 300;
export const TOP_CUSTOMER_MIN_UNITS = 4;

export const CURRENT_EXCLUSIVE_DROP_ID = 'DROP-002';
export const DEFAULT_DROP_INVITE_TTL_HOURS = 48;
export const DEFAULT_DROP_MAX_UNITS = 2;
export const MAX_DROP_MAX_UNITS = 5;

export interface TopCustomerMetrics {
  isEligible: boolean;
  ordersCount: number;
  totalSpent: number;
  totalUnitsBought: number;
  proofOrderIds: string[];
}

export function computeCallerTopCustomerMetrics(
  orders: ServerOrderRecord[],
  uid: string
): TopCustomerMetrics {
  const owned = orders.filter(
    (order) =>
      order.buyerUid === uid &&
      order.status === 'COMPLETED' &&
      order.paymentStatus === 'PAID'
  );
  const ordersCount = owned.length;
  const totalSpent = owned.reduce(
    (sum, order) => sum + Math.max(0, Math.round(order.total || 0)),
    0
  );
  const totalUnitsBought = owned.reduce(
    (sum, order) => sum + Math.max(0, Math.round(order.itemCount || 0)),
    0
  );
  const isEligible =
    ordersCount >= TOP_CUSTOMER_MIN_ORDERS ||
    totalSpent >= TOP_CUSTOMER_MIN_SPENT ||
    totalUnitsBought >= TOP_CUSTOMER_MIN_UNITS;

  const sorted = [...owned].sort((a, b) => b.total - a.total);
  const proofOrderIds = sorted.slice(0, 3).map((o) => o.id);

  return {
    isEligible,
    ordersCount,
    totalSpent,
    totalUnitsBought,
    proofOrderIds,
  };
}

export interface ExclusiveInspectionResult {
  exclusiveProducts: ProductItem[];
  exclusiveUnitsRequested: number;
  missingProductIds: string[];
}

export function inspectExclusiveOrderItems(
  rawItems: unknown[],
  extraProducts: ProductItem[] = []
): ExclusiveInspectionResult {
  const catalogById = new Map<string, ProductItem>();
  for (const product of ALL_CLOTHES) {
    catalogById.set(product.id, product);
  }
  for (const product of extraProducts) {
    if (product?.id) catalogById.set(product.id, product);
  }

  const exclusiveFound = new Map<string, ProductItem>();
  const missingProductIds = new Set<string>();
  let exclusiveUnitsRequested = 0;

  for (const raw of rawItems) {
    if (!raw || typeof raw !== 'object') continue;
    const rec = raw as Record<string, unknown>;
    const rawPid = rec.productId;
    if (typeof rawPid !== 'string' || !rawPid.trim()) {
      missingProductIds.add('(invalid)');
      continue;
    }
    const pid = rawPid.trim();
    const matched = catalogById.get(pid);
    if (!matched) {
      missingProductIds.add(pid);
      continue;
    }
    if (matched.isExclusive === true) {
      exclusiveFound.set(matched.id, matched);
      const qtyRaw = Number(rec.quantity);
      const qty = Number.isFinite(qtyRaw) && qtyRaw > 0 ? Math.floor(qtyRaw) : 1;
      exclusiveUnitsRequested += qty;
    }
  }

  return {
    exclusiveProducts: Array.from(exclusiveFound.values()),
    exclusiveUnitsRequested,
    missingProductIds: Array.from(missingProductIds),
  };
}

export function findExclusiveProductsInOrder(
  rawItems: unknown[],
  extraProducts: ProductItem[] = []
): ProductItem[] {
  return inspectExclusiveOrderItems(rawItems, extraProducts).exclusiveProducts;
}

export function getRemainingDropUnits(
  entry: ServerWaitlistEntry | null | undefined,
  nowMs = Date.now(),
  expectedDropId = CURRENT_EXCLUSIVE_DROP_ID
): number {
  if (!entry || entry.status !== 'INVITED') return 0;
  const entryDropId = entry.dropId || CURRENT_EXCLUSIVE_DROP_ID;
  if (entryDropId !== expectedDropId) return 0;
  if (typeof entry.expiresAtMs !== 'number' || entry.expiresAtMs <= nowMs) return 0;
  const maxUnits = typeof entry.maxUnits === 'number' ? Math.max(0, entry.maxUnits) : 0;
  const unitsClaimed =
    typeof entry.unitsClaimed === 'number' ? Math.max(0, entry.unitsClaimed) : 0;
  return Math.max(0, maxUnits - unitsClaimed);
}

export function hasActiveDropAllocation(
  entry: ServerWaitlistEntry | null | undefined,
  nowMs = Date.now(),
  expectedDropId = CURRENT_EXCLUSIVE_DROP_ID
): boolean {
  return getRemainingDropUnits(entry, nowMs, expectedDropId) > 0;
}

export type ExclusiveAccessResult =
  | {
      allowed: true;
      hasExclusiveItems: boolean;
      exclusiveClaim?: ExclusiveOrderClaim;
    }
  | {
      allowed: false;
      status: 400 | 403;
      code:
        | 'UNKNOWN_PRODUCT'
        | 'EXCLUSIVE_ACCESS_REQUIRED'
        | 'EXCLUSIVE_INVITE_EXPIRED'
        | 'EXCLUSIVE_ALLOCATION_EXHAUSTED';
      productIds: string[];
      productNames: string[];
      error: string;
    };

/**
 * Fail-closed Top-N drop allocation check:
 * - Unknown/missing SKUs fail closed (400 UNKNOWN_PRODUCT)
 * - Staff accounts do NOT bypass drop allocations
 * - Customer qualifying thresholds only grant eligibility to join the waitlist, never checkout access
 * - Only an active, non-expired INVITED allocation with sufficient remaining units passes
 */
export function checkExclusiveOrderAccess(params: {
  waitlistEntry: ServerWaitlistEntry | null | undefined;
  caller: VerifiedCaller | null | undefined;
  rawItems: unknown[];
  extraProducts?: ProductItem[];
  nowMs?: number;
  dropId?: string;
}): ExclusiveAccessResult {
  const inspection = inspectExclusiveOrderItems(
    params.rawItems,
    params.extraProducts ?? []
  );

  // Fail closed if any item ID in the bag cannot be resolved in the catalog
  if (inspection.missingProductIds.length > 0) {
    return {
      allowed: false,
      status: 400,
      code: 'UNKNOWN_PRODUCT',
      productIds: inspection.missingProductIds,
      productNames: [],
      error: `One or more garments could not be verified in the catalog (${inspection.missingProductIds.join(', ')}).`,
    };
  }

  if (inspection.exclusiveProducts.length === 0) {
    return { allowed: true, hasExclusiveItems: false };
  }

  const productIds = inspection.exclusiveProducts.map((p) => p.id);
  const productNames = inspection.exclusiveProducts.map((p) => p.name);
  const caller = params.caller;

  if (!caller || !caller.isVerified) {
    return {
      allowed: false,
      status: 403,
      code: 'EXCLUSIVE_ACCESS_REQUIRED',
      productIds,
      productNames,
      error:
        'Exclusive Drop garments require a verified account with an active Drop 002 waitlist invitation.',
    };
  }

  const nowMs = params.nowMs ?? Date.now();
  const targetDropId = params.dropId ?? CURRENT_EXCLUSIVE_DROP_ID;
  const entry = params.waitlistEntry;

  if (!entry || entry.userId !== caller.uid || entry.status !== 'INVITED') {
    return {
      allowed: false,
      status: 403,
      code: 'EXCLUSIVE_ACCESS_REQUIRED',
      productIds,
      productNames,
      error: `An active Drop 002 invitation is required to purchase exclusive garments (${productNames.join(', ')}). Qualifying Top Customers may request an allocation via the waitlist.`,
    };
  }

  const entryDropId = entry.dropId || CURRENT_EXCLUSIVE_DROP_ID;
  if (entryDropId !== targetDropId) {
    return {
      allowed: false,
      status: 403,
      code: 'EXCLUSIVE_ACCESS_REQUIRED',
      productIds,
      productNames,
      error: `Your waitlist invite is scoped to ${entryDropId}, not active drop ${targetDropId}.`,
    };
  }

  if (typeof entry.expiresAtMs !== 'number' || entry.expiresAtMs <= nowMs) {
    return {
      allowed: false,
      status: 403,
      code: 'EXCLUSIVE_INVITE_EXPIRED',
      productIds,
      productNames,
      error: `Your ${targetDropId} allocation window has expired.`,
    };
  }

  const maxUnits = typeof entry.maxUnits === 'number' ? Math.max(0, entry.maxUnits) : 0;
  const unitsClaimed =
    typeof entry.unitsClaimed === 'number' ? Math.max(0, entry.unitsClaimed) : 0;
  const remainingUnits = Math.max(0, maxUnits - unitsClaimed);
  const requestedUnits = Math.max(1, inspection.exclusiveUnitsRequested);

  if (remainingUnits <= 0 || requestedUnits > remainingUnits) {
    return {
      allowed: false,
      status: 403,
      code: 'EXCLUSIVE_ALLOCATION_EXHAUSTED',
      productIds,
      productNames,
      error:
        remainingUnits <= 0
          ? `You have already claimed your full ${maxUnits}-piece ${targetDropId} allocation.`
          : `You requested ${requestedUnits} exclusive piece(s), but only ${remainingUnits} of your ${maxUnits}-piece ${targetDropId} allocation remain(s).`,
    };
  }

  return {
    allowed: true,
    hasExclusiveItems: true,
    exclusiveClaim: {
      userId: caller.uid,
      dropId: targetDropId,
      units: requestedUnits,
    },
  };
}
