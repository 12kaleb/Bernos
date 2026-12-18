import type { NextFunction, Request, Response } from 'express';
import { getConfiguredRootAdminEmail } from '../config/env.ts';
import { findTeamMemberByEmailRepo, resolveBranchInfoRepo } from '../services/repo.ts';
import { getCallerBranchId } from '../services/shops.ts';
import {
  verifySupabaseAccessTokenLocal,
  verifySupabaseAccessTokenStrict,
  type DecodedAuthClaims,
} from '../services/supabase.ts';

export interface VerifiedCaller {
  uid: string;
  email: string;
  emailVerified: boolean;
  phoneNumber: string;
  provider: string;
  isVerified: boolean;
  isRootAdmin: boolean;
  isAdminManager: boolean;
  isTeamAuthorized: boolean;
  branchId?: string;
  branchName?: string;
}

export interface AuthenticatedRequest extends Request {
  caller?: VerifiedCaller | null;
}

export type TokenVerifierFn = (token: string) => Promise<DecodedAuthClaims>;

export function resolveRootAdminEmailForRequest(overrideEmail?: string | null): string | null {
  if (overrideEmail && overrideEmail.trim()) {
    return overrideEmail.trim().toLowerCase();
  }
  return getConfiguredRootAdminEmail();
}

export async function buildVerifiedCaller(
  decoded: DecodedAuthClaims,
  rootAdminEmailOverride?: string | null
): Promise<VerifiedCaller> {
  const email =
    typeof decoded.email === 'string' ? decoded.email.trim().toLowerCase() : '';
  const emailVerified = decoded.email_verified === true;
  const phoneNumber =
    typeof decoded.phone_number === 'string' ? decoded.phone_number.trim() : '';
  const provider =
    typeof decoded.provider === 'string' && decoded.provider.trim()
      ? decoded.provider.trim()
      : 'unknown';

  const isPhoneVerified =
    phoneNumber.length >= 7 &&
    (decoded.phone_verified === true ||
      (provider === 'phone' && decoded.phone_verified !== false));
  const isVerified = emailVerified || isPhoneVerified;
  const configuredRoot = resolveRootAdminEmailForRequest(rootAdminEmailOverride);
  const hasRootCustomClaim =
    decoded.role === 'ROOT_ADMIN' || decoded.rootAdmin === true;
  const isRootAdmin =
    emailVerified && (hasRootCustomClaim || (Boolean(configuredRoot) && email === configuredRoot));

  const rosterMatch =
    emailVerified && email ? await findTeamMemberByEmailRepo(email) : null;
  const isActiveRosterMember = rosterMatch?.status === 'ACTIVE';
  const isExplicitlyPausedInRoster = rosterMatch?.status === 'PAUSED';

  const hasClaimAdmin = !isExplicitlyPausedInRoster && decoded.role === 'ADMIN';
  const hasClaimTeam =
    !isExplicitlyPausedInRoster && (decoded.role === 'TEAM' || decoded.role === 'ADMIN');

  const isAdminManager =
    isRootAdmin || (isActiveRosterMember && rosterMatch?.role === 'ADMIN') || hasClaimAdmin;
  const isTeamAuthorized = isAdminManager || isActiveRosterMember || hasClaimTeam;

  let branchId: string | undefined;
  let branchName: string | undefined;
  if (isRootAdmin) {
    branchId = 'ALL';
    branchName = 'ALL BRANCHES';
  } else if (isActiveRosterMember && rosterMatch) {
    const resolvedBranch = await resolveBranchInfoRepo(rosterMatch.branchId);
    branchId = resolvedBranch.branchId;
    branchName = (rosterMatch.branchName || resolvedBranch.branchName).toUpperCase();
  } else if (hasClaimTeam && decoded.branchId) {
    const resolvedBranch = await resolveBranchInfoRepo(decoded.branchId);
    branchId = resolvedBranch.branchId;
    branchName = (decoded.branchName || resolvedBranch.branchName).toUpperCase();
  }

  return {
    uid: decoded.uid,
    email,
    emailVerified,
    phoneNumber,
    provider,
    isVerified,
    isRootAdmin,
    isAdminManager,
    isTeamAuthorized,
    ...(branchId ? { branchId } : {}),
    ...(branchName ? { branchName } : {}),
  };
}

export function createAuthMiddleware(options?: {
  verifyToken?: TokenVerifierFn;
  verifyTokenStrict?: TokenVerifierFn;
  rootAdminEmail?: string | null;
}) {
  const verifyLocalFn: TokenVerifierFn = options?.verifyToken ?? verifySupabaseAccessTokenLocal;
  const verifyStrictFn: TokenVerifierFn =
    options?.verifyTokenStrict ?? options?.verifyToken ?? verifySupabaseAccessTokenStrict;

  type TokenResolution =
    | { kind: 'NONE' }
    | { kind: 'VALID'; decoded: DecodedAuthClaims }
    | { kind: 'INVALID'; message: string };

  async function resolveAuthHeaderResult(
    req: Request,
    verifier: TokenVerifierFn
  ): Promise<TokenResolution> {
    const header = req.headers.authorization;
    if (header === undefined) {
      return { kind: 'NONE' };
    }
    if (typeof header !== 'string' || !header.startsWith('Bearer ')) {
      return { kind: 'INVALID', message: 'Malformed Authorization header.' };
    }
    const token = header.slice('Bearer '.length).trim();
    if (!token) {
      return { kind: 'INVALID', message: 'Empty Bearer token.' };
    }
    try {
      const decoded = await verifier(token);
      return {
        kind: 'VALID',
        decoded,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.warn('[auth] Bearer token verification failed:', message);
      return { kind: 'INVALID', message };
    }
  }

  async function resolveDecodedTokenFromHeader(
    req: Request
  ): Promise<DecodedAuthClaims | null> {
    const resolved = await resolveAuthHeaderResult(req, verifyStrictFn);
    return resolved.kind === 'VALID' ? resolved.decoded : null;
  }

  async function safeBuildCaller(decoded: DecodedAuthClaims): Promise<VerifiedCaller | null> {
    try {
      return await buildVerifiedCaller(decoded, options?.rootAdminEmail);
    } catch (err) {
      console.error(
        '[auth] Failed to resolve team roster / branch state:',
        err instanceof Error ? err.message : err
      );
      throw err;
    }
  }

  async function resolveCallerFromHeader(req: Request): Promise<VerifiedCaller | null> {
    const resolved = await resolveAuthHeaderResult(req, verifyLocalFn);
    if (resolved.kind !== 'VALID') return null;
    return safeBuildCaller(resolved.decoded);
  }

  async function resolveStrictCallerFromHeader(req: Request): Promise<VerifiedCaller | null> {
    const decoded = await resolveDecodedTokenFromHeader(req);
    if (!decoded) return null;
    return safeBuildCaller(decoded);
  }

  // Standard storefront optional auth verifies JWTs locally via JWKS (no Auth RTT bottleneck).
  const attachOptionalAuth = async (
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    const resolved = await resolveAuthHeaderResult(req, verifyLocalFn);
    if (resolved.kind === 'INVALID') {
      res.status(401).json({
        code: 'INVALID_AUTH_TOKEN',
        error: 'Your sign-in session expired or is invalid. Refresh your session and try again.',
      });
      return;
    }
    try {
      req.caller =
        resolved.kind === 'VALID' ? await safeBuildCaller(resolved.decoded) : null;
      next();
    } catch {
      res.status(503).json({
        code: 'AUTH_ROSTER_UNAVAILABLE',
        error: 'Authentication directory temporarily unavailable. Retry in a moment.',
      });
    }
  };

  // Standard verified shopper route uses fast local JWKS check.
  const requireVerifiedAuth = async (
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    const resolved = await resolveAuthHeaderResult(req, verifyLocalFn);
    if (resolved.kind !== 'VALID') {
      res.status(401).json({
        ...(resolved.kind === 'INVALID' ? { code: 'INVALID_AUTH_TOKEN' } : {}),
        error:
          resolved.kind === 'INVALID'
            ? 'Your sign-in session expired or is invalid. Sign in again to continue.'
            : 'Authentication required. Sign in to continue.',
      });
      return;
    }
    let caller: VerifiedCaller | null;
    try {
      caller = await safeBuildCaller(resolved.decoded);
    } catch {
      res.status(503).json({
        code: 'AUTH_ROSTER_UNAVAILABLE',
        error: 'Authentication directory temporarily unavailable. Retry in a moment.',
      });
      return;
    }
    if (!caller || !caller.isVerified) {
      res.status(403).json({
        error: 'Account verification pending. Verify your email address or phone OTP first.',
      });
      return;
    }
    req.caller = caller;
    next();
  };

  // Sensitive customer routes (account deletion, waitlist claims) perform live Auth revocation checks.
  const requireStrictVerifiedAuth = async (
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    const resolved = await resolveAuthHeaderResult(req, verifyStrictFn);
    if (resolved.kind !== 'VALID') {
      res.status(401).json({
        ...(resolved.kind === 'INVALID' ? { code: 'INVALID_AUTH_TOKEN' } : {}),
        error:
          resolved.kind === 'INVALID'
            ? 'Your sign-in session expired or was revoked. Sign in again to continue.'
            : 'Authentication required. Sign in to continue.',
      });
      return;
    }
    let caller: VerifiedCaller | null;
    try {
      caller = await safeBuildCaller(resolved.decoded);
    } catch {
      res.status(503).json({
        code: 'AUTH_ROSTER_UNAVAILABLE',
        error: 'Authentication directory temporarily unavailable. Retry in a moment.',
      });
      return;
    }
    if (!caller || !caller.isVerified) {
      res.status(403).json({
        error: 'Account verification pending. Verify your email address or phone OTP first.',
      });
      return;
    }
    req.caller = caller;
    next();
  };

  // Privileged studio team/admin routes ALWAYS perform live Supabase Auth revocation checks.
  const requireTeamAuth = async (
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    const resolved = await resolveAuthHeaderResult(req, verifyStrictFn);
    if (resolved.kind !== 'VALID') {
      res.status(401).json({
        ...(resolved.kind === 'INVALID' ? { code: 'INVALID_AUTH_TOKEN' } : {}),
        error: 'Team sign-in required.',
      });
      return;
    }
    let caller: VerifiedCaller | null;
    try {
      caller = await safeBuildCaller(resolved.decoded);
    } catch {
      res.status(503).json({
        code: 'AUTH_ROSTER_UNAVAILABLE',
        error: 'Team roster verification temporarily unavailable.',
      });
      return;
    }
    if (!caller || !caller.isTeamAuthorized) {
      res.status(403).json({ error: 'Authorized Bernos studio team access required.' });
      return;
    }
    req.caller = caller;
    next();
  };

  const requireAdminAuth = async (
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    const resolved = await resolveAuthHeaderResult(req, verifyStrictFn);
    if (resolved.kind !== 'VALID') {
      res.status(401).json({
        ...(resolved.kind === 'INVALID' ? { code: 'INVALID_AUTH_TOKEN' } : {}),
        error: 'Admin sign-in required.',
      });
      return;
    }
    let caller: VerifiedCaller | null;
    try {
      caller = await safeBuildCaller(resolved.decoded);
    } catch {
      res.status(503).json({
        code: 'AUTH_ROSTER_UNAVAILABLE',
        error: 'Team roster verification temporarily unavailable.',
      });
      return;
    }
    if (!caller || !caller.isAdminManager) {
      res.status(403).json({
        error: 'Root Admin or Branch Admin role required for this action.',
      });
      return;
    }
    req.caller = caller;
    next();
  };

  const requireRootAdminAuth = async (
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    const resolved = await resolveAuthHeaderResult(req, verifyStrictFn);
    if (resolved.kind !== 'VALID') {
      res.status(401).json({
        ...(resolved.kind === 'INVALID' ? { code: 'INVALID_AUTH_TOKEN' } : {}),
        error: 'Root Admin sign-in required.',
      });
      return;
    }
    let caller: VerifiedCaller | null;
    try {
      caller = await safeBuildCaller(resolved.decoded);
    } catch {
      res.status(503).json({
        code: 'AUTH_ROSTER_UNAVAILABLE',
        error: 'Team roster verification temporarily unavailable.',
      });
      return;
    }
    if (!caller || !caller.isRootAdmin) {
      res.status(403).json({
        error:
          'Primary Root Admin is above all branches and exclusively controls global shop locations and branch admin assignments.',
      });
      return;
    }
    req.caller = caller;
    next();
  };

  return {
    resolveDecodedTokenFromHeader,
    resolveCallerFromHeader,
    resolveStrictCallerFromHeader,
    attachOptionalAuth,
    requireVerifiedAuth,
    requireStrictVerifiedAuth,
    requireTeamAuth,
    requireAdminAuth,
    requireRootAdminAuth,
    getCallerBranchId,
  };
}
