import express, { Router } from 'express';
import type { AuthenticatedRequest } from '../middleware/auth.ts';
import { appendAuditRepo } from '../services/repo.ts';
import { sanitizeShortText } from '../services/utils.ts';
import {
  resolveSafeUploadPath,
  saveUploadedImageFromDataUrl,
} from '../store.ts';

export function createUploadsRouter(
  requireAdminAuth: ReturnType<typeof import('../middleware/auth.ts').createAuthMiddleware>['requireAdminAuth']
) {
  const router = Router();

  // Only /api/uploads accepts up to 8 MB JSON base64 payloads; all other API routes cap at 100 KB.
  router.post(
    '/uploads',
    express.json({ limit: '8mb' }),
    requireAdminAuth,
    async (req: AuthenticatedRequest, res) => {
      const dataUrl = typeof req.body?.dataUrl === 'string' ? req.body.dataUrl : '';
      if (!dataUrl) {
        res.status(400).json({ error: 'Image dataUrl payload is required.' });
        return;
      }
      try {
        const uploaded = saveUploadedImageFromDataUrl(dataUrl);
        await appendAuditRepo({
          action: 'MEDIA_UPLOADED',
          actorUid: req.caller?.uid ?? 'admin',
          actorLabel: req.caller?.email || req.caller?.uid || 'admin',
          targetId: uploaded.filename,
          summary: `Uploaded ${uploaded.filename} (${Math.round(uploaded.bytes / 1024)} KB)`,
        });
        res.status(201).json(uploaded);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'UPLOAD_FAILED';
        res.status(400).json({
          error:
            msg === 'IMAGE_SIZE_OUT_OF_BOUNDS'
              ? 'Image must be non-empty and under 5 MB.'
              : msg === 'MAGIC_BYTES_MISMATCH'
                ? 'File contents do not match a valid PNG, JPEG, WEBP, or GIF image.'
                : 'Unsupported image format. Upload PNG, JPEG, WEBP, or GIF.',
        });
      }
    }
  );

  router.get('/uploads/:filename', (req, res) => {
    const filename = sanitizeShortText(req.params.filename, 128);
    const resolved = resolveSafeUploadPath(filename);
    if (!resolved) {
      res.status(404).json({ error: 'Image not found.' });
      return;
    }
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.sendFile(resolved);
  });

  return router;
}
