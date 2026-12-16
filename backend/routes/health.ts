import { Router } from 'express';
import { getServerEnv } from '../config/env.ts';
import { getBraintreePaymentConfig } from '../payments.ts';
import { isValidSentryDsn } from '../services/sentry.ts';
import { getResolvedShopsState } from '../services/shops.ts';
import { isSupabaseBackendConfigured } from '../services/supabase.ts';
import { loadBackendState } from '../store.ts';

export function createHealthRouter() {
  const router = Router();

  router.get('/health', (_req, res) => {
    const started = Date.now();
    try {
      const env = getServerEnv();
      const state = loadBackendState();
      const resolvedShops = getResolvedShopsState(state);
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
          supabaseConfigured: isSupabaseBackendConfigured(),
          ordersCount: state.orders.length,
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
