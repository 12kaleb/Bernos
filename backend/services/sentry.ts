import * as Sentry from '@sentry/node';
import type { Express } from 'express';
import { getServerEnv } from '../config/env.ts';

const REDACTED_KEYS = new Set([
  'authorization',
  'cookie',
  'set-cookie',
  'x-api-key',
  'idempotency-key',
  'password',
  'secret',
  'token',
  'accesstoken',
  'refreshtoken',
  'paymentmethodnonce',
  'verificationcode',
  'service_role',
]);

let backendSentryInitialized = false;

export function isValidSentryDsn(rawDsn?: string | null): boolean {
  if (!rawDsn || typeof rawDsn !== 'string') return false;
  const trimmed = rawDsn.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    const hasHttpProtocol = parsed.protocol === 'https:' || parsed.protocol === 'http:';
    const hasProjectPath = parsed.pathname.replace(/^\/+|\/+$/g, '').length > 0;
    return hasHttpProtocol && Boolean(parsed.hostname) && hasProjectPath;
  } catch {
    return false;
  }
}

export function extractSentryConnectOrigin(rawDsn?: string | null): string | null {
  if (!isValidSentryDsn(rawDsn)) return null;
  try {
    return new URL(rawDsn!.trim()).origin;
  } catch {
    return null;
  }
}

export function redactSensitiveSentryRecord(
  input: Record<string, unknown> | undefined
): Record<string, unknown> | undefined {
  if (!input || typeof input !== 'object') return input;
  const sanitized: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    const normalizedKey = key.toLowerCase();
    if (REDACTED_KEYS.has(normalizedKey)) {
      sanitized[key] = '[Filtered]';
    } else if (value && typeof value === 'object' && !Array.isArray(value)) {
      sanitized[key] = redactSensitiveSentryRecord(value as Record<string, unknown>);
    } else {
      sanitized[key] = value;
    }
  }
  return sanitized;
}

export function sanitizeBackendSentryEvent<T extends {
  request?: {
    headers?: Record<string, string>;
    data?: unknown;
    cookies?: Record<string, string>;
  };
}>(event: T): T {
  if (event.request) {
    if (event.request.headers) {
      event.request.headers = redactSensitiveSentryRecord(
        event.request.headers
      ) as Record<string, string>;
    }
    if (event.request.cookies) {
      event.request.cookies = { redacted: '[Filtered]' };
    }
    if (event.request.data && typeof event.request.data === 'object' && !Array.isArray(event.request.data)) {
      event.request.data = redactSensitiveSentryRecord(
        event.request.data as Record<string, unknown>
      );
    }
  }
  return event;
}

export function initBackendSentry(): boolean {
  if (backendSentryInitialized) return true;
  const env = getServerEnv();
  if (env.NODE_ENV === 'test') return false;
  if (!isValidSentryDsn(env.SENTRY_DSN)) return false;

  Sentry.init({
    dsn: env.SENTRY_DSN,
    environment: env.NODE_ENV,
    tracesSampleRate: env.NODE_ENV === 'production' ? 0.2 : 0.0,
    beforeSend(event) {
      return sanitizeBackendSentryEvent(event);
    },
  });

  backendSentryInitialized = true;
  return true;
}

export function isBackendSentryEnabled(): boolean {
  return backendSentryInitialized && isValidSentryDsn(getServerEnv().SENTRY_DSN);
}

export function setupBackendSentryExpressErrorHandler(app: Express): void {
  if (!isBackendSentryEnabled()) return;
  Sentry.setupExpressErrorHandler(app);
}

export function captureBackendException(
  error: unknown,
  context: { requestId?: string; route?: string; extra?: Record<string, unknown> } = {}
): void {
  if (!isBackendSentryEnabled()) return;
  const normalizedError = error instanceof Error ? error : new Error(String(error));
  Sentry.withScope((scope) => {
    if (context.requestId) {
      scope.setTag('requestId', context.requestId);
    }
    if (context.route) {
      scope.setTag('route', context.route);
    }
    if (context.extra) {
      scope.setExtras(redactSensitiveSentryRecord(context.extra) ?? {});
    }
    Sentry.captureException(normalizedError);
  });
}
