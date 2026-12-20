import type { ProductItem } from '../../shared/catalog.ts';
import { centsToDollars } from '../../shared/money.ts';
import type {
  AdminAnalyticsSummary,
  AnalyticsBranchRow,
  AnalyticsBreakdownRow,
  AnalyticsLowStockVelocityRow,
  AnalyticsTopProductRow,
  AnalyticsTrendPoint,
  ProductStockEntry,
  ReturnRequestRecord,
  StockUrgencyLevel,
} from '../../shared/types.ts';
import type { ServerOrderRecord } from '../store.ts';

const DAY_MS = 86_400_000;

export function normalizeAnalyticsDays(raw: unknown): number {
  const num = Number(raw);
  if (num === 7 || num === 30 || num === 90) return num;
  return 30;
}

function toUtcDateKey(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

function formatShortDateLabel(dateKey: string): string {
  const [, month, day] = dateKey.split('-');
  if (!month || !day) return dateKey;
  return `${Number(month)}/${Number(day)}`;
}

const URGENCY_RANK: Record<StockUrgencyLevel, number> = {
  OUT: 0,
  CRITICAL: 1,
  LOW: 2,
  HEALTHY: 3,
};

function classifyStockUrgency(
  currentStock: number,
  daysOfCover: number | null
): StockUrgencyLevel {
  if (currentStock <= 0) return 'OUT';
  if (currentStock <= 2 || (daysOfCover !== null && daysOfCover <= 7)) return 'CRITICAL';
  if (currentStock <= 6 || (daysOfCover !== null && daysOfCover <= 14)) return 'LOW';
  return 'HEALTHY';
}

export function computeAdminAnalytics(params: {
  orders: ServerOrderRecord[];
  stockSnapshot: Record<string, ProductStockEntry>;
  products: ProductItem[];
  returns?: ReturnRequestRecord[];
  branchFilter?: string;
  days?: number;
  nowMs?: number;
}): AdminAnalyticsSummary {
  const windowDays = normalizeAnalyticsDays(params.days);
  const nowMs = params.nowMs ?? Date.now();
  const todayUtcStartMs = Date.UTC(
    new Date(nowMs).getUTCFullYear(),
    new Date(nowMs).getUTCMonth(),
    new Date(nowMs).getUTCDate()
  );
  const windowStartMs = todayUtcStartMs - (windowDays - 1) * DAY_MS;
  const branchFilter = params.branchFilter?.trim() || undefined;

  const scopedOrders = params.orders.filter((order) => {
    if (branchFilter && order.branchId !== branchFilter) return false;
    return order.createdAtMs >= windowStartMs && order.createdAtMs <= nowMs + DAY_MS;
  });

  const activeOrders = scopedOrders.filter((o) => o.status !== 'CANCELLED');
  const cancelledCount = scopedOrders.length - activeOrders.length;

  let revenueCents = 0;
  let unitsSold = 0;

  const trendMap = new Map<string, AnalyticsTrendPoint>();
  for (let i = 0; i < windowDays; i += 1) {
    const key = toUtcDateKey(windowStartMs + i * DAY_MS);
    trendMap.set(key, {
      date: key,
      label: formatShortDateLabel(key),
      revenueCents: 0,
      revenue: 0,
      orders: 0,
      units: 0,
    });
  }

  const branchMap = new Map<string, AnalyticsBranchRow>();
  const productSalesMap = new Map<string, AnalyticsTopProductRow>();
  const sizeMap = new Map<string, AnalyticsBreakdownRow>();
  const colorMap = new Map<string, AnalyticsBreakdownRow>();
  const unitsByProductId = new Map<string, number>();

  for (const order of activeOrders) {
    const orderTotal = Math.max(0, Math.round(order.totalCents || 0));
    revenueCents += orderTotal;
    const orderUnits = order.items.reduce(
      (sum, item) => sum + Math.max(0, Math.round(item.quantity || 0)),
      0
    );
    unitsSold += orderUnits;

    const dayKey = toUtcDateKey(order.createdAtMs);
    const trendBucket = trendMap.get(dayKey);
    if (trendBucket) {
      trendBucket.revenueCents += orderTotal;
      trendBucket.revenue = centsToDollars(trendBucket.revenueCents);
      trendBucket.orders += 1;
      trendBucket.units += orderUnits;
    }

    const bKey = order.branchId || 'unassigned';
    const branchRow = branchMap.get(bKey) ?? {
      branchId: bKey,
      branchName: order.branchName || bKey,
      revenueCents: 0,
      revenue: 0,
      orderCount: 0,
      aovCents: 0,
      aov: 0,
      pendingCount: 0,
    };
    branchRow.revenueCents += orderTotal;
    branchRow.revenue = centsToDollars(branchRow.revenueCents);
    branchRow.orderCount += 1;
    if (
      order.status === 'AWAITING_STAFF_CONFIRMATION' ||
      order.status === 'CONFIRMED' ||
      order.status === 'PROCESSING'
    ) {
      branchRow.pendingCount += 1;
    }
    branchMap.set(bKey, branchRow);

    for (const item of order.items) {
      const qty = Math.max(0, Math.round(item.quantity || 0));
      if (qty <= 0) continue;
      const lineCents = Math.max(0, Math.round(item.lineTotalCents || 0));

      unitsByProductId.set(item.productId, (unitsByProductId.get(item.productId) ?? 0) + qty);

      const prodRow = productSalesMap.get(item.productId) ?? {
        productId: item.productId,
        name: item.name,
        sku: item.sku || '000',
        units: 0,
        revenueCents: 0,
        revenue: 0,
      };
      prodRow.units += qty;
      prodRow.revenueCents += lineCents;
      prodRow.revenue = centsToDollars(prodRow.revenueCents);
      productSalesMap.set(item.productId, prodRow);

      const sizeKey = (item.size || 'STD').trim().toUpperCase();
      const sRow = sizeMap.get(sizeKey) ?? {
        label: sizeKey,
        units: 0,
        revenueCents: 0,
        revenue: 0,
      };
      sRow.units += qty;
      sRow.revenueCents += lineCents;
      sRow.revenue = centsToDollars(sRow.revenueCents);
      sizeMap.set(sizeKey, sRow);

      const colorKey = (item.colorName || 'Default').trim();
      const cRow = colorMap.get(colorKey) ?? {
        label: colorKey,
        units: 0,
        revenueCents: 0,
        revenue: 0,
      };
      cRow.units += qty;
      cRow.revenueCents += lineCents;
      cRow.revenue = centsToDollars(cRow.revenueCents);
      colorMap.set(colorKey, cRow);
    }
  }

  const branchBreakdown: AnalyticsBranchRow[] = [...branchMap.values()]
    .map((row) => {
      const aovCents = row.orderCount > 0 ? Math.round(row.revenueCents / row.orderCount) : 0;
      return {
        ...row,
        aovCents,
        aov: centsToDollars(aovCents),
      };
    })
    .sort((a, b) => b.revenueCents - a.revenueCents);

  const byUnitsThenRevenue = <T extends { units: number; revenueCents: number }>(a: T, b: T) =>
    b.units !== a.units ? b.units - a.units : b.revenueCents - a.revenueCents;

  const topProducts = [...productSalesMap.values()].sort(byUnitsThenRevenue).slice(0, 10);
  const topSizes = [...sizeMap.values()].sort(byUnitsThenRevenue).slice(0, 12);
  const topColors = [...colorMap.values()].sort(byUnitsThenRevenue).slice(0, 10);

  const dedupedProducts = new Map<string, ProductItem>();
  for (const prod of params.products) {
    if (prod?.id) dedupedProducts.set(prod.id, prod);
  }

  const lowStockVelocity: AnalyticsLowStockVelocityRow[] = [...dedupedProducts.values()]
    .map((prod) => {
      const stockEntry = params.stockSnapshot[prod.id];
      const currentStock = Math.max(
        0,
        Math.round(stockEntry?.stock ?? prod.stock ?? 0)
      );
      const soldInWindow = unitsByProductId.get(prod.id) ?? 0;
      const dailyVelocity = Math.round((soldInWindow / windowDays) * 100) / 100;
      const daysOfCover =
        dailyVelocity > 0 ? Math.round((currentStock / dailyVelocity) * 10) / 10 : null;
      const urgency = classifyStockUrgency(currentStock, daysOfCover);
      return {
        productId: prod.id,
        sku: prod.sku,
        name: prod.name,
        size: 'ALL',
        currentStock,
        soldInWindow,
        dailyVelocity,
        daysOfCover,
        urgency,
      };
    })
    .sort((a, b) => {
      const rankDiff = URGENCY_RANK[a.urgency] - URGENCY_RANK[b.urgency];
      if (rankDiff !== 0) return rankDiff;
      const coverA = a.daysOfCover ?? Number.POSITIVE_INFINITY;
      const coverB = b.daysOfCover ?? Number.POSITIVE_INFINITY;
      if (coverA !== coverB) return coverA - coverB;
      return a.currentStock - b.currentStock;
    });

  const scopedReturns = (params.returns ?? []).filter(
    (r) => !branchFilter || r.branchId === branchFilter
  );
  const returnedCount = scopedReturns.length;
  const aovCents = activeOrders.length > 0 ? Math.round(revenueCents / activeOrders.length) : 0;

  return {
    windowDays,
    generatedAtMs: nowMs,
    totals: {
      revenueCents,
      revenue: centsToDollars(revenueCents),
      orderCount: activeOrders.length,
      unitsSold,
      aovCents,
      aov: centsToDollars(aovCents),
      cancelledCount,
      returnedCount,
    },
    dailyTrend: [...trendMap.values()],
    branchBreakdown,
    topProducts,
    topSizes,
    topColors,
    lowStockVelocity,
  };
}
