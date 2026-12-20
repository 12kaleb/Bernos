import { Router } from 'express';
import { ALL_CLOTHES } from '../../shared/catalog.ts';
import type {
  PromoDiscountType,
  ReturnRequestKind,
  ReturnRequestStatus,
} from '../../shared/types.ts';
import type { AuthenticatedRequest } from '../middleware/auth.ts';
import { computeAuthoritativeCartPricing } from '../payments.ts';
import {
  createReturnRequest,
  deletePromoCode,
  deleteRestockAlert,
  evaluatePromoCode,
  findPromoCode,
  listPromoCodes,
  listRestockAlerts,
  listReturnRequests,
  normalizePromoCode,
  notifyPendingRestockAlertsForStockChange,
  PROMO_CODE_RE,
  savePromoCode,
  updateReturnRequestStatus,
  upsertRestockAlert,
} from '../services/commerce.ts';
import { sendReturnStatusUpdateEmail } from '../services/email.ts';
import {
  appendAuditRepo,
  findClothByIdRepo,
  findOrderByNumberCaseInsensitiveRepo,
  getAllProductStockSnapshotRepo,
  saveClothRepo,
  updateProductStockLevelRepo,
} from '../services/repo.ts';
import { getCallerBranchId } from '../services/shops.ts';
import {
  resetExtraCatalogCacheForTests,
  resolveExtraCatalogProducts,
  resolvePublicOrigin,
  sanitizeShortText,
} from '../services/utils.ts';

const VALID_PRODUCT_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;
const VALID_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function sanitizeSizeStockMap(raw: unknown): Record<string, number> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const out: Record<string, number> = {};
  for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
    const cleanKey = key.trim().slice(0, 12);
    if (!cleanKey) continue;
    const num = Number(val);
    if (!Number.isFinite(num)) continue;
    out[cleanKey] = Math.max(0, Math.min(100_000, Math.round(num)));
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function parsePriceToCents(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    const cents = Math.round(raw * 100);
    return cents >= 100 && cents <= 9_999_900 ? cents : null;
  }
  if (typeof raw === 'string') {
    const numeric = Number.parseFloat(raw.replace(/[^0-9.]/g, ''));
    if (Number.isFinite(numeric) && numeric > 0) {
      const cents = Math.round(numeric * 100);
      return cents >= 100 && cents <= 9_999_900 ? cents : null;
    }
  }
  return null;
}

function formatCentsToPriceString(cents: number): string {
  const dollars = cents / 100;
  return Number.isInteger(dollars) ? `$${dollars}` : `$${dollars.toFixed(2)}`;
}

export function createCommerceRouter(params: {
  auth: ReturnType<typeof import('../middleware/auth.ts').createAuthMiddleware>;
  disableEmailSend?: boolean;
}) {
  const { auth, disableEmailSend } = params;
  const router = Router();

  // ---------------------------------------------------------------------------
  // Back-in-stock alerts (public subscribe + admin view/remove)
  // ---------------------------------------------------------------------------

  router.post(
    '/alerts/restock',
    auth.attachOptionalAuth,
    async (req: AuthenticatedRequest, res) => {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const productId = sanitizeShortText(body.productId, 128);
      const size = sanitizeShortText(body.size, 12).toUpperCase();
      const email = sanitizeShortText(body.email, 120).toLowerCase();

      if (!VALID_PRODUCT_ID_RE.test(productId) || !size) {
        res.status(400).json({ error: 'Provide a valid garment and size.' });
        return;
      }
      if (!VALID_EMAIL_RE.test(email)) {
        res.status(400).json({ error: 'Enter a valid email address for restock alerts.' });
        return;
      }

      let productName = ALL_CLOTHES.find((p) => p.id === productId)?.name ?? '';
      if (!productName) {
        try {
          const extras = await resolveExtraCatalogProducts([{ productId }]);
          productName = extras.find((p) => p.id === productId)?.name ?? productId;
        } catch {
          productName = productId;
        }
      }

      const { record, alreadySubscribed } = await upsertRestockAlert({
        productId,
        productName,
        size,
        email,
        userId: req.caller?.isVerified ? req.caller.uid : undefined,
      });

      if (!alreadySubscribed) {
        await appendAuditRepo({
          action: 'RESTOCK_ALERT_CREATED',
          actorUid: req.caller?.uid || 'guest-web',
          actorLabel: req.caller?.email || email,
          targetId: `${productId}:${size}`,
          summary: `Restock alert registered for ${productName} (${size})`,
        }).catch(() => {});
      }

      res.status(alreadySubscribed ? 200 : 201).json({
        alert: record,
        alreadySubscribed,
      });
    }
  );

  router.get(
    '/admin/alerts/restock',
    auth.requireTeamAuth,
    async (_req: AuthenticatedRequest, res) => {
      const alerts = await listRestockAlerts();
      const demandBySkuSize: Record<
        string,
        { productId: string; productName: string; size: string; count: number }
      > = {};
      for (const a of alerts) {
        if (a.notifiedAtMs) continue;
        const key = `${a.productId}::${a.size}`;
        const prev = demandBySkuSize[key];
        demandBySkuSize[key] = prev
          ? { ...prev, count: prev.count + 1 }
          : { productId: a.productId, productName: a.productName, size: a.size, count: 1 };
      }
      res.json({
        alerts,
        demand: Object.values(demandBySkuSize).sort((a, b) => b.count - a.count),
      });
    }
  );

  router.delete(
    '/admin/alerts/restock/:id',
    auth.requireAdminAuth,
    async (req: AuthenticatedRequest, res) => {
      const caller = req.caller!;
      const id = sanitizeShortText(req.params.id, 128);
      if (!VALID_PRODUCT_ID_RE.test(id)) {
        res.status(400).json({ error: 'Invalid alert ID.' });
        return;
      }
      const deleted = await deleteRestockAlert(id);
      if (!deleted) {
        res.status(404).json({ error: 'Restock alert not found.' });
        return;
      }
      await appendAuditRepo({
        action: 'RESTOCK_ALERT_REMOVED',
        actorUid: caller.uid,
        actorLabel: caller.email || caller.uid,
        targetId: id,
        branchId: caller.isRootAdmin ? undefined : getCallerBranchId(caller),
        summary: `Cleared restock alert ${id}`,
      }).catch(() => {});
      res.json({ ok: true });
    }
  );

  // ---------------------------------------------------------------------------
  // Server-authoritative promo codes
  // ---------------------------------------------------------------------------

  router.post('/promos/validate', async (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const code = normalizePromoCode(body.code);
    if (!code || !PROMO_CODE_RE.test(code)) {
      res.status(400).json({
        code: 'PROMO_INVALID_FORMAT',
        error: 'Enter a valid promo code (3–24 letters, numbers, or dashes).',
      });
      return;
    }
    const rawItems: unknown[] = Array.isArray(body.items) ? body.items : [];
    if (rawItems.length === 0) {
      res.status(400).json({
        code: 'EMPTY_CART',
        error: 'Add items to your bag before applying a promo code.',
      });
      return;
    }

    let pricing;
    try {
      const extraProducts = await resolveExtraCatalogProducts(rawItems);
      pricing = computeAuthoritativeCartPricing(rawItems, extraProducts);
    } catch {
      res.status(400).json({
        code: 'CART_INVALID',
        error: 'Could not verify your bag items for this promo code.',
      });
      return;
    }

    const promo = await findPromoCode(code);
    const evaluated = evaluatePromoCode(promo, pricing.totalCents);
    if (evaluated.ok === false) {
      res.status(400).json({ code: evaluated.code, error: evaluated.error });
      return;
    }

    res.json({ promo: evaluated.quote });
  });

  router.get('/admin/promos', auth.requireAdminAuth, async (_req, res) => {
    const promos = await listPromoCodes();
    res.json({ promos });
  });

  router.post(
    '/admin/promos',
    auth.requireRootAdminAuth,
    async (req: AuthenticatedRequest, res) => {
      const caller = req.caller!;
      const body = (req.body ?? {}) as Record<string, unknown>;
      const code = normalizePromoCode(body.code);
      if (!PROMO_CODE_RE.test(code)) {
        res.status(400).json({
          error: 'Promo code must be 3–24 characters using A–Z, 0–9, underscore, or dash.',
        });
        return;
      }
      const label = sanitizeShortText(body.label, 80) || `${code} DISCOUNT`;
      const type: PromoDiscountType =
        body.type === 'FIXED_CENTS' ? 'FIXED_CENTS' : 'PERCENT';
      const rawValue = Number(body.value);
      const value =
        type === 'PERCENT'
          ? Math.max(1, Math.min(90, Math.round(rawValue)))
          : Math.max(100, Math.min(50_000, Math.round(rawValue)));
      if (!Number.isFinite(rawValue) || rawValue <= 0) {
        res.status(400).json({ error: 'Enter a valid positive discount value.' });
        return;
      }
      const minSubtotalRaw = Number(body.minSubtotalCents ?? 0);
      const minSubtotalCents = Number.isFinite(minSubtotalRaw)
        ? Math.max(0, Math.min(500_000, Math.round(minSubtotalRaw)))
        : 0;
      const maxUsesRaw =
        body.maxUses === null || body.maxUses === undefined || body.maxUses === ''
          ? undefined
          : Math.max(1, Math.min(100_000, Math.round(Number(body.maxUses))));
      const expiresAtRaw =
        typeof body.expiresAtMs === 'number' && Number.isFinite(body.expiresAtMs)
          ? Math.round(body.expiresAtMs)
          : undefined;
      const active = body.active !== false;

      const saved = await savePromoCode({
        code,
        label,
        type,
        value,
        minSubtotalCents,
        maxUses: Number.isFinite(maxUsesRaw) ? maxUsesRaw : undefined,
        expiresAtMs: expiresAtRaw,
        active,
        actor: caller.email || caller.uid,
      });

      await appendAuditRepo({
        action: 'PROMO_SAVED',
        actorUid: caller.uid,
        actorLabel: caller.email || caller.uid,
        targetId: code,
        summary: `Saved promo code ${code} (${type === 'PERCENT' ? `${value}% off` : `$${(value / 100).toFixed(2)} off`}) · active=${active}`,
      });

      res.status(201).json({ promo: saved });
    }
  );

  router.patch(
    '/admin/promos/:code',
    auth.requireRootAdminAuth,
    async (req: AuthenticatedRequest, res) => {
      const caller = req.caller!;
      const code = normalizePromoCode(req.params.code);
      const existing = await findPromoCode(code);
      if (!existing) {
        res.status(404).json({ error: 'Promo code not found.' });
        return;
      }
      const body = (req.body ?? {}) as Record<string, unknown>;
      const updated = await savePromoCode({
        code: existing.code,
        label: sanitizeShortText(body.label ?? existing.label, 80) || existing.label,
        type: existing.type,
        value: existing.value,
        minSubtotalCents: existing.minSubtotalCents,
        maxUses:
          body.maxUses === null
            ? undefined
            : typeof body.maxUses === 'number' && Number.isFinite(body.maxUses)
              ? Math.max(1, Math.min(100_000, Math.round(body.maxUses)))
              : existing.maxUses,
        expiresAtMs:
          body.expiresAtMs === null
            ? undefined
            : typeof body.expiresAtMs === 'number' && Number.isFinite(body.expiresAtMs)
              ? Math.round(body.expiresAtMs)
              : existing.expiresAtMs,
        active: typeof body.active === 'boolean' ? body.active : existing.active,
        actor: caller.email || caller.uid,
      });

      await appendAuditRepo({
        action: 'PROMO_SAVED',
        actorUid: caller.uid,
        actorLabel: caller.email || caller.uid,
        targetId: code,
        summary: `Updated promo code ${code} · active=${updated.active}`,
      });

      res.json({ promo: updated });
    }
  );

  router.delete(
    '/admin/promos/:code',
    auth.requireRootAdminAuth,
    async (req: AuthenticatedRequest, res) => {
      const caller = req.caller!;
      const code = normalizePromoCode(req.params.code);
      const deleted = await deletePromoCode(code);
      if (!deleted) {
        res.status(404).json({ error: 'Promo code not found.' });
        return;
      }
      await appendAuditRepo({
        action: 'PROMO_DELETED',
        actorUid: caller.uid,
        actorLabel: caller.email || caller.uid,
        targetId: code,
        summary: `Deleted promo code ${code}`,
      });
      res.json({ ok: true });
    }
  );

  // ---------------------------------------------------------------------------
  // Bulk catalog stock updates (Admin / Team) + automatic restock alerts
  // ---------------------------------------------------------------------------

  router.post(
    '/admin/catalog/stock/bulk',
    auth.requireTeamAuth,
    async (req: AuthenticatedRequest, res) => {
      const caller = req.caller!;
      const updatesRaw = Array.isArray(req.body?.updates) ? req.body.updates : [];
      if (updatesRaw.length === 0 || updatesRaw.length > 100) {
        res.status(400).json({ error: 'Provide between 1 and 100 stock updates.' });
        return;
      }

      const prevSnapshot = await getAllProductStockSnapshotRepo();
      const originUrl = resolvePublicOrigin(req);
      let restockAlertsTriggered = 0;
      const results: Array<{
        productId: string;
        stock: number;
        sizeStock?: Record<string, number>;
        updatedAtMs: number;
      }> = [];

      for (const raw of updatesRaw) {
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
        const item = raw as Record<string, unknown>;
        const productId = sanitizeShortText(item.productId, 128);
        if (!VALID_PRODUCT_ID_RE.test(productId)) continue;
        const rawStock = item.stock;
        const sizeStock = sanitizeSizeStockMap(item.sizeStock);
        const updated = await updateProductStockLevelRepo(productId, {
          stock: typeof rawStock === 'number' && Number.isFinite(rawStock) ? rawStock : undefined,
          sizeStock,
        });
        const notifyOutcome = await notifyPendingRestockAlertsForStockChange({
          productId,
          previous: prevSnapshot[productId] ?? null,
          next: updated,
          originUrl,
          disableEmailSend,
        }).catch(() => ({ claimedCount: 0, sentCount: 0, restockedSizes: [] }));
        restockAlertsTriggered += notifyOutcome.claimedCount;
        results.push({
          productId,
          stock: updated.stock,
          ...(updated.sizeStock ? { sizeStock: updated.sizeStock } : {}),
          updatedAtMs: updated.updatedAtMs,
        });
      }

      if (results.length === 0) {
        res.status(400).json({ error: 'No valid stock updates were provided.' });
        return;
      }

      await appendAuditRepo({
        action: 'BULK_STOCK_UPDATED',
        actorUid: caller.uid,
        actorLabel: caller.email || caller.uid,
        targetId: `bulk:${results.length}`,
        branchId: caller.isRootAdmin ? undefined : getCallerBranchId(caller),
        summary: `Bulk updated stock for ${results.length} garment(s)${
          restockAlertsTriggered > 0 ? ` · ${restockAlertsTriggered} restock alert(s) triggered` : ''
        }`,
      });

      res.json({
        updated: results,
        count: results.length,
        restockAlertsTriggered,
      });
    }
  );

  // ---------------------------------------------------------------------------
  // Expanded bulk catalog editor (prices + per-size stock) — Root Admin only
  // ---------------------------------------------------------------------------

  router.post(
    '/admin/catalog/bulk-edit',
    auth.requireRootAdminAuth,
    async (req: AuthenticatedRequest, res) => {
      const caller = req.caller!;
      const updatesRaw = Array.isArray(req.body?.updates) ? req.body.updates : [];
      if (updatesRaw.length === 0 || updatesRaw.length > 100) {
        res.status(400).json({ error: 'Provide between 1 and 100 catalog updates.' });
        return;
      }

      const prevSnapshot = await getAllProductStockSnapshotRepo();
      const originUrl = resolvePublicOrigin(req);
      let restockAlertsTriggered = 0;
      let priceUpdatedCount = 0;
      const results: Array<{
        productId: string;
        price?: string;
        priceCents?: number;
        stock?: number;
        sizeStock?: Record<string, number>;
      }> = [];

      for (const raw of updatesRaw) {
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
        const item = raw as Record<string, unknown>;
        const productId = sanitizeShortText(item.productId, 128);
        if (!VALID_PRODUCT_ID_RE.test(productId)) continue;

        const sizeStock = sanitizeSizeStockMap(item.sizeStock);
        const hasStockUpdate =
          (typeof item.stock === 'number' && Number.isFinite(item.stock)) || Boolean(sizeStock);
        const priceCents =
          item.price !== undefined || item.priceCents !== undefined
            ? parsePriceToCents(item.price ?? (typeof item.priceCents === 'number' ? item.priceCents / 100 : undefined))
            : null;

        if (!hasStockUpdate && priceCents === null) continue;

        const outEntry: {
          productId: string;
          price?: string;
          priceCents?: number;
          stock?: number;
          sizeStock?: Record<string, number>;
        } = { productId };

        if (hasStockUpdate) {
          const updatedStock = await updateProductStockLevelRepo(productId, {
            stock: typeof item.stock === 'number' && Number.isFinite(item.stock) ? item.stock : undefined,
            sizeStock,
          });
          outEntry.stock = updatedStock.stock;
          if (updatedStock.sizeStock) outEntry.sizeStock = updatedStock.sizeStock;
          const notifyOutcome = await notifyPendingRestockAlertsForStockChange({
            productId,
            previous: prevSnapshot[productId] ?? null,
            next: updatedStock,
            originUrl,
            disableEmailSend,
          }).catch(() => ({ claimedCount: 0, sentCount: 0, restockedSizes: [] }));
          restockAlertsTriggered += notifyOutcome.claimedCount;
        }

        if (priceCents !== null) {
          const existingRow = await findClothByIdRepo(productId);
          const baseItem = ALL_CLOTHES.find((p) => p.id === productId);
          if (existingRow || baseItem) {
            const nowIso = new Date().toISOString();
            const rowToSave: Record<string, unknown> = existingRow
              ? {
                  ...existingRow,
                  price_cents: priceCents,
                  ...(outEntry.stock !== undefined ? { stock: outEntry.stock } : {}),
                  ...(outEntry.sizeStock ? { size_stock: outEntry.sizeStock } : {}),
                  updated_at: nowIso,
                }
              : {
                  id: baseItem!.id,
                  sku: baseItem!.sku,
                  name: baseItem!.name,
                  price_cents: priceCents,
                  specs: baseItem!.specs,
                  image: baseItem!.image,
                  gallery_images: baseItem!.galleryImages ?? [],
                  alt: baseItem!.alt,
                  category: baseItem!.category,
                  sizes: baseItem!.sizes,
                  description: baseItem!.description,
                  fabric: baseItem!.fabric,
                  fit: baseItem!.fit,
                  fit_profile: baseItem!.fitProfile,
                  model_note: baseItem!.modelNote,
                  craft_details: baseItem!.craftDetails,
                  colorway: baseItem!.colorway,
                  care: baseItem!.care,
                  silhouette: baseItem!.silhouette,
                  stock: outEntry.stock ?? baseItem!.stock ?? 0,
                  size_stock: outEntry.sizeStock ?? baseItem!.sizeStock ?? null,
                  is_exclusive: Boolean(baseItem!.isExclusive),
                  visual_tone: baseItem!.visualTone,
                  status: 'PUBLISHED',
                  created_by: caller.email || caller.uid,
                  created_at: nowIso,
                  updated_at: nowIso,
                };
            await saveClothRepo(rowToSave, !existingRow);
            resetExtraCatalogCacheForTests();
            priceUpdatedCount += 1;
            outEntry.priceCents = priceCents;
            outEntry.price = formatCentsToPriceString(priceCents);
          }
        }

        results.push(outEntry);
      }

      if (results.length === 0) {
        res.status(400).json({ error: 'No valid catalog updates were provided.' });
        return;
      }

      await appendAuditRepo({
        action: 'BULK_CATALOG_UPDATED',
        actorUid: caller.uid,
        actorLabel: caller.email || caller.uid,
        targetId: `bulk-edit:${results.length}`,
        summary: `Bulk edited ${results.length} garment(s) (${priceUpdatedCount} price update(s), ${restockAlertsTriggered} restock alert(s) triggered)`,
      });

      res.json({
        updated: results,
        count: results.length,
        priceUpdatedCount,
        restockAlertsTriggered,
      });
    }
  );

  // ---------------------------------------------------------------------------
  // Customer self-serve return & size exchange requests
  // ---------------------------------------------------------------------------

  const ALLOWED_RETURN_STATUSES = new Set<ReturnRequestStatus>([
    'PENDING',
    'APPROVED',
    'DECLINED',
    'COMPLETED',
  ]);

  router.post(
    '/orders/:orderNumber/returns',
    auth.attachOptionalAuth,
    async (req: AuthenticatedRequest, res) => {
      const orderNumber = sanitizeShortText(req.params.orderNumber, 40).toUpperCase();
      const order = await findOrderByNumberCaseInsensitiveRepo(orderNumber);
      if (!order) {
        res.status(404).json({ error: 'Order not found.' });
        return;
      }

      const body = (req.body ?? {}) as Record<string, unknown>;
      const providedCode = sanitizeShortText(body.verificationCode, 32).toUpperCase();
      const callerEmail = req.caller?.isVerified ? req.caller.email?.toLowerCase() : '';
      const isOwnerByEmail = Boolean(callerEmail && order.email.toLowerCase() === callerEmail);
      const isOwnerByCode = Boolean(
        providedCode && order.verificationCode.toUpperCase() === providedCode
      );
      if (!isOwnerByEmail && !isOwnerByCode) {
        res.status(403).json({
          error: 'Verify ownership with your order verification code or signed-in account email.',
        });
        return;
      }

      if (order.status !== 'COMPLETED') {
        res.status(400).json({
          error: 'Returns and exchanges can only be requested for completed orders.',
        });
        return;
      }

      const kind: ReturnRequestKind = body.kind === 'EXCHANGE' ? 'EXCHANGE' : 'RETURN';
      const productId = sanitizeShortText(body.productId, 128);
      const size = sanitizeShortText(body.size, 12).toUpperCase();
      const requestedSize = sanitizeShortText(body.requestedSize, 12).toUpperCase();
      const reason = sanitizeShortText(body.reason, 280);

      const lineItem = order.items.find(
        (item) => item.productId === productId && item.size.toUpperCase() === size
      );
      if (!lineItem) {
        res.status(400).json({ error: 'Selected garment and size were not found on this order.' });
        return;
      }
      if (kind === 'EXCHANGE' && (!requestedSize || requestedSize === size)) {
        res.status(400).json({ error: 'Choose a different target size for your exchange.' });
        return;
      }
      if (reason.length < 5) {
        res.status(400).json({ error: 'Enter a short reason (at least 5 characters).' });
        return;
      }

      const created = await createReturnRequest({
        orderNumber: order.orderNumber,
        branchId: order.branchId,
        customerEmail: order.email,
        customerName: order.customerName,
        kind,
        productId: lineItem.productId,
        productName: lineItem.name,
        size: lineItem.size,
        colorVariantId: lineItem.colorVariantId,
        colorName: lineItem.colorName,
        requestedSize: kind === 'EXCHANGE' ? requestedSize : undefined,
        reason,
      });
      if (created.ok === false) {
        res.status(409).json({ error: created.error });
        return;
      }

      await appendAuditRepo({
        action: 'RETURN_REQUEST_CREATED',
        actorUid: req.caller?.uid || 'guest-web',
        actorLabel: callerEmail || order.email,
        targetId: `${order.orderNumber}:${created.record.id}`,
        branchId: order.branchId,
        summary: `${kind} request opened for ${order.orderNumber} (${lineItem.name} ${lineItem.size}${kind === 'EXCHANGE' ? ` -> ${requestedSize}` : ''})`,
      }).catch(() => {});

      res.status(201).json({ request: created.record });
    }
  );

  router.get(
    '/admin/returns',
    auth.requireTeamAuth,
    async (req: AuthenticatedRequest, res) => {
      const caller = req.caller!;
      const branchFilter = caller.isRootAdmin ? undefined : getCallerBranchId(caller);
      const returns = await listReturnRequests(branchFilter);
      res.json({ returns });
    }
  );

  router.patch(
    '/admin/returns/:id',
    auth.requireTeamAuth,
    async (req: AuthenticatedRequest, res) => {
      const caller = req.caller!;
      const id = sanitizeShortText(req.params.id, 128);
      const rawStatus = sanitizeShortText(req.body?.status, 24).toUpperCase() as ReturnRequestStatus;
      if (!VALID_PRODUCT_ID_RE.test(id) || !ALLOWED_RETURN_STATUSES.has(rawStatus)) {
        res.status(400).json({ error: 'Provide a valid return request ID and status.' });
        return;
      }
      const staffNote =
        req.body?.staffNote !== undefined ? sanitizeShortText(req.body.staffNote, 240) : undefined;
      const result = await updateReturnRequestStatus({
        id,
        status: rawStatus,
        staffNote,
        allowedBranchId: caller.isRootAdmin ? undefined : getCallerBranchId(caller),
      });
      if (result.ok === false) {
        res.status(result.status).json({ error: result.error, code: result.code });
        return;
      }

      const originUrl = resolvePublicOrigin(req);

      let restockAlertsClaimed = 0;
      if (result.stockAdjusted && result.nextStock) {
        const alertOutcome = await notifyPendingRestockAlertsForStockChange({
          productId: result.record.productId,
          previous: result.previousStock ?? null,
          next: result.nextStock,
          originUrl,
          disableEmailSend: process.env.DISABLE_EMAIL_SEND === 'true',
        }).catch(() => ({ claimedCount: 0, sentCount: 0, restockedSizes: [] as string[] }));
        restockAlertsClaimed = alertOutcome.claimedCount;
      }

      const emailOutcome =
        rawStatus === 'APPROVED' || rawStatus === 'DECLINED' || rawStatus === 'COMPLETED'
          ? await sendReturnStatusUpdateEmail({
              request: result.record,
              originUrl,
              disableEmailSend: process.env.DISABLE_EMAIL_SEND === 'true',
            }).catch(() => ({ sent: false }))
          : { sent: false };

      await appendAuditRepo({
        action: 'RETURN_REQUEST_UPDATED',
        actorUid: caller.uid,
        actorLabel: caller.email || caller.uid,
        targetId: `${result.record.orderNumber}:${id}`,
        branchId: result.record.branchId,
        summary: `Updated ${result.record.kind} request ${id} -> ${rawStatus}${result.stockAdjusted ? ' (stock adjusted)' : ''}${restockAlertsClaimed > 0 ? ` (${restockAlertsClaimed} restock alert(s) triggered)` : ''}`,
      }).catch(() => {});

      res.json({
        request: result.record,
        stockAdjusted: result.stockAdjusted,
        emailSent: emailOutcome.sent,
        restockAlertsClaimed,
      });
    }
  );

  return router;
}
