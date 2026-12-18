import { Router } from 'express';
import { DEFAULT_SHOP_LOCATIONS } from '../../shared/shops.ts';
import type { AuthenticatedRequest } from '../middleware/auth.ts';
import {
  appendAuditRepo,
  getResolvedShopsStateRepo,
  removeShopRepo,
  restoreDefaultShopsRepo,
  setActiveShopRepo,
  upsertShopRepo,
} from '../services/repo.ts';
import { sanitizeShortText } from '../services/utils.ts';
import type { ServerShopLandmark, ServerShopLocation } from '../store.ts';

export function createShopsRouter(
  requireRootAdminAuth: ReturnType<typeof import('../middleware/auth.ts').createAuthMiddleware>['requireRootAdminAuth']
) {
  const router = Router();

  router.get('/shops', async (_req, res) => {
    const resolved = await getResolvedShopsStateRepo();
    res.json({
      shops: resolved.shops,
      activeShopId: resolved.activeShopId,
      activeShop: resolved.activeShop,
      deletedDefaultIds: resolved.deletedDefaultIds,
    });
  });

  router.put('/shops/active', requireRootAdminAuth, async (req: AuthenticatedRequest, res) => {
    const caller = req.caller!;
    const requestedShopId = sanitizeShortText(req.body?.shopId, 80);
    if (!requestedShopId) {
      res.status(400).json({ error: 'Select a valid shopId.' });
      return;
    }

    const resolvedBefore = await getResolvedShopsStateRepo();
    const matched = resolvedBefore.shops.find((s) => s.id === requestedShopId);
    if (!matched) {
      res.status(404).json({ error: 'Selected shop location does not exist.' });
      return;
    }

    await setActiveShopRepo(matched.id);
    await appendAuditRepo({
      action: 'SHOP_LOCATION_SELECTED',
      actorUid: caller.uid,
      actorLabel: caller.email || caller.uid,
      targetId: matched.id,
      branchId: matched.id,
      summary: `Active shop switched to ${matched.name} (${matched.city}, ${matched.country})`,
    });

    const resolved = await getResolvedShopsStateRepo();
    res.json({
      shops: resolved.shops,
      activeShopId: resolved.activeShopId,
      activeShop: resolved.activeShop,
      deletedDefaultIds: resolved.deletedDefaultIds,
    });
  });

  router.post('/shops', requireRootAdminAuth, async (req: AuthenticatedRequest, res) => {
    const caller = req.caller!;
    const body = req.body ?? {};
    const name = sanitizeShortText(body.name, 80).toUpperCase();
    const city = sanitizeShortText(body.city, 64);
    const country = sanitizeShortText(body.country, 64);
    const address = sanitizeShortText(body.address, 140);
    const postalCode = sanitizeShortText(body.postalCode, 24);
    const phoneHint = sanitizeShortText(body.phoneHint, 32);
    const phoneDigits = phoneHint.replace(/\D/g, '').length;
    const isPlaceholderPostal = /^0+$/.test(postalCode.replace(/\s+/g, ''));
    const shortLabel =
      sanitizeShortText(body.shortLabel, 32).toUpperCase() ||
      `${city.toUpperCase().slice(0, 14)} STUDIO`;

    const coordsRaw = body.coordinates ?? {};
    const lat = Number(coordsRaw.lat);
    const lng = Number(coordsRaw.lng);

    if (
      name.length < 2 ||
      city.length < 2 ||
      country.length < 2 ||
      address.length < 3 ||
      postalCode.length < 2 ||
      isPlaceholderPostal ||
      phoneDigits < 6 ||
      !Number.isFinite(lat) ||
      !Number.isFinite(lng) ||
      lat < -85 ||
      lat > 85 ||
      lng < -180 ||
      lng > 180
    ) {
      res.status(400).json({
        error:
          'Provide studio name, street address, city, country, a valid postal code, a studio contact phone (6+ digits), and valid coordinates (lat -85..85, lng -180..180).',
      });
      return;
    }

    const rawId = sanitizeShortText(body.id, 64)
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/^-|-$/g, '');
    const slugBase = `${city}-${name}`
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 32);
    const id = rawId || `shop-${slugBase || 'studio'}-${Date.now().toString(36)}`;

    const rawLandmarks: unknown[] = Array.isArray(body.landmarks) ? body.landmarks : [];
    const landmarks: ServerShopLandmark[] = rawLandmarks
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
      .slice(0, 10)
      .map((item, idx) => {
        const lmCoords =
          item.coordinates && typeof item.coordinates === 'object'
            ? (item.coordinates as Record<string, unknown>)
            : {};
        const lmLng = Number(lmCoords.lng);
        const lmLat = Number(lmCoords.lat);
        if (!Number.isFinite(lmLng) || !Number.isFinite(lmLat)) return null;
        const lmLabel = sanitizeShortText(item.label, 32).toUpperCase();
        const lmArea = sanitizeShortText(item.area, 64);
        if (!lmLabel || !lmArea) return null;
        return {
          id: sanitizeShortText(item.id, 40) || `lm-${idx + 1}`,
          label: lmLabel,
          area: lmArea,
          postalCode: sanitizeShortText(item.postalCode, 20) || postalCode,
          coordinates: {
            lng: Math.round(lmLng * 10000) / 10000,
            lat: Math.round(lmLat * 10000) / 10000,
          },
        };
      })
      .filter((item): item is ServerShopLandmark => item !== null);

    const resolvedBefore = await getResolvedShopsStateRepo();
    const existingCustom = resolvedBefore.customShops.find((s) => s.id === id);
    const isBuiltIn = DEFAULT_SHOP_LOCATIONS.some((b) => b.id === id);
    const now = Date.now();

    const savedShop: ServerShopLocation = {
      id,
      name,
      shortLabel,
      address,
      city,
      country,
      postalCode,
      phoneHint,
      coordinates: {
        lng: Math.round(lng * 10000) / 10000,
        lat: Math.round(lat * 10000) / 10000,
      },
      landmarks,
      isCustom: !isBuiltIn,
      createdAtMs: existingCustom?.createdAtMs ?? now,
      updatedAtMs: now,
    };

    await upsertShopRepo(savedShop, body.setActive === true);
    await appendAuditRepo({
      action: 'SHOP_LOCATION_SAVED',
      actorUid: caller.uid,
      actorLabel: caller.email || caller.uid,
      targetId: savedShop.id,
      summary: `${savedShop.name} (${savedShop.city}, ${savedShop.country})${body.setActive ? ' saved & activated' : ' saved'}`,
    });

    const resolved = await getResolvedShopsStateRepo();
    res.status(existingCustom ? 200 : 201).json({
      shop: savedShop,
      shops: resolved.shops,
      activeShopId: resolved.activeShopId,
      activeShop: resolved.activeShop,
      deletedDefaultIds: resolved.deletedDefaultIds,
    });
  });

  router.post('/shops/restore', requireRootAdminAuth, async (req: AuthenticatedRequest, res) => {
    const restoredCount = await restoreDefaultShopsRepo();
    if (restoredCount > 0) {
      await appendAuditRepo({
        action: 'SHOP_LOCATION_RESTORED',
        actorUid: req.caller!.uid,
        actorLabel: req.caller!.email || req.caller!.uid,
        targetId: 'default-shops',
        summary: `Restored ${restoredCount} preset studio location${restoredCount === 1 ? '' : 's'}`,
      });
    }

    const resolved = await getResolvedShopsStateRepo();
    res.json({
      ok: true,
      restoredCount,
      shops: resolved.shops,
      activeShopId: resolved.activeShopId,
      activeShop: resolved.activeShop,
      deletedDefaultIds: resolved.deletedDefaultIds,
    });
  });

  router.delete('/shops/:id', requireRootAdminAuth, async (req: AuthenticatedRequest, res) => {
    const id = sanitizeShortText(req.params.id, 80);
    if (!id) {
      res.status(400).json({ error: 'Invalid shop location ID.' });
      return;
    }

    const outcome = await removeShopRepo(id);
    if (outcome.ok === false) {
      if (outcome.code === 'CANNOT_REMOVE_LAST_SHOP') {
        res.status(400).json({
          error: 'At least one active shop location must remain on the storefront.',
        });
        return;
      }
      res.status(404).json({ error: 'Shop location not found.' });
      return;
    }

    await appendAuditRepo({
      action: 'SHOP_LOCATION_DELETED',
      actorUid: req.caller!.uid,
      actorLabel: req.caller!.email || req.caller!.uid,
      targetId: id,
      summary: `Removed shop location ${outcome.removedShop.name} (${outcome.removedShop.city})`,
    });

    const resolved = await getResolvedShopsStateRepo();
    res.json({
      ok: true,
      shops: resolved.shops,
      activeShopId: resolved.activeShopId,
      activeShop: resolved.activeShop,
      deletedDefaultIds: resolved.deletedDefaultIds,
    });
  });

  return router;
}
