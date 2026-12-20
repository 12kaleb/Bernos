import 'dotenv/config';
import fs from 'fs';
import { createServer as createHttpServer } from 'http';
import path from 'path';
import express, { type NextFunction, type Request, type Response } from 'express';
import { getServerEnv } from './config/env.ts';
import { createAuthMiddleware, type TokenVerifierFn } from './middleware/auth.ts';
import { attachRequestLogger, reportBackendError } from './middleware/logger.ts';
import {
  buildCorsMiddleware,
  buildSecurityHelmet,
  createRateLimiters,
} from './middleware/security.ts';
import { createAccountRouter } from './routes/account.ts';
import { createCatalogRouter } from './routes/catalog.ts';
import { createCommerceRouter } from './routes/commerce.ts';
import { createHealthRouter } from './routes/health.ts';
import { createLookbookRouter } from './routes/lookbook.ts';
import { createOrdersRouter } from './routes/orders.ts';
import { createPaymentsRouter } from './routes/payments.ts';
import { createShopsRouter } from './routes/shops.ts';
import { createTeamRouter } from './routes/team.ts';
import { createUploadsRouter } from './routes/uploads.ts';
import { createWaitlistRouter } from './routes/waitlist.ts';
import { runPaymentReconciliation } from './services/reconciliation.ts';
import {
  initBackendSentry,
  setupBackendSentryExpressErrorHandler,
} from './services/sentry.ts';

export interface BackendAppOptions {
  verifyToken?: TokenVerifierFn;
  verifyTokenStrict?: TokenVerifierFn;
  rootAdminEmail?: string | null;
  disableEmailSend?: boolean;
  disableRateLimits?: boolean;
  braintreeGateway?: import('braintree').BraintreeGateway;
}

export function createBernosBackendApp(options?: BackendAppOptions) {
  // Validate env at app startup (throws immediately on malformed critical config)
  getServerEnv();
  initBackendSentry();

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use(attachRequestLogger);
  app.use(buildSecurityHelmet());
  app.use(buildCorsMiddleware());

  const limiters = createRateLimiters(Boolean(options?.disableRateLimits));
  app.use('/api', limiters.globalApiLimiter);

  const auth = createAuthMiddleware({
    verifyToken: options?.verifyToken,
    verifyTokenStrict: options?.verifyTokenStrict,
    rootAdminEmail: options?.rootAdminEmail,
  });

  // 8 MB upload parser lives exclusively on uploads router; mount before global 100 KB parser
  app.use('/api', createUploadsRouter(auth.requireAdminAuth));

  // Root-Admin-only catalog routes accept up to 2 MB so inline image data URLs (<= 500 KB) succeed
  app.use(
    '/api',
    express.json({ limit: '2mb' }),
    createCatalogRouter(auth.requireRootAdminAuth)
  );

  // Braintree webhook uses urlencoded form body; mount payments before global JSON parser
  app.use(
    '/api',
    express.json({ limit: '100kb' }),
    createPaymentsRouter({
      auth,
      paymentTokenLimiter: limiters.paymentTokenLimiter,
      guestOrderLimiter: limiters.guestOrderLimiter,
      disableEmailSend: options?.disableEmailSend,
      braintreeGateway: options?.braintreeGateway,
    })
  );

  app.use('/api', express.json({ limit: '100kb' }));
  app.use('/api', createHealthRouter());
  app.use('/api', createAccountRouter(auth));
  app.use('/api', createCommerceRouter({ auth, disableEmailSend: options?.disableEmailSend }));
  app.use('/api', createShopsRouter(auth.requireRootAdminAuth));
  app.use('/api', createLookbookRouter(auth.requireRootAdminAuth));
  app.use('/api', createWaitlistRouter(auth));
  app.use(
    '/api',
    createTeamRouter({
      auth,
      inviteActionLimiter: limiters.inviteActionLimiter,
      rootAdminEmail: options?.rootAdminEmail,
      disableEmailSend: options?.disableEmailSend,
    })
  );
  app.use(
    '/api',
    createOrdersRouter({
      auth,
      orderTrackLimiter: limiters.orderTrackLimiter,
      guestOrderLimiter: limiters.guestOrderLimiter,
      disableEmailSend: options?.disableEmailSend,
    })
  );

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  setupBackendSentryExpressErrorHandler(app);

  app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
    const message = err instanceof Error ? err.message : 'Unexpected server error.';
    if (message === 'CORS_ORIGIN_NOT_ALLOWED') {
      res.status(403).json({ error: 'Origin not allowed by CORS policy.' });
      return;
    }
    if (message.includes('entity too large')) {
      res.status(413).json({ error: 'Request payload exceeds allowed size limit.' });
      return;
    }
    void reportBackendError(err, {
      requestId: (req as { requestId?: string }).requestId,
      route: req.path,
    });
    res.status(500).json({ error: 'Internal server error.' });
  });

  return app;
}

export async function startServer(): Promise<void> {
  const env = getServerEnv();
  initBackendSentry();
  const app = createBernosBackendApp();
  const isProduction = env.NODE_ENV === 'production';
  const port = isProduction ? env.PORT : 3000;

  const httpServer = createHttpServer(app);

  if (isProduction) {
    const distDir = path.resolve(process.cwd(), 'dist');
    const indexHtmlPath = path.resolve(distDir, 'index.html');
    if (fs.existsSync(indexHtmlPath)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(indexHtmlPath);
      });
    } else {
      app.get('/', (_req, res) => {
        res.json({
          ok: true,
          service: 'bernos-custom-backend',
          health: '/api/health',
        });
      });
      app.use((_req, res) => {
        res.status(404).json({ error: 'Not found.' });
      });
    }
  } else {
    const hmrDisabled = process.env.DISABLE_HMR === 'true';
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ws: hmrDisabled ? false : { server: httpServer },
      },
      appType: 'spa',
    });

    if (hmrDisabled) {
      app.get('/@vite/client', async (_req, res, next) => {
        try {
          const transformed = await vite.transformRequest('/@vite/client');
          if (!transformed) {
            next();
            return;
          }
          const silentClient = transformed.code.replace(
            'transport.connect(createHMRHandler(handleMessage));',
            '/* HMR disabled via DISABLE_HMR */'
          );
          res.type('application/javascript').send(silentClient);
        } catch (err) {
          next(err);
        }
      });
    }

    app.use(vite.middlewares);
  }

  // Run payment & expiry reconciliation on startup and every 5 minutes (unref so process exits cleanly)
  void runPaymentReconciliation('startup-reconciler').catch(() => {});
  const reconcileInterval = setInterval(() => {
    void runPaymentReconciliation().catch(() => {});
  }, 5 * 60 * 1000);
  reconcileInterval.unref();

  httpServer.listen(port, '0.0.0.0', () => {
    console.log(`Bernos storefront & hardened backend listening on http://0.0.0.0:${port}`);
  });
}

const isDirectExecution =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(process.cwd(), 'backend', 'server.ts');

if (isDirectExecution) {
  void startServer();
}
