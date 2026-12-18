import { Router } from 'express';
import { getServerEnv } from '../config/env.ts';
import { getBraintreePaymentConfig } from '../payments.ts';
import { countOrdersForHealthRepo, getResolvedShopsStateRepo } from '../services/repo.ts';
import { isValidSentryDsn } from '../services/sentry.ts';
import { isSupabaseBackendConfigured } from '../services/supabase.ts';

export function createHealthRouter() {
  const router = Router();

  router.get('/health', async (_req, res) => {
    const started = Date.now();
    try {
      const env = getServerEnv();
      const supabaseConfigured = isSupabaseBackendConfigured();
      if (env.NODE_ENV === 'production' && !supabaseConfigured) {
        res.status(503).json({
          ok: false,
          service: 'bernos-custom-backend',
          error: 'Production database configuration is required.',
        });
        return;
      }

      const [resolvedShops, ordersCount] = await Promise.all([
        getResolvedShopsStateRepo(),
        countOrdersForHealthRepo(),
      ]);
      const paymentCfg = getBraintreePaymentConfig({
        country: resolvedShops.activeShop.country,
        branchId: resolvedShops.activeShop.id,
      });

      res.json({
        ok: true,
        service: 'bernos-custom-backend',
        timestamp: Date.now(),
        latencyMs: Date.now() - started,
        checks: {
          storeLoaded: true,
          supabaseConfigured,
          ordersCount,
          activeShopId: resolvedShops.activeShopId,
          braintreeConfigured: paymentCfg.braintreeConfigured,
          sentryBackendConfigured: isValidSentryDsn(env.SENTRY_DSN),
          sentryFrontendConfigured: isValidSentryDsn(env.VITE_SENTRY_DSN),
        },
      });
    } catch {
      res.status(503).json({
        ok: false,
        service: 'bernos-custom-backend',
        error: 'Backend store health check failed.',
      });
    }
  });

  return router;
}
