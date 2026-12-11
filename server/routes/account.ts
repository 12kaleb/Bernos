import { Router } from 'express';
import type { AuthenticatedRequest } from '../middleware/auth.ts';
import { appendAuditLog, loadBackendState, saveBackendState } from '../store.ts';

export function createAccountRouter(auth: ReturnType<typeof import('../middleware/auth.ts').createAuthMiddleware>) {
  const router = Router();

  router.get('/auth/session', auth.attachOptionalAuth, (req: AuthenticatedRequest, res) => {
    if (!req.caller) {
      res.json({ authenticated: false, user: null });
      return;
    }
    res.json({
      authenticated: true,
      user: req.caller,
    });
  });

  // Account & PII erasure endpoint: anonymizes backend order PII & map coordinates for the caller
  router.delete('/account/me', auth.requireVerifiedAuth, (req: AuthenticatedRequest, res) => {
    const caller = req.caller!;
    if (caller.isRootAdmin) {
      res.status(403).json({
        error: 'The Primary Root Admin account cannot self-delete while governing active studios.',
      });
      return;
    }

    const state = loadBackendState();
    const now = Date.now();
    let scrubbedOrders = 0;

    state.orders = state.orders.map((order) => {
      if (order.buyerUid !== caller.uid) return order;
      scrubbedOrders += 1;
      const next = { ...order };
      next.buyerUid = 'deleted-user';
      next.customerName = 'Deleted Customer';
      next.email = 'deleted@redacted.local';
      delete next.customerPhone;
      next.shippingAddress = 'Redacted upon account deletion';
      delete next.deliveryNote;
      delete next.deliveryCoordinates;
      next.updatedAtMs = now;
      return next;
    });

    if (caller.email) {
      const normalized = caller.email.toLowerCase();
      state.teamAccess = state.teamAccess.filter(
        (entry) => entry.email.toLowerCase() !== normalized
      );
      state.teamInvites = state.teamInvites.map((inv) =>
        inv.email.toLowerCase() === normalized && !inv.revokedAtMs
          ? { ...inv, revokedAtMs: now }
          : inv
      );
    }

    appendAuditLog(state, {
      action: 'ACCOUNT_DELETED',
      actorUid: 'deleted-user',
      actorLabel: 'self-service-erasure',
      targetId: caller.uid,
      summary: `User requested account deletion; anonymized ${scrubbedOrders} backend order record(s).`,
    });
    saveBackendState(state);

    res.json({
      ok: true,
      scrubbedOrders,
      deletedAtMs: now,
    });
  });

  return router;
}
