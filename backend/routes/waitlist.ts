import { Router } from 'express';
import type { AuthenticatedRequest } from '../middleware/auth.ts';
import {
  computeCallerTopCustomerMetrics,
  CURRENT_EXCLUSIVE_DROP_ID,
  DEFAULT_DROP_INVITE_TTL_HOURS,
  DEFAULT_DROP_MAX_UNITS,
  MAX_DROP_MAX_UNITS,
} from '../services/exclusive.ts';
import {
  appendAuditRepo,
  deleteWaitlistByUserIdRepo,
  findWaitlistByUserIdRepo,
  listOrdersRepo,
  listWaitlistRepo,
  upsertWaitlistEntryRepo,
} from '../services/repo.ts';
import { sanitizeShortText } from '../services/utils.ts';
import type { ServerWaitlistEntry } from '../store.ts';

const VALID_PREFERRED_CATEGORIES = new Set(['ALL', 'OUTERWEAR', 'TOPS', 'BOTTOMS']);
const VALID_WAITLIST_SIZES = new Set(['S', 'M', 'L', 'XL', '28', '30', '32', '34']);

function clampInviteTtlHours(raw: unknown): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return DEFAULT_DROP_INVITE_TTL_HOURS;
  return Math.max(1, Math.min(720, Math.round(n)));
}

function clampInviteMaxUnits(raw: unknown): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return DEFAULT_DROP_MAX_UNITS;
  return Math.max(1, Math.min(MAX_DROP_MAX_UNITS, Math.round(n)));
}

export function createWaitlistRouter(
  auth: ReturnType<typeof import('../middleware/auth.ts').createAuthMiddleware>
) {
  const router = Router();

  router.get('/waitlist/me', auth.requireStrictVerifiedAuth, async (req: AuthenticatedRequest, res) => {
    const caller = req.caller!;
    const [orders, entry] = await Promise.all([
      listOrdersRepo({ buyerUid: caller.uid }),
      findWaitlistByUserIdRepo(caller.uid),
    ]);
    const metrics = computeCallerTopCustomerMetrics(orders, caller.uid);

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
      const [orders, existing] = await Promise.all([
        listOrdersRepo({ buyerUid: caller.uid }),
        findWaitlistByUserIdRepo(caller.uid),
      ]);
      const metrics = computeCallerTopCustomerMetrics(orders, caller.uid);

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
      const keepInvited = existing?.status === 'INVITED';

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
        status: keepInvited ? 'INVITED' : 'WAITING',
        dropId: existing?.dropId ?? CURRENT_EXCLUSIVE_DROP_ID,
        ...(keepInvited && existing?.invitedAtMs ? { invitedAtMs: existing.invitedAtMs } : {}),
        ...(keepInvited && existing?.expiresAtMs ? { expiresAtMs: existing.expiresAtMs } : {}),
        maxUnits: keepInvited ? (existing?.maxUnits ?? DEFAULT_DROP_MAX_UNITS) : 0,
        unitsClaimed: existing?.unitsClaimed ?? 0,
        createdAtMs: existing?.createdAtMs ?? now,
        updatedAtMs: now,
      };

      await upsertWaitlistEntryRepo(entry);
      await appendAuditRepo({
        action: 'WAITLIST_JOINED',
        actorUid: caller.uid,
        actorLabel: caller.email || caller.phoneNumber || caller.uid,
        targetId: caller.uid,
        summary: `Joined ${entry.dropId || CURRENT_EXCLUSIVE_DROP_ID} waitlist (${entry.preferredCategory} · size ${entry.preferredSize})`,
      });

      res.status(existing ? 200 : 201).json({ entry });
    }
  );

  router.delete(
    '/waitlist/me',
    auth.requireStrictVerifiedAuth,
    async (req: AuthenticatedRequest, res) => {
      const caller = req.caller!;
      const removed = await deleteWaitlistByUserIdRepo(caller.uid);
      if (removed) {
        await appendAuditRepo({
          action: 'WAITLIST_LEFT',
          actorUid: caller.uid,
          actorLabel: caller.email || caller.phoneNumber || caller.uid,
          targetId: caller.uid,
          summary: `Removed ${CURRENT_EXCLUSIVE_DROP_ID} waitlist request`,
        });
      }
      res.json({ ok: true });
    }
  );

  router.get('/admin/waitlist', auth.requireAdminAuth, async (_req: AuthenticatedRequest, res) => {
    const entries = await listWaitlistRepo();
    res.json({ entries });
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

      const existing = await findWaitlistByUserIdRepo(userId);
      if (!existing) {
        res.status(404).json({ error: 'Waitlist entry not found.' });
        return;
      }

      const now = Date.now();
      const dropId =
        sanitizeShortText(req.body?.dropId, 32).toUpperCase() ||
        existing.dropId ||
        CURRENT_EXCLUSIVE_DROP_ID;

      let updated: ServerWaitlistEntry;
      if (nextStatus === 'INVITED') {
        const ttlHours = clampInviteTtlHours(req.body?.expiresInHours);
        const maxUnits = clampInviteMaxUnits(req.body?.maxUnits);
        updated = {
          ...existing,
          status: 'INVITED',
          dropId,
          invitedAtMs: existing.invitedAtMs ?? now,
          expiresAtMs: now + ttlHours * 60 * 60 * 1000,
          maxUnits,
          unitsClaimed: existing.unitsClaimed ?? 0,
          updatedAtMs: now,
        };
      } else {
        updated = {
          ...existing,
          status: 'WAITING',
          dropId,
          maxUnits: 0,
          unitsClaimed: existing.unitsClaimed ?? 0,
          updatedAtMs: now,
        };
        delete updated.invitedAtMs;
        delete updated.expiresAtMs;
      }

      await upsertWaitlistEntryRepo(updated);
      await appendAuditRepo({
        action: 'WAITLIST_STATUS_UPDATED',
        actorUid: caller.uid,
        actorLabel: caller.email || caller.uid,
        targetId: updated.userId,
        summary: `Set ${updated.customerName} waitlist status to ${nextStatus} (${dropId}${nextStatus === 'INVITED' ? `, ${updated.maxUnits} unit cap` : ''})`,
      });
      res.json({ entry: updated });
    }
  );

  router.post(
    '/admin/waitlist/invite-all',
    auth.requireAdminAuth,
    async (req: AuthenticatedRequest, res) => {
      const caller = req.caller!;
      const entries = await listWaitlistRepo();
      const now = Date.now();
      const dropId =
        sanitizeShortText(req.body?.dropId, 32).toUpperCase() || CURRENT_EXCLUSIVE_DROP_ID;
      const ttlHours = clampInviteTtlHours(req.body?.expiresInHours);
      const maxUnits = clampInviteMaxUnits(req.body?.maxUnits);
      const rawLimit = Number(req.body?.limit);
      const limit =
        Number.isFinite(rawLimit) && rawLimit > 0
          ? Math.min(500, Math.round(rawLimit))
          : entries.length;

      // Sort WAITING queue by lifetime spend desc, orders desc, then earliest join asc so Top-N is deterministic
      const waitingSorted = entries
        .filter((e) => e.status === 'WAITING')
        .sort((a, b) => {
          if (b.totalSpent !== a.totalSpent) return b.totalSpent - a.totalSpent;
          if (b.ordersCount !== a.ordersCount) return b.ordersCount - a.ordersCount;
          return a.createdAtMs - b.createdAtMs;
        })
        .slice(0, limit);

      const expiresAtMs = now + ttlHours * 60 * 60 * 1000;
      const updatedMap = new Map<string, ServerWaitlistEntry>();
      for (const candidate of waitingSorted) {
        const nextEntry: ServerWaitlistEntry = {
          ...candidate,
          status: 'INVITED',
          dropId,
          invitedAtMs: candidate.invitedAtMs ?? now,
          expiresAtMs,
          maxUnits,
          unitsClaimed: candidate.unitsClaimed ?? 0,
          updatedAtMs: now,
        };
        await upsertWaitlistEntryRepo(nextEntry);
        updatedMap.set(nextEntry.userId, nextEntry);
      }

      const invitedCount = updatedMap.size;
      if (invitedCount > 0) {
        await appendAuditRepo({
          action: 'WAITLIST_INVITE_ALL',
          actorUid: caller.uid,
          actorLabel: caller.email || caller.uid,
          targetId: 'waitlist',
          summary: `Invited ${invitedCount} Top Customer(s) to ${dropId} (${maxUnits} unit cap, ${ttlHours}h window)`,
        });
      }

      const merged = entries.map((e) => updatedMap.get(e.userId) ?? e);
      res.json({ invitedCount, entries: merged });
    }
  );

  return router;
}
