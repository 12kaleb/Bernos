import crypto from 'crypto';
import { Router, type RequestHandler } from 'express';
import {
  resolveRootAdminEmailForRequest,
  type AuthenticatedRequest,
} from '../middleware/auth.ts';
import { sendTeamInviteEmail } from '../services/email.ts';
import {
  appendAuditRepo,
  deleteTeamMemberRepo,
  findTeamInviteByTokenHashRepo,
  findTeamMemberByEmailRepo,
  getResolvedShopsStateRepo,
  listTeamInvitesRepo,
  listTeamMembersRepo,
  resolveBranchInfoRepo,
  revokePendingTeamInvitesForEmailRepo,
  upsertTeamInviteRepo,
  upsertTeamMemberRepo,
} from '../services/repo.ts';
import { getCallerBranchId, sanitizeBranchId } from '../services/shops.ts';
import { syncSupabaseTeamClaims } from '../services/supabase.ts';
import { resolvePublicOrigin, sanitizeShortText } from '../services/utils.ts';
import {
  DEFAULT_BACKEND_SHOP_ID,
  type ServerTeamAccessEntry,
  type ServerTeamInviteRecord,
} from '../store.ts';

const TEAM_INVITE_TTL_MS = 72 * 60 * 60 * 1000;
const SIMPLE_EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function hashInviteToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

type TeamInviteLifecycleStatus = 'PENDING' | 'CONSUMED' | 'EXPIRED' | 'REVOKED';

function computeInviteLifecycleStatus(
  invite: ServerTeamInviteRecord,
  now = Date.now()
): TeamInviteLifecycleStatus {
  if (invite.consumedAtMs) return 'CONSUMED';
  if (invite.revokedAtMs) return 'REVOKED';
  if (now > invite.expiresAtMs) return 'EXPIRED';
  return 'PENDING';
}

function toSanitizedInviteSummary(invite: ServerTeamInviteRecord, now = Date.now()) {
  return {
    id: invite.id,
    email: invite.email,
    name: invite.name,
    role: invite.role,
    branchId: invite.branchId || DEFAULT_BACKEND_SHOP_ID,
    branchName: invite.branchName,
    createdByEmail: invite.createdByEmail,
    createdAtMs: invite.createdAtMs,
    expiresAtMs: invite.expiresAtMs,
    consumedAtMs: invite.consumedAtMs,
    revokedAtMs: invite.revokedAtMs,
    emailDeliveryStatus: invite.emailDeliveryStatus,
    emailDeliveryNote: invite.emailDeliveryNote,
    status: computeInviteLifecycleStatus(invite, now),
  };
}

export function createTeamRouter(params: {
  auth: ReturnType<typeof import('../middleware/auth.ts').createAuthMiddleware>;
  inviteActionLimiter: RequestHandler;
  rootAdminEmail?: string | null;
  disableEmailSend?: boolean;
}) {
  const { auth, inviteActionLimiter, rootAdminEmail, disableEmailSend } = params;
  const router = Router();

  router.get('/team/members', auth.requireAdminAuth, async (req: AuthenticatedRequest, res) => {
    const caller = req.caller!;
    const allMembers = await listTeamMembersRepo();
    const callerBranchId = getCallerBranchId(caller);
    const requestedBranch = sanitizeBranchId(req.query.branchId);

    const members = allMembers.filter((member) => {
      const memberBranch = sanitizeBranchId(member.branchId) || DEFAULT_BACKEND_SHOP_ID;
      if (caller.isRootAdmin) {
        if (requestedBranch && requestedBranch !== 'all') {
          return memberBranch === requestedBranch;
        }
        return true;
      }
      return memberBranch === callerBranchId;
    });

    res.json({ members });
  });

  router.post('/team/members', auth.requireAdminAuth, async (req: AuthenticatedRequest, res) => {
    const caller = req.caller!;
    const email = sanitizeShortText(req.body?.email, 120).toLowerCase();
    const name = sanitizeShortText(req.body?.name, 80);
    const requestedRole: 'ADMIN' | 'TEAM' = req.body?.role === 'ADMIN' ? 'ADMIN' : 'TEAM';
    const status: 'ACTIVE' | 'PAUSED' = req.body?.status === 'PAUSED' ? 'PAUSED' : 'ACTIVE';

    if (!email || !SIMPLE_EMAIL_PATTERN.test(email)) {
      res.status(400).json({ error: 'Provide a valid email address.' });
      return;
    }

    const configuredRoot = resolveRootAdminEmailForRequest(rootAdminEmail);
    if (configuredRoot && email === configuredRoot) {
      res.status(400).json({ error: `${configuredRoot} is already the primary Root Admin.` });
      return;
    }

    const callerBranchId = getCallerBranchId(caller);
    const requestedBranch = sanitizeBranchId(req.body?.branchId);

    if (!caller.isRootAdmin) {
      if (requestedRole === 'ADMIN') {
        res.status(403).json({
          error: 'Only the primary Root Admin can add or promote Branch Admins.',
        });
        return;
      }
      if (requestedBranch && requestedBranch !== callerBranchId) {
        res.status(403).json({
          error: 'Branch Admins can only add staff within their own assigned branch.',
        });
        return;
      }
    }

    const existingMember = await findTeamMemberByEmailRepo(email);
    if (existingMember) {
      res.status(409).json({
        error: 'A staff member with that email already exists. Use PATCH to update their role or status.',
      });
      return;
    }

    const shopsResolved = caller.isRootAdmin && !requestedBranch
      ? await getResolvedShopsStateRepo()
      : null;
    const branchInfo = await resolveBranchInfoRepo(
      caller.isRootAdmin ? requestedBranch || shopsResolved?.activeShopId : callerBranchId
    );
    const member: ServerTeamAccessEntry = {
      email,
      ...(name ? { name } : {}),
      role: caller.isRootAdmin ? requestedRole : 'TEAM',
      status,
      branchId: branchInfo.branchId,
      branchName: branchInfo.branchName,
      updatedAtMs: Date.now(),
    };

    const syncResult = await syncSupabaseTeamClaims({
      email,
      role: member.role,
      status: member.status,
      branchId: member.branchId,
      branchName: member.branchName,
      revokeSessions: true,
    });
    if (!syncResult.ok) {
      res.status(502).json({
        code: 'AUTH_CLAIM_SYNC_FAILED',
        error: `Could not synchronize Supabase Auth role claims for ${email}: ${syncResult.error}`,
      });
      return;
    }

    try {
      await upsertTeamMemberRepo(member);
    } catch (err) {
      if (syncResult.userFound) {
        await syncSupabaseTeamClaims({
          email,
          uid: syncResult.uid,
          role: null,
          status: 'REMOVED',
          revokeSessions: true,
        }).catch(() => {});
      }
      throw err;
    }
    await appendAuditRepo({
      action: 'TEAM_MEMBER_ADDED',
      actorUid: caller.uid,
      actorLabel: caller.email || caller.uid,
      targetId: email,
      branchId: branchInfo.branchId,
      summary: `Added ${member.role} staff member ${email} to ${branchInfo.branchName}`,
    });

    res.status(201).json({ member });
  });

  router.patch('/team/members/:email', auth.requireAdminAuth, async (req: AuthenticatedRequest, res) => {
    const caller = req.caller!;
    const email = sanitizeShortText(req.params.email, 120).toLowerCase();
    const configuredRoot = resolveRootAdminEmailForRequest(rootAdminEmail);

    if (!email || !SIMPLE_EMAIL_PATTERN.test(email)) {
      res.status(400).json({ error: 'Invalid team email address.' });
      return;
    }
    if (configuredRoot && email === configuredRoot) {
      res.status(403).json({ error: 'The primary Root Admin cannot be modified or paused.' });
      return;
    }
    if (caller.email && email === caller.email) {
      res.status(403).json({ error: 'You cannot modify or pause your own staff role or status.' });
      return;
    }

    const existing = await findTeamMemberByEmailRepo(email);
    if (!existing) {
      res.status(404).json({ error: 'Team member not found.' });
      return;
    }

    const callerBranchId = getCallerBranchId(caller);
    const existingBranch = sanitizeBranchId(existing.branchId) || DEFAULT_BACKEND_SHOP_ID;

    if (!caller.isRootAdmin) {
      if (existing.role === 'ADMIN' || existingBranch !== callerBranchId) {
        res.status(403).json({
          error: 'Branch Admins cannot modify Branch Admins or staff in another branch.',
        });
        return;
      }
      if (req.body?.role === 'ADMIN') {
        res.status(403).json({ error: 'Only the Root Admin can grant Branch Admin role.' });
        return;
      }
      const reqBranch = sanitizeBranchId(req.body?.branchId);
      if (reqBranch && reqBranch !== callerBranchId) {
        res.status(403).json({ error: 'Branch Admins cannot reassign staff to another branch.' });
        return;
      }
    }

    const nextRole: 'ADMIN' | 'TEAM' =
      caller.isRootAdmin && (req.body?.role === 'ADMIN' || req.body?.role === 'TEAM')
        ? req.body.role
        : existing.role;
    const nextStatus: 'ACTIVE' | 'PAUSED' =
      req.body?.status === 'PAUSED' || req.body?.status === 'ACTIVE'
        ? req.body.status
        : existing.status;
    const nextName =
      typeof req.body?.name === 'string' && req.body.name.trim()
        ? sanitizeShortText(req.body.name, 80)
        : existing.name;
    const branchInfo = await resolveBranchInfoRepo(
      caller.isRootAdmin && req.body?.branchId ? req.body.branchId : existingBranch
    );

    const updated: ServerTeamAccessEntry = {
      email: existing.email,
      ...(nextName ? { name: nextName } : {}),
      role: nextRole,
      status: nextStatus,
      branchId: branchInfo.branchId,
      branchName: branchInfo.branchName,
      updatedAtMs: Date.now(),
    };

    const roleOrScopeChanged =
      updated.role !== existing.role ||
      updated.status !== existing.status ||
      (updated.branchId || '') !== (existing.branchId || '');

    const syncResult = await syncSupabaseTeamClaims({
      email: updated.email,
      role: updated.role,
      status: updated.status,
      branchId: updated.branchId,
      branchName: updated.branchName,
      revokeSessions: roleOrScopeChanged || updated.status === 'PAUSED',
    });
    if (!syncResult.ok) {
      res.status(502).json({
        code: 'AUTH_CLAIM_SYNC_FAILED',
        error: `Could not synchronize Supabase Auth claims/sessions for ${email}: ${syncResult.error}`,
      });
      return;
    }

    try {
      await upsertTeamMemberRepo(updated);
    } catch (err) {
      if (syncResult.userFound) {
        await syncSupabaseTeamClaims({
          email: existing.email,
          uid: syncResult.uid,
          role: existing.role,
          status: existing.status,
          branchId: existing.branchId,
          branchName: existing.branchName,
          revokeSessions: true,
        }).catch(() => {});
      }
      throw err;
    }
    if (roleOrScopeChanged) {
      await revokePendingTeamInvitesForEmailRepo(email, updated.updatedAtMs ?? Date.now());
    }
    await appendAuditRepo({
      action: 'TEAM_MEMBER_UPDATED',
      actorUid: caller.uid,
      actorLabel: caller.email || caller.uid,
      targetId: email,
      branchId: branchInfo.branchId,
      summary: `Updated ${email} (${updated.role} · ${updated.status} · ${branchInfo.branchName})`,
    });

    res.json({ member: updated });
  });

  router.delete('/team/members/:email', auth.requireAdminAuth, async (req: AuthenticatedRequest, res) => {
    const caller = req.caller!;
    const email = sanitizeShortText(req.params.email, 120).toLowerCase();
    const configuredRoot = resolveRootAdminEmailForRequest(rootAdminEmail);

    if (!email || !SIMPLE_EMAIL_PATTERN.test(email)) {
      res.status(400).json({ error: 'Invalid team email address.' });
      return;
    }
    if (configuredRoot && email === configuredRoot) {
      res.status(403).json({ error: 'The primary Root Admin cannot be removed.' });
      return;
    }
    if (caller.email && email === caller.email) {
      res.status(403).json({ error: 'You cannot remove your own staff access.' });
      return;
    }

    const existing = await findTeamMemberByEmailRepo(email);
    if (!existing) {
      res.status(404).json({ error: 'Team member not found.' });
      return;
    }

    const callerBranchId = getCallerBranchId(caller);
    const existingBranch = sanitizeBranchId(existing.branchId) || DEFAULT_BACKEND_SHOP_ID;

    if (!caller.isRootAdmin) {
      if (existing.role === 'ADMIN' || existingBranch !== callerBranchId) {
        res.status(403).json({
          error: 'Branch Admins can only remove TEAM staff within their own branch.',
        });
        return;
      }
    }

    const syncResult = await syncSupabaseTeamClaims({
      email,
      role: null,
      status: 'REMOVED',
      revokeSessions: true,
    });
    if (!syncResult.ok) {
      res.status(502).json({
        code: 'AUTH_CLAIM_SYNC_FAILED',
        error: `Could not revoke Supabase Auth claims/sessions for ${email}: ${syncResult.error}`,
      });
      return;
    }

    const now = Date.now();
    try {
      await deleteTeamMemberRepo(email);
    } catch (err) {
      if (syncResult.userFound) {
        await syncSupabaseTeamClaims({
          email: existing.email,
          uid: syncResult.uid,
          role: existing.role,
          status: existing.status,
          branchId: existing.branchId,
          branchName: existing.branchName,
          revokeSessions: true,
        }).catch(() => {});
      }
      throw err;
    }
    await revokePendingTeamInvitesForEmailRepo(email, now);
    await appendAuditRepo({
      action: 'TEAM_MEMBER_REMOVED',
      actorUid: caller.uid,
      actorLabel: caller.email || caller.uid,
      targetId: email,
      branchId: existingBranch,
      summary: `Removed ${existing.role} access for ${email} (${existing.branchName || existingBranch})`,
    });

    res.json({ ok: true });
  });

  router.post('/team/sync', auth.requireAdminAuth, (_req, res) => {
    res.status(410).json({
      error:
        'Whole-roster sync has been replaced by safe granular endpoints (/api/team/members).',
    });
  });

  router.get('/team/invites', auth.requireAdminAuth, async (req: AuthenticatedRequest, res) => {
    const caller = req.caller!;
    const allInvites = await listTeamInvitesRepo(500);
    const now = Date.now();
    const requestedBranch = sanitizeBranchId(req.query.branchId);
    const callerBranchId = getCallerBranchId(caller);

    const invites = allInvites
      .filter((item) => {
        const itemBranch = sanitizeBranchId(item.branchId) || DEFAULT_BACKEND_SHOP_ID;
        if (caller.isRootAdmin) {
          if (requestedBranch && requestedBranch !== 'all') {
            return itemBranch === requestedBranch;
          }
          return true;
        }
        return item.role === 'TEAM' && itemBranch === callerBranchId;
      })
      .slice()
      .sort((a, b) => b.createdAtMs - a.createdAtMs)
      .slice(0, 100)
      .map((item) => toSanitizedInviteSummary(item, now));
    res.json({ invites });
  });

  router.post(
    '/team/invites',
    inviteActionLimiter,
    auth.requireAdminAuth,
    async (req: AuthenticatedRequest, res) => {
      const caller = req.caller!;
      const email = sanitizeShortText(req.body?.email, 120).toLowerCase();
      const name = sanitizeShortText(req.body?.name, 80);
      const role: 'ADMIN' | 'TEAM' = req.body?.role === 'ADMIN' ? 'ADMIN' : 'TEAM';

      if (!name || name.length < 1 || !email || !SIMPLE_EMAIL_PATTERN.test(email)) {
        res.status(400).json({ error: 'Provide a valid team member name and email address.' });
        return;
      }

      const configuredRoot = resolveRootAdminEmailForRequest(rootAdminEmail);
      if (configuredRoot && email === configuredRoot) {
        res.status(400).json({ error: `${configuredRoot} is already the primary Root Admin.` });
        return;
      }

      const callerBranchId = getCallerBranchId(caller);
      const requestedBranchId = sanitizeBranchId(req.body?.branchId);

      if (!caller.isRootAdmin) {
        if (role === 'ADMIN') {
          res.status(403).json({
            error: 'Only the primary Root Admin can invite or assign Branch Admins.',
          });
          return;
        }
        if (requestedBranchId && requestedBranchId !== callerBranchId) {
          res.status(403).json({
            error: 'Branch Admins can only invite TEAM staff to their own assigned branch.',
          });
          return;
        }
      }

      const existingEntry = await findTeamMemberByEmailRepo(email);
      if (!caller.isRootAdmin && existingEntry) {
        const existingBranch = sanitizeBranchId(existingEntry.branchId) || DEFAULT_BACKEND_SHOP_ID;
        if (existingEntry.role === 'ADMIN' || existingBranch !== callerBranchId) {
          res.status(403).json({
            error: 'Branch Admins cannot re-invite or modify Branch Admins or staff in another branch.',
          });
          return;
        }
      }

      const shopsResolved = caller.isRootAdmin && !requestedBranchId
        ? await getResolvedShopsStateRepo()
        : null;
      const branchInfo = await resolveBranchInfoRepo(
        caller.isRootAdmin ? requestedBranchId || shopsResolved?.activeShopId : callerBranchId
      );
      const now = Date.now();
      const roleOrScopeChanged =
        !existingEntry ||
        existingEntry.role !== role ||
        existingEntry.status !== 'ACTIVE' ||
        (sanitizeBranchId(existingEntry.branchId) || DEFAULT_BACKEND_SHOP_ID) !==
          branchInfo.branchId;

      const syncResult = await syncSupabaseTeamClaims({
        email,
        role,
        status: 'ACTIVE',
        branchId: branchInfo.branchId,
        branchName: branchInfo.branchName,
        revokeSessions: roleOrScopeChanged,
      });
      if (!syncResult.ok) {
        res.status(502).json({
          code: 'AUTH_CLAIM_SYNC_FAILED',
          error: `Could not synchronize Supabase Auth role claims for ${email}: ${syncResult.error}`,
        });
        return;
      }

      try {
        await upsertTeamMemberRepo({
          email,
          name,
          role,
          status: 'ACTIVE',
          branchId: branchInfo.branchId,
          branchName: branchInfo.branchName,
          updatedAtMs: now,
        });
      } catch (err) {
        if (syncResult.userFound) {
          await syncSupabaseTeamClaims({
            email,
            uid: syncResult.uid,
            role: existingEntry ? existingEntry.role : null,
            status: existingEntry ? existingEntry.status : 'REMOVED',
            branchId: existingEntry?.branchId,
            branchName: existingEntry?.branchName,
            revokeSessions: true,
          }).catch(() => {});
        }
        throw err;
      }

      await revokePendingTeamInvitesForEmailRepo(email, now);

      const rawToken = crypto.randomBytes(32).toString('hex');
      const tokenHash = hashInviteToken(rawToken);
      const origin = resolvePublicOrigin(req);
      const inviteUrl = `${origin}/?invite=${encodeURIComponent(rawToken)}`;

      const delivery = await sendTeamInviteEmail({
        toEmail: email,
        toName: name,
        role,
        branchName: branchInfo.branchName,
        inviteUrl,
        invitedByEmail: caller.email || caller.uid,
        disableEmailSend,
      });

      const record: ServerTeamInviteRecord = {
        id: `inv_${now}_${crypto.randomBytes(4).toString('hex')}`,
        tokenHash,
        email,
        name,
        role,
        branchId: branchInfo.branchId,
        branchName: branchInfo.branchName,
        createdByUid: caller.uid,
        createdByEmail: caller.email || caller.uid,
        createdAtMs: now,
        expiresAtMs: now + TEAM_INVITE_TTL_MS,
        emailDeliveryStatus: delivery.sent ? 'SENT' : 'LINK_ONLY',
        emailDeliveryNote: delivery.note,
      };

      await upsertTeamInviteRepo(record);
      await appendAuditRepo({
        action: 'TEAM_INVITE_CREATED',
        actorUid: caller.uid,
        actorLabel: caller.email || caller.uid,
        targetId: email,
        branchId: branchInfo.branchId,
        summary: `Issued ${role} invite link for ${name} (${email}) · ${branchInfo.branchName}${delivery.sent ? ' · Email dispatched' : ''}`,
      });

      res.status(201).json({
        invite: toSanitizedInviteSummary(record, now),
        inviteUrl,
        expiresAtMs: record.expiresAtMs,
        emailSent: delivery.sent,
        emailStatusMessage: delivery.note,
      });
    }
  );

  router.get('/team/invites/verify', inviteActionLimiter, async (req, res) => {
    const rawToken = sanitizeShortText(req.query.token, 200);
    if (!rawToken || rawToken.length < 16) {
      res.status(400).json({
        valid: false,
        status: 'NOT_FOUND',
        error: 'Invitation link is missing or malformed.',
      });
      return;
    }

    const tokenHash = hashInviteToken(rawToken);
    const invite = await findTeamInviteByTokenHashRepo(tokenHash);
    if (!invite) {
      res.status(404).json({
        valid: false,
        status: 'NOT_FOUND',
        error: 'This invitation link is invalid or has expired.',
      });
      return;
    }

    const inviteBranch = await resolveBranchInfoRepo(invite.branchId || DEFAULT_BACKEND_SHOP_ID);
    const inviteBranchName = invite.branchName || inviteBranch.branchName;

    const now = Date.now();
    const status = computeInviteLifecycleStatus(invite, now);
    if (status === 'REVOKED') {
      res.status(410).json({
        valid: false,
        status: 'REVOKED',
        email: invite.email,
        name: invite.name,
        role: invite.role,
        branchId: inviteBranch.branchId,
        branchName: inviteBranchName,
        error: 'This invitation link was replaced or revoked by an Admin. Request a new link.',
      });
      return;
    }
    if (status === 'CONSUMED') {
      res.status(409).json({
        valid: false,
        status: 'CONSUMED',
        email: invite.email,
        name: invite.name,
        role: invite.role,
        branchId: inviteBranch.branchId,
        branchName: inviteBranchName,
        error: 'This invitation link has already been used. Sign in with your email and password.',
      });
      return;
    }
    if (status === 'EXPIRED') {
      res.status(410).json({
        valid: false,
        status: 'EXPIRED',
        email: invite.email,
        name: invite.name,
        role: invite.role,
        branchId: inviteBranch.branchId,
        branchName: inviteBranchName,
        error: 'This invitation link expired after 72 hours. Ask an Admin to send a new invite.',
      });
      return;
    }

    const rosterEntry = await findTeamMemberByEmailRepo(invite.email);
    if (rosterEntry && rosterEntry.status === 'PAUSED') {
      res.status(403).json({
        valid: false,
        status: 'REVOKED',
        email: invite.email,
        name: invite.name,
        role: invite.role,
        branchId: inviteBranch.branchId,
        branchName: inviteBranchName,
        error: 'Access for this team account is currently paused by an Admin.',
      });
      return;
    }

    res.json({
      valid: true,
      status: 'PENDING',
      email: invite.email,
      name: invite.name,
      role: invite.role,
      branchId: inviteBranch.branchId,
      branchName: inviteBranchName,
      expiresAtMs: invite.expiresAtMs,
    });
  });

  router.post('/team/invites/consume', inviteActionLimiter, async (req, res) => {
    const decoded = await auth.resolveDecodedTokenFromHeader(req);
    if (!decoded) {
      res.status(401).json({ error: 'Account session token required to complete setup.' });
      return;
    }
    if (decoded.email_verified !== true) {
      res.status(403).json({
        error: 'Verify your email address before activating this team invitation.',
      });
      return;
    }

    const rawToken = sanitizeShortText(req.body?.token, 200);
    if (!rawToken || rawToken.length < 16) {
      res.status(400).json({ error: 'Invitation token is required.' });
      return;
    }

    const tokenHash = hashInviteToken(rawToken);
    const invite = await findTeamInviteByTokenHashRepo(tokenHash);
    if (!invite) {
      res.status(404).json({ error: 'Invitation not found.' });
      return;
    }

    const now = Date.now();
    const status = computeInviteLifecycleStatus(invite, now);
    if (status === 'CONSUMED') {
      res.status(409).json({ error: 'This invitation link has already been used.' });
      return;
    }
    if (status === 'REVOKED') {
      res.status(410).json({ error: 'This invitation was revoked or replaced.' });
      return;
    }
    if (status === 'EXPIRED') {
      res.status(410).json({ error: 'This invitation link has expired.' });
      return;
    }

    const callerEmail =
      typeof decoded.email === 'string' ? decoded.email.trim().toLowerCase() : '';
    if (!callerEmail || callerEmail !== invite.email.toLowerCase()) {
      res.status(403).json({
        error: `Signed-in account (${callerEmail || 'unknown'}) does not match invited email (${invite.email}).`,
      });
      return;
    }

    const inviteBranch = await resolveBranchInfoRepo(invite.branchId || DEFAULT_BACKEND_SHOP_ID);
    const inviteBranchName = invite.branchName || inviteBranch.branchName;

    const existingAccess = await findTeamMemberByEmailRepo(invite.email);
    if (existingAccess && existingAccess.status === 'PAUSED') {
      res.status(403).json({ error: 'Team access for this email is currently paused.' });
      return;
    }
    if (
      existingAccess &&
      (existingAccess.role !== invite.role ||
        (sanitizeBranchId(existingAccess.branchId) || DEFAULT_BACKEND_SHOP_ID) !==
          inviteBranch.branchId)
    ) {
      res.status(409).json({
        error:
          'This staff member’s role or branch assignment changed after the invite was issued. Request a fresh invite.',
      });
      return;
    }

    const syncResult = await syncSupabaseTeamClaims({
      email: invite.email,
      uid: decoded.uid,
      role: invite.role,
      status: 'ACTIVE',
      branchId: inviteBranch.branchId,
      branchName: inviteBranchName,
    });
    if (!syncResult.ok) {
      res.status(502).json({
        code: 'AUTH_CLAIM_SYNC_FAILED',
        error: `Could not grant staff claims in Supabase Auth: ${syncResult.error}`,
      });
      return;
    }

    try {
      await upsertTeamMemberRepo({
        email: invite.email.toLowerCase(),
        name: invite.name,
        role: invite.role,
        status: 'ACTIVE',
        branchId: inviteBranch.branchId,
        branchName: inviteBranchName,
        updatedAtMs: now,
      });

      await upsertTeamInviteRepo({
        ...invite,
        consumedAtMs: now,
        consumedByUid: decoded.uid,
      });
    } catch (err) {
      if (syncResult.userFound) {
        await syncSupabaseTeamClaims({
          email: invite.email,
          uid: decoded.uid,
          role: existingAccess ? existingAccess.role : null,
          status: existingAccess ? existingAccess.status : 'REMOVED',
          branchId: existingAccess?.branchId,
          branchName: existingAccess?.branchName,
          revokeSessions: true,
        }).catch(() => {});
      }
      throw err;
    }

    await appendAuditRepo({
      action: 'TEAM_INVITE_ACCEPTED',
      actorUid: decoded.uid,
      actorLabel: callerEmail,
      targetId: invite.email,
      branchId: inviteBranch.branchId,
      summary: `${invite.name} (${callerEmail}) completed ${invite.role} setup for ${inviteBranchName}`,
    });

    res.json({
      ok: true,
      email: invite.email,
      name: invite.name,
      role: invite.role,
      branchId: inviteBranch.branchId,
      branchName: inviteBranchName,
      emailVerified: true,
    });
  });

  router.delete('/team/invites/:email', auth.requireAdminAuth, async (req: AuthenticatedRequest, res) => {
    const caller = req.caller!;
    const email = sanitizeShortText(req.params.email, 120).toLowerCase();
    if (!email || !email.includes('@')) {
      res.status(400).json({ error: 'Invalid team email.' });
      return;
    }

    const callerBranchId = getCallerBranchId(caller);
    if (!caller.isRootAdmin) {
      const [existingAccess, allInvites] = await Promise.all([
        findTeamMemberByEmailRepo(email),
        listTeamInvitesRepo(500),
      ]);
      const hasForbiddenInvite = allInvites.some(
        (inv) =>
          inv.email.toLowerCase() === email &&
          !inv.consumedAtMs &&
          !inv.revokedAtMs &&
          (inv.role === 'ADMIN' ||
            (sanitizeBranchId(inv.branchId) || DEFAULT_BACKEND_SHOP_ID) !==
              callerBranchId)
      );
      if (
        (existingAccess &&
          (existingAccess.role === 'ADMIN' ||
            (sanitizeBranchId(existingAccess.branchId) || DEFAULT_BACKEND_SHOP_ID) !==
              callerBranchId)) ||
        hasForbiddenInvite
      ) {
        res.status(403).json({
          error:
            'Branch Admins can only revoke invitations for TEAM staff within their assigned branch.',
        });
        return;
      }
    }

    const now = Date.now();
    const revokedCount = await revokePendingTeamInvitesForEmailRepo(email, now);
    if (revokedCount > 0) {
      await appendAuditRepo({
        action: 'TEAM_INVITE_REVOKED',
        actorUid: caller.uid,
        actorLabel: caller.email || caller.uid,
        targetId: email,
        branchId: caller.isRootAdmin ? undefined : callerBranchId,
        summary: `Revoked ${revokedCount} pending team invite(s) for ${email}`,
      });
    }
    res.json({ ok: true, revokedCount });
  });

  return router;
}
