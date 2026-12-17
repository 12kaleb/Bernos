import crypto from 'crypto';
import { createClient, type SupabaseClient, type User as SupabaseAuthUser } from '@supabase/supabase-js';
import { getServerEnv } from '../config/env.ts';

let cachedAdminClient: SupabaseClient | null = null;
let cachedAdminSignature = '';

interface CachedJwksEntry {
  url: string;
  expiresAtMs: number;
  keysByKid: Map<string, crypto.KeyObject>;
  fallbackKeys: crypto.KeyObject[];
}

const JWKS_CACHE_TTL_MS = 10 * 60 * 1000;
let cachedJwks: CachedJwksEntry | null = null;

export function resolveSupabaseServerConfig(): {
  url: string | null;
  serviceRoleKey: string | null;
  anonKey: string | null;
  jwtSecret: string | null;
} {
  const env = getServerEnv();
  const url = env.SUPABASE_URL ?? env.VITE_SUPABASE_URL ?? null;
  const serviceRoleKey = env.SUPABASE_SERVICE_ROLE_KEY ?? null;
  const anonKey = env.SUPABASE_ANON_KEY ?? env.VITE_SUPABASE_ANON_KEY ?? null;
  const jwtSecret = env.SUPABASE_JWT_SECRET ?? null;
  return { url, serviceRoleKey, anonKey, jwtSecret };
}

export function isSupabaseBackendConfigured(): boolean {
  const cfg = resolveSupabaseServerConfig();
  return Boolean(cfg.url && cfg.serviceRoleKey);
}

export function isSupabaseTokenVerificationConfigured(): boolean {
  const cfg = resolveSupabaseServerConfig();
  return Boolean(cfg.url && (cfg.serviceRoleKey || cfg.anonKey || cfg.jwtSecret));
}

export function getSupabaseAdminClient(): SupabaseClient | null {
  const cfg = resolveSupabaseServerConfig();
  const key = cfg.serviceRoleKey;
  if (!cfg.url || !key) {
    return null;
  }
  const sig = `${cfg.url}::${key.slice(0, 12)}`;
  if (cachedAdminClient && cachedAdminSignature === sig) {
    return cachedAdminClient;
  }
  cachedAdminClient = createClient(cfg.url, key, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
  cachedAdminSignature = sig;
  return cachedAdminClient;
}

export function getSupabaseAuthVerifierClient(): SupabaseClient | null {
  const cfg = resolveSupabaseServerConfig();
  const key = cfg.serviceRoleKey ?? cfg.anonKey;
  if (!cfg.url || !key) {
    return null;
  }
  if (cfg.serviceRoleKey) {
    return getSupabaseAdminClient();
  }
  return createClient(cfg.url, key, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}

export interface DecodedAuthClaims {
  uid: string;
  email?: string;
  email_verified?: boolean;
  phone_number?: string;
  phone_verified?: boolean;
  role?: string;
  rootAdmin?: boolean;
  branchId?: string;
  branchName?: string;
  provider?: string;
}

export function mapSupabaseUserToDecodedClaims(user: SupabaseAuthUser): DecodedAuthClaims {
  const appMeta = (user.app_metadata ?? {}) as Record<string, unknown>;
  const providerRaw =
    typeof appMeta.provider === 'string'
      ? appMeta.provider
      : Array.isArray(user.identities) && typeof user.identities[0]?.provider === 'string'
        ? user.identities[0].provider
        : user.phone
          ? 'phone'
          : 'email';

  const email = typeof user.email === 'string' ? user.email.trim().toLowerCase() : undefined;
  const phone = typeof user.phone === 'string' ? user.phone.trim() : undefined;
  // Never trust user_metadata for verification; rely strictly on authoritative GoTrue timestamps.
  const emailVerified = Boolean(user.email_confirmed_at || user.confirmed_at);
  const phoneVerified = Boolean(user.phone_confirmed_at || (phone && user.confirmed_at));

  return {
    uid: user.id,
    email,
    email_verified: emailVerified,
    phone_number: phone,
    phone_verified: phoneVerified,
    role: typeof appMeta.role === 'string' ? appMeta.role : undefined,
    rootAdmin: appMeta.rootAdmin === true,
    branchId: typeof appMeta.branchId === 'string' ? appMeta.branchId : undefined,
    branchName: typeof appMeta.branchName === 'string' ? appMeta.branchName : undefined,
    provider: providerRaw,
  };
}

function decodeBase64UrlJson<T>(segment: string): T {
  const raw = Buffer.from(segment, 'base64url').toString('utf8');
  return JSON.parse(raw) as T;
}

async function fetchSupabaseJwks(
  supabaseUrl: string,
  forceRefresh = false
): Promise<CachedJwksEntry> {
  const jwksUrl = `${supabaseUrl.replace(/\/+$/, '')}/auth/v1/.well-known/jwks.json`;
  const now = Date.now();
  if (!forceRefresh && cachedJwks && cachedJwks.url === jwksUrl && cachedJwks.expiresAtMs > now) {
    return cachedJwks;
  }

  const res = await fetch(jwksUrl, {
    method: 'GET',
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) {
    throw new Error(`JWKS_FETCH_FAILED_${res.status}`);
  }
  const body = (await res.json()) as { keys?: Array<Record<string, unknown>> };
  if (!body || !Array.isArray(body.keys) || body.keys.length === 0) {
    throw new Error('JWKS_EMPTY');
  }

  const keysByKid = new Map<string, crypto.KeyObject>();
  const fallbackKeys: crypto.KeyObject[] = [];
  for (const jwk of body.keys) {
    try {
      const keyObj = crypto.createPublicKey({ key: jwk as crypto.JsonWebKey, format: 'jwk' });
      const kid = typeof jwk.kid === 'string' && jwk.kid.trim() ? jwk.kid.trim() : null;
      if (kid) {
        keysByKid.set(kid, keyObj);
      }
      fallbackKeys.push(keyObj);
    } catch {
      // Ignore malformed/unsupported JWK entries in a multi-key set
    }
  }

  if (fallbackKeys.length === 0) {
    throw new Error('JWKS_NO_SUPPORTED_KEYS');
  }

  cachedJwks = {
    url: jwksUrl,
    expiresAtMs: now + JWKS_CACHE_TTL_MS,
    keysByKid,
    fallbackKeys,
  };
  return cachedJwks;
}

function verifyAsymmetricJwtSignature(
  alg: string,
  signingInput: Buffer,
  signature: Buffer,
  key: crypto.KeyObject
): boolean {
  if (alg === 'ES256') {
    return crypto.verify(
      'sha256',
      signingInput,
      { key, dsaEncoding: 'ieee-p1363' },
      signature
    );
  }
  if (alg === 'ES384') {
    return crypto.verify(
      'sha384',
      signingInput,
      { key, dsaEncoding: 'ieee-p1363' },
      signature
    );
  }
  if (alg === 'RS256') {
    return crypto.verify('RSA-SHA256', signingInput, key, signature);
  }
  if (alg === 'EdDSA') {
    return crypto.verify(null, signingInput, key, signature);
  }
  return false;
}

/**
 * Local stateless JWT verification via Supabase JWKS (and optional HS256 secret)
 * so general storefront requests never depend on per-request auth.getUser() round-trips.
 */
export async function verifySupabaseAccessTokenLocal(token: string): Promise<DecodedAuthClaims> {
  const cfg = resolveSupabaseServerConfig();
  if (!cfg.url && !cfg.jwtSecret) {
    throw new Error('SUPABASE_AUTH_NOT_CONFIGURED');
  }

  const parts = token.split('.');
  if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) {
    throw new Error('MALFORMED_SUPABASE_JWT');
  }

  const [headerPart, payloadPart, signaturePart] = parts;
  let header: { alg?: string; kid?: string; typ?: string };
  let payload: Record<string, unknown>;
  try {
    header = decodeBase64UrlJson<{ alg?: string; kid?: string; typ?: string }>(headerPart);
    payload = decodeBase64UrlJson<Record<string, unknown>>(payloadPart);
  } catch {
    throw new Error('MALFORMED_SUPABASE_JWT');
  }

  const alg = typeof header.alg === 'string' ? header.alg : '';
  const signingInput = Buffer.from(`${headerPart}.${payloadPart}`, 'utf8');
  const signature = Buffer.from(signaturePart, 'base64url');
  let signatureValid = false;

  if (alg === 'HS256') {
    if (!cfg.jwtSecret) {
      throw new Error('SUPABASE_HS256_SECRET_NOT_CONFIGURED');
    }
    const expected = crypto
      .createHmac('sha256', cfg.jwtSecret)
      .update(signingInput)
      .digest();
    signatureValid =
      expected.length === signature.length && crypto.timingSafeEqual(expected, signature);
  } else if (alg === 'ES256' || alg === 'ES384' || alg === 'RS256' || alg === 'EdDSA') {
    if (!cfg.url) {
      throw new Error('SUPABASE_URL_REQUIRED_FOR_JWKS');
    }
    const kid = typeof header.kid === 'string' && header.kid.trim() ? header.kid.trim() : null;
    let jwks = await fetchSupabaseJwks(cfg.url, false);
    if (kid && !jwks.keysByKid.has(kid)) {
      jwks = await fetchSupabaseJwks(cfg.url, true);
    }

    const candidates =
      kid && jwks.keysByKid.has(kid)
        ? [jwks.keysByKid.get(kid)!]
        : jwks.fallbackKeys;

    for (const candidateKey of candidates) {
      try {
        if (verifyAsymmetricJwtSignature(alg, signingInput, signature, candidateKey)) {
          signatureValid = true;
          break;
        }
      } catch {
        // Key type mismatch on multi-key sets; continue checking next candidate
      }
    }
  } else {
    throw new Error(`UNSUPPORTED_JWT_ALG:${alg}`);
  }

  if (!signatureValid) {
    throw new Error('INVALID_SUPABASE_TOKEN_SIGNATURE');
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const exp = typeof payload.exp === 'number' ? payload.exp : Number(payload.exp);
  if (!Number.isFinite(exp) || exp <= nowSec - 5) {
    throw new Error('SUPABASE_TOKEN_EXPIRED');
  }
  if (payload.nbf !== undefined) {
    const nbf = typeof payload.nbf === 'number' ? payload.nbf : Number(payload.nbf);
    if (!Number.isFinite(nbf) || nbf > nowSec + 5) {
      throw new Error('SUPABASE_TOKEN_NOT_ACTIVE');
    }
  }

  if (cfg.url) {
    const expectedIss = `${cfg.url.replace(/\/+$/, '')}/auth/v1`;
    const iss = typeof payload.iss === 'string' ? payload.iss.replace(/\/+$/, '') : '';
    if (iss !== expectedIss) {
      throw new Error('INVALID_SUPABASE_ISSUER');
    }
  }

  if (payload.is_anonymous === true) {
    throw new Error('ANONYMOUS_SESSION_REJECTED');
  }

  const uid = typeof payload.sub === 'string' ? payload.sub.trim() : '';
  if (!uid) {
    throw new Error('MISSING_TOKEN_SUBJECT');
  }

  const appMeta =
    payload.app_metadata && typeof payload.app_metadata === 'object'
      ? (payload.app_metadata as Record<string, unknown>)
      : {};
  const email =
    typeof payload.email === 'string' && payload.email.trim()
      ? payload.email.trim().toLowerCase()
      : undefined;
  const phone =
    typeof payload.phone === 'string' && payload.phone.trim()
      ? payload.phone.trim()
      : undefined;
  const provider =
    typeof appMeta.provider === 'string'
      ? appMeta.provider
      : phone
        ? 'phone'
        : 'email';

  const amrMethods = Array.isArray(payload.amr)
    ? payload.amr
        .map((m) => (m && typeof m === 'object' ? (m as { method?: unknown }).method : null))
        .filter((m): m is string => typeof m === 'string')
    : [];

  // Never consult payload.user_metadata for verification state.
  const hasAuthenticatedSignal = amrMethods.length > 0 || typeof appMeta.provider === 'string';
  const emailVerified = Boolean(email && email.includes('@') && hasAuthenticatedSignal);
  const phoneVerified = Boolean(
    phone && phone.length >= 7 && (provider === 'phone' || amrMethods.includes('otp'))
  );

  return {
    uid,
    email,
    email_verified: emailVerified,
    phone_number: phone,
    phone_verified: phoneVerified,
    role: typeof appMeta.role === 'string' ? appMeta.role : undefined,
    rootAdmin: appMeta.rootAdmin === true,
    branchId: typeof appMeta.branchId === 'string' ? appMeta.branchId : undefined,
    branchName: typeof appMeta.branchName === 'string' ? appMeta.branchName : undefined,
    provider,
  };
}

/**
 * Live authoritative verification check via Supabase Auth (`auth.getUser(jwt)`).
 * Used on privileged admin/team routes, invite activation, waitlist, and account deletion
 * so revoked or unconfirmed users are rejected immediately.
 */
export async function verifySupabaseAccessTokenStrict(token: string): Promise<DecodedAuthClaims> {
  const client = getSupabaseAuthVerifierClient();
  if (!client) {
    throw new Error('SUPABASE_AUTH_NOT_CONFIGURED');
  }
  const { data, error } = await client.auth.getUser(token);
  if (error || !data?.user) {
    throw new Error(error?.message || 'INVALID_SUPABASE_TOKEN');
  }
  return mapSupabaseUserToDecodedClaims(data.user);
}

export async function verifySupabaseAccessToken(token: string): Promise<DecodedAuthClaims> {
  return verifySupabaseAccessTokenStrict(token);
}

async function findSupabaseUserByEmail(
  admin: SupabaseClient,
  email: string
): Promise<{ id: string; app_metadata: Record<string, unknown> } | null> {
  const target = email.trim().toLowerCase();
  if (!target) return null;

  const { data: profileRow, error: profileError } = await admin
    .from('profiles')
    .select('id, email')
    .ilike('email', target)
    .limit(1)
    .maybeSingle();

  if (profileError) {
    throw new Error(`PROFILE_EMAIL_LOOKUP_FAILED: ${profileError.message}`);
  }
  if (!profileRow || typeof profileRow.id !== 'string' || !profileRow.id) {
    return null;
  }

  const { data: userRes, error: userErr } = await admin.auth.admin.getUserById(profileRow.id);
  if (userErr || !userRes?.user) {
    if (userErr && !/not\s*found/i.test(userErr.message)) {
      throw new Error(`AUTH_USER_LOOKUP_FAILED: ${userErr.message}`);
    }
    return null;
  }

  return {
    id: userRes.user.id,
    app_metadata: { ...(userRes.user.app_metadata ?? {}) },
  };
}

export type TeamClaimsSyncResult =
  | {
      ok: true;
      userFound: boolean;
      uid?: string;
      revokedSessions: number;
    }
  | {
      ok: false;
      error: string;
    };

export async function syncSupabaseTeamClaims(params: {
  email: string;
  uid?: string;
  role: 'ROOT_ADMIN' | 'ADMIN' | 'TEAM' | null;
  status?: 'ACTIVE' | 'PAUSED' | 'REMOVED';
  branchId?: string;
  branchName?: string;
  revokeSessions?: boolean;
}): Promise<TeamClaimsSyncResult> {
  const admin = getSupabaseAdminClient();
  if (!admin) {
    return { ok: true, userFound: false, revokedSessions: 0 };
  }

  try {
    let targetUid = params.uid;
    let existingMeta: Record<string, unknown> = {};

    if (targetUid) {
      const { data, error } = await admin.auth.admin.getUserById(targetUid);
      if (error || !data?.user) {
        return {
          ok: false,
          error: error?.message || `Could not locate auth user ${targetUid}.`,
        };
      }
      existingMeta = { ...(data.user.app_metadata ?? {}) };
    } else {
      const found = await findSupabaseUserByEmail(admin, params.email);
      if (!found) {
        // Staff member was added to roster/invited before registering a Supabase Auth account.
        return { ok: true, userFound: false, revokedSessions: 0 };
      }
      targetUid = found.id;
      existingMeta = found.app_metadata;
    }

    const isActiveRole =
      params.role !== null && params.status !== 'PAUSED' && params.status !== 'REMOVED';

    const nextAppMetadata: Record<string, unknown> = {
      ...existingMeta,
      role: isActiveRole ? params.role : null,
      rootAdmin: isActiveRole && params.role === 'ROOT_ADMIN',
      branchId: isActiveRole ? params.branchId ?? null : null,
      branchName: isActiveRole ? params.branchName ?? null : null,
    };

    let lastUpdateError: string | null = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      const { error } = await admin.auth.admin.updateUserById(targetUid, {
        app_metadata: nextAppMetadata,
      });
      if (!error) {
        lastUpdateError = null;
        break;
      }
      lastUpdateError = error.message;
    }

    if (lastUpdateError) {
      return { ok: false, error: lastUpdateError };
    }

    let revokedSessions = 0;
    const shouldRevoke = params.revokeSessions === true || !isActiveRole;
    if (shouldRevoke) {
      const { data: revokedCount, error: revokeErr } = await admin.rpc(
        'revoke_user_sessions',
        { target_user_id: targetUid }
      );
      if (revokeErr) {
        return {
          ok: false,
          error: `Claims updated but session revocation failed: ${revokeErr.message}`,
        };
      }
      revokedSessions =
        typeof revokedCount === 'number' && Number.isFinite(revokedCount) ? revokedCount : 0;
    }

    return {
      ok: true,
      userFound: true,
      uid: targetUid,
      revokedSessions,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function deleteSupabaseAuthUserAndUserData(uid: string): Promise<void> {
  const admin = getSupabaseAdminClient();
  if (!admin || !uid) return;

  const deletions = await Promise.all([
    admin.from('saved_fits').delete().eq('owner_id', uid),
    admin.from('product_likes').delete().eq('user_id', uid),
    admin.from('product_reviews').delete().eq('user_id', uid),
    admin.from('exclusive_waitlist').delete().eq('user_id', uid),
    admin.from('profiles').delete().eq('id', uid),
  ]);

  const failedTable = deletions.find((r) => Boolean(r.error));
  if (failedTable?.error) {
    throw new Error(`USER_DATA_DELETE_FAILED: ${failedTable.error.message}`);
  }

  const { error } = await admin.auth.admin.deleteUser(uid);
  if (error) {
    throw new Error(`AUTH_USER_DELETE_FAILED: ${error.message}`);
  }
}

export function resetSupabaseAdminClientForTests(): void {
  cachedAdminClient = null;
  cachedAdminSignature = '';
}

export function resetJwksCacheForTests(): void {
  cachedJwks = null;
}
