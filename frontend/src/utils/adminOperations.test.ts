import test from 'node:test';
import assert from 'node:assert/strict';
import { ALL_CLOTHES } from '../data/collection';
import {
  buildProductSaleDeltas,
  buildTeamMemberPayload,
  canAddFitBundleToBag,
  canAddProductToBag,
  computeStorefrontSummary,
  emailToMemberKey,
  findOrderByVerificationCode,
  formatOrderStatusLabel,
  generateVerificationCode,
  getBagQuantityForProduct,
  getEffectiveProductStock,
  getEffectiveStockForSize,
  getRemainingStockForProduct,
  normalizeVerificationCode,
  parseOrderRecordDoc,
  parseProductStatsDoc,
  parseTeamMemberDoc,
  validateBagStock,
  validateTeamMemberInput,
} from './adminOperations';
import {
  formatPaymentMethodLabel,
  getDefaultPaymentStatus,
  getDetailedBagItems,
  getPaymentMethodForFulfillment,
  isPaymentChoiceAllowedForFulfillment,
  resolvePaymentChoiceForFulfillment,
} from './catalog';
import { buildGoogleMapsPinUrl } from './mapboxDelivery';
import { buildClothUpdatePayload, productToClothFormInput } from './adminCatalog';
import { buildStyledFitUpdatePayload, styledFitToFormInput } from './styledFits';
import { FIT_PRESETS } from '../data/collection';

test('emailToMemberKey normalizes emails to valid team record IDs', () => {
  assert.equal(
    emailToMemberKey('  Alex.Mercer+studio@Gmail.com '),
    'alex_mercer_studio_gmail_com'
  );
  assert.match(emailToMemberKey('alex@bernos.co'), /^[a-zA-Z0-9_-]+$/);
});

test('validateTeamMemberInput rejects invalid emails and root admin duplicates', () => {
  const bad = validateTeamMemberInput({
    name: '',
    email: 'not-an-email',
    role: 'TEAM',
  });
  assert.equal(bad.isValid, false);
  assert.ok(bad.errors.name);
  assert.ok(bad.errors.email);

  const rootDup = validateTeamMemberInput(
    {
      name: 'Root',
      email: 'root@bernos.test',
      role: 'ADMIN',
    },
    'root@bernos.test'
  );
  assert.equal(rootDup.isValid, false);
  assert.ok(rootDup.errors.email);

  const good = validateTeamMemberInput(
    {
      name: 'Maya Lin',
      email: 'Maya.Lin@gmail.com',
      role: 'ADMIN',
    },
    'root@bernos.test'
  );
  assert.equal(good.isValid, true);
});

test('buildTeamMemberPayload creates lowercased active team record matching schema', () => {
  const payload = buildTeamMemberPayload(
    { name: '  Jordan Vance  ', email: 'JORDAN@BERNOS.CO', role: 'TEAM' },
    'uid-owner-1',
    'root.owner@bernos.test'
  );
  assert.equal(payload.id, 'jordan_bernos_co');
  assert.equal(payload.email, 'jordan@bernos.co');
  assert.equal(payload.name, 'Jordan Vance');
  assert.equal(payload.role, 'TEAM');
  assert.equal(payload.status, 'ACTIVE');
  assert.equal(payload.addedBy, 'uid-owner-1');
});

test('parseTeamMemberDoc, parseProductStatsDoc, and parseOrderRecordDoc hydrate Supabase payloads', () => {
  const member = parseTeamMemberDoc('alex_gmail_com', {
    email: 'ALEX@GMAIL.COM',
    name: 'Alex',
    role: 'ADMIN',
    status: 'PAUSED',
    addedBy: 'uid-1',
    addedByEmail: 'root.owner@bernos.test',
  });
  assert.ok(member);
  assert.equal(member.email, 'alex@gmail.com');
  assert.equal(member.role, 'ADMIN');
  assert.equal(member.status, 'PAUSED');

  const stats = parseProductStatsDoc('signature-hoodie', {
    likesCount: 14,
    salesCount: 6,
    revenueTotal: 570,
    stockOverride: 11,
  });
  assert.ok(stats);
  assert.equal(stats.likesCount, 14);
  assert.equal(stats.salesCount, 6);
  assert.equal(stats.revenueTotal, 570);
  assert.equal(stats.stockOverride, undefined);
  assert.equal(stats.sizeStock, undefined);

  const order = parseOrderRecordDoc('ord-1', {
    orderNumber: 'BRN-12345',
    buyerUid: 'uid-buyer',
    customerName: 'Samira',
    email: 'samira@example.com',
    shippingAddress: '10 Concrete Ave, London',
    itemCount: 2,
    subtotal: 140,
    bundleDiscount: 14,
    shipping: 12,
    total: 138,
    status: 'PROCESSING',
    items: [
      {
        productId: 'signature-hoodie',
        name: 'SIGNATURE HOODIE',
        sku: '001',
        size: 'L',
        quantity: 1,
        lineTotal: 85.5,
      },
    ],
  });
  assert.ok(order);
  assert.equal(order.status, 'PROCESSING');
  assert.equal(order.items[0]?.productId, 'signature-hoodie');
});

test('getEffectiveProductStock prefers stockOverride over product stock default', () => {
  const hoodie = ALL_CLOTHES[0]!;
  assert.equal(getEffectiveProductStock(hoodie, {}), hoodie.stock ?? 0);
  assert.equal(
    getEffectiveProductStock(hoodie, {
      [hoodie.id]: {
        productId: hoodie.id,
        likesCount: 2,
        salesCount: 1,
        revenueTotal: 95,
        stockOverride: 4,
      },
    }),
    4
  );
});

test('computeStorefrontSummary aggregates inventory, sales, likes, and active team', () => {
  const summary = computeStorefrontSummary({
    products: ALL_CLOTHES,
    statsMap: {
      'signature-hoodie': {
        productId: 'signature-hoodie',
        likesCount: 9,
        salesCount: 4,
        revenueTotal: 380,
        stockOverride: 3, // low stock
      },
      'everyday-tee': {
        productId: 'everyday-tee',
        likesCount: 5,
        salesCount: 2,
        revenueTotal: 90,
        stockOverride: 0, // out of stock
      },
    },
    orders: [
      {
        id: 'ord-1',
        orderNumber: 'BRN-10001',
        buyerUid: 'u1',
        customerName: 'Kai',
        email: 'kai@example.com',
        shippingAddress: '12 St',
        fulfillmentType: 'DELIVERY',
        paymentMethod: 'PAY_CARRIER_AT_ARRIVAL',
        verificationCode: 'BRN-7K4M9P',
        itemCount: 6,
        subtotal: 470,
        bundleDiscount: 0,
        shipping: 0,
        total: 470,
        items: [],
        status: 'CONFIRMED',
      },
    ],
    teamMembers: [
      {
        id: 'm1',
        email: 'a@bernos.co',
        name: 'A',
        role: 'TEAM',
        status: 'ACTIVE',
        addedBy: 'root',
        addedByEmail: 'root.owner@bernos.test',
      },
      {
        id: 'm2',
        email: 'b@bernos.co',
        name: 'B',
        role: 'TEAM',
        status: 'PAUSED',
        addedBy: 'root',
        addedByEmail: 'root.owner@bernos.test',
      },
    ],
    unsyncedLikedIds: new Set(['utility-cargo']),
  });

  // 3 + 0 + 18 + 15 + 28 + 12 + 20 = 96
  assert.equal(summary.totalInventoryUnits, 96);
  assert.equal(summary.activeSkuCount, ALL_CLOTHES.length);
  assert.equal(summary.lowStockCount, 1);
  assert.equal(summary.outOfStockCount, 1);
  assert.equal(summary.totalUnitsSold, 6);
  assert.equal(summary.totalSalesRevenue, 470);
  assert.equal(summary.totalOrdersCount, 1);
  // 9 + 5 + 1 guest like = 15
  assert.equal(summary.totalLikesCount, 15);
  // 1 root admin + 1 ACTIVE team member
  assert.equal(summary.activeTeamCount, 2);
  assert.equal(summary.topLikedProduct?.product.id, 'signature-hoodie');
  assert.equal(summary.topSellingProduct?.product.id, 'signature-hoodie');
});

test('buildProductSaleDeltas aggregates multi-size bag lines per product', () => {
  const detailed = getDetailedBagItems(
    [
      { productId: 'signature-hoodie', size: 'M', quantity: 1 },
      { productId: 'signature-hoodie', size: 'L', quantity: 2 },
      { productId: 'everyday-tee', size: 'M', quantity: 1 },
    ],
    ALL_CLOTHES
  );

  const deltas = buildProductSaleDeltas(detailed);
  assert.equal(deltas.length, 2);
  const hoodieDelta = deltas.find((d) => d.productId === 'signature-hoodie');
  assert.deepEqual(hoodieDelta, {
    productId: 'signature-hoodie',
    unitsSold: 3,
    revenueDelta: 285,
    sizeCounts: { M: 1, L: 2 },
  });
});

test('canAddProductToBag blocks sold-out garments and caps total quantity across sizes', () => {
  const hoodie = ALL_CLOTHES[0]!;

  const soldOutResult = canAddProductToBag({
    product: hoodie,
    bag: [],
    statsMap: {
      [hoodie.id]: {
        productId: hoodie.id,
        likesCount: 0,
        salesCount: 0,
        revenueTotal: 0,
        stockOverride: 0,
      },
    },
  });
  assert.equal(soldOutResult.allowed, false);
  assert.equal(soldOutResult.reason, 'SOLD_OUT');
  assert.equal(soldOutResult.availableStock, 0);

  const limitedStats = {
    [hoodie.id]: {
      productId: hoodie.id,
      likesCount: 0,
      salesCount: 0,
      revenueTotal: 0,
      stockOverride: 2,
    },
  };
  const bagWithTwoSizes = [
    { productId: hoodie.id, size: 'M', quantity: 1 },
    { productId: hoodie.id, size: 'L', quantity: 1 },
  ];
  assert.equal(getBagQuantityForProduct(bagWithTwoSizes, hoodie.id), 2);
  assert.equal(
    getRemainingStockForProduct(hoodie, bagWithTwoSizes, limitedStats),
    0
  );

  const cappedResult = canAddProductToBag({
    product: hoodie,
    bag: bagWithTwoSizes,
    statsMap: limitedStats,
  });
  assert.equal(cappedResult.allowed, false);
  assert.equal(cappedResult.reason, 'STOCK_LIMIT');
  assert.equal(cappedResult.remainingStock, 0);

  const allowedResult = canAddProductToBag({
    product: hoodie,
    bag: [{ productId: hoodie.id, size: 'M', quantity: 1 }],
    statsMap: limitedStats,
  });
  assert.equal(allowedResult.allowed, true);
  assert.equal(allowedResult.remainingStock, 1);
});

test('canAddFitBundleToBag rejects bundles containing sold-out or stock-capped pieces', () => {
  const selections = {
    OUTERWEAR: { productId: 'signature-hoodie', size: 'L' },
    TOPS: { productId: 'everyday-tee', size: 'M' },
    BOTTOMS: { productId: 'utility-cargo', size: '32' },
  };

  const blocked = canAddFitBundleToBag(selections, ALL_CLOTHES, [], {
    'everyday-tee': {
      productId: 'everyday-tee',
      likesCount: 0,
      salesCount: 0,
      revenueTotal: 0,
      stockOverride: 0,
    },
  });
  assert.equal(blocked.allowed, false);
  assert.deepEqual(blocked.soldOutNames, ['EVERYDAY TEE']);

  const ok = canAddFitBundleToBag(selections, ALL_CLOTHES, [], {});
  assert.equal(ok.allowed, true);
  assert.deepEqual(ok.soldOutNames, []);
  assert.deepEqual(ok.limitReachedNames, []);
});

test('validateBagStock blocks checkout for sold-out or over-stock bag lines', () => {
  const stats = {
    'signature-hoodie': {
      productId: 'signature-hoodie',
      likesCount: 1,
      salesCount: 0,
      revenueTotal: 0,
      stockOverride: 0,
    },
    'everyday-tee': {
      productId: 'everyday-tee',
      likesCount: 0,
      salesCount: 0,
      revenueTotal: 0,
      stockOverride: 2,
    },
  };

  const invalidSoldOut = validateBagStock(
    [
      { productId: 'signature-hoodie', size: 'L', quantity: 1 },
      { productId: 'everyday-tee', size: 'M', quantity: 1 },
    ],
    ALL_CLOTHES,
    stats
  );
  assert.equal(invalidSoldOut.isValid, false);
  assert.equal(invalidSoldOut.soldOutProductIds.has('signature-hoodie'), true);
  assert.match(invalidSoldOut.blockingMessage ?? '', /SIGNATURE HOODIE/);

  const invalidOverStock = validateBagStock(
    [
      { productId: 'everyday-tee', size: 'M', quantity: 2 },
      { productId: 'everyday-tee', size: 'L', quantity: 1 },
    ],
    ALL_CLOTHES,
    stats
  );
  assert.equal(invalidOverStock.isValid, false);
  assert.equal(invalidOverStock.overStockProductIds.has('everyday-tee'), true);
  assert.match(invalidOverStock.blockingMessage ?? '', /EVERYDAY TEE \(2 left\)/);

  const validBag = validateBagStock(
    [{ productId: 'everyday-tee', size: 'M', quantity: 2 }],
    ALL_CLOTHES,
    stats
  );
  assert.equal(validBag.isValid, true);
  assert.equal(validBag.blockingMessage, null);
});

test('generateVerificationCode, normalizeVerificationCode, and findOrderByVerificationCode cross-check purchases cleanly', () => {
  const code = generateVerificationCode();
  assert.match(code, /^BRN-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{6}$/);

  assert.equal(normalizeVerificationCode(' brn 7k4m9p '), 'BRN-7K4M9P');
  assert.equal(normalizeVerificationCode('7k4m9p'), 'BRN-7K4M9P');
  assert.equal(normalizeVerificationCode('BRN-7K4M9P'), 'BRN-7K4M9P');

  const pickupOrder = parseOrderRecordDoc('ord-pickup', {
    orderNumber: 'BRN-8821',
    buyerUid: 'buyer-1',
    customerName: 'Sora',
    email: 'sora@example.com',
    shippingAddress: 'BERNOS STUDIO PICKUP COUNTER',
    fulfillmentType: 'PICKUP',
    paymentMethod: 'PAY_AT_PICKUP',
    verificationCode: 'BRN-9X2M4Q',
    itemCount: 2,
    subtotal: 140,
    bundleDiscount: 14,
    shipping: 0,
    total: 126,
    status: 'CONFIRMED',
    items: [
      {
        productId: 'signature-hoodie',
        name: 'SIGNATURE HOODIE',
        sku: '001',
        size: 'L',
        quantity: 1,
        lineTotal: 95,
      },
      {
        productId: 'everyday-tee',
        name: 'EVERYDAY TEE',
        sku: '002',
        size: 'M',
        quantity: 1,
        lineTotal: 45,
      },
    ],
  });

  assert.ok(pickupOrder);
  assert.equal(pickupOrder.fulfillmentType, 'PICKUP');
  assert.equal(pickupOrder.paymentMethod, 'PAY_AT_PICKUP');
  assert.equal(pickupOrder.verificationCode, 'BRN-9X2M4Q');

  const matched = findOrderByVerificationCode([pickupOrder], '9x2m4q');
  assert.ok(matched);
  assert.equal(matched.id, 'ord-pickup');
  assert.equal(matched.items.length, 2);

  assert.equal(findOrderByVerificationCode([pickupOrder], 'BRN-000000'), null);
});

test('exclusive drops block non-top customers and allow verified top customers', () => {
  const exclusiveHoodie = {
    ...ALL_CLOTHES[0]!,
    id: 'vault-archive-hoodie',
    name: 'VAULT ARCHIVE HOODIE',
    isExclusive: true,
    stock: 10,
  };

  const blocked = canAddProductToBag({
    product: exclusiveHoodie,
    bag: [],
    statsMap: {},
    hasExclusiveAccess: false,
  });
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.reason, 'EXCLUSIVE_LOCKED');

  const allowed = canAddProductToBag({
    product: exclusiveHoodie,
    bag: [],
    statsMap: {},
    hasExclusiveAccess: true,
  });
  assert.equal(allowed.allowed, true);

  const bundleBlocked = canAddFitBundleToBag(
    { OUTERWEAR: { productId: exclusiveHoodie.id, size: 'L' } },
    [exclusiveHoodie, ...ALL_CLOTHES],
    [],
    {},
    false
  );
  assert.equal(bundleBlocked.allowed, false);
  assert.deepEqual(bundleBlocked.exclusiveLockedNames, ['VAULT ARCHIVE HOODIE']);

  const bagBlocked = validateBagStock(
    [{ productId: exclusiveHoodie.id, size: 'L', quantity: 1 }],
    [exclusiveHoodie, ...ALL_CLOTHES],
    {},
    false
  );
  assert.equal(bagBlocked.isValid, false);
  assert.equal(
    bagBlocked.exclusiveLockedProductIds.has(exclusiveHoodie.id),
    true
  );
  assert.match(bagBlocked.blockingMessage ?? '', /Top Customers/);

  // Invited buyer with 2 remaining drop units cannot exceed allocation across SKUs or bundles
  const secondExclusiveTee = {
    ...ALL_CLOTHES[1]!,
    id: 'vault-tee',
    name: 'VAULT ARCHIVE TEE',
    isExclusive: true,
    stock: 10,
  };
  const exclusiveSet = new Set([exclusiveHoodie.id, secondExclusiveTee.id]);
  const withinQuota = canAddProductToBag({
    product: secondExclusiveTee,
    bag: [{ productId: exclusiveHoodie.id, size: 'L', quantity: 1 }],
    statsMap: {},
    hasExclusiveAccess: true,
    remainingDropUnits: 2,
    exclusiveProductIds: exclusiveSet,
  });
  assert.equal(withinQuota.allowed, true);

  const overQuota = canAddProductToBag({
    product: secondExclusiveTee,
    bag: [{ productId: exclusiveHoodie.id, size: 'L', quantity: 2 }],
    statsMap: {},
    hasExclusiveAccess: true,
    remainingDropUnits: 2,
    exclusiveProductIds: exclusiveSet,
  });
  assert.equal(overQuota.allowed, false);
  assert.equal(overQuota.reason, 'EXCLUSIVE_LOCKED');

  const bagOverQuota = validateBagStock(
    [
      { productId: exclusiveHoodie.id, size: 'L', quantity: 1 },
      { productId: secondExclusiveTee.id, size: 'M', quantity: 2 },
    ],
    [exclusiveHoodie, secondExclusiveTee, ...ALL_CLOTHES],
    {},
    true,
    2
  );
  assert.equal(bagOverQuota.isValid, false);
  assert.match(bagOverQuota.blockingMessage ?? '', /Drop allocation limit/);
});

test('per-size inventory enforces availability per garment size across add, bundle, and bag checks', () => {
  const hoodie = ALL_CLOTHES[0]!;
  const sizedStats = {
    [hoodie.id]: {
      productId: hoodie.id,
      likesCount: 0,
      salesCount: 0,
      revenueTotal: 0,
      stockOverride: 5,
      sizeStock: { S: 2, M: 3, L: 0, XL: 0 },
    },
  };

  assert.equal(getEffectiveStockForSize(hoodie, 'L', sizedStats), 0);
  assert.equal(getEffectiveStockForSize(hoodie, 'M', sizedStats), 3);

  const soldOutSize = canAddProductToBag({
    product: hoodie,
    size: 'L',
    bag: [],
    statsMap: sizedStats,
  });
  assert.equal(soldOutSize.allowed, false);
  assert.equal(soldOutSize.reason, 'SOLD_OUT');

  const availSize = canAddProductToBag({
    product: hoodie,
    size: 'M',
    bag: [],
    statsMap: sizedStats,
  });
  assert.equal(availSize.allowed, true);
  assert.equal(availSize.remainingStock, 3);

  const bagCheck = validateBagStock(
    [{ productId: hoodie.id, size: 'L', quantity: 1 }],
    ALL_CLOTHES,
    sizedStats
  );
  assert.equal(bagCheck.isValid, false);
  assert.match(bagCheck.blockingMessage ?? '', /SIGNATURE HOODIE \(L\)/);
});

test('parseOrderRecordDoc hydrates deliveryCoordinates, handoff status, and edit payloads', () => {
  const deliveredOrder = parseOrderRecordDoc('ord-geo-1', {
    orderNumber: 'BRN-9012',
    buyerUid: 'buyer-geo',
    customerName: 'Samira',
    email: 'samira@example.com',
    shippingAddress: '24 Redchurch St, London E2 8AA',
    fulfillmentType: 'DELIVERY',
    paymentMethod: 'PAY_CARRIER_AT_ARRIVAL',
    verificationCode: 'BRN-4K8N2P',
    itemCount: 1,
    subtotal: 95,
    bundleDiscount: 0,
    shipping: 0,
    deliveryDistanceKm: 4.2,
    driverDeliveryFee: 7.1,
    deliveryCoordinates: { lng: -0.0754, lat: 51.5245 },
    total: 95,
    status: 'COMPLETED',
    items: [
      {
        productId: 'signature-hoodie',
        name: 'SIGNATURE HOODIE',
        sku: '001',
        size: 'M',
        quantity: 1,
        lineTotal: 95,
      },
    ],
  });

  assert.ok(deliveredOrder);
  assert.equal(deliveredOrder.status, 'COMPLETED');
  assert.equal(formatOrderStatusLabel(deliveredOrder.status), 'HANDED OFF · COMPLETED');
  assert.deepEqual(deliveredOrder.deliveryCoordinates, {
    lng: -0.0754,
    lat: 51.5245,
  });
  assert.match(
    buildGoogleMapsPinUrl(deliveredOrder.deliveryCoordinates!),
    /51\.524500.*-0\.075400/
  );

  const clothForm = productToClothFormInput(ALL_CLOTHES[0]!, {
    S: 1,
    M: 2,
    L: 3,
    XL: 0,
  });
  const clothUpdate = buildClothUpdatePayload(ALL_CLOTHES[0]!, clothForm);
  assert.equal(clothUpdate.stock, 6);
  assert.deepEqual(clothUpdate.sizeStock, { S: 1, M: 2, L: 3, XL: 0 });

  const fitForm = styledFitToFormInput(FIT_PRESETS[0]!, ALL_CLOTHES);
  const { payload: fitUpdate, clearImage } = buildStyledFitUpdatePayload(
    FIT_PRESETS[0]!,
    { ...fitForm, name: 'CONCRETE REMIX', image: '' },
    ALL_CLOTHES
  );
  assert.equal(fitUpdate.name, 'CONCRETE REMIX');
  assert.equal(clearImage, false);
});

test('parseOrderRecordDoc hydrates CANCELLED status, customerPhone, and deliveryNote', () => {
  const cancelledOrder = parseOrderRecordDoc('ord-cancelled-1', {
    orderNumber: 'BRN-9901',
    buyerUid: 'phone-uid',
    customerName: 'Nadia',
    email: 'nadia@example.com',
    customerPhone: '+44 7700 900077',
    shippingAddress: '12 Redchurch St, London E2',
    deliveryNote: 'Ring studio buzzer 4',
    fulfillmentType: 'DELIVERY',
    verificationCode: 'BRN-9Z2K4M',
    itemCount: 1,
    subtotal: 95,
    total: 95,
    status: 'CANCELLED',
    items: [
      {
        productId: 'signature-hoodie',
        name: 'SIGNATURE HOODIE',
        sku: '001',
        size: 'M',
        quantity: 1,
        lineTotal: 95,
      },
    ],
  });
  assert.ok(cancelledOrder);
  assert.equal(cancelledOrder.status, 'CANCELLED');
  assert.equal(formatOrderStatusLabel(cancelledOrder.status), 'CANCELLED · RESTOCKED');
  assert.equal(cancelledOrder.customerPhone, '+44 7700 900077');
  assert.equal(cancelledOrder.deliveryNote, 'Ring studio buzzer 4');
});

test('payment method helpers enforce prepaid Braintree for PICKUP while supporting delivery arrival and legacy PAY_AT_PICKUP display', () => {
  assert.equal(
    isPaymentChoiceAllowedForFulfillment('PICKUP', 'PAY_ON_ARRIVAL'),
    false
  );
  assert.equal(
    isPaymentChoiceAllowedForFulfillment('PICKUP', 'PAYPAL_BRAINTREE'),
    true
  );
  assert.equal(
    isPaymentChoiceAllowedForFulfillment('DELIVERY', 'PAY_ON_ARRIVAL'),
    true
  );
  assert.equal(
    resolvePaymentChoiceForFulfillment('PICKUP', 'PAY_ON_ARRIVAL'),
    'PAYPAL_BRAINTREE'
  );
  assert.equal(
    getPaymentMethodForFulfillment('PICKUP', 'PAY_ON_ARRIVAL'),
    'PAYPAL_BRAINTREE'
  );
  assert.equal(
    getPaymentMethodForFulfillment('DELIVERY', 'PAY_ON_ARRIVAL'),
    'PAY_CARRIER_AT_ARRIVAL'
  );
  assert.equal(
    getPaymentMethodForFulfillment('DELIVERY', 'PAYPAL_BRAINTREE'),
    'PAYPAL_BRAINTREE'
  );
  assert.equal(getDefaultPaymentStatus('PAYPAL_BRAINTREE'), 'PENDING_BRAINTREE');
  assert.equal(getDefaultPaymentStatus('PAY_AT_PICKUP'), 'UNPAID_ON_ARRIVAL');
  assert.equal(
    formatPaymentMethodLabel('PAYPAL_BRAINTREE', 'PAID'),
    'PAID · PAYPAL BRAINTREE'
  );
  assert.equal(
    formatPaymentMethodLabel('PAY_CARRIER_AT_ARRIVAL', 'UNPAID_ON_ARRIVAL'),
    'PAY DRIVER AT ARRIVAL'
  );

  const braintreeOrder = parseOrderRecordDoc('ord-bt-1', {
    orderNumber: 'BRN-9910',
    buyerUid: 'buyer-braintree',
    customerName: 'Tessa',
    email: 'tessa@example.com',
    shippingAddress: 'BERNOS STUDIO PICKUP COUNTER',
    fulfillmentType: 'PICKUP',
    paymentMethod: 'PAYPAL_BRAINTREE',
    paymentStatus: 'PAID',
    braintreeTransactionId: 'bt9x8k2m',
    verificationCode: 'BRN-4P7M2Q',
    itemCount: 1,
    subtotal: 95,
    total: 95,
    status: 'CONFIRMED',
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
  });
  assert.ok(braintreeOrder);
  assert.equal(braintreeOrder.paymentMethod, 'PAYPAL_BRAINTREE');
  assert.equal(braintreeOrder.paymentStatus, 'PAID');
  assert.equal(braintreeOrder.braintreeTransactionId, 'bt9x8k2m');
});

test('branch attribution hydrates on team members/orders and isolates cross-branch visibility', async () => {
  const { orderMatchesBranch, resolveBranchShortLabel } = await import('./adminOperations');
  const { filterAdminOrders } = await import('./orderManagement');

  const londonMember = buildTeamMemberPayload(
    {
      name: 'Samira London',
      email: 'samira.london@bernos.co',
      role: 'ADMIN',
      branchId: 'london-shoreditch',
      branchName: 'LONDON STUDIO',
    },
    'uid-root',
    'root.owner@bernos.test'
  );
  assert.equal(londonMember.branchId, 'london-shoreditch');
  assert.equal(londonMember.branchName, 'LONDON STUDIO');

  const hydratedLondon = parseTeamMemberDoc(londonMember.id, {
    ...londonMember,
  });
  assert.equal(hydratedLondon?.branchId, 'london-shoreditch');
  assert.equal(hydratedLondon?.branchName, 'LONDON STUDIO');

  const legacyMember = parseTeamMemberDoc('legacy_bernos_co', {
    email: 'legacy@bernos.co',
    name: 'Legacy Ops',
    role: 'TEAM',
    status: 'ACTIVE',
  });
  assert.equal(legacyMember?.branchId, 'addis-bole');

  const londonOrder = parseOrderRecordDoc('ord-ldn', {
    orderNumber: 'BRN-5001',
    buyerUid: 'b1',
    customerName: 'Aria',
    email: 'aria@example.com',
    shippingAddress: 'Redchurch St',
    branchId: 'london-shoreditch',
    branchName: 'LONDON STUDIO',
    total: 95,
    status: 'CONFIRMED',
    items: [],
  });
  const addisOrder = parseOrderRecordDoc('ord-add', {
    orderNumber: 'BRN-5002',
    buyerUid: 'b2',
    customerName: 'Dawit',
    email: 'dawit@example.com',
    shippingAddress: 'Bole St',
    total: 120,
    status: 'CONFIRMED',
    items: [],
  });

  assert.ok(londonOrder && addisOrder);
  assert.equal(orderMatchesBranch(londonOrder.branchId, 'london-shoreditch'), true);
  assert.equal(orderMatchesBranch(londonOrder.branchId, 'addis-bole'), false);
  assert.equal(orderMatchesBranch(addisOrder.branchId, 'addis-bole'), true);
  assert.equal(orderMatchesBranch(addisOrder.branchId, 'london-shoreditch'), false);
  assert.equal(orderMatchesBranch(londonOrder.branchId, 'ALL'), true);

  const filtered = filterAdminOrders([londonOrder, addisOrder], {
    statusFilter: 'ALL',
    fulfillmentFilter: 'ALL',
    searchQuery: '',
    branchFilter: 'london-shoreditch',
  });
  assert.deepEqual(
    filtered.map((o) => o.id),
    ['ord-ldn']
  );

  assert.equal(
    resolveBranchShortLabel('london-shoreditch', [
      { id: 'london-shoreditch', shortLabel: 'LONDON STUDIO' },
    ]),
    'LONDON STUDIO'
  );
});

test('local guest orders enforce 24h TTL expiry and clear cleanly with delivery PII', async () => {
  const {
    clearLocalGuestOrders,
    clearPersistedDeliverySelection,
    DELIVERY_SELECTION_STORAGE_KEY,
    getLocalGuestOrders,
    GUEST_ORDER_TTL_MS,
    GUEST_PREVIEW_ORDERS_STORAGE_KEY,
    saveLocalGuestOrder,
  } = await import('./adminOperations');

  const backingStore = new Map<string, string>();
  const prevWindow = (globalThis as { window?: unknown }).window;
  (globalThis as { window?: unknown }).window = {
    localStorage: {
      getItem: (key: string) => backingStore.get(key) ?? null,
      setItem: (key: string, val: string) => backingStore.set(key, val),
      removeItem: (key: string) => backingStore.delete(key),
    },
  };

  try {
    const t0 = 1_700_000_000_000;
    const baseOrder: Parameters<typeof saveLocalGuestOrder>[0] = {
      id: 'ord-guest-1',
      orderNumber: 'BRN-112233',
      buyerUid: 'guest-local',
      customerName: 'Alex Guest',
      email: 'alex@example.com',
      customerPhone: '+15550001111',
      shippingAddress: '10 Concrete St, London E2 8AA',
      fulfillmentType: 'DELIVERY',
      paymentMethod: 'PAY_CARRIER_AT_ARRIVAL',
      verificationCode: 'BRN-9K2M4Q',
      itemCount: 1,
      subtotal: 95,
      bundleDiscount: 0,
      shipping: 0,
      total: 95,
      items: [],
      status: 'AWAITING_STAFF_CONFIRMATION',
      createdAtMs: t0,
    };

    saveLocalGuestOrder(baseOrder, t0);
    // Within 24h TTL: present
    const withinTtl = getLocalGuestOrders(t0 + GUEST_ORDER_TTL_MS - 1000);
    assert.equal(withinTtl.length, 1);
    assert.equal(withinTtl[0]?.orderNumber, 'BRN-112233');

    // Past 24h TTL: pruned and key removed
    const expired = getLocalGuestOrders(t0 + GUEST_ORDER_TTL_MS + 1000);
    assert.equal(expired.length, 0);
    assert.equal(backingStore.has(GUEST_PREVIEW_ORDERS_STORAGE_KEY), false);

    // Clear helpers wipe both guest orders and delivery selection PII
    saveLocalGuestOrder(baseOrder, t0);
    backingStore.set(
      DELIVERY_SELECTION_STORAGE_KEY,
      JSON.stringify({ address: 'Secret Street 12', phone: '+15559998888' })
    );
    assert.equal(backingStore.has(GUEST_PREVIEW_ORDERS_STORAGE_KEY), true);
    assert.equal(backingStore.has(DELIVERY_SELECTION_STORAGE_KEY), true);

    clearLocalGuestOrders();
    clearPersistedDeliverySelection();
    assert.equal(backingStore.has(GUEST_PREVIEW_ORDERS_STORAGE_KEY), false);
    assert.equal(backingStore.has(DELIVERY_SELECTION_STORAGE_KEY), false);
  } finally {
    (globalThis as { window?: unknown }).window = prevWindow;
  }
});

test('ApiRequestError classifies transient vs explicit client checkout errors for idempotency preservation', async () => {
  const { ApiRequestError } = await import('./backendApi');
  const { shouldPreserveIdempotencyKeyOnError } = await import('../hooks/useCheckout');

  assert.equal(
    shouldPreserveIdempotencyKeyOnError(
      new ApiRequestError('Request timed out', { status: 0, isTimeout: true })
    ),
    true
  );
  assert.equal(
    shouldPreserveIdempotencyKeyOnError(
      new ApiRequestError('Network offline', { status: 0, isNetworkError: true })
    ),
    true
  );
  assert.equal(
    shouldPreserveIdempotencyKeyOnError(
      new ApiRequestError('Gateway error', { status: 502 })
    ),
    true
  );
  assert.equal(
    shouldPreserveIdempotencyKeyOnError(
      new ApiRequestError('In progress', { status: 409, code: 'CHECKOUT_IN_PROGRESS' })
    ),
    true
  );
  // Explicit card decline (402) or validation error (400) rotates cleanly
  assert.equal(
    shouldPreserveIdempotencyKeyOnError(
      new ApiRequestError('Card declined', { status: 402, code: 'BRAINTREE_DECLINED' })
    ),
    false
  );
  assert.equal(
    shouldPreserveIdempotencyKeyOnError(
      new ApiRequestError('Invalid bag', { status: 400 })
    ),
    false
  );
});



