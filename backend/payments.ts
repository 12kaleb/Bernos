import braintree from 'braintree';
import {
  ALL_CLOTHES,
  getFitDiscountRate,
  type BagEntry,
  type ProductItem,
} from '../shared/catalog.ts';
import {
  formatCentsAsDecimalString,
  parsePriceToCents,
} from '../shared/money.ts';
import type { FulfillmentType } from '../shared/types.ts';
import { getServerEnv } from './config/env.ts';
import { resolveBranchOnlineGateway } from './services/shops.ts';
import type { ServerOrderLineItem } from './store.ts';

export interface BraintreePublicConfig {
  braintreeConfigured: boolean;
  gateway: 'PAYPAL_BRAINTREE';
  braintreeSupportedForActiveBranch: boolean;
  countryGatewayNote: string;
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
  subtotalCents: number;
  bundleDiscountCents: number;
  totalCents: number;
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

export function getBraintreePaymentConfig(branchContext?: {
  country?: string;
  branchId?: string;
}): BraintreePublicConfig {
  const env = getServerEnv();
  const braintreeConfigured =
    isRealBraintreeCredential(env.BRAINTREE_MERCHANT_ID) &&
    isRealBraintreeCredential(env.BRAINTREE_PUBLIC_KEY) &&
    isRealBraintreeCredential(env.BRAINTREE_PRIVATE_KEY);
  const gatewayInfo = resolveBranchOnlineGateway(branchContext?.country);

  const mode: BraintreePublicConfig['mode'] = !braintreeConfigured
    ? 'unconfigured'
    : resolveBraintreeEnvironmentName();

  return {
    braintreeConfigured,
    gateway: 'PAYPAL_BRAINTREE',
    braintreeSupportedForActiveBranch: gatewayInfo.braintreeSupportedCountry,
    countryGatewayNote: gatewayInfo.countryNote,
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
  const env = getServerEnv();
  const merchantId = env.BRAINTREE_MERCHANT_ID;
  const publicKey = env.BRAINTREE_PUBLIC_KEY;
  const privateKey = env.BRAINTREE_PRIVATE_KEY;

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

const MAX_CART_LINE_ITEMS = 20;
const MAX_LINE_QUANTITY = 20;
const MAX_CART_TOTAL_UNITS = 50;

export function computeAuthoritativeCartPricing(
  rawItems: unknown[],
  extraCatalogProducts: ProductItem[] = []
): AuthoritativePricingResult {
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    throw new Error('EMPTY_CART');
  }
  if (rawItems.length > MAX_CART_LINE_ITEMS) {
    throw new Error('CART_TOO_MANY_LINES');
  }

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
  let runningTotalUnits = 0;

  for (const raw of rawItems) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new Error('INVALID_CART_ITEM');
    }
    const rec = raw as Record<string, unknown>;
    const productId =
      typeof rec.productId === 'string' ? rec.productId.trim().slice(0, 80) : '';
    if (!productId) {
      throw new Error('INVALID_CART_ITEM');
    }

    const size = typeof rec.size === 'string' ? rec.size.trim().slice(0, 12) : '';
    if (!size) {
      throw new Error(`MISSING_SIZE:${productId}`);
    }

    const rawQty = Number(rec.quantity);
    if (
      !Number.isFinite(rawQty) ||
      !Number.isInteger(rawQty) ||
      rawQty < 1 ||
      rawQty > MAX_LINE_QUANTITY
    ) {
      throw new Error(`INVALID_QUANTITY:${productId}`);
    }

    const product = productById.get(productId);
    if (!product) {
      throw new Error(`UNKNOWN_PRODUCT:${productId}`);
    }
    if (!product.sizes.includes(size)) {
      throw new Error(`INVALID_SIZE:${productId}:${size}`);
    }

    runningTotalUnits += rawQty;
    if (runningTotalUnits > MAX_CART_TOTAL_UNITS) {
      throw new Error('CART_MAX_QUANTITY_EXCEEDED');
    }

    const bundleId =
      typeof rec.bundleId === 'string' && rec.bundleId.trim()
        ? rec.bundleId.trim().slice(0, 64)
        : undefined;

    const rawColorVariantId =
      typeof rec.colorVariantId === 'string' && rec.colorVariantId.trim()
        ? rec.colorVariantId.trim().slice(0, 64)
        : undefined;
    const matchedVariant = rawColorVariantId
      ? product.colorVariants?.find((v) => v.id === rawColorVariantId)
      : undefined;

    normalizedEntries.push({
      productId,
      size,
      quantity: rawQty,
      ...(bundleId ? { bundleId } : {}),
      ...(matchedVariant ? { colorVariantId: matchedVariant.id, colorName: matchedVariant.name } : {}),
    });
  }

  if (normalizedEntries.length === 0) {
    throw new Error('EMPTY_CART');
  }

  const bundleCategories = new Map<string, Set<string>>();
  for (const entry of normalizedEntries) {
    if (!entry.bundleId) continue;
    const product = productById.get(entry.productId)!;
    const cats = bundleCategories.get(entry.bundleId) ?? new Set<string>();
    cats.add(product.category);
    bundleCategories.set(entry.bundleId, cats);
  }

  let itemCount = 0;
  let subtotalCents = 0;
  const bundleSumCents = new Map<string, number>();

  const serverItems: ServerOrderLineItem[] = normalizedEntries.map((entry) => {
    const product = productById.get(entry.productId)!;
    const unitPriceCents = parsePriceToCents(product.price);
    const lineTotalCents = unitPriceCents * entry.quantity;
    itemCount += entry.quantity;
    subtotalCents += lineTotalCents;

    if (entry.bundleId) {
      bundleSumCents.set(
        entry.bundleId,
        (bundleSumCents.get(entry.bundleId) ?? 0) + lineTotalCents
      );
    }

    return {
      productId: product.id,
      name: product.name,
      sku: product.sku,
      size: entry.size,
      ...(entry.colorVariantId ? { colorVariantId: entry.colorVariantId } : {}),
      ...(entry.colorName ? { colorName: entry.colorName } : {}),
      quantity: entry.quantity,
      unitPriceCents,
      lineTotalCents,
      lineTotal: Math.round(lineTotalCents) / 100,
    };
  });

  let bundleDiscountCents = 0;
  for (const [bundleId, groupSumCents] of bundleSumCents.entries()) {
    const slotCount = bundleCategories.get(bundleId)?.size ?? 0;
    const rate = getFitDiscountRate(slotCount);
    if (rate > 0) {
      bundleDiscountCents += Math.round(groupSumCents * rate);
    }
  }

  const totalCents = Math.max(0, subtotalCents - bundleDiscountCents);
  if (totalCents <= 0) {
    throw new Error('INVALID_TOTAL');
  }

  return {
    items: serverItems,
    subtotalCents,
    bundleDiscountCents,
    totalCents,
    subtotal: Math.round(subtotalCents) / 100,
    bundleDiscount: Math.round(bundleDiscountCents) / 100,
    total: Math.round(totalCents) / 100,
    amountUsd: formatCentsAsDecimalString(totalCents),
    itemCount,
  };
}

export function classifyBraintreeTransactionStatus(
  status: unknown
): 'PAID' | 'CANCELLED' | 'PENDING' {
  const st = String(status ?? '').toLowerCase();
  if (st === 'settled' || st === 'settling' || st === 'submitted_for_settlement') {
    return 'PAID';
  }
  if (
    st === 'voided' ||
    st === 'processor_declined' ||
    st === 'gateway_rejected' ||
    st === 'settlement_declined'
  ) {
    return 'CANCELLED';
  }
  return 'PENDING';
}

export interface BraintreeTxVerificationResult {
  ok: boolean;
  reason?: string;
  expectedAmountCents: number;
  expectedCurrency: string;
  actualAmountCents?: number;
  actualCurrency?: string;
}

export function verifyBraintreeTransactionAmountAndCurrency(
  tx: { amount?: unknown; currencyIsoCode?: unknown } | null | undefined,
  expectedTotalCents: number,
  expectedCurrency = 'USD'
): BraintreeTxVerificationResult {
  const safeExpectedCents = Math.round(expectedTotalCents);
  const safeExpectedCurrency = (expectedCurrency || 'USD').trim().toUpperCase() || 'USD';

  if (!tx || typeof tx !== 'object') {
    return {
      ok: false,
      reason: 'Missing Braintree transaction payload.',
      expectedAmountCents: safeExpectedCents,
      expectedCurrency: safeExpectedCurrency,
    };
  }

  const rawAmount =
    typeof tx.amount === 'string'
      ? tx.amount.trim()
      : typeof tx.amount === 'number' && Number.isFinite(tx.amount)
        ? tx.amount.toFixed(2)
        : '';

  if (!/^\d+(?:\.\d{1,2})?$/.test(rawAmount)) {
    return {
      ok: false,
      reason: `Invalid gateway transaction amount (${String(tx.amount ?? 'missing')}).`,
      expectedAmountCents: safeExpectedCents,
      expectedCurrency: safeExpectedCurrency,
    };
  }

  const [wholeStr, fracStr = ''] = rawAmount.split('.');
  const actualAmountCents =
    Number.parseInt(wholeStr ?? '0', 10) * 100 +
    Number.parseInt(fracStr.padEnd(2, '0').slice(0, 2), 10);

  const actualCurrency =
    typeof tx.currencyIsoCode === 'string' ? tx.currencyIsoCode.trim().toUpperCase() : '';

  if (actualCurrency !== safeExpectedCurrency) {
    return {
      ok: false,
      reason: `Currency mismatch: expected ${safeExpectedCurrency}, got ${actualCurrency || 'missing'}.`,
      expectedAmountCents: safeExpectedCents,
      expectedCurrency: safeExpectedCurrency,
      actualAmountCents,
      ...(actualCurrency ? { actualCurrency } : {}),
    };
  }

  if (actualAmountCents !== safeExpectedCents) {
    return {
      ok: false,
      reason: `Amount mismatch: expected ${safeExpectedCents} cents, got ${actualAmountCents} cents.`,
      expectedAmountCents: safeExpectedCents,
      expectedCurrency: safeExpectedCurrency,
      actualAmountCents,
      actualCurrency,
    };
  }

  return {
    ok: true,
    expectedAmountCents: safeExpectedCents,
    expectedCurrency: safeExpectedCurrency,
    actualAmountCents,
    actualCurrency,
  };
}

export async function findBraintreeTransactionByOrderNumber(
  gateway: braintree.BraintreeGateway,
  orderNumber: string
): Promise<braintree.Transaction | null> {
  return await new Promise<braintree.Transaction | null>((resolve, reject) => {
    try {
      const stream = gateway.transaction.search((search) => {
        search.orderId().is(orderNumber);
      });
      const matches: braintree.Transaction[] = [];
      stream.on('data', (tx: braintree.Transaction) => {
        if (tx) matches.push(tx);
      });
      stream.on('end', () => {
        if (matches.length === 0) {
          resolve(null);
          return;
        }
        matches.sort((a, b) => {
          const aTime = a.createdAt ? new Date(a.createdAt).getTime() : 0;
          const bTime = b.createdAt ? new Date(b.createdAt).getTime() : 0;
          return bTime - aTime;
        });
        resolve(matches[0] ?? null);
      });
      stream.on('error', (err: unknown) => reject(err));
    } catch (err) {
      reject(err);
    }
  });
}

export async function voidOrRefundBraintreeTransaction(
  transactionId: string,
  gatewayOverride?: braintree.BraintreeGateway | null
): Promise<{
  ok: boolean;
  action: 'VOIDED' | 'REFUNDED' | 'SKIPPED' | 'FAILED';
  refundId?: string;
  error?: string;
}> {
  const gateway = gatewayOverride ?? getBraintreeGateway();
  if (!gateway) {
    return {
      ok: false,
      action: 'SKIPPED',
      error: 'Braintree credentials are not configured on this server.',
    };
  }
  try {
    const tx = await gateway.transaction.find(transactionId);
    const txStatus = String(tx.status ?? '').toLowerCase();
    if (
      txStatus === 'authorized' ||
      txStatus === 'submitted_for_settlement' ||
      txStatus === 'settlement_pending'
    ) {
      const voidRes = await gateway.transaction.void(transactionId);
      if (voidRes.success) {
        return {
          ok: true,
          action: 'VOIDED',
          refundId: voidRes.transaction?.id ?? transactionId,
        };
      }
      return {
        ok: false,
        action: 'FAILED',
        error: voidRes.message || 'Braintree void failed.',
      };
    }
    if (txStatus === 'settled' || txStatus === 'settling') {
      const refundRes = await gateway.transaction.refund(transactionId);
      if (refundRes.success) {
        return {
          ok: true,
          action: 'REFUNDED',
          refundId: refundRes.transaction?.id ?? transactionId,
        };
      }
      return {
        ok: false,
        action: 'FAILED',
        error: refundRes.message || 'Braintree refund failed.',
      };
    }
    if (txStatus === 'voided' || txStatus === 'settlement_declined') {
      return { ok: true, action: 'VOIDED', refundId: transactionId };
    }
    return {
      ok: false,
      action: 'FAILED',
      error: `Cannot automatically refund transaction in status '${tx.status}'.`,
    };
  } catch (err) {
    return {
      ok: false,
      action: 'FAILED',
      error: err instanceof Error ? err.message : 'Braintree lookup/refund failed.',
    };
  }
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
