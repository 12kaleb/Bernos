import { z } from 'zod';

function stripMatchingQuotes(value: string): string {
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    return value.slice(1, -1).trim();
  }
  return value;
}

function normalizeOptionalEnv(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const trimmed = stripMatchingQuotes(raw.trim());
  if (!trimmed) return undefined;
  const upper = trimmed.toUpperCase();
  if (
    upper === 'NULL' ||
    upper === 'UNDEFINED' ||
    upper === 'NONE' ||
    upper.startsWith('MY_') ||
    upper.startsWith('YOUR_') ||
    upper.includes('REPLACE_ME') ||
    /^__AISTUDIO_SECRET_[A-Z0-9_-]+__$/i.test(trimmed) ||
    (/^<[^>]+>$/.test(trimmed)) ||
    (/^\[[^\]]+\]$/.test(trimmed))
  ) {
    return undefined;
  }
  return trimmed;
}

const warnedInvalidEnvKeys = new Set<string>();

function warnInvalidOptionalEnv(key: string, reason: string): void {
  if (process.env.NODE_ENV === 'test' || warnedInvalidEnvKeys.has(key)) return;
  warnedInvalidEnvKeys.add(key);
  console.warn(`[env] Ignoring invalid optional ${key} (${reason}).`);
}

function normalizeOptionalUrl(
  key: string,
  raw: unknown
): string | undefined {
  const cleaned = normalizeOptionalEnv(typeof raw === 'string' ? raw : undefined);
  if (!cleaned) return undefined;

  let candidate = cleaned;
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(candidate)) {
    if (/^(localhost|127\.0\.0\.1)(:\d+)?(\/.*)?$/i.test(candidate)) {
      candidate = `http://${candidate}`;
    } else if (/^[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}(:\d+)?(\/.*)?$/.test(candidate)) {
      candidate = `https://${candidate}`;
    }
  }

  try {
    const parsed = new URL(candidate);
    if ((parsed.protocol !== 'https:' && parsed.protocol !== 'http:') || !parsed.hostname) {
      warnInvalidOptionalEnv(key, 'expected http or https URL');
      return undefined;
    }
    return candidate;
  } catch {
    warnInvalidOptionalEnv(key, 'expected a valid URL');
    return undefined;
  }
}

function normalizeOptionalEmail(
  key: string,
  raw: unknown
): string | undefined {
  const cleaned = normalizeOptionalEnv(typeof raw === 'string' ? raw : undefined);
  if (!cleaned) return undefined;
  const lower = cleaned.toLowerCase();
  const parsed = z.string().email().safeParse(lower);
  if (!parsed.success) {
    warnInvalidOptionalEnv(key, 'expected a valid email address');
    return undefined;
  }
  return parsed.data;
}

function normalizeOptionalBoundedString(
  key: string,
  raw: unknown,
  min: number,
  max: number
): string | undefined {
  const cleaned = normalizeOptionalEnv(typeof raw === 'string' ? raw : undefined);
  if (!cleaned) return undefined;
  if (cleaned.length < min || cleaned.length > max) {
    warnInvalidOptionalEnv(key, `expected ${min}-${max} characters`);
    return undefined;
  }
  return cleaned;
}

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  APP_URL: z.preprocess(
    (val) => normalizeOptionalUrl('APP_URL', val),
    z.string().url().optional()
  ),
  ROOT_ADMIN_EMAIL: z.preprocess(
    (val) => normalizeOptionalEmail('ROOT_ADMIN_EMAIL', val),
    z.string().email().optional()
  ),
  ALLOWED_CORS_ORIGINS: z.preprocess(
    (val) => normalizeOptionalEnv(typeof val === 'string' ? val : undefined),
    z.string().optional()
  ),
  BRAINTREE_ENVIRONMENT: z
    .enum(['sandbox', 'production', 'live', 'prod'])
    .default('sandbox'),
  BRAINTREE_MERCHANT_ID: z.preprocess(
    (val) => normalizeOptionalBoundedString('BRAINTREE_MERCHANT_ID', val, 6, 128),
    z.string().min(6).max(128).optional()
  ),
  BRAINTREE_PUBLIC_KEY: z.preprocess(
    (val) => normalizeOptionalBoundedString('BRAINTREE_PUBLIC_KEY', val, 6, 128),
    z.string().min(6).max(128).optional()
  ),
  BRAINTREE_PRIVATE_KEY: z.preprocess(
    (val) => normalizeOptionalBoundedString('BRAINTREE_PRIVATE_KEY', val, 6, 128),
    z.string().min(6).max(128).optional()
  ),
  RESEND_API_KEY: z.preprocess(
    (val) => normalizeOptionalBoundedString('RESEND_API_KEY', val, 8, 512),
    z.string().min(8).max(512).optional()
  ),
  EMAIL_FROM: z.preprocess(
    (val) => normalizeOptionalBoundedString('EMAIL_FROM', val, 3, 160),
    z.string().min(3).max(160).optional()
  ),
  SENTRY_DSN: z.preprocess(
    (val) => normalizeOptionalUrl('SENTRY_DSN', val),
    z.string().url().optional()
  ),
  VITE_SENTRY_DSN: z.preprocess(
    (val) => normalizeOptionalUrl('VITE_SENTRY_DSN', val),
    z.string().url().optional()
  ),
  SUPABASE_URL: z.preprocess(
    (val) => normalizeOptionalUrl('SUPABASE_URL', val),
    z.string().url().optional()
  ),
  SUPABASE_ANON_KEY: z.preprocess(
    (val) => normalizeOptionalBoundedString('SUPABASE_ANON_KEY', val, 20, 1024),
    z.string().min(20).max(1024).optional()
  ),
  SUPABASE_SERVICE_ROLE_KEY: z.preprocess(
    (val) => normalizeOptionalBoundedString('SUPABASE_SERVICE_ROLE_KEY', val, 20, 2048),
    z.string().min(20).max(2048).optional()
  ),
  SUPABASE_JWT_SECRET: z.preprocess(
    (val) => normalizeOptionalBoundedString('SUPABASE_JWT_SECRET', val, 16, 512),
    z.string().min(16).max(512).optional()
  ),
  VITE_SUPABASE_URL: z.preprocess(
    (val) => normalizeOptionalUrl('VITE_SUPABASE_URL', val),
    z.string().url().optional()
  ),
  VITE_SUPABASE_ANON_KEY: z.preprocess(
    (val) => normalizeOptionalBoundedString('VITE_SUPABASE_ANON_KEY', val, 20, 1024),
    z.string().min(20).max(1024).optional()
  ),
});

export type ValidatedServerEnv = z.infer<typeof EnvSchema> & {
  corsOrigins: string[];
};

let cachedEnv: ValidatedServerEnv | null = null;

export function getServerEnv(forceReload = false): ValidatedServerEnv {
  if (cachedEnv && !forceReload) return cachedEnv;
  const parsed = EnvSchema.safeParse(process.env);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join('.') || 'env'}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid environment configuration: ${details}`);
  }
  const corsOrigins = (parsed.data.ALLOWED_CORS_ORIGINS ?? '')
    .split(',')
    .map((origin) => origin.trim().replace(/\/+$/, ''))
    .filter((origin) => /^https?:\/\//i.test(origin));

  if (parsed.data.APP_URL) {
    const normalizedAppUrl = parsed.data.APP_URL.replace(/\/+$/, '');
    if (!corsOrigins.includes(normalizedAppUrl)) {
      corsOrigins.push(normalizedAppUrl);
    }
  }

  if (parsed.data.NODE_ENV === 'production') {
    const supabaseUrl = parsed.data.SUPABASE_URL ?? parsed.data.VITE_SUPABASE_URL;
    if (!supabaseUrl || !parsed.data.SUPABASE_SERVICE_ROLE_KEY) {
      throw new Error(
        'PRODUCTION_DATABASE_REQUIRED: SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be configured when NODE_ENV=production. Local file storage fallback is disabled in production.'
      );
    }
    if (!parsed.data.APP_URL) {
      console.warn(
        '[env] APP_URL is not configured in production; public email/callback links will fall back to configured CORS origins or localhost.'
      );
    }
  }

  cachedEnv = {
    ...parsed.data,
    corsOrigins,
  };
  return cachedEnv;
}

export function resetServerEnvCacheForTests(): void {
  cachedEnv = null;
}

export function getConfiguredRootAdminEmail(): string | null {
  return getServerEnv().ROOT_ADMIN_EMAIL ?? null;
}
