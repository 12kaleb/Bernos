import { Router } from 'express';
import type { AuthenticatedRequest } from '../middleware/auth.ts';
import {
  anonymizeUserDataOnAccountDeleteRepo,
  appendAuditRepo,
  listActiveOrdersForUserRepo,
} from '../services/repo.ts';
import {
  deleteSupabaseAuthUserAndUserData,
  syncSupabaseTeamClaims,
} from '../services/supabase.ts';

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

      const activeOrders = await listActiveOrdersForUserRepo(caller.uid);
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
      const scrubbedOrders = await anonymizeUserDataOnAccountDeleteRepo(
        caller.uid,
        caller.email,
        now
      );

      await appendAuditRepo({
        action: 'ACCOUNT_DELETED',
        actorUid: 'deleted-user',
        actorLabel: 'self-service-erasure',
        targetId: caller.uid,
        summary: `User requested account deletion; anonymized ${scrubbedOrders} finalized order record(s) and pruned waitlist state.`,
      });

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
