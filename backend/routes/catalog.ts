import { Router } from 'express';
import type { AuthenticatedRequest } from '../middleware/auth.ts';
import {
  appendAuditRepo,
  deleteClothRepo,
  deleteStyledFitRepo,
  findClothByIdRepo,
  findStyledFitByIdRepo,
  listClothesRepo,
  listStyledFitsRepo,
  saveClothRepo,
  saveStyledFitRepo,
  updateProductStockLevelRepo,
} from '../services/repo.ts';
import {
  isValidSafeCatalogImageUrl,
  resetExtraCatalogCacheForTests,
  sanitizeShortText,
} from '../services/utils.ts';

const VALID_CATEGORIES = new Set(['OUTERWEAR', 'TOPS', 'BOTTOMS']);
const VALID_STATUSES = new Set(['PUBLISHED', 'DRAFT', 'ARCHIVED']);
const VALID_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;

function parsePriceToCents(priceCentsRaw: unknown, priceRaw: unknown): number | null {
  if (typeof priceCentsRaw === 'number' && Number.isInteger(priceCentsRaw)) {
    return priceCentsRaw > 0 && priceCentsRaw <= 9_999_900 ? priceCentsRaw : null;
  }
  if (typeof priceRaw === 'number' && Number.isFinite(priceRaw) && priceRaw > 0) {
    const cents = Math.round(priceRaw * 100);
    return cents > 0 && cents <= 9_999_900 ? cents : null;
  }
  if (typeof priceRaw === 'string') {
    const numeric = Number.parseFloat(priceRaw.replace(/[^0-9.]/g, ''));
    if (Number.isFinite(numeric) && numeric > 0) {
      const cents = Math.round(numeric * 100);
      return cents > 0 && cents <= 9_999_900 ? cents : null;
    }
  }
  return null;
}

function sanitizeSizeStock(raw: unknown): Record<string, number> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const key = k.trim().slice(0, 12);
    if (!key) continue;
    const num = Number(v);
    if (!Number.isFinite(num)) continue;
    out[key] = Math.max(0, Math.min(100_000, Math.round(num)));
  }
  return Object.keys(out).length > 0 ? out : null;
}

const VALID_VARIANT_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;
const VALID_HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

function sanitizeColorVariants(
  raw: unknown,
  allowedSizes: string[]
): { ok: true; variants: Array<Record<string, unknown>> | null } | { ok: false; error: string } {
  if (raw === undefined || raw === null) {
    return { ok: true, variants: null };
  }
  if (!Array.isArray(raw)) {
    return { ok: false, error: 'Color variants must be an array.' };
  }
  if (raw.length === 0) {
    return { ok: true, variants: [] };
  }
  if (raw.length > 8) {
    return { ok: false, error: 'A garment can have at most 8 color variants.' };
  }

  const seenIds = new Set<string>();
  const cleaned: Array<Record<string, unknown>> = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return { ok: false, error: 'Each color variant must be a valid object.' };
    }
    const v = item as Record<string, unknown>;
    const rawName = sanitizeShortText(v.name, 60);
    if (!rawName) {
      return { ok: false, error: 'Each color variant requires a name.' };
    }
    const rawId = sanitizeShortText(v.id, 64)
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '-')
      .replace(/^-+|-+$/g, '');
    const id =
      rawId ||
      rawName
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 48);
    if (!id || !VALID_VARIANT_ID_RE.test(id)) {
      return { ok: false, error: `Invalid variant ID for "${rawName}".` };
    }
    if (seenIds.has(id)) {
      return { ok: false, error: `Duplicate color variant ID "${id}".` };
    }
    seenIds.add(id);

    const rawHex = typeof v.hex === 'string' ? v.hex.trim() : '';
    if (!VALID_HEX_COLOR_RE.test(rawHex)) {
      return { ok: false, error: `Color variant "${rawName}" requires a valid #RRGGBB hex code.` };
    }

    let image: string | undefined;
    if (typeof v.image === 'string' && v.image.trim().length > 0) {
      const candidateImg = v.image.trim();
      if (!isValidSafeCatalogImageUrl(candidateImg)) {
        return {
          ok: false,
          error: `Color variant "${rawName}" image must be a valid HTTPS, uploaded (/api/uploads/), or base64 image.`,
        };
      }
      image = candidateImg;
    }

    const vSizeStock = sanitizeSizeStock(v.sizeStock);
    const filteredSizeStock: Record<string, number> = {};
    if (vSizeStock) {
      for (const size of allowedSizes) {
        if (vSizeStock[size] !== undefined) {
          filteredSizeStock[size] = vSizeStock[size]!;
        }
      }
      // Keep any extra keys if they didn't intersect
      if (Object.keys(filteredSizeStock).length === 0) {
        Object.assign(filteredSizeStock, vSizeStock);
      }
    }
    const hasSizeStock = Object.keys(filteredSizeStock).length > 0;
    const stock = hasSizeStock
      ? Object.values(filteredSizeStock).reduce((sum, n) => sum + n, 0)
      : Number.isFinite(Number(v.stock))
        ? Math.max(0, Math.min(100_000, Math.round(Number(v.stock))))
        : 0;

    cleaned.push({
      id,
      name: rawName,
      hex: rawHex.toUpperCase(),
      ...(image ? { image } : {}),
      stock,
      ...(hasSizeStock ? { sizeStock: filteredSizeStock } : {}),
    });
  }

  return { ok: true, variants: cleaned };
}

function deriveVariantStockMap(
  variants: Array<Record<string, unknown>> | null
): Record<string, Record<string, number>> | undefined {
  if (!variants || variants.length === 0) return undefined;
  const map: Record<string, Record<string, number>> = {};
  for (const v of variants) {
    const id = typeof v.id === 'string' ? v.id : '';
    const ss = v.sizeStock as Record<string, number> | undefined;
    if (id && ss && Object.keys(ss).length > 0) {
      map[id] = { ...ss };
    }
  }
  return Object.keys(map).length > 0 ? map : undefined;
}

function validateAndBuildClothRow(params: {
  id: string;
  body: Record<string, unknown>;
  actorLabel: string;
  existing: Record<string, unknown> | null;
}): { ok: true; row: Record<string, unknown> } | { ok: false; error: string } {
  const { id, body, actorLabel, existing } = params;
  if (!VALID_ID_RE.test(id)) {
    return { ok: false, error: 'Invalid garment ID format.' };
  }

  const sku = sanitizeShortText(body.sku ?? existing?.sku, 16);
  const name = sanitizeShortText(body.name ?? existing?.name, 80);
  if (!sku || name.length < 2) {
    return { ok: false, error: 'Provide a garment SKU (1-16 chars) and name (2-80 chars).' };
  }

  const priceCents = parsePriceToCents(
    body.priceCents ?? body.price_cents ?? existing?.price_cents,
    body.price
  );
  if (priceCents === null) {
    return {
      ok: false,
      error: 'Garment price must be between $0.01 and $99,999.00.',
    };
  }

  const rawCategory = sanitizeShortText(body.category ?? existing?.category, 24).toUpperCase();
  const category = VALID_CATEGORIES.has(rawCategory) ? rawCategory : null;
  if (!category) {
    return { ok: false, error: 'Category must be OUTERWEAR, TOPS, or BOTTOMS.' };
  }

  const image =
    typeof (body.image ?? existing?.image) === 'string'
      ? String(body.image ?? existing?.image).trim()
      : '';
  if (!isValidSafeCatalogImageUrl(image)) {
    return {
      ok: false,
      error: 'Provide a valid HTTPS, uploaded (/api/uploads/), or base64 image up to 500 KB.',
    };
  }

  const rawGallery = body.galleryImages ?? body.gallery_images ?? existing?.gallery_images ?? [];
  if (!Array.isArray(rawGallery) || rawGallery.length > 3) {
    return { ok: false, error: 'Gallery images can include at most 3 images.' };
  }
  const galleryImages: string[] = [];
  for (const g of rawGallery) {
    const val = typeof g === 'string' ? g.trim() : '';
    if (!val || !isValidSafeCatalogImageUrl(val)) {
      return { ok: false, error: 'All gallery image entries must be valid safe image URLs.' };
    }
    galleryImages.push(val);
  }

  const rawSizes = body.sizes ?? existing?.sizes ?? ['S', 'M', 'L', 'XL'];
  const sizes = Array.isArray(rawSizes)
    ? rawSizes
        .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
        .map((s) => s.trim().slice(0, 12))
    : [];
  if (sizes.length < 1 || sizes.length > 8) {
    return { ok: false, error: 'Garments must specify between 1 and 8 valid sizes.' };
  }

  const rawCraft = body.craftDetails ?? body.craft_details ?? existing?.craft_details ?? [];
  if (!Array.isArray(rawCraft) || rawCraft.length > 6) {
    return { ok: false, error: 'Craft details can include at most 6 entries.' };
  }
  const craftDetails = rawCraft
    .filter((d): d is string => typeof d === 'string' && d.trim().length > 0)
    .map((d) => d.trim().slice(0, 200));

  const rawStatus = sanitizeShortText(body.status ?? existing?.status ?? 'PUBLISHED', 20).toUpperCase();
  if (!VALID_STATUSES.has(rawStatus)) {
    return { ok: false, error: 'Status must be PUBLISHED, DRAFT, or ARCHIVED.' };
  }

  const variantsRaw =
    body.colorVariants !== undefined || body.color_variants !== undefined
      ? (body.colorVariants ?? body.color_variants)
      : (existing?.color_variants ?? existing?.colorVariants);
  const variantValidation = sanitizeColorVariants(variantsRaw, sizes);
  if (variantValidation.ok === false) {
    return { ok: false, error: variantValidation.error };
  }
  const colorVariants = variantValidation.variants;

  const clearSizeStock = body.clearSizeStock === true;
  let sizeStock = clearSizeStock
    ? null
    : body.sizeStock !== undefined || body.size_stock !== undefined
      ? sanitizeSizeStock(body.sizeStock ?? body.size_stock)
      : sanitizeSizeStock(existing?.size_stock);

  // When color variants define per-size stock, keep aggregate sizeStock & total stock in sync.
  if (colorVariants && colorVariants.length > 0) {
    const aggregated: Record<string, number> = {};
    let hasVariantSizes = false;
    for (const v of colorVariants) {
      const ss = v.sizeStock as Record<string, number> | undefined;
      if (ss) {
        for (const [sk, sv] of Object.entries(ss)) {
          aggregated[sk] = (aggregated[sk] ?? 0) + sv;
          hasVariantSizes = true;
        }
      }
    }
    if (hasVariantSizes) {
      sizeStock = aggregated;
    }
  }

  let stock = 0;
  if (sizeStock && Object.keys(sizeStock).length > 0) {
    stock = Object.values(sizeStock).reduce((sum, n) => sum + n, 0);
  } else if (colorVariants && colorVariants.length > 0) {
    stock = colorVariants.reduce((sum, v) => sum + (Number(v.stock) || 0), 0);
  } else {
    const rawStock = Number(body.stock ?? existing?.stock ?? 0);
    stock = Number.isFinite(rawStock) ? Math.max(0, Math.min(100_000, Math.round(rawStock))) : 0;
  }

  const rawVisualTone =
    (body.visualTone ?? body.visual_tone ?? existing?.visual_tone) as
      | Record<string, unknown>
      | undefined;
  const visualTone =
    rawVisualTone && typeof rawVisualTone === 'object' && !Array.isArray(rawVisualTone)
      ? {
          base: sanitizeShortText(rawVisualTone.base, 24) || '#101010',
          shade: sanitizeShortText(rawVisualTone.shade, 24) || '#1F1F1F',
          accent: sanitizeShortText(rawVisualTone.accent, 24) || '#C1FF00',
        }
      : { base: '#101010', shade: '#1F1F1F', accent: '#C1FF00' };

  const nowIso = new Date().toISOString();

  return {
    ok: true,
    row: {
      id,
      sku,
      name,
      price_cents: priceCents,
      specs: sanitizeShortText(body.specs ?? existing?.specs, 120),
      image,
      gallery_images: galleryImages,
      alt: sanitizeShortText(body.alt ?? existing?.alt, 200) || name,
      category,
      sizes,
      description: sanitizeShortText(body.description ?? existing?.description, 500),
      fabric: sanitizeShortText(body.fabric ?? existing?.fabric, 120),
      fit: sanitizeShortText(body.fit ?? existing?.fit, 120),
      fit_profile: sanitizeShortText(body.fitProfile ?? body.fit_profile ?? existing?.fit_profile, 32) || 'BOXY',
      model_note: sanitizeShortText(body.modelNote ?? body.model_note ?? existing?.model_note, 200),
      craft_details: craftDetails,
      colorway: sanitizeShortText(body.colorway ?? existing?.colorway, 60),
      care: sanitizeShortText(body.care ?? existing?.care, 120),
      silhouette: sanitizeShortText(body.silhouette ?? existing?.silhouette, 40) || 'tee',
      stock,
      size_stock: sizeStock,
      color_variants: colorVariants ?? null,
      is_exclusive: Boolean(body.isExclusive ?? body.is_exclusive ?? existing?.is_exclusive ?? false),
      visual_tone: visualTone,
      status: rawStatus,
      created_by:
        typeof existing?.created_by === 'string' && existing.created_by
          ? existing.created_by
          : actorLabel,
      ...(existing ? { updated_at: nowIso } : { created_at: nowIso, updated_at: nowIso }),
    },
  };
}

function validateAndBuildStyledFitRow(params: {
  id: string;
  body: Record<string, unknown>;
  actorLabel: string;
  existing: Record<string, unknown> | null;
}): { ok: true; row: Record<string, unknown> } | { ok: false; error: string } {
  const { id, body, actorLabel, existing } = params;
  if (!VALID_ID_RE.test(id)) {
    return { ok: false, error: 'Invalid styled fit ID format.' };
  }

  const code = sanitizeShortText(body.code ?? existing?.code, 24);
  const name = sanitizeShortText(body.name ?? existing?.name, 80);
  if (!code || name.length < 2) {
    return { ok: false, error: 'Provide a fit code and name (2-80 chars).' };
  }

  const rawStatus = sanitizeShortText(body.status ?? existing?.status ?? 'PUBLISHED', 20).toUpperCase();
  if (!VALID_STATUSES.has(rawStatus)) {
    return { ok: false, error: 'Status must be PUBLISHED, DRAFT, or ARCHIVED.' };
  }

  const clearImage = body.clearImage === true;
  let image: string | null = null;
  if (!clearImage) {
    const rawImage = body.image !== undefined ? body.image : existing?.image;
    if (typeof rawImage === 'string' && rawImage.trim()) {
      const trimmed = rawImage.trim();
      if (!isValidSafeCatalogImageUrl(trimmed)) {
        return {
          ok: false,
          error: 'Styled fit image must be a valid HTTPS, uploaded (/api/uploads/), or base64 image.',
        };
      }
      image = trimmed;
    }
  }

  const rawSlots = body.slots ?? existing?.slots ?? {};
  const slots: Record<string, string> = {};
  if (rawSlots && typeof rawSlots === 'object' && !Array.isArray(rawSlots)) {
    const slotMap = rawSlots as Record<string, unknown>;
    const slotAliases: Array<[string, string]> = [
      ['OUTERWEAR', 'outerwear'],
      ['TOPS', 'top'],
      ['BOTTOMS', 'bottom'],
    ];
    for (const [canonical, alias] of slotAliases) {
      const val = slotMap[canonical] ?? slotMap[alias];
      if (typeof val === 'string' && VALID_ID_RE.test(val.trim())) {
        slots[canonical] = val.trim();
      }
    }
  }

  const rawRec = body.recommendedSizes ?? body.recommended_sizes ?? existing?.recommended_sizes ?? {};
  const recommendedSizes: Record<string, string> = {};
  if (rawRec && typeof rawRec === 'object' && !Array.isArray(rawRec)) {
    for (const [k, v] of Object.entries(rawRec as Record<string, unknown>)) {
      const cleanK = k.trim().slice(0, 24);
      const cleanV = typeof v === 'string' ? v.trim().slice(0, 12) : '';
      if (cleanK && cleanV) recommendedSizes[cleanK] = cleanV;
    }
  }

  const nowIso = new Date().toISOString();

  return {
    ok: true,
    row: {
      id,
      code,
      name,
      subtitle: sanitizeShortText(body.subtitle ?? existing?.subtitle, 160),
      occasion: sanitizeShortText(body.occasion ?? existing?.occasion, 120),
      stylist_note: sanitizeShortText(
        body.stylistNote ?? body.stylist_note ?? existing?.stylist_note,
        500
      ),
      image,
      slots,
      recommended_sizes: recommendedSizes,
      status: rawStatus,
      created_by:
        typeof existing?.created_by === 'string' && existing.created_by
          ? existing.created_by
          : actorLabel,
      ...(existing ? { updated_at: nowIso } : { created_at: nowIso, updated_at: nowIso }),
    },
  };
}

export function createCatalogRouter(
  requireRootAdminAuth: ReturnType<typeof import('../middleware/auth.ts').createAuthMiddleware>['requireRootAdminAuth']
) {
  const router = Router();

  // Public published catalog read (enables immediate price refresh without Supabase)
  router.get('/catalog/clothes', async (_req, res) => {
    const items = await listClothesRepo();
    const published = items.filter(
      (row) => String(row.status ?? 'PUBLISHED').toUpperCase() === 'PUBLISHED'
    );
    res.json({ items: published });
  });

  // Root-Admin-only read (includes DRAFT/ARCHIVED)
  router.get('/admin/clothes', requireRootAdminAuth, async (_req, res) => {
    const items = await listClothesRepo();
    res.json({ items });
  });

  router.post('/admin/clothes', requireRootAdminAuth, async (req: AuthenticatedRequest, res) => {
    const caller = req.caller!;
    const body = (req.body ?? {}) as Record<string, unknown>;
    const requestedId = sanitizeShortText(body.id, 128);
    const id =
      requestedId ||
      `cloth-${sanitizeShortText(body.name, 32)
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || 'item'}-${Date.now().toString(36)}`;

    const existing = await findClothByIdRepo(id);
    if (existing) {
      res.status(409).json({ error: `A garment with ID "${id}" already exists.` });
      return;
    }

    const validated = validateAndBuildClothRow({
      id,
      body,
      actorLabel: caller.email || caller.uid,
      existing: null,
    });
    if (validated.ok === false) {
      res.status(400).json({ error: validated.error });
      return;
    }

    const saved = await saveClothRepo(validated.row, true);
    const syncedVariantStock = deriveVariantStockMap(
      (validated.row.color_variants as Array<Record<string, unknown>> | null) ?? null
    );
    await updateProductStockLevelRepo(id, {
      stock: Number(validated.row.stock ?? 0),
      ...(validated.row.size_stock
        ? { sizeStock: validated.row.size_stock as Record<string, number> }
        : {}),
      ...(syncedVariantStock ? { variantStock: syncedVariantStock } : {}),
    });
    resetExtraCatalogCacheForTests();

    await appendAuditRepo({
      action: 'CLOTH_SAVED',
      actorUid: caller.uid,
      actorLabel: caller.email || caller.uid,
      targetId: id,
      summary: `Created garment ${validated.row.name} (${validated.row.sku}) · stock ${validated.row.stock}`,
    });

    res.status(201).json({ item: saved });
  });

  router.patch('/admin/clothes/:id', requireRootAdminAuth, async (req: AuthenticatedRequest, res) => {
    const caller = req.caller!;
    const id = sanitizeShortText(req.params.id, 128);
    if (!VALID_ID_RE.test(id)) {
      res.status(400).json({ error: 'Invalid garment ID.' });
      return;
    }

    const existing = await findClothByIdRepo(id);
    if (!existing) {
      res.status(404).json({ error: 'Garment not found in catalog.' });
      return;
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const validated = validateAndBuildClothRow({
      id,
      body,
      actorLabel: caller.email || caller.uid,
      existing,
    });
    if (validated.ok === false) {
      res.status(400).json({ error: validated.error });
      return;
    }

    const saved = await saveClothRepo(validated.row, false);
    const syncedVariantStock = deriveVariantStockMap(
      (validated.row.color_variants as Array<Record<string, unknown>> | null) ?? null
    );
    await updateProductStockLevelRepo(id, {
      stock: Number(validated.row.stock ?? 0),
      ...(validated.row.size_stock
        ? { sizeStock: validated.row.size_stock as Record<string, number> }
        : {}),
      ...(syncedVariantStock ? { variantStock: syncedVariantStock } : {}),
    });
    resetExtraCatalogCacheForTests();

    await appendAuditRepo({
      action: 'CLOTH_SAVED',
      actorUid: caller.uid,
      actorLabel: caller.email || caller.uid,
      targetId: id,
      summary: `Updated garment ${validated.row.name} (${validated.row.sku})`,
    });

    res.json({ item: saved });
  });

  router.delete('/admin/clothes/:id', requireRootAdminAuth, async (req: AuthenticatedRequest, res) => {
    const caller = req.caller!;
    const id = sanitizeShortText(req.params.id, 128);
    if (!VALID_ID_RE.test(id)) {
      res.status(400).json({ error: 'Invalid garment ID.' });
      return;
    }

    const deleted = await deleteClothRepo(id);
    if (!deleted) {
      res.status(404).json({ error: 'Garment not found in catalog.' });
      return;
    }
    resetExtraCatalogCacheForTests();

    await appendAuditRepo({
      action: 'CLOTH_DELETED',
      actorUid: caller.uid,
      actorLabel: caller.email || caller.uid,
      targetId: id,
      summary: `Deleted catalog garment ${id}`,
    });

    res.json({ ok: true });
  });

  router.get('/admin/styled-fits', requireRootAdminAuth, async (_req, res) => {
    const items = await listStyledFitsRepo();
    res.json({ items });
  });

  router.post('/admin/styled-fits', requireRootAdminAuth, async (req: AuthenticatedRequest, res) => {
    const caller = req.caller!;
    const body = (req.body ?? {}) as Record<string, unknown>;
    const requestedId = sanitizeShortText(body.id, 128);
    const id =
      requestedId ||
      `fit-${sanitizeShortText(body.name, 32)
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || 'look'}-${Date.now().toString(36)}`;

    const existing = await findStyledFitByIdRepo(id);
    if (existing) {
      res.status(409).json({ error: `A styled fit with ID "${id}" already exists.` });
      return;
    }

    const validated = validateAndBuildStyledFitRow({
      id,
      body,
      actorLabel: caller.email || caller.uid,
      existing: null,
    });
    if (validated.ok === false) {
      res.status(400).json({ error: validated.error });
      return;
    }

    const saved = await saveStyledFitRepo(validated.row, true);
    await appendAuditRepo({
      action: 'STYLED_FIT_SAVED',
      actorUid: caller.uid,
      actorLabel: caller.email || caller.uid,
      targetId: id,
      summary: `Created styled fit ${validated.row.code} — ${validated.row.name}`,
    });

    res.status(201).json({ item: saved });
  });

  router.patch('/admin/styled-fits/:id', requireRootAdminAuth, async (req: AuthenticatedRequest, res) => {
    const caller = req.caller!;
    const id = sanitizeShortText(req.params.id, 128);
    if (!VALID_ID_RE.test(id)) {
      res.status(400).json({ error: 'Invalid styled fit ID.' });
      return;
    }

    const existing = await findStyledFitByIdRepo(id);
    if (!existing) {
      res.status(404).json({ error: 'Styled fit not found.' });
      return;
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const validated = validateAndBuildStyledFitRow({
      id,
      body,
      actorLabel: caller.email || caller.uid,
      existing,
    });
    if (validated.ok === false) {
      res.status(400).json({ error: validated.error });
      return;
    }

    const saved = await saveStyledFitRepo(validated.row, false);
    await appendAuditRepo({
      action: 'STYLED_FIT_SAVED',
      actorUid: caller.uid,
      actorLabel: caller.email || caller.uid,
      targetId: id,
      summary: `Updated styled fit ${validated.row.code} — ${validated.row.name}`,
    });

    res.json({ item: saved });
  });

  router.delete('/admin/styled-fits/:id', requireRootAdminAuth, async (req: AuthenticatedRequest, res) => {
    const caller = req.caller!;
    const id = sanitizeShortText(req.params.id, 128);
    if (!VALID_ID_RE.test(id)) {
      res.status(400).json({ error: 'Invalid styled fit ID.' });
      return;
    }

    const deleted = await deleteStyledFitRepo(id);
    if (!deleted) {
      res.status(404).json({ error: 'Styled fit not found.' });
      return;
    }

    await appendAuditRepo({
      action: 'STYLED_FIT_DELETED',
      actorUid: caller.uid,
      actorLabel: caller.email || caller.uid,
      targetId: id,
      summary: `Deleted styled fit ${id}`,
    });

    res.json({ ok: true });
  });

  return router;
}
