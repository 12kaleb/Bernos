import { Router } from 'express';
import { getFirebaseProjectConfig } from '../middleware/auth.ts';
import { getBraintreePaymentConfig } from '../payments.ts';
import { getResolvedShopsState } from '../services/shops.ts';
import { loadBackendState } from '../store.ts';

export function createHealthRouter() {
  const router = Router();

  router.get('/health', (_req, res) => {
    const started = Date.now();
    try {
      const state = loadBackendState();
      const firebaseConfig = getFirebaseProjectConfig();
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
          firebaseProjectConfigured: Boolean(firebaseConfig.projectId),
          ordersCount: state.orders.length,
          activeShopId: resolvedShops.activeShopId,
          activeBranchGateway: paymentCfg.activeBranchGateway,
          braintreeConfigured: paymentCfg.braintreeConfigured,
          chapaConfigured: paymentCfg.chapaConfigured,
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
