import { createClient, type SupabaseClient, type User as SupabaseAuthUser } from '@supabase/supabase-js';
import { getServerEnv } from '../config/env.ts';

let cachedAdminClient: SupabaseClient | null = null;
let cachedAdminSignature = '';

export function resolveSupabaseServerConfig(): {
  url: string | null;
  serviceRoleKey: string | null;
  anonKey: string | null;
} {
  const env = getServerEnv();
  const url = env.SUPABASE_URL ?? env.VITE_SUPABASE_URL ?? null;
  const serviceRoleKey = env.SUPABASE_SERVICE_ROLE_KEY ?? null;
  const anonKey = env.SUPABASE_ANON_KEY ?? env.VITE_SUPABASE_ANON_KEY ?? null;
  return { url, serviceRoleKey, anonKey };
}

export function isSupabaseBackendConfigured(): boolean {
  const cfg = resolveSupabaseServerConfig();
  return Boolean(cfg.url && cfg.serviceRoleKey);
}

export function isSupabaseTokenVerificationConfigured(): boolean {
  const cfg = resolveSupabaseServerConfig();
  return Boolean(cfg.url && (cfg.serviceRoleKey || cfg.anonKey));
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
  const emailVerified = Boolean(user.email_confirmed_at || user.confirmed_at);

  return {
    uid: user.id,
    email,
    email_verified: emailVerified,
    phone_number: phone,
    role: typeof appMeta.role === 'string' ? appMeta.role : undefined,
    rootAdmin: appMeta.rootAdmin === true,
    branchId: typeof appMeta.branchId === 'string' ? appMeta.branchId : undefined,
    branchName: typeof appMeta.branchName === 'string' ? appMeta.branchName : undefined,
    provider: providerRaw,
  };
}

export async function verifySupabaseAccessToken(token: string): Promise<DecodedAuthClaims> {
  const client = getSupabaseAuthVerifierClient();
  if (!client) {
    throw new Error('SUPABASE_AUTH_NOT_CONFIGURED');
  }
  // auth.getUser(jwt) validates signature AND checks live user/revocation state on Supabase Auth.
  const { data, error } = await client.auth.getUser(token);
  if (error || !data?.user) {
    throw new Error(error?.message || 'INVALID_SUPABASE_TOKEN');
  }
  return mapSupabaseUserToDecodedClaims(data.user);
}

async function findSupabaseUserIdByEmail(
  admin: SupabaseClient,
  email: string
): Promise<{ id: string; app_metadata: Record<string, unknown> } | null> {
  const target = email.trim().toLowerCase();
  if (!target) return null;
  let page = 1;
  while (page <= 10) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 });
    if (error || !data?.users?.length) break;
    const match = data.users.find((u) => (u.email || '').trim().toLowerCase() === target);
    if (match) {
      return {
        id: match.id,
        app_metadata: { ...(match.app_metadata ?? {}) },
      };
    }
    if (data.users.length < 200) break;
    page += 1;
  }
  return null;
}

export async function syncSupabaseTeamClaims(params: {
  email: string;
  uid?: string;
  role: 'ROOT_ADMIN' | 'ADMIN' | 'TEAM' | null;
  status?: 'ACTIVE' | 'PAUSED' | 'REMOVED';
  branchId?: string;
  branchName?: string;
}): Promise<boolean> {
  const admin = getSupabaseAdminClient();
  if (!admin) return false;

  try {
    let targetUid = params.uid;
    let existingMeta: Record<string, unknown> = {};

    if (targetUid) {
      const { data } = await admin.auth.admin.getUserById(targetUid);
      existingMeta = { ...(data?.user?.app_metadata ?? {}) };
    } else {
      const found = await findSupabaseUserIdByEmail(admin, params.email);
      if (!found) return false;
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

    const { error } = await admin.auth.admin.updateUserById(targetUid, {
      app_metadata: nextAppMetadata,
    });
    if (error) {
      console.warn('[supabase] Could not sync user app_metadata claims:', error.message);
      return false;
    }
    return true;
  } catch (err) {
    console.warn(
      '[supabase] Failed syncing user claims:',
      err instanceof Error ? err.message : err
    );
    return false;
  }
}

export async function deleteSupabaseAuthUserAndUserData(uid: string): Promise<void> {
  const admin = getSupabaseAdminClient();
  if (!admin || !uid) return;

  await Promise.allSettled([
    admin.from('saved_fits').delete().eq('owner_id', uid),
    admin.from('product_likes').delete().eq('user_id', uid),
    admin.from('product_reviews').delete().eq('user_id', uid),
    admin.from('exclusive_waitlist').delete().eq('user_id', uid),
    admin.from('profiles').delete().eq('id', uid),
  ]);

  const { error } = await admin.auth.admin.deleteUser(uid);
  if (error) {
    console.warn('[supabase] Could not delete auth user:', error.message);
  }
}

export function resetSupabaseAdminClientForTests(): void {
  cachedAdminClient = null;
  cachedAdminSignature = '';
}
