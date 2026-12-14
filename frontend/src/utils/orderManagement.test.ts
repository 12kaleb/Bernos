import assert from 'node:assert/strict';
import test from 'node:test';
import type { OrderRecordSummary } from './adminOperations';
import {
  encodeOrderQrPayload,
  filterAdminOrders,
  getNextOrderStatusAction,
  getOrderWorkflowSteps,
  matchScannedOrderQr,
  parseOrderQrPayload,
  summarizeOrderPipelineCounts,
} from './orderManagement';

function makeSampleOrder(
  overrides: Partial<OrderRecordSummary> = {}
): OrderRecordSummary {
  return {
    id: 'ord-1',
    orderNumber: 'BRN-4455',
    buyerUid: 'uid-1',
    customerName: 'Maya Lin',
    email: 'maya@example.com',
    customerPhone: '+1 555 204 8811',
    shippingAddress: 'BERNOS STUDIO PICK UP COUNTER',
    fulfillmentType: 'PICKUP',
    paymentMethod: 'PAYPAL_BRAINTREE',
    paymentStatus: 'PAID',
    verificationCode: 'BRN-T62050',
    itemCount: 2,
    subtotal: 240,
    bundleDiscount: 0,
    shipping: 0,
    total: 240,
    items: [
      {
        productId: 'p1',
        name: 'OBSIDIAN SHELL JACKET',
        sku: 'BRN-001',
        size: 'L',
        quantity: 2,
        lineTotal: 240,
      },
    ],
    status: 'CONFIRMED',
    createdAtMs: 1730000000000,
    ...overrides,
  };
}

test('getNextOrderStatusAction returns fulfillment-specific progression stages', () => {
  assert.deepEqual(getNextOrderStatusAction('CONFIRMED', 'PICKUP'), {
    nextStatus: 'PROCESSING',
    buttonLabel: 'START PREPARING',
  });
  assert.deepEqual(getNextOrderStatusAction('PROCESSING', 'PICKUP'), {
    nextStatus: 'READY_FOR_PICKUP',
    buttonLabel: 'READY FOR PICK UP',
  });
  assert.deepEqual(getNextOrderStatusAction('PROCESSING', 'DELIVERY'), {
    nextStatus: 'OUT_FOR_DELIVERY',
    buttonLabel: 'OUT FOR DELIVERY',
  });
  assert.deepEqual(getNextOrderStatusAction('READY_FOR_PICKUP', 'PICKUP'), {
    nextStatus: 'COMPLETED',
    buttonLabel: 'MARK PICKED UP',
  });
  assert.deepEqual(getNextOrderStatusAction('OUT_FOR_DELIVERY', 'DELIVERY'), {
    nextStatus: 'COMPLETED',
    buttonLabel: 'MARK DELIVERED',
  });
  assert.equal(getNextOrderStatusAction('COMPLETED', 'PICKUP'), null);
  assert.equal(getNextOrderStatusAction('CANCELLED', 'DELIVERY'), null);
});

test('getOrderWorkflowSteps aligns pickup vs courier handoff labels', () => {
  const pickup = getOrderWorkflowSteps('PICKUP');
  const delivery = getOrderWorkflowSteps('DELIVERY');
  assert.equal(pickup[2]?.status, 'READY_FOR_PICKUP');
  assert.equal(delivery[2]?.status, 'OUT_FOR_DELIVERY');
});

test('summarizeOrderPipelineCounts and filterAdminOrders compute live counts and multi-field filtering', () => {
  const orders = [
    makeSampleOrder({ id: 'o1', orderNumber: 'BRN-1001', status: 'CONFIRMED', fulfillmentType: 'PICKUP', verificationCode: 'BRN-AAAAAA' }),
    makeSampleOrder({ id: 'o2', orderNumber: 'BRN-1002', customerName: 'Dawit Bekele', status: 'PROCESSING', fulfillmentType: 'DELIVERY', verificationCode: 'BRN-BBBBBB' }),
    makeSampleOrder({ id: 'o3', orderNumber: 'BRN-1003', status: 'READY_FOR_PICKUP', fulfillmentType: 'PICKUP', verificationCode: 'BRN-CCCCCC' }),
    makeSampleOrder({ id: 'o4', orderNumber: 'BRN-1004', status: 'COMPLETED', fulfillmentType: 'DELIVERY', verificationCode: 'BRN-DDDDDD' }),
    makeSampleOrder({ id: 'o5', orderNumber: 'BRN-1005', status: 'CANCELLED', fulfillmentType: 'PICKUP', verificationCode: 'BRN-EEEEEE' }),
  ];

  const counts = summarizeOrderPipelineCounts(orders);
  assert.equal(counts.ALL, 5);
  assert.equal(counts.ACTIVE, 3);
  assert.equal(counts.CONFIRMED, 1);
  assert.equal(counts.PROCESSING, 1);
  assert.equal(counts.READY_FOR_PICKUP, 1);
  assert.equal(counts.COMPLETED, 1);
  assert.equal(counts.CANCELLED, 1);
  assert.equal(counts.PICKUP, 3);
  assert.equal(counts.DELIVERY, 2);

  const activePickups = filterAdminOrders(orders, {
    statusFilter: 'ACTIVE',
    fulfillmentFilter: 'PICKUP',
    searchQuery: '',
  });
  assert.deepEqual(
    activePickups.map((o) => o.orderNumber),
    ['BRN-1001', 'BRN-1003']
  );

  const searchByCustomerOrCode = filterAdminOrders(orders, {
    statusFilter: 'ALL',
    fulfillmentFilter: 'ALL',
    searchQuery: 'dawit',
  });
  assert.deepEqual(
    searchByCustomerOrCode.map((o) => o.orderNumber),
    ['BRN-1002']
  );

  const searchByCompactCode = filterAdminOrders(orders, {
    statusFilter: 'ALL',
    fulfillmentFilter: 'ALL',
    searchQuery: 'cccccc',
  });
  assert.deepEqual(
    searchByCompactCode.map((o) => o.orderNumber),
    ['BRN-1003']
  );
});

test('encodeOrderQrPayload and parseOrderQrPayload round-trip across supported formats', () => {
  const payload = encodeOrderQrPayload('brn-4455', 't62050');
  assert.equal(payload, 'BERNOS-ORDER|BRN-4455|BRN-T62050');

  const parsedPipe = parseOrderQrPayload(payload);
  assert.equal(parsedPipe.format, 'BERNOS_QR');
  assert.equal(parsedPipe.orderNumber, 'BRN-4455');
  assert.equal(parsedPipe.verificationCode, 'BRN-T62050');

  const parsedJson = parseOrderQrPayload(
    JSON.stringify({ orderNumber: '4455', verificationCode: 'T62050' })
  );
  assert.equal(parsedJson.format, 'JSON');
  assert.equal(parsedJson.orderNumber, 'BRN-4455');
  assert.equal(parsedJson.verificationCode, 'BRN-T62050');

  const parsedCredentials = parseOrderQrPayload(
    'Order #: BRN-4455 | Verification Code: BRN-T62050'
  );
  assert.equal(parsedCredentials.orderNumber, 'BRN-4455');
  assert.equal(parsedCredentials.verificationCode, 'BRN-T62050');

  const parsedBareCode = parseOrderQrPayload('t62050');
  assert.equal(parsedBareCode.format, 'CODE_ONLY');
  assert.equal(parsedBareCode.verificationCode, 'BRN-T62050');
});

test('matchScannedOrderQr verifies exact account QR passes and flags mismatched or code-less scans', () => {
  const pickupOrder = makeSampleOrder({
    id: 'ord-pickup',
    orderNumber: 'BRN-4455',
    verificationCode: 'BRN-T62050',
    fulfillmentType: 'PICKUP',
    status: 'READY_FOR_PICKUP',
  });
  const deliveryOrder = makeSampleOrder({
    id: 'ord-delivery',
    orderNumber: 'BRN-8812',
    verificationCode: 'BRN-K9M2Q7',
    fulfillmentType: 'DELIVERY',
    status: 'OUT_FOR_DELIVERY',
  });
  const orders = [pickupOrder, deliveryOrder];

  // Global scan match on Studio Pickup QR
  const qrPickup = encodeOrderQrPayload(
    pickupOrder.orderNumber,
    pickupOrder.verificationCode
  );
  const pickupResult = matchScannedOrderQr(orders, qrPickup);
  assert.equal(pickupResult.matched, true);
  assert.equal(pickupResult.reason, 'EXACT_MATCH');
  assert.equal(pickupResult.order?.id, 'ord-pickup');

  // Targeted scan match on Courier Delivery order
  const qrDelivery = encodeOrderQrPayload(
    deliveryOrder.orderNumber,
    deliveryOrder.verificationCode
  );
  const targetedDeliveryMatch = matchScannedOrderQr(
    orders,
    qrDelivery,
    'ord-delivery'
  );
  assert.equal(targetedDeliveryMatch.matched, true);
  assert.equal(targetedDeliveryMatch.order?.id, 'ord-delivery');

  // Targeted mismatch: customer shows pickup QR while admin is verifying delivery order
  const crossMismatch = matchScannedOrderQr(orders, qrPickup, 'ord-delivery');
  assert.equal(crossMismatch.matched, false);
  assert.equal(crossMismatch.reason, 'MISMATCH');

  // Tampered QR combining Order # from pickup with Code from delivery
  const tamperedQr = 'BERNOS-ORDER|BRN-4455|BRN-K9M2Q7';
  const tamperedResult = matchScannedOrderQr(orders, tamperedQr);
  assert.equal(tamperedResult.matched, false);
  assert.equal(tamperedResult.reason, 'MISMATCH');

  // Scanning only an Order # without Verification Code should not authenticate pickup
  const orderNumberOnly = matchScannedOrderQr(orders, 'BRN-4455');
  assert.equal(orderNumberOnly.matched, false);
  assert.equal(orderNumberOnly.reason, 'VERIFICATION_CODE_REQUIRED');
});
