import type { OrderRecordSummary } from './adminOperations';

export type OrderTrendGranularity = 'MONTHLY' | 'DAILY';

export interface OrderTrendPoint {
  periodKey: string;
  label: string;
  orderCount: number;
  totalSpent: number;
  itemCount: number;
}

export interface OrderTrendsSummary {
  activeOrderCount: number;
  cancelledOrderCount: number;
  totalSpent: number;
  totalUnits: number;
  averageOrderValue: number;
  peakPeriodLabel: string | null;
  peakPeriodSpend: number;
}

export interface OrderTrendsResult {
  points: OrderTrendPoint[];
  summary: OrderTrendsSummary;
}

const MONTH_SHORT_NAMES = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

const MONTH_LONG_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

function roundCurrency(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function formatOrderLocalIsoDate(timestampMs?: number): string {
  if (typeof timestampMs !== 'number' || !Number.isFinite(timestampMs)) {
    return '';
  }
  const date = new Date(timestampMs);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function getOrderDateSearchText(timestampMs?: number): string {
  if (typeof timestampMs !== 'number' || !Number.isFinite(timestampMs)) {
    return '';
  }
  const date = new Date(timestampMs);
  const year = date.getFullYear();
  const monthIdx = date.getMonth();
  const monthNum = monthIdx + 1;
  const monthPadded = String(monthNum).padStart(2, '0');
  const dayNum = date.getDate();
  const dayPadded = String(dayNum).padStart(2, '0');
  const shortMonth = MONTH_SHORT_NAMES[monthIdx] ?? '';
  const longMonth = MONTH_LONG_NAMES[monthIdx] ?? '';

  return [
    `${year}-${monthPadded}-${dayPadded}`,
    `${year}-${monthPadded}`,
    `${monthPadded}/${dayPadded}/${year}`,
    `${monthNum}/${dayNum}/${year}`,
    `${shortMonth} ${dayNum}, ${year}`,
    `${shortMonth} ${dayPadded}, ${year}`,
    `${shortMonth} ${dayNum}`,
    `${shortMonth} ${year}`,
    `${longMonth} ${dayNum}, ${year}`,
    `${longMonth} ${dayNum}`,
    `${longMonth} ${year}`,
  ]
    .join(' | ')
    .toLowerCase();
}

export function buildOrderTrendsData(
  orders: OrderRecordSummary[],
  granularity: OrderTrendGranularity = 'MONTHLY',
  fallbackNowMs?: number
): OrderTrendsResult {
  const buckets = new Map<string, OrderTrendPoint>();

  let activeOrderCount = 0;
  let cancelledOrderCount = 0;
  let totalSpent = 0;
  let totalUnits = 0;

  for (const order of orders) {
    if (order.status === 'CANCELLED') {
      cancelledOrderCount += 1;
      continue;
    }

    activeOrderCount += 1;
    const orderTotal =
      typeof order.total === 'number' && Number.isFinite(order.total)
        ? Math.max(0, order.total)
        : 0;
    const orderUnits =
      typeof order.itemCount === 'number' && Number.isFinite(order.itemCount)
        ? Math.max(0, Math.round(order.itemCount))
        : order.items.reduce((sum, item) => sum + Math.max(0, item.quantity), 0);

    totalSpent += orderTotal;
    totalUnits += orderUnits;

    const effectiveTs =
      typeof order.createdAtMs === 'number' && Number.isFinite(order.createdAtMs)
        ? order.createdAtMs
        : fallbackNowMs;

    if (typeof effectiveTs !== 'number' || !Number.isFinite(effectiveTs)) {
      continue;
    }

    const date = new Date(effectiveTs);
    const year = date.getFullYear();
    const monthIdx = date.getMonth();
    const monthPadded = String(monthIdx + 1).padStart(2, '0');
    const dayNum = date.getDate();
    const dayPadded = String(dayNum).padStart(2, '0');
    const shortMonth = MONTH_SHORT_NAMES[monthIdx] ?? '';

    const periodKey =
      granularity === 'DAILY'
        ? `${year}-${monthPadded}-${dayPadded}`
        : `${year}-${monthPadded}`;

    const label =
      granularity === 'DAILY'
        ? `${shortMonth} ${dayNum}`
        : `${shortMonth} ${year}`;

    const existing = buckets.get(periodKey);
    if (existing) {
      existing.orderCount += 1;
      existing.totalSpent = roundCurrency(existing.totalSpent + orderTotal);
      existing.itemCount += orderUnits;
    } else {
      buckets.set(periodKey, {
        periodKey,
        label,
        orderCount: 1,
        totalSpent: roundCurrency(orderTotal),
        itemCount: orderUnits,
      });
    }
  }

  const points = Array.from(buckets.values()).sort((a, b) =>
    a.periodKey.localeCompare(b.periodKey)
  );

  let peakPeriodLabel: string | null = null;
  let peakPeriodSpend = 0;
  for (const point of points) {
    if (point.totalSpent > peakPeriodSpend) {
      peakPeriodSpend = point.totalSpent;
      peakPeriodLabel = point.label;
    }
  }

  const roundedTotal = roundCurrency(totalSpent);
  const averageOrderValue =
    activeOrderCount > 0 ? roundCurrency(roundedTotal / activeOrderCount) : 0;

  return {
    points,
    summary: {
      activeOrderCount,
      cancelledOrderCount,
      totalSpent: roundedTotal,
      totalUnits,
      averageOrderValue,
      peakPeriodLabel,
      peakPeriodSpend: roundCurrency(peakPeriodSpend),
    },
  };
}

export function filterOrderHistory(
  orders: OrderRecordSummary[],
  searchQuery: string,
  dateFilter: string = ''
): OrderRecordSummary[] {
  const normalizedQuery = searchQuery.trim().toLowerCase();
  const normalizedDate = dateFilter.trim();

  if (!normalizedQuery && !normalizedDate) {
    return orders;
  }

  return orders.filter((order) => {
    if (normalizedDate) {
      const orderIsoDate = formatOrderLocalIsoDate(order.createdAtMs);
      if (orderIsoDate !== normalizedDate) {
        return false;
      }
    }

    if (!normalizedQuery) {
      return true;
    }

    const matchesProduct = order.items.some((item) => {
      const nameMatch = item.name.toLowerCase().includes(normalizedQuery);
      const skuMatch = item.sku.toLowerCase().includes(normalizedQuery);
      return nameMatch || skuMatch;
    });

    if (matchesProduct) {
      return true;
    }

    const dateText = getOrderDateSearchText(order.createdAtMs);
    if (dateText.includes(normalizedQuery)) {
      return true;
    }

    if (order.orderNumber.toLowerCase().includes(normalizedQuery)) {
      return true;
    }

    return false;
  });
}
