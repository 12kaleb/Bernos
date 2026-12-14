import test from 'node:test';
import assert from 'node:assert/strict';
import type { OrderRecordSummary } from './adminOperations';
import {
  buildOrderTrendsData,
  filterOrderHistory,
  formatOrderLocalIsoDate,
} from './orderAnalytics';

function makeOrder(
  overrides: Partial<OrderRecordSummary> & { id: string; orderNumber: string }
): OrderRecordSummary {
  return {
    buyerUid: 'user-1',
    customerName: 'Alex Mercer',
    email: 'alex@example.com',
    shippingAddress: '14 Shoreditch High St',
    fulfillmentType: 'DELIVERY',
    paymentMethod: 'PAY_CARRIER_AT_ARRIVAL',
    verificationCode: 'BRN-111111',
    itemCount: 1,
    subtotal: 120,
    bundleDiscount: 0,
    shipping: 0,
    total: 120,
    items: [
      {
        productId: 'prod-1',
        name: 'Trench Coat',
        sku: 'BRN-001',
        size: 'M',
        quantity: 1,
        lineTotal: 120,
      },
    ],
    status: 'CONFIRMED',
    createdAtMs: new Date(2026, 9, 14, 12, 0, 0).getTime(),
    ...overrides,
  };
}

test('buildOrderTrendsData aggregates monthly purchase frequency and spending trends chronologically', () => {
  const octOrder1 = makeOrder({
    id: 'o1',
    orderNumber: 'BRN-1001',
    total: 140,
    itemCount: 2,
    createdAtMs: new Date(2026, 9, 4, 10, 0, 0).getTime(),
  });
  const octOrder2 = makeOrder({
    id: 'o2',
    orderNumber: 'BRN-1002',
    total: 60.5,
    itemCount: 1,
    createdAtMs: new Date(2026, 9, 21, 15, 0, 0).getTime(),
  });
  const decOrder = makeOrder({
    id: 'o3',
    orderNumber: 'BRN-1003',
    total: 220,
    itemCount: 3,
    createdAtMs: new Date(2026, 11, 8, 9, 30, 0).getTime(),
  });
  const cancelledOrder = makeOrder({
    id: 'o4',
    orderNumber: 'BRN-1004',
    total: 500,
    itemCount: 4,
    status: 'CANCELLED',
    createdAtMs: new Date(2026, 10, 11, 14, 0, 0).getTime(),
  });

  const result = buildOrderTrendsData(
    [decOrder, octOrder1, cancelledOrder, octOrder2],
    'MONTHLY'
  );

  assert.equal(result.points.length, 2);
  assert.deepEqual(result.points[0], {
    periodKey: '2026-10',
    label: 'Oct 2026',
    orderCount: 2,
    totalSpent: 200.5,
    itemCount: 3,
  });
  assert.deepEqual(result.points[1], {
    periodKey: '2026-12',
    label: 'Dec 2026',
    orderCount: 1,
    totalSpent: 220,
    itemCount: 3,
  });

  assert.equal(result.summary.activeOrderCount, 3);
  assert.equal(result.summary.cancelledOrderCount, 1);
  assert.equal(result.summary.totalSpent, 420.5);
  assert.equal(result.summary.totalUnits, 6);
  assert.equal(result.summary.averageOrderValue, 140.17);
  assert.equal(result.summary.peakPeriodLabel, 'Dec 2026');
  assert.equal(result.summary.peakPeriodSpend, 220);
});

test('buildOrderTrendsData supports daily granularity and empty input', () => {
  const empty = buildOrderTrendsData([], 'MONTHLY');
  assert.equal(empty.points.length, 0);
  assert.equal(empty.summary.activeOrderCount, 0);
  assert.equal(empty.summary.totalSpent, 0);
  assert.equal(empty.summary.peakPeriodLabel, null);

  const day1 = makeOrder({
    id: 'd1',
    orderNumber: 'BRN-2001',
    total: 95,
    createdAtMs: new Date(2026, 11, 2, 11, 0, 0).getTime(),
  });
  const day2 = makeOrder({
    id: 'd2',
    orderNumber: 'BRN-2002',
    total: 105,
    createdAtMs: new Date(2026, 11, 8, 16, 0, 0).getTime(),
  });

  const daily = buildOrderTrendsData([day2, day1], 'DAILY');
  assert.equal(daily.points.length, 2);
  assert.equal(daily.points[0]?.periodKey, '2026-12-02');
  assert.equal(daily.points[0]?.label, 'Dec 2');
  assert.equal(daily.points[1]?.periodKey, '2026-12-08');
  assert.equal(daily.points[1]?.label, 'Dec 8');
});

test('filterOrderHistory filters by product name, order date text, and exact date picker', () => {
  const orders: OrderRecordSummary[] = [
    makeOrder({
      id: 'f1',
      orderNumber: 'BRN-3001',
      createdAtMs: new Date(2026, 9, 14, 10, 0, 0).getTime(),
      items: [
        {
          productId: 'p1',
          name: 'Heavy Waxed Trench',
          sku: 'BRN-TRN-01',
          size: 'L',
          quantity: 1,
          lineTotal: 190,
        },
      ],
    }),
    makeOrder({
      id: 'f2',
      orderNumber: 'BRN-3002',
      createdAtMs: new Date(2026, 11, 8, 14, 0, 0).getTime(),
      items: [
        {
          productId: 'p2',
          name: 'Boucle Knit Hoodie',
          sku: 'BRN-HOD-02',
          size: 'M',
          quantity: 2,
          lineTotal: 180,
        },
      ],
    }),
  ];

  // Unfiltered
  assert.equal(filterOrderHistory(orders, '').length, 2);

  // Filter by product name (case-insensitive)
  const hoodieMatches = filterOrderHistory(orders, 'hoodie');
  assert.equal(hoodieMatches.length, 1);
  assert.equal(hoodieMatches[0]?.id, 'f2');

  // Filter by ISO date string
  const isoDateMatches = filterOrderHistory(orders, '2026-10-14');
  assert.equal(isoDateMatches.length, 1);
  assert.equal(isoDateMatches[0]?.id, 'f1');

  // Filter by readable month/day date text
  const readableDateMatches = filterOrderHistory(orders, 'Dec 8');
  assert.equal(readableDateMatches.length, 1);
  assert.equal(readableDateMatches[0]?.id, 'f2');

  // Filter by exact date input
  const exactDateMatches = filterOrderHistory(
    orders,
    '',
    formatOrderLocalIsoDate(new Date(2026, 9, 14, 10, 0, 0).getTime())
  );
  assert.equal(exactDateMatches.length, 1);
  assert.equal(exactDateMatches[0]?.id, 'f1');

  // Combined product + mismatched date returns empty
  assert.equal(filterOrderHistory(orders, 'trench', '2026-12-08').length, 0);
});
