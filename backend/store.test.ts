import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { createBernosBackendApp } from './server.ts';
import { getServerEnv, resetServerEnvCacheForTests } from './config/env.ts';
import {
  classifyBraintreeTransactionStatus,
  computeAuthoritativeCartPricing,
  formatBraintreeDeclineMessage,
  getBraintreePaymentConfig,
} from './payments.ts';
import { runPaymentReconciliation, UNPAID_ORDER_EXPIRY_MS } from './services/reconciliation.ts';
import { resetSupabaseAdminClientForTests } from './services/supabase.ts';
import {
  resetExtraCatalogCacheForTests,
  resolveExtraCatalogProducts,
  resolvePublicOrigin,
} from './services/utils.ts';
import {
  formatOrdersToCsv,
  loadBackendState,
  resetBackendStateCacheForTests,
  resolveSafeUploadPath,
  sanitizeCsvCell,
  saveBackendState,
  saveBackendStateLocally,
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
      branchId: 'london-shoreditch',
      itemCount: 1,
      subtotalCents: 9500,
      bundleDiscountCents: 0,
      shippingCents: 0,
      driverDeliveryFeeCents: 725,
      totalCents: 9500,
      subtotal: 95,
      bundleDiscount: 0,
      shipping: 0,
      deliveryDistanceKm: 4.5,
      driverDeliveryFee: 7.25,
      total: 95,
      currency: 'USD',
      items: [
        {
          productId: 'signature-hoodie',
          name: 'SIGNATURE HOODIE',
          sku: '001',
          size: 'L',
          quantity: 1,
          unitPriceCents: 9500,
          lineTotalCents: 9500,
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
    assert.equal(csv.includes('Braintree Transaction ID'), false);
    assert.equal(csv.includes('BRN-881122'), false);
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
      resetServerEnvCacheForTests();

      const londonBranch = { country: 'United Kingdom', branchId: 'london-shoreditch' };
      let cfg = getBraintreePaymentConfig(londonBranch);
      assert.equal(cfg.braintreeConfigured, false);
      assert.equal(cfg.gateway, 'PAYPAL_BRAINTREE');
      assert.equal(cfg.mode, 'unconfigured');
      assert.deepEqual(cfg.methods, ['PAY_ON_ARRIVAL', 'PAYPAL_BRAINTREE']);

      process.env.BRAINTREE_MERCHANT_ID = 'MY_BRAINTREE_MERCHANT';
      process.env.BRAINTREE_PUBLIC_KEY = 'pub_123456';
      process.env.BRAINTREE_PRIVATE_KEY = 'priv_123456';
      resetServerEnvCacheForTests();
      assert.equal(getBraintreePaymentConfig(londonBranch).braintreeConfigured, false);

      process.env.BRAINTREE_ENVIRONMENT = 'sandbox';
      process.env.BRAINTREE_MERCHANT_ID = 'bt_merchant_9988';
      process.env.BRAINTREE_PUBLIC_KEY = 'bt_public_abc123';
      process.env.BRAINTREE_PRIVATE_KEY = 'bt_private_secret999';
      resetServerEnvCacheForTests();
      cfg = getBraintreePaymentConfig(londonBranch);
      assert.equal(cfg.braintreeConfigured, true);
      assert.equal(cfg.mode, 'sandbox');
      assert.equal(cfg.supportsPayPal, true);
      assert.equal(cfg.supportsCard, true);
      assert.equal(JSON.stringify(cfg).includes('bt_private_secret999'), false);
      assert.equal(JSON.stringify(cfg).includes('bt_public_abc123'), false);
      assert.equal(JSON.stringify(cfg).includes('bt_merchant_9988'), false);

      process.env.BRAINTREE_ENVIRONMENT = 'production';
      resetServerEnvCacheForTests();
      assert.equal(getBraintreePaymentConfig(londonBranch).mode, 'live');

      const addisCfg = getBraintreePaymentConfig({ country: 'Ethiopia', branchId: 'addis-bole' });
      assert.equal(addisCfg.gateway, 'PAYPAL_BRAINTREE');
      assert.equal(addisCfg.currency, 'usd');
    } finally {
      if (prevEnv === undefined) delete process.env.BRAINTREE_ENVIRONMENT;
      else process.env.BRAINTREE_ENVIRONMENT = prevEnv;
      if (prevMerchant === undefined) delete process.env.BRAINTREE_MERCHANT_ID;
      else process.env.BRAINTREE_MERCHANT_ID = prevMerchant;
      if (prevPub === undefined) delete process.env.BRAINTREE_PUBLIC_KEY;
      else process.env.BRAINTREE_PUBLIC_KEY = prevPub;
      if (prevPriv === undefined) delete process.env.BRAINTREE_PRIVATE_KEY;
      else process.env.BRAINTREE_PRIVATE_KEY = prevPriv;
      resetServerEnvCacheForTests();
    }
  });

  it('computes authoritative USD totals server-side and applies fit-bundle discounts', () => {
    // Ignores client-tampered lineTotal ($1) and derives canonical prices ($95 + $45 + $110 = $250, 15% off = $37.50 -> $212.50)
    const pricing = computeAuthoritativeCartPricing([
      { productId: 'signature-hoodie', size: 'L', quantity: 1, bundleId: 'fit-1', lineTotal: 1 },
      { productId: 'everyday-tee', size: 'M', quantity: 1, bundleId: 'fit-1', lineTotal: 1 },
      { productId: 'utility-cargo', size: '32', quantity: 1, bundleId: 'fit-1', lineTotal: 1 },
    ]);

    assert.equal(pricing.subtotal, 250);
    assert.equal(pricing.bundleDiscount, 37.5);
    assert.equal(pricing.total, 212.5);
    assert.equal(pricing.subtotalCents, 25000);
    assert.equal(pricing.bundleDiscountCents, 3750);
    assert.equal(pricing.totalCents, 21250);
    assert.equal(pricing.amountUsd, '212.50');
    assert.equal(pricing.itemCount, 3);

    assert.throws(
      () =>
        computeAuthoritativeCartPricing([
          { productId: 'does-not-exist', size: 'M', quantity: 1 },
        ]),
      /UNKNOWN_PRODUCT/
    );

    assert.throws(
      () =>
        computeAuthoritativeCartPricing([
          { productId: 'signature-hoodie', size: 'XXXL', quantity: 1 },
        ]),
      /INVALID_SIZE/
    );

    assert.throws(
      () =>
        computeAuthoritativeCartPricing([
          { productId: 'signature-hoodie', size: '', quantity: 1 },
        ]),
      /MISSING_SIZE/
    );

    assert.throws(
      () =>
        computeAuthoritativeCartPricing([
          { productId: 'signature-hoodie', size: 'L', quantity: 1.5 },
        ]),
      /INVALID_QUANTITY/
    );

    assert.throws(
      () =>
        computeAuthoritativeCartPricing(
          Array.from({ length: 21 }, () => ({
            productId: 'signature-hoodie',
            size: 'L',
            quantity: 1,
          }))
        ),
      /CART_TOO_MANY_LINES/
    );

    assert.throws(
      () =>
        computeAuthoritativeCartPricing([
          { productId: 'signature-hoodie', size: 'S', quantity: 20 },
          { productId: 'signature-hoodie', size: 'M', quantity: 20 },
          { productId: 'signature-hoodie', size: 'L', quantity: 11 },
        ]),
      /CART_MAX_QUANTITY_EXCEEDED/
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
    const dbFilePath = path.resolve(process.cwd(), '.data', 'bernos-backend.json');
    const prevDbBackup = fs.existsSync(dbFilePath)
      ? fs.readFileSync(dbFilePath, 'utf8')
      : null;
    if (fs.existsSync(dbFilePath)) {
      fs.unlinkSync(dbFilePath);
    }
    resetBackendStateCacheForTests();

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

    try {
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

    // Reject DELIVERY orders missing pinned deliveryCoordinates
    const missingCoordsRes = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Idempotency-Key': 'test-idem-missing-coords-1',
      },
      body: JSON.stringify({
        customerName: 'Alex Mercer',
        email: 'alex@domain.com',
        customerPhone: '+251 911 223344',
        shippingAddress: '100 Bole St, Addis Ababa',
        fulfillmentType: 'DELIVERY',
        deliveryDistanceKm: 5,
        items: [{ productId: 'signature-hoodie', size: 'L', quantity: 1 }],
      }),
    });
    assert.equal(missingCoordsRes.status, 400);
    const missingCoordsJson = (await missingCoordsRes.json()) as { code?: string };
    assert.equal(missingCoordsJson.code, 'DELIVERY_COORDINATES_REQUIRED');

    // Reject deliveries whose pinned coordinates are > 40 km from the studio even if client claims 5 km
    const farOrderRes = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Idempotency-Key': 'test-idem-far-coords-1',
      },
      body: JSON.stringify({
        orderNumber: 'BRN-7777',
        verificationCode: 'BRN-FAR401',
        customerName: 'Alex Mercer',
        email: 'alex@domain.com',
        customerPhone: '+251 911 223344',
        shippingAddress: '100 Far Away Rd, Adama',
        fulfillmentType: 'DELIVERY',
        deliveryCoordinates: { lng: 39.27, lat: 8.54 },
        deliveryDistanceKm: 5,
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
    const farJson = (await farOrderRes.json()) as { code?: string };
    assert.equal(farJson.code, 'DELIVERY_OUT_OF_ZONE');

    // Client claiming paymentStatus: PAID on plain COD /api/orders route is rejected with 400
    const paidSpoofRes = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Idempotency-Key': 'test-idem-paid-spoof-1',
      },
      body: JSON.stringify({
        customerName: 'Maya Lin',
        email: 'maya@domain.com',
        customerPhone: '+44 7700 900012',
        shippingAddress: '24 Bole Atlas St, Addis Ababa',
        fulfillmentType: 'DELIVERY',
        deliveryCoordinates: { lng: 38.7892, lat: 9.0394 },
        deliveryDistanceKm: 6,
        paymentStatus: 'PAID',
        items: [{ productId: 'signature-hoodie', size: 'L', quantity: 1 }],
      }),
    });
    assert.equal(paidSpoofRes.status, 400);

    // Valid guest COD order creation -> server ignores client totals/codes and returns server-generated values
    const tamperedCode = `BRN-T${String(Date.now()).slice(-5)}`;
    const guestPhone = `+44 7700 9${String(Date.now()).slice(-5)}`;
    const uniqueStreet = `${24 + (Date.now() % 700)} Bole Atlas St, Addis Ababa`;
    const createRes = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Idempotency-Key': 'test-idem-valid-guest-1',
      },
      body: JSON.stringify({
        orderNumber: 'BRN-4455',
        verificationCode: tamperedCode,
        customerName: 'Maya Lin',
        email: 'maya@domain.com',
        customerPhone: guestPhone,
        shippingAddress: uniqueStreet,
        deliveryNote: 'Buzz 4B',
        fulfillmentType: 'DELIVERY',
        deliveryCoordinates: { lng: 38.7892, lat: 9.0394 },
        deliveryDistanceKm: 6,
        subtotal: 1,
        bundleDiscount: 0,
        total: 1,
        items: [
          {
            productId: 'signature-hoodie',
            name: 'SIGNATURE HOODIE',
            sku: '001',
            size: 'L',
            quantity: 1,
            lineTotal: 1,
          },
        ],
      }),
    });
    assert.equal(createRes.status, 201);
    const createdJson = (await createRes.json()) as {
      order: {
        orderNumber: string;
        verificationCode: string;
        driverDeliveryFee: number;
        status: string;
        total: number;
        paymentStatus: string;
      };
    };
    assert.equal(createdJson.order.driverDeliveryFee, 8);
    assert.equal(createdJson.order.status, 'AWAITING_STAFF_CONFIRMATION');
    assert.equal(createdJson.order.total, 95);
    assert.equal(createdJson.order.paymentStatus, 'UNPAID_ON_ARRIVAL');
    assert.match(createdJson.order.orderNumber, /^BRN-[A-Z0-9]{6,}$/);
    assert.match(createdJson.order.verificationCode, /^BRN-[A-Z0-9]{8,}$/);
    assert.notEqual(createdJson.order.orderNumber, 'BRN-4455');
    assert.notEqual(createdJson.order.verificationCode, tamperedCode);

    const trackGood = await fetch(
      `${baseUrl}/api/orders/track?orderNumber=${encodeURIComponent(createdJson.order.orderNumber)}&code=${encodeURIComponent(createdJson.order.verificationCode)}`
    );
    assert.equal(trackGood.status, 200);
    const trackedJson = (await trackGood.json()) as {
      order: { customerFirstName: string; deliveryNote: string };
    };
    assert.equal(trackedJson.order.customerFirstName, 'Maya');
    assert.equal(trackedJson.order.deliveryNote, 'Buzz 4B');

    const trackWrong = await fetch(
      `${baseUrl}/api/orders/track?orderNumber=${encodeURIComponent(createdJson.order.orderNumber)}&code=BRN-WRONG1`
    );
    assert.equal(trackWrong.status, 404);

    // Pay-at-the-shop PICKUP orders without Braintree are rejected by the server
    const pickupRejectRes = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Idempotency-Key': 'test-idem-pickup-reject-1',
      },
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

    // PayPal Braintree payment endpoints expose branch-specific gateway readiness cleanly
    const payConfigRes = await fetch(
      `${baseUrl}/api/payments/config?branchId=london-shoreditch`
    );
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
          headers: {
            'Content-Type': 'application/json',
            'Idempotency-Key': 'test-idem-bt-unconf-1',
          },
          body: JSON.stringify({
            orderNumber: 'BRN-8801',
            verificationCode: 'BRN-BTR01',
            customerName: 'Maya Lin',
            email: 'maya@domain.com',
            shippingAddress: '24 Redchurch St, London E2 7DP',
            fulfillmentType: 'DELIVERY',
            deliveryCoordinates: { lng: -0.0754, lat: 51.5245 },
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
    } finally {
      if (prevDbBackup !== null) {
        fs.writeFileSync(dbFilePath, prevDbBackup, 'utf8');
      } else if (fs.existsSync(dbFilePath)) {
        fs.unlinkSync(dbFilePath);
      }
      resetBackendStateCacheForTests();
    }
  });

  it('strictly separates TEAM operational permissions from ADMIN routes', async () => {
    const tokenUsers: Record<
      string,
      {
        uid: string;
        email?: string;
        email_verified?: boolean;
        provider?: string;
      }
    > = {
      'token-root-admin': {
        uid: 'uid-root',
        email: 'root@bernos.test',
        email_verified: true,
        provider: 'google',
      },
      'token-delegated-admin': {
        uid: 'uid-admin-2',
        email: 'manager@bernos.test',
        email_verified: true,
        provider: 'google',
      },
      'token-team-staff': {
        uid: 'uid-team-1',
        email: 'staff@bernos.test',
        email_verified: true,
        provider: 'google',
      },
      'token-customer': {
        uid: 'uid-cust-1',
        email: 'customer@bernos.test',
        email_verified: true,
        provider: 'google',
      },
    };

    const dbFilePath = path.resolve(process.cwd(), '.data', 'bernos-backend.json');
    const prevDbBackup = fs.existsSync(dbFilePath)
      ? fs.readFileSync(dbFilePath, 'utf8')
      : null;
    if (fs.existsSync(dbFilePath)) {
      fs.unlinkSync(dbFilePath);
    }
    resetBackendStateCacheForTests();

    const rbacApp = createBernosBackendApp({
      rootAdminEmail: 'root@bernos.test',
      disableEmailSend: true,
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

    try {
      // Seed team roster (1 delegated ADMIN + 1 TEAM staff) via granular /api/team/members as Root Admin
      const addByTeamRes = await fetch(`${rbacBaseUrl}/api/team/members`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer token-team-staff',
        },
        body: JSON.stringify({ email: 'extra@bernos.test', role: 'TEAM', status: 'ACTIVE' }),
      });
      assert.equal(addByTeamRes.status, 403);

      const legacySyncRes = await fetch(`${rbacBaseUrl}/api/team/sync`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer token-root-admin',
        },
        body: JSON.stringify({ members: [] }),
      });
      assert.equal(legacySyncRes.status, 410);

      const addAdminRes = await fetch(`${rbacBaseUrl}/api/team/members`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer token-root-admin',
        },
        body: JSON.stringify({
          email: 'manager@bernos.test',
          role: 'ADMIN',
          status: 'ACTIVE',
        }),
      });
      assert.equal(addAdminRes.status, 201);

      const addStaffRes = await fetch(`${rbacBaseUrl}/api/team/members`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer token-root-admin',
        },
        body: JSON.stringify({
          email: 'staff@bernos.test',
          role: 'TEAM',
          status: 'ACTIVE',
        }),
      });
      assert.equal(addStaffRes.status, 201);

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

      // Verified customer creates an order -> server assigns authoritative orderNumber, verificationCode, and CONFIRMED status
      const custOrderRes = await fetch(`${rbacBaseUrl}/api/orders`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': 'test-idem-cust-order-1',
          Authorization: 'Bearer token-customer',
        },
        body: JSON.stringify({
          customerName: 'Nadia Tesfaye',
          email: 'customer@bernos.test',
          customerPhone: '+251 911 554433',
          shippingAddress: 'Bole Medhanialem, Addis Ababa',
          fulfillmentType: 'DELIVERY',
          deliveryCoordinates: { lng: 38.815, lat: 9.01 },
          deliveryDistanceKm: 4,
          items: [
            {
              productId: 'signature-hoodie',
              name: 'SIGNATURE HOODIE',
              sku: '001',
              size: 'L',
              quantity: 1,
            },
          ],
        }),
      });
      assert.equal(custOrderRes.status, 201);
      const custOrderJson = (await custOrderRes.json()) as {
        order: { orderNumber: string; verificationCode: string; status: string };
      };
      const custOrderNumber = custOrderJson.order.orderNumber;
      const custVerificationCode = custOrderJson.order.verificationCode;
      assert.equal(custOrderJson.order.status, 'CONFIRMED');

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
        fetch(`${rbacBaseUrl}/api/orders/${encodeURIComponent(custOrderNumber)}/cancel`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer token-team-staff',
          },
          body: JSON.stringify({ reason: 'Unauthorized team cancel' }),
        }),
        fetch(`${rbacBaseUrl}/api/admin/orders/${encodeURIComponent(custOrderNumber)}/status`, {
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
        `${rbacBaseUrl}/api/team/orders/lookup?code=${encodeURIComponent(custVerificationCode)}`,
        { headers: { Authorization: 'Bearer token-team-staff' } }
      );
      assert.equal(teamLookupRes.status, 200);
      const teamLookupJson = (await teamLookupRes.json()) as {
        order: { orderNumber: string; verificationCode: string };
      };
      assert.equal(teamLookupJson.order.orderNumber, custOrderNumber);

      const teamDispatchRes = await fetch(
        `${rbacBaseUrl}/api/admin/driver-dispatch`,
        { headers: { Authorization: 'Bearer token-team-staff' } }
      );
      assert.equal(teamDispatchRes.status, 200);

      const teamAdvanceRes = await fetch(
        `${rbacBaseUrl}/api/admin/orders/${encodeURIComponent(custOrderNumber)}/status`,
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
        `${rbacBaseUrl}/api/admin/driver-dispatch/${encodeURIComponent(custOrderNumber)}/handoff`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer token-team-staff',
          },
          body: JSON.stringify({ verificationCode: custVerificationCode }),
        }
      );
      assert.equal(teamHandoffRes.status, 200);

      // Once COMPLETED, TEAM is blocked (403) from modifying the finalized order
      const teamReopenRes = await fetch(
        `${rbacBaseUrl}/api/admin/orders/${encodeURIComponent(custOrderNumber)}/status`,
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
      if (prevDbBackup !== null) {
        fs.writeFileSync(dbFilePath, prevDbBackup, 'utf8');
      } else if (fs.existsSync(dbFilePath)) {
        fs.unlinkSync(dbFilePath);
      }
      resetBackendStateCacheForTests();
      if (rbacServer) {
        rbacServer.closeAllConnections?.();
        await new Promise<void>((resolve) => rbacServer!.close(() => resolve()));
      }
    }
  });

  it('creates, verifies, revokes, and single-use consumes team invitations securely', async () => {
    const dbFilePath = path.resolve(process.cwd(), '.data', 'bernos-backend.json');
    const prevDbBackup = fs.existsSync(dbFilePath)
      ? fs.readFileSync(dbFilePath, 'utf8')
      : null;
    if (fs.existsSync(dbFilePath)) {
      fs.unlinkSync(dbFilePath);
    }
    resetBackendStateCacheForTests();

    const inviteApp = createBernosBackendApp({
      rootAdminEmail: 'root@bernos.test',
      disableEmailSend: true,
      verifyToken: async (token: string) => {
        if (token === 'token-root') {
          return {
            uid: 'uid-root',
            email: 'root@bernos.test',
            email_verified: true,
            provider: 'google',
          };
        }
        if (token === 'token-team') {
          return {
            uid: 'uid-team',
            email: 'staff@bernos.test',
            email_verified: true,
            provider: 'email',
          };
        }
        if (token === 'token-invitee-unverified') {
          return {
            uid: 'uid-maya-1',
            email: 'maya.invite@bernos.test',
            email_verified: false,
            provider: 'email',
          };
        }
        if (token === 'token-invitee-verified') {
          return {
            uid: 'uid-maya-1',
            email: 'maya.invite@bernos.test',
            email_verified: true,
            provider: 'email',
          };
        }
        if (token === 'token-wrong-email') {
          return {
            uid: 'uid-stranger',
            email: 'stranger@bernos.test',
            email_verified: true,
            provider: 'email',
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

      const addTeamMember = await fetch(`${inviteBaseUrl}/api/team/members`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer token-root',
        },
        body: JSON.stringify({
          email: 'staff@bernos.test',
          role: 'TEAM',
          status: 'ACTIVE',
        }),
      });
      assert.equal(addTeamMember.status, 201);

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

      // Unverified email is blocked (403) before consuming/burning the invite token
      const unverifiedConsume = await fetch(
        `${inviteBaseUrl}/api/team/invites/consume`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer token-invitee-unverified',
          },
          body: JSON.stringify({ token: secondToken }),
        }
      );
      assert.equal(unverifiedConsume.status, 403);

      // Consume succeeds once email_verified === true
      const validConsume = await fetch(`${inviteBaseUrl}/api/team/invites/consume`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer token-invitee-verified',
        },
        body: JSON.stringify({ token: secondToken }),
      });
      assert.equal(validConsume.status, 200);

      // Replay fails with 409
      const replayConsume = await fetch(`${inviteBaseUrl}/api/team/invites/consume`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer token-invitee-verified',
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
      rootAdminEmail: 'root@bernos.test',
      disableEmailSend: true,
      verifyToken: async (token: string) => {
        if (token === 'token-root') {
          return {
            uid: 'uid-root',
            email: 'root@bernos.test',
            email_verified: true,
            provider: 'google',
          };
        }
        if (token === 'token-london-admin') {
          return {
            uid: 'uid-london-admin',
            email: 'london.admin@bernos.test',
            email_verified: true,
            provider: 'email',
          };
        }
        if (token === 'token-addis-admin') {
          return {
            uid: 'uid-addis-admin',
            email: 'addis.admin@bernos.test',
            email_verified: true,
            provider: 'email',
          };
        }
        if (token === 'token-london-team') {
          return {
            uid: 'uid-london-team',
            email: 'london.staff@bernos.test',
            email_verified: true,
            provider: 'email',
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
      // 1. Root Admin seeds branch-scoped Admins and Team across London & Addis via /api/team/members
      for (const seedMember of [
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
      ]) {
        const seedRes = await fetch(`${hBaseUrl}/api/team/members`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer token-root',
          },
          body: JSON.stringify(seedMember),
        });
        assert.equal(seedRes.status, 201);
      }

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

      // 2b. Lookbook editing is Root-Admin-only and rejects plain http:// and base64 URLs
      const londonLookbookRes = await fetch(`${hBaseUrl}/api/lookbook`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer token-london-admin',
        },
        body: JSON.stringify({
          number: 'LOOK 90',
          title: 'BRANCH UNAUTHORIZED',
          location: 'LONDON',
          image: 'https://cdn.bernos.studio/look-90.jpg',
          caption: 'Should be blocked for branch admin',
        }),
      });
      assert.equal(londonLookbookRes.status, 403);

      const londonLookbookDelete = await fetch(`${hBaseUrl}/api/lookbook/look-01`, {
        method: 'DELETE',
        headers: { Authorization: 'Bearer token-london-admin' },
      });
      assert.equal(londonLookbookDelete.status, 403);

      const rootHttpLookbook = await fetch(`${hBaseUrl}/api/lookbook`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer token-root',
        },
        body: JSON.stringify({
          number: 'LOOK 91',
          title: 'INSECURE HTTP',
          location: 'ADDIS',
          image: 'http://cdn.bernos.studio/look-91.jpg',
          caption: 'Plain HTTP must be rejected',
        }),
      });
      assert.equal(rootHttpLookbook.status, 400);

      const rootBase64Lookbook = await fetch(`${hBaseUrl}/api/lookbook`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer token-root',
        },
        body: JSON.stringify({
          number: 'LOOK 92',
          title: 'INLINE BASE64',
          location: 'ADDIS',
          image: TINY_PNG_DATA_URL,
          caption: 'Inline data URI must be rejected',
        }),
      });
      assert.equal(rootBase64Lookbook.status, 400);

      const rootHttpsLookbook = await fetch(`${hBaseUrl}/api/lookbook`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer token-root',
        },
        body: JSON.stringify({
          number: 'LOOK 93',
          title: 'HTTPS EDITORIAL',
          location: 'LONDON',
          image: 'https://cdn.bernos.studio/look-93.jpg',
          caption: 'Verified HTTPS editorial lookbook frame',
        }),
      });
      assert.equal(rootHttpsLookbook.status, 201);

      // 2c. Shop creation rejects blank/placeholder postal codes and missing phone hints
      const badPostalShop = await fetch(`${hBaseUrl}/api/shops`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer token-root',
        },
        body: JSON.stringify({
          name: 'BERNOS NAIROBI STUDIO',
          address: 'Riverside Dr 14',
          city: 'Nairobi',
          country: 'Kenya',
          postalCode: '00000',
          phoneHint: '+254 711 223344',
          coordinates: { lng: 36.8035, lat: -1.2674 },
        }),
      });
      assert.equal(badPostalShop.status, 400);

      const badPhoneShop = await fetch(`${hBaseUrl}/api/shops`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer token-root',
        },
        body: JSON.stringify({
          name: 'BERNOS NAIROBI STUDIO',
          address: 'Riverside Dr 14',
          city: 'Nairobi',
          country: 'Kenya',
          postalCode: '00100',
          phoneHint: '123',
          coordinates: { lng: 36.8035, lat: -1.2674 },
        }),
      });
      assert.equal(badPhoneShop.status, 400);

      const validCustomShop = await fetch(`${hBaseUrl}/api/shops`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer token-root',
        },
        body: JSON.stringify({
          name: 'BERNOS NAIROBI STUDIO',
          address: 'Riverside Dr 14',
          city: 'Nairobi',
          country: 'Kenya',
          postalCode: '00100',
          phoneHint: '+254 711 223344',
          coordinates: { lng: 36.8035, lat: -1.2674 },
        }),
      });
      assert.equal(validCustomShop.status, 201);

      // Verify state is saved in compact single-line JSON (not pretty-printed)
      const savedRaw = fs.readFileSync(dbFilePath, 'utf8');
      assert.equal(savedRaw.includes('\n  '), false);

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

      // Branch Admin cannot modify other branches or ADMINs via /api/team/members
      const londonBadPatch = await fetch(
        `${hBaseUrl}/api/team/members/${encodeURIComponent('addis.admin@bernos.test')}`,
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer token-london-admin',
          },
          body: JSON.stringify({
            status: 'PAUSED',
          }),
        }
      );
      assert.equal(londonBadPatch.status, 403);

      // 4. Orders & Dispatch are isolated by branchId while Root Admin sees all
      const ldnOrderRes = await fetch(`${hBaseUrl}/api/orders`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': 'test-idem-ldn-order-1',
        },
        body: JSON.stringify({
          customerName: 'Aria Kensington',
          email: 'aria@example.com',
          customerPhone: '+44 7700 900111',
          shippingAddress: '12 Shoreditch High St, London',
          fulfillmentType: 'DELIVERY',
          deliveryCoordinates: { lng: -0.095, lat: 51.53 },
          deliveryDistanceKm: 3,
          branchId: 'london-shoreditch',
          items: [
            {
              productId: 'signature-hoodie',
              name: 'SIGNATURE HOODIE',
              sku: '001',
              size: 'L',
              quantity: 1,
            },
          ],
        }),
      });
      assert.equal(ldnOrderRes.status, 201);
      const ldnOrder = (
        (await ldnOrderRes.json()) as {
          order: { orderNumber: string; verificationCode: string };
        }
      ).order;

      const addOrderRes = await fetch(`${hBaseUrl}/api/orders`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': 'test-idem-add-order-1',
        },
        body: JSON.stringify({
          customerName: 'Dawit Bole',
          email: 'dawit@example.com',
          customerPhone: '+251 911 223344',
          shippingAddress: 'Cape Verde St, Addis Ababa',
          fulfillmentType: 'DELIVERY',
          deliveryCoordinates: { lng: 38.815, lat: 9.01 },
          deliveryDistanceKm: 5,
          branchId: 'addis-bole',
          items: [
            {
              productId: 'utility-cargo',
              name: 'UTILITY CARGO',
              sku: '003',
              size: '32',
              quantity: 1,
            },
          ],
        }),
      });
      assert.equal(addOrderRes.status, 201);
      const addOrder = (
        (await addOrderRes.json()) as {
          order: { orderNumber: string; verificationCode: string };
        }
      ).order;

      const londonOrders = (await (
        await fetch(`${hBaseUrl}/api/admin/orders`, {
          headers: { Authorization: 'Bearer token-london-admin' },
        })
      ).json()) as { orders: Array<{ orderNumber: string; branchId: string }> };
      assert.deepEqual(
        londonOrders.orders.map((o) => o.orderNumber),
        [ldnOrder.orderNumber]
      );

      const addisOrders = (await (
        await fetch(`${hBaseUrl}/api/admin/orders`, {
          headers: { Authorization: 'Bearer token-addis-admin' },
        })
      ).json()) as { orders: Array<{ orderNumber: string; branchId: string }> };
      assert.deepEqual(
        addisOrders.orders.map((o) => o.orderNumber),
        [addOrder.orderNumber]
      );

      const rootAllOrders = (await (
        await fetch(`${hBaseUrl}/api/admin/orders`, {
          headers: { Authorization: 'Bearer token-root' },
        })
      ).json()) as { orders: Array<{ orderNumber: string }> };
      assert.equal(rootAllOrders.orders.length, 2);

      // Cross-branch status mutation, dispatch handoff, and lookup return 403
      const crossBranchLookup = await fetch(
        `${hBaseUrl}/api/team/orders/lookup?code=${encodeURIComponent(addOrder.verificationCode)}`,
        { headers: { Authorization: 'Bearer token-london-team' } }
      );
      assert.equal(crossBranchLookup.status, 403);

      const crossBranchStatus = await fetch(
        `${hBaseUrl}/api/admin/orders/${encodeURIComponent(addOrder.orderNumber)}/status`,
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
        `${hBaseUrl}/api/admin/driver-dispatch/${encodeURIComponent(addOrder.orderNumber)}/handoff`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer token-london-team',
          },
          body: JSON.stringify({ verificationCode: addOrder.verificationCode }),
        }
      );
      assert.equal(crossBranchHandoff.status, 403);

      // Same-branch lookup and dispatch succeed for London Team
      const sameBranchLookup = await fetch(
        `${hBaseUrl}/api/team/orders/lookup?code=${encodeURIComponent(ldnOrder.verificationCode)}`,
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
        [ldnOrder.orderNumber]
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

  it('enforces server Haversine distance floor, pre-order stock reservation & restock, and cached Supabase catalog lookup', async () => {
    const dbFilePath = path.resolve(process.cwd(), '.data', 'bernos-backend.json');
    const prevDbBackup = fs.existsSync(dbFilePath)
      ? fs.readFileSync(dbFilePath, 'utf8')
      : null;
    if (fs.existsSync(dbFilePath)) {
      fs.unlinkSync(dbFilePath);
    }
    resetBackendStateCacheForTests();
    resetExtraCatalogCacheForTests();

    const stockApp = createBernosBackendApp({
      rootAdminEmail: 'root@bernos.test',
      disableEmailSend: true,
      verifyToken: async (token: string) => {
        if (token === 'token-root') {
          return {
            uid: 'uid-root',
            email: 'root@bernos.test',
            email_verified: true,
            provider: 'google',
          };
        }
        if (token === 'token-buyer') {
          return {
            uid: 'uid-buyer',
            email: 'buyer@bernos.test',
            email_verified: true,
            provider: 'email',
          };
        }
        throw new Error('INVALID_TOKEN');
      },
    });

    const stockServer = stockApp.listen(0, '127.0.0.1');
    let sBaseUrl = '';
    await new Promise<void>((resolve) => {
      stockServer.once('listening', () => {
        const addr = stockServer.address();
        if (addr && typeof addr === 'object') {
          sBaseUrl = `http://127.0.0.1:${addr.port}`;
        }
        resolve();
      });
    });

    const originalFetch = globalThis.fetch;
    const origSupabaseUrl = process.env.SUPABASE_URL;
    const origSupabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

    try {
      // 1. Set explicit stock of 2 units for signature-hoodie via PATCH /api/catalog/stock/:id
      const setStockRes = await fetch(`${sBaseUrl}/api/catalog/stock/signature-hoodie`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer token-root',
        },
        body: JSON.stringify({ stock: 2 }),
      });
      assert.equal(setStockRes.status, 200);

      // Attempting to buy 3 units fails with 409 Insufficient stock BEFORE creating any order
      const overStockRes = await fetch(`${sBaseUrl}/api/orders`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': 'test-idem-overstock-1',
          Authorization: 'Bearer token-buyer',
        },
        body: JSON.stringify({
          customerName: 'Lina Tadesse',
          email: 'buyer@bernos.test',
          customerPhone: '+251 911 667788',
          shippingAddress: 'CMC Road, Addis Ababa',
          fulfillmentType: 'DELIVERY',
          deliveryCoordinates: { lng: 38.7892, lat: 9.1 }, // ~11.4 km north -> serverFloor ~ 14.6 km
          deliveryDistanceKm: 0.5, // spoofed tiny distance ignored
          driverDeliveryFee: 0.25, // spoofed fee ignored
          items: [{ productId: 'signature-hoodie', size: 'L', quantity: 3 }],
        }),
      });
      assert.equal(overStockRes.status, 409);

      // Valid purchase of 2 units succeeds and overrides spoofed distance/fee with Haversine floor
      const validOrderRes = await fetch(`${sBaseUrl}/api/orders`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': 'test-idem-valid-stock-1',
          Authorization: 'Bearer token-buyer',
        },
        body: JSON.stringify({
          customerName: 'Lina Tadesse',
          email: 'buyer@bernos.test',
          customerPhone: '+251 911 667788',
          shippingAddress: 'CMC Road, Addis Ababa',
          fulfillmentType: 'DELIVERY',
          deliveryCoordinates: { lng: 38.7892, lat: 9.1 }, // ~11.4 km north -> serverFloor ~ 14.6 km
          deliveryDistanceKm: 0.5, // spoofed tiny distance must be overridden
          driverDeliveryFee: 0.25, // spoofed fee must be overridden
          items: [{ productId: 'signature-hoodie', size: 'L', quantity: 2 }],
        }),
      });
      assert.equal(validOrderRes.status, 201);
      const created = (await validOrderRes.json()) as {
        order: { id: string; deliveryDistanceKm: number; driverDeliveryFee: number };
      };
      assert.ok(created.order.deliveryDistanceKm >= 14);
      assert.ok(created.order.driverDeliveryFee >= 12);

      // Stock snapshot should now report 0
      const snapAfterOrder = (await (
        await fetch(`${sBaseUrl}/api/catalog/stock`)
      ).json()) as { stock: Record<string, { stock: number }> };
      assert.equal(snapAfterOrder.stock['signature-hoodie']?.stock, 0);

      // Cancelling restores the 2 units cleanly
      const cancelRes = await fetch(`${sBaseUrl}/api/orders/${created.order.id}/cancel`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer token-buyer',
        },
        body: JSON.stringify({ reason: 'Wrong size' }),
      });
      assert.equal(cancelRes.status, 200);
      const snapAfterCancel = (await (
        await fetch(`${sBaseUrl}/api/catalog/stock`)
      ).json()) as { stock: Record<string, { stock: number }> };
      assert.equal(snapAfterCancel.stock['signature-hoodie']?.stock, 2);

      // 2. resolveExtraCatalogProducts caches responses for 60s, parses full fields, and surfaces CATALOG_UNAVAILABLE on 5xx/network failure
      process.env.SUPABASE_URL = 'https://mock-supabase.bernos.test';
      process.env.SUPABASE_SERVICE_ROLE_KEY = 'mock-service-role-key';
      resetServerEnvCacheForTests();
      resetSupabaseAdminClientForTests();

      let remoteCalls = 0;
      let forceError = false;
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const urlStr = typeof input === 'string' ? input : input.toString();
        if (urlStr.includes('mock-supabase.bernos.test')) {
          if (urlStr.includes('/rest/v1/clothes')) {
            remoteCalls += 1;
            if (forceError) {
              return new Response(JSON.stringify({ message: 'Upstream unavailable' }), {
                status: 503,
                headers: { 'Content-Type': 'application/json' },
              });
            }
            return new Response(
              JSON.stringify([
                {
                  id: 'custom-archive-parka',
                  status: 'PUBLISHED',
                  price: '$180',
                  name: 'CUSTOM ARCHIVE PARKA',
                  sku: '099',
                  category: 'OUTERWEAR',
                  is_exclusive: true,
                  sizes: ['M', 'L'],
                  stock: 7,
                  size_stock: { M: 3, L: 4 },
                },
              ]),
              { status: 200, headers: { 'Content-Type': 'application/json' } }
            );
          }
          return new Response(JSON.stringify([]), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return originalFetch(input, init);
      }) as typeof fetch;

      const firstExtra = await resolveExtraCatalogProducts([
        { productId: 'custom-archive-parka', size: 'M', quantity: 1 },
      ]);
      assert.equal(firstExtra.length, 1);
      assert.equal(firstExtra[0]?.sku, '099');
      assert.deepEqual(firstExtra[0]?.sizes, ['M', 'L']);
      assert.equal(firstExtra[0]?.stock, 7);
      assert.deepEqual(firstExtra[0]?.sizeStock, { M: 3, L: 4 });
      assert.equal(firstExtra[0]?.isExclusive, true);
      assert.equal(remoteCalls, 1);

      // Second call within TTL hits memory cache without another HTTP request
      const secondExtra = await resolveExtraCatalogProducts([
        { productId: 'custom-archive-parka', size: 'L', quantity: 1 },
      ]);
      assert.equal(secondExtra.length, 1);
      assert.equal(remoteCalls, 1);

      // Transient Supabase 503 for uncached product propagates CATALOG_UNAVAILABLE -> HTTP 503 on POST /api/orders
      forceError = true;
      await assert.rejects(
        () =>
          resolveExtraCatalogProducts([
            { productId: 'transient-error-item', size: 'M', quantity: 1 },
          ]),
        /CATALOG_UNAVAILABLE/
      );

      const orderUnavailableRes = await originalFetch(`${sBaseUrl}/api/orders`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': 'test-idem-unavail-1',
          Authorization: 'Bearer token-buyer',
        },
        body: JSON.stringify({
          customerName: 'Lina Tadesse',
          email: 'buyer@bernos.test',
          customerPhone: '+251 911 667788',
          shippingAddress: 'CMC Road, Addis Ababa',
          fulfillmentType: 'DELIVERY',
          deliveryCoordinates: { lng: 38.795, lat: 9.002 },
          items: [{ productId: 'transient-error-item', size: 'M', quantity: 1 }],
        }),
      });
      assert.equal(orderUnavailableRes.status, 503);
      const unavailJson = (await orderUnavailableRes.json()) as { code?: string };
      assert.equal(unavailJson.code, 'CATALOG_UNAVAILABLE');
    } finally {
      globalThis.fetch = originalFetch;
      if (origSupabaseUrl === undefined) delete process.env.SUPABASE_URL;
      else process.env.SUPABASE_URL = origSupabaseUrl;
      if (origSupabaseServiceKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
      else process.env.SUPABASE_SERVICE_ROLE_KEY = origSupabaseServiceKey;
      resetServerEnvCacheForTests();
      resetSupabaseAdminClientForTests();
      resetExtraCatalogCacheForTests();
      if (prevDbBackup !== null) {
        fs.writeFileSync(dbFilePath, prevDbBackup, 'utf8');
      } else if (fs.existsSync(dbFilePath)) {
        fs.unlinkSync(dbFilePath);
      }
      resetBackendStateCacheForTests();
      stockServer.closeAllConnections?.();
      await new Promise<void>((resolve) => stockServer.close(() => resolve()));
    }
  });

  it('enforces handoff state machine (#1), required/redacted idempotency (#3/#11), cancel window (#5), 401 on expired token (#6), VIP waitlist paid+completed (#9), CSP & origin hardening (#11), account erasure guard (#12), and unpaid reconciliation expiry (#4)', async () => {
    const dbFilePath = path.resolve(process.cwd(), '.data', 'bernos-backend.json');
    const prevDbBackup = fs.existsSync(dbFilePath)
      ? fs.readFileSync(dbFilePath, 'utf8')
      : null;
    if (fs.existsSync(dbFilePath)) {
      fs.unlinkSync(dbFilePath);
    }
    resetBackendStateCacheForTests();

    const secApp = createBernosBackendApp({
      rootAdminEmail: 'root@bernos.test',
      disableEmailSend: true,
      disableRateLimits: true,
      verifyToken: async (token: string) => {
        if (token === 'token-root') {
          return {
            uid: 'uid-root',
            email: 'root@bernos.test',
            email_verified: true,
            provider: 'google',
          };
        }
        if (token === 'token-buyer') {
          return {
            uid: 'uid-buyer-sec',
            email: 'buyer.sec@bernos.test',
            email_verified: true,
            provider: 'email',
          };
        }
        throw new Error('Auth token has expired');
      },
    });

    const secServer = secApp.listen(0, '127.0.0.1');
    let secUrl = '';
    await new Promise<void>((resolve) => {
      secServer.once('listening', () => {
        const addr = secServer.address();
        if (addr && typeof addr === 'object') {
          secUrl = `http://127.0.0.1:${addr.port}`;
        }
        resolve();
      });
    });

    try {
      // #11: Helmet CSP header is present and blocks objects
      const cspRes = await fetch(`${secUrl}/api/health`);
      assert.equal(cspRes.status, 200);
      const cspHeader = cspRes.headers.get('content-security-policy') || '';
      assert.ok(cspHeader.includes("default-src 'self'"));
      assert.ok(cspHeader.includes("object-src 'none'"));

      // #11: resolvePublicOrigin rejects spoofed X-Forwarded-Host / Host
      const origAppUrl = process.env.APP_URL;
      const origCors = process.env.ALLOWED_CORS_ORIGINS;
      try {
        delete process.env.APP_URL;
        delete process.env.ALLOWED_CORS_ORIGINS;
        resetServerEnvCacheForTests();
        const spoofedReq = {
          headers: { 'x-forwarded-host': 'evil.attacker.com', host: 'evil.attacker.com' },
          get(name: string) {
            return name.toLowerCase() === 'host' ? 'evil.attacker.com' : undefined;
          },
        } as unknown as import('express').Request;
        assert.equal(resolvePublicOrigin(spoofedReq), `http://localhost:${getServerEnv().PORT}`);

        process.env.APP_URL = 'https://bernos.shop';
        resetServerEnvCacheForTests();
        assert.equal(resolvePublicOrigin(spoofedReq), 'https://bernos.shop');
      } finally {
        if (origAppUrl === undefined) delete process.env.APP_URL;
        else process.env.APP_URL = origAppUrl;
        if (origCors === undefined) delete process.env.ALLOWED_CORS_ORIGINS;
        else process.env.ALLOWED_CORS_ORIGINS = origCors;
        resetServerEnvCacheForTests();
      }

      // #6: Expired or invalid Bearer token on optional-auth routes returns 401 (never guest fallback)
      const expiredSession = await fetch(`${secUrl}/api/auth/session`, {
        headers: { Authorization: 'Bearer expired-token' },
      });
      assert.equal(expiredSession.status, 401);

      const expiredOrder = await fetch(`${secUrl}/api/orders`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': 'sec-expired-auth-1',
          Authorization: 'Bearer expired-token',
        },
        body: JSON.stringify({
          customerName: 'Signed In User',
          email: 'buyer.sec@bernos.test',
          customerPhone: '+251 911 445566',
          shippingAddress: 'Bole Road, Addis Ababa',
          fulfillmentType: 'DELIVERY',
          deliveryCoordinates: { lng: 38.79, lat: 9.01 },
          items: [{ productId: 'signature-hoodie', size: 'L', quantity: 1 }],
        }),
      });
      assert.equal(expiredOrder.status, 401);
      const expErr = (await expiredOrder.json()) as { code?: string };
      assert.equal(expErr.code, 'INVALID_AUTH_TOKEN');

      // #3: Missing Idempotency-Key is rejected with 400 on /api/orders
      const missingKeyRes = await fetch(`${secUrl}/api/orders`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customerName: 'Guest Buyer',
          email: 'guest@example.com',
          customerPhone: '+251 911 112233',
          shippingAddress: 'Bole Road, Addis Ababa',
          fulfillmentType: 'DELIVERY',
          deliveryCoordinates: { lng: 38.79, lat: 9.01 },
          items: [{ productId: 'signature-hoodie', size: 'L', quantity: 1 }],
        }),
      });
      assert.equal(missingKeyRes.status, 400);
      assert.equal(((await missingKeyRes.json()) as { code?: string }).code, 'IDEMPOTENCY_KEY_REQUIRED');

      // Verified buyer creates high-spend ($300+) unpaid COD order
      const highSpendCodRes = await fetch(`${secUrl}/api/orders`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': 'sec-buyer-cod-1',
          Authorization: 'Bearer token-buyer',
        },
        body: JSON.stringify({
          customerName: 'VIP Wannabe',
          email: 'buyer.sec@bernos.test',
          customerPhone: '+251 911 778899',
          shippingAddress: 'Bole Medhanialem, Addis Ababa',
          fulfillmentType: 'DELIVERY',
          deliveryCoordinates: { lng: 38.795, lat: 9.005 },
          items: [{ productId: 'signature-hoodie', size: 'L', quantity: 4 }],
        }),
      });
      assert.equal(highSpendCodRes.status, 201);
      const codOrder = (
        (await highSpendCodRes.json()) as {
          order: { id: string; orderNumber: string; verificationCode: string; status: string };
        }
      ).order;

      // #11: Duplicate idempotency replay never exposes order to unauthorized callers, and redacts verificationCode & PII to owning caller
      const anonReplayRes = await fetch(`${secUrl}/api/orders`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': 'sec-buyer-cod-1',
        },
        body: JSON.stringify({
          customerName: 'VIP Wannabe',
          email: 'buyer.sec@bernos.test',
          customerPhone: '+251 911 778899',
          shippingAddress: 'Bole Medhanialem, Addis Ababa',
          fulfillmentType: 'DELIVERY',
          deliveryCoordinates: { lng: 38.795, lat: 9.005 },
          items: [{ productId: 'signature-hoodie', size: 'L', quantity: 4 }],
        }),
      });
      assert.equal(anonReplayRes.status, 409);
      const anonReplayJson = (await anonReplayRes.json()) as {
        code?: string;
        order?: unknown;
      };
      assert.equal(anonReplayJson.code, 'DUPLICATE_ORDER_SUBMISSION');
      assert.equal(anonReplayJson.order, undefined);

      const ownerReplayRes = await fetch(`${secUrl}/api/orders`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': 'sec-buyer-cod-1',
          Authorization: 'Bearer token-buyer',
        },
        body: JSON.stringify({
          customerName: 'VIP Wannabe',
          email: 'buyer.sec@bernos.test',
          customerPhone: '+251 911 778899',
          shippingAddress: 'Bole Medhanialem, Addis Ababa',
          fulfillmentType: 'DELIVERY',
          deliveryCoordinates: { lng: 38.795, lat: 9.005 },
          items: [{ productId: 'signature-hoodie', size: 'L', quantity: 4 }],
        }),
      });
      assert.equal(ownerReplayRes.status, 409);
      const ownerReplayJson = (await ownerReplayRes.json()) as {
        code?: string;
        order: { verificationCode: string; email: string; shippingAddress: string };
      };
      assert.equal(ownerReplayJson.code, 'DUPLICATE_ORDER_SUBMISSION');
      assert.equal(ownerReplayJson.order.verificationCode, '');
      assert.equal(ownerReplayJson.order.email, '');
      assert.equal(ownerReplayJson.order.shippingAddress, '');

      // #9: Unpaid/incomplete $380 order does NOT qualify buyer for VIP waitlist
      const waitlistMeBefore = (await (
        await fetch(`${secUrl}/api/waitlist/me`, {
          headers: { Authorization: 'Bearer token-buyer' },
        })
      ).json()) as { eligibility: { isEligible: boolean; ordersCount: number } };
      assert.equal(waitlistMeBefore.eligibility.isEligible, false);
      assert.equal(waitlistMeBefore.eligibility.ordersCount, 0);

      const joinDenied = await fetch(`${secUrl}/api/waitlist/join`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer token-buyer',
        },
        body: JSON.stringify({ preferredCategory: 'OUTERWEAR', preferredSize: 'L' }),
      });
      assert.equal(joinDenied.status, 403);

      // #1: Handoff rejects wrong/missing code, rejects non-OUT_FOR_DELIVERY status
      const handoffNoCode = await fetch(
        `${secUrl}/api/admin/driver-dispatch/${encodeURIComponent(codOrder.orderNumber)}/handoff`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer token-root',
          },
          body: JSON.stringify({}),
        }
      );
      assert.equal(handoffNoCode.status, 400);

      const handoffWrongStage = await fetch(
        `${secUrl}/api/admin/driver-dispatch/${encodeURIComponent(codOrder.orderNumber)}/handoff`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer token-root',
          },
          body: JSON.stringify({ verificationCode: codOrder.verificationCode }),
        }
      );
      assert.equal(handoffWrongStage.status, 400);
      assert.equal(
        ((await handoffWrongStage.json()) as { code?: string }).code,
        'INVALID_HANDOFF_STAGE'
      );

      // #12: Self-service account deletion is blocked (409) while an order is active in flight
      const deleteWhileActive = await fetch(`${secUrl}/api/account/me`, {
        method: 'DELETE',
        headers: { Authorization: 'Bearer token-buyer' },
      });
      assert.equal(deleteWhileActive.status, 409);
      assert.equal(
        ((await deleteWhileActive.json()) as { code?: string }).code,
        'ACTIVE_ORDERS_PRESENT'
      );

      // Move order to OUT_FOR_DELIVERY -> customer can no longer self-cancel (#5)
      const advanceRes = await fetch(
        `${secUrl}/api/admin/orders/${encodeURIComponent(codOrder.orderNumber)}/status`,
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer token-root',
          },
          body: JSON.stringify({ status: 'OUT_FOR_DELIVERY' }),
        }
      );
      assert.equal(advanceRes.status, 200);

      const customerCancelTooLate = await fetch(
        `${secUrl}/api/orders/${encodeURIComponent(codOrder.id)}/cancel`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer token-buyer',
          },
          body: JSON.stringify({ reason: 'Changed mind mid-delivery' }),
        }
      );
      assert.equal(customerCancelTooLate.status, 409);

      // #1: Now handoff succeeds with exact verificationCode -> COMPLETED & PAID
      const handoffGood = await fetch(
        `${secUrl}/api/admin/driver-dispatch/${encodeURIComponent(codOrder.orderNumber)}/handoff`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer token-root',
          },
          body: JSON.stringify({ verificationCode: codOrder.verificationCode }),
        }
      );
      assert.equal(handoffGood.status, 200);
      const handoffJson = (await handoffGood.json()) as {
        order: { status: string; paymentStatus: string };
      };
      assert.equal(handoffJson.order.status, 'COMPLETED');
      assert.equal(handoffJson.order.paymentStatus, 'PAID');

      // Re-handoff of already COMPLETED order is rejected (409)
      const handoffReplay = await fetch(
        `${secUrl}/api/admin/driver-dispatch/${encodeURIComponent(codOrder.orderNumber)}/handoff`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer token-root',
          },
          body: JSON.stringify({ verificationCode: codOrder.verificationCode }),
        }
      );
      assert.equal(handoffReplay.status, 409);

      // #9: Now that the 4-piece order is COMPLETED + PAID, buyer qualifies & joins waitlist
      const joinAllowed = await fetch(`${secUrl}/api/waitlist/join`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer token-buyer',
        },
        body: JSON.stringify({ preferredCategory: 'OUTERWEAR', preferredSize: 'L' }),
      });
      assert.equal(joinAllowed.status, 201);

      // #12: Now all orders are finalized -> DELETE /api/account/me succeeds, scrubs order PII, and removes waitlist entry
      const deleteNowOk = await fetch(`${secUrl}/api/account/me`, {
        method: 'DELETE',
        headers: { Authorization: 'Bearer token-buyer' },
      });
      assert.equal(deleteNowOk.status, 200);
      const delJson = (await deleteNowOk.json()) as {
        ok: boolean;
        scrubbedOrders: number;
        anonymizedOrders: number;
      };
      assert.equal(delJson.ok, true);
      assert.equal(delJson.scrubbedOrders, 1);
      assert.equal(delJson.anonymizedOrders, 1);

      const postDeleteState = loadBackendState();
      assert.equal(
        postDeleteState.waitlist.some((w) => w.userId === 'uid-buyer-sec'),
        false
      );
      const scrubbedOrder = postDeleteState.orders.find((o) => o.id === codOrder.id);
      assert.equal(scrubbedOrder?.buyerUid, 'deleted-user');
      assert.equal(scrubbedOrder?.email, 'deleted@redacted.local');

      // #2 & #4: Braintree status classification & 45-minute unpaid order expiry reconciliation
      assert.equal(classifyBraintreeTransactionStatus('settled'), 'PAID');
      assert.equal(classifyBraintreeTransactionStatus('processor_declined'), 'CANCELLED');
      assert.equal(classifyBraintreeTransactionStatus('authorized'), 'PENDING');

      const recState = loadBackendState();
      const stockBeforeExpiry = recState.productStock['signature-hoodie']?.stock ?? 20;
      recState.productStock['signature-hoodie'] = {
        productId: 'signature-hoodie',
        stock: Math.max(0, stockBeforeExpiry - 2),
        updatedAtMs: Date.now(),
      };
      const staleCreatedAt = Date.now() - (UNPAID_ORDER_EXPIRY_MS + 60_000);
      recState.orders.unshift({
        id: 'ord_stale_bt_1',
        orderNumber: 'BRN-STALE1',
        buyerUid: 'guest-web',
        buyerAuthProvider: 'guest',
        customerName: 'Stale Checkout',
        email: 'stale@example.com',
        shippingAddress: 'Bole Atlas, Addis Ababa',
        fulfillmentType: 'DELIVERY',
        paymentMethod: 'PAYPAL_BRAINTREE',
        paymentStatus: 'PENDING_BRAINTREE',
        paymentGateway: 'PAYPAL_BRAINTREE',
        branchId: 'addis-bole',
        verificationCode: 'BRN-STALE99',
        itemCount: 2,
        subtotalCents: 19000,
        bundleDiscountCents: 0,
        shippingCents: 0,
        driverDeliveryFeeCents: 500,
        totalCents: 19000,
        subtotal: 190,
        bundleDiscount: 0,
        shipping: 0,
        deliveryDistanceKm: 2,
        driverDeliveryFee: 5,
        total: 190,
        currency: 'USD',
        items: [
          {
            productId: 'signature-hoodie',
            name: 'SIGNATURE HOODIE',
            sku: '001',
            size: 'L',
            quantity: 2,
            unitPriceCents: 9500,
            lineTotalCents: 19000,
            lineTotal: 190,
          },
        ],
        status: 'CONFIRMED',
        createdAtMs: staleCreatedAt,
        updatedAtMs: staleCreatedAt,
        isGuestOrder: true,
        idempotencyKey: 'idem-stale-bt-1',
      });
      recState.idempotencyRecords.unshift({
        key: 'idem-stale-bt-1',
        route: 'braintree',
        orderId: 'ord_stale_bt_1',
        buyerUid: 'guest-web',
        email: 'stale@example.com',
        createdAtMs: staleCreatedAt,
        updatedAtMs: staleCreatedAt,
        status: 'PENDING_GATEWAY',
      });
      saveBackendState(recState);

      const recSummary = await runPaymentReconciliation('test-reconciler', Date.now());
      assert.equal(recSummary.expiredCancelledCount, 1);
      const afterRec = loadBackendState();
      const expiredBtOrder = afterRec.orders.find((o) => o.id === 'ord_stale_bt_1');
      assert.equal(expiredBtOrder?.status, 'CANCELLED');
      assert.equal(expiredBtOrder?.paymentStatus, 'CANCELLED');
      assert.equal(afterRec.productStock['signature-hoodie']?.stock, stockBeforeExpiry);
      const expiredIdemp = afterRec.idempotencyRecords.find((r) => r.key === 'idem-stale-bt-1');
      assert.equal(expiredIdemp?.status, 'FAILED');
    } finally {
      if (prevDbBackup !== null) {
        fs.writeFileSync(dbFilePath, prevDbBackup, 'utf8');
      } else if (fs.existsSync(dbFilePath)) {
        fs.unlinkSync(dbFilePath);
      }
      resetBackendStateCacheForTests();
      secServer.closeAllConnections?.();
      await new Promise<void>((resolve) => secServer.close(() => resolve()));
    }
  });

  it('enforces server-side exclusive garment access across checkout and hardened CSP headers (#6, #13)', async () => {
    const dbFilePath = path.resolve(process.cwd(), '.data', 'bernos-backend.json');
    const prevDbBackup = fs.existsSync(dbFilePath)
      ? fs.readFileSync(dbFilePath, 'utf8')
      : null;
    if (fs.existsSync(dbFilePath)) {
      fs.unlinkSync(dbFilePath);
    }
    resetBackendStateCacheForTests();
    resetExtraCatalogCacheForTests();

    const prevSupabaseUrl = process.env.SUPABASE_URL;
    const prevServiceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    const prevBtMerchant = process.env.BRAINTREE_MERCHANT_ID;
    const prevBtPub = process.env.BRAINTREE_PUBLIC_KEY;
    const prevBtPriv = process.env.BRAINTREE_PRIVATE_KEY;

    // Mock Supabase catalog containing an exclusive VIP SKU
    const vipCatalogServer = http.createServer((req, res) => {
      if ((req.url ?? '').startsWith('/rest/v1/clothes')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify([
            {
              id: 'vip-archive-coat',
              sku: '099',
              name: 'VIP ARCHIVE COAT',
              price_cents: 24000,
              specs: 'Midnight Melton / Limited Drop',
              image: '/images/product-hoodie.png',
              category: 'OUTERWEAR',
              sizes: ['M', 'L'],
              status: 'PUBLISHED',
              is_exclusive: true,
              stock: 8,
            },
          ])
        );
        return;
      }
      if ((req.url ?? '').startsWith('/rest/v1/rpc/reserve_stock_and_insert_order')) {
        let rawBody = '';
        req.on('data', (chunk) => {
          rawBody += String(chunk);
        });
        req.on('end', () => {
          const parsed = JSON.parse(rawBody || '{}') as { p_order?: { id?: string } };
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              ok: true,
              orderId: parsed.p_order?.id ?? 'ord-vip-1',
            })
          );
        });
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('[]');
    });

    await new Promise<void>((resolve) => vipCatalogServer.listen(0, '127.0.0.1', () => resolve()));
    const catAddr = vipCatalogServer.address();
    assert.ok(catAddr && typeof catAddr === 'object');

    process.env.SUPABASE_URL = `http://127.0.0.1:${catAddr.port}`;
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'mock-service-role-key-for-testing-only';
    process.env.BRAINTREE_MERCHANT_ID = 'mock_merchant_id';
    process.env.BRAINTREE_PUBLIC_KEY = 'mock_public_key';
    process.env.BRAINTREE_PRIVATE_KEY = 'mock_private_key';
    resetServerEnvCacheForTests();
    resetSupabaseAdminClientForTests();

    let strictCheckCount = 0;
    const vipApp = createBernosBackendApp({
      rootAdminEmail: 'root@bernos.test',
      disableEmailSend: true,
      verifyToken: async (token: string) => {
        if (token === 'ordinary-buyer') {
          return { uid: 'uid-ordinary', email: 'ordinary@bernos.test', email_verified: true };
        }
        if (token === 'invited-buyer') {
          return { uid: 'uid-invited', email: 'invited@bernos.test', email_verified: true };
        }
        if (token === 'top-buyer') {
          return { uid: 'uid-top', email: 'top@bernos.test', email_verified: true };
        }
        throw new Error('INVALID_TOKEN');
      },
      verifyTokenStrict: async (token: string) => {
        strictCheckCount += 1;
        if (token === 'ordinary-buyer') {
          return { uid: 'uid-ordinary', email: 'ordinary@bernos.test', email_verified: true };
        }
        if (token === 'invited-buyer') {
          return { uid: 'uid-invited', email: 'invited@bernos.test', email_verified: true };
        }
        if (token === 'top-buyer') {
          return { uid: 'uid-top', email: 'top@bernos.test', email_verified: true };
        }
        throw new Error('INVALID_TOKEN');
      },
    });

    const vipServer = vipApp.listen(0, '127.0.0.1');
    let baseUrl = '';
    await new Promise<void>((resolve) => {
      vipServer.once('listening', () => {
        const a = vipServer.address();
        if (a && typeof a === 'object') baseUrl = `http://127.0.0.1:${a.port}`;
        resolve();
      });
    });

    try {
      // Medium #13: Hardened CSP excludes 'unsafe-eval', adds script-src-attr 'none' and form-action 'self'
      const healthRes = await fetch(`${baseUrl}/api/health`);
      assert.equal(healthRes.status, 200);
      const cspHeader = healthRes.headers.get('content-security-policy') ?? '';
      assert.ok(cspHeader.length > 0);
      assert.equal(cspHeader.includes("'unsafe-eval'"), false);
      assert.match(cspHeader, /script-src-attr\s+'none'/i);
      assert.match(cspHeader, /form-action\s+'self'/i);

      // Seed VIP waitlist invite & Top Customer qualifying history in local state
      const st = loadBackendState();
      st.waitlist.push({
        id: 'uid-invited',
        userId: 'uid-invited',
        customerName: 'Invited VIP',
        email: 'invited@bernos.test',
        preferredCategory: 'OUTERWEAR',
        preferredSize: 'L',
        ordersCount: 1,
        totalSpent: 120,
        totalUnitsBought: 1,
        proofOrderIds: ['BRN-PROOF1'],
        status: 'INVITED',
        createdAtMs: Date.now() - 10_000,
        updatedAtMs: Date.now() - 10_000,
      });
      st.orders.push({
        id: 'ord-top-qualify',
        orderNumber: 'BRN-TOP1',
        buyerUid: 'uid-top',
        buyerAuthProvider: 'email',
        customerName: 'Top VIP',
        email: 'top@bernos.test',
        shippingAddress: 'Bole Medhanialem, Addis Ababa',
        fulfillmentType: 'PICKUP',
        paymentMethod: 'PAYPAL_BRAINTREE',
        paymentStatus: 'PAID',
        paymentGateway: 'PAYPAL_BRAINTREE',
        branchId: 'addis-bole',
        verificationCode: 'BRN-VIPTOP',
        itemCount: 4,
        subtotalCents: 35000,
        bundleDiscountCents: 0,
        shippingCents: 0,
        driverDeliveryFeeCents: 0,
        totalCents: 35000,
        subtotal: 350,
        bundleDiscount: 0,
        shipping: 0,
        deliveryDistanceKm: 0,
        driverDeliveryFee: 0,
        total: 350,
        currency: 'USD',
        items: [
          {
            productId: 'signature-hoodie',
            name: 'SIGNATURE HOODIE',
            sku: '001',
            size: 'L',
            quantity: 4,
            unitPriceCents: 9500,
            lineTotalCents: 35000,
            lineTotal: 350,
          },
        ],
        status: 'COMPLETED',
        createdAtMs: Date.now() - 60_000,
        updatedAtMs: Date.now() - 60_000,
        isGuestOrder: false,
      });
      saveBackendStateLocally(st);

      const vipPayload = {
        customerName: 'VIP Tester',
        email: 'ordinary@bernos.test',
        customerPhone: '+251911223344',
        shippingAddress: 'Bole Medhanialem, Addis Ababa',
        fulfillmentType: 'DELIVERY',
        deliveryCoordinates: { lng: 38.788, lat: 8.999 },
        items: [{ productId: 'vip-archive-coat', size: 'L', quantity: 1 }],
      };

      // 1) Guest cannot order exclusive drop item
      const guestVipRes = await fetch(`${baseUrl}/api/orders`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': 'vip-guest-1',
        },
        body: JSON.stringify(vipPayload),
      });
      assert.equal(guestVipRes.status, 403);
      const guestVipJson = (await guestVipRes.json()) as { code: string };
      assert.equal(guestVipJson.code, 'EXCLUSIVE_ACCESS_REQUIRED');

      // 2) Ordinary non-VIP buyer rejected on both COD and Braintree endpoints BEFORE card charge
      const ordinaryCodRes = await fetch(`${baseUrl}/api/orders`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer ordinary-buyer',
          'Idempotency-Key': 'vip-ord-cod-1',
        },
        body: JSON.stringify(vipPayload),
      });
      assert.equal(ordinaryCodRes.status, 403);
      assert.ok(strictCheckCount >= 1);

      const ordinaryBtRes = await fetch(`${baseUrl}/api/payments/braintree/checkout`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer ordinary-buyer',
          'Idempotency-Key': 'vip-ord-bt-1',
        },
        body: JSON.stringify({
          ...vipPayload,
          paymentMethodNonce: 'fake-valid-nonce',
        }),
      });
      assert.equal(ordinaryBtRes.status, 403);
      const ordinaryBtJson = (await ordinaryBtRes.json()) as { code: string };
      assert.equal(ordinaryBtJson.code, 'EXCLUSIVE_ACCESS_REQUIRED');

      // 3) INVITED waitlist member can reserve & place exclusive order via transactional RPC
      const invitedRes = await fetch(`${baseUrl}/api/orders`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer invited-buyer',
          'Idempotency-Key': 'vip-invited-1',
        },
        body: JSON.stringify({
          ...vipPayload,
          email: 'invited@bernos.test',
        }),
      });
      assert.equal(invitedRes.status, 201);

      // 4) Qualifying Top Customer (COMPLETED + PAID) can purchase exclusive garment
      const topRes = await fetch(`${baseUrl}/api/orders`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer top-buyer',
          'Idempotency-Key': 'vip-top-1',
        },
        body: JSON.stringify({
          ...vipPayload,
          email: 'top@bernos.test',
        }),
      });
      assert.equal(topRes.status, 201);
    } finally {
      if (prevSupabaseUrl === undefined) delete process.env.SUPABASE_URL;
      else process.env.SUPABASE_URL = prevSupabaseUrl;
      if (prevServiceRoleKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
      else process.env.SUPABASE_SERVICE_ROLE_KEY = prevServiceRoleKey;
      if (prevBtMerchant === undefined) delete process.env.BRAINTREE_MERCHANT_ID;
      else process.env.BRAINTREE_MERCHANT_ID = prevBtMerchant;
      if (prevBtPub === undefined) delete process.env.BRAINTREE_PUBLIC_KEY;
      else process.env.BRAINTREE_PUBLIC_KEY = prevBtPub;
      if (prevBtPriv === undefined) delete process.env.BRAINTREE_PRIVATE_KEY;
      else process.env.BRAINTREE_PRIVATE_KEY = prevBtPriv;
      resetServerEnvCacheForTests();
      resetSupabaseAdminClientForTests();
      resetExtraCatalogCacheForTests();
      if (prevDbBackup !== null) {
        fs.writeFileSync(dbFilePath, prevDbBackup, 'utf8');
      } else if (fs.existsSync(dbFilePath)) {
        fs.unlinkSync(dbFilePath);
      }
      resetBackendStateCacheForTests();
      vipServer.closeAllConnections?.();
      await new Promise<void>((resolve) => vipServer.close(() => resolve()));
      vipCatalogServer.closeAllConnections?.();
      await new Promise<void>((resolve) => vipCatalogServer.close(() => resolve()));
    }
  });

  it('syncs team claims via profiles lookup, revokes sessions, fails closed on sync error, and surfaces RPC failures loudly (#3, #4, #5)', async () => {
    const dbFilePath = path.resolve(process.cwd(), '.data', 'bernos-backend.json');
    const prevDbBackup = fs.existsSync(dbFilePath)
      ? fs.readFileSync(dbFilePath, 'utf8')
      : null;
    if (fs.existsSync(dbFilePath)) {
      fs.unlinkSync(dbFilePath);
    }
    resetBackendStateCacheForTests();
    resetExtraCatalogCacheForTests();

    const prevSupabaseUrl = process.env.SUPABASE_URL;
    const prevServiceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

    const staffUid = '55555555-5555-4555-8555-555555555555';
    let failClaimUpdate = true;
    let failOrderRpc = false;
    let listUsersCalled = false;
    let profileLookupCount = 0;
    let claimUpdateAttempts = 0;
    let revokeRpcCount = 0;

    const mockSupabaseServer = http.createServer((req, res) => {
      const reqUrl = req.url ?? '';
      if (reqUrl.startsWith('/auth/v1/admin/users?')) {
        listUsersCalled = true;
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ message: 'listUsers must not be called' }));
        return;
      }
      if (reqUrl.startsWith('/rest/v1/profiles')) {
        profileLookupCount += 1;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ id: staffUid, email: 'staff.ops@bernos.test' }));
        return;
      }
      if (reqUrl === `/auth/v1/admin/users/${staffUid}` && req.method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            id: staffUid,
            email: 'staff.ops@bernos.test',
            app_metadata: { provider: 'email' },
          })
        );
        return;
      }
      if (reqUrl === `/auth/v1/admin/users/${staffUid}` && req.method === 'PUT') {
        claimUpdateAttempts += 1;
        if (failClaimUpdate) {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ message: 'Claim update upstream failure' }));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            id: staffUid,
            email: 'staff.ops@bernos.test',
            app_metadata: { provider: 'email', role: 'ADMIN' },
          })
        );
        return;
      }
      if (reqUrl.startsWith('/rest/v1/rpc/revoke_user_sessions')) {
        revokeRpcCount += 1;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(2));
        return;
      }
      if (reqUrl.startsWith('/rest/v1/rpc/reserve_stock_and_insert_order')) {
        if (failOrderRpc) {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ message: 'Postgres lock timeout' }));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, orderId: 'ord-rpc-ok' }));
        return;
      }
      if (reqUrl.startsWith('/rest/v1/')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(req.method === 'GET' ? '[]' : '{}');
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{}');
    });

    await new Promise<void>((resolve) =>
      mockSupabaseServer.listen(0, '127.0.0.1', () => resolve())
    );
    const mockAddr = mockSupabaseServer.address();
    assert.ok(mockAddr && typeof mockAddr === 'object');

    process.env.SUPABASE_URL = `http://127.0.0.1:${mockAddr.port}`;
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'mock-service-role-key-for-testing-only';
    resetServerEnvCacheForTests();
    resetSupabaseAdminClientForTests();

    const syncApp = createBernosBackendApp({
      rootAdminEmail: 'root@bernos.test',
      disableEmailSend: true,
      verifyToken: async (token: string) => {
        if (token === 'token-root') {
          return { uid: 'uid-root', email: 'root@bernos.test', email_verified: true };
        }
        if (token === 'token-buyer') {
          return { uid: 'uid-buyer', email: 'buyer@bernos.test', email_verified: true };
        }
        throw new Error('INVALID_TOKEN');
      },
    });

    const syncServer = syncApp.listen(0, '127.0.0.1');
    let baseUrl = '';
    await new Promise<void>((resolve) => {
      syncServer.once('listening', () => {
        const a = syncServer.address();
        if (a && typeof a === 'object') baseUrl = `http://127.0.0.1:${a.port}`;
        resolve();
      });
    });

    try {
      // 1) Claim sync failure returns 502 and leaves roster unmutated (#4)
      const failAddRes = await fetch(`${baseUrl}/api/team/members`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer token-root',
        },
        body: JSON.stringify({
          email: 'staff.ops@bernos.test',
          name: 'Staff Ops',
          role: 'ADMIN',
          branchId: 'addis-bole',
        }),
      });
      assert.equal(failAddRes.status, 502);
      const failAddJson = (await failAddRes.json()) as { code: string };
      assert.equal(failAddJson.code, 'AUTH_CLAIM_SYNC_FAILED');
      assert.equal(listUsersCalled, false);
      assert.ok(profileLookupCount >= 1);
      assert.equal(claimUpdateAttempts, 2, 'Expected 2 claim sync attempts on retry');
      assert.equal(
        loadBackendState().teamAccess.some((m) => m.email === 'staff.ops@bernos.test'),
        false
      );

      // 2) Claim sync success updates roster and revokes sessions (#4, #5)
      failClaimUpdate = false;
      const okAddRes = await fetch(`${baseUrl}/api/team/members`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer token-root',
        },
        body: JSON.stringify({
          email: 'staff.ops@bernos.test',
          name: 'Staff Ops',
          role: 'ADMIN',
          branchId: 'addis-bole',
        }),
      });
      const okAddBody = (await okAddRes.json()) as Record<string, unknown>;
      assert.equal(okAddRes.status, 201, `Unexpected response: ${JSON.stringify(okAddBody)}`);
      assert.equal(revokeRpcCount, 1);
      assert.equal(
        loadBackendState().teamAccess.some((m) => m.email === 'staff.ops@bernos.test'),
        true
      );

      // 3) Supabase RPC failure returns loud 503 DATABASE_TX_UNAVAILABLE rather than silent console.warn (#3)
      failOrderRpc = true;
      const rpcFailRes = await fetch(`${baseUrl}/api/orders`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer token-buyer',
          'Idempotency-Key': 'rpc-fail-order-1',
        },
        body: JSON.stringify({
          customerName: 'Buyer Test',
          email: 'buyer@bernos.test',
          customerPhone: '+251911223344',
          shippingAddress: 'Bole Medhanialem, Addis Ababa',
          fulfillmentType: 'DELIVERY',
          deliveryCoordinates: { lng: 38.788, lat: 8.999 },
          items: [{ productId: 'signature-hoodie', size: 'L', quantity: 1 }],
        }),
      });
      assert.equal(rpcFailRes.status, 503);
      const rpcFailJson = (await rpcFailRes.json()) as { code: string };
      assert.equal(rpcFailJson.code, 'DATABASE_TX_UNAVAILABLE');
    } finally {
      if (prevSupabaseUrl === undefined) delete process.env.SUPABASE_URL;
      else process.env.SUPABASE_URL = prevSupabaseUrl;
      if (prevServiceRoleKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
      else process.env.SUPABASE_SERVICE_ROLE_KEY = prevServiceRoleKey;
      resetServerEnvCacheForTests();
      resetSupabaseAdminClientForTests();
      if (prevDbBackup !== null) {
        fs.writeFileSync(dbFilePath, prevDbBackup, 'utf8');
      } else if (fs.existsSync(dbFilePath)) {
        fs.unlinkSync(dbFilePath);
      }
      resetBackendStateCacheForTests();
      syncServer.closeAllConnections?.();
      await new Promise<void>((resolve) => syncServer.close(() => resolve()));
      mockSupabaseServer.closeAllConnections?.();
      await new Promise<void>((resolve) => mockSupabaseServer.close(() => resolve()));
    }
  });
});

