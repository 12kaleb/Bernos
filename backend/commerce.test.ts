import assert from 'node:assert/strict';
import http from 'node:http';
import { describe, it } from 'node:test';
import type { PromoCodeRecord } from '../shared/types.ts';
import { ALL_CLOTHES } from '../shared/catalog.ts';
import {
  escapeCsvCell,
  formatStockInventoryCsv,
  formatWaitlistRosterCsv,
} from '../frontend/src/utils/csvExport.ts';
import { sanitizeColorVariants } from '../frontend/src/utils/adminCatalog.ts';
import { createBernosBackendApp } from './server.ts';
import { computeAdminAnalytics } from './services/analytics.ts';
import {
  detectRestockedTransition,
  evaluatePromoCode,
  notifyPendingRestockAlertsForStockChange,
  upsertRestockAlert,
} from './services/commerce.ts';
import { resetExtraCatalogCacheForTests } from './services/utils.ts';
import {
  loadBackendState,
  resetBackendStateCacheForTests,
  saveBackendStateLocally,
} from './store.ts';

function makePromo(overrides: Partial<PromoCodeRecord> = {}): PromoCodeRecord {
  const now = Date.now();
  return {
    code: 'DROP10',
    label: 'Drop 10% Off',
    type: 'PERCENT',
    value: 10,
    minSubtotalCents: 0,
    usedCount: 0,
    active: true,
    createdBy: 'root@bernos.test',
    createdAtMs: now,
    updatedAtMs: now,
    ...overrides,
  };
}

describe('evaluatePromoCode pure pricing rules', () => {
  it('computes percent and fixed-cents discounts accurately', () => {
    const pct = evaluatePromoCode(makePromo({ type: 'PERCENT', value: 15 }), 10_000);
    assert.equal(pct.ok, true);
    if (pct.ok) {
      assert.equal(pct.quote.discountCents, 1_500);
      assert.equal(pct.quote.finalSubtotalCents, 8_500);
      assert.equal(pct.quote.discount, 15);
      assert.equal(pct.quote.finalSubtotal, 85);
    }

    const fixed = evaluatePromoCode(
      makePromo({ code: 'SAVE20', type: 'FIXED_CENTS', value: 2_000 }),
      9_500
    );
    assert.equal(fixed.ok, true);
    if (fixed.ok) {
      assert.equal(fixed.quote.discountCents, 2_000);
      assert.equal(fixed.quote.finalSubtotalCents, 7_500);
    }
  });

  it('rejects unknown, inactive, expired, exhausted, empty cart, and under-minimum orders', () => {
    assert.equal(evaluatePromoCode(undefined, 9_500).ok, false);
    assert.equal(evaluatePromoCode(makePromo({ active: false }), 9_500).ok, false);
    assert.equal(
      evaluatePromoCode(makePromo({ expiresAtMs: Date.now() - 1000 }), 9_500).ok,
      false
    );
    assert.equal(
      evaluatePromoCode(makePromo({ maxUses: 5, usedCount: 5 }), 9_500).ok,
      false
    );
    assert.equal(evaluatePromoCode(makePromo(), 0).ok, false);
    assert.equal(
      evaluatePromoCode(makePromo({ minSubtotalCents: 15_000 }), 9_500).ok,
      false
    );
  });

  it('clamps huge fixed discounts so orders stay at or above $1.00', () => {
    const clamped = evaluatePromoCode(
      makePromo({ type: 'FIXED_CENTS', value: 50_000 }),
      9_500
    );
    assert.equal(clamped.ok, true);
    if (clamped.ok) {
      assert.equal(clamped.quote.discountCents, 9_400);
      assert.equal(clamped.quote.finalSubtotalCents, 100);
    }
  });
});

describe('detectRestockedTransition & single-claim restock email dispatch', () => {
  it('detects 0 -> >0 transitions for total stock and per-size stock without false positives', () => {
    assert.deepEqual(
      detectRestockedTransition({ stock: 0 }, { stock: 12 }),
      { restockedAllSizes: true, restockedSizes: [], availableBySize: {} }
    );
    assert.deepEqual(
      detectRestockedTransition({ stock: 2 }, { stock: 5 }),
      { restockedAllSizes: false, restockedSizes: [], availableBySize: {} }
    );
    assert.deepEqual(
      detectRestockedTransition({ stock: 3 }, { stock: 0 }),
      { restockedAllSizes: false, restockedSizes: [], availableBySize: {} }
    );
    assert.deepEqual(
      detectRestockedTransition(
        { stock: 4, sizeStock: { S: 0, M: 2, L: 0, XL: 2 } },
        { stock: 9, sizeStock: { S: 3, M: 4, L: 0, XL: 2 } }
      ),
      {
        restockedAllSizes: false,
        restockedSizes: ['S'],
        availableBySize: { S: 3, M: 4, L: 0, XL: 2 },
      }
    );
  });

  it('claims pending restock alerts once and never double-emails on repeat stock updates', async () => {
    const prevState = structuredClone(loadBackendState());
    const cleanState = structuredClone(prevState);
    cleanState.restockAlerts = [];
    saveBackendStateLocally(cleanState);
    resetBackendStateCacheForTests();

    try {
      await upsertRestockAlert({
        productId: 'signature-hoodie',
        productName: 'Signature Hoodie',
        size: 'M',
        email: 'first@bernos.test',
      });
      await upsertRestockAlert({
        productId: 'signature-hoodie',
        productName: 'Signature Hoodie',
        size: 'L',
        email: 'other@bernos.test',
      });

      const sent: Array<{ toEmail: string; size: string; availableStock: number }> = [];
      const mockSender = async (input: {
        toEmail: string;
        size: string;
        availableStock: number;
      }) => {
        sent.push({
          toEmail: input.toEmail,
          size: input.size,
          availableStock: input.availableStock,
        });
        return { sent: true };
      };

      const first = await notifyPendingRestockAlertsForStockChange({
        productId: 'signature-hoodie',
        previous: { stock: 0, sizeStock: { M: 0, L: 0 } },
        next: { stock: 6, sizeStock: { M: 6, L: 0 } },
        emailSender: mockSender,
      });
      assert.equal(first.claimedCount, 1);
      assert.equal(first.sentCount, 1);
      assert.deepEqual(sent, [{ toEmail: 'first@bernos.test', size: 'M', availableStock: 6 }]);

      const repeat = await notifyPendingRestockAlertsForStockChange({
        productId: 'signature-hoodie',
        previous: { stock: 0, sizeStock: { M: 0, L: 0 } },
        next: { stock: 10, sizeStock: { M: 10, L: 0 } },
        emailSender: mockSender,
      });
      assert.equal(repeat.claimedCount, 0);
      assert.equal(repeat.sentCount, 0);
      assert.equal(sent.length, 1);
    } finally {
      saveBackendStateLocally(prevState);
      resetBackendStateCacheForTests();
    }
  });
});

describe('formula-safe CSV exports', () => {
  it('neutralizes spreadsheet formula prefixes and escapes RFC 4180 punctuation', () => {
    assert.equal(escapeCsvCell('=SUM(A1:A2)'), "'=SUM(A1:A2)");
    assert.equal(escapeCsvCell('+CMD'), "'+CMD");
    assert.equal(escapeCsvCell('-1+1'), "'-1+1");
    assert.equal(escapeCsvCell('@HYPERLINK'), "'@HYPERLINK");
    assert.equal(escapeCsvCell('HOODIE, "LTD"'), '"HOODIE, ""LTD"""');
    assert.equal(escapeCsvCell('=EVIL,"X"'), `"'=EVIL,""X"""`);
  });

  it('builds stock inventory and waitlist roster CSVs with formula protection', () => {
    const stockCsv = formatStockInventoryCsv(ALL_CLOTHES.slice(0, 2), {
      [ALL_CLOTHES[0]!.id]: {
        productId: ALL_CLOTHES[0]!.id,
        likesCount: 0,
        salesCount: 0,
        revenueTotal: 0,
        stockOverride: 3,
      },
    });
    const stockLines = stockCsv.split('\r\n');
    assert.equal(stockLines.length, 3);
    assert.match(stockLines[0]!, /^SKU,Product ID,Name,Category,Price,Total Stock/);
    assert.match(stockLines[1]!, /,3,/);

    const waitlistCsv = formatWaitlistRosterCsv([
      {
        id: 'wl-1',
        userId: 'usr-1',
        customerName: '=CMD|calc',
        email: 'vip@bernos.test',
        status: 'INVITED',
        dropId: 'DROP-002',
        ordersCount: 2,
        totalSpent: 210,
        totalUnitsBought: 3,
        proofOrderIds: ['ord-1', 'ord-2'],
        preferredCategory: 'OUTERWEAR',
        preferredSize: 'L',
        unitsClaimed: 1,
        maxUnits: 2,
        expiresAtMs: Date.UTC(2027, 0, 1),
      },
    ]);
    assert.ok(waitlistCsv.includes("'=CMD|calc"));
    assert.ok(waitlistCsv.includes('vip@bernos.test'));
  });
});

describe('commerce API routes (restock alerts, promos, bulk stock, COD promo enforcement)', () => {
  it('enforces RBAC, deduplicates restock alerts, computes promo discounts server-side, and increments usage on COD order', async () => {
    const prevState = structuredClone(loadBackendState());
    const testState = structuredClone(prevState);
    testState.promoCodes = [];
    testState.restockAlerts = [];
    testState.productStock = {};
    saveBackendStateLocally(testState);
    resetBackendStateCacheForTests();

    const tokenUsers = {
      'tok-root': {
        uid: 'root-uid',
        email: 'root@bernos.test',
        email_verified: true,
        provider: 'google',
        name: 'Root Admin',
      },
      'tok-team': {
        uid: 'team-uid',
        email: 'staff@bernos.test',
        email_verified: true,
        provider: 'google',
        name: 'Studio Staff',
      },
      'tok-buyer': {
        uid: 'buyer-uid',
        email: 'buyer@bernos.test',
        email_verified: true,
        provider: 'google',
        name: 'Buyer One',
      },
    } as const;

    const stateForMembers = loadBackendState();
    stateForMembers.teamAccess = [
      {
        name: 'Studio Staff',
        email: 'staff@bernos.test',
        role: 'TEAM',
        status: 'ACTIVE',
        branchId: 'london-shoreditch',
        branchName: 'LONDON',
        updatedAtMs: Date.now(),
      },
    ];
    saveBackendStateLocally(stateForMembers);
    resetBackendStateCacheForTests();

    const app = createBernosBackendApp({
      rootAdminEmail: 'root@bernos.test',
      disableEmailSend: true,
      disableRateLimits: true,
      verifyToken: async (token) => {
        const matched = tokenUsers[token as keyof typeof tokenUsers];
        if (!matched) throw new Error('Invalid test token');
        return matched;
      },
    });

    let server: http.Server | undefined;
    let baseUrl = '';
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server?.address();
        if (addr && typeof addr === 'object') {
          baseUrl = `http://127.0.0.1:${addr.port}`;
        }
        resolve();
      });
    });

    try {
      // 1. Restock alert subscription + dedupe + RBAC list
      const alertBad = await fetch(`${baseUrl}/api/alerts/restock`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ productId: 'signature-hoodie', size: 'L', email: 'bad' }),
      });
      assert.equal(alertBad.status, 400);

      const alert1 = await fetch(`${baseUrl}/api/alerts/restock`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          productId: 'signature-hoodie',
          size: 'l',
          email: 'shopper@example.com',
        }),
      });
      assert.equal(alert1.status, 201);
      const alert1Body = (await alert1.json()) as { alert: { id: string }; alreadySubscribed: boolean };
      assert.equal(alert1Body.alreadySubscribed, false);

      const alertDup = await fetch(`${baseUrl}/api/alerts/restock`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          productId: 'signature-hoodie',
          size: 'L',
          email: 'SHOPPER@example.com',
        }),
      });
      assert.equal(alertDup.status, 200);
      const alertDupBody = (await alertDup.json()) as { alreadySubscribed: boolean };
      assert.equal(alertDupBody.alreadySubscribed, true);

      const alertsUnauth = await fetch(`${baseUrl}/api/admin/alerts/restock`);
      assert.equal(alertsUnauth.status, 401);

      const alertsTeam = await fetch(`${baseUrl}/api/admin/alerts/restock`, {
        headers: { Authorization: 'Bearer tok-team' },
      });
      const alertsRaw = await alertsTeam.text();
      assert.equal(alertsTeam.status, 200, `Unexpected alertsTeam response: ${alertsRaw}`);
      const alertsData = JSON.parse(alertsRaw) as {
        alerts: Array<{ id: string }>;
        demand: Array<{ count: number }>;
      };
      assert.equal(alertsData.alerts.length, 1);
      assert.equal(alertsData.demand[0]?.count, 1);

      // 2. Promo CRUD RBAC: staff & buyer denied, root admin allowed
      const promoByBuyer = await fetch(`${baseUrl}/api/admin/promos`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer tok-buyer',
        },
        body: JSON.stringify({ code: 'HACK50', type: 'PERCENT', value: 50 }),
      });
      assert.equal(promoByBuyer.status, 403);

      const promoByTeam = await fetch(`${baseUrl}/api/admin/promos`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer tok-team',
        },
        body: JSON.stringify({ code: 'STAFF20', type: 'PERCENT', value: 20 }),
      });
      assert.equal(promoByTeam.status, 403);

      const promoCreate = await fetch(`${baseUrl}/api/admin/promos`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer tok-root',
        },
        body: JSON.stringify({
          code: 'vip10',
          label: 'VIP 10% OFF',
          type: 'PERCENT',
          value: 10,
          minSubtotalCents: 5000,
          maxUses: 2,
          active: true,
        }),
      });
      assert.equal(promoCreate.status, 201);

      // 3. Server-side promo validation ignores any client-tampered price
      const validateRes = await fetch(`${baseUrl}/api/promos/validate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code: 'VIP10',
          items: [{ productId: 'signature-hoodie', size: 'L', quantity: 1, price: '$1' }],
        }),
      });
      assert.equal(validateRes.status, 200);
      const validateBody = (await validateRes.json()) as {
        promo: { discountCents: number; finalSubtotalCents: number };
      };
      // Signature Hoodie is $95 (9500 cents); 10% off = 950 cents => 8550 cents
      assert.equal(validateBody.promo.discountCents, 950);
      assert.equal(validateBody.promo.finalSubtotalCents, 8550);

      // 4. Bulk stock update requires team auth
      const bulkUnauth = await fetch(`${baseUrl}/api/admin/catalog/stock/bulk`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ updates: [{ productId: 'signature-hoodie', stock: 30 }] }),
      });
      assert.equal(bulkUnauth.status, 401);

      const bulkTeam = await fetch(`${baseUrl}/api/admin/catalog/stock/bulk`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer tok-team',
        },
        body: JSON.stringify({ updates: [{ productId: 'signature-hoodie', stock: 25 }] }),
      });
      assert.equal(bulkTeam.status, 200);
      const bulkBody = (await bulkTeam.json()) as { count: number };
      assert.equal(bulkBody.count, 1);

      // 5. COD order with promo applies server discount and increments usedCount
      const orderRes = await fetch(`${baseUrl}/api/orders`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': 'idem-promo-cod-test-1',
        },
        body: JSON.stringify({
          customerName: 'Promo Buyer',
          email: 'promobuyer@example.com',
          customerPhone: '+44 7700 900077',
          shippingAddress: '10 Concrete Ave, Bole',
          fulfillmentType: 'DELIVERY',
          deliveryCoordinates: { lng: 38.7892, lat: 9.0394 },
          deliveryDistanceKm: 2,
          promoCode: 'VIP10',
          items: [{ productId: 'signature-hoodie', size: 'L', quantity: 1 }],
        }),
      });
      const orderRaw = await orderRes.text();
      assert.equal(orderRes.status, 201, `Unexpected order response: ${orderRaw}`);
      const orderBody = JSON.parse(orderRaw) as {
        order: { promoCode?: string; promoDiscountCents?: number; totalCents: number };
      };
      assert.equal(orderBody.order.promoCode, 'VIP10');
      assert.equal(orderBody.order.promoDiscountCents, 950);
      assert.equal(orderBody.order.totalCents, 8550);

      const promosAfter = await fetch(`${baseUrl}/api/admin/promos`, {
        headers: { Authorization: 'Bearer tok-root' },
      });
      assert.equal(promosAfter.status, 200);
      const promosData = (await promosAfter.json()) as {
        promos: Array<{ code: string; usedCount: number }>;
      };
      assert.equal(promosData.promos.find((p) => p.code === 'VIP10')?.usedCount, 1);

      // 6. Stock 0 -> >0 triggers restock alert once and removes it from pending demand
      const zeroStockRes = await fetch(`${baseUrl}/api/catalog/stock/signature-hoodie`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer tok-team',
        },
        body: JSON.stringify({ stock: 0, sizeStock: { S: 0, M: 0, L: 0, XL: 0 } }),
      });
      assert.equal(zeroStockRes.status, 200);

      const restockRes = await fetch(`${baseUrl}/api/catalog/stock/signature-hoodie`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer tok-team',
        },
        body: JSON.stringify({ stock: 8, sizeStock: { S: 0, M: 0, L: 8, XL: 0 } }),
      });
      assert.equal(restockRes.status, 200);
      const restockBody = (await restockRes.json()) as { restockAlertsTriggered: number };
      assert.equal(restockBody.restockAlertsTriggered, 1);

      const alertsAfterNotify = await fetch(`${baseUrl}/api/admin/alerts/restock`, {
        headers: { Authorization: 'Bearer tok-team' },
      });
      assert.equal(alertsAfterNotify.status, 200);
      const alertsAfterData = (await alertsAfterNotify.json()) as {
        alerts: Array<{ notifiedAtMs?: number }>;
        demand: Array<{ count: number }>;
      };
      assert.equal(alertsAfterData.alerts.length, 1);
      assert.ok(typeof alertsAfterData.alerts[0]?.notifiedAtMs === 'number');
      assert.equal(alertsAfterData.demand.length, 0);

      // 7. Expanded bulk-edit is Root Admin only and price overrides apply to server checkout pricing
      const bulkEditBuyer = await fetch(`${baseUrl}/api/admin/catalog/bulk-edit`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer tok-buyer',
        },
        body: JSON.stringify({
          updates: [{ productId: 'signature-hoodie', price: '$120' }],
        }),
      });
      assert.equal(bulkEditBuyer.status, 403);

      const bulkEditTeam = await fetch(`${baseUrl}/api/admin/catalog/bulk-edit`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer tok-team',
        },
        body: JSON.stringify({
          updates: [{ productId: 'signature-hoodie', price: '$120' }],
        }),
      });
      assert.equal(bulkEditTeam.status, 403);

      const bulkEditRoot = await fetch(`${baseUrl}/api/admin/catalog/bulk-edit`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer tok-root',
        },
        body: JSON.stringify({
          updates: [
            {
              productId: 'signature-hoodie',
              price: '$120',
              sizeStock: { S: 2, M: 3, L: 4, XL: 1 },
            },
          ],
        }),
      });
      const bulkEditRaw = await bulkEditRoot.text();
      assert.equal(bulkEditRoot.status, 200, `Unexpected bulk-edit response: ${bulkEditRaw}`);
      const bulkEditBody = JSON.parse(bulkEditRaw) as {
        count: number;
        priceUpdatedCount: number;
        updated: Array<{ price: string; priceCents: number; stock: number }>;
      };
      assert.equal(bulkEditBody.count, 1);
      assert.equal(bulkEditBody.priceUpdatedCount, 1);
      assert.equal(bulkEditBody.updated[0]?.price, '$120');
      assert.equal(bulkEditBody.updated[0]?.priceCents, 12000);
      assert.equal(bulkEditBody.updated[0]?.stock, 10);

      // Promo validation must now compute 10% off the new $120 server price ($12 off -> $108)
      const validateAfterPrice = await fetch(`${baseUrl}/api/promos/validate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code: 'VIP10',
          items: [{ productId: 'signature-hoodie', size: 'L', quantity: 1, price: '$1' }],
        }),
      });
      assert.equal(validateAfterPrice.status, 200);
      const validateAfterBody = (await validateAfterPrice.json()) as {
        promo: { discountCents: number; finalSubtotalCents: number };
      };
      assert.equal(validateAfterBody.promo.discountCents, 1200);
      assert.equal(validateAfterBody.promo.finalSubtotalCents, 10800);

      // 8. Per-color variant stock tracking, server-resolved colorName, rollback & cancel restore
      const variantOrderRes = await fetch(`${baseUrl}/api/orders`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': 'idem-variant-stock-test-1',
        },
        body: JSON.stringify({
          customerName: 'Variant Buyer',
          email: 'variant@example.com',
          customerPhone: '+44 7700 900088',
          shippingAddress: '12 Concrete Ave, Bole',
          fulfillmentType: 'DELIVERY',
          deliveryCoordinates: { lng: 38.7892, lat: 9.0394 },
          deliveryDistanceKm: 2,
          items: [
            {
              productId: 'signature-hoodie',
              size: 'L',
              quantity: 2,
              colorVariantId: 'charcoal-wash',
              colorName: 'SPOOFED GOLD',
            },
          ],
        }),
      });
      const variantOrderRaw = await variantOrderRes.text();
      assert.equal(variantOrderRes.status, 201, `Unexpected variant order: ${variantOrderRaw}`);
      const variantOrderBody = JSON.parse(variantOrderRaw) as {
        order: {
          orderNumber: string;
          verificationCode: string;
          items: Array<{ colorVariantId?: string; colorName?: string }>;
        };
      };
      assert.equal(variantOrderBody.order.items[0]?.colorVariantId, 'charcoal-wash');
      assert.equal(variantOrderBody.order.items[0]?.colorName, 'Charcoal Wash');

      const stockAfterVariantOrder = loadBackendState().productStock['signature-hoodie'];
      const charcoalRemaining = stockAfterVariantOrder?.variantStock?.['charcoal-wash']?.L;
      const washedBlackRemaining = stockAfterVariantOrder?.variantStock?.['washed-black']?.L;
      assert.equal(charcoalRemaining, 1);
      assert.equal(washedBlackRemaining, 4);

      // Exceeding charcoal-wash L (only 1 left) must reject without decrementing washed-black
      const overVariantRes = await fetch(`${baseUrl}/api/orders`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': 'idem-variant-over-test-1',
        },
        body: JSON.stringify({
          customerName: 'Over Buyer',
          email: 'over@example.com',
          customerPhone: '+44 7700 900089',
          shippingAddress: '14 Concrete Ave, Bole',
          fulfillmentType: 'DELIVERY',
          deliveryCoordinates: { lng: 38.7892, lat: 9.0394 },
          deliveryDistanceKm: 2,
          items: [
            {
              productId: 'signature-hoodie',
              size: 'L',
              quantity: 2,
              colorVariantId: 'charcoal-wash',
            },
          ],
        }),
      });
      assert.equal(overVariantRes.status, 409);
      assert.equal(
        loadBackendState().productStock['signature-hoodie']?.variantStock?.['charcoal-wash']?.L,
        1
      );

      // Cancel order restores charcoal-wash L back to 3
      const cancelVariantRes = await fetch(
        `${baseUrl}/api/orders/${encodeURIComponent(variantOrderBody.order.orderNumber)}/cancel`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer tok-root',
          },
          body: JSON.stringify({ reason: 'Test restore' }),
        }
      );
      assert.equal(cancelVariantRes.status, 200);
      assert.equal(
        loadBackendState().productStock['signature-hoodie']?.variantStock?.['charcoal-wash']?.L,
        3
      );

      // 9. Public catalog endpoint reflects bulk price edit without Supabase
      const pubCatalogRes = await fetch(`${baseUrl}/api/catalog/clothes`);
      assert.equal(pubCatalogRes.status, 200);
      const pubCatalogBody = (await pubCatalogRes.json()) as {
        items: Array<{ id: string; price_cents: number }>;
      };
      assert.equal(
        pubCatalogBody.items.find((r) => r.id === 'signature-hoodie')?.price_cents,
        12000
      );

      // 10. Return & size exchange flow: ownership, COMPLETED status gate, dedupe, branch RBAC
      const retOrderRes = await fetch(`${baseUrl}/api/orders`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': 'idem-return-test-1',
        },
        body: JSON.stringify({
          customerName: 'Return Buyer',
          email: 'buyer@bernos.test',
          customerPhone: '+44 7700 900090',
          shippingAddress: '20 Concrete Ave, Bole',
          fulfillmentType: 'DELIVERY',
          deliveryCoordinates: { lng: 38.7892, lat: 9.0394 },
          deliveryDistanceKm: 2,
          items: [{ productId: 'signature-hoodie', size: 'M', quantity: 1 }],
        }),
      });
      assert.equal(retOrderRes.status, 201);
      const retOrder = ((await retOrderRes.json()) as {
        order: { orderNumber: string; verificationCode: string };
      }).order;

      // Wrong verification code / unauthenticated -> 403
      const retForbidden = await fetch(
        `${baseUrl}/api/orders/${encodeURIComponent(retOrder.orderNumber)}/returns`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            verificationCode: 'WRONG-CODE',
            kind: 'EXCHANGE',
            productId: 'signature-hoodie',
            size: 'M',
            requestedSize: 'L',
            reason: 'Need a larger size',
          }),
        }
      );
      assert.equal(retForbidden.status, 403);

      // Not COMPLETED yet -> 400
      const retNotComplete = await fetch(
        `${baseUrl}/api/orders/${encodeURIComponent(retOrder.orderNumber)}/returns`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            verificationCode: retOrder.verificationCode,
            kind: 'EXCHANGE',
            productId: 'signature-hoodie',
            size: 'M',
            requestedSize: 'L',
            reason: 'Need a larger size',
          }),
        }
      );
      assert.equal(retNotComplete.status, 400);

      // Walk the real fulfillment state machine: CONFIRMED -> OUT_FOR_DELIVERY -> driver handoff (COMPLETED)
      const confirmRes = await fetch(
        `${baseUrl}/api/admin/orders/${encodeURIComponent(retOrder.orderNumber)}/status`,
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer tok-root',
          },
          body: JSON.stringify({ status: 'CONFIRMED' }),
        }
      );
      assert.equal(confirmRes.status, 200);

      const dispatchRes = await fetch(
        `${baseUrl}/api/admin/orders/${encodeURIComponent(retOrder.orderNumber)}/status`,
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer tok-root',
          },
          body: JSON.stringify({ status: 'OUT_FOR_DELIVERY' }),
        }
      );
      assert.equal(dispatchRes.status, 200);

      const completeRes = await fetch(
        `${baseUrl}/api/admin/driver-dispatch/${encodeURIComponent(retOrder.orderNumber)}/handoff`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer tok-root',
          },
          body: JSON.stringify({ verificationCode: retOrder.verificationCode }),
        }
      );
      assert.equal(completeRes.status, 200);

      // Valid exchange request -> 201
      const retCreate = await fetch(
        `${baseUrl}/api/orders/${encodeURIComponent(retOrder.orderNumber)}/returns`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            verificationCode: retOrder.verificationCode,
            kind: 'EXCHANGE',
            productId: 'signature-hoodie',
            size: 'M',
            requestedSize: 'L',
            reason: 'Need a roomier fit',
          }),
        }
      );
      assert.equal(retCreate.status, 201);
      const retRecord = ((await retCreate.json()) as {
        request: { id: string; status: string };
      }).request;
      assert.equal(retRecord.status, 'PENDING');

      // Duplicate open request -> 409
      const retDup = await fetch(
        `${baseUrl}/api/orders/${encodeURIComponent(retOrder.orderNumber)}/returns`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            verificationCode: retOrder.verificationCode,
            kind: 'EXCHANGE',
            productId: 'signature-hoodie',
            size: 'M',
            requestedSize: 'XL',
            reason: 'Duplicate request check',
          }),
        }
      );
      assert.equal(retDup.status, 409);

      // Buyer cannot list admin returns -> 403
      const retListBuyer = await fetch(`${baseUrl}/api/admin/returns`, {
        headers: { Authorization: 'Bearer tok-buyer' },
      });
      assert.equal(retListBuyer.status, 403);

      // Root admin can list and approve -> 200
      const retListRoot = await fetch(`${baseUrl}/api/admin/returns`, {
        headers: { Authorization: 'Bearer tok-root' },
      });
      assert.equal(retListRoot.status, 200);
      const retListBody = (await retListRoot.json()) as {
        returns: Array<{ id: string }>;
      };
      assert.equal(retListBody.returns.length, 1);

      const retApprove = await fetch(
        `${baseUrl}/api/admin/returns/${encodeURIComponent(retRecord.id)}`,
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer tok-root',
          },
          body: JSON.stringify({ status: 'APPROVED' }),
        }
      );
      assert.equal(retApprove.status, 200);
      const retApproved = ((await retApprove.json()) as {
        request: { status: string };
      }).request;
      assert.equal(retApproved.status, 'APPROVED');

      // Completing the APPROVED exchange atomically restores M (+1) and deducts L (-1)
      const stockBeforeSwap = { ...(loadBackendState().productStock['signature-hoodie']?.sizeStock ?? {}) };
      const retComplete = await fetch(
        `${baseUrl}/api/admin/returns/${encodeURIComponent(retRecord.id)}`,
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer tok-root',
          },
          body: JSON.stringify({ status: 'COMPLETED', staffNote: 'Swapped at counter' }),
        }
      );
      assert.equal(retComplete.status, 200);
      const retCompletedBody = (await retComplete.json()) as {
        request: { status: string; stockAdjustedAtMs?: number };
        stockAdjusted: boolean;
      };
      assert.equal(retCompletedBody.request.status, 'COMPLETED');
      assert.equal(retCompletedBody.stockAdjusted, true);
      assert.ok(typeof retCompletedBody.request.stockAdjustedAtMs === 'number');

      const stockAfterSwap = loadBackendState().productStock['signature-hoodie']?.sizeStock ?? {};
      assert.equal(stockAfterSwap.M, (stockBeforeSwap.M ?? 0) + 1);
      assert.equal(stockAfterSwap.L, (stockBeforeSwap.L ?? 0) - 1);

      // Re-completing or reopening a COMPLETED return must fail with 409
      const retRecomplete = await fetch(
        `${baseUrl}/api/admin/returns/${encodeURIComponent(retRecord.id)}`,
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer tok-root',
          },
          body: JSON.stringify({ status: 'COMPLETED' }),
        }
      );
      assert.equal(retRecomplete.status, 409);

      // Exchange into an out-of-stock size returns 409 INSUFFICIENT_STOCK and preserves APPROVED status
      await fetch(`${baseUrl}/api/catalog/stock/signature-hoodie`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer tok-root',
        },
        body: JSON.stringify({ stock: 2, sizeStock: { S: 0, M: 2, L: 0, XL: 0 } }),
      });

      const oosRetCreate = await fetch(
        `${baseUrl}/api/orders/${encodeURIComponent(retOrder.orderNumber)}/returns`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            verificationCode: retOrder.verificationCode,
            kind: 'EXCHANGE',
            productId: 'signature-hoodie',
            size: 'M',
            requestedSize: 'L',
            reason: 'Trying out of stock L',
          }),
        }
      );
      assert.equal(oosRetCreate.status, 201);
      const oosRetId = ((await oosRetCreate.json()) as { request: { id: string } }).request.id;

      // Skipping PENDING -> COMPLETED must fail with 409
      const skipRes = await fetch(
        `${baseUrl}/api/admin/returns/${encodeURIComponent(oosRetId)}`,
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer tok-root',
          },
          body: JSON.stringify({ status: 'COMPLETED' }),
        }
      );
      assert.equal(skipRes.status, 409);

      await fetch(
        `${baseUrl}/api/admin/returns/${encodeURIComponent(oosRetId)}`,
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer tok-root',
          },
          body: JSON.stringify({ status: 'APPROVED' }),
        }
      );
      const oosCompleteRes = await fetch(
        `${baseUrl}/api/admin/returns/${encodeURIComponent(oosRetId)}`,
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer tok-root',
          },
          body: JSON.stringify({ status: 'COMPLETED' }),
        }
      );
      assert.equal(oosCompleteRes.status, 409);
      const oosBody = (await oosCompleteRes.json()) as { code: string };
      assert.equal(oosBody.code, 'INSUFFICIENT_STOCK');

      // 10. Admin analytics RBAC & payload verification
      const analyticsBuyer = await fetch(`${baseUrl}/api/admin/analytics?days=30`, {
        headers: { Authorization: 'Bearer tok-buyer' },
      });
      assert.equal(analyticsBuyer.status, 403);

      const analyticsTeam = await fetch(`${baseUrl}/api/admin/analytics?days=30`, {
        headers: { Authorization: 'Bearer tok-team' },
      });
      assert.equal(analyticsTeam.status, 403);

      const analyticsRoot = await fetch(`${baseUrl}/api/admin/analytics?days=7`, {
        headers: { Authorization: 'Bearer tok-root' },
      });
      assert.equal(analyticsRoot.status, 200);
      const analyticsData = (await analyticsRoot.json()) as {
        analytics: {
          windowDays: number;
          totals: { revenueCents: number; orderCount: number; aovCents: number; returnedCount: number };
          dailyTrend: Array<{ date: string }>;
          branchBreakdown: Array<{ branchId: string }>;
          lowStockVelocity: Array<{ productId: string; urgency: string }>;
        };
      };
      assert.equal(analyticsData.analytics.windowDays, 7);
      assert.equal(analyticsData.analytics.dailyTrend.length, 7);
      assert.ok(analyticsData.analytics.totals.orderCount >= 1);
      assert.ok(analyticsData.analytics.totals.revenueCents > 0);
      assert.ok(analyticsData.analytics.lowStockVelocity.length > 0);
      assert.ok(analyticsData.analytics.totals.returnedCount >= 1);

      // 11. Admin Studio per-color variants create + safe image validation
      const badVariantRes = await fetch(`${baseUrl}/api/admin/clothes`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer tok-root',
        },
        body: JSON.stringify({
          id: 'bad-variant-hoodie',
          sku: '991',
          name: 'BAD VARIANT HOODIE',
          price: '$110',
          category: 'OUTERWEAR',
          image: 'https://cdn.example.com/hoodie.jpg',
          sizes: ['S', 'M', 'L'],
          colorVariants: [
            {
              id: 'xss',
              name: 'Bad',
              hex: '#101010',
              image: 'javascript:alert(1)',
              sizeStock: { S: 1, M: 2, L: 3 },
            },
          ],
        }),
      });
      assert.equal(badVariantRes.status, 400);

      const goodVariantRes = await fetch(`${baseUrl}/api/admin/clothes`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer tok-root',
        },
        body: JSON.stringify({
          id: 'studio-variant-hoodie',
          sku: '992',
          name: 'STUDIO VARIANT HOODIE',
          price: '$130',
          category: 'OUTERWEAR',
          image: 'https://cdn.example.com/hoodie-main.jpg',
          sizes: ['S', 'M', 'L'],
          colorVariants: [
            {
              id: 'obsidian',
              name: 'Obsidian',
              hex: '#101010',
              image: 'https://cdn.example.com/hoodie-obsidian.jpg',
              sizeStock: { S: 1, M: 2, L: 3 },
            },
            {
              id: 'ash',
              name: 'Ash Grey',
              hex: '#9CA3AF',
              sizeStock: { S: 2, M: 1, L: 0 },
            },
          ],
        }),
      });
      const goodVariantRaw = await goodVariantRes.text();
      assert.equal(goodVariantRes.status, 201, `Unexpected variant create: ${goodVariantRaw}`);
      const createdCloth = JSON.parse(goodVariantRaw) as {
        item: { stock: number; color_variants: Array<{ id: string; stock: number }> };
      };
      assert.equal(createdCloth.item.stock, 9);
      assert.equal(createdCloth.item.color_variants.length, 2);
      assert.equal(loadBackendState().productStock['studio-variant-hoodie']?.variantStock?.obsidian?.L, 3);
      assert.equal(loadBackendState().productStock['studio-variant-hoodie']?.variantStock?.ash?.M, 1);
    } finally {
      await new Promise<void>((resolve) => {
        if (!server) {
          resolve();
          return;
        }
        server.close(() => resolve());
      });
      saveBackendStateLocally(prevState);
      resetBackendStateCacheForTests();
      resetExtraCatalogCacheForTests();
    }
  });
});

describe('Analytics computation and color variant sanitization', () => {
  it('computes revenue, AOV, branch breakdown, sizes, colors, and urgency velocity accurately', () => {
    const nowMs = Date.UTC(2026, 11, 20, 12, 0, 0);
    const summary = computeAdminAnalytics({
      nowMs,
      days: 7,
      products: ALL_CLOTHES.slice(0, 2),
      stockSnapshot: {
        [ALL_CLOTHES[0]!.id]: { productId: ALL_CLOTHES[0]!.id, stock: 2, updatedAtMs: nowMs },
        [ALL_CLOTHES[1]!.id]: { productId: ALL_CLOTHES[1]!.id, stock: 0, updatedAtMs: nowMs },
      },
      orders: [
        {
          id: 'ord-1',
          orderNumber: 'BRN-1',
          buyerUid: 'u1',
          buyerAuthProvider: 'email',
          customerName: 'A',
          email: 'a@test.com',
          customerPhone: '123',
          shippingAddress: 'Addis',
          fulfillmentType: 'DELIVERY',
          branchId: 'addis-bole',
          branchName: 'Bole',
          status: 'COMPLETED',
          paymentMethod: 'PAY_CARRIER_AT_ARRIVAL',
          paymentStatus: 'PAID',
          verificationCode: '1111',
          items: [
            {
              productId: ALL_CLOTHES[0]!.id,
              sku: ALL_CLOTHES[0]!.sku,
              name: ALL_CLOTHES[0]!.name,
              size: 'L',
              colorName: 'Obsidian',
              quantity: 2,
              unitPriceCents: 10000,
              lineTotalCents: 20000,
              lineTotal: 200,
            },
          ],
          subtotalCents: 20000,
          subtotal: 200,
          itemCount: 2,
          bundleDiscountCents: 0,
          bundleDiscount: 0,
          shippingCents: 0,
          shipping: 0,
          deliveryDistanceKm: 1,
          driverDeliveryFeeCents: 0,
          driverDeliveryFee: 0,
          totalCents: 20000,
          total: 200,
          currency: 'USD',
          isGuestOrder: false,
          createdAtMs: nowMs - 86_400_000,
          updatedAtMs: nowMs - 86_400_000,
        },
        {
          id: 'ord-cancelled',
          orderNumber: 'BRN-2',
          buyerUid: 'u2',
          buyerAuthProvider: 'email',
          customerName: 'B',
          email: 'b@test.com',
          customerPhone: '123',
          shippingAddress: 'Addis',
          fulfillmentType: 'DELIVERY',
          branchId: 'addis-bole',
          branchName: 'Bole',
          status: 'CANCELLED',
          paymentMethod: 'PAY_CARRIER_AT_ARRIVAL',
          paymentStatus: 'CANCELLED',
          verificationCode: '2222',
          items: [],
          subtotalCents: 50000,
          subtotal: 500,
          itemCount: 0,
          bundleDiscountCents: 0,
          bundleDiscount: 0,
          shippingCents: 0,
          shipping: 0,
          deliveryDistanceKm: 1,
          driverDeliveryFeeCents: 0,
          driverDeliveryFee: 0,
          totalCents: 50000,
          total: 500,
          currency: 'USD',
          isGuestOrder: false,
          createdAtMs: nowMs - 86_400_000,
          updatedAtMs: nowMs - 86_400_000,
        },
      ],
    });

    assert.equal(summary.totals.revenueCents, 20000);
    assert.equal(summary.totals.orderCount, 1);
    assert.equal(summary.totals.cancelledCount, 1);
    assert.equal(summary.totals.aovCents, 20000);
    assert.equal(summary.topSizes[0]?.label, 'L');
    assert.equal(summary.topColors[0]?.label, 'Obsidian');
    assert.equal(summary.lowStockVelocity[0]?.urgency, 'OUT');
    assert.equal(summary.lowStockVelocity[1]?.urgency, 'CRITICAL');
  });

  it('sanitizes color variants, drops unsafe image URLs, and sums per-size stock', () => {
    const result = sanitizeColorVariants(
      [
        {
          id: 'Obsidian Wash',
          name: 'Obsidian Wash',
          hex: '#1a1a1a',
          image: 'javascript:alert(1)',
          sizeStock: { S: 2, M: -5, L: 3 },
        },
        {
          id: 'obsidian-wash',
          name: 'Duplicate',
          hex: '#ffffff',
        },
      ],
      ['S', 'M', 'L']
    );
    assert.equal(result?.length, 1);
    assert.equal(result?.[0]?.id, 'obsidian-wash');
    assert.equal(result?.[0]?.hex, '#1A1A1A');
    assert.equal(result?.[0]?.image, undefined);
    assert.equal(result?.[0]?.stock, 5);
    assert.deepEqual(result?.[0]?.sizeStock, { S: 2, M: 0, L: 3 });
  });
});

