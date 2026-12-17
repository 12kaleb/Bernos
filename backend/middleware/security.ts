import cors from 'cors';
import type { RequestHandler } from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import { getServerEnv } from '../config/env.ts';
import { extractSentryConnectOrigin } from '../services/sentry.ts';

export function buildSecurityHelmet(): RequestHandler {
  const env = getServerEnv();
  const isDev = env.NODE_ENV !== 'production';
  const sentryFrontendOrigin = extractSentryConnectOrigin(env.VITE_SENTRY_DSN);
  return helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        baseUri: ["'self'"],
        objectSrc: ["'none'"],
        formAction: ["'self'"],
        scriptSrcAttr: ["'none'"],
        scriptSrc: [
          "'self'",
          ...(isDev ? ["'unsafe-inline'"] : []),
          'https://js.braintreegateway.com',
          'https://assets.braintreegateway.com',
          'https://www.paypal.com',
          'https://www.paypalobjects.com',
        ],
        styleSrc: ["'self'", "'unsafe-inline'", 'https://assets.braintreegateway.com'],
        fontSrc: ["'self'", 'data:'],
        imgSrc: ["'self'", 'data:', 'blob:', 'https:'],
        connectSrc: [
          "'self'",
          ...(isDev ? ['ws:', 'wss:'] : []),
          'https://*.supabase.co',
          'wss://*.supabase.co',
          'https://*.braintreegateway.com',
          'https://*.braintree-api.com',
          'https://api.sandbox.paypal.com',
          'https://api.paypal.com',
          'https://www.paypal.com',
          'https://*.cardinalcommerce.com',
          'https://api.mapbox.com',
          'https://events.mapbox.com',
          'https://*.sentry.io',
          ...(sentryFrontendOrigin ? [sentryFrontendOrigin] : []),
        ],
        frameSrc: [
          "'self'",
          'https://*.braintreegateway.com',
          'https://www.paypal.com',
          'https://www.sandbox.paypal.com',
          'https://*.cardinalcommerce.com',
          'https://*.supabase.co',
        ],
        workerSrc: ["'self'", 'blob:'],
        frameAncestors: isDev
          ? [
              "'self'",
              'https://aistudio.google.com',
              'https://*.googleusercontent.com',
              'https://*.google.com',
            ]
          : ["'self'"],
        ...(isDev ? { upgradeInsecureRequests: null } : {}),
      },
    },
    crossOriginEmbedderPolicy: false,
    crossOriginResourcePolicy: { policy: 'cross-origin' },
    xContentTypeOptions: true,
    // In non-production AI Studio preview iframes, frameAncestors constrains embedding;
    // in production also enforce X-Frame-Options: SAMEORIGIN.
    frameguard: isDev ? false : { action: 'sameorigin' },
  });
}

export function buildCorsMiddleware(): RequestHandler {
  const env = getServerEnv();
  return cors({
    origin: (origin, callback) => {
      if (!origin) {
        callback(null, true);
        return;
      }
      if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)) {
        callback(null, true);
        return;
      }
      if (env.corsOrigins.includes(origin.replace(/\/+$/, ''))) {
        callback(null, true);
        return;
      }
      if (env.NODE_ENV !== 'production' && env.corsOrigins.length === 0) {
        callback(null, true);
        return;
      }
      callback(new Error('CORS_ORIGIN_NOT_ALLOWED'));
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Request-Id', 'Idempotency-Key'],
  });
}

export function createRateLimiters(disableLimits = false) {
  const noop: RequestHandler = (_req, _res, next) => next();
  if (disableLimits) {
    return {
      globalApiLimiter: noop,
      orderTrackLimiter: noop,
      paymentTokenLimiter: noop,
      guestOrderLimiter: noop,
      inviteActionLimiter: noop,
    };
  }

  return {
    globalApiLimiter: rateLimit({
      windowMs: 60 * 1000,
      max: 180,
      standardHeaders: true,
      legacyHeaders: false,
      message: { error: 'Too many requests. Please wait a moment and try again.' },
    }),
    orderTrackLimiter: rateLimit({
      windowMs: 15 * 60 * 1000,
      max: 25,
      standardHeaders: true,
      legacyHeaders: false,
      message: {
        error: 'Too many tracking lookup attempts from this network. Try again in 15 minutes.',
      },
    }),
    paymentTokenLimiter: rateLimit({
      windowMs: 5 * 60 * 1000,
      max: 30,
      standardHeaders: true,
      legacyHeaders: false,
      message: {
        error: 'Too many payment token requests. Pause briefly before retrying checkout.',
      },
    }),
    guestOrderLimiter: rateLimit({
      windowMs: 15 * 60 * 1000,
      max: 20,
      standardHeaders: true,
      legacyHeaders: false,
      message: {
        error: 'Order submission limit reached from this network. Please try again shortly.',
      },
    }),
    inviteActionLimiter: rateLimit({
      windowMs: 15 * 60 * 1000,
      max: 40,
      standardHeaders: true,
      legacyHeaders: false,
      message: {
        error: 'Too many team invitation requests. Wait a few minutes before retrying.',
      },
    }),
  };
}
