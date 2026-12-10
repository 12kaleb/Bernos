import braintree from 'braintree';
import { ALL_CLOTHES, type ProductItem } from '../src/data/collection.ts';
import {
  calculateBagTotals,
  parsePrice,
  type BagEntry,
  type FulfillmentType,
} from '../src/utils/catalog.ts';
import type { ServerOrderLineItem } from './store.ts';

export interface BraintreePublicConfig {
  braintreeConfigured: boolean;
  gateway: 'PAYPAL_BRAINTREE';
  currency: 'usd';
  mode: 'live' | 'sandbox' | 'unconfigured';
  methods: Array<'PAY_ON_ARRIVAL' | 'PAYPAL_BRAINTREE'>;
  supportsPayPal: boolean;
  supportsCard: boolean;
}

export interface RequestedCartItemInput {
  productId: string;
  size: string;
  quantity: number;
  bundleId?: string;
}

export interface AuthoritativePricingResult {
  items: ServerOrderLineItem[];
  subtotal: number;
  bundleDiscount: number;
  total: number;
  amountUsd: string;
  itemCount: number;
}

function isRealBraintreeCredential(raw: string | undefined): raw is string {
  if (!raw) return false;
  const trimmed = raw.trim();
  if (trimmed.length < 6) return false;
  const upper = trimmed.toUpperCase();
  if (
    upper.includes('MY_BRAINTREE') ||
    upper.includes('REPLACE_ME') ||
    upper.startsWith('YOUR_')
  ) {
    return false;
  }
  return /^[A-Za-z0-9_-]{6,128}$/.test(trimmed);
}

function resolveBraintreeEnvironmentName(): 'live' | 'sandbox' {
  const raw = (process.env.BRAINTREE_ENVIRONMENT ?? 'sandbox')
    .trim()
    .toLowerCase();
  if (raw === 'production' || raw === 'live' || raw === 'prod') {
    return 'live';
  }
  return 'sandbox';
}

export function getBraintreePaymentConfig(): BraintreePublicConfig {
  const merchantId = process.env.BRAINTREE_MERCHANT_ID;
  const publicKey = process.env.BRAINTREE_PUBLIC_KEY;
  const privateKey = process.env.BRAINTREE_PRIVATE_KEY;

  const braintreeConfigured =
    isRealBraintreeCredential(merchantId) &&
    isRealBraintreeCredential(publicKey) &&
    isRealBraintreeCredential(privateKey);

  const mode: BraintreePublicConfig['mode'] = !braintreeConfigured
    ? 'unconfigured'
    : resolveBraintreeEnvironmentName();

  return {
    braintreeConfigured,
    gateway: 'PAYPAL_BRAINTREE',
    currency: 'usd',
    mode,
    methods: ['PAY_ON_ARRIVAL', 'PAYPAL_BRAINTREE'],
    supportsPayPal: true,
    supportsCard: true,
  };
}

let cachedGatewaySignature: string | null = null;
let cachedGateway: braintree.BraintreeGateway | null = null;

export function getBraintreeGateway(): braintree.BraintreeGateway | null {
  const merchantId = process.env.BRAINTREE_MERCHANT_ID;
  const publicKey = process.env.BRAINTREE_PUBLIC_KEY;
  const privateKey = process.env.BRAINTREE_PRIVATE_KEY;

  if (
    !isRealBraintreeCredential(merchantId) ||
    !isRealBraintreeCredential(publicKey) ||
    !isRealBraintreeCredential(privateKey)
  ) {
    cachedGatewaySignature = null;
    cachedGateway = null;
    return null;
  }

  const mode = resolveBraintreeEnvironmentName();
  const signature = `${mode}:${merchantId.trim()}:${publicKey.trim()}:${privateKey.trim()}`;
  if (cachedGateway && cachedGatewaySignature === signature) {
    return cachedGateway;
  }

  cachedGatewaySignature = signature;
  cachedGateway = new braintree.BraintreeGateway({
    environment:
      mode === 'live'
        ? braintree.Environment.Production
        : braintree.Environment.Sandbox,
    merchantId: merchantId.trim(),
    publicKey: publicKey.trim(),
    privateKey: privateKey.trim(),
  });
  return cachedGateway;
}

export function computeAuthoritativeCartPricing(
  rawItems: unknown[],
  extraCatalogProducts: ProductItem[] = []
): AuthoritativePricingResult {
  const productById = new Map<string, ProductItem>();
  for (const product of ALL_CLOTHES) {
    productById.set(product.id, product);
  }
  for (const product of extraCatalogProducts) {
    if (product?.id) {
      productById.set(product.id, product);
    }
  }

  const normalizedEntries: BagEntry[] = [];
  for (const raw of rawItems.slice(0, 30)) {
    if (!raw || typeof raw !== 'object') continue;
    const rec = raw as Record<string, unknown>;
    const productId =
      typeof rec.productId === 'string' ? rec.productId.trim().slice(0, 80) : '';
    const size =
      typeof rec.size === 'string' ? rec.size.trim().slice(0, 12) : 'M';
    const quantity = Math.round(Number(rec.quantity));
    const bundleId =
      typeof rec.bundleId === 'string' && rec.bundleId.trim()
        ? rec.bundleId.trim().slice(0, 64)
        : undefined;

    if (!productId || !Number.isFinite(quantity) || quantity < 1 || quantity > 100) {
      continue;
    }
    if (!productById.has(productId)) {
      throw new Error(`UNKNOWN_PRODUCT:${productId}`);
    }

    normalizedEntries.push(
      bundleId
        ? { productId, size: size || 'M', quantity, bundleId }
        : { productId, size: size || 'M', quantity }
    );
  }

  if (normalizedEntries.length === 0) {
    throw new Error('EMPTY_CART');
  }

  const catalogList = Array.from(productById.values());
  const totals = calculateBagTotals(normalizedEntries, catalogList, 'PICKUP', 0);
  if (totals.total <= 0) {
    throw new Error('INVALID_TOTAL');
  }

  const serverItems: ServerOrderLineItem[] = normalizedEntries.map((entry) => {
    const product = productById.get(entry.productId)!;
    const unitPrice = Math.max(0, Math.round(parsePrice(product.price)));
    return {
      productId: product.id,
      name: product.name,
      sku: product.sku,
      size: entry.size,
      quantity: entry.quantity,
      lineTotal: unitPrice * entry.quantity,
    };
  });

  return {
    items: serverItems,
    subtotal: totals.subtotal,
    bundleDiscount: totals.bundleDiscount,
    total: totals.total,
    amountUsd: totals.total.toFixed(2),
    itemCount: totals.itemCount,
  };
}

export function buildBraintreeSubmitMessage(
  fulfillmentType: FulfillmentType,
  goodsTotalUsd: number,
  driverDeliveryFeeUsd: number
): string {
  if (fulfillmentType === 'DELIVERY') {
    return `Bernos charges $${goodsTotalUsd} for your garments via PayPal Braintree. Your $${driverDeliveryFeeUsd.toFixed(2)} courier fee is paid separately to the driver on arrival.`;
  }
  return `Studio pick-up order ($${goodsTotalUsd}) settled via PayPal Braintree.`;
}

export function formatBraintreeDeclineMessage(
  rawMessage: string | undefined,
  mode: BraintreePublicConfig['mode'],
  fulfillmentType: FulfillmentType
): string {
  const clean = typeof rawMessage === 'string' ? rawMessage.trim() : '';
  if (clean.toLowerCase().includes('not an accepted test number')) {
    return 'Credit card number is not an accepted test number. Braintree Sandbox rejects real cards — use test card 4111 1111 1111 1111 (Visa) or 5555 5555 5555 4444 (Mastercard) with any future expiry and CVV 123.';
  }
  if (clean) {
    return clean;
  }
  if (mode === 'sandbox') {
    return fulfillmentType === 'PICKUP'
      ? 'Braintree Sandbox declined this payment method. Try a Braintree Sandbox test card (4111 1111 1111 1111) or PayPal.'
      : 'Braintree Sandbox declined this payment method. Try a Braintree Sandbox test card (4111 1111 1111 1111) or switch to Pay on Arrival.';
  }
  return fulfillmentType === 'PICKUP'
    ? 'PayPal Braintree declined this payment method. Please try another card or PayPal account.'
    : 'PayPal Braintree declined this payment method. Try another card/PayPal account or switch to Pay on Arrival.';
}
