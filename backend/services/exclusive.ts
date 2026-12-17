import { ALL_CLOTHES, type ProductItem } from '../../shared/catalog.ts';
import type { VerifiedCaller } from '../middleware/auth.ts';
import type { BackendDatabaseState, ServerOrderRecord } from '../store.ts';

export const TOP_CUSTOMER_MIN_ORDERS = 2;
export const TOP_CUSTOMER_MIN_SPENT = 300;
export const TOP_CUSTOMER_MIN_UNITS = 4;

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

export function findExclusiveProductsInOrder(
  rawItems: unknown[],
  extraProducts: ProductItem[] = []
): ProductItem[] {
  const catalogById = new Map<string, ProductItem>();
  for (const product of ALL_CLOTHES) {
    catalogById.set(product.id, product);
  }
  for (const product of extraProducts) {
    if (product?.id) catalogById.set(product.id, product);
  }

  const exclusiveFound = new Map<string, ProductItem>();
  for (const raw of rawItems) {
    if (!raw || typeof raw !== 'object') continue;
    const pid = (raw as Record<string, unknown>).productId;
    if (typeof pid !== 'string') continue;
    const matched = catalogById.get(pid.trim());
    if (matched?.isExclusive === true) {
      exclusiveFound.set(matched.id, matched);
    }
  }
  return Array.from(exclusiveFound.values());
}

export type ExclusiveAccessResult =
  | { allowed: true; hasExclusiveItems: boolean }
  | {
      allowed: false;
      status: 403;
      code: 'EXCLUSIVE_ACCESS_REQUIRED';
      productIds: string[];
      productNames: string[];
      error: string;
    };

export function checkExclusiveOrderAccess(params: {
  state: BackendDatabaseState;
  caller: VerifiedCaller | null | undefined;
  rawItems: unknown[];
  extraProducts?: ProductItem[];
}): ExclusiveAccessResult {
  const exclusiveItems = findExclusiveProductsInOrder(
    params.rawItems,
    params.extraProducts ?? []
  );
  if (exclusiveItems.length === 0) {
    return { allowed: true, hasExclusiveItems: false };
  }

  const productIds = exclusiveItems.map((p) => p.id);
  const productNames = exclusiveItems.map((p) => p.name);
  const caller = params.caller;

  if (!caller || !caller.isVerified) {
    return {
      allowed: false,
      status: 403,
      code: 'EXCLUSIVE_ACCESS_REQUIRED',
      productIds,
      productNames,
      error:
        'Exclusive VIP drop garments require a verified Top Customer or approved waitlist account.',
    };
  }

  if (caller.isRootAdmin || caller.isAdminManager || caller.isTeamAuthorized) {
    return { allowed: true, hasExclusiveItems: true };
  }

  const hasWaitlistInvite = params.state.waitlist.some(
    (entry) => entry.userId === caller.uid && entry.status === 'INVITED'
  );
  if (hasWaitlistInvite) {
    return { allowed: true, hasExclusiveItems: true };
  }

  const metrics = computeCallerTopCustomerMetrics(params.state.orders, caller.uid);
  if (metrics.isEligible) {
    return { allowed: true, hasExclusiveItems: true };
  }

  return {
    allowed: false,
    status: 403,
    code: 'EXCLUSIVE_ACCESS_REQUIRED',
    productIds,
    productNames,
    error: `Top Customer status (2 completed paid orders, $300+ spent, or 4 pieces bought) or an approved Drop invitation is required to purchase exclusive garments (${productNames.join(', ')}).`,
  };
}
