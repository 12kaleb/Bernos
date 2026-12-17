import { Router } from 'express';
import type { AuthenticatedRequest } from '../middleware/auth.ts';
import { isValidSafeUrlOrAsset, sanitizeShortText } from '../services/utils.ts';
import {
  appendAuditLog,
  loadBackendState,
  saveBackendStateStrictly,
  type ServerLookbookFrame,
} from '../store.ts';

export function createLookbookRouter(
  requireRootAdminAuth: ReturnType<typeof import('../middleware/auth.ts').createAuthMiddleware>['requireRootAdminAuth']
) {
  const router = Router();

  router.get('/lookbook', (_req, res) => {
    const state = loadBackendState();
    res.json({
      frames: state.lookbook,
      deletedDefaultIds: state.deletedDefaultLookbookIds,
    });
  });

  router.post('/lookbook', requireRootAdminAuth, async (req: AuthenticatedRequest, res) => {
    const id =
      sanitizeShortText(req.body?.id, 80).replace(/[^a-zA-Z0-9_-]/g, '-') ||
      `look-${Date.now()}`;
    const number = sanitizeShortText(req.body?.number, 24).toUpperCase();
    const title = sanitizeShortText(req.body?.title, 80).toUpperCase();
    const location = sanitizeShortText(req.body?.location, 80).toUpperCase();
    const image = sanitizeShortText(req.body?.image, 500);
    const alt = sanitizeShortText(req.body?.alt, 200) || `${title} studio lookbook`;
    const caption = sanitizeShortText(req.body?.caption, 320);
    const featuredProductIds = Array.isArray(req.body?.featuredProductIds)
      ? req.body.featuredProductIds
          .filter((item: unknown): item is string => typeof item === 'string' && item.trim().length > 0)
          .slice(0, 6)
      : [];

    if (!number || !title || !location || !caption || !isValidSafeUrlOrAsset(image)) {
      res.status(400).json({
        error:
          'Provide look number, title, location, caption, and an HTTPS or uploaded lookbook image path.',
      });
      return;
    }

    const state = loadBackendState();
    const existingIndex = state.lookbook.findIndex((item) => item.id === id);
    const now = Date.now();
    const nextFrame: ServerLookbookFrame = {
      id,
      number,
      title,
      location,
      image,
      alt,
      caption,
      featuredProductIds,
      createdBy: req.caller?.uid ?? 'team',
      createdAtMs: existingIndex >= 0 ? (state.lookbook[existingIndex]?.createdAtMs ?? now) : now,
      updatedAtMs: now,
    };

    if (existingIndex >= 0) {
      state.lookbook[existingIndex] = nextFrame;
    } else {
      state.lookbook.unshift(nextFrame);
    }
    state.deletedDefaultLookbookIds = state.deletedDefaultLookbookIds.filter(
      (deletedId) => deletedId !== id
    );

    appendAuditLog(state, {
      action: 'LOOKBOOK_SAVED',
      actorUid: req.caller?.uid ?? 'team',
      actorLabel: req.caller?.email || req.caller?.uid || 'team',
      targetId: nextFrame.id,
      summary: `${nextFrame.number} — ${nextFrame.title} saved`,
    });
    await saveBackendStateStrictly(state);
    res.status(existingIndex >= 0 ? 200 : 201).json({ frame: nextFrame });
  });

  router.delete('/lookbook/:id', requireRootAdminAuth, async (req: AuthenticatedRequest, res) => {
    const id = sanitizeShortText(req.params.id, 80);
    if (!id) {
      res.status(400).json({ error: 'Invalid lookbook frame ID.' });
      return;
    }
    const state = loadBackendState();
    const prevLen = state.lookbook.length;
    state.lookbook = state.lookbook.filter((frame) => frame.id !== id);
    if (prevLen === state.lookbook.length && !state.deletedDefaultLookbookIds.includes(id)) {
      state.deletedDefaultLookbookIds.push(id);
    }
    appendAuditLog(state, {
      action: 'LOOKBOOK_DELETED',
      actorUid: req.caller?.uid ?? 'team',
      actorLabel: req.caller?.email || req.caller?.uid || 'team',
      targetId: id,
      summary: `Removed lookbook frame ${id}`,
    });
    await saveBackendStateStrictly(state);
    res.json({ ok: true });
  });

  return router;
}
