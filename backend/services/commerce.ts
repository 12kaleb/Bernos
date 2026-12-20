import crypto from 'crypto';
import { centsToDollars } from '../../shared/money.ts';
import type {
  ProductStockEntry,
  PromoCodeRecord,
  PromoDiscountType,
  PromoValidationQuote,
  RestockAlertRecord,
  ReturnRequestKind,
  ReturnRequestRecord,
  ReturnRequestStatus,
} from '../../shared/types.ts';
import { loadBackendState, saveBackendStateLocally } from '../store.ts';
import { sendRestockAlertEmail } from './email.ts';
import { isSupabaseBackendConfigured } from './supabase.ts';
import {
  claimRestockAlertsInSupabase,
  completeReturnWithStockAdjustInSupabase,
  deletePromoCodeFromSupabase,
  deleteRestockAlertFromSupabase,
  findPromoCodeFromSupabase,
  findReturnRequestByIdFromSupabase,
  incrementPromoUsageInSupabase,
  insertReturnRequestToSupabase,
  listPromoCodesFromSupabase,
  listRestockAlertsFromSupabase,
  listReturnRequestsFromSupabase,
  parseClothRowToProductItem,
  updateReturnRequestInSupabase,
  upsertPromoCodeToSupabase,
  upsertRestockAlertInSupabase,
} from './supabaseStore.ts';
import { applyReturnStockAdjustmentLocal } from './stock.ts';
import type { ProductItem } from '../../shared/catalog.ts';

export const PROMO_CODE_RE = /^[A-Z0-9_-]{3,24}$/;

function shouldUseSupabaseCommerce(operation: string): boolean {
  if (isSupabaseBackendConfigured()) {
    return true;
  }
  if (process.env.NODE_ENV === 'production') {
    throw new Error(
      `PRODUCTION_DATABASE_REQUIRED: Refused local storage fallback for ${operation} in production.`
    );
  }
  return false;
}

export function normalizePromoCode(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.trim().toUpperCase();
}

export function evaluatePromoCode(
  promo: PromoCodeRecord | undefined,
  subtotalCents: number,
  nowMs = Date.now()
):
  | { ok: true; quote: PromoValidationQuote }
  | { ok: false; code: string; error: string } {
  if (!promo) {
    return {
      ok: false,
      code: 'PROMO_NOT_FOUND',
      error: 'Promo code not recognized.',
    };
  }
  if (!promo.active) {
    return {
      ok: false,
      code: 'PROMO_INACTIVE',
      error: 'This promo code is currently paused.',
    };
  }
  if (typeof promo.expiresAtMs === 'number' && promo.expiresAtMs <= nowMs) {
    return {
      ok: false,
      code: 'PROMO_EXPIRED',
      error: 'This promo code has expired.',
    };
  }
  if (typeof promo.maxUses === 'number' && promo.usedCount >= promo.maxUses) {
    return {
      ok: false,
      code: 'PROMO_EXHAUSTED',
      error: 'This promo code has reached its redemption limit.',
    };
  }
  const safeSubtotal = Math.max(0, Math.round(subtotalCents));
  if (safeSubtotal <= 0) {
    return {
      ok: false,
      code: 'EMPTY_CART',
      error: 'Add items to your bag before applying a promo code.',
    };
  }
  if (safeSubtotal < promo.minSubtotalCents) {
    const needed = centsToDollars(promo.minSubtotalCents);
    return {
      ok: false,
      code: 'PROMO_MIN_SUBTOTAL',
      error: `Add at least $${needed.toFixed(0)} in items to use ${promo.code}.`,
    };
  }

  let rawDiscountCents = 0;
  if (promo.type === 'PERCENT') {
    const pct = Math.max(1, Math.min(90, Math.round(promo.value)));
    rawDiscountCents = Math.round((safeSubtotal * pct) / 100);
  } else {
    rawDiscountCents = Math.max(0, Math.round(promo.value));
  }

  // Never discount below $1.00 when the subtotal is >= $1.00 so gateway charges stay positive.
  const maxDiscount = safeSubtotal > 100 ? safeSubtotal - 100 : safeSubtotal;
  const discountCents = Math.max(0, Math.min(maxDiscount, rawDiscountCents));
  const finalSubtotalCents = Math.max(0, safeSubtotal - discountCents);

  return {
    ok: true,
    quote: {
      code: promo.code,
      label: promo.label,
      type: promo.type,
      value: promo.value,
      discountCents,
      discount: centsToDollars(discountCents),
      finalSubtotalCents,
      finalSubtotal: centsToDollars(finalSubtotalCents),
    },
  };
}

/**
 * Pure detector identifying which sizes (or whole garment) transitioned from 0 -> >0 stock.
 */
export function detectRestockedTransition(
  previous: Pick<ProductStockEntry, 'stock' | 'sizeStock'> | null | undefined,
  next: Pick<ProductStockEntry, 'stock' | 'sizeStock'>
): { restockedAllSizes: boolean; restockedSizes: string[]; availableBySize: Record<string, number> } {
  const prevTotal = Math.max(0, Math.round(previous?.stock ?? 0));
  const nextTotal = Math.max(0, Math.round(next.stock ?? 0));
  const availableBySize: Record<string, number> = {};

  if (next.sizeStock && Object.keys(next.sizeStock).length > 0) {
    const prevSizes = previous?.sizeStock ?? {};
    const restockedSizes: string[] = [];
    for (const [rawSize, rawCount] of Object.entries(next.sizeStock)) {
      const size = rawSize.trim().toUpperCase();
      if (!size) continue;
      const nextCount = Math.max(0, Math.round(Number(rawCount) || 0));
      availableBySize[size] = nextCount;
      const prevRaw =
        prevSizes[rawSize] ??
        prevSizes[size] ??
        (Object.keys(prevSizes).length === 0 ? prevTotal : 0);
      const prevCount = Math.max(0, Math.round(Number(prevRaw) || 0));
      if (prevCount === 0 && nextCount > 0) {
        restockedSizes.push(size);
      }
    }
    return {
      restockedAllSizes: false,
      restockedSizes,
      availableBySize,
    };
  }

  return {
    restockedAllSizes: prevTotal === 0 && nextTotal > 0,
    restockedSizes: [],
    availableBySize,
  };
}

// ---------------------------------------------------------------------------
// Promo code repository helpers (Supabase Postgres in prod, JSON in local dev)
// ---------------------------------------------------------------------------

export async function listPromoCodes(): Promise<PromoCodeRecord[]> {
  if (shouldUseSupabaseCommerce('listPromoCodes')) {
    return listPromoCodesFromSupabase();
  }
  const state = loadBackendState();
  return [...(state.promoCodes ?? [])].sort((a, b) => b.updatedAtMs - a.updatedAtMs);
}

export async function findPromoCode(codeRaw: unknown): Promise<PromoCodeRecord | undefined> {
  const code = normalizePromoCode(codeRaw);
  if (!code) return undefined;
  if (shouldUseSupabaseCommerce('findPromoCode')) {
    return findPromoCodeFromSupabase(code);
  }
  const state = loadBackendState();
  return (state.promoCodes ?? []).find((p) => p.code === code);
}

export async function savePromoCode(input: {
  code: string;
  label: string;
  type: PromoDiscountType;
  value: number;
  minSubtotalCents: number;
  maxUses?: number;
  expiresAtMs?: number;
  active: boolean;
  actor: string;
}): Promise<PromoCodeRecord> {
  if (shouldUseSupabaseCommerce('savePromoCode')) {
    const existing = await findPromoCodeFromSupabase(input.code);
    const now = Date.now();
    const record: PromoCodeRecord = {
      code: input.code,
      label: input.label,
      type: input.type,
      value: input.value,
      minSubtotalCents: input.minSubtotalCents,
      ...(typeof input.maxUses === 'number' ? { maxUses: input.maxUses } : {}),
      usedCount: existing ? existing.usedCount : 0,
      ...(typeof input.expiresAtMs === 'number' ? { expiresAtMs: input.expiresAtMs } : {}),
      active: input.active,
      createdBy: existing ? existing.createdBy : input.actor,
      createdAtMs: existing ? existing.createdAtMs : now,
      updatedAtMs: now,
    };
    return upsertPromoCodeToSupabase(record);
  }

  const state = loadBackendState();
  const list = state.promoCodes ?? [];
  const now = Date.now();
  const existingIdx = list.findIndex((p) => p.code === input.code);
  const record: PromoCodeRecord = {
    code: input.code,
    label: input.label,
    type: input.type,
    value: input.value,
    minSubtotalCents: input.minSubtotalCents,
    ...(typeof input.maxUses === 'number' ? { maxUses: input.maxUses } : {}),
    usedCount: existingIdx >= 0 ? list[existingIdx]!.usedCount : 0,
    ...(typeof input.expiresAtMs === 'number' ? { expiresAtMs: input.expiresAtMs } : {}),
    active: input.active,
    createdBy: existingIdx >= 0 ? list[existingIdx]!.createdBy : input.actor,
    createdAtMs: existingIdx >= 0 ? list[existingIdx]!.createdAtMs : now,
    updatedAtMs: now,
  };
  if (existingIdx >= 0) {
    list[existingIdx] = record;
  } else {
    list.push(record);
  }
  state.promoCodes = list;
  saveBackendStateLocally(state);
  return record;
}

export async function incrementPromoUsage(codeRaw: string): Promise<boolean> {
  const code = normalizePromoCode(codeRaw);
  if (!code) return false;
  if (shouldUseSupabaseCommerce('incrementPromoUsage')) {
    return incrementPromoUsageInSupabase(code);
  }
  const state = loadBackendState();
  const list = state.promoCodes ?? [];
  const target = list.find((p) => p.code === code);
  if (!target) return false;
  if (typeof target.maxUses === 'number' && target.usedCount >= target.maxUses) {
    return false;
  }
  target.usedCount += 1;
  target.updatedAtMs = Date.now();
  state.promoCodes = list;
  saveBackendStateLocally(state);
  return true;
}

export async function deletePromoCode(codeRaw: string): Promise<boolean> {
  const code = normalizePromoCode(codeRaw);
  if (!code) return false;
  if (shouldUseSupabaseCommerce('deletePromoCode')) {
    return deletePromoCodeFromSupabase(code);
  }
  const state = loadBackendState();
  const list = state.promoCodes ?? [];
  const next = list.filter((p) => p.code !== code);
  if (next.length === list.length) return false;
  state.promoCodes = next;
  saveBackendStateLocally(state);
  return true;
}

// ---------------------------------------------------------------------------
// Restock alert repository helpers & automatic email dispatch
// ---------------------------------------------------------------------------

export async function listRestockAlerts(): Promise<RestockAlertRecord[]> {
  if (shouldUseSupabaseCommerce('listRestockAlerts')) {
    return listRestockAlertsFromSupabase();
  }
  const state = loadBackendState();
  return [...(state.restockAlerts ?? [])].sort((a, b) => b.createdAtMs - a.createdAtMs);
}

export async function upsertRestockAlert(input: {
  productId: string;
  productName: string;
  size: string;
  email: string;
  userId?: string;
}): Promise<{ record: RestockAlertRecord; alreadySubscribed: boolean }> {
  const cleanEmail = input.email.trim().toLowerCase();
  const cleanSize = input.size.trim().toUpperCase();
  const now = Date.now();
  const candidate: RestockAlertRecord = {
    id: `rst_${now.toString(36)}_${crypto.randomBytes(4).toString('hex')}`,
    productId: input.productId,
    productName: input.productName,
    size: cleanSize,
    email: cleanEmail,
    ...(input.userId ? { userId: input.userId } : {}),
    createdAtMs: now,
  };

  if (shouldUseSupabaseCommerce('upsertRestockAlert')) {
    return upsertRestockAlertInSupabase(candidate);
  }

  const state = loadBackendState();
  const list = state.restockAlerts ?? [];
  const existing = list.find(
    (entry) =>
      entry.productId === input.productId &&
      entry.size.toUpperCase() === cleanSize &&
      entry.email.toLowerCase() === cleanEmail
  );
  if (existing) {
    if (existing.notifiedAtMs) {
      delete existing.notifiedAtMs;
      existing.createdAtMs = now;
      state.restockAlerts = list;
      saveBackendStateLocally(state);
      return { record: existing, alreadySubscribed: false };
    }
    return { record: existing, alreadySubscribed: true };
  }
  list.push(candidate);
  state.restockAlerts = list.slice(-1000);
  saveBackendStateLocally(state);
  return { record: candidate, alreadySubscribed: false };
}

export async function deleteRestockAlert(id: string): Promise<boolean> {
  if (shouldUseSupabaseCommerce('deleteRestockAlert')) {
    return deleteRestockAlertFromSupabase(id);
  }
  const state = loadBackendState();
  const list = state.restockAlerts ?? [];
  const next = list.filter((entry) => entry.id !== id);
  if (next.length === list.length) return false;
  state.restockAlerts = next;
  saveBackendStateLocally(state);
  return true;
}

async function claimPendingRestockAlerts(
  productId: string,
  sizes?: string[],
  nowMs = Date.now()
): Promise<RestockAlertRecord[]> {
  if (shouldUseSupabaseCommerce('claimPendingRestockAlerts')) {
    return claimRestockAlertsInSupabase(productId, sizes, nowMs);
  }

  const state = loadBackendState();
  const list = state.restockAlerts ?? [];
  const sizeFilter =
    sizes && sizes.length > 0
      ? new Set(sizes.map((s) => s.trim().toUpperCase()).filter(Boolean))
      : null;

  const claimed: RestockAlertRecord[] = [];
  for (const entry of list) {
    if (entry.productId !== productId) continue;
    if (entry.notifiedAtMs) continue;
    if (sizeFilter && !sizeFilter.has(entry.size.toUpperCase())) continue;
    entry.notifiedAtMs = nowMs;
    claimed.push({ ...entry });
  }
  if (claimed.length > 0) {
    state.restockAlerts = list;
    saveBackendStateLocally(state);
  }
  return claimed;
}

export async function notifyPendingRestockAlertsForStockChange(params: {
  productId: string;
  previous: Pick<ProductStockEntry, 'stock' | 'sizeStock'> | null | undefined;
  next: Pick<ProductStockEntry, 'stock' | 'sizeStock'>;
  originUrl?: string;
  disableEmailSend?: boolean;
  emailSender?: typeof sendRestockAlertEmail;
}): Promise<{ claimedCount: number; sentCount: number; restockedSizes: string[] }> {
  const transition = detectRestockedTransition(params.previous, params.next);
  if (!transition.restockedAllSizes && transition.restockedSizes.length === 0) {
    return { claimedCount: 0, sentCount: 0, restockedSizes: [] };
  }

  const claimed = await claimPendingRestockAlerts(
    params.productId,
    transition.restockedAllSizes ? undefined : transition.restockedSizes
  );
  if (claimed.length === 0) {
    return {
      claimedCount: 0,
      sentCount: 0,
      restockedSizes: transition.restockedSizes,
    };
  }

  const sendFn = params.emailSender ?? sendRestockAlertEmail;
  let sentCount = 0;
  for (const alert of claimed) {
    const sizeKey = alert.size.toUpperCase();
    const availableStock =
      transition.availableBySize[sizeKey] ?? Math.max(1, Math.round(params.next.stock));
    const outcome = await sendFn({
      toEmail: alert.email,
      productId: alert.productId,
      productName: alert.productName,
      size: alert.size,
      availableStock,
      originUrl: params.originUrl,
      disableEmailSend: params.disableEmailSend,
    });
    if (outcome.sent) {
      sentCount += 1;
    }
  }

  return {
    claimedCount: claimed.length,
    sentCount,
    restockedSizes: transition.restockedSizes,
  };
}

// ---------------------------------------------------------------------------
// Customer Return & Size Exchange Request Helpers (Supabase in prod, JSON in dev)
// ---------------------------------------------------------------------------

const ALLOWED_RETURN_TRANSITIONS: Record<ReturnRequestStatus, ReturnRequestStatus[]> = {
  PENDING: ['APPROVED', 'DECLINED'],
  APPROVED: ['COMPLETED', 'DECLINED'],
  DECLINED: [],
  COMPLETED: [],
};

export function isValidReturnStatusTransition(
  fromStatus: ReturnRequestStatus,
  toStatus: ReturnRequestStatus
): boolean {
  return ALLOWED_RETURN_TRANSITIONS[fromStatus]?.includes(toStatus) ?? false;
}

export async function listReturnRequests(branchFilter?: string): Promise<ReturnRequestRecord[]> {
  if (shouldUseSupabaseCommerce('listReturnRequests')) {
    return listReturnRequestsFromSupabase(branchFilter);
  }
  const state = loadBackendState();
  const list = state.returnRequests ?? [];
  const filtered = branchFilter
    ? list.filter((r) => r.branchId === branchFilter)
    : list;
  return [...filtered].sort((a, b) => b.createdAtMs - a.createdAtMs);
}

export async function createReturnRequest(input: {
  orderNumber: string;
  branchId: string;
  customerEmail: string;
  customerName: string;
  kind: ReturnRequestKind;
  productId: string;
  productName: string;
  size: string;
  colorVariantId?: string;
  colorName?: string;
  requestedSize?: string;
  reason: string;
}): Promise<{ ok: true; record: ReturnRequestRecord } | { ok: false; error: string }> {
  const now = Date.now();
  const candidate: ReturnRequestRecord = {
    id: `ret_${now.toString(36)}_${crypto.randomBytes(4).toString('hex')}`,
    orderNumber: input.orderNumber,
    branchId: input.branchId,
    customerEmail: input.customerEmail.toLowerCase(),
    customerName: input.customerName,
    kind: input.kind,
    productId: input.productId,
    productName: input.productName,
    size: input.size.toUpperCase(),
    ...(input.colorVariantId ? { colorVariantId: input.colorVariantId } : {}),
    ...(input.colorName ? { colorName: input.colorName } : {}),
    ...(input.requestedSize ? { requestedSize: input.requestedSize.toUpperCase() } : {}),
    reason: input.reason,
    status: 'PENDING',
    createdAtMs: now,
    updatedAtMs: now,
  };

  if (shouldUseSupabaseCommerce('createReturnRequest')) {
    return insertReturnRequestToSupabase(candidate);
  }

  const state = loadBackendState();
  const list = state.returnRequests ?? [];
  const existingOpen = list.find(
    (entry) =>
      entry.orderNumber === input.orderNumber &&
      entry.productId === input.productId &&
      entry.size.toUpperCase() === input.size.toUpperCase() &&
      (entry.status === 'PENDING' || entry.status === 'APPROVED')
  );
  if (existingOpen) {
    return {
      ok: false,
      error: `An active ${existingOpen.kind.toLowerCase()} request already exists for ${input.productName} (${input.size}).`,
    };
  }
  list.push(candidate);
  state.returnRequests = list.slice(-1000);
  saveBackendStateLocally(state);
  return { ok: true, record: candidate };
}

export async function updateReturnRequestStatus(params: {
  id: string;
  status: ReturnRequestStatus;
  staffNote?: string;
  allowedBranchId?: string;
}): Promise<
  | {
      ok: true;
      record: ReturnRequestRecord;
      stockAdjusted: boolean;
      previousStock?: ProductStockEntry | null;
      nextStock?: ProductStockEntry | null;
    }
  | { ok: false; status: number; code: string; error: string }
> {
  if (shouldUseSupabaseCommerce('updateReturnRequestStatus')) {
    if (params.status === 'COMPLETED') {
      const outcome = await completeReturnWithStockAdjustInSupabase({
        id: params.id,
        staffNote: params.staffNote,
        allowedBranchId: params.allowedBranchId,
      });
      if (!outcome.ok) return outcome;
      return {
        ok: true,
        record: outcome.record,
        stockAdjusted: true,
        previousStock: outcome.previousStock,
        nextStock: outcome.nextStock,
      };
    }

    const existing = await findReturnRequestByIdFromSupabase(params.id);
    if (!existing) {
      return { ok: false, status: 404, code: 'NOT_FOUND', error: 'Return request not found.' };
    }
    if (params.allowedBranchId && existing.branchId !== params.allowedBranchId) {
      return {
        ok: false,
        status: 403,
        code: 'FORBIDDEN_BRANCH',
        error: 'Return request belongs to a different branch.',
      };
    }
    if (!isValidReturnStatusTransition(existing.status, params.status)) {
      return {
        ok: false,
        status: 409,
        code: 'INVALID_TRANSITION',
        error: `Cannot transition return request from ${existing.status} to ${params.status}.`,
      };
    }
    const updated = await updateReturnRequestInSupabase({
      id: params.id,
      status: params.status,
      staffNote: params.staffNote,
      updatedAtMs: Date.now(),
    });
    return { ok: true, record: updated, stockAdjusted: false };
  }

  const state = loadBackendState();
  const list = state.returnRequests ?? [];
  const idx = list.findIndex((entry) => entry.id === params.id);
  if (idx < 0) {
    return { ok: false, status: 404, code: 'NOT_FOUND', error: 'Return request not found.' };
  }
  const target = list[idx]!;
  if (params.allowedBranchId && target.branchId !== params.allowedBranchId) {
    return {
      ok: false,
      status: 403,
      code: 'FORBIDDEN_BRANCH',
      error: 'Return request belongs to a different branch.',
    };
  }
  if (!isValidReturnStatusTransition(target.status, params.status)) {
    return {
      ok: false,
      status: 409,
      code: 'INVALID_TRANSITION',
      error: `Cannot transition return request from ${target.status} to ${params.status}.`,
    };
  }

  const now = Date.now();
  let stockAdjusted = false;
  let previousStock: ProductStockEntry | null = null;
  let nextStock: ProductStockEntry | null = null;

  if (params.status === 'COMPLETED' && !target.stockAdjustedAtMs) {
    const extraPublished = (state.localClothes ?? [])
      .map(parseClothRowToProductItem)
      .filter((p): p is ProductItem => p !== null);
    const adjust = applyReturnStockAdjustmentLocal(state, target, extraPublished, now);
    if (!adjust.ok) {
      return { ok: false, status: 409, code: adjust.code, error: adjust.error };
    }
    stockAdjusted = true;
    previousStock = adjust.previousStock;
    nextStock = adjust.nextStock;
  }

  const updated: ReturnRequestRecord = {
    ...target,
    status: params.status,
    ...(params.staffNote !== undefined ? { staffNote: params.staffNote } : {}),
    ...(stockAdjusted ? { stockAdjustedAtMs: now } : {}),
    updatedAtMs: now,
  };
  list[idx] = updated;
  state.returnRequests = list;
  saveBackendStateLocally(state);
  return { ok: true, record: updated, stockAdjusted, previousStock, nextStock };
}


