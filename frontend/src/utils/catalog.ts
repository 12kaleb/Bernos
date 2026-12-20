import {
  getFitDiscountRate,
  type BagEntry,
  type ClothingCategory,
  type FitSlotCategory,
  type ProductColorVariant,
  type ProductItem,
} from '../../../shared/catalog';

export { getFitDiscountRate, type BagEntry, type ProductColorVariant };

export interface FitSlotChoice {
  productId: string;
  size: string;
}

export type FitSelectionMap = Partial<Record<FitSlotCategory, FitSlotChoice>>;

export interface FitBundleQuote {
  pieceCount: number;
  isEligible: boolean;
  discountRate: number;
  discountPercent: number;
  originalSubtotal: number;
  discountAmount: number;
  finalPrice: number;
  statusLabel: string;
  nextTierHint: string;
}

export function filterProductsByCategory(
  products: ProductItem[],
  category: ClothingCategory
): ProductItem[] {
  if (category === 'ALL') {
    return products;
  }
  return products.filter((item) => item.category === category);
}

export function addItemToBag(
  bag: BagEntry[],
  productId: string,
  size: string,
  bundleId?: string,
  colorVariantId?: string,
  colorName?: string
): BagEntry[] {
  const existingIndex = bag.findIndex(
    (entry) =>
      entry.productId === productId &&
      entry.size === size &&
      entry.bundleId === bundleId &&
      entry.colorVariantId === colorVariantId
  );
  if (existingIndex === -1) {
    return [
      ...bag,
      {
        productId,
        size,
        quantity: 1,
        ...(bundleId ? { bundleId } : {}),
        ...(colorVariantId ? { colorVariantId } : {}),
        ...(colorName ? { colorName } : {}),
      },
    ];
  }
  return bag.map((entry, idx) =>
    idx === existingIndex
      ? { ...entry, quantity: entry.quantity + 1 }
      : entry
  );
}

export function addFitBundleToBag(
  bag: BagEntry[],
  selections: FitSelectionMap,
  products: ProductItem[],
  bundleId = `fit-${Date.now()}`
): BagEntry[] {
  const productMap = new Map(products.map((p) => [p.id, p]));
  const chosen: FitSlotChoice[] = [];

  (['OUTERWEAR', 'TOPS', 'BOTTOMS'] as FitSlotCategory[]).forEach((slot) => {
    const pick = selections[slot];
    if (pick && productMap.has(pick.productId)) {
      chosen.push(pick);
    }
  });

  if (chosen.length === 0) return bag;

  const taggedId = chosen.length >= 2 ? bundleId : undefined;
  let nextBag = bag;
  for (const pick of chosen) {
    nextBag = addItemToBag(nextBag, pick.productId, pick.size, taggedId);
  }
  return nextBag;
}

export function getBagCount(bag: BagEntry[]): number {
  return bag.reduce((sum, entry) => sum + entry.quantity, 0);
}

export function formatCatalogRange(
  count: number,
  category: ClothingCategory
): string {
  const padded = String(count).padStart(3, '0');
  const label = category === 'ALL' ? 'FULL ARCHIVE' : category;
  return `001—${padded} / ${label}`;
}

export function getAdjacentProduct(
  products: ProductItem[],
  currentId: string,
  direction: 'prev' | 'next'
): ProductItem | null {
  if (products.length === 0) return null;
  const idx = products.findIndex((item) => item.id === currentId);
  if (idx === -1) return products[0] ?? null;
  const nextIdx =
    direction === 'next'
      ? (idx + 1) % products.length
      : (idx - 1 + products.length) % products.length;
  return products[nextIdx] ?? null;
}

export function getSizeMeasurements(
  category: ProductItem['category'],
  size: string
): string {
  if (category === 'BOTTOMS') {
    const waistMap: Record<string, string> = {
      '28': 'Waist 29" · Inseam 30.5" · Leg Opening 9.5"',
      '30': 'Waist 31" · Inseam 31.0" · Leg Opening 9.8"',
      '32': 'Waist 33" · Inseam 31.5" · Leg Opening 10.0"',
      '34': 'Waist 35" · Inseam 32.0" · Leg Opening 10.3"',
      S: 'Waist 29–31" · Inseam 30.5" · Leg Opening 10.2"',
      M: 'Waist 31–33" · Inseam 31.0" · Leg Opening 10.5"',
      L: 'Waist 33–35" · Inseam 31.5" · Leg Opening 10.8"',
      XL: 'Waist 35–37" · Inseam 32.0" · Leg Opening 11.2"',
    };
    return waistMap[size] ?? 'Relaxed standard fit';
  }

  const topMap: Record<string, string> = {
    S: 'Chest 23.0" · Length 26.5" · Shoulder 21.5"',
    M: 'Chest 24.5" · Length 27.5" · Shoulder 22.5"',
    L: 'Chest 26.0" · Length 28.5" · Shoulder 23.5"',
    XL: 'Chest 27.5" · Length 29.5" · Shoulder 24.5"',
  };
  return topMap[size] ?? 'Boxy standard fit';
}

export const STUDIO_PICKUP_LOCATION = 'BERNOS STUDIO PICKUP COUNTER';
export const DELIVERY_BASE_FEE = 5;
export const DELIVERY_PER_KM_RATE = 0.5;
export const DEFAULT_DELIVERY_DISTANCE_KM = 5;
export const MAX_COURIER_DELIVERY_RADIUS_KM = 40;
export const MAX_DELIVERY_DISTANCE_KM = 500;

export function isWithinDeliveryZone(distanceKm: number | null): boolean {
  if (distanceKm === null || !Number.isFinite(distanceKm)) return false;
  return distanceKm >= 0 && distanceKm <= MAX_COURIER_DELIVERY_RADIUS_KM;
}

import {
  calculateDeliveryFeeCents,
  centsToDollars,
  formatCentsUsd,
  formatMoneyFromCents,
  parsePriceToCents,
} from '../../../shared/money';
import type {
  PaymentMethod,
  PaymentStatus,
} from '../../../shared/types';

export type FulfillmentType = 'PICKUP' | 'DELIVERY';
export type { PaymentMethod, PaymentStatus };

export type CheckoutPaymentChoice =
  | 'PAY_ON_ARRIVAL'
  | 'PAYPAL_BRAINTREE';

export function isPaymentChoiceAllowedForFulfillment(
  fulfillmentType: FulfillmentType,
  paymentChoice: CheckoutPaymentChoice
): boolean {
  if (fulfillmentType === 'PICKUP') {
    return paymentChoice === 'PAYPAL_BRAINTREE';
  }
  return true;
}

export function resolvePaymentChoiceForFulfillment(
  fulfillmentType: FulfillmentType,
  paymentChoice: CheckoutPaymentChoice = 'PAY_ON_ARRIVAL'
): CheckoutPaymentChoice {
  if (fulfillmentType === 'PICKUP') {
    return 'PAYPAL_BRAINTREE';
  }
  return paymentChoice;
}

export function getPaymentMethodForFulfillment(
  fulfillmentType: FulfillmentType,
  paymentChoice: CheckoutPaymentChoice = 'PAY_ON_ARRIVAL'
): PaymentMethod {
  if (paymentChoice === 'PAYPAL_BRAINTREE') return 'PAYPAL_BRAINTREE';
  if (fulfillmentType === 'PICKUP') {
    return 'PAYPAL_BRAINTREE';
  }
  return 'PAY_CARRIER_AT_ARRIVAL';
}

export function getDefaultPaymentStatus(
  paymentMethod: PaymentMethod
): PaymentStatus {
  return paymentMethod === 'PAYPAL_BRAINTREE'
    ? 'PENDING_BRAINTREE'
    : 'UNPAID_ON_ARRIVAL';
}

export function formatPaymentMethodLabel(
  paymentMethod: PaymentMethod,
  paymentStatus?: PaymentStatus
): string {
  if (paymentMethod === 'PAYPAL_BRAINTREE') {
    if (paymentStatus === 'PAID') return 'PAID · PAYPAL BRAINTREE';
    if (paymentStatus === 'REFUNDED') return 'BRAINTREE REFUNDED';
    if (paymentStatus === 'CANCELLED') return 'BRAINTREE PAYMENT CANCELLED';
    return 'PAYPAL BRAINTREE PENDING';
  }
  if (paymentMethod === 'PAY_AT_PICKUP') {
    return paymentStatus === 'PAID' ? 'PAID AT PICK UP' : 'PAY AT PICK UP';
  }
  return paymentStatus === 'PAID'
    ? 'PAID AT ARRIVAL'
    : 'PAY DRIVER AT ARRIVAL';
}

export function normalizeDeliveryDistanceKm(distanceKm: number): number {
  if (!Number.isFinite(distanceKm) || distanceKm <= 0) {
    return 0;
  }
  const clamped = Math.min(MAX_DELIVERY_DISTANCE_KM, distanceKm);
  return Math.round(clamped * 100) / 100;
}

export function calculateDeliveryFee(distanceKm: number): number {
  const safeKm = normalizeDeliveryDistanceKm(distanceKm);
  return centsToDollars(calculateDeliveryFeeCents(safeKm));
}

export function parsePrice(price: string): number {
  return centsToDollars(parsePriceToCents(price));
}

export function formatCurrency(amount: number): string {
  const safeAmount = Number.isFinite(amount) ? amount : 0;
  const cents = Math.round(safeAmount * 100);
  return formatCentsUsd(cents);
}

export function formatUsdPriceString(priceString: string): string {
  const cents = parsePriceToCents(priceString);
  return formatMoneyFromCents(cents);
}


export function calculateFitBundleQuote(
  selections: FitSelectionMap,
  products: ProductItem[]
): FitBundleQuote {
  const productMap = new Map(products.map((p) => [p.id, p]));
  const pickedProducts = (['OUTERWEAR', 'TOPS', 'BOTTOMS'] as FitSlotCategory[])
    .map((slot) => {
      const pick = selections[slot];
      return pick ? productMap.get(pick.productId) : undefined;
    })
    .filter((item): item is ProductItem => Boolean(item));

  const pieceCount = pickedProducts.length;
  const originalSubtotal = pickedProducts.reduce(
    (sum, item) => sum + parsePrice(item.price),
    0
  );
  const discountRate = getFitDiscountRate(pieceCount);
  const discountPercent = Math.round(discountRate * 100);
  const discountAmount = Math.round(originalSubtotal * discountRate);
  const finalPrice = originalSubtotal - discountAmount;

  let statusLabel = 'PICK 2 OR 3 PIECES';
  let nextTierHint = 'Select at least 2 garments across slots for 10% off.';
  if (pieceCount === 1) {
    statusLabel = '1/3 SELECTED';
    nextTierHint = 'Pick 1 more piece in another slot to unlock 10% off.';
  } else if (pieceCount === 2) {
    statusLabel = '10% FIT SAVINGS UNLOCKED';
    nextTierHint = 'Add 1 more slot piece to upgrade to 15% off.';
  } else if (pieceCount >= 3) {
    statusLabel = '15% FULL FIT SAVINGS UNLOCKED';
    nextTierHint = 'Maximum 3-piece bundle discount applied.';
  }

  return {
    pieceCount,
    isEligible: pieceCount >= 2,
    discountRate,
    discountPercent,
    originalSubtotal,
    discountAmount,
    finalPrice,
    statusLabel,
    nextTierHint,
  };
}

export function updateBagItemQuantity(
  bag: BagEntry[],
  productId: string,
  size: string,
  delta: number,
  bundleId?: string,
  colorVariantId?: string
): BagEntry[] {
  return bag.flatMap((entry) => {
    if (
      entry.productId !== productId ||
      entry.size !== size ||
      entry.bundleId !== bundleId ||
      entry.colorVariantId !== colorVariantId
    ) {
      return [entry];
    }
    const nextQty = entry.quantity + delta;
    return nextQty > 0 ? [{ ...entry, quantity: nextQty }] : [];
  });
}

export function removeBagItem(
  bag: BagEntry[],
  productId: string,
  size: string,
  bundleId?: string,
  colorVariantId?: string
): BagEntry[] {
  return bag.filter(
    (entry) =>
      !(
        entry.productId === productId &&
        entry.size === size &&
        entry.bundleId === bundleId &&
        entry.colorVariantId === colorVariantId
      )
  );
}

export interface DetailedBagItem {
  entry: BagEntry;
  product: ProductItem;
  unitPrice: number;
  lineTotal: number;
  bundleDiscountRate: number;
}

export interface BagTotals {
  itemCount: number;
  subtotal: number;
  bundleDiscount: number;
  discountedSubtotal: number;
  activeBundleRates: number[];
  shipping: number;
  freeShippingRemaining: number;
  freeShippingProgress: number;
  deliveryFeePaidToDriver: boolean;
  deliveryDistanceKm: number;
  driverDeliveryFee: number;
  totalWithDriverFee: number;
  total: number;
}

function computeBundleRatesById(
  bag: BagEntry[],
  productMap: Map<string, ProductItem>
): Map<string, number> {
  const slotsByBundle = new Map<string, Set<FitSlotCategory>>();
  for (const entry of bag) {
    if (!entry.bundleId || entry.quantity <= 0) continue;
    const product = productMap.get(entry.productId);
    if (!product) continue;
    const slots = slotsByBundle.get(entry.bundleId) ?? new Set<FitSlotCategory>();
    slots.add(product.category);
    slotsByBundle.set(entry.bundleId, slots);
  }

  const rates = new Map<string, number>();
  for (const [id, slots] of slotsByBundle.entries()) {
    const rate = getFitDiscountRate(slots.size);
    if (rate > 0) {
      rates.set(id, rate);
    }
  }
  return rates;
}

export function getDetailedBagItems(
  bag: BagEntry[],
  products: ProductItem[]
): DetailedBagItem[] {
  const productMap = new Map(products.map((p) => [p.id, p]));
  const bundleRates = computeBundleRatesById(bag, productMap);
  const result: DetailedBagItem[] = [];
  for (const entry of bag) {
    const product = productMap.get(entry.productId);
    if (!product || entry.quantity <= 0) continue;
    const unitPrice = parsePrice(product.price);
    const bundleDiscountRate = entry.bundleId
      ? (bundleRates.get(entry.bundleId) ?? 0)
      : 0;
    result.push({
      entry,
      product,
      unitPrice,
      lineTotal: unitPrice * entry.quantity,
      bundleDiscountRate,
    });
  }
  return result;
}

export function calculateBagTotals(
  bag: BagEntry[],
  products: ProductItem[],
  fulfillmentType: FulfillmentType = 'DELIVERY',
  distanceKmInput: number = DEFAULT_DELIVERY_DISTANCE_KM
): BagTotals {
  const items = getDetailedBagItems(bag, products);
  const itemCount = items.reduce((sum, item) => sum + item.entry.quantity, 0);
  const subtotal = items.reduce((sum, item) => sum + item.lineTotal, 0);

  const subtotalByBundle = new Map<string, { sum: number; rate: number }>();
  const activeBundleRatesSet = new Set<number>();

  for (const item of items) {
    if (item.entry.bundleId && item.bundleDiscountRate > 0) {
      const prev = subtotalByBundle.get(item.entry.bundleId) ?? {
        sum: 0,
        rate: item.bundleDiscountRate,
      };
      subtotalByBundle.set(item.entry.bundleId, {
        sum: prev.sum + item.lineTotal,
        rate: item.bundleDiscountRate,
      });
      activeBundleRatesSet.add(Math.round(item.bundleDiscountRate * 100));
    }
  }

  let bundleDiscount = 0;
  for (const { sum, rate } of subtotalByBundle.values()) {
    bundleDiscount += Math.round(sum * rate);
  }

  const discountedSubtotal = Math.max(0, subtotal - bundleDiscount);
  // Delivery fees ($5 base + $0.50/km) are paid directly by the customer to the delivery driver, not collected by Bernos.
  const shipping = 0;
  const freeShippingRemaining = 0;
  const freeShippingProgress = 100;
  const deliveryFeePaidToDriver = fulfillmentType === 'DELIVERY';
  const deliveryDistanceKm = deliveryFeePaidToDriver
    ? normalizeDeliveryDistanceKm(distanceKmInput)
    : 0;
  const driverDeliveryFee =
    deliveryFeePaidToDriver && discountedSubtotal > 0
      ? calculateDeliveryFee(deliveryDistanceKm)
      : 0;
  const totalWithDriverFee =
    Math.round((discountedSubtotal + driverDeliveryFee) * 100) / 100;

  return {
    itemCount,
    subtotal,
    bundleDiscount,
    discountedSubtotal,
    activeBundleRates: Array.from(activeBundleRatesSet).sort((a, b) => b - a),
    shipping,
    freeShippingRemaining,
    freeShippingProgress,
    deliveryFeePaidToDriver,
    deliveryDistanceKm,
    driverDeliveryFee,
    totalWithDriverFee,
    total: discountedSubtotal,
  };
}

export interface CheckoutFormFields {
  fullName: string;
  email: string;
  phone?: string;
  address: string;
  city: string;
  postalCode: string;
  distanceKm?: string;
  deliveryNote?: string;
}

export type CheckoutFormErrors = Partial<
  Record<keyof CheckoutFormFields, string>
>;

export function parseDeliveryDistanceInput(raw?: string): number | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  if (
    !Number.isFinite(parsed) ||
    parsed < 0 ||
    parsed > MAX_DELIVERY_DISTANCE_KM
  ) {
    return null;
  }
  return Math.round(parsed * 100) / 100;
}

export function validateCheckoutForm(
  fields: CheckoutFormFields,
  fulfillmentType: FulfillmentType = 'DELIVERY'
): {
  isValid: boolean;
  errors: CheckoutFormErrors;
} {
  const errors: CheckoutFormErrors = {};

  if (!fields.fullName.trim() || fields.fullName.trim().length < 2) {
    errors.fullName = 'Enter your full name.';
  }
  const email = fields.email.trim();
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    errors.email = 'Enter a valid email address.';
  }

  if (fulfillmentType === 'DELIVERY') {
    if (fields.phone !== undefined) {
      const cleanPhone = fields.phone.trim();
      const digitsCount = cleanPhone.replace(/\D/g, '').length;
      if (cleanPhone.length < 6 || cleanPhone.length > 32 || digitsCount < 6) {
        errors.phone = 'Enter a valid contact phone number (at least 6 digits).';
      }
    }
    if (!fields.address.trim() || fields.address.trim().length < 5) {
      errors.address = 'Enter a street address.';
    }
    if (!fields.city.trim()) {
      errors.city = 'Enter a city.';
    }
    if (!fields.postalCode.trim() || fields.postalCode.trim().length < 3) {
      errors.postalCode = 'Enter a valid postal code.';
    }
    if (fields.deliveryNote && fields.deliveryNote.trim().length > 240) {
      errors.deliveryNote = 'Delivery note must be 240 characters or fewer.';
    }
    if (fields.distanceKm !== undefined) {
      const parsedKm = parseDeliveryDistanceInput(fields.distanceKm);
      if (parsedKm === null) {
        errors.distanceKm =
          'Pick your delivery location on the map to calculate distance.';
      } else if (parsedKm > MAX_COURIER_DELIVERY_RADIUS_KM) {
        errors.distanceKm = `Outside our ${MAX_COURIER_DELIVERY_RADIUS_KM} km courier delivery zone — pin a closer spot or switch to Free Studio Pick Up.`;
      }
    }
  }

  return {
    isValid: Object.keys(errors).length === 0,
    errors,
  };
}

export function formatOrderNumber(timestamp = Date.now()): string {
  const code = String(timestamp).slice(-4).padStart(4, '0');
  return `BRN-${code}`;
}

export const LETTER_SIZE_OPTIONS = ['S', 'M', 'L', 'XL', 'XXL'] as const;
export const WAIST_SIZE_OPTIONS = ['28', '30', '32', '34'] as const;
export const SIZE_FILTER_OPTIONS = [
  'ALL',
  ...LETTER_SIZE_OPTIONS,
  ...WAIST_SIZE_OPTIONS,
] as const;
export type SizeFilterOption = (typeof SIZE_FILTER_OPTIONS)[number];

export function formatSizeFilterLabel(size: SizeFilterOption): string {
  if (size === 'ALL') return 'ALL SIZES';
  if ((WAIST_SIZE_OPTIONS as readonly string[]).includes(size)) {
    return `W${size}`;
  }
  return size;
}

export function getColorVariantStockCount(
  variant: ProductColorVariant | undefined,
  size?: string
): number | null {
  if (!variant) return null;
  if (size && variant.sizeStock && Object.keys(variant.sizeStock).length > 0) {
    const normalized = size.trim().toUpperCase();
    const matchedKey = Object.keys(variant.sizeStock).find(
      (k) => k.trim().toUpperCase() === normalized
    );
    const val = matchedKey ? variant.sizeStock[matchedKey] : 0;
    return typeof val === 'number' && Number.isFinite(val)
      ? Math.max(0, Math.round(val))
      : 0;
  }
  if (variant.sizeStock && Object.keys(variant.sizeStock).length > 0) {
    return Object.values(variant.sizeStock).reduce(
      (sum, val) => sum + (Number.isFinite(val) ? Math.max(0, Math.round(val)) : 0),
      0
    );
  }
  if (typeof variant.stock === 'number' && Number.isFinite(variant.stock)) {
    return Math.max(0, Math.round(variant.stock));
  }
  return null;
}

export type CatalogSortOption = 'FEATURED' | 'PRICE_ASC' | 'PRICE_DESC';

export interface CatalogStockSnapshot {
  stockOverride?: number;
  sizeStock?: Record<string, number>;
}

export interface CatalogQueryOptions {
  category: ClothingCategory;
  query?: string;
  size?: SizeFilterOption;
  sort?: CatalogSortOption;
  inStockOnly?: boolean;
  exclusiveOnly?: boolean;
  stockMap?: Record<string, CatalogStockSnapshot>;
}

function resolveCatalogItemStock(
  product: ProductItem,
  stockMap?: Record<string, CatalogStockSnapshot>
): number {
  const stats = stockMap?.[product.id];
  if (stats && typeof stats.stockOverride === 'number') {
    return Math.max(0, stats.stockOverride);
  }
  if (stats?.sizeStock && Object.keys(stats.sizeStock).length > 0) {
    return Object.values(stats.sizeStock).reduce(
      (sum, val) => sum + (Number.isFinite(val) ? Math.max(0, Math.round(val)) : 0),
      0
    );
  }
  if (typeof product.stock === 'number') {
    return Math.max(0, product.stock);
  }
  if (product.sizeStock && Object.keys(product.sizeStock).length > 0) {
    return Object.values(product.sizeStock).reduce(
      (sum, val) => sum + (Number.isFinite(val) ? Math.max(0, Math.round(val)) : 0),
      0
    );
  }
  return 0;
}

export function isProductAvailableInSize(
  product: ProductItem,
  size: SizeFilterOption,
  stockMap?: Record<string, CatalogStockSnapshot>
): boolean {
  if (size === 'ALL') return true;
  const normalizedTarget = size.trim().toUpperCase();
  const matchedSize = product.sizes.find(
    (entry) => entry.trim().toUpperCase() === normalizedTarget
  );
  if (!matchedSize) return false;

  const stats = stockMap?.[product.id];
  const activeSizeStock =
    stats?.sizeStock && Object.keys(stats.sizeStock).length > 0
      ? stats.sizeStock
      : product.sizeStock && Object.keys(product.sizeStock).length > 0
        ? product.sizeStock
        : null;

  if (activeSizeStock) {
    const rawCount =
      activeSizeStock[matchedSize] ??
      activeSizeStock[normalizedTarget] ??
      0;
    const safeCount = Number.isFinite(rawCount)
      ? Math.max(0, Math.round(rawCount))
      : 0;
    return safeCount > 0;
  }

  return resolveCatalogItemStock(product, stockMap) > 0;
}

export function queryCatalogProducts(
  products: ProductItem[],
  {
    category,
    query = '',
    size = 'ALL',
    sort = 'FEATURED',
    inStockOnly = false,
    exclusiveOnly = false,
    stockMap,
  }: CatalogQueryOptions
): ProductItem[] {
  const byCategory = filterProductsByCategory(products, category);
  const byAvailability = inStockOnly
    ? byCategory.filter((item) => resolveCatalogItemStock(item, stockMap) > 0)
    : byCategory;
  const bySize =
    size !== 'ALL'
      ? byAvailability.filter((item) =>
          isProductAvailableInSize(item, size, stockMap)
        )
      : byAvailability;
  const byExclusive = exclusiveOnly
    ? bySize.filter((item) => Boolean(item.isExclusive))
    : bySize;
  const normalizedQuery = query.trim().toLowerCase();

  const searched = normalizedQuery
    ? byExclusive.filter((item) => {
        const haystack = [
          item.sku,
          item.name,
          item.specs,
          item.colorway,
          item.category,
          item.fabric,
          ...(item.colorVariants?.map((v) => v.name) ?? []),
        ]
          .join(' ')
          .toLowerCase();
        return haystack.includes(normalizedQuery);
      })
    : byExclusive;

  if (sort === 'PRICE_ASC') {
    return [...searched].sort(
      (a, b) => parsePrice(a.price) - parsePrice(b.price)
    );
  }
  if (sort === 'PRICE_DESC') {
    return [...searched].sort(
      (a, b) => parsePrice(b.price) - parsePrice(a.price)
    );
  }
  return searched;
}

export function validateWaitlistEmail(email: string): string | null {
  const trimmed = email.trim();
  if (!trimmed || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
    return 'Enter a valid email address for Drop 002 access.';
  }
  return null;
}
