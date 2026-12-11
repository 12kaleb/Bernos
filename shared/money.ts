import type { DisplayCurrency } from './types.ts';

export const DELIVERY_BASE_FEE_CENTS = 500;
export const DELIVERY_PER_KM_RATE_CENTS = 50;
export const DEFAULT_USD_TO_ETB_RATE = 130;

export function dollarsToCents(dollars: number): number {
  if (!Number.isFinite(dollars)) return 0;
  return Math.max(0, Math.round(dollars * 100));
}

export function centsToDollars(cents: number): number {
  if (!Number.isFinite(cents)) return 0;
  return Math.round(cents) / 100;
}

export function parsePriceToCents(price: string | number): number {
  if (typeof price === 'number') {
    return dollarsToCents(price);
  }
  const numeric = Number(String(price).replace(/[^0-9.]/g, ''));
  return Number.isFinite(numeric) ? dollarsToCents(numeric) : 0;
}

export function calculateDeliveryFeeCents(distanceKm: number): number {
  if (!Number.isFinite(distanceKm) || distanceKm <= 0) {
    return DELIVERY_BASE_FEE_CENTS;
  }
  const clampedKm = Math.min(500, Math.round(distanceKm * 100) / 100);
  return Math.max(
    0,
    Math.round(DELIVERY_BASE_FEE_CENTS + clampedKm * DELIVERY_PER_KM_RATE_CENTS)
  );
}

export function formatCentsUsd(cents: number): string {
  const safeCents = Number.isFinite(cents) ? Math.round(cents) : 0;
  if (safeCents % 100 === 0) {
    return `$${safeCents / 100}`;
  }
  return `$${(safeCents / 100).toFixed(2)}`;
}

export function convertUsdCentsToEtbAmount(
  usdCents: number,
  usdToEtbRate = DEFAULT_USD_TO_ETB_RATE
): number {
  const safeCents = Number.isFinite(usdCents) ? Math.max(0, Math.round(usdCents)) : 0;
  const safeRate = Number.isFinite(usdToEtbRate) && usdToEtbRate > 0 ? usdToEtbRate : DEFAULT_USD_TO_ETB_RATE;
  return Math.round((safeCents / 100) * safeRate);
}

export function formatMoneyFromCents(
  usdCents: number,
  currency: DisplayCurrency = 'USD',
  usdToEtbRate = DEFAULT_USD_TO_ETB_RATE
): string {
  if (currency === 'ETB') {
    const etb = convertUsdCentsToEtbAmount(usdCents, usdToEtbRate);
    return `ETB ${etb.toLocaleString('en-US')}`;
  }
  return formatCentsUsd(usdCents);
}

export function formatCentsAsDecimalString(cents: number): string {
  const safe = Number.isFinite(cents) ? Math.max(0, Math.round(cents)) : 0;
  return (safe / 100).toFixed(2);
}
