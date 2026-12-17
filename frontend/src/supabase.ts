import { createClient, type SupabaseClient, type User as SupabaseUser } from '@supabase/supabase-js';

export interface BernosAuthUser {
  uid: string;
  email: string | null;
  emailVerified: boolean;
  phoneNumber: string | null;
  displayName: string | null;
  photoURL: string | null;
  providerIds: string[];
  appMetadata: {
    role?: string;
    rootAdmin?: boolean;
    branchId?: string;
    branchName?: string;
  };
}

export function normalizeClientEnv(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  let trimmed = raw.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    trimmed = trimmed.slice(1, -1).trim();
  }
  if (!trimmed) return '';
  const upper = trimmed.toUpperCase();
  if (
    upper === 'NULL' ||
    upper === 'UNDEFINED' ||
    upper === 'NONE' ||
    upper.startsWith('MY_') ||
    upper.startsWith('YOUR_') ||
    upper.includes('REPLACE_ME') ||
    /^__AISTUDIO_SECRET_[A-Z0-9_-]+__$/i.test(trimmed) ||
    /^<[^>]+>$/.test(trimmed) ||
    /^\[[^\]]+\]$/.test(trimmed)
  ) {
    return '';
  }
  return trimmed;
}

export function normalizeClientSupabaseUrl(raw: unknown): string {
  const cleaned = normalizeClientEnv(raw);
  if (!cleaned) return '';
  const candidate =
    !/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(cleaned) &&
    /^[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}(:\d+)?(\/.*)?$/.test(cleaned)
      ? `https://${cleaned}`
      : cleaned;
  try {
    const parsed = new URL(candidate);
    if ((parsed.protocol !== 'https:' && parsed.protocol !== 'http:') || !parsed.hostname) {
      return '';
    }
    return candidate;
  } catch {
    return '';
  }
}

const supabaseUrl = normalizeClientSupabaseUrl(
  (import.meta as unknown as { env?: Record<string, unknown> }).env?.VITE_SUPABASE_URL
);
const supabaseAnonKey = normalizeClientEnv(
  (import.meta as unknown as { env?: Record<string, unknown> }).env?.VITE_SUPABASE_ANON_KEY
);

export const isSupabaseConfigured = Boolean(supabaseUrl && supabaseAnonKey);

const inMemoryAuthStorageMap = new Map<string, string>();

const memoryAuthStorage = {
  getItem(key: string): string | null {
    return inMemoryAuthStorageMap.get(key) ?? null;
  },
  setItem(key: string, value: string): void {
    inMemoryAuthStorageMap.set(key, value);
  },
  removeItem(key: string): void {
    inMemoryAuthStorageMap.delete(key);
  },
};

export function purgeLegacyLocalStorageAuthTokens(): void {
  if (typeof window === 'undefined') return;
  try {
    for (const storage of [window.localStorage, window.sessionStorage]) {
      const keysToRemove: string[] = [];
      for (let i = 0; i < storage.length; i++) {
        const key = storage.key(i);
        if (key && /^sb-.*-auth-token/i.test(key)) {
          keysToRemove.push(key);
        }
      }
      for (const key of keysToRemove) {
        storage.removeItem(key);
      }
    }
  } catch {
    // Ignore storage access errors in sandboxed frames
  }
}

purgeLegacyLocalStorageAuthTokens();

export const supabase: SupabaseClient | null = isSupabaseConfigured
  ? createClient(supabaseUrl, supabaseAnonKey, {
      auth: {
        persistSession: false,
        storage: memoryAuthStorage,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    })
  : null;

export function toBernosAuthUser(sbUser: SupabaseUser | null | undefined): BernosAuthUser | null {
  if (!sbUser) return null;
  const userMeta = (sbUser.user_metadata ?? {}) as Record<string, unknown>;
  const appMeta = (sbUser.app_metadata ?? {}) as Record<string, unknown>;

  const providerIds: string[] = [];
  if (Array.isArray(sbUser.identities)) {
    for (const identity of sbUser.identities) {
      if (typeof identity?.provider === 'string') {
        providerIds.push(identity.provider);
      }
    }
  }
  if (typeof appMeta.provider === 'string' && !providerIds.includes(appMeta.provider)) {
    providerIds.push(appMeta.provider);
  }

  const displayNameRaw =
    (typeof userMeta.full_name === 'string' && userMeta.full_name.trim()) ||
    (typeof userMeta.name === 'string' && userMeta.name.trim()) ||
    (typeof userMeta.display_name === 'string' && userMeta.display_name.trim()) ||
    null;

  const photoURLRaw =
    (typeof userMeta.avatar_url === 'string' && userMeta.avatar_url.trim()) ||
    (typeof userMeta.picture === 'string' && userMeta.picture.trim()) ||
    null;

  return {
    uid: sbUser.id,
    email: typeof sbUser.email === 'string' ? sbUser.email : null,
    emailVerified: Boolean(sbUser.email_confirmed_at || sbUser.confirmed_at),
    phoneNumber: typeof sbUser.phone === 'string' && sbUser.phone.trim() ? sbUser.phone.trim() : null,
    displayName: displayNameRaw,
    photoURL: photoURLRaw,
    providerIds,
    appMetadata: {
      role: typeof appMeta.role === 'string' ? appMeta.role : undefined,
      rootAdmin: appMeta.rootAdmin === true,
      branchId: typeof appMeta.branchId === 'string' ? appMeta.branchId : undefined,
      branchName: typeof appMeta.branchName === 'string' ? appMeta.branchName : undefined,
    },
  };
}

function assertSupabaseClient(): SupabaseClient {
  if (!supabase) {
    throw new Error(
      'Supabase client is not configured yet. Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.'
    );
  }
  return supabase;
}

export function onBernosAuthStateChanged(
  callback: (user: BernosAuthUser | null) => void
): () => void {
  if (!supabase) {
    callback(null);
    return () => undefined;
  }

  let active = true;
  void supabase.auth
    .getSession()
    .then(({ data }) => {
      if (active) {
        callback(toBernosAuthUser(data.session?.user ?? null));
      }
    })
    .catch(() => {
      if (active) callback(null);
    });

  const { data: subscription } = supabase.auth.onAuthStateChange((_event, session) => {
    if (active) {
      callback(toBernosAuthUser(session?.user ?? null));
    }
  });

  return () => {
    active = false;
    subscription.subscription.unsubscribe();
  };
}

export async function getBernosAccessToken(forceRefresh = false): Promise<string | null> {
  if (!supabase) return null;
  if (forceRefresh) {
    const { data, error } = await supabase.auth.refreshSession();
    if (!error && data.session?.access_token) {
      return data.session.access_token;
    }
  }
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token ?? null;
}

export async function getCurrentBernosUser(): Promise<BernosAuthUser | null> {
  if (!supabase) return null;
  const { data } = await supabase.auth.getUser();
  return toBernosAuthUser(data.user ?? null);
}

export async function refreshCurrentBernosUser(): Promise<BernosAuthUser | null> {
  if (!supabase) return null;
  await supabase.auth.refreshSession().catch(() => undefined);
  const { data } = await supabase.auth.getUser();
  return toBernosAuthUser(data.user ?? null);
}

export async function signInWithGoogleSupabase(): Promise<void> {
  const client = assertSupabaseClient();
  const redirectTo = typeof window !== 'undefined' ? window.location.origin : undefined;
  const { error } = await client.auth.signInWithOAuth({
    provider: 'google',
    options: {
      redirectTo,
      queryParams: { prompt: 'select_account' },
    },
  });
  if (error) throw error;
}

export async function signInWithEmailSupabase(
  email: string,
  password: string
): Promise<{ user: BernosAuthUser | null; accessToken: string | null }> {
  const client = assertSupabaseClient();
  const { data, error } = await client.auth.signInWithPassword({
    email: email.trim(),
    password,
  });
  if (error) throw error;
  return {
    user: toBernosAuthUser(data.user),
    accessToken: data.session?.access_token ?? null,
  };
}

export async function signUpWithEmailSupabase(params: {
  email: string;
  password: string;
  displayName?: string;
}): Promise<{ user: BernosAuthUser | null; accessToken: string | null }> {
  const client = assertSupabaseClient();
  const redirectTo = typeof window !== 'undefined' ? window.location.origin : undefined;
  const { data, error } = await client.auth.signUp({
    email: params.email.trim(),
    password: params.password,
    options: {
      emailRedirectTo: redirectTo,
      data: params.displayName?.trim()
        ? { full_name: params.displayName.trim().slice(0, 80) }
        : undefined,
    },
  });
  if (error) throw error;
  return {
    user: toBernosAuthUser(data.user),
    accessToken: data.session?.access_token ?? null,
  };
}

export async function resendEmailVerificationSupabase(email: string): Promise<void> {
  const client = assertSupabaseClient();
  const redirectTo = typeof window !== 'undefined' ? window.location.origin : undefined;
  const { error } = await client.auth.resend({
    type: 'signup',
    email: email.trim(),
    options: {
      emailRedirectTo: redirectTo,
    },
  });
  if (error) throw error;
}

export async function sendPasswordResetSupabase(email: string): Promise<void> {
  const client = assertSupabaseClient();
  const redirectTo = typeof window !== 'undefined' ? window.location.href : undefined;
  const { error } = await client.auth.resetPasswordForEmail(email.trim(), {
    redirectTo,
  });
  if (error) throw error;
}

export async function sendPhoneOtpSupabase(phoneE164: string): Promise<void> {
  const client = assertSupabaseClient();
  const { error } = await client.auth.signInWithOtp({
    phone: phoneE164,
  });
  if (error) throw error;
}

export async function verifyPhoneOtpSupabase(
  phoneE164: string,
  code: string
): Promise<BernosAuthUser | null> {
  const client = assertSupabaseClient();
  const { data, error } = await client.auth.verifyOtp({
    phone: phoneE164,
    token: code,
    type: 'sms',
  });
  if (error) throw error;
  return toBernosAuthUser(data.user);
}

export async function signOutSupabase(): Promise<void> {
  if (!supabase) return;
  const { error } = await supabase.auth.signOut();
  if (error) throw error;
}
