import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { createBernosBackendApp } from './server.ts';
import { getServerEnv, resetServerEnvCacheForTests } from './config/env.ts';
import type braintree from 'braintree';
import {
  classifyBraintreeTransactionStatus,
  computeAuthoritativeCartPricing,
  formatBraintreeDeclineMessage,
  getBraintreePaymentConfig,
  verifyBraintreeTransactionAmountAndCurrency,
} from './payments.ts';
import { runPaymentReconciliation, UNPAID_ORDER_EXPIRY_MS } from './services/reconciliation.ts';
import { resetSupabaseAdminClientForTests } from './services/supabase.ts';
import { commitAtomicOrderRepo } from './services/repo.ts';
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

      // 1) With unconfigured Braintree gateway (null), expired PAYPAL_BRAINTREE order is SKIPPED (never blindly cancelled)
      const skipRecSummary = await runPaymentReconciliation('test-reconciler', Date.now(), {
        gateway: null,
      });
      assert.equal(skipRecSummary.expiredCancelledCount, 0);
      assert.equal(skipRecSummary.details[0]?.outcome, 'SKIPPED');
      assert.equal(
        loadBackendState().orders.find((o) => o.id === 'ord_stale_bt_1')?.status,
        'CONFIRMED'
      );

      // 2) With a mock gateway that finds an authorized transaction, expired order is SKIPPED and tx ID is linked
      const makeMockSearchStream = (txs: Array<Record<string, unknown>>, err?: Error) => {
        const stream = new EventEmitter();
        queueMicrotask(() => {
          if (err) {
            stream.emit('error', err);
            return;
          }
          for (const tx of txs) stream.emit('data', tx);
          stream.emit('end');
        });
        return stream;
      };

      const mockAuthorizedGw = {
        transaction: {
          search: () =>
            makeMockSearchStream([
              { id: 'bt-tx-auth-1', status: 'authorized', amount: '190.00', currencyIsoCode: 'USD' },
            ]),
          find: async () => {
            throw new Error('Unexpected find');
          },
        },
      } as unknown as braintree.BraintreeGateway;
      const authSkipSummary = await runPaymentReconciliation('test-reconciler', Date.now(), {
        gateway: mockAuthorizedGw,
      });
      assert.equal(authSkipSummary.expiredCancelledCount, 0);
      assert.equal(authSkipSummary.details[0]?.outcome, 'SKIPPED');
      assert.equal(
        loadBackendState().orders.find((o) => o.id === 'ord_stale_bt_1')?.braintreeTransactionId,
        'bt-tx-auth-1'
      );

      // Clear braintreeTransactionId so next pass tests confirmed "no tx exists on gateway"
      const resetOrderState = loadBackendState();
      const targetOrd = resetOrderState.orders.find((o) => o.id === 'ord_stale_bt_1');
      if (targetOrd) {
        delete targetOrd.braintreeTransactionId;
        saveBackendState(resetOrderState);
      }

      // 3) Only when the configured gateway cleanly confirms no transaction exists is the >45m order cancelled & restocked
      const mockAbsentGw = {
        transaction: {
          search: () => makeMockSearchStream([]),
        },
      } as unknown as braintree.BraintreeGateway;
      const recSummary = await runPaymentReconciliation('test-reconciler', Date.now(), {
        gateway: mockAbsentGw,
      });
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

  it('enforces strict Drop-002 allocation, fail-closed unknown products, staff non-bypass, cancel restoration, Root-Admin catalog API, and hardened CSP (#3, #5, #6, #13)', async () => {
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

    const nowMs = Date.now();
    const clothesTable: Array<Record<string, unknown>> = [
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
    ];
    const styledFitsTable: Array<Record<string, unknown>> = [];
    const waitlistTable: Array<Record<string, unknown>> = [
      {
        id: 'uid-invited',
        user_id: 'uid-invited',
        email: 'invited@bernos.test',
        status: 'INVITED',
        drop_id: 'DROP-002',
        invited_at_ms: nowMs - 10_000,
        expires_at_ms: nowMs + 3_600_000,
        max_units: 2,
        units_claimed: 0,
        created_at_ms: nowMs - 10_000,
        updated_at_ms: nowMs - 10_000,
        payload: {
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
          dropId: 'DROP-002',
          invitedAtMs: nowMs - 10_000,
          expiresAtMs: nowMs + 3_600_000,
          maxUnits: 2,
          unitsClaimed: 0,
          createdAtMs: nowMs - 10_000,
          updatedAtMs: nowMs - 10_000,
        },
      },
      {
        id: 'uid-expired',
        user_id: 'uid-expired',
        email: 'expired@bernos.test',
        status: 'INVITED',
        drop_id: 'DROP-002',
        invited_at_ms: nowMs - 200_000,
        expires_at_ms: nowMs - 5_000,
        max_units: 2,
        units_claimed: 0,
        created_at_ms: nowMs - 200_000,
        updated_at_ms: nowMs - 200_000,
        payload: {
          id: 'uid-expired',
          userId: 'uid-expired',
          customerName: 'Expired VIP',
          email: 'expired@bernos.test',
          preferredCategory: 'OUTERWEAR',
          preferredSize: 'L',
          ordersCount: 2,
          totalSpent: 200,
          totalUnitsBought: 2,
          proofOrderIds: ['BRN-EXP1'],
          status: 'INVITED',
          dropId: 'DROP-002',
          invitedAtMs: nowMs - 200_000,
          expiresAtMs: nowMs - 5_000,
          maxUnits: 2,
          unitsClaimed: 0,
          createdAtMs: nowMs - 200_000,
          updatedAtMs: nowMs - 200_000,
        },
      },
      {
        id: 'uid-exhausted',
        user_id: 'uid-exhausted',
        email: 'exhausted@bernos.test',
        status: 'INVITED',
        drop_id: 'DROP-002',
        invited_at_ms: nowMs - 10_000,
        expires_at_ms: nowMs + 3_600_000,
        max_units: 2,
        units_claimed: 2,
        created_at_ms: nowMs - 10_000,
        updated_at_ms: nowMs - 10_000,
        payload: {
          id: 'uid-exhausted',
          userId: 'uid-exhausted',
          customerName: 'Exhausted VIP',
          email: 'exhausted@bernos.test',
          preferredCategory: 'OUTERWEAR',
          preferredSize: 'L',
          ordersCount: 3,
          totalSpent: 320,
          totalUnitsBought: 3,
          proofOrderIds: ['BRN-EXH1'],
          status: 'INVITED',
          dropId: 'DROP-002',
          invitedAtMs: nowMs - 10_000,
          expiresAtMs: nowMs + 3_600_000,
          maxUnits: 2,
          unitsClaimed: 2,
          createdAtMs: nowMs - 10_000,
          updatedAtMs: nowMs - 10_000,
        },
      },
    ];
    const teamTable: Array<Record<string, unknown>> = [
      {
        id: 'staff_bernos_test',
        email: 'staff@bernos.test',
        name: 'Branch Admin Staff',
        role: 'ADMIN',
        status: 'ACTIVE',
        branch_id: 'addis-bole',
        branch_name: 'ADDIS BOLE',
        updated_at_ms: nowMs,
      },
    ];
    const ordersTable: Array<Record<string, unknown>> = [
      {
        id: 'ord-top-qualify',
        order_number: 'BRN-TOP1',
        buyer_uid: 'uid-top',
        email: 'top@bernos.test',
        branch_id: 'addis-bole',
        status: 'COMPLETED',
        payment_method: 'PAYPAL_BRAINTREE',
        payment_status: 'PAID',
        total_cents: 35000,
        created_at_ms: nowMs - 60_000,
        updated_at_ms: nowMs - 60_000,
        payload: {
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
          createdAtMs: nowMs - 60_000,
          updatedAtMs: nowMs - 60_000,
          isGuestOrder: false,
        },
      },
    ];
    const idempotencyTable: Array<Record<string, unknown>> = [];
    const productStockTable: Array<Record<string, unknown>> = [];

    const readJsonBody = (req: http.IncomingMessage): Promise<unknown> =>
      new Promise((resolve) => {
        let raw = '';
        req.on('data', (chunk) => {
          raw += String(chunk);
        });
        req.on('end', () => {
          try {
            resolve(JSON.parse(raw || '{}'));
          } catch {
            resolve({});
          }
        });
      });

    const matchesFilter = (row: Record<string, unknown>, urlObj: URL): boolean => {
      for (const [key, val] of urlObj.searchParams.entries()) {
        if (key === 'select' || key === 'order' || key === 'limit' || key === 'on_conflict') {
          continue;
        }
        const field = key.startsWith('payload->>') ? key.slice('payload->>'.length) : key;
        const targetObj =
          key.startsWith('payload->>') && row.payload && typeof row.payload === 'object'
            ? (row.payload as Record<string, unknown>)
            : row;
        const actual = targetObj[field];
        if (val.startsWith('eq.')) {
          if (String(actual ?? '') !== val.slice(3)) return false;
        } else if (val.startsWith('neq.')) {
          if (String(actual ?? '') === val.slice(4)) return false;
        } else if (val.startsWith('in.(') && val.endsWith(')')) {
          const items = val
            .slice(4, -1)
            .split(',')
            .map((s) => s.trim().replace(/^"|"$/g, ''));
          if (!items.includes(String(actual ?? ''))) return false;
        } else if (val.startsWith('not.in.(') && val.endsWith(')')) {
          const items = val
            .slice(8, -1)
            .split(',')
            .map((s) => s.trim().replace(/^"|"$/g, ''));
          if (items.includes(String(actual ?? ''))) return false;
        }
      }
      return true;
    };

    const sendPostgrest = (
      req: http.IncomingMessage,
      res: http.ServerResponse,
      rows: Array<Record<string, unknown>>
    ) => {
      const accept = String(req.headers.accept ?? '');
      if (accept.includes('application/vnd.pgrst.object+json')) {
        if (rows.length === 0) {
          res.writeHead(406, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              code: 'PGRST116',
              details: 'The result contains 0 rows',
              hint: null,
              message: 'JSON object requested, multiple (or no) rows returned',
            })
          );
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(rows[0]));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(rows));
    };

    // Mock Supabase server backing all targeted Postgres tables + RPCs
    const vipCatalogServer = http.createServer(async (req, res) => {
      const urlObj = new URL(req.url ?? '/', 'http://127.0.0.1');
      const pathName = urlObj.pathname;

      if (pathName === '/rest/v1/rpc/reserve_stock_and_insert_order') {
        const body = (await readJsonBody(req)) as {
          p_order?: Record<string, unknown>;
          p_exclusive_claim?: { userId?: string; dropId?: string; units?: number } | null;
          p_idempotency_key?: string;
          p_route?: string;
          p_idempotency_status?: string;
        };
        const claim = body.p_exclusive_claim;
        if (claim?.userId) {
          const wl = waitlistTable.find((w) => w.user_id === claim.userId);
          if (!wl || wl.status !== 'INVITED') {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: false, code: 'EXCLUSIVE_ACCESS_REQUIRED' }));
            return;
          }
          const maxU = Number(wl.max_units ?? 0);
          const claimedU = Number(wl.units_claimed ?? 0);
          const reqU = Number(claim.units ?? 1);
          if (claimedU + reqU > maxU) {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: false, code: 'EXCLUSIVE_ALLOCATION_EXHAUSTED' }));
            return;
          }
          wl.units_claimed = claimedU + reqU;
          if (wl.payload && typeof wl.payload === 'object') {
            (wl.payload as Record<string, unknown>).unitsClaimed = wl.units_claimed;
          }
        }
        const pOrder = (body.p_order ?? {}) as Record<string, unknown>;
        ordersTable.unshift({
          id: pOrder.id,
          order_number: pOrder.orderNumber,
          buyer_uid: pOrder.buyerUid,
          email: pOrder.email,
          branch_id: pOrder.branchId,
          status: pOrder.status,
          payment_method: pOrder.paymentMethod,
          payment_status: pOrder.paymentStatus,
          created_at_ms: pOrder.createdAtMs,
          updated_at_ms: pOrder.updatedAtMs,
          payload: pOrder,
        });
        if (body.p_idempotency_key) {
          const existingIdx = idempotencyTable.findIndex(
            (r) => r.key === body.p_idempotency_key && r.route === body.p_route
          );
          const nextRec = {
            key: body.p_idempotency_key,
            route: body.p_route ?? 'cod',
            order_id: pOrder.id,
            status: body.p_idempotency_status ?? 'COMPLETED',
            created_at_ms: Date.now(),
            updated_at_ms: Date.now(),
          };
          if (existingIdx >= 0) idempotencyTable[existingIdx] = nextRec;
          else idempotencyTable.push(nextRec);
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, orderId: pOrder.id ?? 'ord-vip-1' }));
        return;
      }

      if (pathName === '/rest/v1/rpc/restore_stock_and_cancel_order') {
        const body = (await readJsonBody(req)) as {
          p_order_id_or_number?: string;
          p_next_payment_status?: string;
          p_now_ms?: number;
        };
        const target = ordersTable.find(
          (o) =>
            o.id === body.p_order_id_or_number ||
            o.order_number === body.p_order_id_or_number
        );
        if (!target) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false }));
          return;
        }
        target.status = 'CANCELLED';
        target.payment_status = body.p_next_payment_status ?? target.payment_status;
        const payload = (target.payload ?? {}) as Record<string, unknown>;
        payload.status = 'CANCELLED';
        payload.paymentStatus = target.payment_status;
        const claim = payload.exclusiveClaim as
          | { userId?: string; units?: number }
          | undefined;
        let restoredUnits = 0;
        if (claim?.userId && claim.units) {
          const wl = waitlistTable.find((w) => w.user_id === claim.userId);
          if (wl) {
            wl.units_claimed = Math.max(0, Number(wl.units_claimed ?? 0) - claim.units);
            if (wl.payload && typeof wl.payload === 'object') {
              (wl.payload as Record<string, unknown>).unitsClaimed = wl.units_claimed;
            }
            restoredUnits = claim.units;
          }
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, restoredUnits }));
        return;
      }

      const tableMap: Record<string, Array<Record<string, unknown>>> = {
        '/rest/v1/clothes': clothesTable,
        '/rest/v1/styled_fits': styledFitsTable,
        '/rest/v1/exclusive_waitlist': waitlistTable,
        '/rest/v1/team_members': teamTable,
        '/rest/v1/orders': ordersTable,
        '/rest/v1/idempotency_keys': idempotencyTable,
        '/rest/v1/product_stock': productStockTable,
      };
      const table = tableMap[pathName];
      if (!table) {
        sendPostgrest(req, res, []);
        return;
      }

      if (req.method === 'GET') {
        const matched = table.filter((r) => matchesFilter(r, urlObj));
        sendPostgrest(req, res, matched);
        return;
      }
      if (req.method === 'POST') {
        const body = (await readJsonBody(req)) as
          | Record<string, unknown>
          | Array<Record<string, unknown>>;
        const incoming = Array.isArray(body) ? body : [body];
        const inserted: Array<Record<string, unknown>> = [];
        for (const row of incoming) {
          const id = row.id ?? row.key ?? row.product_id;
          const idx = id
            ? table.findIndex((r) => (r.id ?? r.key ?? r.product_id) === id)
            : -1;
          if (idx >= 0) table[idx] = { ...table[idx], ...row };
          else table.push(row);
          inserted.push(row);
        }
        sendPostgrest(req, res, inserted);
        return;
      }
      if (req.method === 'PATCH') {
        const patch = (await readJsonBody(req)) as Record<string, unknown>;
        const matched = table.filter((r) => matchesFilter(r, urlObj));
        for (const row of matched) Object.assign(row, patch);
        sendPostgrest(req, res, matched);
        return;
      }
      if (req.method === 'DELETE') {
        const matched = table.filter((r) => matchesFilter(r, urlObj));
        for (const row of matched) {
          const idx = table.indexOf(row);
          if (idx >= 0) table.splice(idx, 1);
        }
        sendPostgrest(req, res, matched);
        return;
      }

      sendPostgrest(req, res, []);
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
    const resolveVipCaller = async (token: string) => {
      if (token === 'root-token') {
        return { uid: 'uid-root', email: 'root@bernos.test', email_verified: true };
      }
      if (token === 'staff-token') {
        return { uid: 'uid-staff', email: 'staff@bernos.test', email_verified: true };
      }
      if (token === 'ordinary-buyer') {
        return { uid: 'uid-ordinary', email: 'ordinary@bernos.test', email_verified: true };
      }
      if (token === 'invited-buyer') {
        return { uid: 'uid-invited', email: 'invited@bernos.test', email_verified: true };
      }
      if (token === 'top-buyer') {
        return { uid: 'uid-top', email: 'top@bernos.test', email_verified: true };
      }
      if (token === 'expired-buyer') {
        return { uid: 'uid-expired', email: 'expired@bernos.test', email_verified: true };
      }
      if (token === 'exhausted-buyer') {
        return { uid: 'uid-exhausted', email: 'exhausted@bernos.test', email_verified: true };
      }
      throw new Error('INVALID_TOKEN');
    };

    const vipApp = createBernosBackendApp({
      rootAdminEmail: 'root@bernos.test',
      disableEmailSend: true,
      verifyToken: resolveVipCaller,
      verifyTokenStrict: async (token: string) => {
        strictCheckCount += 1;
        return resolveVipCaller(token);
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

      const vipPayload = {
        customerName: 'VIP Tester',
        email: 'ordinary@bernos.test',
        customerPhone: '+251911223344',
        shippingAddress: 'Bole Medhanialem, Addis Ababa',
        fulfillmentType: 'DELIVERY',
        deliveryCoordinates: { lng: 38.788, lat: 8.999 },
        items: [{ productId: 'vip-archive-coat', size: 'L', quantity: 1 }],
      };

      // 0) Unknown product IDs fail closed (400)
      const unknownSkuRes = await fetch(`${baseUrl}/api/orders`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer invited-buyer',
          'Idempotency-Key': 'vip-unknown-sku-1',
        },
        body: JSON.stringify({
          ...vipPayload,
          items: [{ productId: 'does-not-exist-vip', size: 'L', quantity: 1 }],
        }),
      });
      assert.equal(unknownSkuRes.status, 400);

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

      // 3) Uninvited Top Customer (milestone only unlocks waitlist eligibility) is blocked (403)
      const topRes = await fetch(`${baseUrl}/api/orders`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer top-buyer',
          'Idempotency-Key': 'vip-top-blocked-1',
        },
        body: JSON.stringify({
          ...vipPayload,
          email: 'top@bernos.test',
        }),
      });
      assert.equal(topRes.status, 403);
      assert.equal(((await topRes.json()) as { code: string }).code, 'EXCLUSIVE_ACCESS_REQUIRED');

      // 4) Staff / Branch Admin without active Drop-002 invite is also blocked (no staff bypass)
      const staffRes = await fetch(`${baseUrl}/api/orders`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer staff-token',
          'Idempotency-Key': 'vip-staff-blocked-1',
        },
        body: JSON.stringify({
          ...vipPayload,
          email: 'staff@bernos.test',
        }),
      });
      assert.equal(staffRes.status, 403);
      assert.equal(((await staffRes.json()) as { code: string }).code, 'EXCLUSIVE_ACCESS_REQUIRED');

      // 5) Expired invite is rejected (403 EXCLUSIVE_INVITE_EXPIRED)
      const expiredRes = await fetch(`${baseUrl}/api/orders`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer expired-buyer',
          'Idempotency-Key': 'vip-expired-1',
        },
        body: JSON.stringify({
          ...vipPayload,
          email: 'expired@bernos.test',
        }),
      });
      assert.equal(expiredRes.status, 403);
      assert.equal(((await expiredRes.json()) as { code: string }).code, 'EXCLUSIVE_INVITE_EXPIRED');

      // 6) Exhausted invite quota is rejected (403 EXCLUSIVE_ALLOCATION_EXHAUSTED)
      const exhaustedRes = await fetch(`${baseUrl}/api/orders`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer exhausted-buyer',
          'Idempotency-Key': 'vip-exhausted-1',
        },
        body: JSON.stringify({
          ...vipPayload,
          email: 'exhausted@bernos.test',
        }),
      });
      assert.equal(exhaustedRes.status, 403);
      assert.equal(
        ((await exhaustedRes.json()) as { code: string }).code,
        'EXCLUSIVE_ALLOCATION_EXHAUSTED'
      );

      // 7) Active INVITED member can reserve up to maxUnits (2), gets blocked once claimed, and cancel restores unitsClaimed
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
          items: [{ productId: 'vip-archive-coat', size: 'L', quantity: 2 }],
        }),
      });
      assert.equal(invitedRes.status, 201);
      const invitedOrderBody = (await invitedRes.json()) as { order: { orderNumber: string } };
      assert.equal(waitlistTable.find((w) => w.user_id === 'uid-invited')?.units_claimed, 2);

      // Second attempt over quota fails closed
      const overQuotaRes = await fetch(`${baseUrl}/api/orders`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer invited-buyer',
          'Idempotency-Key': 'vip-invited-over-1',
        },
        body: JSON.stringify({
          ...vipPayload,
          email: 'invited@bernos.test',
        }),
      });
      assert.equal(overQuotaRes.status, 403);
      assert.equal(
        ((await overQuotaRes.json()) as { code: string }).code,
        'EXCLUSIVE_ALLOCATION_EXHAUSTED'
      );

      // Cancelling the exclusive order restores units_claimed back to 0
      const cancelRes = await fetch(
        `${baseUrl}/api/orders/${encodeURIComponent(invitedOrderBody.order.orderNumber)}/cancel`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer invited-buyer',
          },
          body: JSON.stringify({ reason: 'Changed mind' }),
        }
      );
      assert.equal(cancelRes.status, 200);
      assert.equal(waitlistTable.find((w) => w.user_id === 'uid-invited')?.units_claimed, 0);

      // 8) Server-managed Catalog API enforces Root Admin exclusivity (blocks Branch Admin)
      const branchClothRes = await fetch(`${baseUrl}/api/admin/clothes`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer staff-token',
        },
        body: JSON.stringify({
          id: 'branch-denied-hoodie',
          sku: '055',
          name: 'BRANCH DENIED HOODIE',
          price: '$120',
          category: 'OUTERWEAR',
          image: '/images/product-hoodie.png',
          sizes: ['M', 'L'],
          stock: 10,
        }),
      });
      assert.equal(branchClothRes.status, 403);

      const rootClothRes = await fetch(`${baseUrl}/api/admin/clothes`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer root-token',
        },
        body: JSON.stringify({
          id: 'root-studio-anorak',
          sku: '056',
          name: 'ROOT STUDIO ANORAK',
          price: '$180',
          category: 'OUTERWEAR',
          image: '/images/product-hoodie.png',
          sizes: ['M', 'L'],
          stock: 12,
        }),
      });
      assert.equal(rootClothRes.status, 201);
      assert.ok(clothesTable.some((c) => c.id === 'root-studio-anorak'));

      const rootFitRes = await fetch(`${baseUrl}/api/admin/styled-fits`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer root-token',
        },
        body: JSON.stringify({
          id: 'fit-root-99',
          code: 'LOOK 99',
          name: 'ROOT ARCHIVE UNIFORM',
          occasion: 'NIGHT RUN',
          stylistNote: 'Layered shell and heavy jersey',
          slots: { OUTERWEAR: 'root-studio-anorak', TOPS: 'everyday-tee' },
        }),
      });
      assert.equal(rootFitRes.status, 201);
      assert.ok(styledFitsTable.some((f) => f.id === 'fit-root-99'));

      const branchDeleteRes = await fetch(`${baseUrl}/api/admin/clothes/root-studio-anorak`, {
        method: 'DELETE',
        headers: { Authorization: 'Bearer staff-token' },
      });
      assert.equal(branchDeleteRes.status, 403);

      const rootDeleteRes = await fetch(`${baseUrl}/api/admin/clothes/root-studio-anorak`, {
        method: 'DELETE',
        headers: { Authorization: 'Bearer root-token' },
      });
      assert.equal(rootDeleteRes.status, 200);
      assert.equal(clothesTable.some((c) => c.id === 'root-studio-anorak'), false);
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
    const mockTeamMembersTable: Array<Record<string, unknown>> = [];

    const readBody = (req: http.IncomingMessage): Promise<unknown> =>
      new Promise((resolve) => {
        let raw = '';
        req.on('data', (c) => {
          raw += String(c);
        });
        req.on('end', () => {
          try {
            resolve(JSON.parse(raw || '{}'));
          } catch {
            resolve({});
          }
        });
      });

    const mockSupabaseServer = http.createServer(async (req, res) => {
      const reqUrl = req.url ?? '';
      const accept = String(req.headers.accept ?? '');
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
      if (reqUrl.startsWith('/rest/v1/team_members')) {
        const urlObj = new URL(reqUrl, 'http://127.0.0.1');
        if (req.method === 'GET') {
          const eqEmail = urlObj.searchParams.get('email')?.replace(/^eq\./, '');
          const rows = eqEmail
            ? mockTeamMembersTable.filter((r) => String(r.email) === eqEmail)
            : mockTeamMembersTable;
          if (accept.includes('application/vnd.pgrst.object+json')) {
            if (rows.length === 0) {
              res.writeHead(406, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ code: 'PGRST116', message: '0 rows' }));
              return;
            }
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify(rows[0]));
            return;
          }
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(rows));
          return;
        }
        if (req.method === 'POST') {
          const body = (await readBody(req)) as Record<string, unknown>;
          const incoming = Array.isArray(body) ? body : [body];
          for (const row of incoming) {
            const idx = mockTeamMembersTable.findIndex((r) => r.id === row.id);
            if (idx >= 0) mockTeamMembersTable[idx] = { ...mockTeamMembersTable[idx], ...row };
            else mockTeamMembersTable.push(row);
          }
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(incoming));
          return;
        }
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
        if (accept.includes('application/vnd.pgrst.object+json')) {
          res.writeHead(406, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ code: 'PGRST116', message: '0 rows' }));
          return;
        }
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
      // 1) Claim sync failure returns 502 and leaves Postgres team_members unmutated (#4)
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
        mockTeamMembersTable.some((m) => m.email === 'staff.ops@bernos.test'),
        false
      );

      // 2) Claim sync success updates Postgres team_members and revokes sessions (#4, #5)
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
        mockTeamMembersTable.some((m) => m.email === 'staff.ops@bernos.test'),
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

describe('production database fail-safe, payment hardening & admin authorization consistency', () => {
  it('forbids local JSON storage in NODE_ENV=production and requires Supabase connectivity', async () => {
    const dbFilePath = path.resolve(process.cwd(), '.data', 'bernos-backend.json');
    const prevDbBackup = fs.existsSync(dbFilePath) ? fs.readFileSync(dbFilePath, 'utf8') : null;
    const prevNodeEnv = process.env.NODE_ENV;
    const prevSupabaseUrl = process.env.SUPABASE_URL;
    const prevViteSupabaseUrl = process.env.VITE_SUPABASE_URL;
    const prevServiceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

    try {
      process.env.NODE_ENV = 'production';
      delete process.env.SUPABASE_URL;
      delete process.env.VITE_SUPABASE_URL;
      delete process.env.SUPABASE_SERVICE_ROLE_KEY;
      resetServerEnvCacheForTests();
      resetSupabaseAdminClientForTests();
      resetBackendStateCacheForTests();

      assert.throws(() => getServerEnv(true), /PRODUCTION_DATABASE_REQUIRED/);
      assert.throws(() => createBernosBackendApp(), /PRODUCTION_DATABASE_REQUIRED/);
      assert.throws(() => loadBackendState(), /PRODUCTION_LOCAL_STORE_FORBIDDEN/);
      assert.throws(
        () => saveBackendState(structuredClone({} as ReturnType<typeof loadBackendState>)),
        /PRODUCTION_LOCAL_STORE_FORBIDDEN/
      );
      await assert.rejects(
        () => resolveExtraCatalogProducts([{ productId: 'custom-catalog-hoodie', size: 'L', quantity: 1 }]),
        /PRODUCTION_DATABASE_REQUIRED/
      );

      // With production Supabase configured, createBernosBackendApp succeeds and /api/health queries Supabase directly
      let failHealthQuery = false;
      const mockHealthSupabase = http.createServer((req, res) => {
        const reqUrl = req.url || '';
        if (failHealthQuery && reqUrl.startsWith('/rest/v1/')) {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ message: 'connection refused' }));
          return;
        }
        if (reqUrl.startsWith('/rest/v1/orders')) {
          res.writeHead(200, {
            'Content-Type': 'application/json',
            'content-range': '0-0/42',
          });
          res.end('[]');
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify([]));
      });

      await new Promise<void>((resolve) => mockHealthSupabase.listen(0, '127.0.0.1', () => resolve()));
      const addr = mockHealthSupabase.address();
      assert.ok(addr && typeof addr === 'object');

      process.env.SUPABASE_URL = `http://127.0.0.1:${addr.port}`;
      process.env.SUPABASE_SERVICE_ROLE_KEY = 'mock-service-role-key-prod-check';
      resetServerEnvCacheForTests();
      resetSupabaseAdminClientForTests();

      const prodApp = createBernosBackendApp({
        rootAdminEmail: 'root@bernos.test',
      });
      const prodServer = prodApp.listen(0, '127.0.0.1');
      let prodUrl = '';
      await new Promise<void>((resolve) => {
        prodServer.once('listening', () => {
          const a = prodServer.address();
          if (a && typeof a === 'object') prodUrl = `http://127.0.0.1:${a.port}`;
          resolve();
        });
      });

      try {
        const okRes = await fetch(`${prodUrl}/api/health`);
        assert.equal(okRes.status, 200);
        const okBody = (await okRes.json()) as {
          ok: boolean;
          checks: { supabaseConfigured: boolean; ordersCount: number; storeLoaded: boolean };
        };
        assert.equal(okBody.ok, true);
        assert.equal(okBody.checks.storeLoaded, true);
        assert.equal(okBody.checks.supabaseConfigured, true);
        assert.equal(okBody.checks.ordersCount, 42);

        // If Supabase health check query fails in production, /api/health must fail loudly with 503
        failHealthQuery = true;
        const failRes = await fetch(`${prodUrl}/api/health`);
        assert.equal(failRes.status, 503);
        const failBody = (await failRes.json()) as { ok: boolean; error: string };
        assert.equal(failBody.ok, false);
        assert.ok(failBody.error.length > 0);
      } finally {
        prodServer.closeAllConnections?.();
        await new Promise<void>((resolve) => prodServer.close(() => resolve()));
        mockHealthSupabase.closeAllConnections?.();
        await new Promise<void>((resolve) => mockHealthSupabase.close(() => resolve()));
      }
    } finally {
      if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = prevNodeEnv;
      if (prevSupabaseUrl === undefined) delete process.env.SUPABASE_URL;
      else process.env.SUPABASE_URL = prevSupabaseUrl;
      if (prevViteSupabaseUrl === undefined) delete process.env.VITE_SUPABASE_URL;
      else process.env.VITE_SUPABASE_URL = prevViteSupabaseUrl;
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
    }
  });

  it('verifies Braintree amount/currency and protects active or failed gateway payments from false cancellation', async () => {
    const validCheck = verifyBraintreeTransactionAmountAndCurrency(
      { amount: '190.00', currencyIsoCode: 'USD' },
      19000,
      'USD'
    );
    assert.equal(validCheck.ok, true);
    assert.equal(
      verifyBraintreeTransactionAmountAndCurrency(
        { amount: '189.99', currencyIsoCode: 'USD' },
        19000,
        'USD'
      ).ok,
      false
    );
    assert.equal(
      verifyBraintreeTransactionAmountAndCurrency(
        { amount: '190.00', currencyIsoCode: 'EUR' },
        19000,
        'USD'
      ).ok,
      false
    );
    assert.equal(
      verifyBraintreeTransactionAmountAndCurrency(
        { amount: '190.000', currencyIsoCode: 'USD' },
        19000,
        'USD'
      ).ok,
      false
    );

    const dbFilePath = path.resolve(process.cwd(), '.data', 'bernos-backend.json');
    const prevDbBackup = fs.existsSync(dbFilePath) ? fs.readFileSync(dbFilePath, 'utf8') : null;
    if (fs.existsSync(dbFilePath)) {
      fs.unlinkSync(dbFilePath);
    }
    resetBackendStateCacheForTests();

    const makeMockSearchStream = (txs: Array<Record<string, unknown>>, err?: Error) => {
      const stream = new EventEmitter();
      queueMicrotask(() => {
        if (err) {
          stream.emit('error', err);
          return;
        }
        for (const tx of txs) stream.emit('data', tx);
        stream.emit('end');
      });
      return stream;
    };

    let nextSaleTx: {
      success: boolean;
      transaction?: Record<string, unknown>;
      message?: string;
    } = {
      success: true,
      transaction: {
        id: 'bt-mismatch-sale-1',
        status: 'submitted_for_settlement',
        amount: '1.00',
        currencyIsoCode: 'USD',
        paymentInstrumentType: 'paypal_account',
      },
    };
    let searchResults: Array<Record<string, unknown>> = [];
    let saleCalls = 0;
    let voidCalls = 0;

    const mockGateway = {
      clientToken: {
        generate: async () => ({ clientToken: 'mock-client-token' }),
      },
      transaction: {
        sale: async () => {
          saleCalls += 1;
          return nextSaleTx;
        },
        find: async (txId: string) => ({
          id: txId,
          status: 'authorized',
          amount: '95.00',
          currencyIsoCode: 'USD',
        }),
        void: async () => {
          voidCalls += 1;
          return { success: true, transaction: { status: 'voided' } };
        },
        refund: async () => ({ success: true, transaction: { id: 'refund-1' } }),
        search: () => makeMockSearchStream(searchResults),
      },
      webhookNotification: {
        parse: async (_sig: string, payload: string) => JSON.parse(payload),
      },
    } as unknown as braintree.BraintreeGateway;

    const payApp = createBernosBackendApp({
      rootAdminEmail: 'root@bernos.test',
      disableEmailSend: true,
      braintreeGateway: mockGateway,
      verifyToken: async (token: string) => {
        if (token === 'token-buyer') {
          return { uid: 'uid-pay-buyer', email: 'paybuyer@bernos.test', email_verified: true };
        }
        throw new Error('INVALID_TOKEN');
      },
    });

    const payServer = payApp.listen(0, '127.0.0.1');
    let payBaseUrl = '';
    await new Promise<void>((resolve) => {
      payServer.once('listening', () => {
        const a = payServer.address();
        if (a && typeof a === 'object') payBaseUrl = `http://127.0.0.1:${a.port}`;
        resolve();
      });
    });

    try {
      const seedInitialStock = loadBackendState();
      seedInitialStock.productStock['signature-hoodie'] = {
        productId: 'signature-hoodie',
        stock: 20,
        updatedAtMs: Date.now(),
      };
      saveBackendState(seedInitialStock);
      const stockBefore = 20;

      // 1) Sale returns wrong amount ('1.00' instead of '95.00') -> void + cancel/restock + 402
      const mismatchSaleRes = await fetch(`${payBaseUrl}/api/payments/braintree/checkout`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer token-buyer',
          'Idempotency-Key': 'idem-mismatch-sale-1',
        },
        body: JSON.stringify({
          paymentMethodNonce: 'fake-nonce-1',
          customerName: 'Pay Buyer',
          email: 'paybuyer@bernos.test',
          customerPhone: '+251911001122',
          shippingAddress: 'Bole Rd 10, Addis Ababa',
          fulfillmentType: 'PICKUP',
          items: [{ productId: 'signature-hoodie', size: 'L', quantity: 1 }],
        }),
      });
      assert.equal(mismatchSaleRes.status, 402);
      const mismatchBody = (await mismatchSaleRes.json()) as { code: string };
      assert.equal(mismatchBody.code, 'BRAINTREE_AMOUNT_OR_CURRENCY_MISMATCH');
      assert.equal(voidCalls, 1);
      assert.equal(loadBackendState().productStock['signature-hoodie']?.stock, stockBefore);
      assert.equal(
        loadBackendState().auditLogs.some(
          (a) => a.action === 'BRAINTREE_PAYMENT_DISCREPANCY'
        ),
        true
      );

      // 2) Sale returns wrong currency ('EUR' instead of 'USD') -> void + cancel/restock + 402
      nextSaleTx = {
        success: true,
        transaction: {
          id: 'bt-mismatch-eur-1',
          status: 'settled',
          amount: '95.00',
          currencyIsoCode: 'EUR',
          paymentInstrumentType: 'credit_card',
        },
      };
      const eurSaleRes = await fetch(`${payBaseUrl}/api/payments/braintree/checkout`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer token-buyer',
          'Idempotency-Key': 'idem-mismatch-eur-1',
        },
        body: JSON.stringify({
          paymentMethodNonce: 'fake-nonce-2',
          customerName: 'Pay Buyer',
          email: 'paybuyer@bernos.test',
          customerPhone: '+251911001122',
          shippingAddress: 'Bole Rd 10, Addis Ababa',
          fulfillmentType: 'PICKUP',
          items: [{ productId: 'signature-hoodie', size: 'L', quantity: 1 }],
        }),
      });
      assert.equal(eurSaleRes.status, 402);
      assert.equal(voidCalls, 2);

      // 3) Pending Braintree order recovery with authorized tx returns 409 CHECKOUT_IN_PROGRESS without calling sale()
      const seedState = loadBackendState();
      const staleTs = Date.now() - (UNPAID_ORDER_EXPIRY_MS + 120_000);
      seedState.orders.unshift({
        id: 'ord_pending_rec_1',
        orderNumber: 'BRN-PREC1',
        buyerUid: 'uid-pay-buyer',
        buyerAuthProvider: 'email',
        customerName: 'Pay Buyer',
        email: 'paybuyer@bernos.test',
        shippingAddress: 'Bole Rd 10, Addis Ababa',
        fulfillmentType: 'PICKUP',
        paymentMethod: 'PAYPAL_BRAINTREE',
        paymentStatus: 'PENDING_BRAINTREE',
        paymentGateway: 'PAYPAL_BRAINTREE',
        branchId: 'addis-bole',
        verificationCode: 'BRN-PREC99',
        itemCount: 1,
        subtotalCents: 9500,
        bundleDiscountCents: 0,
        shippingCents: 0,
        driverDeliveryFeeCents: 0,
        totalCents: 9500,
        subtotal: 95,
        bundleDiscount: 0,
        shipping: 0,
        deliveryDistanceKm: 0,
        driverDeliveryFee: 0,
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
        createdAtMs: staleTs,
        updatedAtMs: staleTs,
        isGuestOrder: false,
        idempotencyKey: 'idem-pending-rec-1',
      });
      seedState.idempotencyRecords.unshift({
        key: 'idem-pending-rec-1',
        route: 'braintree',
        orderId: 'ord_pending_rec_1',
        buyerUid: 'uid-pay-buyer',
        email: 'paybuyer@bernos.test',
        createdAtMs: staleTs,
        updatedAtMs: staleTs,
        status: 'PENDING_GATEWAY',
      });
      saveBackendState(seedState);

      const saleCallsBeforeRecovery = saleCalls;
      searchResults = [
        {
          id: 'bt-found-auth-1',
          status: 'authorized',
          amount: '95.00',
          currencyIsoCode: 'USD',
        },
      ];
      const recInProgressRes = await fetch(`${payBaseUrl}/api/payments/braintree/checkout`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer token-buyer',
          'Idempotency-Key': 'idem-pending-rec-1',
        },
        body: JSON.stringify({
          paymentMethodNonce: 'fake-nonce-3',
          customerName: 'Pay Buyer',
          email: 'paybuyer@bernos.test',
          customerPhone: '+251911001122',
          shippingAddress: 'Bole Rd 10, Addis Ababa',
          fulfillmentType: 'PICKUP',
          items: [{ productId: 'signature-hoodie', size: 'L', quantity: 1 }],
        }),
      });
      assert.equal(recInProgressRes.status, 409);
      const recInProgBody = (await recInProgressRes.json()) as { code: string };
      assert.equal(recInProgBody.code, 'CHECKOUT_IN_PROGRESS');
      assert.equal(saleCalls, saleCallsBeforeRecovery);

      // 4) Gateway error during reconciliation never expire-cancels >45m order
      const failingGw = {
        transaction: {
          find: async () => {
            throw new Error('Gateway 503');
          },
          search: () => makeMockSearchStream([], new Error('Gateway 503')),
        },
      } as unknown as braintree.BraintreeGateway;
      const failGwSummary = await runPaymentReconciliation('test-reconciler', Date.now(), {
        gateway: failingGw,
      });
      assert.equal(failGwSummary.expiredCancelledCount, 0);
      assert.equal(
        failGwSummary.details.find((d) => d.orderNumber === 'BRN-PREC1')?.outcome,
        'SKIPPED'
      );

      // 5) Webhook settlement with mismatched amount flags discrepancy without marking PAID
      const webhookPayload = JSON.stringify({
        kind: 'transaction_settled',
        transaction: {
          id: 'bt-found-auth-1',
          orderId: 'BRN-PREC1',
          status: 'settled',
          amount: '50.00',
          currencyIsoCode: 'USD',
        },
      });
      const webhookRes = await fetch(`${payBaseUrl}/api/payments/braintree/webhook`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bt_signature: 'sig', bt_payload: webhookPayload }),
      });
      assert.equal(webhookRes.status, 200);
      const webhookBody = (await webhookRes.json()) as { discrepancy?: boolean };
      assert.equal(webhookBody.discrepancy, true);
      assert.equal(
        loadBackendState().orders.find((o) => o.orderNumber === 'BRN-PREC1')?.paymentStatus,
        'PENDING_BRAINTREE'
      );

      // 6) Reconciliation seeing settled tx with mismatched currency flags DISCREPANCY without marking PAID
      const eurSettledGw = {
        transaction: {
          find: async () => ({
            id: 'bt-found-auth-1',
            status: 'settled',
            amount: '95.00',
            currencyIsoCode: 'EUR',
          }),
        },
      } as unknown as braintree.BraintreeGateway;
      const discSummary = await runPaymentReconciliation('test-reconciler', Date.now(), {
        gateway: eurSettledGw,
      });
      assert.equal(discSummary.reconciledPaidCount, 0);
      assert.equal(discSummary.flaggedDiscrepancyCount, 1);
      assert.equal(
        discSummary.details.find((d) => d.orderNumber === 'BRN-PREC1')?.outcome,
        'DISCREPANCY'
      );
      assert.equal(
        loadBackendState().orders.find((o) => o.orderNumber === 'BRN-PREC1')?.paymentStatus,
        'PENDING_BRAINTREE'
      );
    } finally {
      if (prevDbBackup !== null) {
        fs.writeFileSync(dbFilePath, prevDbBackup, 'utf8');
      } else if (fs.existsSync(dbFilePath)) {
        fs.unlinkSync(dbFilePath);
      }
      resetBackendStateCacheForTests();
      payServer.closeAllConnections?.();
      await new Promise<void>((resolve) => payServer.close(() => resolve()));
    }
  });

  it('revokes deleted/downgraded admin JWT authority immediately from roster DB and fails closed on invite claim sync', async () => {
    const dbFilePath = path.resolve(process.cwd(), '.data', 'bernos-backend.json');
    const prevDbBackup = fs.existsSync(dbFilePath) ? fs.readFileSync(dbFilePath, 'utf8') : null;
    const prevSupabaseUrl = process.env.SUPABASE_URL;
    const prevServiceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    resetBackendStateCacheForTests();

    const mockTeamMembersTable: Array<Record<string, unknown>> = [];
    const mockTeamInvitesTable: Array<Record<string, unknown>> = [];
    const mockShopsTable: Array<Record<string, unknown>> = [
      {
        id: 'addis-bole',
        is_active: true,
        payload: {
          id: 'addis-bole',
          name: 'BERNOS ADDIS BOLE STUDIO',
          address: 'Cameroon St',
          city: 'Addis Ababa',
          country: 'Ethiopia',
          postalCode: '1000',
          phoneHint: '+251 11 000 0000',
          coordinates: { lng: 38.788, lat: 8.999 },
        },
        updated_at_ms: Date.now(),
      },
    ];
    let failClaimSync = false;
    let revokeSessionsCalls = 0;

    const branchAdminUid = '66666666-6666-4666-8666-666666666666';

    const mockAuthSupabase = http.createServer(async (req, res) => {
      const reqUrl = req.url || '';
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(c as Buffer);
      const rawBody = Buffer.concat(chunks).toString('utf8');
      const parsedBody = rawBody ? (JSON.parse(rawBody) as Record<string, unknown>) : {};

      if (reqUrl.startsWith('/rest/v1/shops')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(mockShopsTable));
        return;
      }
      if (reqUrl.startsWith('/rest/v1/profiles')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ id: branchAdminUid, email: 'branch.admin@bernos.test' }));
        return;
      }
      if (reqUrl === `/auth/v1/admin/users/${branchAdminUid}` && req.method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            id: branchAdminUid,
            email: 'branch.admin@bernos.test',
            app_metadata: { provider: 'email', role: 'ADMIN', branchId: 'addis-bole' },
          })
        );
        return;
      }
      if (reqUrl === `/auth/v1/admin/users/${branchAdminUid}` && req.method === 'PUT') {
        if (failClaimSync) {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ message: 'auth service down' }));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            id: branchAdminUid,
            email: 'branch.admin@bernos.test',
            app_metadata: parsedBody.app_metadata ?? {},
          })
        );
        return;
      }
      if (reqUrl.startsWith('/rest/v1/rpc/revoke_user_sessions')) {
        revokeSessionsCalls += 1;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('1');
        return;
      }
      if (reqUrl.startsWith('/rest/v1/team_members')) {
        if (req.method === 'GET') {
          const parsedUrl = new URL(reqUrl, 'http://127.0.0.1');
          const eqEmail = parsedUrl.searchParams.get('email');
          const rows = eqEmail?.startsWith('eq.')
            ? mockTeamMembersTable.filter((r) => r.email === eqEmail.slice(3))
            : mockTeamMembersTable;
          const accept = String(req.headers.accept || '');
          if (accept.includes('vnd.pgrst.object+json')) {
            if (rows.length === 0) {
              res.writeHead(406, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ code: 'PGRST116', message: '0 rows' }));
              return;
            }
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify(rows[0]));
          } else {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify(rows));
          }
          return;
        }
        if (req.method === 'POST') {
          const rows = Array.isArray(parsedBody) ? parsedBody : [parsedBody];
          for (const row of rows) {
            const idx = mockTeamMembersTable.findIndex((r) => r.email === row.email);
            if (idx >= 0) mockTeamMembersTable[idx] = row;
            else mockTeamMembersTable.push(row);
          }
          res.writeHead(201, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(rows));
          return;
        }
        if (req.method === 'DELETE') {
          const parsedUrl = new URL(reqUrl, 'http://127.0.0.1');
          const eqEmail = parsedUrl.searchParams.get('email');
          const targetEmail = eqEmail?.startsWith('eq.') ? eqEmail.slice(3) : '';
          const idx = mockTeamMembersTable.findIndex((r) => r.email === targetEmail);
          if (idx >= 0) mockTeamMembersTable.splice(idx, 1);
          res.writeHead(204);
          res.end();
          return;
        }
      }
      if (reqUrl.startsWith('/rest/v1/team_invites')) {
        if (req.method === 'POST') {
          const rows = Array.isArray(parsedBody) ? parsedBody : [parsedBody];
          mockTeamInvitesTable.push(...rows);
          res.writeHead(201, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(rows));
          return;
        }
        if (req.method === 'GET') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(mockTeamInvitesTable));
          return;
        }
        if (req.method === 'PATCH') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify([]));
          return;
        }
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify([]));
    });

    await new Promise<void>((resolve) => mockAuthSupabase.listen(0, '127.0.0.1', () => resolve()));
    const addr = mockAuthSupabase.address();
    assert.ok(addr && typeof addr === 'object');

    process.env.SUPABASE_URL = `http://127.0.0.1:${addr.port}`;
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'mock-service-role-key-rbac-test';
    resetServerEnvCacheForTests();
    resetSupabaseAdminClientForTests();

    const rbacApp = createBernosBackendApp({
      rootAdminEmail: 'root@bernos.test',
      disableEmailSend: true,
      verifyToken: async (token: string) => {
        if (token === 'token-root') {
          return { uid: 'uid-root', email: 'root@bernos.test', email_verified: true };
        }
        if (token === 'token-stale-branch-admin') {
          // Simulates an unexpired JWT whose claims STILL carry old ADMIN + branchId
          return {
            uid: branchAdminUid,
            email: 'branch.admin@bernos.test',
            email_verified: true,
            role: 'ADMIN',
            branchId: 'addis-bole',
          };
        }
        throw new Error('INVALID_TOKEN');
      },
    });

    const rbacServer = rbacApp.listen(0, '127.0.0.1');
    let rbacUrl = '';
    await new Promise<void>((resolve) => {
      rbacServer.once('listening', () => {
        const a = rbacServer.address();
        if (a && typeof a === 'object') rbacUrl = `http://127.0.0.1:${a.port}`;
        resolve();
      });
    });

    try {
      // Seed Branch Admin
      const addAdminRes = await fetch(`${rbacUrl}/api/team/members`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer token-root',
        },
        body: JSON.stringify({
          email: 'branch.admin@bernos.test',
          name: 'Branch Admin',
          role: 'ADMIN',
          branchId: 'addis-bole',
        }),
      });
      assert.equal(addAdminRes.status, 201);

      // Active admin can access /api/admin/orders and /api/team/members
      assert.equal(
        (
          await fetch(`${rbacUrl}/api/admin/orders`, {
            headers: { Authorization: 'Bearer token-stale-branch-admin' },
          })
        ).status,
        200
      );

      // Downgrade Branch Admin -> TEAM; stale JWT with role=ADMIN must lose admin access immediately
      const downgradeRes = await fetch(
        `${rbacUrl}/api/team/members/${encodeURIComponent('branch.admin@bernos.test')}`,
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer token-root',
          },
          body: JSON.stringify({ role: 'TEAM' }),
        }
      );
      assert.equal(downgradeRes.status, 200);

      assert.equal(
        (
          await fetch(`${rbacUrl}/api/admin/orders`, {
            headers: { Authorization: 'Bearer token-stale-branch-admin' },
          })
        ).status,
        403
      );
      assert.equal(
        (
          await fetch(`${rbacUrl}/api/team/members`, {
            headers: { Authorization: 'Bearer token-stale-branch-admin' },
          })
        ).status,
        403
      );
      // TEAM dispatch route still permitted while ACTIVE in TEAM role
      assert.equal(
        (
          await fetch(`${rbacUrl}/api/admin/driver-dispatch`, {
            headers: { Authorization: 'Bearer token-stale-branch-admin' },
          })
        ).status,
        200
      );

      // Invite failure must fail closed (502) and NOT mutate roster when Supabase claim sync fails
      failClaimSync = true;
      const failInviteRes = await fetch(`${rbacUrl}/api/team/invites`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer token-root',
        },
        body: JSON.stringify({
          email: 'branch.admin@bernos.test',
          name: 'Branch Admin',
          role: 'ADMIN',
          branchId: 'addis-bole',
        }),
      });
      assert.equal(failInviteRes.status, 502);
      assert.equal(
        mockTeamMembersTable.find((m) => m.email === 'branch.admin@bernos.test')?.role,
        'TEAM'
      );

      // Re-inviting with claim sync restored promotes role AND revokes old sessions
      failClaimSync = false;
      const revokesBefore = revokeSessionsCalls;
      const okInviteRes = await fetch(`${rbacUrl}/api/team/invites`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer token-root',
        },
        body: JSON.stringify({
          email: 'branch.admin@bernos.test',
          name: 'Branch Admin',
          role: 'ADMIN',
          branchId: 'addis-bole',
        }),
      });
      assert.equal(okInviteRes.status, 201);
      assert.ok(revokeSessionsCalls > revokesBefore);

      // Removing member revokes ALL staff routes immediately even with stale JWT claims
      const delMemberRes = await fetch(
        `${rbacUrl}/api/team/members/${encodeURIComponent('branch.admin@bernos.test')}`,
        {
          method: 'DELETE',
          headers: { Authorization: 'Bearer token-root' },
        }
      );
      assert.equal(delMemberRes.status, 200);
      assert.equal(
        (
          await fetch(`${rbacUrl}/api/admin/orders`, {
            headers: { Authorization: 'Bearer token-stale-branch-admin' },
          })
        ).status,
        403
      );
      assert.equal(
        (
          await fetch(`${rbacUrl}/api/admin/driver-dispatch`, {
            headers: { Authorization: 'Bearer token-stale-branch-admin' },
          })
        ).status,
        403
      );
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
      rbacServer.closeAllConnections?.();
      await new Promise<void>((resolve) => rbacServer.close(() => resolve()));
      mockAuthSupabase.closeAllConnections?.();
      await new Promise<void>((resolve) => mockAuthSupabase.close(() => resolve()));
    }
  });

  it('validates all products and sizes before deducting stock and rolls back exclusive allocations on failure', async () => {
    const dbFilePath = path.resolve(process.cwd(), '.data', 'bernos-backend.json');
    const prevDbBackup = fs.existsSync(dbFilePath)
      ? fs.readFileSync(dbFilePath, 'utf8')
      : null;
    if (fs.existsSync(dbFilePath)) {
      fs.unlinkSync(dbFilePath);
    }
    resetBackendStateCacheForTests();

    const app = createBernosBackendApp({
      rootAdminEmail: 'root@bernos.test',
      disableEmailSend: true,
      verifyToken: async (token: string) => {
        if (token === 'token-root') {
          return { uid: 'uid-root', email: 'root@bernos.test', email_verified: true };
        }
        if (token === 'token-vip') {
          return { uid: 'uid-vip-multi', email: 'vip.multi@bernos.test', email_verified: true };
        }
        throw new Error('INVALID_TOKEN');
      },
    });

    const server = app.listen(0, '127.0.0.1');
    let baseUrl = '';
    await new Promise<void>((resolve) => {
      server.once('listening', () => {
        const a = server.address();
        if (a && typeof a === 'object') baseUrl = `http://127.0.0.1:${a.port}`;
        resolve();
      });
    });

    try {
      const now = Date.now();
      const seededState = loadBackendState();
      seededState.productStock['signature-hoodie'] = {
        productId: 'signature-hoodie',
        stock: 6,
        updatedAtMs: now,
      };
      seededState.productStock['everyday-tee'] = {
        productId: 'everyday-tee',
        stock: 5,
        sizeStock: { M: 1, L: 4 },
        updatedAtMs: now,
      };
      seededState.waitlist.push({
        id: 'wl-multi-vip',
        userId: 'uid-vip-multi',
        customerName: 'Selamawit Bekele',
        email: 'vip.multi@bernos.test',
        preferredCategory: 'ALL',
        preferredSize: 'L',
        ordersCount: 2,
        totalSpent: 320,
        totalUnitsBought: 4,
        proofOrderIds: ['ord-prev-1'],
        status: 'INVITED',
        dropId: 'DROP-002',
        invitedAtMs: now - 60_000,
        expiresAtMs: now + 86_400_000,
        maxUnits: 2,
        unitsClaimed: 0,
        createdAtMs: now - 60_000,
        updatedAtMs: now - 60_000,
      });
      saveBackendState(seededState);

      // Order contains two products: signature-hoodie (sufficient: 6 >= 2) and everyday-tee (insufficient size M: 1 < 2)
      const failRes = await fetch(`${baseUrl}/api/orders`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': 'idem-multi-fail-1',
          Authorization: 'Bearer token-vip',
        },
        body: JSON.stringify({
          customerName: 'Selamawit Bekele',
          email: 'vip.multi@bernos.test',
          customerPhone: '+251 911 223344',
          shippingAddress: 'Bole Road, Addis Ababa',
          fulfillmentType: 'DELIVERY',
          deliveryCoordinates: { lng: 38.815, lat: 9.01 },
          items: [
            { productId: 'signature-hoodie', size: 'L', quantity: 2 },
            { productId: 'everyday-tee', size: 'M', quantity: 2 },
          ],
        }),
      });
      assert.equal(failRes.status, 409);

      const afterFail = loadBackendState();
      assert.equal(afterFail.productStock['signature-hoodie']?.stock, 6);
      assert.equal(afterFail.productStock['everyday-tee']?.stock, 5);
      assert.equal(afterFail.productStock['everyday-tee']?.sizeStock?.M, 1);
      assert.equal(afterFail.orders.length, 0);

      // Valid order commits both SKUs, then conflicting orderNumber fails atomically without altering stock or waitlist
      const baseRepoOrder: ServerOrderRecord = {
        id: 'ord-repo-1',
        orderNumber: 'BRN-REPO-1',
        buyerUid: 'uid-vip-multi',
        buyerAuthProvider: 'email',
        email: 'vip.multi@bernos.test',
        customerName: 'Selamawit Bekele',
        customerPhone: '+251 911 223344',
        shippingAddress: 'Bole Road',
        fulfillmentType: 'PICKUP',
        deliveryDistanceKm: 0,
        branchId: 'addis-bole',
        branchName: 'ADDIS BOLE',
        paymentMethod: 'PAY_CARRIER_AT_ARRIVAL',
        paymentStatus: 'UNPAID_ON_ARRIVAL',
        verificationCode: 'BRN-REPO1',
        currency: 'USD',
        subtotalCents: 14000,
        bundleDiscountCents: 0,
        shippingCents: 0,
        driverDeliveryFeeCents: 0,
        totalCents: 14000,
        subtotal: 140,
        bundleDiscount: 0,
        shipping: 0,
        driverDeliveryFee: 0,
        total: 140,
        itemCount: 2,
        isGuestOrder: false,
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
          {
            productId: 'everyday-tee',
            name: 'EVERYDAY TEE',
            sku: '002',
            size: 'M',
            quantity: 1,
            unitPriceCents: 4500,
            lineTotalCents: 4500,
            lineTotal: 45,
          },
        ],
        status: 'CONFIRMED',
        createdAtMs: now,
        updatedAtMs: now,
      };
      const okOutcome = await commitAtomicOrderRepo({
        idempotencyKey: 'idem-repo-ok-1',
        route: 'cod',
        idempotencyStatus: 'COMPLETED',
        order: baseRepoOrder,
        lines: [
          { productId: 'signature-hoodie', size: 'L', quantity: 1 },
          { productId: 'everyday-tee', size: 'M', quantity: 1 },
        ],
        exclusiveClaim: { userId: 'uid-vip-multi', dropId: 'DROP-002', units: 1 },
      });
      assert.equal(okOutcome.ok, true);

      const dupOrderNumOutcome = await commitAtomicOrderRepo({
        idempotencyKey: 'idem-repo-dup-num',
        route: 'cod',
        idempotencyStatus: 'COMPLETED',
        order: {
          ...loadBackendState().orders[0]!,
          id: 'ord-repo-2',
          orderNumber: 'BRN-REPO-1',
        },
        lines: [
          { productId: 'signature-hoodie', size: 'L', quantity: 1 },
          { productId: 'everyday-tee', size: 'L', quantity: 1 },
        ],
        exclusiveClaim: { userId: 'uid-vip-multi', dropId: 'DROP-002', units: 1 },
      });
      assert.equal(dupOrderNumOutcome.ok, false);
      assert.equal(dupOrderNumOutcome.code, 'TX_FAILED');

      const finalState = loadBackendState();
      assert.equal(finalState.productStock['signature-hoodie']?.stock, 5);
      assert.equal(finalState.productStock['everyday-tee']?.stock, 4);
      assert.equal(finalState.productStock['everyday-tee']?.sizeStock?.L, 4);
      assert.equal(
        finalState.waitlist.find((w) => w.userId === 'uid-vip-multi')?.unitsClaimed,
        1
      );
      assert.equal(finalState.orders.length, 1);
    } finally {
      if (prevDbBackup !== null) {
        fs.writeFileSync(dbFilePath, prevDbBackup, 'utf8');
      } else if (fs.existsSync(dbFilePath)) {
        fs.unlinkSync(dbFilePath);
      }
      resetBackendStateCacheForTests();
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});



