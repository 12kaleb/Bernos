import { z } from 'zod';

function normalizeOptionalEnv(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const upper = trimmed.toUpperCase();
  if (
    upper.startsWith('MY_') ||
    upper.startsWith('YOUR_') ||
    upper.includes('REPLACE_ME')
  ) {
    return undefined;
  }
  return trimmed;
}

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  APP_URL: z.preprocess(
    (val) => normalizeOptionalEnv(typeof val === 'string' ? val : undefined),
    z.string().url().optional()
  ),
  ROOT_ADMIN_EMAIL: z.preprocess(
    (val) => {
      const cleaned = normalizeOptionalEnv(typeof val === 'string' ? val : undefined);
      return cleaned ? cleaned.toLowerCase() : undefined;
    },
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
    (val) => normalizeOptionalEnv(typeof val === 'string' ? val : undefined),
    z.string().min(6).max(128).optional()
  ),
  BRAINTREE_PUBLIC_KEY: z.preprocess(
    (val) => normalizeOptionalEnv(typeof val === 'string' ? val : undefined),
    z.string().min(6).max(128).optional()
  ),
  BRAINTREE_PRIVATE_KEY: z.preprocess(
    (val) => normalizeOptionalEnv(typeof val === 'string' ? val : undefined),
    z.string().min(6).max(128).optional()
  ),
  CHAPA_SECRET_KEY: z.preprocess(
    (val) => normalizeOptionalEnv(typeof val === 'string' ? val : undefined),
    z.string().min(8).max(200).optional()
  ),
  CHAPA_WEBHOOK_SECRET: z.preprocess(
    (val) => normalizeOptionalEnv(typeof val === 'string' ? val : undefined),
    z.string().min(8).max(200).optional()
  ),
  USD_TO_ETB_RATE: z.coerce.number().min(1).max(5000).default(130),
  RESEND_API_KEY: z.preprocess(
    (val) => normalizeOptionalEnv(typeof val === 'string' ? val : undefined),
    z.string().min(8).optional()
  ),
  EMAIL_FROM: z.preprocess(
    (val) => normalizeOptionalEnv(typeof val === 'string' ? val : undefined),
    z.string().min(3).max(160).optional()
  ),
  SENTRY_DSN: z.preprocess(
    (val) => normalizeOptionalEnv(typeof val === 'string' ? val : undefined),
    z.string().url().optional()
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
