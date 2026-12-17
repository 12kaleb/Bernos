import express, { Router, type RequestHandler } from 'express';
import type { AuthenticatedRequest } from '../middleware/auth.ts';
import { reportBackendError } from '../middleware/logger.ts';
import {
  classifyBraintreeTransactionStatus,
  computeAuthoritativeCartPricing,
  findBraintreeTransactionByOrderNumber,
  formatBraintreeDeclineMessage,
  getBraintreeGateway,
  getBraintreePaymentConfig,
} from '../payments.ts';
import { sendOrderConfirmationEmail } from '../services/email.ts';
import {
  checkExclusiveOrderAccess,
  findExclusiveProductsInOrder,
} from '../services/exclusive.ts';
import {
  buildRedactedIdempotentOrderView,
  canCallerViewIdempotentOrder,
  extractRequiredIdempotencyKey,
  generateServerOrderId,
  generateServerOrderNumber,
  generateServerVerificationCode,
  resolveServerDeliveryQuote,
} from '../services/orderRules.ts';
import { getResolvedShopsState, resolveBranchInfo } from '../services/shops.ts';
import type { ProductItem } from '../../shared/catalog.ts';
import {
  reserveAndDecrementStock,
  restoreStockForLines,
} from '../services/stock.ts';
import { isSupabaseBackendConfigured } from '../services/supabase.ts';
import {
  cancelOrderViaSupabaseRpc,
  commitOrderViaSupabaseRpc,
} from '../services/supabaseStore.ts';
import {
  resolveExtraCatalogProducts,
  resolvePublicOrigin,
  sanitizeShortText,
} from '../services/utils.ts';
import {
  appendAuditLog,
  loadBackendState,
  saveBackendStateLocally,
  saveBackendStateStrictly,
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
          error: 'Could not generate a PayPal Braintree client token right now.',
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

  // Order-First Safe Checkout:
  // - Requires Idempotency-Key and reserves lock synchronously before any await
  // - Never cancels/restocks on gateway timeout/error; reconciles or recovers via Braintree search(orderId)
  // - Never exposes raw internal err.message or verificationCode/PII on replays
  router.post(
    '/payments/braintree/checkout',
    guestOrderLimiter,
    auth.attachOptionalAuth,
    async (req: AuthenticatedRequest, res) => {
      const idempCheck = extractRequiredIdempotencyKey(req);
      if (idempCheck.ok === false) {
        res.status(400).json({
          code: 'IDEMPOTENCY_KEY_REQUIRED',
          error: idempCheck.error,
        });
        return;
      }
      const rawIdempotencyKey = idempCheck.key;

      const body = req.body ?? {};
      const customerName = sanitizeShortText(body.customerName, 80);
      const email = sanitizeShortText(body.email, 120).toLowerCase();
      const customerPhone = sanitizeShortText(body.customerPhone, 32);
      const shippingAddress = sanitizeShortText(body.shippingAddress, 240);
      const deliveryNote = sanitizeShortText(body.deliveryNote, 240);
      const paymentMethodNonce = sanitizeShortText(body.paymentMethodNonce, 256);
      const deviceData = sanitizeShortText(body.deviceData, 4096);
      const fulfillmentType = body.fulfillmentType === 'PICKUP' ? 'PICKUP' : 'DELIVERY';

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

      if (existingIdemp?.status === 'IN_PROGRESS') {
        res.status(409).json({
          code: 'CHECKOUT_IN_PROGRESS',
          error: 'Checkout for this order attempt is still being verified. Wait a moment and retry.',
        });
        return;
      }

      if (existingOrder?.paymentStatus === 'PAID') {
        if (!canCallerViewIdempotentOrder(existingOrder, req.caller, email)) {
          res.status(403).json({
            code: 'IDEMPOTENCY_KEY_FORBIDDEN',
            error: 'This Idempotency-Key belongs to another checkout session.',
          });
          return;
        }
        res.status(200).json({
          order: buildRedactedIdempotentOrderView(existingOrder),
          transaction: {
            id: '',
            status: 'settled',
            paymentInstrumentType: existingOrder.braintreePaymentInstrument || 'braintree',
          },
          idempotentReplay: true,
        });
        return;
      }

      if (existingIdemp?.status === 'FAILED' || existingOrder?.status === 'CANCELLED') {
        res.status(409).json({
          code: 'CHECKOUT_ATTEMPT_CLOSED',
          error: 'This checkout attempt was declined or expired. Refresh your payment form and start a new attempt.',
        });
        return;
      }

      const caller = req.caller;
      const isVerifiedCaller = Boolean(caller?.isVerified);
      const buyerUid = isVerifiedCaller && caller ? caller.uid : 'guest-web';
      const now = Date.now();

      // Recovery path for a prior timeout/gateway error (PENDING_BRAINTREE order already exists)
      if (existingOrder && existingOrder.paymentStatus === 'PENDING_BRAINTREE') {
        if (!canCallerViewIdempotentOrder(existingOrder, req.caller, email)) {
          res.status(403).json({
            code: 'IDEMPOTENCY_KEY_FORBIDDEN',
            error: 'This Idempotency-Key belongs to another checkout session.',
          });
          return;
        }

        if (existingIdemp) {
          existingIdemp.status = 'IN_PROGRESS';
          existingIdemp.updatedAtMs = now;
        } else {
          state.idempotencyRecords.unshift({
            key: rawIdempotencyKey,
            route: 'braintree',
            orderId: existingOrder.id,
            buyerUid,
            email,
            createdAtMs: now,
            updatedAtMs: now,
            status: 'IN_PROGRESS',
          });
        }
        saveBackendStateLocally(state);

        try {
          const foundTx = existingOrder.braintreeTransactionId
            ? await gateway.transaction.find(existingOrder.braintreeTransactionId)
            : await findBraintreeTransactionByOrderNumber(gateway, existingOrder.orderNumber);

          if (foundTx) {
            const cls = classifyBraintreeTransactionStatus(foundTx.status);
            const freshState = loadBackendState();
            const orderIdx = freshState.orders.findIndex((o) => o.id === existingOrder.id);
            const idRec = freshState.idempotencyRecords.find(
              (r) => r.key === rawIdempotencyKey && r.route === 'braintree'
            );

            if (cls === 'PAID') {
              const settledAt = Date.now();
              const updatedOrder: ServerOrderRecord = {
                ...(orderIdx >= 0 ? freshState.orders[orderIdx]! : existingOrder),
                paymentStatus: 'PAID',
                braintreeTransactionId: foundTx.id,
                braintreePaymentInstrument: foundTx.paymentInstrumentType || 'braintree',
                paidAtMs: settledAt,
                updatedAtMs: settledAt,
              };
              if (orderIdx >= 0) freshState.orders[orderIdx] = updatedOrder;
              if (idRec) {
                idRec.status = 'COMPLETED';
                idRec.updatedAtMs = settledAt;
              }
              appendAuditLog(freshState, {
                action: 'BRAINTREE_PAYMENT_SUCCEEDED',
                actorUid: updatedOrder.buyerUid,
                actorLabel: isVerifiedCaller
                  ? caller?.email || caller?.phoneNumber || caller?.uid || 'member'
                  : `Guest (${updatedOrder.customerName})`,
                targetId: updatedOrder.orderNumber,
                branchId: updatedOrder.branchId,
                summary: `Recovered PayPal Braintree settlement for ${updatedOrder.orderNumber} via orderId lookup`,
              });
              saveBackendStateLocally(freshState);
              await saveBackendStateStrictly(freshState);

              void sendOrderConfirmationEmail({
                order: updatedOrder,
                originUrl: resolvePublicOrigin(req),
                disableEmailSend,
              });

              res.status(200).json({
                order: buildRedactedIdempotentOrderView(updatedOrder),
                transaction: {
                  id: '',
                  status: String(foundTx.status || 'settled'),
                  paymentInstrumentType: updatedOrder.braintreePaymentInstrument || 'braintree',
                },
                idempotentReplay: true,
              });
              return;
            }

            if (cls === 'CANCELLED') {
              const lines = existingOrder.items.map((item) => ({
                productId: item.productId,
                size: item.size,
                quantity: item.quantity,
              }));
              const cancelNow = Date.now();
              if (isSupabaseBackendConfigured()) {
                await cancelOrderViaSupabaseRpc({
                  orderIdOrNumber: existingOrder.id,
                  nextPaymentStatus: 'CANCELLED',
                  cancelledBy: 'braintree-gateway',
                  cancelReason: 'Payment gateway declined',
                  nowMs: cancelNow,
                });
              }
              if (orderIdx >= 0 && freshState.orders[orderIdx]!.status !== 'CANCELLED') {
                restoreStockForLines(freshState, lines);
                freshState.orders[orderIdx] = {
                  ...freshState.orders[orderIdx]!,
                  status: 'CANCELLED',
                  paymentStatus: 'CANCELLED',
                  braintreeTransactionId: foundTx.id,
                  cancelReason: 'Payment gateway declined',
                  updatedAtMs: cancelNow,
                  cancelledAtMs: cancelNow,
                };
              }
              if (idRec) {
                idRec.status = 'FAILED';
                idRec.updatedAtMs = cancelNow;
              }
              await saveBackendStateStrictly(freshState);

              const paymentMode = getBraintreePaymentConfig().mode;
              res.status(402).json({
                code: 'BRAINTREE_PAYMENT_DECLINED',
                error: formatBraintreeDeclineMessage(
                  undefined,
                  paymentMode,
                  existingOrder.fulfillmentType
                ),
              });
              return;
            }
          }

          // No transaction existed on Braintree yet — submit the pending order's sale now
          const nameParts = existingOrder.customerName.split(/\s+/).filter(Boolean);
          const firstName = nameParts[0] || existingOrder.customerName;
          const lastName = nameParts.length > 1 ? nameParts.slice(1).join(' ') : undefined;
          const amountUsd = (existingOrder.totalCents / 100).toFixed(2);
          const saleResult = await gateway.transaction.sale({
            amount: amountUsd,
            paymentMethodNonce,
            ...(deviceData ? { deviceData } : {}),
            orderId: existingOrder.orderNumber,
            customer: {
              firstName,
              ...(lastName ? { lastName } : {}),
              email: existingOrder.email,
              ...(existingOrder.customerPhone ? { phone: existingOrder.customerPhone } : {}),
            },
            options: {
              submitForSettlement: true,
              paypal: {
                customField: `BERNOS ${existingOrder.fulfillmentType} · ${existingOrder.orderNumber}`,
                description: `Bernos Studio (${existingOrder.itemCount} piece${existingOrder.itemCount === 1 ? '' : 's'}) · Order #${existingOrder.orderNumber}`,
              },
            },
          });

          const freshState = loadBackendState();
          const orderIdx = freshState.orders.findIndex((o) => o.id === existingOrder.id);
          const idRec = freshState.idempotencyRecords.find(
            (r) => r.key === rawIdempotencyKey && r.route === 'braintree'
          );

          if (!saleResult.success || !saleResult.transaction?.id) {
            const lines = existingOrder.items.map((item) => ({
              productId: item.productId,
              size: item.size,
              quantity: item.quantity,
            }));
            const cancelNow = Date.now();
            if (isSupabaseBackendConfigured()) {
              await cancelOrderViaSupabaseRpc({
                orderIdOrNumber: existingOrder.id,
                nextPaymentStatus: 'CANCELLED',
                cancelledBy: 'braintree-gateway',
                cancelReason: 'Payment gateway declined',
                nowMs: cancelNow,
              });
            }
            if (orderIdx >= 0 && freshState.orders[orderIdx]!.status !== 'CANCELLED') {
              restoreStockForLines(freshState, lines);
              freshState.orders[orderIdx] = {
                ...freshState.orders[orderIdx]!,
                status: 'CANCELLED',
                paymentStatus: 'CANCELLED',
                cancelReason: 'Payment gateway declined',
                updatedAtMs: cancelNow,
                cancelledAtMs: cancelNow,
              };
            }
            if (idRec) {
              idRec.status = 'FAILED';
              idRec.updatedAtMs = cancelNow;
            }
            await saveBackendStateStrictly(freshState);

            const paymentMode = getBraintreePaymentConfig().mode;
            res.status(402).json({
              code: 'BRAINTREE_PAYMENT_DECLINED',
              error: formatBraintreeDeclineMessage(
                saleResult.message,
                paymentMode,
                existingOrder.fulfillmentType
              ),
            });
            return;
          }

          const settledAt = Date.now();
          const braintreeTransactionId = saleResult.transaction.id;
          const braintreePaymentInstrument =
            saleResult.transaction.paymentInstrumentType || 'braintree';
          const completedRecord: ServerOrderRecord = {
            ...(orderIdx >= 0 ? freshState.orders[orderIdx]! : existingOrder),
            paymentStatus: 'PAID',
            braintreeTransactionId,
            braintreePaymentInstrument,
            paidAtMs: settledAt,
            updatedAtMs: settledAt,
          };
          if (orderIdx >= 0) freshState.orders[orderIdx] = completedRecord;
          if (idRec) {
            idRec.status = 'COMPLETED';
            idRec.updatedAtMs = settledAt;
          }
          appendAuditLog(freshState, {
            action: 'BRAINTREE_PAYMENT_SUCCEEDED',
            actorUid: completedRecord.buyerUid,
            actorLabel: isVerifiedCaller
              ? caller?.email || caller?.phoneNumber || caller?.uid || 'member'
              : `Guest (${completedRecord.customerName})`,
            targetId: completedRecord.orderNumber,
            branchId: completedRecord.branchId,
            summary: `PayPal Braintree settled ${completedRecord.orderNumber} on retry`,
          });
          await saveBackendStateStrictly(freshState);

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
          return;
        } catch (err) {
          const freshState = loadBackendState();
          const orderIdx = freshState.orders.findIndex((o) => o.id === existingOrder.id);
          if (orderIdx >= 0) {
            freshState.orders[orderIdx]!.updatedAtMs = Date.now();
          }
          const idRec = freshState.idempotencyRecords.find(
            (r) => r.key === rawIdempotencyKey && r.route === 'braintree'
          );
          if (idRec) {
            idRec.status = 'PENDING_GATEWAY';
            idRec.updatedAtMs = Date.now();
          }
          await saveBackendStateStrictly(freshState).catch(() => {});

          void reportBackendError(err, {
            requestId: (req as { requestId?: string }).requestId,
            route: req.path,
          });
          res.status(502).json({
            code: 'BRAINTREE_GATEWAY_ERROR',
            error:
              'Could not confirm PayPal Braintree payment right now. Retry with the same checkout session or check your order status.',
          });
          return;
        }
      }

      // Brand-new checkout: reserve idempotency lock synchronously BEFORE any await
      const orderId = generateServerOrderId();
      state.idempotencyRecords.unshift({
        key: rawIdempotencyKey,
        route: 'braintree',
        orderId,
        buyerUid,
        email,
        createdAtMs: now,
        updatedAtMs: now,
        status: 'IN_PROGRESS',
      });
      if (state.idempotencyRecords.length > 500) {
        state.idempotencyRecords.length = 500;
      }
      saveBackendStateLocally(state);

      let pendingOrderCommitted = false;
      let reservationLines: Array<{ productId: string; size: string; quantity: number }> = [];
      let extraProducts: ProductItem[] = [];

      try {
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

        const freshState = loadBackendState();
        const exclusiveProducts = findExclusiveProductsInOrder(rawItems, extraProducts);
        let callerForExclusive = caller;
        if (exclusiveProducts.length > 0 && req.headers.authorization) {
          const strictCaller = await auth.resolveStrictCallerFromHeader(req);
          if (!strictCaller) {
            res.status(401).json({
              code: 'INVALID_AUTH_TOKEN',
              error: 'Your sign-in session expired or was revoked. Sign in again to purchase VIP items.',
            });
            return;
          }
          callerForExclusive = strictCaller;
        }
        const exclusiveCheck = checkExclusiveOrderAccess({
          state: freshState,
          caller: callerForExclusive,
          rawItems,
          extraProducts,
        });
        if (exclusiveCheck.allowed === false) {
          res.status(exclusiveCheck.status).json({
            code: exclusiveCheck.code,
            productIds: exclusiveCheck.productIds,
            error: exclusiveCheck.error,
          });
          return;
        }

        reservationLines = pricing.items.map((item) => ({
          productId: item.productId,
          size: item.size,
          quantity: item.quantity,
        }));

        const existingNumbers = new Set(freshState.orders.map((o) => o.orderNumber));
        const existingCodes = new Set(freshState.orders.map((o) => o.verificationCode));
        const existingIds = new Set(freshState.orders.map((o) => o.id));
        if (existingIds.has(orderId)) {
          res.status(409).json({ error: 'Order ID collision detected. Please retry.' });
          return;
        }

        const orderNumber = generateServerOrderNumber(existingNumbers);
        const verificationCode = generateServerVerificationCode(existingCodes);
        const createdAtMs = Date.now();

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
          createdAtMs,
          updatedAtMs: createdAtMs,
          isGuestOrder: !isVerifiedCaller,
          idempotencyKey: rawIdempotencyKey,
        };

        if (isSupabaseBackendConfigured()) {
          let rpcOutcome;
          try {
            rpcOutcome = await commitOrderViaSupabaseRpc({
              idempotencyKey: rawIdempotencyKey,
              route: 'braintree',
              idempotencyStatus: 'PENDING_GATEWAY',
              order: pendingRecord,
              lines: reservationLines,
              extraProducts,
              auditEntry: null,
            });
          } catch {
            res.status(503).json({
              code: 'DATABASE_TX_UNAVAILABLE',
              error: 'Order database transaction unavailable. Please retry in a moment.',
            });
            return;
          }
          if (rpcOutcome.ok === false) {
            if (rpcOutcome.code === 'INSUFFICIENT_STOCK') {
              res.status(409).json({
                error: `Insufficient stock for ${rpcOutcome.productId}: requested ${rpcOutcome.requested}, ${rpcOutcome.available} remaining.`,
              });
              return;
            }
            if (rpcOutcome.code === 'DUPLICATE_ORDER_SUBMISSION') {
              res.status(409).json({
                code: 'CHECKOUT_IN_PROGRESS',
                error: 'Duplicate checkout submission detected for this Idempotency-Key.',
              });
              return;
            }
            res.status(500).json({
              code: 'ORDER_PERSISTENCE_FAILED',
              error: 'Could not reserve stock and commit checkout order.',
            });
            return;
          }
        }

        const stockCheck = reserveAndDecrementStock(freshState, reservationLines, extraProducts);
        if (stockCheck.ok === false) {
          res.status(409).json({
            error: `Insufficient stock for ${stockCheck.productId}: requested ${stockCheck.requested}, ${stockCheck.available} remaining.`,
          });
          return;
        }

        freshState.orders.unshift(pendingRecord);
        pendingOrderCommitted = true;
        saveBackendStateLocally(freshState);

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

          const postState = loadBackendState();
          const orderIdx = postState.orders.findIndex((o) => o.id === orderId);
          const idRec = postState.idempotencyRecords.find(
            (r) => r.key === rawIdempotencyKey && r.route === 'braintree' && r.orderId === orderId
          );

          if (!saleResult.success || !saleResult.transaction?.id) {
            const declineNow = Date.now();
            if (isSupabaseBackendConfigured()) {
              await cancelOrderViaSupabaseRpc({
                orderIdOrNumber: orderId,
                nextPaymentStatus: 'CANCELLED',
                cancelledBy: 'braintree-gateway',
                cancelReason: 'Payment gateway declined',
                nowMs: declineNow,
              });
            }
            restoreStockForLines(postState, reservationLines, extraProducts);
            if (orderIdx >= 0) {
              postState.orders[orderIdx] = {
                ...postState.orders[orderIdx]!,
                status: 'CANCELLED',
                paymentStatus: 'CANCELLED',
                cancelReason: 'Payment gateway declined',
                updatedAtMs: declineNow,
                cancelledAtMs: declineNow,
              };
            }
            if (idRec) {
              idRec.status = 'FAILED';
              idRec.updatedAtMs = declineNow;
            }
            await saveBackendStateStrictly(postState);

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
            ...(orderIdx >= 0 ? postState.orders[orderIdx]! : pendingRecord),
            paymentStatus: 'PAID',
            braintreeTransactionId,
            braintreePaymentInstrument,
            paidAtMs: settledAt,
            updatedAtMs: settledAt,
          };

          if (orderIdx >= 0) {
            postState.orders[orderIdx] = completedRecord;
          } else {
            postState.orders.unshift(completedRecord);
          }
          if (idRec) {
            idRec.status = 'COMPLETED';
            idRec.updatedAtMs = settledAt;
          }

          appendAuditLog(postState, {
            action: 'BRAINTREE_PAYMENT_SUCCEEDED',
            actorUid: completedRecord.buyerUid,
            actorLabel: isVerifiedCaller
              ? caller?.email || caller?.phoneNumber || caller?.uid || 'member'
              : `Guest (${customerName})`,
            targetId: completedRecord.orderNumber,
            branchId: branchInfo.branchId,
            summary: `PayPal Braintree settled ${completedRecord.orderNumber} [${branchInfo.branchName}] ($${completedRecord.total.toFixed(2)} goods${completedRecord.driverDeliveryFee > 0 ? ` · $${completedRecord.driverDeliveryFee.toFixed(2)} driver fee separate` : ''})`,
          });
          await saveBackendStateStrictly(postState);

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
          // Gateway exception/timeout: DO NOT cancel or restock! Leave PENDING_BRAINTREE so retry / reconciliation resolves safely.
          const errState = loadBackendState();
          const orderIdx = errState.orders.findIndex((o) => o.id === orderId);
          if (orderIdx >= 0) {
            errState.orders[orderIdx] = {
              ...errState.orders[orderIdx]!,
              status: 'CONFIRMED',
              paymentStatus: 'PENDING_BRAINTREE',
              updatedAtMs: Date.now(),
            };
          }
          const idRec = errState.idempotencyRecords.find(
            (r) => r.key === rawIdempotencyKey && r.route === 'braintree' && r.orderId === orderId
          );
          if (idRec) {
            idRec.status = 'PENDING_GATEWAY';
            idRec.updatedAtMs = Date.now();
          }
          await saveBackendStateStrictly(errState).catch(() => {});

          void reportBackendError(err, {
            requestId: (req as { requestId?: string }).requestId,
            route: req.path,
          });
          res.status(502).json({
            code: 'BRAINTREE_GATEWAY_ERROR',
            error:
              'Could not confirm PayPal Braintree payment right now. Retry with the same checkout session or check your order status.',
          });
        }
      } finally {
        if (!pendingOrderCommitted) {
          const rollbackState = loadBackendState();
          const idx = rollbackState.idempotencyRecords.findIndex(
            (rec) =>
              rec.key === rawIdempotencyKey &&
              rec.route === 'braintree' &&
              rec.orderId === orderId &&
              rec.status === 'IN_PROGRESS'
          );
          if (idx >= 0) {
            rollbackState.idempotencyRecords.splice(idx, 1);
            saveBackendStateLocally(rollbackState);
          }
        }
      }
    }
  );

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
        const txOrderId =
          'transaction' in notification && notification.transaction?.orderId
            ? String(notification.transaction.orderId)
            : 'dispute' in notification && notification.dispute?.transaction?.orderId
              ? String(notification.dispute.transaction.orderId)
              : undefined;

        if (txId || txOrderId) {
          const state = loadBackendState();
          const idx = state.orders.findIndex(
            (item) =>
              (txId && item.braintreeTransactionId === txId) ||
              (txOrderId && item.orderNumber === txOrderId)
          );
          if (idx >= 0) {
            const prev = state.orders[idx]!;
            const now = Date.now();
            if (kind.includes('dispute_opened') || kind.includes('settlement_declined')) {
              const shouldCancelAndRestock =
                prev.status !== 'CANCELLED' && prev.status !== 'COMPLETED';
              if (shouldCancelAndRestock) {
                restoreStockForLines(
                  state,
                  prev.items.map((item) => ({
                    productId: item.productId,
                    size: item.size,
                    quantity: item.quantity,
                  }))
                );
              }
              state.orders[idx] = {
                ...prev,
                ...(txId && !prev.braintreeTransactionId ? { braintreeTransactionId: txId } : {}),
                paymentStatus: 'CANCELLED',
                ...(shouldCancelAndRestock
                  ? {
                      status: 'CANCELLED',
                      cancelledAtMs: now,
                      cancelledBy: 'braintree-webhook',
                      cancelReason: `Braintree ${kind}`,
                    }
                  : {}),
                updatedAtMs: now,
              };
              for (const idRec of state.idempotencyRecords) {
                if (idRec.orderId === prev.id && idRec.status !== 'FAILED') {
                  idRec.status = 'FAILED';
                  idRec.updatedAtMs = now;
                }
              }
              appendAuditLog(state, {
                action: 'BRAINTREE_WEBHOOK_DISPUTED',
                actorUid: prev.buyerUid,
                actorLabel: 'braintree-webhook',
                targetId: prev.orderNumber,
                branchId: prev.branchId,
                summary: `Braintree webhook (${kind}) flagged ${prev.orderNumber}${shouldCancelAndRestock ? ' (cancelled & restocked)' : ''}`,
              });
              await saveBackendStateStrictly(state);
            } else if (kind.includes('settled') || kind.includes('disbursed')) {
              if (
                prev.status === 'CANCELLED' ||
                prev.paymentStatus === 'REFUNDED' ||
                prev.paymentStatus === 'CANCELLED'
              ) {
                appendAuditLog(state, {
                  action: 'BRAINTREE_WEBHOOK_SETTLED',
                  actorUid: prev.buyerUid,
                  actorLabel: 'braintree-webhook',
                  targetId: prev.orderNumber,
                  branchId: prev.branchId,
                  summary: `Ignored late Braintree (${kind}) settlement for already ${prev.status}/${prev.paymentStatus} order ${prev.orderNumber}`,
                });
                await saveBackendStateStrictly(state);
              } else {
                state.orders[idx] = {
                  ...prev,
                  ...(txId && !prev.braintreeTransactionId
                    ? { braintreeTransactionId: txId }
                    : {}),
                  paymentStatus: 'PAID',
                  paidAtMs: prev.paidAtMs ?? now,
                  updatedAtMs: now,
                };
                for (const idRec of state.idempotencyRecords) {
                  if (idRec.orderId === prev.id) {
                    idRec.status = 'COMPLETED';
                    idRec.updatedAtMs = now;
                  }
                }
                appendAuditLog(state, {
                  action: 'BRAINTREE_WEBHOOK_SETTLED',
                  actorUid: prev.buyerUid,
                  actorLabel: 'braintree-webhook',
                  targetId: prev.orderNumber,
                  branchId: prev.branchId,
                  summary: `Braintree webhook (${kind}) confirmed settlement for ${prev.orderNumber}`,
                });
                await saveBackendStateStrictly(state);
              }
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
