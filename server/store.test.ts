import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { createBernosBackendApp } from '../server.ts';
import {
  computeAuthoritativeCartPricing,
  formatBraintreeDeclineMessage,
  getBraintreePaymentConfig,
} from './payments.ts';
import {
  formatOrdersToCsv,
  resetBackendStateCacheForTests,
  resolveSafeUploadPath,
  sanitizeCsvCell,
  saveUploadedImageFromDataUrl,
  type ServerOrderRecord,
} from './store.ts';

const TINY_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

describe('server store upload & CSV security', () => {
  const createdUploadFiles: string[] = [];

  after(() => {
    for (const filename of createdUploadFiles) {
      const resolved = resolveSafeUploadPath(filename);
      if (resolved && fs.existsSync(resolved)) {
        fs.unlinkSync(resolved);
      }
    }
  });

  it('saves valid PNG data URLs and resolves only strictly confined filenames', () => {
    const result = saveUploadedImageFromDataUrl(TINY_PNG_DATA_URL);
    createdUploadFiles.push(result.filename);
    assert.ok(result.url.startsWith('/api/uploads/bernos-'));
    assert.ok(result.bytes > 10);

    const resolved = resolveSafeUploadPath(result.filename);
    assert.ok(resolved && resolved.endsWith(result.filename));

    assert.equal(resolveSafeUploadPath('../package.json'), null);
    assert.equal(resolveSafeUploadPath('../../etc/passwd'), null);
    assert.equal(resolveSafeUploadPath('evil.svg'), null);
  });

  it('rejects unsupported MIME types such as SVG', () => {
    assert.throws(() => {
      saveUploadedImageFromDataUrl('data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=');
    }, /INVALID_IMAGE_FORMAT/);
  });

  it('neutralizes CSV spreadsheet formula prefixes', () => {
    assert.equal(sanitizeCsvCell('=CMD|"/C calc"!A0'), `"'=CMD|""/C calc""!A0"`);
    assert.equal(sanitizeCsvCell('+SUM(A1:A2)'), `"'+SUM(A1:A2)"`);
    assert.equal(sanitizeCsvCell('-1+1'), `"'-1+1"`);
    assert.equal(sanitizeCsvCell('@HYPERLINK'), `"'@HYPERLINK"`);

    const sampleOrder: ServerOrderRecord = {
      id: 'ord_test_csv_1',
      orderNumber: 'BRN-9001',
      buyerUid: 'guest-web',
      buyerAuthProvider: 'guest',
      customerName: '=EVIL',
      email: 'buyer@domain.com',
      customerPhone: '+447700900077',
      shippingAddress: '10 Concrete Way, London E2 8AA',
      deliveryNote: 'Leave with concierge',
      fulfillmentType: 'DELIVERY',
      paymentMethod: 'PAY_CARRIER_AT_ARRIVAL',
      paymentStatus: 'UNPAID_ON_ARRIVAL',
      verificationCode: 'BRN-881122',
      itemCount: 1,
      subtotal: 95,
      bundleDiscount: 0,
      shipping: 0,
      deliveryDistanceKm: 4.5,
      driverDeliveryFee: 7.25,
      total: 95,
      items: [
        {
          productId: 'signature-hoodie',
          name: 'SIGNATURE HOODIE',
          sku: '001',
          size: 'L',
          quantity: 1,
          lineTotal: 95,
        },
      ],
      status: 'CONFIRMED',
      createdAtMs: 1730000000000,
      updatedAtMs: 1730000000000,
      isGuestOrder: true,
    };

    const csv = formatOrdersToCsv([sampleOrder]);
    assert.ok(csv.includes('Order Number'));
    assert.ok(csv.includes('Payment Status'));
    assert.ok(csv.includes('Braintree Transaction ID'));
    assert.ok(csv.includes('UNPAID_ON_ARRIVAL'));
    assert.ok(csv.includes(`"'=EVIL"`));
    assert.ok(csv.includes(`"'+447700900077"`));
  });
});

describe('PayPal Braintree server config & authoritative cart pricing', () => {
  it('detects unconfigured/placeholder, sandbox, and live Braintree credentials without leaking secrets', () => {
    const prevEnv = process.env.BRAINTREE_ENVIRONMENT;
    const prevMerchant = process.env.BRAINTREE_MERCHANT_ID;
    const prevPub = process.env.BRAINTREE_PUBLIC_KEY;
    const prevPriv = process.env.BRAINTREE_PRIVATE_KEY;

    try {
      delete process.env.BRAINTREE_ENVIRONMENT;
      delete process.env.BRAINTREE_MERCHANT_ID;
      delete process.env.BRAINTREE_PUBLIC_KEY;
      delete process.env.BRAINTREE_PRIVATE_KEY;

      let cfg = getBraintreePaymentConfig();
      assert.equal(cfg.braintreeConfigured, false);
      assert.equal(cfg.gateway, 'PAYPAL_BRAINTREE');
      assert.equal(cfg.mode, 'unconfigured');
      assert.deepEqual(cfg.methods, ['PAY_ON_ARRIVAL', 'PAYPAL_BRAINTREE']);

      process.env.BRAINTREE_MERCHANT_ID = 'MY_BRAINTREE_MERCHANT';
      process.env.BRAINTREE_PUBLIC_KEY = 'pub_123456';
      process.env.BRAINTREE_PRIVATE_KEY = 'priv_123456';
      assert.equal(getBraintreePaymentConfig().braintreeConfigured, false);

      process.env.BRAINTREE_ENVIRONMENT = 'sandbox';
      process.env.BRAINTREE_MERCHANT_ID = 'bt_merchant_9988';
      process.env.BRAINTREE_PUBLIC_KEY = 'bt_public_abc123';
      process.env.BRAINTREE_PRIVATE_KEY = 'bt_private_secret999';
      cfg = getBraintreePaymentConfig();
      assert.equal(cfg.braintreeConfigured, true);
      assert.equal(cfg.mode, 'sandbox');
      assert.equal(cfg.supportsPayPal, true);
      assert.equal(cfg.supportsCard, true);
      assert.equal(JSON.stringify(cfg).includes('bt_private_secret999'), false);
      assert.equal(JSON.stringify(cfg).includes('bt_public_abc123'), false);
      assert.equal(JSON.stringify(cfg).includes('bt_merchant_9988'), false);

      process.env.BRAINTREE_ENVIRONMENT = 'production';
      assert.equal(getBraintreePaymentConfig().mode, 'live');
    } finally {
      if (prevEnv === undefined) delete process.env.BRAINTREE_ENVIRONMENT;
      else process.env.BRAINTREE_ENVIRONMENT = prevEnv;
      if (prevMerchant === undefined) delete process.env.BRAINTREE_MERCHANT_ID;
      else process.env.BRAINTREE_MERCHANT_ID = prevMerchant;
      if (prevPub === undefined) delete process.env.BRAINTREE_PUBLIC_KEY;
      else process.env.BRAINTREE_PUBLIC_KEY = prevPub;
      if (prevPriv === undefined) delete process.env.BRAINTREE_PRIVATE_KEY;
      else process.env.BRAINTREE_PRIVATE_KEY = prevPriv;
    }
  });

  it('computes authoritative USD totals server-side and applies fit-bundle discounts', () => {
    // Ignores client-tampered lineTotal ($1) and derives canonical prices ($95 + $45 + $110 = $250, 15% off = $212)
    const pricing = computeAuthoritativeCartPricing([
      { productId: 'signature-hoodie', size: 'L', quantity: 1, bundleId: 'fit-1', lineTotal: 1 },
      { productId: 'everyday-tee', size: 'M', quantity: 1, bundleId: 'fit-1', lineTotal: 1 },
      { productId: 'utility-cargo', size: '32', quantity: 1, bundleId: 'fit-1', lineTotal: 1 },
    ]);

    assert.equal(pricing.subtotal, 250);
    assert.equal(pricing.bundleDiscount, 38);
    assert.equal(pricing.total, 212);
    assert.equal(pricing.amountUsd, '212.00');
    assert.equal(pricing.itemCount, 3);

    assert.throws(
      () =>
        computeAuthoritativeCartPricing([
          { productId: 'does-not-exist', size: 'M', quantity: 1 },
        ]),
      /UNKNOWN_PRODUCT/
    );
  });
});

describe('Express custom backend routes', () => {
  let server: http.Server;
  let baseUrl = '';

  after(async () => {
    if (server) {
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('starts backend HTTP app on ephemeral port and enforces public vs protected endpoints', async () => {
    const app = createBernosBackendApp();
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        if (addr && typeof addr === 'object') {
          baseUrl = `http://127.0.0.1:${addr.port}`;
        }
        resolve();
      });
    });

    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const healthJson = (await healthRes.json()) as { ok: boolean };
    assert.equal(healthJson.ok, true);

    const lookbookRes = await fetch(`${baseUrl}/api/lookbook`);
    assert.equal(lookbookRes.status, 200);

    const shopsRes = await fetch(`${baseUrl}/api/shops`);
    assert.equal(shopsRes.status, 200);
    const shopsJson = (await shopsRes.json()) as {
      activeShopId: string;
      activeShop: { id: string; city: string };
      shops: Array<{ id: string }>;
      deletedDefaultIds: string[];
    };
    assert.equal(shopsJson.activeShopId, 'addis-bole');
    assert.equal(shopsJson.activeShop.city, 'Addis Ababa');
    assert.ok(shopsJson.shops.length >= 5);
    assert.ok(Array.isArray(shopsJson.deletedDefaultIds));

    const selectShopUnauth = await fetch(`${baseUrl}/api/shops/active`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ shopId: 'nyc-soho' }),
    });
    assert.equal(selectShopUnauth.status, 401);

    const saveShopUnauth = await fetch(`${baseUrl}/api/shops`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'BERNOS NAIROBI STUDIO',
        address: 'Riverside Dr 14',
        city: 'Nairobi',
        country: 'Kenya',
        coordinates: { lng: 36.8035, lat: -1.2674 },
      }),
    });
    assert.equal(saveShopUnauth.status, 401);

    const deleteShopUnauth = await fetch(`${baseUrl}/api/shops/custom-1`, {
      method: 'DELETE',
    });
    assert.equal(deleteShopUnauth.status, 401);

    const restoreShopUnauth = await fetch(`${baseUrl}/api/shops/restore`, {
      method: 'POST',
    });
    assert.equal(restoreShopUnauth.status, 401);

    // Protected routes reject unauthenticated callers cleanly
    const adminRes = await fetch(`${baseUrl}/api/admin/orders`);
    assert.equal(adminRes.status, 401);

    const uploadRes = await fetch(`${baseUrl}/api/uploads`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dataUrl: TINY_PNG_DATA_URL }),
    });
    assert.equal(uploadRes.status, 401);

    // Reject deliveries beyond 40 km cap
    const farOrderRes = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        orderNumber: 'BRN-7777',
        verificationCode: 'BRN-FAR401',
        customerName: 'Alex Mercer',
        email: 'alex@domain.com',
        shippingAddress: '100 Far Away Rd, London',
        fulfillmentType: 'DELIVERY',
        deliveryDistanceKm: 48,
        subtotal: 95,
        bundleDiscount: 0,
        total: 95,
        items: [
          {
            productId: 'signature-hoodie',
            name: 'SIGNATURE HOODIE',
            sku: '001',
            size: 'L',
            quantity: 1,
            lineTotal: 95,
          },
        ],
      }),
    });
    assert.equal(farOrderRes.status, 400);

    // Valid order creation + Order Tracker lookup by Order # and Verification Code
    const uniqueCode = `BRN-T${String(Date.now()).slice(-5)}`;
    const createRes = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        orderNumber: 'BRN-4455',
        verificationCode: uniqueCode,
        customerName: 'Maya Lin',
        email: 'maya@domain.com',
        customerPhone: '+44 7700 900012',
        shippingAddress: '24 Redchurch St, London E2 7DP',
        deliveryNote: 'Buzz 4B',
        fulfillmentType: 'DELIVERY',
        deliveryDistanceKm: 6,
        subtotal: 95,
        bundleDiscount: 0,
        total: 95,
        items: [
          {
            productId: 'signature-hoodie',
            name: 'SIGNATURE HOODIE',
            sku: '001',
            size: 'L',
            quantity: 1,
            lineTotal: 95,
          },
        ],
      }),
    });
    assert.equal(createRes.status, 201);
    const createdJson = (await createRes.json()) as {
      order: { driverDeliveryFee: number; status: string };
    };
    assert.equal(createdJson.order.driverDeliveryFee, 8);
    assert.equal(createdJson.order.status, 'CONFIRMED');

    const trackGood = await fetch(
      `${baseUrl}/api/orders/track?orderNumber=BRN-4455&code=${uniqueCode}`
    );
    assert.equal(trackGood.status, 200);
    const trackedJson = (await trackGood.json()) as {
      order: { customerFirstName: string; deliveryNote: string };
    };
    assert.equal(trackedJson.order.customerFirstName, 'Maya');
    assert.equal(trackedJson.order.deliveryNote, 'Buzz 4B');

    const trackWrong = await fetch(
      `${baseUrl}/api/orders/track?orderNumber=BRN-4455&code=BRN-WRONG1`
    );
    assert.equal(trackWrong.status, 404);

    // Pay-at-the-shop PICKUP orders without Braintree are rejected by the server
    const pickupRejectRes = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        orderNumber: 'BRN-4499',
        verificationCode: 'BRN-PKP01',
        customerName: 'Maya Lin',
        email: 'maya@domain.com',
        shippingAddress: 'Bernos Studio Counter',
        fulfillmentType: 'PICKUP',
        paymentMethod: 'PAY_AT_PICKUP',
        subtotal: 95,
        total: 95,
        items: [
          {
            productId: 'signature-hoodie',
            name: 'SIGNATURE HOODIE',
            sku: '001',
            size: 'L',
            quantity: 1,
            lineTotal: 95,
          },
        ],
      }),
    });
    assert.equal(pickupRejectRes.status, 400);

    // PayPal Braintree payment endpoints expose readiness and return 503 cleanly until Braintree keys are configured
    const payConfigRes = await fetch(`${baseUrl}/api/payments/config`);
    assert.equal(payConfigRes.status, 200);
    const payConfigJson = (await payConfigRes.json()) as {
      braintreeConfigured: boolean;
      gateway: string;
      methods: string[];
      currency: string;
    };
    assert.equal(payConfigJson.currency, 'usd');
    assert.equal(payConfigJson.gateway, 'PAYPAL_BRAINTREE');
    assert.ok(payConfigJson.methods.includes('PAYPAL_BRAINTREE'));
    assert.ok(payConfigJson.methods.includes('PAY_ON_ARRIVAL'));

    if (!payConfigJson.braintreeConfigured) {
      const clientTokenRes = await fetch(
        `${baseUrl}/api/payments/braintree/client-token`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
        }
      );
      assert.equal(clientTokenRes.status, 503);
      const tokenErr = (await clientTokenRes.json()) as { code: string };
      assert.equal(tokenErr.code, 'BRAINTREE_NOT_CONFIGURED');

      const btCheckoutRes = await fetch(
        `${baseUrl}/api/payments/braintree/checkout`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            orderNumber: 'BRN-8801',
            verificationCode: 'BRN-BTR01',
            customerName: 'Maya Lin',
            email: 'maya@domain.com',
            shippingAddress: '24 Redchurch St, London E2 7DP',
            fulfillmentType: 'DELIVERY',
            deliveryDistanceKm: 6,
            paymentMethodNonce: 'fake-valid-nonce',
            items: [
              {
                productId: 'signature-hoodie',
                name: 'SIGNATURE HOODIE',
                sku: '001',
                size: 'L',
                quantity: 1,
                lineTotal: 95,
              },
            ],
          }),
        }
      );
      assert.equal(btCheckoutRes.status, 503);
      const btErr = (await btCheckoutRes.json()) as { code: string };
      assert.equal(btErr.code, 'BRAINTREE_NOT_CONFIGURED');
    }

    const webhookRes = await fetch(`${baseUrl}/api/payments/braintree/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'bt_signature=sig&bt_payload=payload',
    });
    assert.ok(webhookRes.status === 503 || webhookRes.status === 400);

    const sandboxMsg = formatBraintreeDeclineMessage(
      'Credit card number is not an accepted test number.',
      'sandbox',
      'PICKUP'
    );
    assert.match(sandboxMsg, /4111 1111 1111 1111/);

    const pickupFallback = formatBraintreeDeclineMessage(undefined, 'live', 'PICKUP');
    assert.doesNotMatch(pickupFallback, /Pay on Arrival/i);
  });

  it('strictly separates TEAM operational permissions from ADMIN routes', async () => {
    const tokenUsers: Record<
      string,
      {
        uid: string;
        email?: string;
        email_verified?: boolean;
        firebase?: { sign_in_provider?: string };
      }
    > = {
      'token-root-admin': {
        uid: 'uid-root',
        email: 'kalebteshome94@gmail.com',
        email_verified: true,
        firebase: { sign_in_provider: 'google.com' },
      },
      'token-delegated-admin': {
        uid: 'uid-admin-2',
        email: 'manager@bernos.test',
        email_verified: true,
        firebase: { sign_in_provider: 'google.com' },
      },
      'token-team-staff': {
        uid: 'uid-team-1',
        email: 'staff@bernos.test',
        email_verified: true,
        firebase: { sign_in_provider: 'google.com' },
      },
      'token-customer': {
        uid: 'uid-cust-1',
        email: 'customer@bernos.test',
        email_verified: true,
        firebase: { sign_in_provider: 'google.com' },
      },
    };

    const rbacApp = createBernosBackendApp({
      verifyToken: async (token) => {
        const matched = tokenUsers[token];
        if (!matched) throw new Error('Invalid test token');
        return matched;
      },
    });

    let rbacServer: http.Server | undefined;
    let rbacBaseUrl = '';
    await new Promise<void>((resolve) => {
      rbacServer = rbacApp.listen(0, '127.0.0.1', () => {
        const addr = rbacServer?.address();
        if (addr && typeof addr === 'object') {
          rbacBaseUrl = `http://127.0.0.1:${addr.port}`;
        }
        resolve();
      });
    });

    const storePath = path.resolve(process.cwd(), '.data', 'bernos-store.json');
    const prevStoreBackup = fs.existsSync(storePath)
      ? fs.readFileSync(storePath, 'utf8')
      : null;

    try {
      // Seed team roster (1 delegated ADMIN + 1 TEAM staff) as Root Admin
      const syncByTeamRes = await fetch(`${rbacBaseUrl}/api/team/sync`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer token-team-staff',
        },
        body: JSON.stringify({ members: [] }),
      });
      assert.equal(syncByTeamRes.status, 403);

      const syncByRootRes = await fetch(`${rbacBaseUrl}/api/team/sync`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer token-root-admin',
        },
        body: JSON.stringify({
          members: [
            { email: 'manager@bernos.test', role: 'ADMIN', status: 'ACTIVE' },
            { email: 'staff@bernos.test', role: 'TEAM', status: 'ACTIVE' },
          ],
        }),
      });
      assert.equal(syncByRootRes.status, 200);

      // Verify /api/auth/session reports distinct flags for ADMIN vs TEAM
      const teamSession = (await (
        await fetch(`${rbacBaseUrl}/api/auth/session`, {
          headers: { Authorization: 'Bearer token-team-staff' },
        })
      ).json()) as {
        user: { isAdminManager: boolean; isTeamAuthorized: boolean };
      };
      assert.equal(teamSession.user.isTeamAuthorized, true);
      assert.equal(teamSession.user.isAdminManager, false);

      const adminSession = (await (
        await fetch(`${rbacBaseUrl}/api/auth/session`, {
          headers: { Authorization: 'Bearer token-delegated-admin' },
        })
      ).json()) as {
        user: { isAdminManager: boolean; isTeamAuthorized: boolean };
      };
      assert.equal(adminSession.user.isTeamAuthorized, true);
      assert.equal(adminSession.user.isAdminManager, true);

      // Customer creates an order
      const rbacCode = `BRN-RB${String(Date.now()).slice(-4)}`;
      const custOrderRes = await fetch(`${rbacBaseUrl}/api/orders`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer token-customer',
        },
        body: JSON.stringify({
          orderNumber: 'BRN-9921',
          verificationCode: rbacCode,
          customerName: 'Nadia Tesfaye',
          email: 'customer@bernos.test',
          shippingAddress: 'Bole Medhanialem, Addis Ababa',
          fulfillmentType: 'DELIVERY',
          deliveryDistanceKm: 4,
          subtotal: 95,
          bundleDiscount: 0,
          total: 95,
          items: [
            {
              productId: 'signature-hoodie',
              name: 'SIGNATURE HOODIE',
              sku: '001',
              size: 'L',
              quantity: 1,
              lineTotal: 95,
            },
          ],
        }),
      });
      assert.equal(custOrderRes.status, 201);

      // TEAM is blocked (403) from all Admin-only endpoints
      const adminEndpointsForTeam = await Promise.all([
        fetch(`${rbacBaseUrl}/api/admin/orders`, {
          headers: { Authorization: 'Bearer token-team-staff' },
        }),
        fetch(`${rbacBaseUrl}/api/admin/audit-logs`, {
          headers: { Authorization: 'Bearer token-team-staff' },
        }),
        fetch(`${rbacBaseUrl}/api/admin/export/orders.csv`, {
          headers: { Authorization: 'Bearer token-team-staff' },
        }),
        fetch(`${rbacBaseUrl}/api/lookbook`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer token-team-staff',
          },
          body: JSON.stringify({
            number: 'LOOK 99',
            title: 'TEST',
            location: 'ADDIS',
            image: '/images/lookbook-01.png',
            caption: 'Editorial frame',
          }),
        }),
        fetch(`${rbacBaseUrl}/api/lookbook/look-01`, {
          method: 'DELETE',
          headers: { Authorization: 'Bearer token-team-staff' },
        }),
        fetch(`${rbacBaseUrl}/api/uploads`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer token-team-staff',
          },
          body: JSON.stringify({ dataUrl: TINY_PNG_DATA_URL }),
        }),
        fetch(`${rbacBaseUrl}/api/shops/active`, {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer token-team-staff',
          },
          body: JSON.stringify({ shopId: 'nyc-soho' }),
        }),
        fetch(`${rbacBaseUrl}/api/orders/BRN-9921/cancel`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer token-team-staff',
          },
          body: JSON.stringify({ reason: 'Unauthorized team cancel' }),
        }),
        fetch(`${rbacBaseUrl}/api/admin/orders/BRN-9921/status`, {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer token-team-staff',
          },
          body: JSON.stringify({ status: 'CANCELLED' }),
        }),
      ]);

      for (const resp of adminEndpointsForTeam) {
        assert.equal(resp.status, 403);
      }

      // Delegated ADMIN CAN read Admin order ledger, audit logs, and CSV export
      const adminOrdersRes = await fetch(`${rbacBaseUrl}/api/admin/orders`, {
        headers: { Authorization: 'Bearer token-delegated-admin' },
      });
      assert.equal(adminOrdersRes.status, 200);

      const adminAuditRes = await fetch(`${rbacBaseUrl}/api/admin/audit-logs`, {
        headers: { Authorization: 'Bearer token-delegated-admin' },
      });
      assert.equal(adminAuditRes.status, 200);

      // TEAM CAN perform operational lookup, dispatch queue fetch, active status advance & QR handoff settlement
      const teamLookupRes = await fetch(
        `${rbacBaseUrl}/api/team/orders/lookup?code=${rbacCode}`,
        { headers: { Authorization: 'Bearer token-team-staff' } }
      );
      assert.equal(teamLookupRes.status, 200);
      const teamLookupJson = (await teamLookupRes.json()) as {
        order: { orderNumber: string; verificationCode: string };
      };
      assert.equal(teamLookupJson.order.orderNumber, 'BRN-9921');

      const teamDispatchRes = await fetch(
        `${rbacBaseUrl}/api/admin/driver-dispatch`,
        { headers: { Authorization: 'Bearer token-team-staff' } }
      );
      assert.equal(teamDispatchRes.status, 200);

      const teamAdvanceRes = await fetch(
        `${rbacBaseUrl}/api/admin/orders/BRN-9921/status`,
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer token-team-staff',
          },
          body: JSON.stringify({ status: 'OUT_FOR_DELIVERY' }),
        }
      );
      assert.equal(teamAdvanceRes.status, 200);

      const teamHandoffRes = await fetch(
        `${rbacBaseUrl}/api/admin/driver-dispatch/BRN-9921/handoff`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer token-team-staff',
          },
          body: JSON.stringify({ verificationCode: rbacCode }),
        }
      );
      assert.equal(teamHandoffRes.status, 200);

      // Once COMPLETED, TEAM is blocked (403) from modifying the finalized order
      const teamReopenRes = await fetch(
        `${rbacBaseUrl}/api/admin/orders/BRN-9921/status`,
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer token-team-staff',
          },
          body: JSON.stringify({ status: 'PROCESSING' }),
        }
      );
      assert.equal(teamReopenRes.status, 403);
    } finally {
      if (prevStoreBackup !== null) {
        fs.writeFileSync(storePath, prevStoreBackup, 'utf8');
      }
      if (rbacServer) {
        rbacServer.closeAllConnections?.();
        await new Promise<void>((resolve) => rbacServer!.close(() => resolve()));
      }
    }
  });

  it('creates, verifies, revokes, and single-use consumes team invitations securely', async () => {
    const inviteApp = createBernosBackendApp({
      disableEmailSend: true,
      verifyToken: async (token: string) => {
        if (token === 'token-root') {
          return {
            uid: 'uid-root',
            email: 'kalebteshome94@gmail.com',
            email_verified: true,
            firebase: { sign_in_provider: 'google.com' },
          };
        }
        if (token === 'token-team') {
          return {
            uid: 'uid-team',
            email: 'staff@bernos.test',
            email_verified: true,
            firebase: { sign_in_provider: 'password' },
          };
        }
        if (token === 'token-invitee-unverified') {
          return {
            uid: 'uid-maya-1',
            email: 'maya.invite@bernos.test',
            email_verified: false,
            firebase: { sign_in_provider: 'password' },
          };
        }
        if (token === 'token-wrong-email') {
          return {
            uid: 'uid-stranger',
            email: 'stranger@bernos.test',
            email_verified: true,
            firebase: { sign_in_provider: 'password' },
          };
        }
        throw new Error('INVALID_TOKEN');
      },
    });

    const inviteServer = inviteApp.listen(0, '127.0.0.1');
    let inviteBaseUrl = '';
    await new Promise<void>((resolve) => {
      inviteServer.once('listening', () => {
        const addr = inviteServer.address();
        if (addr && typeof addr === 'object') {
          inviteBaseUrl = `http://127.0.0.1:${addr.port}`;
        }
        resolve();
      });
    });

    const dbFilePath = path.resolve(process.cwd(), '.data', 'bernos-backend.json');
    const prevDbBackup = fs.existsSync(dbFilePath)
      ? fs.readFileSync(dbFilePath, 'utf8')
      : null;

    try {
      // Unauthenticated and TEAM users cannot create or list invites
      const unauthCreate = await fetch(`${inviteBaseUrl}/api/team/invites`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Maya Lin',
          email: 'maya.invite@bernos.test',
          role: 'ADMIN',
        }),
      });
      assert.equal(unauthCreate.status, 401);

      await fetch(`${inviteBaseUrl}/api/team/sync`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer token-root',
        },
        body: JSON.stringify({
          members: [{ email: 'staff@bernos.test', role: 'TEAM', status: 'ACTIVE' }],
        }),
      });

      const teamCreate = await fetch(`${inviteBaseUrl}/api/team/invites`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer token-team',
        },
        body: JSON.stringify({
          name: 'Maya Lin',
          email: 'maya.invite@bernos.test',
          role: 'ADMIN',
        }),
      });
      assert.equal(teamCreate.status, 403);

      // Admin creates first invite
      const firstRes = await fetch(`${inviteBaseUrl}/api/team/invites`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer token-root',
        },
        body: JSON.stringify({
          name: 'Maya Lin',
          email: 'maya.invite@bernos.test',
          role: 'ADMIN',
        }),
      });
      assert.equal(firstRes.status, 201);
      const firstJson = (await firstRes.json()) as {
        inviteUrl: string;
        invite: { status: string; role: string; email: string };
      };
      assert.ok(firstJson.inviteUrl.includes('?invite='));
      assert.equal(firstJson.invite.status, 'PENDING');
      const firstToken = new URL(firstJson.inviteUrl).searchParams.get('invite')!;

      // Admin issues second invite for same email -> supersedes first token
      const secondRes = await fetch(`${inviteBaseUrl}/api/team/invites`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer token-root',
        },
        body: JSON.stringify({
          name: 'Maya Lin',
          email: 'maya.invite@bernos.test',
          role: 'ADMIN',
        }),
      });
      assert.equal(secondRes.status, 201);
      const secondJson = (await secondRes.json()) as { inviteUrl: string };
      const secondToken = new URL(secondJson.inviteUrl).searchParams.get('invite')!;
      assert.notEqual(firstToken, secondToken);

      const verifyFirstRes = await fetch(
        `${inviteBaseUrl}/api/team/invites/verify?token=${encodeURIComponent(firstToken)}`
      );
      assert.equal(verifyFirstRes.status, 410);
      const verifyFirstJson = (await verifyFirstRes.json()) as { status: string };
      assert.equal(verifyFirstJson.status, 'REVOKED');

      const verifySecondRes = await fetch(
        `${inviteBaseUrl}/api/team/invites/verify?token=${encodeURIComponent(secondToken)}`
      );
      assert.equal(verifySecondRes.status, 200);
      const verifySecondJson = (await verifySecondRes.json()) as {
        valid: boolean;
        email: string;
        name: string;
        role: string;
      };
      assert.equal(verifySecondJson.valid, true);
      assert.equal(verifySecondJson.email, 'maya.invite@bernos.test');
      assert.equal(verifySecondJson.name, 'Maya Lin');
      assert.equal(verifySecondJson.role, 'ADMIN');

      // Listing invites never exposes tokenHash
      const listRes = await fetch(`${inviteBaseUrl}/api/team/invites`, {
        headers: { Authorization: 'Bearer token-root' },
      });
      assert.equal(listRes.status, 200);
      const listText = await listRes.text();
      assert.equal(listText.includes('tokenHash'), false);
      assert.equal(listText.includes(secondToken), false);

      // Consume rejects wrong email and unauthenticated callers
      const unauthConsume = await fetch(`${inviteBaseUrl}/api/team/invites/consume`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: secondToken }),
      });
      assert.equal(unauthConsume.status, 401);

      const wrongEmailConsume = await fetch(
        `${inviteBaseUrl}/api/team/invites/consume`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer token-wrong-email',
          },
          body: JSON.stringify({ token: secondToken }),
        }
      );
      assert.equal(wrongEmailConsume.status, 403);

      // Consume succeeds for matching email right after account creation
      const validConsume = await fetch(`${inviteBaseUrl}/api/team/invites/consume`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer token-invitee-unverified',
        },
        body: JSON.stringify({ token: secondToken }),
      });
      assert.equal(validConsume.status, 200);

      // Replay fails with 409
      const replayConsume = await fetch(`${inviteBaseUrl}/api/team/invites/consume`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer token-invitee-unverified',
        },
        body: JSON.stringify({ token: secondToken }),
      });
      assert.equal(replayConsume.status, 409);

      // Admin deleting pending invites for another teammate revokes them cleanly
      const thirdRes = await fetch(`${inviteBaseUrl}/api/team/invites`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer token-root',
        },
        body: JSON.stringify({
          name: 'Liam Sato',
          email: 'liam@bernos.test',
          role: 'TEAM',
        }),
      });
      const thirdToken = new URL(
        ((await thirdRes.json()) as { inviteUrl: string }).inviteUrl
      ).searchParams.get('invite')!;

      const deleteRes = await fetch(
        `${inviteBaseUrl}/api/team/invites/${encodeURIComponent('liam@bernos.test')}`,
        {
          method: 'DELETE',
          headers: { Authorization: 'Bearer token-root' },
        }
      );
      assert.equal(deleteRes.status, 200);

      const verifyThirdRes = await fetch(
        `${inviteBaseUrl}/api/team/invites/verify?token=${encodeURIComponent(thirdToken)}`
      );
      assert.equal(verifyThirdRes.status, 410);
    } finally {
      if (prevDbBackup !== null) {
        fs.writeFileSync(dbFilePath, prevDbBackup, 'utf8');
      } else if (fs.existsSync(dbFilePath)) {
        fs.unlinkSync(dbFilePath);
      }
      resetBackendStateCacheForTests();
      inviteServer.closeAllConnections?.();
      await new Promise<void>((resolve) => inviteServer.close(() => resolve()));
    }
  });

  it('keeps Root Admin above all branches and isolates Branch Admins and Team by branch', async () => {
    const dbFilePath = path.resolve(process.cwd(), '.data', 'bernos-backend.json');
    const prevDbBackup = fs.existsSync(dbFilePath)
      ? fs.readFileSync(dbFilePath, 'utf8')
      : null;

    if (fs.existsSync(dbFilePath)) {
      fs.unlinkSync(dbFilePath);
    }
    resetBackendStateCacheForTests();

    const hierarchyApp = createBernosBackendApp({
      disableEmailSend: true,
      verifyToken: async (token: string) => {
        if (token === 'token-root') {
          return {
            uid: 'uid-root',
            email: 'kalebteshome94@gmail.com',
            email_verified: true,
            firebase: { sign_in_provider: 'google.com' },
          };
        }
        if (token === 'token-london-admin') {
          return {
            uid: 'uid-london-admin',
            email: 'london.admin@bernos.test',
            email_verified: true,
            firebase: { sign_in_provider: 'password' },
          };
        }
        if (token === 'token-addis-admin') {
          return {
            uid: 'uid-addis-admin',
            email: 'addis.admin@bernos.test',
            email_verified: true,
            firebase: { sign_in_provider: 'password' },
          };
        }
        if (token === 'token-london-team') {
          return {
            uid: 'uid-london-team',
            email: 'london.staff@bernos.test',
            email_verified: true,
            firebase: { sign_in_provider: 'password' },
          };
        }
        throw new Error('INVALID_TOKEN');
      },
    });

    const hierarchyServer = hierarchyApp.listen(0, '127.0.0.1');
    let hBaseUrl = '';
    await new Promise<void>((resolve) => {
      hierarchyServer.once('listening', () => {
        const addr = hierarchyServer.address();
        if (addr && typeof addr === 'object') {
          hBaseUrl = `http://127.0.0.1:${addr.port}`;
        }
        resolve();
      });
    });

    try {
      // 1. Root Admin seeds branch-scoped Admins and Team across London & Addis
      const rootSyncRes = await fetch(`${hBaseUrl}/api/team/sync`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer token-root',
        },
        body: JSON.stringify({
          members: [
            {
              email: 'london.admin@bernos.test',
              role: 'ADMIN',
              status: 'ACTIVE',
              branchId: 'london-shoreditch',
              branchName: 'LONDON STUDIO',
            },
            {
              email: 'addis.admin@bernos.test',
              role: 'ADMIN',
              status: 'ACTIVE',
              branchId: 'addis-bole',
              branchName: 'ADDIS STUDIO',
            },
            {
              email: 'london.staff@bernos.test',
              role: 'TEAM',
              status: 'ACTIVE',
              branchId: 'london-shoreditch',
              branchName: 'LONDON STUDIO',
            },
          ],
        }),
      });
      assert.equal(rootSyncRes.status, 200);

      // Verify /api/auth/session returns exact branch scopes
      const rootSess = (await (
        await fetch(`${hBaseUrl}/api/auth/session`, {
          headers: { Authorization: 'Bearer token-root' },
        })
      ).json()) as {
        user: { isRootAdmin: boolean; branchId?: string; branchName?: string };
      };
      assert.equal(rootSess.user.isRootAdmin, true);
      assert.equal(rootSess.user.branchId, 'ALL');

      const londonSess = (await (
        await fetch(`${hBaseUrl}/api/auth/session`, {
          headers: { Authorization: 'Bearer token-london-admin' },
        })
      ).json()) as {
        user: {
          isRootAdmin: boolean;
          isAdminManager: boolean;
          branchId?: string;
          branchName?: string;
        };
      };
      assert.equal(londonSess.user.isRootAdmin, false);
      assert.equal(londonSess.user.isAdminManager, true);
      assert.equal(londonSess.user.branchId, 'london-shoreditch');
      assert.equal(londonSess.user.branchName, 'LONDON STUDIO');

      // 2. Branch Admin is blocked (403) from global Shop Locations controls, whereas Root Admin succeeds
      const londonSwitchShop = await fetch(`${hBaseUrl}/api/shops/active`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer token-london-admin',
        },
        body: JSON.stringify({ shopId: 'london-shoreditch' }),
      });
      assert.equal(londonSwitchShop.status, 403);

      const londonCreateShop = await fetch(`${hBaseUrl}/api/shops`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer token-london-admin',
        },
        body: JSON.stringify({
          name: 'ROGUE SHOP',
          address: '1 Rogue St',
          city: 'Rome',
          country: 'Italy',
          coordinates: { lng: 12.49, lat: 41.9 },
        }),
      });
      assert.equal(londonCreateShop.status, 403);

      const rootSwitchShop = await fetch(`${hBaseUrl}/api/shops/active`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer token-root',
        },
        body: JSON.stringify({ shopId: 'london-shoreditch' }),
      });
      assert.equal(rootSwitchShop.status, 200);

      // 3. Branch Admin CANNOT invite ADMINs or invite TEAM to another branch, CAN invite TEAM to own branch
      const londonInviteAdmin = await fetch(`${hBaseUrl}/api/team/invites`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer token-london-admin',
        },
        body: JSON.stringify({
          name: 'Rogue Admin',
          email: 'rogue@bernos.test',
          role: 'ADMIN',
          branchId: 'london-shoreditch',
        }),
      });
      assert.equal(londonInviteAdmin.status, 403);

      const londonInviteAddisTeam = await fetch(`${hBaseUrl}/api/team/invites`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer token-london-admin',
        },
        body: JSON.stringify({
          name: 'Cross Branch',
          email: 'cross@bernos.test',
          role: 'TEAM',
          branchId: 'addis-bole',
        }),
      });
      assert.equal(londonInviteAddisTeam.status, 403);

      const londonInviteOwnTeam = await fetch(`${hBaseUrl}/api/team/invites`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer token-london-admin',
        },
        body: JSON.stringify({
          name: 'Tariq London',
          email: 'tariq.london@bernos.test',
          role: 'TEAM',
          branchId: 'london-shoreditch',
        }),
      });
      assert.equal(londonInviteOwnTeam.status, 201);
      const londonInvJson = (await londonInviteOwnTeam.json()) as {
        invite: { branchId: string; role: string };
      };
      assert.equal(londonInvJson.invite.branchId, 'london-shoreditch');
      assert.equal(londonInvJson.invite.role, 'TEAM');

      // Branch Admin sync cannot overwrite or touch other branches or ADMINs
      const londonBadSync = await fetch(`${hBaseUrl}/api/team/sync`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer token-london-admin',
        },
        body: JSON.stringify({
          members: [
            {
              email: 'addis.admin@bernos.test',
              role: 'ADMIN',
              status: 'PAUSED',
              branchId: 'addis-bole',
            },
          ],
        }),
      });
      assert.equal(londonBadSync.status, 403);

      // 4. Orders & Dispatch are isolated by branchId while Root Admin sees all
      await fetch(`${hBaseUrl}/api/orders`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orderNumber: 'BRN-LDN1',
          verificationCode: 'BRN-LDN111',
          customerName: 'Aria Kensington',
          email: 'aria@example.com',
          shippingAddress: '12 Shoreditch High St, London',
          fulfillmentType: 'DELIVERY',
          deliveryDistanceKm: 3,
          branchId: 'london-shoreditch',
          subtotal: 95,
          total: 95,
          items: [
            {
              productId: 'signature-hoodie',
              name: 'SIGNATURE HOODIE',
              sku: '001',
              size: 'L',
              quantity: 1,
              lineTotal: 95,
            },
          ],
        }),
      });

      await fetch(`${hBaseUrl}/api/orders`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orderNumber: 'BRN-ADD1',
          verificationCode: 'BRN-ADD111',
          customerName: 'Dawit Bole',
          email: 'dawit@example.com',
          shippingAddress: 'Cape Verde St, Addis Ababa',
          fulfillmentType: 'DELIVERY',
          deliveryDistanceKm: 5,
          branchId: 'addis-bole',
          subtotal: 110,
          total: 110,
          items: [
            {
              productId: 'utility-cargo',
              name: 'UTILITY CARGO',
              sku: '003',
              size: '32',
              quantity: 1,
              lineTotal: 110,
            },
          ],
        }),
      });

      const londonOrders = (await (
        await fetch(`${hBaseUrl}/api/admin/orders`, {
          headers: { Authorization: 'Bearer token-london-admin' },
        })
      ).json()) as { orders: Array<{ orderNumber: string; branchId: string }> };
      assert.deepEqual(
        londonOrders.orders.map((o) => o.orderNumber),
        ['BRN-LDN1']
      );

      const addisOrders = (await (
        await fetch(`${hBaseUrl}/api/admin/orders`, {
          headers: { Authorization: 'Bearer token-addis-admin' },
        })
      ).json()) as { orders: Array<{ orderNumber: string; branchId: string }> };
      assert.deepEqual(
        addisOrders.orders.map((o) => o.orderNumber),
        ['BRN-ADD1']
      );

      const rootAllOrders = (await (
        await fetch(`${hBaseUrl}/api/admin/orders`, {
          headers: { Authorization: 'Bearer token-root' },
        })
      ).json()) as { orders: Array<{ orderNumber: string }> };
      assert.equal(rootAllOrders.orders.length, 2);

      // Cross-branch status mutation, dispatch handoff, and lookup return 403
      const crossBranchLookup = await fetch(
        `${hBaseUrl}/api/team/orders/lookup?code=BRN-ADD111`,
        { headers: { Authorization: 'Bearer token-london-team' } }
      );
      assert.equal(crossBranchLookup.status, 403);

      const crossBranchStatus = await fetch(
        `${hBaseUrl}/api/admin/orders/BRN-ADD1/status`,
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer token-london-admin',
          },
          body: JSON.stringify({ status: 'PROCESSING' }),
        }
      );
      assert.equal(crossBranchStatus.status, 403);

      const crossBranchHandoff = await fetch(
        `${hBaseUrl}/api/admin/driver-dispatch/BRN-ADD1/handoff`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer token-london-team',
          },
          body: JSON.stringify({ verificationCode: 'BRN-ADD111' }),
        }
      );
      assert.equal(crossBranchHandoff.status, 403);

      // Same-branch lookup and dispatch succeed for London Team
      const sameBranchLookup = await fetch(
        `${hBaseUrl}/api/team/orders/lookup?code=BRN-LDN111`,
        { headers: { Authorization: 'Bearer token-london-team' } }
      );
      assert.equal(sameBranchLookup.status, 200);

      const londonDispatch = (await (
        await fetch(`${hBaseUrl}/api/admin/driver-dispatch`, {
          headers: { Authorization: 'Bearer token-london-team' },
        })
      ).json()) as { activeQueue: Array<{ orderNumber: string }> };
      assert.deepEqual(
        londonDispatch.activeQueue.map((o) => o.orderNumber),
        ['BRN-LDN1']
      );
    } finally {
      if (prevDbBackup !== null) {
        fs.writeFileSync(dbFilePath, prevDbBackup, 'utf8');
      } else if (fs.existsSync(dbFilePath)) {
        fs.unlinkSync(dbFilePath);
      }
      resetBackendStateCacheForTests();
      hierarchyServer.closeAllConnections?.();
      await new Promise<void>((resolve) =>
        hierarchyServer.close(() => resolve())
      );
    }
  });
});

