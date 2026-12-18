import test from 'node:test';
import assert from 'node:assert/strict';
import type { OrderRecordSummary } from './adminOperations';
import {
  buildTopCustomerLeaderboard,
  CURRENT_EXCLUSIVE_DROP_ID,
  evaluateTopCustomerEligibility,
  getRemainingDropUnits,
  hasActiveDropAllocation,
  parseCustomerStatsDoc,
  parseExclusiveWaitlistDoc,
  TOP_CUSTOMER_MIN_ORDERS,
  TOP_CUSTOMER_MIN_SPENT,
  TOP_CUSTOMER_MIN_UNITS,
} from './exclusiveWaitlist';

function makeOrder(overrides: Partial<OrderRecordSummary>): OrderRecordSummary {
  return {
    id: 'ord-1',
    orderNumber: 'BRN-1001',
    buyerUid: 'user-1',
    customerName: 'Maya Lin',
    email: 'maya@example.com',
    shippingAddress: 'BERNOS STUDIO PICKUP COUNTER',
    fulfillmentType: 'PICKUP',
    paymentMethod: 'PAY_AT_PICKUP',
    verificationCode: 'BRN-234567',
    itemCount: 1,
    subtotal: 95,
    bundleDiscount: 0,
    shipping: 0,
    total: 95,
    items: [
      {
        productId: 'signature-hoodie',
        name: 'SIGNATURE HOODIE',
        sku: '001',
        size: 'L',
        quantity: 1,
        lineTotal: 95,
      },
    ],
    status: 'COMPLETED',
    paymentStatus: 'PAID',
    ...overrides,
  };
}

test('evaluateTopCustomerEligibility blocks unpaid/incomplete/single low-spend shoppers and unlocks completed+paid VIPs', () => {
  const zeroOrders = evaluateTopCustomerEligibility([]);
  assert.equal(zeroOrders.isEligible, false);
  assert.equal(zeroOrders.ordersCount, 0);
  assert.equal(zeroOrders.totalSpent, 0);
  assert.equal(zeroOrders.qualifiedBy, null);

  // Unpaid or non-completed orders must never unlock VIP waitlist
  const fakeUnpaidHighSpend = evaluateTopCustomerEligibility([
    makeOrder({ id: 'ord-cod', status: 'CONFIRMED', paymentStatus: 'UNPAID_ON_ARRIVAL', total: 600, itemCount: 5 }),
    makeOrder({ id: 'ord-pending', status: 'CONFIRMED', paymentStatus: 'PENDING_BRAINTREE', total: 450, itemCount: 4 }),
    makeOrder({ id: 'ord-cancelled', status: 'CANCELLED', paymentStatus: 'REFUNDED', total: 500, itemCount: 4 }),
  ]);
  assert.equal(fakeUnpaidHighSpend.isEligible, false);
  assert.equal(fakeUnpaidHighSpend.ordersCount, 0);
  assert.equal(fakeUnpaidHighSpend.totalSpent, 0);

  const singleSmallOrder = evaluateTopCustomerEligibility([
    makeOrder({ id: 'ord-small', total: 95, itemCount: 1 }),
  ]);
  assert.equal(singleSmallOrder.isEligible, false);
  assert.equal(singleSmallOrder.ordersCount, 1);
  assert.equal(singleSmallOrder.totalSpent, 95);
  assert.match(singleSmallOrder.summaryLine, /1\/2 ORDERS/);

  const twoOrders = evaluateTopCustomerEligibility([
    makeOrder({ id: 'ord-1', total: 45, itemCount: 1 }),
    makeOrder({ id: 'ord-2', total: 95, itemCount: 1 }),
  ]);
  assert.equal(twoOrders.isEligible, true);
  assert.equal(twoOrders.qualifiedBy, 'ORDERS');
  assert.deepEqual(twoOrders.proofOrderIds.length, 2);

  const highSpendSingleOrder = evaluateTopCustomerEligibility([
    makeOrder({
      id: 'ord-big',
      total: TOP_CUSTOMER_MIN_SPENT,
      itemCount: 3,
    }),
  ]);
  assert.equal(highSpendSingleOrder.isEligible, true);
  assert.equal(highSpendSingleOrder.qualifiedBy, 'SPEND');
  assert.deepEqual(highSpendSingleOrder.proofOrderIds, ['ord-big']);

  const highUnitSingleOrder = evaluateTopCustomerEligibility([
    makeOrder({
      id: 'ord-units',
      total: 180,
      itemCount: TOP_CUSTOMER_MIN_UNITS,
    }),
  ]);
  assert.equal(highUnitSingleOrder.isEligible, true);
  assert.equal(highUnitSingleOrder.qualifiedBy, 'UNITS');

  const fromStatsOnly = evaluateTopCustomerEligibility([], {
    userId: 'user-1',
    ordersCount: TOP_CUSTOMER_MIN_ORDERS,
    totalUnitsBought: 2,
    totalSpent: 150,
  });
  assert.equal(fromStatsOnly.isEligible, true);
  assert.equal(fromStatsOnly.qualifiedBy, 'ORDERS');
});

test('parseCustomerStatsDoc and parseExclusiveWaitlistDoc validate fields cleanly', () => {
  const stats = parseCustomerStatsDoc('u1', {
    userId: 'u1',
    ordersCount: 3,
    totalUnitsBought: 5,
    totalSpent: 420,
    lastOrderId: 'ord-3',
  });
  assert.ok(stats);
  assert.equal(stats.ordersCount, 3);
  assert.equal(stats.totalSpent, 420);

  const entry = parseExclusiveWaitlistDoc('u1', {
    id: 'u1',
    userId: 'u1',
    customerName: 'Maya Lin',
    email: 'MAYA@EXAMPLE.COM',
    preferredCategory: 'OUTERWEAR',
    preferredSize: 'L',
    ordersCount: 3,
    totalSpent: 420,
    totalUnitsBought: 5,
    proofOrderIds: ['ord-1', 'ord-2'],
    status: 'WAITING',
  });
  assert.ok(entry);
  assert.equal(entry.email, 'maya@example.com');
  assert.equal(entry.preferredCategory, 'OUTERWEAR');
  assert.equal(entry.status, 'WAITING');

  assert.equal(parseExclusiveWaitlistDoc('bad', { email: '' }), null);
});

test('buildTopCustomerLeaderboard aggregates only completed+paid customer spend and joins waitlist status', () => {
  const orders: OrderRecordSummary[] = [
    makeOrder({ id: 'o1', buyerUid: 'u1', email: 'vip@bernos.studio', customerName: 'VIP Buyer', total: 212, itemCount: 3 }),
    makeOrder({ id: 'o2', buyerUid: 'u1', email: 'vip@bernos.studio', customerName: 'VIP Buyer', total: 120, itemCount: 1 }),
    makeOrder({ id: 'o3', buyerUid: 'u2', email: 'new@bernos.studio', customerName: 'New Buyer', total: 45, itemCount: 1 }),
    makeOrder({ id: 'o4', buyerUid: 'u3', email: 'unpaid@bernos.studio', customerName: 'Fake COD', status: 'CONFIRMED', paymentStatus: 'UNPAID_ON_ARRIVAL', total: 999, itemCount: 10 }),
  ];

  const waitlist = [
    {
      id: 'u1',
      userId: 'u1',
      customerName: 'VIP Buyer',
      email: 'vip@bernos.studio',
      preferredCategory: 'ALL' as const,
      preferredSize: 'L',
      ordersCount: 2,
      totalSpent: 332,
      totalUnitsBought: 4,
      proofOrderIds: ['o1', 'o2'],
      status: 'WAITING' as const,
    },
  ];

  const rows = buildTopCustomerLeaderboard(orders, waitlist);
  assert.equal(rows.length, 2);
  assert.equal(rows[0]?.buyerUid, 'u1');
  assert.equal(rows[0]?.isEligible, true);
  assert.equal(rows[0]?.onWaitlist, true);
  assert.equal(rows[0]?.totalSpent, 332);
  assert.equal(rows[1]?.buyerUid, 'u2');
  assert.equal(rows[1]?.isEligible, false);
  assert.equal(rows[1]?.onWaitlist, false);
});

test('getRemainingDropUnits and hasActiveDropAllocation enforce drop scope, expiry, and remaining units', () => {
  const now = 1_700_000_000_000;
  const futureIso = new Date(now + 60 * 60 * 1000).toISOString();
  const pastIso = new Date(now - 60 * 60 * 1000).toISOString();

  const activeEntry = parseExclusiveWaitlistDoc('u1', {
    user_id: 'u1',
    customer_name: 'Maya Lin',
    email: 'maya@example.com',
    status: 'INVITED',
    drop_id: CURRENT_EXCLUSIVE_DROP_ID,
    expires_at: futureIso,
    max_units: 2,
    units_claimed: 1,
  });
  assert.ok(activeEntry);
  assert.equal(getRemainingDropUnits(activeEntry, now), 1);
  assert.equal(hasActiveDropAllocation(activeEntry, now), true);

  assert.equal(
    hasActiveDropAllocation({ ...activeEntry, status: 'WAITING' }, now),
    false
  );
  assert.equal(
    hasActiveDropAllocation({ ...activeEntry, dropId: 'DROP-001' }, now),
    false
  );
  assert.equal(
    hasActiveDropAllocation(
      { ...activeEntry, expiresAtMs: Date.parse(pastIso) },
      now
    ),
    false
  );
  assert.equal(
    getRemainingDropUnits({ ...activeEntry, unitsClaimed: 2 }, now),
    0
  );
  assert.equal(
    hasActiveDropAllocation({ ...activeEntry, unitsClaimed: 2 }, now),
    false
  );
});
