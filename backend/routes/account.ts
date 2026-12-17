import { Router } from 'express';
import type { AuthenticatedRequest } from '../middleware/auth.ts';
import {
  deleteSupabaseAuthUserAndUserData,
  syncSupabaseTeamClaims,
} from '../services/supabase.ts';
import {
  appendAuditLog,
  loadBackendState,
  saveBackendStateStrictly,
} from '../store.ts';

export function createAccountRouter(
  auth: ReturnType<typeof import('../middleware/auth.ts').createAuthMiddleware>
) {
  const router = Router();

  router.get('/auth/session', auth.attachOptionalAuth, async (req: AuthenticatedRequest, res) => {
    if (!req.caller) {
      res.json({ authenticated: false, user: null });
      return;
    }
    if (req.caller.isRootAdmin && req.caller.email) {
      const syncResult = await syncSupabaseTeamClaims({
        email: req.caller.email,
        uid: req.caller.uid,
        role: 'ROOT_ADMIN',
        status: 'ACTIVE',
        branchId: 'ALL',
        branchName: 'ALL BRANCHES',
      });
      if (!syncResult.ok) {
        console.warn('[account] Root admin claim sync warning:', syncResult.error);
      }
    }
    res.json({
      authenticated: true,
      user: req.caller,
    });
  });

  // Account & PII erasure endpoint: anonymizes finalized backend order PII, clears waitlist, and deletes Supabase Auth & user records
  router.delete(
    '/account/me',
    auth.requireStrictVerifiedAuth,
    async (req: AuthenticatedRequest, res) => {
      const caller = req.caller!;
      if (caller.isRootAdmin) {
        res.status(403).json({
          error:
            'The Primary Root Admin account cannot self-delete while governing active studios.',
        });
        return;
      }

      const state = loadBackendState();
      const activeOrders = state.orders.filter(
        (order) =>
          order.buyerUid === caller.uid &&
          order.status !== 'COMPLETED' &&
          order.status !== 'CANCELLED'
      );
      if (activeOrders.length > 0) {
        res.status(409).json({
          code: 'ACTIVE_ORDERS_PRESENT',
          activeOrderNumbers: activeOrders.map((o) => o.orderNumber),
          error:
            'Complete or cancel your active orders before deleting your account so in-flight shipments keep your contact and address details.',
        });
        return;
      }

      const now = Date.now();
      let scrubbedOrders = 0;

      state.orders = state.orders.map((order) => {
        if (order.buyerUid !== caller.uid) return order;
        if (order.status !== 'COMPLETED' && order.status !== 'CANCELLED') return order;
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

      state.waitlist = state.waitlist.filter((entry) => entry.userId !== caller.uid);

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
        summary: `User requested account deletion; anonymized ${scrubbedOrders} finalized order record(s) and pruned waitlist state.`,
      });
      await saveBackendStateStrictly(state);

      await deleteSupabaseAuthUserAndUserData(caller.uid);

      res.json({
        ok: true,
        scrubbedOrders,
        anonymizedOrders: scrubbedOrders,
        deletedAtMs: now,
      });
    }
  );

  return router;
}
