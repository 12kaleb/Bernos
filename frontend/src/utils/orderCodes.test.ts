import test from 'node:test';
import assert from 'node:assert/strict';
import type { OrderRecordSummary } from './adminOperations';
import {
  buildOrderReceiptText,
  formatOrderCredentialsText,
  mergeOrderHistorySources,
} from './orderCodes';

test('formatOrderCredentialsText formats both codes cleanly', () => {
  assert.equal(
    formatOrderCredentialsText(' brn-4455 ', ' brn-t62050 '),
    'Order #: BRN-4455 | Verification Code: BRN-T62050'
  );
  assert.equal(formatOrderCredentialsText('brn-1001', ''), 'Order #: BRN-1001');
});

test('buildOrderReceiptText includes order number, verification code, and line items', () => {
  const receiptText = buildOrderReceiptText({
    orderNumber: 'BRN-4455',
    verificationCode: 'BRN-T62050',
    customerName: 'Maya Lin',
    email: 'maya@domain.com',
    customerPhone: '+44 7700 900012',
    fulfillmentType: 'DELIVERY',
    shippingAddress: 'Bole Road, Addis Ababa',
    deliveryNote: 'Buzz 4B',
    paymentMethod: 'PAY_CARRIER_AT_ARRIVAL',
    paymentStatus: 'UNPAID_ON_ARRIVAL',
    subtotal: 190,
    bundleDiscount: 19,
    driverDeliveryFee: 8,
    deliveryDistanceKm: 6,
    total: 171,
    items: [
      {
        name: 'SIGNATURE HOODIE',
        size: 'L',
        quantity: 2,
        lineTotal: 190,
      },
    ],
  });

  assert.match(receiptText, /Order Number:\s+BRN-4455/);
  assert.match(receiptText, /Verification Code:\s+BRN-T62050/);
  assert.match(receiptText, /SIGNATURE HOODIE/);
  assert.match(receiptText, /Driver Fee \(at arrival\):\s+\$8/);
});

test('mergeOrderHistorySources deduplicates matching orders and preserves newest-first order', () => {
  const cloudOrder: OrderRecordSummary = {
    id: 'cloud-1',
    orderNumber: 'BRN-4455',
    buyerUid: 'u1',
    customerName: 'Maya',
    email: 'maya@domain.com',
    shippingAddress: 'Studio',
    fulfillmentType: 'PICKUP',
    paymentMethod: 'PAY_AT_PICKUP',
    verificationCode: 'BRN-T62050',
    itemCount: 1,
    subtotal: 95,
    bundleDiscount: 0,
    shipping: 0,
    total: 95,
    items: [],
    status: 'READY_FOR_PICKUP',
    createdAtMs: 1000,
  };

  const duplicateLocal: OrderRecordSummary = {
    ...cloudOrder,
    id: 'local-dup',
    status: 'CONFIRMED',
    isLocalGuestPreview: true,
  };

  const olderLocal: OrderRecordSummary = {
    ...cloudOrder,
    id: 'local-older',
    orderNumber: 'BRN-1001',
    verificationCode: 'BRN-ABC123',
    createdAtMs: 500,
    isLocalGuestPreview: true,
  };

  const newerLocal: OrderRecordSummary = {
    ...cloudOrder,
    id: 'local-newer',
    orderNumber: 'BRN-2002',
    verificationCode: 'BRN-XYZ789',
    createdAtMs: 2000,
    isLocalGuestPreview: true,
  };

  const merged = mergeOrderHistorySources(
    [cloudOrder],
    [olderLocal, duplicateLocal, newerLocal]
  );

  assert.equal(merged.length, 3);
  assert.equal(merged[0]?.id, 'local-newer');
  assert.equal(merged[1]?.id, 'cloud-1');
  assert.equal(merged[1]?.status, 'READY_FOR_PICKUP');
  assert.equal(merged[2]?.id, 'local-older');
});
