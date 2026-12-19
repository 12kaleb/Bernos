import test from 'node:test';
import assert from 'node:assert/strict';
import { ALL_CLOTHES } from '../data/collection';
import {
  addFitBundleToBag,
  addItemToBag,
  calculateBagTotals,
  calculateDeliveryFee,
  calculateFitBundleQuote,
  filterProductsByCategory,
  formatCatalogRange,
  formatCurrency,
  formatOrderNumber,
  formatSizeFilterLabel,
  getAdjacentProduct,
  getBagCount,
  getColorVariantStockCount,
  getDetailedBagItems,
  getSizeMeasurements,
  isProductAvailableInSize,
  isWithinDeliveryZone,
  LETTER_SIZE_OPTIONS,
  MAX_COURIER_DELIVERY_RADIUS_KM,
  parseDeliveryDistanceInput,
  parsePrice,
  queryCatalogProducts,
  removeBagItem,
  SIZE_FILTER_OPTIONS,
  updateBagItemQuantity,
  validateCheckoutForm,
  validateWaitlistEmail,
  WAIST_SIZE_OPTIONS,
} from './catalog';

test('filterProductsByCategory returns all clothes for ALL and filters subsets accurately', () => {
  assert.equal(filterProductsByCategory(ALL_CLOTHES, 'ALL').length, 7);
  assert.equal(filterProductsByCategory(ALL_CLOTHES, 'OUTERWEAR').length, 3);
  assert.equal(filterProductsByCategory(ALL_CLOTHES, 'TOPS').length, 2);
  assert.equal(filterProductsByCategory(ALL_CLOTHES, 'BOTTOMS').length, 2);
});

test('addItemToBag increments matching product+size or appends new entry', () => {
  let bag = addItemToBag([], 'signature-hoodie', 'L');
  assert.equal(getBagCount(bag), 1);

  bag = addItemToBag(bag, 'signature-hoodie', 'L');
  assert.equal(bag.length, 1);
  assert.equal(getBagCount(bag), 2);

  bag = addItemToBag(bag, 'everyday-tee', 'M');
  assert.equal(bag.length, 2);
  assert.equal(getBagCount(bag), 3);
});

test('formatCatalogRange formats padded count and category label', () => {
  assert.equal(formatCatalogRange(7, 'ALL'), '001—007 / FULL ARCHIVE');
  assert.equal(formatCatalogRange(3, 'OUTERWEAR'), '001—003 / OUTERWEAR');
});

test('getAdjacentProduct wraps cleanly at start and end of catalog', () => {
  const prevFromFirst = getAdjacentProduct(
    ALL_CLOTHES,
    ALL_CLOTHES[0]!.id,
    'prev'
  );
  assert.equal(prevFromFirst?.id, ALL_CLOTHES[ALL_CLOTHES.length - 1]?.id);

  const nextFromFirst = getAdjacentProduct(
    ALL_CLOTHES,
    ALL_CLOTHES[0]!.id,
    'next'
  );
  assert.equal(nextFromFirst?.id, ALL_CLOTHES[1]?.id);
});

test('getSizeMeasurements returns garment dimensions per category and size', () => {
  assert.match(getSizeMeasurements('OUTERWEAR', 'L'), /Chest 26\.0"/);
  assert.match(getSizeMeasurements('BOTTOMS', '32'), /Waist 33"/);
});

test('parsePrice and formatCurrency handle whole and decimal currency amounts accurately', () => {
  assert.equal(parsePrice('$95'), 95);
  assert.equal(parsePrice('$120'), 120);
  assert.equal(formatCurrency(215), '$215');
  assert.equal(formatCurrency(5), '$5');
  assert.equal(formatCurrency(7.5), '$7.50');
  assert.equal(formatCurrency(102.5), '$102.50');
});

test('calculateDeliveryFee applies $5 starting fee plus $0.50 per km', () => {
  assert.equal(calculateDeliveryFee(0), 5);
  assert.equal(calculateDeliveryFee(-4), 5);
  assert.equal(calculateDeliveryFee(1), 5.5);
  assert.equal(calculateDeliveryFee(3.5), 6.75);
  assert.equal(calculateDeliveryFee(5), 7.5);
  assert.equal(calculateDeliveryFee(10), 10);
});

test('updateBagItemQuantity and removeBagItem manage bag quantities cleanly', () => {
  let bag = addItemToBag([], 'signature-hoodie', 'L');
  bag = updateBagItemQuantity(bag, 'signature-hoodie', 'L', 2);
  assert.equal(bag[0]?.quantity, 3);

  bag = updateBagItemQuantity(bag, 'signature-hoodie', 'L', -2);
  assert.equal(bag[0]?.quantity, 1);

  bag = updateBagItemQuantity(bag, 'signature-hoodie', 'L', -1);
  assert.equal(bag.length, 0);

  bag = addItemToBag(bag, 'everyday-tee', 'M');
  bag = addItemToBag(bag, 'utility-cargo', '32');
  bag = removeBagItem(bag, 'everyday-tee', 'M');
  assert.equal(bag.length, 1);
  assert.equal(bag[0]?.productId, 'utility-cargo');
});

test('calculateBagTotals and getDetailedBagItems compute goods total and separate driver delivery fee', () => {
  const emptyTotals = calculateBagTotals([], ALL_CLOTHES);
  assert.equal(emptyTotals.subtotal, 0);
  assert.equal(emptyTotals.shipping, 0);
  assert.equal(emptyTotals.driverDeliveryFee, 0);
  assert.equal(emptyTotals.deliveryFeePaidToDriver, true);
  assert.equal(emptyTotals.total, 0);

  let bag = addItemToBag([], 'signature-hoodie', 'L'); // $95
  let totals = calculateBagTotals(bag, ALL_CLOTHES, 'DELIVERY', 5);
  assert.equal(totals.itemCount, 1);
  assert.equal(totals.subtotal, 95);
  assert.equal(totals.shipping, 0);
  assert.equal(totals.deliveryFeePaidToDriver, true);
  assert.equal(totals.deliveryDistanceKm, 5);
  assert.equal(totals.driverDeliveryFee, 7.5);
  assert.equal(totals.totalWithDriverFee, 102.5);
  assert.equal(totals.total, 95);

  totals = calculateBagTotals(bag, ALL_CLOTHES, 'DELIVERY', 10);
  assert.equal(totals.deliveryDistanceKm, 10);
  assert.equal(totals.driverDeliveryFee, 10);
  assert.equal(totals.totalWithDriverFee, 105);
  assert.equal(totals.total, 95);

  bag = addItemToBag(bag, 'everyday-tee', 'M'); // +$45 => $140
  totals = calculateBagTotals(bag, ALL_CLOTHES, 'DELIVERY', 0);
  assert.equal(totals.subtotal, 140);
  assert.equal(totals.shipping, 0);
  assert.equal(totals.driverDeliveryFee, 5);
  assert.equal(totals.total, 140);

  const detailed = getDetailedBagItems(bag, ALL_CLOTHES);
  assert.equal(detailed.length, 2);
  assert.equal(detailed[1]?.lineTotal, 45);
});

test('validateCheckoutForm rejects empty/invalid inputs and accepts valid details', () => {
  const invalid = validateCheckoutForm({
    fullName: '',
    email: 'bad-email',
    address: '12',
    city: '',
    postalCode: '',
  });
  assert.equal(invalid.isValid, false);
  assert.ok(invalid.errors.fullName);
  assert.ok(invalid.errors.email);
  assert.ok(invalid.errors.address);
  assert.ok(invalid.errors.city);
  assert.ok(invalid.errors.postalCode);

  const valid = validateCheckoutForm({
    fullName: 'Kaleb Teshome',
    email: 'kaleb@example.com',
    address: '742 Concrete Ave',
    city: 'London',
    postalCode: 'E2 8AA',
  });
  assert.equal(valid.isValid, true);
  assert.deepEqual(valid.errors, {});
  assert.match(formatOrderNumber(1764259803123), /^BRN-3123$/);

  const pickupBag = addItemToBag([], 'signature-hoodie', 'L');
  const pickupTotals = calculateBagTotals(pickupBag, ALL_CLOTHES, 'PICKUP', 12);
  assert.equal(pickupTotals.shipping, 0);
  assert.equal(pickupTotals.deliveryFeePaidToDriver, false);
  assert.equal(pickupTotals.deliveryDistanceKm, 0);
  assert.equal(pickupTotals.driverDeliveryFee, 0);
  assert.equal(pickupTotals.totalWithDriverFee, 95);
  assert.equal(pickupTotals.total, 95);

  const validPickupForm = validateCheckoutForm(
    {
      fullName: 'Kaleb Teshome',
      email: 'kaleb@example.com',
      address: '',
      city: '',
      postalCode: '',
    },
    'PICKUP'
  );
  assert.equal(validPickupForm.isValid, true);
  assert.deepEqual(validPickupForm.errors, {});

  const invalidDeliveryForm = validateCheckoutForm(
    {
      fullName: 'Kaleb Teshome',
      email: 'kaleb@example.com',
      address: '',
      city: '',
      postalCode: '',
      distanceKm: '-2',
    },
    'DELIVERY'
  );
  assert.equal(invalidDeliveryForm.isValid, false);
  assert.ok(invalidDeliveryForm.errors.address);
  assert.ok(invalidDeliveryForm.errors.distanceKm);
  assert.equal(parseDeliveryDistanceInput('3.5'), 3.5);
  assert.equal(parseDeliveryDistanceInput('-1'), null);
});

test('queryCatalogProducts filters by category/query and sorts by price accurately', () => {
  const hoodieSearch = queryCatalogProducts(ALL_CLOTHES, {
    category: 'ALL',
    query: 'hoodie',
    sort: 'PRICE_ASC',
  });
  assert.equal(hoodieSearch.length, 2);
  assert.equal(hoodieSearch[0]?.id, 'signature-hoodie');
  assert.equal(hoodieSearch[1]?.id, 'heavyweight-zip-hoodie');

  const highToLow = queryCatalogProducts(ALL_CLOTHES, {
    category: 'OUTERWEAR',
    sort: 'PRICE_DESC',
  });
  assert.deepEqual(
    highToLow.map((item) => item.id),
    ['field-overshirt', 'heavyweight-zip-hoodie', 'signature-hoodie']
  );

  const emptySearch = queryCatalogProducts(ALL_CLOTHES, {
    category: 'TOPS',
    query: 'cargo',
  });
  assert.equal(emptySearch.length, 0);
});

test('validateWaitlistEmail validates Drop 002 waitlist emails', () => {
  assert.ok(validateWaitlistEmail(''));
  assert.ok(validateWaitlistEmail('not-an-email'));
  assert.equal(validateWaitlistEmail('street@bernos.studio'), null);
});

test('calculateFitBundleQuote applies 10% for 2 pieces and 15% for 3 pieces', () => {
  const emptyQuote = calculateFitBundleQuote({}, ALL_CLOTHES);
  assert.equal(emptyQuote.pieceCount, 0);
  assert.equal(emptyQuote.isEligible, false);
  assert.equal(emptyQuote.discountPercent, 0);
  assert.equal(emptyQuote.finalPrice, 0);

  const oneQuote = calculateFitBundleQuote(
    { OUTERWEAR: { productId: 'signature-hoodie', size: 'L' } },
    ALL_CLOTHES
  );
  assert.equal(oneQuote.pieceCount, 1);
  assert.equal(oneQuote.isEligible, false);
  assert.equal(oneQuote.discountAmount, 0);
  assert.equal(oneQuote.finalPrice, 95);

  const twoQuote = calculateFitBundleQuote(
    {
      OUTERWEAR: { productId: 'signature-hoodie', size: 'L' },
      BOTTOMS: { productId: 'utility-cargo', size: '32' },
    },
    ALL_CLOTHES
  );
  // $95 + $110 = $205; 10% = $21 (rounded) => $184
  assert.equal(twoQuote.pieceCount, 2);
  assert.equal(twoQuote.isEligible, true);
  assert.equal(twoQuote.discountPercent, 10);
  assert.equal(twoQuote.originalSubtotal, 205);
  assert.equal(twoQuote.discountAmount, 21);
  assert.equal(twoQuote.finalPrice, 184);

  const threeQuote = calculateFitBundleQuote(
    {
      OUTERWEAR: { productId: 'signature-hoodie', size: 'L' },
      TOPS: { productId: 'everyday-tee', size: 'M' },
      BOTTOMS: { productId: 'utility-cargo', size: '32' },
    },
    ALL_CLOTHES
  );
  // $95 + $45 + $110 = $250; 15% = $38 (rounded) => $212
  assert.equal(threeQuote.pieceCount, 3);
  assert.equal(threeQuote.isEligible, true);
  assert.equal(threeQuote.discountPercent, 15);
  assert.equal(threeQuote.originalSubtotal, 250);
  assert.equal(threeQuote.discountAmount, 38);
  assert.equal(threeQuote.finalPrice, 212);
});

test('addFitBundleToBag and calculateBagTotals persist and recalculate bundle discounts dynamically', () => {
  let bag = addFitBundleToBag(
    [],
    {
      OUTERWEAR: { productId: 'signature-hoodie', size: 'L' },
      TOPS: { productId: 'everyday-tee', size: 'M' },
      BOTTOMS: { productId: 'utility-cargo', size: '32' },
    },
    ALL_CLOTHES,
    'fit-test-1'
  );
  assert.equal(getBagCount(bag), 3);

  let totals = calculateBagTotals(bag, ALL_CLOTHES);
  assert.equal(totals.subtotal, 250);
  assert.equal(totals.bundleDiscount, 38);
  assert.equal(totals.discountedSubtotal, 212);
  assert.equal(totals.shipping, 0);
  assert.equal(totals.total, 212);

  // Removing 1 piece drops the remaining 2 pieces in the bundle to 10% off ($95 + $110 = $205 => -$21 = $184)
  bag = removeBagItem(bag, 'everyday-tee', 'M', 'fit-test-1');
  totals = calculateBagTotals(bag, ALL_CLOTHES);
  assert.equal(totals.subtotal, 205);
  assert.equal(totals.bundleDiscount, 21);
  assert.equal(totals.discountedSubtotal, 184);

  // Removing another piece drops bundle count to 1 => 0% bundle discount ($95 goods total, no company shipping fee added)
  bag = removeBagItem(bag, 'utility-cargo', '32', 'fit-test-1');
  totals = calculateBagTotals(bag, ALL_CLOTHES);
  assert.equal(totals.subtotal, 95);
  assert.equal(totals.bundleDiscount, 0);
  assert.equal(totals.shipping, 0);
  assert.equal(totals.deliveryFeePaidToDriver, true);
  assert.equal(totals.total, 95);
});

test('isWithinDeliveryZone and validateCheckoutForm enforce courier delivery zone limit', () => {
  assert.equal(isWithinDeliveryZone(null), false);
  assert.equal(isWithinDeliveryZone(0), true);
  assert.equal(isWithinDeliveryZone(MAX_COURIER_DELIVERY_RADIUS_KM), true);
  assert.equal(isWithinDeliveryZone(MAX_COURIER_DELIVERY_RADIUS_KM + 0.5), false);

  const outOfZone = validateCheckoutForm(
    {
      fullName: 'Kaleb Teshome',
      email: 'kaleb@example.com',
      address: '99 Faraway Rd',
      city: 'Reading',
      postalCode: 'RG1 1AA',
      distanceKm: '55',
    },
    'DELIVERY'
  );
  assert.equal(outOfZone.isValid, false);
  assert.match(outOfZone.errors.distanceKm ?? '', /40 km/i);
});

test('validateCheckoutForm enforces contact phone when provided and rejects oversized deliveryNote', () => {
  const badPhone = validateCheckoutForm(
    {
      fullName: 'Kaleb Teshome',
      email: 'kaleb@example.com',
      phone: '123',
      address: '742 Concrete Ave',
      city: 'London',
      postalCode: 'E2 8AA',
      deliveryNote: 'Leave with concierge',
    },
    'DELIVERY'
  );
  assert.equal(badPhone.isValid, false);
  assert.ok(badPhone.errors.phone);

  const longNote = validateCheckoutForm(
    {
      fullName: 'Kaleb Teshome',
      email: 'kaleb@example.com',
      phone: '+44 7700 900077',
      address: '742 Concrete Ave',
      city: 'London',
      postalCode: 'E2 8AA',
      deliveryNote: 'A'.repeat(245),
    },
    'DELIVERY'
  );
  assert.equal(longNote.isValid, false);
  assert.ok(longNote.errors.deliveryNote);

  const ok = validateCheckoutForm(
    {
      fullName: 'Kaleb Teshome',
      email: 'kaleb@example.com',
      phone: '+44 7700 900077',
      address: '742 Concrete Ave',
      city: 'London',
      postalCode: 'E2 8AA',
      deliveryNote: 'Call when outside black steel gate.',
    },
    'DELIVERY'
  );
  assert.equal(ok.isValid, true);
});

test('queryCatalogProducts supports inStockOnly and exclusiveOnly toggles', () => {
  const mixed = [
    ...ALL_CLOTHES,
    {
      ...ALL_CLOTHES[0]!,
      id: 'vip-archive-coat',
      name: 'VIP ARCHIVE COAT',
      isExclusive: true,
      stock: 4,
    },
  ];
  const vipOnly = queryCatalogProducts(mixed, {
    category: 'ALL',
    exclusiveOnly: true,
    inStockOnly: false,
  });
  assert.equal(vipOnly.length, 1);
  assert.equal(vipOnly[0]?.id, 'vip-archive-coat');

  const inStockOnly = queryCatalogProducts(mixed, {
    category: 'ALL',
    inStockOnly: true,
    stockMap: {
      'vip-archive-coat': { stockOverride: 0 },
      'signature-hoodie': { stockOverride: 0 },
    },
  });
  assert.equal(inStockOnly.some((i) => i.id === 'vip-archive-coat'), false);
  assert.equal(inStockOnly.some((i) => i.id === 'signature-hoodie'), false);
});

test('isProductAvailableInSize and queryCatalogProducts filter accurately by grouped letter and waist sizes', () => {
  assert.deepEqual([...LETTER_SIZE_OPTIONS], ['S', 'M', 'L', 'XL', 'XXL']);
  assert.deepEqual([...WAIST_SIZE_OPTIONS], ['28', '30', '32', '34']);
  assert.deepEqual(
    [...SIZE_FILTER_OPTIONS],
    ['ALL', 'S', 'M', 'L', 'XL', 'XXL', '28', '30', '32', '34']
  );
  assert.equal(formatSizeFilterLabel('ALL'), 'ALL SIZES');
  assert.equal(formatSizeFilterLabel('L'), 'L');
  assert.equal(formatSizeFilterLabel('32'), 'W32');

  const catalog = [
    ...ALL_CLOTHES,
    {
      ...ALL_CLOTHES[0]!,
      id: 'oversized-xxl-parka',
      name: 'OVERSIZED XXL PARKA',
      sizes: ['L', 'XL', 'XXL'],
      sizeStock: { L: 3, XL: 2, XXL: 1 },
    },
  ];

  // ALL returns every item including numeric-waist bottoms
  assert.equal(queryCatalogProducts(catalog, { category: 'ALL', size: 'ALL' }).length, catalog.length);

  // Utility cargo only has numeric waist sizes (28, 30, 32, 34), so it must be excluded for letter sizes
  const sizeM = queryCatalogProducts(catalog, { category: 'ALL', size: 'M' });
  assert.equal(sizeM.some((i) => i.id === 'utility-cargo'), false);
  assert.equal(sizeM.some((i) => i.id === 'signature-hoodie'), true);
  assert.equal(sizeM.some((i) => i.id === 'oversized-xxl-parka'), false);

  // Waist size 32 includes utility-cargo and excludes letter-sized hoodies
  const size32 = queryCatalogProducts(catalog, { category: 'ALL', size: '32' });
  assert.equal(size32.some((i) => i.id === 'utility-cargo'), true);
  assert.equal(size32.some((i) => i.id === 'signature-hoodie'), false);

  // XXL returns only the garment carrying XXL with stock > 0
  const sizeXXL = queryCatalogProducts(catalog, { category: 'ALL', size: 'XXL' });
  assert.deepEqual(
    sizeXXL.map((i) => i.id),
    ['oversized-xxl-parka']
  );

  // Out-of-stock live sizeStock overrides exclude the item for that size only
  const liveStock = {
    'signature-hoodie': { sizeStock: { S: 0, M: 4, L: 2, XL: 1 } },
    'oversized-xxl-parka': { sizeStock: { L: 3, XL: 2, XXL: 0 } },
  };
  assert.equal(isProductAvailableInSize(catalog[0]!, 'S', liveStock), false);
  assert.equal(isProductAvailableInSize(catalog[0]!, 'M', liveStock), true);
  assert.equal(
    queryCatalogProducts(catalog, { category: 'ALL', size: 'XXL', stockMap: liveStock }).length,
    0
  );
  assert.equal(
    queryCatalogProducts(catalog, { category: 'ALL', size: 'XL', stockMap: liveStock }).some(
      (i) => i.id === 'oversized-xxl-parka'
    ),
    true
  );

  // Base catalog stockOverride = 0 excludes item without per-size map
  assert.equal(
    isProductAvailableInSize(catalog[1]!, 'M', { 'everyday-tee': { stockOverride: 0 } }),
    false
  );
});

test('getColorVariantStockCount and addItemToBag handle per-color variants cleanly', () => {
  const hoodie = ALL_CLOTHES.find((p) => p.id === 'signature-hoodie');
  assert.ok(hoodie?.colorVariants && hoodie.colorVariants.length >= 2);
  const firstVariant = hoodie.colorVariants[0]!;
  const secondVariant = hoodie.colorVariants[1]!;

  const totalVariantStock = hoodie.colorVariants.reduce(
    (sum, v) => sum + (getColorVariantStockCount(v) ?? 0),
    0
  );
  assert.equal(totalVariantStock, hoodie.stock);
  assert.equal(getColorVariantStockCount(undefined), null);

  let bag = addItemToBag([], hoodie.id, 'L', undefined, firstVariant.id, firstVariant.name);
  bag = addItemToBag(bag, hoodie.id, 'L', undefined, firstVariant.id, firstVariant.name);
  bag = addItemToBag(bag, hoodie.id, 'L', undefined, secondVariant.id, secondVariant.name);
  assert.equal(bag.length, 2);
  assert.equal(bag[0]?.quantity, 2);
  assert.equal(bag[0]?.colorVariantId, firstVariant.id);
  assert.equal(bag[1]?.quantity, 1);
  assert.equal(bag[1]?.colorName, secondVariant.name);
});
