import * as Sentry from '@sentry/react';

const SENSITIVE_KEYS = new Set([
  'authorization',
  'cookie',
  'password',
  'token',
  'accesstoken',
  'refreshtoken',
  'paymentmethodnonce',
  'verificationcode',
]);

let frontendSentryInitialized = false;

export function parseFrontendSentryDsn(rawDsn?: string | null): string | null {
  if (!rawDsn || typeof rawDsn !== 'string') return null;
  const trimmed = rawDsn.trim();
  if (!trimmed) return null;
  const upper = trimmed.toUpperCase();
  if (
    upper.startsWith('MY_') ||
    upper.startsWith('YOUR_') ||
    upper.includes('REPLACE_ME')
  ) {
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    const hasHttpProtocol = parsed.protocol === 'https:' || parsed.protocol === 'http:';
    const hasProjectPath = parsed.pathname.replace(/^\/+|\/+$/g, '').length > 0;
    if (!hasHttpProtocol || !parsed.hostname || !hasProjectPath) {
      return null;
    }
    return trimmed;
  } catch {
    return null;
  }
}

export function scrubFrontendSentryEvent<T extends {
  request?: {
    url?: string;
    headers?: Record<string, string>;
  };
  extra?: Record<string, unknown>;
}>(event: T): T {
  if (event.request?.headers) {
    const nextHeaders: Record<string, string> = {};
    for (const [key, value] of Object.entries(event.request.headers)) {
      nextHeaders[key] = SENSITIVE_KEYS.has(key.toLowerCase()) ? '[Filtered]' : value;
    }
    event.request.headers = nextHeaders;
  }
  if (event.request?.url) {
    try {
      const parsedUrl = new URL(event.request.url);
      for (const param of ['token', 'invite', 'code', 'access_token', 'refresh_token']) {
        if (parsedUrl.searchParams.has(param)) {
          parsedUrl.searchParams.set(param, '[Filtered]');
        }
      }
      event.request.url = parsedUrl.toString();
    } catch {
      // Leave relative or malformed URLs untouched
    }
  }
  if (event.extra) {
    const nextExtra: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(event.extra)) {
      nextExtra[key] = SENSITIVE_KEYS.has(key.toLowerCase()) ? '[Filtered]' : value;
    }
    event.extra = nextExtra;
  }
  return event;
}

export function initFrontendSentry(
  rawDsn: string | undefined = import.meta.env.VITE_SENTRY_DSN,
  mode: string = import.meta.env.MODE
): boolean {
  if (frontendSentryInitialized) return true;
  if (mode === 'test') return false;
  const dsn = parseFrontendSentryDsn(rawDsn);
  if (!dsn) return false;

  Sentry.init({
    dsn,
    environment: mode,
    integrations: [Sentry.browserTracingIntegration()],
    tracesSampleRate: mode === 'production' ? 0.2 : 0.0,
    ignoreErrors: [
      'WebSocket closed without opened.',
      /failed to connect to websocket/i,
    ],
    beforeSend(event) {
      return scrubFrontendSentryEvent(event);
    },
  });

  frontendSentryInitialized = true;
  return true;
}

export function isFrontendSentryEnabled(): boolean {
  return frontendSentryInitialized;
}

export function captureFrontendException(
  error: unknown,
  context: { componentStack?: string; source?: string } = {}
): void {
  if (!frontendSentryInitialized) return;
  const normalizedError = error instanceof Error ? error : new Error(String(error));
  Sentry.withScope((scope) => {
    if (context.source) {
      scope.setTag('source', context.source);
    }
    if (context.componentStack) {
      scope.setExtra('componentStack', context.componentStack);
    }
    Sentry.captureException(normalizedError);
  });
}
