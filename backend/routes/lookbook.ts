import { Router } from 'express';
import type { AuthenticatedRequest } from '../middleware/auth.ts';
import {
  appendAuditRepo,
  deleteLookbookFrameRepo,
  findLookbookFrameByIdRepo,
  getLookbookRepo,
  saveLookbookFrameRepo,
} from '../services/repo.ts';
import { isValidSafeUrlOrAsset, sanitizeShortText } from '../services/utils.ts';
import type { ServerLookbookFrame } from '../store.ts';

export function createLookbookRouter(
  requireRootAdminAuth: ReturnType<typeof import('../middleware/auth.ts').createAuthMiddleware>['requireRootAdminAuth']
) {
  const router = Router();

  router.get('/lookbook', async (_req, res) => {
    const data = await getLookbookRepo();
    res.json(data);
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

    const existing = await findLookbookFrameByIdRepo(id);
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
      createdAtMs: existing?.createdAtMs ?? now,
      updatedAtMs: now,
    };

    await saveLookbookFrameRepo(nextFrame);
    await appendAuditRepo({
      action: 'LOOKBOOK_SAVED',
      actorUid: req.caller?.uid ?? 'team',
      actorLabel: req.caller?.email || req.caller?.uid || 'team',
      targetId: nextFrame.id,
      summary: `${nextFrame.number} — ${nextFrame.title} saved`,
    });

    res.status(existing ? 200 : 201).json({ frame: nextFrame });
  });

  router.delete('/lookbook/:id', requireRootAdminAuth, async (req: AuthenticatedRequest, res) => {
    const id = sanitizeShortText(req.params.id, 80);
    if (!id) {
      res.status(400).json({ error: 'Invalid lookbook frame ID.' });
      return;
    }

    await deleteLookbookFrameRepo(id);
    await appendAuditRepo({
      action: 'LOOKBOOK_DELETED',
      actorUid: req.caller?.uid ?? 'team',
      actorLabel: req.caller?.email || req.caller?.uid || 'team',
      targetId: id,
      summary: `Removed lookbook frame ${id}`,
    });

    res.json({ ok: true });
  });

  return router;
}
