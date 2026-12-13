import 'dotenv/config';
import path from 'path';
import express, { type NextFunction, type Request, type Response } from 'express';
import { getServerEnv } from './server/config/env.ts';
import { createAuthMiddleware, type TokenVerifierFn } from './server/middleware/auth.ts';
import { attachRequestLogger, reportBackendError } from './server/middleware/logger.ts';
import {
  buildCorsMiddleware,
  buildSecurityHelmet,
  createRateLimiters,
} from './server/middleware/security.ts';
import { createAccountRouter } from './server/routes/account.ts';
import { createHealthRouter } from './server/routes/health.ts';
import { createLookbookRouter } from './server/routes/lookbook.ts';
import { createOrdersRouter } from './server/routes/orders.ts';
import { createPaymentsRouter } from './server/routes/payments.ts';
import { createShopsRouter } from './server/routes/shops.ts';
import { createTeamRouter } from './server/routes/team.ts';
import { createUploadsRouter } from './server/routes/uploads.ts';
import { createWaitlistRouter } from './server/routes/waitlist.ts';
import { runPaymentReconciliation } from './server/services/reconciliation.ts';

export interface BackendAppOptions {
  verifyToken?: TokenVerifierFn;
  rootAdminEmail?: string | null;
  disableEmailSend?: boolean;
  disableRateLimits?: boolean;
}

export function createBernosBackendApp(options?: BackendAppOptions) {
  // Validate env at app startup (throws immediately on malformed critical config)
  getServerEnv();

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
    rootAdminEmail: options?.rootAdminEmail,
  });

  // 8 MB upload parser lives exclusively on uploads router; mount before global 100 KB parser
  app.use('/api', createUploadsRouter(auth.requireAdminAuth));

  // Braintree webhook uses urlencoded form body; mount payments before global JSON parser
  app.use(
    '/api',
    express.json({ limit: '100kb' }),
    createPaymentsRouter({
      auth,
      paymentTokenLimiter: limiters.paymentTokenLimiter,
      guestOrderLimiter: limiters.guestOrderLimiter,
      disableEmailSend: options?.disableEmailSend,
    })
  );

  app.use('/api', express.json({ limit: '100kb' }));
  app.use('/api', createHealthRouter());
  app.use('/api', createAccountRouter(auth));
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

async function startServer(): Promise<void> {
  const env = getServerEnv();
  const app = createBernosBackendApp();
  const port = env.PORT;
  const isProduction = env.NODE_ENV === 'production';

  if (isProduction) {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  // Daily payment reconciliation timer (unref so process exits cleanly)
  const reconcileInterval = setInterval(() => {
    void runPaymentReconciliation().catch(() => {});
  }, 24 * 60 * 60 * 1000);
  reconcileInterval.unref();

  app.listen(port, '0.0.0.0', () => {
    console.log(`Bernos storefront & hardened backend listening on http://0.0.0.0:${port}`);
  });
}

const isDirectExecution =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(process.cwd(), 'server.ts');

if (isDirectExecution) {
  void startServer();
}
