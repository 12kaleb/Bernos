import type { FitSlotCategory } from '../data/collection';
import type { OrderRecordSummary } from './adminOperations';

export const TOP_CUSTOMER_MIN_ORDERS = 2;
export const TOP_CUSTOMER_MIN_SPENT = 300;
export const TOP_CUSTOMER_MIN_UNITS = 4;

export const CURRENT_EXCLUSIVE_DROP_ID = 'DROP-002';
export const DEFAULT_DROP_INVITE_TTL_HOURS = 48;
export const DEFAULT_DROP_MAX_UNITS = 2;
export const MAX_DROP_MAX_UNITS = 5;

export type WaitlistStatus = 'WAITING' | 'INVITED';
export type WaitlistPreferredCategory = FitSlotCategory | 'ALL';

export interface CustomerStatsRecord {
  userId: string;
  ordersCount: number;
  totalUnitsBought: number;
  totalSpent: number;
  lastOrderId?: string;
  updatedAtMs?: number;
}

export interface TopCustomerEvaluation {
  isEligible: boolean;
  ordersCount: number;
  totalSpent: number;
  totalUnitsBought: number;
  qualifiedBy: 'ORDERS' | 'SPEND' | 'UNITS' | null;
  ordersProgressPct: number;
  spendProgressPct: number;
  unitsProgressPct: number;
  summaryLine: string;
  proofOrderIds: string[];
}

export interface ExclusiveWaitlistEntry {
  id: string;
  userId: string;
  customerName: string;
  email: string;
  preferredCategory: WaitlistPreferredCategory;
  preferredSize: string;
  ordersCount: number;
  totalSpent: number;
  totalUnitsBought: number;
  proofOrderIds: string[];
  status: WaitlistStatus;
  dropId?: string;
  invitedAtMs?: number;
  expiresAtMs?: number;
  maxUnits?: number;
  unitsClaimed?: number;
  createdAtMs?: number;
  updatedAtMs?: number;
}

export interface TopCustomerLeaderboardRow {
  buyerUid: string;
  customerName: string;
  email: string;
  ordersCount: number;
  totalSpent: number;
  totalUnitsBought: number;
  isEligible: boolean;
  onWaitlist: boolean;
  waitlistStatus?: WaitlistStatus;
}

const VALID_PREFERRED_CATEGORIES = new Set<WaitlistPreferredCategory>([
  'ALL',
  'OUTERWEAR',
  'TOPS',
  'BOTTOMS',
]);

const VALID_WAITLIST_SIZES = new Set([
  'S',
  'M',
  'L',
  'XL',
  '28',
  '30',
  '32',
  '34',
]);

export function isQualifyingCompletedPaidOrder(
  order: Pick<OrderRecordSummary, 'status' | 'paymentStatus'>
): boolean {
  return order.status === 'COMPLETED' && order.paymentStatus === 'PAID';
}

export function evaluateTopCustomerEligibility(
  userOrders: OrderRecordSummary[],
  customerStats?: CustomerStatsRecord | null
): TopCustomerEvaluation {
  const qualifyingOrders = userOrders.filter(isQualifyingCompletedPaidOrder);
  const ordersFromHistory = qualifyingOrders.length;
  const spentFromHistory = qualifyingOrders.reduce(
    (sum, order) => sum + Math.max(0, Math.round(order.total || 0)),
    0
  );
  const unitsFromHistory = qualifyingOrders.reduce(
    (sum, order) => sum + Math.max(0, Math.round(order.itemCount || 0)),
    0
  );

  const ordersCount = Math.max(
    ordersFromHistory,
    customerStats?.ordersCount ?? 0
  );
  const totalSpent = Math.max(spentFromHistory, customerStats?.totalSpent ?? 0);
  const totalUnitsBought = Math.max(
    unitsFromHistory,
    customerStats?.totalUnitsBought ?? 0
  );

  let qualifiedBy: TopCustomerEvaluation['qualifiedBy'] = null;
  if (ordersCount >= TOP_CUSTOMER_MIN_ORDERS) {
    qualifiedBy = 'ORDERS';
  } else if (totalSpent >= TOP_CUSTOMER_MIN_SPENT) {
    qualifiedBy = 'SPEND';
  } else if (totalUnitsBought >= TOP_CUSTOMER_MIN_UNITS) {
    qualifiedBy = 'UNITS';
  }

  const isEligible = qualifiedBy !== null;

  // Select up to 2 valid order IDs to serve as proof when legacy orders predate /customerStats
  const sortedOrders = [...qualifyingOrders].sort((a, b) => b.total - a.total);
  const bigOrder = sortedOrders.find(
    (order) =>
      order.total >= TOP_CUSTOMER_MIN_SPENT ||
      order.itemCount >= TOP_CUSTOMER_MIN_UNITS
  );
  const proofOrderIds: string[] = [];
  if (bigOrder?.id) {
    proofOrderIds.push(bigOrder.id);
  }
  for (const order of sortedOrders) {
    if (proofOrderIds.length >= 2) break;
    if (order.id && !proofOrderIds.includes(order.id)) {
      proofOrderIds.push(order.id);
    }
  }

  const ordersProgressPct = Math.min(
    100,
    Math.round((ordersCount / TOP_CUSTOMER_MIN_ORDERS) * 100)
  );
  const spendProgressPct = Math.min(
    100,
    Math.round((totalSpent / TOP_CUSTOMER_MIN_SPENT) * 100)
  );
  const unitsProgressPct = Math.min(
    100,
    Math.round((totalUnitsBought / TOP_CUSTOMER_MIN_UNITS) * 100)
  );

  const summaryLine = isEligible
    ? `VIP VERIFIED · ${ordersCount} ORDER${ordersCount === 1 ? '' : 'S'} · $${totalSpent} SPENT · ${totalUnitsBought} PIECE${totalUnitsBought === 1 ? '' : 'S'}`
    : `${ordersCount}/${TOP_CUSTOMER_MIN_ORDERS} ORDERS · $${totalSpent}/$${TOP_CUSTOMER_MIN_SPENT} SPENT · ${totalUnitsBought}/${TOP_CUSTOMER_MIN_UNITS} PIECES`;

  return {
    isEligible,
    ordersCount,
    totalSpent,
    totalUnitsBought,
    qualifiedBy,
    ordersProgressPct,
    spendProgressPct,
    unitsProgressPct,
    summaryLine,
    proofOrderIds,
  };
}

export function parseCustomerStatsDoc(
  docId: string,
  data: Record<string, unknown>
): CustomerStatsRecord | null {
  const userId =
    typeof data.userId === 'string' && data.userId.trim()
      ? data.userId.trim()
      : docId;
  if (!userId) return null;

  const ordersCount =
    typeof data.ordersCount === 'number' && Number.isFinite(data.ordersCount)
      ? Math.max(0, Math.round(data.ordersCount))
      : 0;
  const totalUnitsBought =
    typeof data.totalUnitsBought === 'number' &&
    Number.isFinite(data.totalUnitsBought)
      ? Math.max(0, Math.round(data.totalUnitsBought))
      : 0;
  const totalSpent =
    typeof data.totalSpent === 'number' && Number.isFinite(data.totalSpent)
      ? Math.max(0, Math.round(data.totalSpent))
      : 0;
  const updatedAtRaw = data.updatedAt as { toMillis?: () => number } | undefined;

  return {
    userId,
    ordersCount,
    totalUnitsBought,
    totalSpent,
    lastOrderId:
      typeof data.lastOrderId === 'string' ? data.lastOrderId : undefined,
    updatedAtMs:
      updatedAtRaw && typeof updatedAtRaw.toMillis === 'function'
        ? updatedAtRaw.toMillis()
        : undefined,
  };
}

function parseTimestampMs(raw: unknown): number | undefined {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    return raw;
  }
  if (typeof raw === 'string' && raw.trim()) {
    const parsed = Date.parse(raw);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
  }
  if (raw && typeof (raw as { toMillis?: () => number }).toMillis === 'function') {
    const millis = (raw as { toMillis: () => number }).toMillis();
    return Number.isFinite(millis) && millis > 0 ? millis : undefined;
  }
  return undefined;
}

export function getRemainingDropUnits(
  entry: ExclusiveWaitlistEntry | null | undefined,
  nowMs = Date.now(),
  expectedDropId = CURRENT_EXCLUSIVE_DROP_ID
): number {
  if (!entry || entry.status !== 'INVITED') return 0;
  const entryDropId = entry.dropId || CURRENT_EXCLUSIVE_DROP_ID;
  if (entryDropId !== expectedDropId) return 0;
  if (typeof entry.expiresAtMs !== 'number' || entry.expiresAtMs <= nowMs) return 0;
  const maxUnits =
    typeof entry.maxUnits === 'number' && Number.isFinite(entry.maxUnits)
      ? Math.max(0, Math.floor(entry.maxUnits))
      : 0;
  const unitsClaimed =
    typeof entry.unitsClaimed === 'number' && Number.isFinite(entry.unitsClaimed)
      ? Math.max(0, Math.floor(entry.unitsClaimed))
      : 0;
  return Math.max(0, maxUnits - unitsClaimed);
}

export function hasActiveDropAllocation(
  entry: ExclusiveWaitlistEntry | null | undefined,
  nowMs = Date.now(),
  expectedDropId = CURRENT_EXCLUSIVE_DROP_ID
): boolean {
  return getRemainingDropUnits(entry, nowMs, expectedDropId) > 0;
}

export function parseExclusiveWaitlistDoc(
  docId: string,
  data: Record<string, unknown>
): ExclusiveWaitlistEntry | null {
  const rawEmail = typeof data.email === 'string' ? data.email : '';
  const rawName =
    typeof data.customerName === 'string'
      ? data.customerName
      : typeof data.customer_name === 'string'
        ? data.customer_name
        : '';
  if (!rawEmail.trim()) return null;
  if (!rawName.trim()) return null;

  const userIdRaw =
    typeof data.userId === 'string' && data.userId.trim()
      ? data.userId.trim()
      : typeof data.user_id === 'string' && data.user_id.trim()
        ? data.user_id.trim()
        : docId;
  const rawCategory = data.preferredCategory ?? data.preferred_category;
  const preferredCategory =
    typeof rawCategory === 'string' &&
    VALID_PREFERRED_CATEGORIES.has(rawCategory as WaitlistPreferredCategory)
      ? (rawCategory as WaitlistPreferredCategory)
      : 'ALL';

  const rawSize = data.preferredSize ?? data.preferred_size;
  const preferredSize =
    typeof rawSize === 'string' && VALID_WAITLIST_SIZES.has(rawSize.trim())
      ? rawSize.trim()
      : 'L';

  const status: WaitlistStatus =
    data.status === 'INVITED' ? 'INVITED' : 'WAITING';

  const rawProof = data.proofOrderIds ?? data.proof_order_ids;
  const proofOrderIds = Array.isArray(rawProof)
    ? rawProof
        .filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
        .slice(0, 3)
    : [];

  const ordersRaw = Number(data.ordersCount ?? data.orders_count);
  const spentRaw = Number(data.totalSpent ?? data.total_spent);
  const unitsRaw = Number(data.totalUnitsBought ?? data.total_units_bought);
  const maxUnitsRaw = Number(data.maxUnits ?? data.max_units);
  const unitsClaimedRaw = Number(data.unitsClaimed ?? data.units_claimed);

  const dropIdRaw = data.dropId ?? data.drop_id;
  const dropId =
    typeof dropIdRaw === 'string' && dropIdRaw.trim()
      ? dropIdRaw.trim().toUpperCase()
      : CURRENT_EXCLUSIVE_DROP_ID;

  const invitedAtMs = parseTimestampMs(
    data.invitedAtMs ?? data.invited_at ?? data.invitedAt
  );
  const expiresAtMs = parseTimestampMs(
    data.expiresAtMs ?? data.expires_at ?? data.expiresAt
  );
  const createdAtMs = parseTimestampMs(
    data.createdAtMs ?? data.created_at ?? data.createdAt
  );
  const updatedAtMs = parseTimestampMs(
    data.updatedAtMs ?? data.updated_at ?? data.updatedAt
  );

  return {
    id: typeof data.id === 'string' && data.id ? data.id : docId,
    userId: userIdRaw,
    customerName: rawName.trim(),
    email: rawEmail.trim().toLowerCase(),
    preferredCategory,
    preferredSize,
    ordersCount: Number.isFinite(ordersRaw) ? Math.max(0, Math.round(ordersRaw)) : 0,
    totalSpent: Number.isFinite(spentRaw) ? Math.max(0, Math.round(spentRaw)) : 0,
    totalUnitsBought: Number.isFinite(unitsRaw)
      ? Math.max(0, Math.round(unitsRaw))
      : 0,
    proofOrderIds,
    status,
    dropId,
    ...(invitedAtMs !== undefined ? { invitedAtMs } : {}),
    ...(expiresAtMs !== undefined ? { expiresAtMs } : {}),
    ...(Number.isFinite(maxUnitsRaw)
      ? { maxUnits: Math.max(0, Math.floor(maxUnitsRaw)) }
      : {}),
    ...(Number.isFinite(unitsClaimedRaw)
      ? { unitsClaimed: Math.max(0, Math.floor(unitsClaimedRaw)) }
      : {}),
    ...(createdAtMs !== undefined ? { createdAtMs } : {}),
    ...(updatedAtMs !== undefined ? { updatedAtMs } : {}),
  };
}

export function buildTopCustomerLeaderboard(
  orders: OrderRecordSummary[],
  waitlistEntries: ExclusiveWaitlistEntry[]
): TopCustomerLeaderboardRow[] {
  const waitlistByUid = new Map(
    waitlistEntries.map((entry) => [entry.userId, entry])
  );
  const waitlistByEmail = new Map(
    waitlistEntries.map((entry) => [entry.email.toLowerCase(), entry])
  );

  const byCustomer = new Map<
    string,
    {
      buyerUid: string;
      customerName: string;
      email: string;
      ordersCount: number;
      totalSpent: number;
      totalUnitsBought: number;
    }
  >();

  for (const order of orders) {
    if (!isQualifyingCompletedPaidOrder(order)) continue;
    const key = order.buyerUid || order.email.toLowerCase();
    if (!key) continue;
    const existing = byCustomer.get(key);
    if (existing) {
      existing.ordersCount += 1;
      existing.totalSpent += Math.max(0, Math.round(order.total || 0));
      existing.totalUnitsBought += Math.max(0, Math.round(order.itemCount || 0));
      if (order.customerName) {
        existing.customerName = order.customerName;
      }
    } else {
      byCustomer.set(key, {
        buyerUid: order.buyerUid || key,
        customerName: order.customerName || 'BERNOS MEMBER',
        email: order.email.toLowerCase(),
        ordersCount: 1,
        totalSpent: Math.max(0, Math.round(order.total || 0)),
        totalUnitsBought: Math.max(0, Math.round(order.itemCount || 0)),
      });
    }
  }

  for (const entry of waitlistEntries) {
    const key = entry.userId || entry.email.toLowerCase();
    if (!key || byCustomer.has(key)) continue;
    byCustomer.set(key, {
      buyerUid: entry.userId,
      customerName: entry.customerName,
      email: entry.email,
      ordersCount: entry.ordersCount,
      totalSpent: entry.totalSpent,
      totalUnitsBought: entry.totalUnitsBought,
    });
  }

  return Array.from(byCustomer.values())
    .map((row) => {
      const matchedWaitlist =
        waitlistByUid.get(row.buyerUid) ?? waitlistByEmail.get(row.email);
      const isEligible =
        row.ordersCount >= TOP_CUSTOMER_MIN_ORDERS ||
        row.totalSpent >= TOP_CUSTOMER_MIN_SPENT ||
        row.totalUnitsBought >= TOP_CUSTOMER_MIN_UNITS;
      return {
        ...row,
        isEligible,
        onWaitlist: Boolean(matchedWaitlist),
        waitlistStatus: matchedWaitlist?.status,
      };
    })
    .sort((a, b) => {
      if (b.totalSpent !== a.totalSpent) return b.totalSpent - a.totalSpent;
      return b.ordersCount - a.ordersCount;
    });
}
