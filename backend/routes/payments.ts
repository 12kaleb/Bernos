import crypto from 'crypto';
import express, { Router, type RequestHandler } from 'express';
import type { AuthenticatedRequest } from '../middleware/auth.ts';
import {
  computeAuthoritativeCartPricing,
  formatBraintreeDeclineMessage,
  getBraintreeGateway,
  getBraintreePaymentConfig,
} from '../payments.ts';
import {
  initializeChapaTransaction,
  verifyChapaTransaction,
  verifyChapaWebhookSignature,
} from '../services/chapa.ts';
import { sendOrderConfirmationEmail } from '../services/email.ts';
import {
  generateServerOrderId,
  generateServerOrderNumber,
  generateServerVerificationCode,
  resolveServerDeliveryQuote,
} from '../services/orderRules.ts';
import { getResolvedShopsState, resolveBranchInfo } from '../services/shops.ts';
import { reserveAndDecrementStock, restoreStockForLines } from '../services/stock.ts';
import { resolveExtraCatalogProducts, resolvePublicOrigin, sanitizeShortText } from '../services/utils.ts';
import {
  appendAuditLog,
  loadBackendState,
  saveBackendState,
  type ServerOrderRecord,
} from '../store.ts';

export function createPaymentsRouter(params: {
  auth: ReturnType<typeof import('../middleware/auth.ts').createAuthMiddleware>;
  paymentTokenLimiter: RequestHandler;
  guestOrderLimiter: RequestHandler;
  disableEmailSend?: boolean;
}) {
  const { auth, paymentTokenLimiter, guestOrderLimiter, disableEmailSend } = params;
  const router = Router();

  router.get('/payments/config', (req, res) => {
    const state = loadBackendState();
    const requestedBranchId = sanitizeShortText(req.query.branchId, 64);
    const branchInfo = requestedBranchId
      ? resolveBranchInfo(state, requestedBranchId, true)
      : (() => {
          const shops = getResolvedShopsState(state);
          return {
            branchId: shops.activeShop.id,
            branchName: shops.activeShop.shortLabel,
            country: shops.activeShop.country,
          };
        })();
    res.json(
      getBraintreePaymentConfig({
        country: branchInfo.country,
        branchId: branchInfo.branchId,
      })
    );
  });

  router.post('/payments/braintree/client-token', paymentTokenLimiter, async (_req, res) => {
    const gateway = getBraintreeGateway();
    if (!gateway) {
      res.status(503).json({
        code: 'BRAINTREE_NOT_CONFIGURED',
        error:
          'PayPal Braintree is ready on the backend. Add BRAINTREE_MERCHANT_ID, BRAINTREE_PUBLIC_KEY, and BRAINTREE_PRIVATE_KEY in AI Studio Secrets to accept PayPal and card payments, or switch to Pay on Arrival.',
      });
      return;
    }

    try {
      const result = await gateway.clientToken.generate({});
      if (!result.success || !result.clientToken) {
        res.status(502).json({
          error:
            result.message ||
            'Could not generate a PayPal Braintree client token right now.',
        });
        return;
      }
      const cfg = getBraintreePaymentConfig();
      res.json({
        clientToken: result.clientToken,
        mode: cfg.mode,
      });
    } catch {
      res.status(502).json({
        error: 'Could not reach PayPal Braintree to initialize checkout.',
      });
    }
  });

  // Order-First Safe Checkout: Create PENDING_BRAINTREE order + Reserve Stock -> Charge with Idempotency -> Mark PAID
  router.post(
    '/payments/braintree/checkout',
    guestOrderLimiter,
    auth.attachOptionalAuth,
    async (req: AuthenticatedRequest, res) => {
      const body = req.body ?? {};
      const customerName = sanitizeShortText(body.customerName, 80);
      const email = sanitizeShortText(body.email, 120).toLowerCase();
      const customerPhone = sanitizeShortText(body.customerPhone, 32);
      const shippingAddress = sanitizeShortText(body.shippingAddress, 240);
      const deliveryNote = sanitizeShortText(body.deliveryNote, 240);
      const paymentMethodNonce = sanitizeShortText(body.paymentMethodNonce, 256);
      const deviceData = sanitizeShortText(body.deviceData, 4096);
      const fulfillmentType = body.fulfillmentType === 'PICKUP' ? 'PICKUP' : 'DELIVERY';
      const rawIdempotencyKey =
        sanitizeShortText(req.headers['idempotency-key'], 120) ||
        sanitizeShortText(body.idempotencyKey, 120);

      if (
        customerName.length < 2 ||
        !email.includes('@') ||
        shippingAddress.length < 5
      ) {
        res.status(400).json({
          error: 'Incomplete checkout details for PayPal Braintree payment.',
        });
        return;
      }

      const rawItems: unknown[] = Array.isArray(body.items) ? body.items : [];
      if (rawItems.length === 0) {
        res.status(400).json({ error: 'Your shopping bag is empty.' });
        return;
      }

      const gateway = getBraintreeGateway();
      if (!gateway) {
        res.status(503).json({
          code: 'BRAINTREE_NOT_CONFIGURED',
          error:
            'PayPal Braintree is ready on the backend. Add BRAINTREE_MERCHANT_ID, BRAINTREE_PUBLIC_KEY, and BRAINTREE_PRIVATE_KEY in AI Studio Secrets to accept PayPal & cards, or switch to Pay on Arrival.',
        });
        return;
      }

      if (!paymentMethodNonce) {
        res.status(400).json({
          error: 'Select a card or PayPal account in the payment widget first.',
        });
        return;
      }

      const state = loadBackendState();
      const branchInfo = resolveBranchInfo(state, body.branchId, true);
      const quote = resolveServerDeliveryQuote({
        fulfillmentType,
        shopCoordinates: branchInfo.coordinates,
        deliveryCoordinates: body.deliveryCoordinates,
        claimedDistanceKm: body.deliveryDistanceKm,
      });
      if (quote.ok === false) {
        res.status(400).json({
          code: quote.code,
          error: quote.error,
        });
        return;
      }

      // Idempotency Replay Guard: never execute gateway.transaction.sale twice for the same key
      if (rawIdempotencyKey) {
        const existingIdemp = state.idempotencyRecords.find(
          (rec) => rec.key === rawIdempotencyKey && rec.route === 'braintree'
        );
        const existingOrder =
          (existingIdemp
            ? state.orders.find((o) => o.id === existingIdemp.orderId)
            : undefined) ??
          state.orders.find(
            (o) =>
              o.idempotencyKey === rawIdempotencyKey &&
              o.paymentMethod === 'PAYPAL_BRAINTREE'
          );

        if (existingOrder?.paymentStatus === 'PAID') {
          res.status(200).json({
            order: existingOrder,
            transaction: {
              id: existingOrder.braintreeTransactionId || '',
              status: 'settled',
              paymentInstrumentType: existingOrder.braintreePaymentInstrument || 'braintree',
            },
            idempotentReplay: true,
          });
          return;
        }

        if (existingIdemp?.status === 'IN_PROGRESS') {
          res.status(409).json({
            code: 'CHECKOUT_IN_PROGRESS',
            error: 'Checkout for this order attempt is still being verified. Wait a moment and retry.',
          });
          return;
        }
      }

      let extraProducts;
      try {
        extraProducts = await resolveExtraCatalogProducts(rawItems);
      } catch (err) {
        if (err instanceof Error && err.message === 'CATALOG_UNAVAILABLE') {
          res.status(503).json({
            code: 'CATALOG_UNAVAILABLE',
            error: 'Catalog verification service temporarily unavailable. Please retry in a moment.',
          });
          return;
        }
        throw err;
      }

      let pricing;
      try {
        pricing = computeAuthoritativeCartPricing(rawItems, extraProducts);
      } catch (err) {
        const msg = err instanceof Error ? err.message : '';
        res.status(400).json({
          error: msg.startsWith('UNKNOWN_PRODUCT:')
            ? 'One or more garments could not be verified in the catalog.'
            : msg.startsWith('INVALID_SIZE:') || msg.startsWith('MISSING_SIZE:')
              ? 'One or more selected garment sizes are missing or invalid.'
              : msg === 'CART_TOO_MANY_LINES' || msg === 'CART_MAX_QUANTITY_EXCEEDED' || msg.startsWith('INVALID_QUANTITY:')
                ? 'Order quantities exceed allowed checkout limits.'
                : 'Could not verify cart pricing for PayPal Braintree checkout.',
        });
        return;
      }

      // 1. Reserve Stock & Persist PENDING Order BEFORE calling payment gateway
      const reservationLines = pricing.items.map((item) => ({
        productId: item.productId,
        size: item.size,
        quantity: item.quantity,
      }));
      const stockCheck = reserveAndDecrementStock(state, reservationLines, extraProducts);
      if (stockCheck.ok === false) {
        res.status(409).json({
          error: `Insufficient stock for ${stockCheck.productId}: requested ${stockCheck.requested}, ${stockCheck.available} remaining.`,
        });
        return;
      }

      const existingNumbers = new Set(state.orders.map((o) => o.orderNumber));
      const existingCodes = new Set(state.orders.map((o) => o.verificationCode));
      const existingIds = new Set(state.orders.map((o) => o.id));

      const orderId = generateServerOrderId();
      const orderNumber = generateServerOrderNumber(existingNumbers);
      const verificationCode = generateServerVerificationCode(existingCodes);
      if (existingIds.has(orderId)) {
        restoreStockForLines(state, reservationLines, extraProducts);
        res.status(409).json({ error: 'Order ID collision detected. Please retry.' });
        return;
      }

      const caller = req.caller;
      const isVerifiedCaller = Boolean(caller?.isVerified);
      const buyerUid = isVerifiedCaller && caller ? caller.uid : 'guest-web';
      const now = Date.now();

      const pendingRecord: ServerOrderRecord = {
        id: orderId,
        orderNumber,
        buyerUid,
        buyerAuthProvider: isVerifiedCaller && caller ? caller.provider : 'guest',
        customerName,
        email,
        ...(customerPhone ? { customerPhone } : {}),
        shippingAddress,
        ...(deliveryNote ? { deliveryNote } : {}),
        fulfillmentType,
        paymentMethod: 'PAYPAL_BRAINTREE',
        paymentStatus: 'PENDING_BRAINTREE',
        paymentGateway: 'PAYPAL_BRAINTREE',
        branchId: branchInfo.branchId,
        branchName: branchInfo.branchName,
        verificationCode,
        itemCount: pricing.itemCount,
        subtotalCents: pricing.subtotalCents,
        bundleDiscountCents: pricing.bundleDiscountCents,
        shippingCents: 0,
        driverDeliveryFeeCents: quote.driverDeliveryFeeCents,
        totalCents: pricing.totalCents,
        subtotal: pricing.subtotal,
        bundleDiscount: pricing.bundleDiscount,
        shipping: 0,
        deliveryDistanceKm: quote.distanceKm,
        driverDeliveryFee: Math.round(quote.driverDeliveryFeeCents) / 100,
        total: pricing.total,
        currency: 'USD',
        ...(quote.deliveryCoordinates ? { deliveryCoordinates: quote.deliveryCoordinates } : {}),
        items: pricing.items,
        status: 'CONFIRMED',
        createdAtMs: now,
        updatedAtMs: now,
        isGuestOrder: !isVerifiedCaller,
        ...(rawIdempotencyKey ? { idempotencyKey: rawIdempotencyKey } : {}),
      };

      state.orders.unshift(pendingRecord);
      if (rawIdempotencyKey) {
        state.idempotencyRecords.unshift({
          key: rawIdempotencyKey,
          route: 'braintree',
          orderId,
          createdAtMs: now,
          status: 'IN_PROGRESS',
        });
        if (state.idempotencyRecords.length > 500) {
          state.idempotencyRecords.length = 500;
        }
      }
      saveBackendState(state);

      const nameParts = customerName.split(/\s+/).filter(Boolean);
      const firstName = nameParts[0] || customerName;
      const lastName = nameParts.length > 1 ? nameParts.slice(1).join(' ') : undefined;

      try {
        const saleResult = await gateway.transaction.sale({
          amount: pricing.amountUsd,
          paymentMethodNonce,
          ...(deviceData ? { deviceData } : {}),
          orderId: orderNumber,
          customer: {
            firstName,
            ...(lastName ? { lastName } : {}),
            email,
            ...(customerPhone ? { phone: customerPhone } : {}),
          },
          options: {
            submitForSettlement: true,
            paypal: {
              customField: `BERNOS ${fulfillmentType} · ${orderNumber}`,
              description: `Bernos Studio (${pricing.itemCount} piece${pricing.itemCount === 1 ? '' : 's'}) · Order #${orderNumber}`,
            },
          },
        });

        const freshState = loadBackendState();
        const orderIdx = freshState.orders.findIndex((o) => o.id === orderId);

        if (!saleResult.success || !saleResult.transaction?.id) {
          // Rollback reserved stock and mark pending order CANCELLED
          restoreStockForLines(freshState, reservationLines, extraProducts);
          if (orderIdx >= 0) {
            freshState.orders[orderIdx] = {
              ...freshState.orders[orderIdx]!,
              status: 'CANCELLED',
              paymentStatus: 'CANCELLED',
              cancelReason: 'Payment gateway declined',
              updatedAtMs: Date.now(),
              cancelledAtMs: Date.now(),
            };
          }
          if (rawIdempotencyKey) {
            const idRec = freshState.idempotencyRecords.find(
              (r) => r.key === rawIdempotencyKey && r.route === 'braintree'
            );
            if (idRec) idRec.status = 'FAILED';
          }
          saveBackendState(freshState);

          const paymentMode = getBraintreePaymentConfig().mode;
          res.status(402).json({
            code: 'BRAINTREE_PAYMENT_DECLINED',
            error: formatBraintreeDeclineMessage(
              saleResult.message,
              paymentMode,
              fulfillmentType
            ),
          });
          return;
        }

        const braintreeTransactionId = saleResult.transaction.id;
        const braintreePaymentInstrument =
          saleResult.transaction.paymentInstrumentType || 'braintree';
        const settledAt = Date.now();

        const completedRecord: ServerOrderRecord = {
          ...(orderIdx >= 0 ? freshState.orders[orderIdx]! : pendingRecord),
          paymentStatus: 'PAID',
          braintreeTransactionId,
          braintreePaymentInstrument,
          paidAtMs: settledAt,
          updatedAtMs: settledAt,
        };

        if (orderIdx >= 0) {
          freshState.orders[orderIdx] = completedRecord;
        } else {
          freshState.orders.unshift(completedRecord);
        }
        if (rawIdempotencyKey) {
          const idRec = freshState.idempotencyRecords.find(
            (r) => r.key === rawIdempotencyKey && r.route === 'braintree'
          );
          if (idRec) idRec.status = 'COMPLETED';
        }

        appendAuditLog(freshState, {
          action: 'BRAINTREE_PAYMENT_SUCCEEDED',
          actorUid: completedRecord.buyerUid,
          actorLabel: isVerifiedCaller
            ? caller?.email || caller?.phoneNumber || caller?.uid || 'member'
            : `Guest (${customerName})`,
          targetId: completedRecord.orderNumber,
          branchId: branchInfo.branchId,
          summary: `PayPal Braintree settled ${completedRecord.orderNumber} [${branchInfo.branchName}] ($${completedRecord.total.toFixed(2)} goods${completedRecord.driverDeliveryFee > 0 ? ` · $${completedRecord.driverDeliveryFee.toFixed(2)} driver fee separate` : ''})`,
        });
        saveBackendState(freshState);

        void sendOrderConfirmationEmail({
          order: completedRecord,
          originUrl: resolvePublicOrigin(req),
          disableEmailSend,
        });

        res.status(201).json({
          order: completedRecord,
          transaction: {
            id: braintreeTransactionId,
            status: saleResult.transaction.status,
            paymentInstrumentType: braintreePaymentInstrument,
          },
        });
      } catch (err) {
        const freshState = loadBackendState();
        const orderIdx = freshState.orders.findIndex((o) => o.id === orderId);
        restoreStockForLines(freshState, reservationLines, extraProducts);
        if (orderIdx >= 0) {
          freshState.orders[orderIdx] = {
            ...freshState.orders[orderIdx]!,
            status: 'CANCELLED',
            paymentStatus: 'CANCELLED',
            cancelReason: 'Gateway error during settlement',
            updatedAtMs: Date.now(),
            cancelledAtMs: Date.now(),
          };
        }
        if (rawIdempotencyKey) {
          const idRec = freshState.idempotencyRecords.find(
            (r) => r.key === rawIdempotencyKey && r.route === 'braintree'
          );
          if (idRec) idRec.status = 'FAILED';
        }
        saveBackendState(freshState);

        const message =
          err instanceof Error && err.message
            ? err.message
            : 'Could not process PayPal Braintree transaction right now.';
        res.status(502).json({ error: message });
      }
    }
  );

  // Chapa (Ethiopia Telebirr, CBE Birr & ETB/USD Cards) Order-First Checkout
  router.post(
    '/payments/chapa/initialize',
    guestOrderLimiter,
    auth.attachOptionalAuth,
    async (req: AuthenticatedRequest, res) => {
      const body = req.body ?? {};
      const customerName = sanitizeShortText(body.customerName, 80);
      const email = sanitizeShortText(body.email, 120).toLowerCase();
      const customerPhone = sanitizeShortText(body.customerPhone, 32);
      const shippingAddress = sanitizeShortText(body.shippingAddress, 240);
      const deliveryNote = sanitizeShortText(body.deliveryNote, 240);
      const fulfillmentType = body.fulfillmentType === 'PICKUP' ? 'PICKUP' : 'DELIVERY';

      if (customerName.length < 2 || !email.includes('@') || shippingAddress.length < 5) {
        res.status(400).json({ error: 'Incomplete checkout details for Chapa payment.' });
        return;
      }

      const rawItems: unknown[] = Array.isArray(body.items) ? body.items : [];
      if (rawItems.length === 0) {
        res.status(400).json({ error: 'Your shopping bag is empty.' });
        return;
      }

      const state = loadBackendState();
      const branchInfo = resolveBranchInfo(state, body.branchId, true);
      const quote = resolveServerDeliveryQuote({
        fulfillmentType,
        shopCoordinates: branchInfo.coordinates,
        deliveryCoordinates: body.deliveryCoordinates,
        claimedDistanceKm: body.deliveryDistanceKm,
      });
      if (quote.ok === false) {
        res.status(400).json({ code: quote.code, error: quote.error });
        return;
      }

      let extraProducts;
      try {
        extraProducts = await resolveExtraCatalogProducts(rawItems);
      } catch (err) {
        if (err instanceof Error && err.message === 'CATALOG_UNAVAILABLE') {
          res.status(503).json({
            code: 'CATALOG_UNAVAILABLE',
            error: 'Catalog verification service temporarily unavailable. Please retry in a moment.',
          });
          return;
        }
        throw err;
      }

      let pricing;
      try {
        pricing = computeAuthoritativeCartPricing(rawItems, extraProducts);
      } catch {
        res.status(400).json({ error: 'Could not verify cart pricing for Chapa checkout.' });
        return;
      }

      const reservationLines = pricing.items.map((item) => ({
        productId: item.productId,
        size: item.size,
        quantity: item.quantity,
      }));
      const stockCheck = reserveAndDecrementStock(state, reservationLines, extraProducts);
      if (stockCheck.ok === false) {
        res.status(409).json({
          error: `Insufficient stock for ${stockCheck.productId}.`,
        });
        return;
      }

      const existingNumbers = new Set(state.orders.map((o) => o.orderNumber));
      const existingCodes = new Set(state.orders.map((o) => o.verificationCode));
      const orderId = generateServerOrderId();
      const orderNumber = generateServerOrderNumber(existingNumbers);
      const verificationCode = generateServerVerificationCode(existingCodes);
      const txRef = `CHAPA-${orderNumber}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;

      const caller = req.caller;
      const isVerifiedCaller = Boolean(caller?.isVerified);
      const now = Date.now();

      const pendingOrder: ServerOrderRecord = {
        id: orderId,
        orderNumber,
        buyerUid: isVerifiedCaller && caller ? caller.uid : 'guest-web',
        buyerAuthProvider: isVerifiedCaller && caller ? caller.provider : 'guest',
        customerName,
        email,
        ...(customerPhone ? { customerPhone } : {}),
        shippingAddress,
        ...(deliveryNote ? { deliveryNote } : {}),
        fulfillmentType,
        paymentMethod: 'CHAPA_TELEBIRR',
        paymentStatus: 'PENDING_CHAPA',
        paymentGateway: 'CHAPA',
        chapaTxRef: txRef,
        branchId: branchInfo.branchId,
        branchName: branchInfo.branchName,
        verificationCode,
        itemCount: pricing.itemCount,
        subtotalCents: pricing.subtotalCents,
        bundleDiscountCents: pricing.bundleDiscountCents,
        shippingCents: 0,
        driverDeliveryFeeCents: quote.driverDeliveryFeeCents,
        totalCents: pricing.totalCents,
        subtotal: pricing.subtotal,
        bundleDiscount: pricing.bundleDiscount,
        shipping: 0,
        deliveryDistanceKm: quote.distanceKm,
        driverDeliveryFee: Math.round(quote.driverDeliveryFeeCents) / 100,
        total: pricing.total,
        currency: 'ETB',
        ...(quote.deliveryCoordinates ? { deliveryCoordinates: quote.deliveryCoordinates } : {}),
        items: pricing.items,
        status: 'CONFIRMED',
        createdAtMs: now,
        updatedAtMs: now,
        isGuestOrder: !isVerifiedCaller,
      };

      const nameParts = customerName.split(/\s+/).filter(Boolean);
      const origin = resolvePublicOrigin(req);
      const chapaInit = await initializeChapaTransaction({
        amountEtb: pricing.amountEtb,
        currency: 'ETB',
        email,
        firstName: nameParts[0] || customerName,
        lastName: nameParts.slice(1).join(' ') || 'Bernos',
        phoneNumber: customerPhone || undefined,
        txRef,
        callbackUrl: `${origin}/api/payments/chapa/webhook`,
        returnUrl: `${origin}/?track=${encodeURIComponent(orderNumber)}&tx_ref=${encodeURIComponent(txRef)}`,
        title: `BERNOS ${orderNumber}`,
        description: `Order ${orderNumber} (${pricing.itemCount} items)`,
      });

      if (!chapaInit.ok) {
        restoreStockForLines(state, reservationLines, extraProducts);
        saveBackendState(state);
        res.status(chapaInit.error?.includes('CHAPA_SECRET_KEY') ? 503 : 502).json({
          code: 'CHAPA_NOT_CONFIGURED',
          error: chapaInit.error,
        });
        return;
      }

      state.orders.unshift(pendingOrder);
      appendAuditLog(state, {
        action: 'CHAPA_PAYMENT_INITIALIZED',
        actorUid: pendingOrder.buyerUid,
        actorLabel: isVerifiedCaller ? caller?.email || caller?.uid || 'member' : `Guest (${customerName})`,
        targetId: pendingOrder.orderNumber,
        branchId: branchInfo.branchId,
        summary: `Initialized Chapa Telebirr/ETB checkout for ${pendingOrder.orderNumber} (ETB ${pricing.amountEtb})`,
      });
      saveBackendState(state);

      res.status(201).json({
        order: pendingOrder,
        checkoutUrl: chapaInit.checkoutUrl,
        txRef,
      });
    }
  );

  router.post('/payments/chapa/verify', async (req, res) => {
    const txRef = sanitizeShortText(req.body?.txRef, 80);
    if (!txRef) {
      res.status(400).json({ error: 'txRef is required.' });
      return;
    }
    const check = await verifyChapaTransaction(txRef);
    const state = loadBackendState();
    const idx = state.orders.findIndex((o) => o.chapaTxRef === txRef);
    if (idx < 0) {
      res.status(404).json({ error: 'Order for Chapa transaction not found.' });
      return;
    }
    const order = state.orders[idx]!;
    if (check.verified && order.paymentStatus !== 'PAID') {
      const now = Date.now();
      state.orders[idx] = {
        ...order,
        paymentStatus: 'PAID',
        chapaReferenceId: check.reference,
        paidAtMs: now,
        updatedAtMs: now,
      };
      appendAuditLog(state, {
        action: 'CHAPA_PAYMENT_SUCCEEDED',
        actorUid: order.buyerUid,
        actorLabel: 'chapa-verify',
        targetId: order.orderNumber,
        branchId: order.branchId,
        summary: `Chapa verified payment for ${order.orderNumber}`,
      });
      saveBackendState(state);
      void sendOrderConfirmationEmail({
        order: state.orders[idx]!,
        originUrl: resolvePublicOrigin(req),
        disableEmailSend,
      });
    }
    res.json({ verified: check.verified, order: state.orders[idx] });
  });

  router.post('/payments/chapa/webhook', async (req, res) => {
    const signature =
      sanitizeShortText(req.headers['chapa-signature'], 200) ||
      sanitizeShortText(req.headers['x-chapa-signature'], 200);
    const rawBody = JSON.stringify(req.body ?? {});
    if (process.env.CHAPA_WEBHOOK_SECRET && !verifyChapaWebhookSignature(rawBody, signature)) {
      res.status(401).json({ error: 'Invalid Chapa webhook signature.' });
      return;
    }
    const txRef = sanitizeShortText(req.body?.tx_ref, 80);
    if (!txRef) {
      res.status(400).json({ error: 'Missing tx_ref.' });
      return;
    }
    const check = await verifyChapaTransaction(txRef);
    if (check.verified) {
      const state = loadBackendState();
      const idx = state.orders.findIndex((o) => o.chapaTxRef === txRef);
      if (idx >= 0 && state.orders[idx]!.paymentStatus !== 'PAID') {
        const order = state.orders[idx]!;
        state.orders[idx] = {
          ...order,
          paymentStatus: 'PAID',
          chapaReferenceId: check.reference,
          paidAtMs: Date.now(),
          updatedAtMs: Date.now(),
        };
        appendAuditLog(state, {
          action: 'CHAPA_WEBHOOK_VERIFIED',
          actorUid: order.buyerUid,
          actorLabel: 'chapa-webhook',
          targetId: order.orderNumber,
          branchId: order.branchId,
          summary: `Chapa webhook confirmed settlement for ${order.orderNumber}`,
        });
        saveBackendState(state);
      }
    }
    res.json({ received: true });
  });

  router.post(
    '/payments/braintree/webhook',
    express.urlencoded({ extended: false, limit: '1mb' }),
    async (req, res) => {
      const gateway = getBraintreeGateway();
      if (!gateway) {
        res.status(503).json({
          code: 'BRAINTREE_NOT_CONFIGURED',
          error: 'PayPal Braintree credentials are not configured on this server.',
        });
        return;
      }

      const btSignature =
        typeof req.body?.bt_signature === 'string' ? req.body.bt_signature : '';
      const btPayload =
        typeof req.body?.bt_payload === 'string' ? req.body.bt_payload : '';

      if (!btSignature || !btPayload) {
        res.status(400).json({ error: 'Missing Braintree webhook signature or payload.' });
        return;
      }

      try {
        const notification = await gateway.webhookNotification.parse(
          btSignature,
          btPayload
        );
        const kind = String(notification.kind ?? '');
        const txId =
          'transaction' in notification && notification.transaction?.id
            ? notification.transaction.id
            : 'dispute' in notification && notification.dispute?.transaction?.id
              ? notification.dispute.transaction.id
              : undefined;

        if (txId) {
          const state = loadBackendState();
          const idx = state.orders.findIndex(
            (item) => item.braintreeTransactionId === txId
          );
          if (idx >= 0) {
            const prev = state.orders[idx]!;
            if (kind.includes('dispute_opened') || kind.includes('settlement_declined')) {
              state.orders[idx] = {
                ...prev,
                paymentStatus: 'CANCELLED',
                updatedAtMs: Date.now(),
              };
              appendAuditLog(state, {
                action: 'BRAINTREE_WEBHOOK_DISPUTED',
                actorUid: prev.buyerUid,
                actorLabel: 'braintree-webhook',
                targetId: prev.orderNumber,
                summary: `Braintree webhook (${kind}) flagged ${prev.orderNumber}`,
              });
              saveBackendState(state);
            } else if (kind.includes('settled') || kind.includes('disbursed')) {
              state.orders[idx] = {
                ...prev,
                paymentStatus: 'PAID',
                paidAtMs: prev.paidAtMs ?? Date.now(),
                updatedAtMs: Date.now(),
              };
              appendAuditLog(state, {
                action: 'BRAINTREE_WEBHOOK_SETTLED',
                actorUid: prev.buyerUid,
                actorLabel: 'braintree-webhook',
                targetId: prev.orderNumber,
                summary: `Braintree webhook (${kind}) confirmed settlement for ${prev.orderNumber}`,
              });
              saveBackendState(state);
            }
          }
        }

        res.json({ received: true, kind });
      } catch {
        res.status(400).json({ error: 'Braintree webhook verification failed.' });
      }
    }
  );

  return router;
}
