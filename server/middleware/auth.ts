import fs from 'fs';
import path from 'path';
import type { NextFunction, Request, Response } from 'express';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth, type DecodedIdToken } from 'firebase-admin/auth';
import { getConfiguredRootAdminEmail } from '../config/env.ts';
import { loadBackendState } from '../store.ts';
import { getCallerBranchId, resolveBranchInfo } from '../services/shops.ts';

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

export type TokenVerifierFn = (token: string) => Promise<{
  uid: string;
  email?: string;
  email_verified?: boolean;
  phone_number?: string;
  role?: string;
  rootAdmin?: boolean;
  firebase?: { sign_in_provider?: string };
}>;

let cachedAuthInstance: ReturnType<typeof getAuth> | null = null;

export function getFirebaseProjectConfig(): {
  projectId: string;
  firestoreDatabaseId?: string;
} {
  const firebaseConfigPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  return JSON.parse(fs.readFileSync(firebaseConfigPath, 'utf8')) as {
    projectId: string;
    firestoreDatabaseId?: string;
  };
}

function getFirebaseAdminAuthInstance() {
  if (cachedAuthInstance) return cachedAuthInstance;
  const cfg = getFirebaseProjectConfig();
  const app = getApps().length ? getApp() : initializeApp({ projectId: cfg.projectId });
  cachedAuthInstance = getAuth(app);
  return cachedAuthInstance;
}

export function resolveRootAdminEmailForRequest(overrideEmail?: string | null): string | null {
  if (overrideEmail && overrideEmail.trim()) {
    return overrideEmail.trim().toLowerCase();
  }
  return getConfiguredRootAdminEmail();
}

export function buildVerifiedCaller(
  decoded: DecodedIdToken & { role?: string; rootAdmin?: boolean },
  rootAdminEmailOverride?: string | null
): VerifiedCaller {
  const email =
    typeof decoded.email === 'string' ? decoded.email.trim().toLowerCase() : '';
  const emailVerified = decoded.email_verified === true;
  const phoneNumber =
    typeof decoded.phone_number === 'string' ? decoded.phone_number.trim() : '';
  const provider =
    typeof decoded.firebase?.sign_in_provider === 'string'
      ? decoded.firebase.sign_in_provider
      : 'unknown';

  const isPhoneVerified = phoneNumber.length >= 7 && provider === 'phone';
  const isVerified = emailVerified || isPhoneVerified;
  const configuredRoot = resolveRootAdminEmailForRequest(rootAdminEmailOverride);
  const hasRootCustomClaim =
    decoded.role === 'ROOT_ADMIN' || decoded.rootAdmin === true;
  const isRootAdmin =
    emailVerified && (hasRootCustomClaim || (Boolean(configuredRoot) && email === configuredRoot));

  const state = loadBackendState();
  const rosterMatch = emailVerified
    ? state.teamAccess.find(
        (member) =>
          member.email.toLowerCase() === email && member.status === 'ACTIVE'
      )
    : undefined;

  const isAdminManager = isRootAdmin || rosterMatch?.role === 'ADMIN';
  const isTeamAuthorized = isAdminManager || Boolean(rosterMatch);

  let branchId: string | undefined;
  let branchName: string | undefined;
  if (isRootAdmin) {
    branchId = 'ALL';
    branchName = 'ALL BRANCHES';
  } else if (rosterMatch) {
    const resolvedBranch = resolveBranchInfo(state, rosterMatch.branchId);
    branchId = resolvedBranch.branchId;
    branchName = (rosterMatch.branchName || resolvedBranch.branchName).toUpperCase();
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
  rootAdminEmail?: string | null;
}) {
  const verifyFn: TokenVerifierFn =
    options?.verifyToken ?? ((token: string) => getFirebaseAdminAuthInstance().verifyIdToken(token));

  async function resolveDecodedTokenFromHeader(
    req: Request
  ): Promise<(DecodedIdToken & { role?: string; rootAdmin?: boolean }) | null> {
    const header = req.headers.authorization;
    if (!header || !header.startsWith('Bearer ')) {
      return null;
    }
    const token = header.slice('Bearer '.length).trim();
    if (!token) return null;
    try {
      const decoded = await verifyFn(token);
      return decoded as DecodedIdToken & { role?: string; rootAdmin?: boolean };
    } catch (err) {
      console.warn(
        '[auth] Bearer token verification failed:',
        err instanceof Error ? err.message : err
      );
      return null;
    }
  }

  async function resolveCallerFromHeader(req: Request): Promise<VerifiedCaller | null> {
    const decoded = await resolveDecodedTokenFromHeader(req);
    if (!decoded) return null;
    return buildVerifiedCaller(decoded, options?.rootAdminEmail);
  }

  const attachOptionalAuth = async (
    req: AuthenticatedRequest,
    _res: Response,
    next: NextFunction
  ): Promise<void> => {
    req.caller = await resolveCallerFromHeader(req);
    next();
  };

  const requireVerifiedAuth = async (
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    const caller = await resolveCallerFromHeader(req);
    if (!caller) {
      res.status(401).json({ error: 'Authentication required. Sign in with Firebase.' });
      return;
    }
    if (!caller.isVerified) {
      res.status(403).json({
        error:
          'Account verification pending. Verify your email link or phone OTP with Firebase first.',
      });
      return;
    }
    req.caller = caller;
    next();
  };

  const requireTeamAuth = async (
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    const caller = await resolveCallerFromHeader(req);
    if (!caller) {
      res.status(401).json({ error: 'Team sign-in required.' });
      return;
    }
    if (!caller.isTeamAuthorized) {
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
    const caller = await resolveCallerFromHeader(req);
    if (!caller) {
      res.status(401).json({ error: 'Admin sign-in required.' });
      return;
    }
    if (!caller.isAdminManager) {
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
    const caller = await resolveCallerFromHeader(req);
    if (!caller) {
      res.status(401).json({ error: 'Root Admin sign-in required.' });
      return;
    }
    if (!caller.isRootAdmin) {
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
    attachOptionalAuth,
    requireVerifiedAuth,
    requireTeamAuth,
    requireAdminAuth,
    requireRootAdminAuth,
    getCallerBranchId,
  };
}
