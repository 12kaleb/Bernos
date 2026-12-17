import { Router } from 'express';
import type { AuthenticatedRequest } from '../middleware/auth.ts';
import { computeCallerTopCustomerMetrics } from '../services/exclusive.ts';
import { sanitizeShortText } from '../services/utils.ts';
import {
  appendAuditLog,
  loadBackendState,
  saveBackendStateStrictly,
  type ServerWaitlistEntry,
} from '../store.ts';

const VALID_PREFERRED_CATEGORIES = new Set(['ALL', 'OUTERWEAR', 'TOPS', 'BOTTOMS']);
const VALID_WAITLIST_SIZES = new Set(['S', 'M', 'L', 'XL', '28', '30', '32', '34']);

export function createWaitlistRouter(
  auth: ReturnType<typeof import('../middleware/auth.ts').createAuthMiddleware>
) {
  const router = Router();

  router.get('/waitlist/me', auth.requireStrictVerifiedAuth, (req: AuthenticatedRequest, res) => {
    const caller = req.caller!;
    const state = loadBackendState();
    const metrics = computeCallerTopCustomerMetrics(state.orders, caller.uid);
    const entry = state.waitlist.find((item) => item.userId === caller.uid) ?? null;

    res.json({
      eligibility: {
        isEligible: metrics.isEligible,
        ordersCount: metrics.ordersCount,
        totalSpent: metrics.totalSpent,
        totalUnitsBought: metrics.totalUnitsBought,
        proofOrderIds: metrics.proofOrderIds,
      },
      entry,
    });
  });

  router.post(
    '/waitlist/join',
    auth.requireStrictVerifiedAuth,
    async (req: AuthenticatedRequest, res) => {
      const caller = req.caller!;
      const state = loadBackendState();
      const metrics = computeCallerTopCustomerMetrics(state.orders, caller.uid);

      if (!metrics.isEligible) {
        res.status(403).json({
          error:
            'Top Customer verification required: complete & pay for 2 orders, spend $300+, or buy 4 pieces first.',
        });
        return;
      }

      const rawCat = sanitizeShortText(req.body?.preferredCategory, 20).toUpperCase();
      const preferredCategory = (
        VALID_PREFERRED_CATEGORIES.has(rawCat) ? rawCat : 'ALL'
      ) as ServerWaitlistEntry['preferredCategory'];
      const rawSize = sanitizeShortText(req.body?.preferredSize, 12);
      const preferredSize = VALID_WAITLIST_SIZES.has(rawSize) ? rawSize : 'L';
      const customerName =
        sanitizeShortText(req.body?.customerName, 80) ||
        (caller.email ? caller.email.split('@')[0] : 'BERNOS MEMBER') ||
        'BERNOS MEMBER';
      const email = (
        sanitizeShortText(req.body?.email, 120) ||
        caller.email ||
        `${caller.uid}@phone.bernos.studio`
      ).toLowerCase();

      const now = Date.now();
      const existingIdx = state.waitlist.findIndex((item) => item.userId === caller.uid);
      const existing = existingIdx >= 0 ? state.waitlist[existingIdx]! : undefined;

      const entry: ServerWaitlistEntry = {
        id: caller.uid,
        userId: caller.uid,
        customerName,
        email,
        preferredCategory,
        preferredSize,
        ordersCount: metrics.ordersCount,
        totalSpent: metrics.totalSpent,
        totalUnitsBought: metrics.totalUnitsBought,
        proofOrderIds: metrics.proofOrderIds,
        status: existing?.status === 'INVITED' ? 'INVITED' : 'WAITING',
        createdAtMs: existing?.createdAtMs ?? now,
        updatedAtMs: now,
      };

      if (existingIdx >= 0) {
        state.waitlist[existingIdx] = entry;
      } else {
        state.waitlist.unshift(entry);
      }

      appendAuditLog(state, {
        action: 'WAITLIST_JOINED',
        actorUid: caller.uid,
        actorLabel: caller.email || caller.phoneNumber || caller.uid,
        targetId: caller.uid,
        summary: `Joined Drop 002 waitlist (${entry.preferredCategory} · size ${entry.preferredSize})`,
      });
      await saveBackendStateStrictly(state);

      res.status(existingIdx >= 0 ? 200 : 201).json({ entry });
    }
  );

  router.delete(
    '/waitlist/me',
    auth.requireStrictVerifiedAuth,
    async (req: AuthenticatedRequest, res) => {
      const caller = req.caller!;
      const state = loadBackendState();
      const prevLen = state.waitlist.length;
      state.waitlist = state.waitlist.filter((item) => item.userId !== caller.uid);
      if (state.waitlist.length !== prevLen) {
        appendAuditLog(state, {
          action: 'WAITLIST_LEFT',
          actorUid: caller.uid,
          actorLabel: caller.email || caller.phoneNumber || caller.uid,
          targetId: caller.uid,
          summary: 'Removed Drop 002 waitlist request',
        });
        await saveBackendStateStrictly(state);
      }
      res.json({ ok: true });
    }
  );

  router.get('/admin/waitlist', auth.requireAdminAuth, (_req: AuthenticatedRequest, res) => {
    const state = loadBackendState();
    res.json({ entries: state.waitlist });
  });

  router.patch(
    '/admin/waitlist/:userId',
    auth.requireAdminAuth,
    async (req: AuthenticatedRequest, res) => {
      const caller = req.caller!;
      const userId = sanitizeShortText(req.params.userId, 128);
      const nextStatus =
        req.body?.status === 'INVITED'
          ? 'INVITED'
          : req.body?.status === 'WAITING'
            ? 'WAITING'
            : null;
      if (!userId || !nextStatus) {
        res.status(400).json({ error: 'Invalid waitlist userId or status.' });
        return;
      }
      const state = loadBackendState();
      const idx = state.waitlist.findIndex(
        (item) => item.userId === userId || item.id === userId
      );
      if (idx < 0) {
        res.status(404).json({ error: 'Waitlist entry not found.' });
        return;
      }
      const updated: ServerWaitlistEntry = {
        ...state.waitlist[idx]!,
        status: nextStatus,
        updatedAtMs: Date.now(),
      };
      state.waitlist[idx] = updated;
      appendAuditLog(state, {
        action: 'WAITLIST_STATUS_UPDATED',
        actorUid: caller.uid,
        actorLabel: caller.email || caller.uid,
        targetId: updated.userId,
        summary: `Set ${updated.customerName} waitlist status to ${nextStatus}`,
      });
      await saveBackendStateStrictly(state);
      res.json({ entry: updated });
    }
  );

  router.post(
    '/admin/waitlist/invite-all',
    auth.requireAdminAuth,
    async (req: AuthenticatedRequest, res) => {
      const caller = req.caller!;
      const state = loadBackendState();
      const now = Date.now();
      let invitedCount = 0;
      state.waitlist = state.waitlist.map((entry) => {
        if (entry.status !== 'WAITING') return entry;
        invitedCount += 1;
        return {
          ...entry,
          status: 'INVITED',
          updatedAtMs: now,
        };
      });
      if (invitedCount > 0) {
        appendAuditLog(state, {
          action: 'WAITLIST_INVITE_ALL',
          actorUid: caller.uid,
          actorLabel: caller.email || caller.uid,
          targetId: 'waitlist',
          summary: `Invited ${invitedCount} waiting Top Customer(s) to Drop 002`,
        });
        await saveBackendStateStrictly(state);
      }
      res.json({ invitedCount, entries: state.waitlist });
    }
  );

  return router;
}
