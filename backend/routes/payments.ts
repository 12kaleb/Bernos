import express, { Router, type RequestHandler } from 'express';
import type { ProductItem } from '../../shared/catalog.ts';
import type { AuthenticatedRequest } from '../middleware/auth.ts';
import { reportBackendError } from '../middleware/logger.ts';
import {
  classifyBraintreeTransactionStatus,
  computeAuthoritativeCartPricing,
  findBraintreeTransactionByOrderNumber,
  formatBraintreeDeclineMessage,
  getBraintreeGateway,
  getBraintreePaymentConfig,
  verifyBraintreeTransactionAmountAndCurrency,
  voidOrRefundBraintreeTransaction,
} from '../payments.ts';
import { sendOrderConfirmationEmail } from '../services/email.ts';
import {
  checkExclusiveOrderAccess,
  findExclusiveProductsInOrder,
} from '../services/exclusive.ts';
import {
  evaluatePromoCode,
  findPromoCode,
  incrementPromoUsage,
  normalizePromoCode,
} from '../services/commerce.ts';
import { formatCentsAsDecimalString } from '../../shared/money.ts';
import {
  buildRedactedIdempotentOrderView,
  canCallerViewIdempotentOrder,
  extractRequiredIdempotencyKey,
  generateServerOrderId,
  generateServerOrderNumber,
  generateServerVerificationCode,
  resolveServerDeliveryQuote,
} from '../services/orderRules.ts';
import {
  appendAuditRepo,
  cancelAtomicOrderRepo,
  commitAtomicOrderRepo,
  deleteInProgressIdempotencyRepo,
  findIdempotencyRepo,
  findOrderByBraintreeRefRepo,
  findOrderByIdempotencyKeyRepo,
  findOrderByIdOrNumberRepo,
  findOrderByNumberCaseInsensitiveRepo,
  findWaitlistByUserIdRepo,
  getResolvedShopsStateRepo,
  resolveBranchInfoRepo,
  updateIdempotencyStatusByOrderIdRepo,
  upsertIdempotencyRepo,
  upsertOrderRepo,
} from '../services/repo.ts';
import {
  resolveExtraCatalogProducts,
  resolvePublicOrigin,
  sanitizeShortText,
} from '../services/utils.ts';
import type { ServerOrderRecord } from '../store.ts';

async function generateUniqueOrderNumber(): Promise<string> {
  for (let i = 0; i < 4; i++) {
    const candidate = generateServerOrderNumber(new Set());
    const collision = await findOrderByNumberCaseInsensitiveRepo(candidate);
    if (!collision) return candidate;
  }
  return generateServerOrderNumber(new Set());
}

export function createPaymentsRouter(params: {
  auth: ReturnType<typeof import('../middleware/auth.ts').createAuthMiddleware>;
  paymentTokenLimiter: RequestHandler;
  guestOrderLimiter: RequestHandler;
  disableEmailSend?: boolean;
  braintreeGateway?: import('braintree').BraintreeGateway;
}) {
  const { auth, paymentTokenLimiter, guestOrderLimiter, disableEmailSend, braintreeGateway } = params;
  const router = Router();

  const resolveGateway = () => braintreeGateway ?? getBraintreeGateway();

  router.get('/payments/config', async (req, res) => {
    const requestedBranchId = sanitizeShortText(req.query.branchId, 64);
    const branchInfo = requestedBranchId
      ? await resolveBranchInfoRepo(requestedBranchId, true)
      : await (async () => {
          const shops = await getResolvedShopsStateRepo();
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
    const gateway = resolveGateway();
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

      const gateway = resolveGateway();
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

      const branchInfo = await resolveBranchInfoRepo(body.branchId, true);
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

      const existingIdemp = await findIdempotencyRepo(rawIdempotencyKey, 'braintree');
      const existingOrder = existingIdemp
        ? await findOrderByIdOrNumberRepo(existingIdemp.orderId)
        : await findOrderByIdempotencyKeyRepo(rawIdempotencyKey, 'PAYPAL_BRAINTREE');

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

        await upsertIdempotencyRepo({
          key: rawIdempotencyKey,
          route: 'braintree',
          orderId: existingOrder.id,
          buyerUid,
          email,
          createdAtMs: existingIdemp?.createdAtMs ?? now,
          updatedAtMs: now,
          status: 'IN_PROGRESS',
        });

        try {
          const foundTx = existingOrder.braintreeTransactionId
            ? await gateway.transaction.find(existingOrder.braintreeTransactionId)
            : await findBraintreeTransactionByOrderNumber(gateway, existingOrder.orderNumber);

          if (foundTx) {
            const cls = classifyBraintreeTransactionStatus(foundTx.status);
            if (cls === 'PAID') {
              const txCheck = verifyBraintreeTransactionAmountAndCurrency(
                foundTx,
                existingOrder.totalCents,
                existingOrder.currency || 'USD'
              );
              if (!txCheck.ok) {
                const mismatchNow = Date.now();
                const reversal = foundTx.id
                  ? await voidOrRefundBraintreeTransaction(foundTx.id, gateway)
                  : { ok: false, action: 'FAILED' as const };
                if (reversal.ok) {
                  await cancelAtomicOrderRepo({
                    orderIdOrNumber: existingOrder.id,
                    nextPaymentStatus: 'REFUNDED',
                    cancelledBy: 'braintree-verification',
                    cancelReason: txCheck.reason || 'Transaction amount or currency mismatch',
                    refundReferenceId: reversal.refundId,
                    refundedAtMs: mismatchNow,
                    nowMs: mismatchNow,
                  });
                }
                await updateIdempotencyStatusByOrderIdRepo(
                  existingOrder.id,
                  'FAILED',
                  mismatchNow
                );
                await appendAuditRepo({
                  action: 'BRAINTREE_PAYMENT_DISCREPANCY',
                  actorUid: existingOrder.buyerUid,
                  actorLabel: isVerifiedCaller
                    ? caller?.email || caller?.phoneNumber || caller?.uid || 'member'
                    : `Guest (${existingOrder.customerName})`,
                  targetId: existingOrder.orderNumber,
                  branchId: existingOrder.branchId,
                  summary: `Rejected mismatched Braintree recovery tx (${foundTx.id}) for ${existingOrder.orderNumber}: ${txCheck.reason}`,
                });
                res.status(402).json({
                  code: 'BRAINTREE_AMOUNT_OR_CURRENCY_MISMATCH',
                  error:
                    'Gateway payment amount or currency did not match the verified USD order total.',
                });
                return;
              }

              const settledAt = Date.now();
              const updatedOrder: ServerOrderRecord = {
                ...existingOrder,
                paymentStatus: 'PAID',
                braintreeTransactionId: foundTx.id,
                braintreePaymentInstrument: foundTx.paymentInstrumentType || 'braintree',
                paidAtMs: settledAt,
                updatedAtMs: settledAt,
              };
              await upsertOrderRepo(updatedOrder);
              await updateIdempotencyStatusByOrderIdRepo(
                updatedOrder.id,
                'COMPLETED',
                settledAt
              );
              await appendAuditRepo({
                action: 'BRAINTREE_PAYMENT_SUCCEEDED',
                actorUid: updatedOrder.buyerUid,
                actorLabel: isVerifiedCaller
                  ? caller?.email || caller?.phoneNumber || caller?.uid || 'member'
                  : `Guest (${updatedOrder.customerName})`,
                targetId: updatedOrder.orderNumber,
                branchId: updatedOrder.branchId,
                summary: `Recovered PayPal Braintree settlement for ${updatedOrder.orderNumber} via orderId lookup`,
              });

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
              const cancelNow = Date.now();
              await cancelAtomicOrderRepo({
                orderIdOrNumber: existingOrder.id,
                nextPaymentStatus: 'CANCELLED',
                cancelledBy: 'braintree-gateway',
                cancelReason: 'Payment gateway declined',
                nowMs: cancelNow,
              });
              await updateIdempotencyStatusByOrderIdRepo(
                existingOrder.id,
                'FAILED',
                cancelNow
              );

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

            // cls === 'PENDING': an active/authorized transaction already exists — never charge twice.
            const pendingNow = Date.now();
            if (foundTx.id && foundTx.id !== existingOrder.braintreeTransactionId) {
              await upsertOrderRepo({
                ...existingOrder,
                braintreeTransactionId: foundTx.id,
                updatedAtMs: pendingNow,
              });
            }
            await updateIdempotencyStatusByOrderIdRepo(
              existingOrder.id,
              'PENDING_GATEWAY',
              pendingNow
            );
            res.status(409).json({
              code: 'CHECKOUT_IN_PROGRESS',
              error:
                'A Braintree payment transaction is already pending settlement for this order. Wait a moment and check your order status.',
            });
            return;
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

          if (!saleResult.success || !saleResult.transaction?.id) {
            const cancelNow = Date.now();
            await cancelAtomicOrderRepo({
              orderIdOrNumber: existingOrder.id,
              nextPaymentStatus: 'CANCELLED',
              cancelledBy: 'braintree-gateway',
              cancelReason: 'Payment gateway declined',
              nowMs: cancelNow,
            });
            await updateIdempotencyStatusByOrderIdRepo(
              existingOrder.id,
              'FAILED',
              cancelNow
            );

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

          const saleCheck = verifyBraintreeTransactionAmountAndCurrency(
            saleResult.transaction,
            existingOrder.totalCents,
            existingOrder.currency || 'USD'
          );
          if (!saleCheck.ok) {
            const mismatchNow = Date.now();
            const reversal = await voidOrRefundBraintreeTransaction(
              saleResult.transaction.id,
              gateway
            );
            await cancelAtomicOrderRepo({
              orderIdOrNumber: existingOrder.id,
              nextPaymentStatus: reversal.ok ? 'REFUNDED' : 'CANCELLED',
              cancelledBy: 'braintree-verification',
              cancelReason: saleCheck.reason || 'Transaction amount or currency mismatch',
              ...(reversal.ok && reversal.refundId
                ? { refundReferenceId: reversal.refundId, refundedAtMs: mismatchNow }
                : {}),
              nowMs: mismatchNow,
            });
            await updateIdempotencyStatusByOrderIdRepo(
              existingOrder.id,
              'FAILED',
              mismatchNow
            );
            await appendAuditRepo({
              action: 'BRAINTREE_PAYMENT_DISCREPANCY',
              actorUid: existingOrder.buyerUid,
              actorLabel: isVerifiedCaller
                ? caller?.email || caller?.phoneNumber || caller?.uid || 'member'
                : `Guest (${existingOrder.customerName})`,
              targetId: existingOrder.orderNumber,
              branchId: existingOrder.branchId,
              summary: `Voided/rejected mismatched retry payment (${saleResult.transaction.id}) for ${existingOrder.orderNumber}: ${saleCheck.reason}`,
            });
            res.status(402).json({
              code: 'BRAINTREE_AMOUNT_OR_CURRENCY_MISMATCH',
              error:
                'Payment amount or currency did not match the verified USD order total and was reversed.',
            });
            return;
          }

          const settledAt = Date.now();
          const braintreeTransactionId = saleResult.transaction.id;
          const braintreePaymentInstrument =
            saleResult.transaction.paymentInstrumentType || 'braintree';
          const completedRecord: ServerOrderRecord = {
            ...existingOrder,
            paymentStatus: 'PAID',
            braintreeTransactionId,
            braintreePaymentInstrument,
            paidAtMs: settledAt,
            updatedAtMs: settledAt,
          };
          await upsertOrderRepo(completedRecord);
          await updateIdempotencyStatusByOrderIdRepo(
            completedRecord.id,
            'COMPLETED',
            settledAt
          );
          await appendAuditRepo({
            action: 'BRAINTREE_PAYMENT_SUCCEEDED',
            actorUid: completedRecord.buyerUid,
            actorLabel: isVerifiedCaller
              ? caller?.email || caller?.phoneNumber || caller?.uid || 'member'
              : `Guest (${completedRecord.customerName})`,
            targetId: completedRecord.orderNumber,
            branchId: completedRecord.branchId,
            summary: `PayPal Braintree settled ${completedRecord.orderNumber} on retry`,
          });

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
          const errNow = Date.now();
          await upsertOrderRepo({
            ...existingOrder,
            updatedAtMs: errNow,
          }).catch(() => {});
          await updateIdempotencyStatusByOrderIdRepo(
            existingOrder.id,
            'PENDING_GATEWAY',
            errNow
          ).catch(() => {});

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

      // Brand-new checkout: reserve idempotency lock BEFORE gateway/stock work
      const orderId = generateServerOrderId();
      await upsertIdempotencyRepo({
        key: rawIdempotencyKey,
        route: 'braintree',
        orderId,
        buyerUid,
        email,
        createdAtMs: now,
        updatedAtMs: now,
        status: 'IN_PROGRESS',
      });

      let pendingOrderCommitted = false;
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

        const waitlistEntry =
          callerForExclusive?.isVerified
            ? await findWaitlistByUserIdRepo(callerForExclusive.uid)
            : null;
        const exclusiveCheck = checkExclusiveOrderAccess({
          waitlistEntry,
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

        const reservationLines = pricing.items.map((item) => ({
          productId: item.productId,
          size: item.size,
          ...(item.colorVariantId ? { colorVariantId: item.colorVariantId } : {}),
          quantity: item.quantity,
        }));

        const orderNumber = await generateUniqueOrderNumber();
        const verificationCode = generateServerVerificationCode(new Set());
        const createdAtMs = Date.now();

        const requestedPromoCode = normalizePromoCode(body.promoCode);
        let appliedPromoCode: string | undefined;
        let promoDiscountCents = 0;
        let finalTotalCents = pricing.totalCents;
        if (requestedPromoCode) {
          const promoCheck = evaluatePromoCode(
            await findPromoCode(requestedPromoCode),
            pricing.totalCents
          );
          if (promoCheck.ok === false) {
            res.status(400).json({ code: promoCheck.code, error: promoCheck.error });
            return;
          }
          appliedPromoCode = promoCheck.quote.code;
          promoDiscountCents = promoCheck.quote.discountCents;
          finalTotalCents = promoCheck.quote.finalSubtotalCents;
        }
        const finalTotal = Math.round(finalTotalCents) / 100;
        const promoDiscount = Math.round(promoDiscountCents) / 100;
        const finalAmountUsd = formatCentsAsDecimalString(finalTotalCents);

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
          ...(appliedPromoCode ? { promoCode: appliedPromoCode, promoDiscountCents, promoDiscount } : {}),
          shippingCents: 0,
          driverDeliveryFeeCents: quote.driverDeliveryFeeCents,
          totalCents: finalTotalCents,
          subtotal: pricing.subtotal,
          bundleDiscount: pricing.bundleDiscount,
          shipping: 0,
          deliveryDistanceKm: quote.distanceKm,
          driverDeliveryFee: Math.round(quote.driverDeliveryFeeCents) / 100,
          total: finalTotal,
          currency: 'USD',
          ...(quote.deliveryCoordinates ? { deliveryCoordinates: quote.deliveryCoordinates } : {}),
          ...(exclusiveCheck.exclusiveClaim
            ? { exclusiveClaim: exclusiveCheck.exclusiveClaim }
            : {}),
          items: pricing.items,
          status: 'CONFIRMED',
          createdAtMs,
          updatedAtMs: createdAtMs,
          isGuestOrder: !isVerifiedCaller,
          idempotencyKey: rawIdempotencyKey,
        };

        let rpcOutcome;
        try {
          rpcOutcome = await commitAtomicOrderRepo({
            idempotencyKey: rawIdempotencyKey,
            route: 'braintree',
            idempotencyStatus: 'PENDING_GATEWAY',
            order: pendingRecord,
            lines: reservationLines,
            extraProducts,
            exclusiveClaim: exclusiveCheck.exclusiveClaim ?? null,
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
          if (
            rpcOutcome.code === 'EXCLUSIVE_ACCESS_REQUIRED' ||
            rpcOutcome.code === 'EXCLUSIVE_INVITE_EXPIRED' ||
            rpcOutcome.code === 'EXCLUSIVE_ALLOCATION_EXHAUSTED'
          ) {
            res.status(403).json({
              code: rpcOutcome.code,
              productIds: exclusiveProducts.map((p) => p.id),
              error:
                rpcOutcome.code === 'EXCLUSIVE_INVITE_EXPIRED'
                  ? 'Your exclusive drop invitation has expired.'
                  : rpcOutcome.code === 'EXCLUSIVE_ALLOCATION_EXHAUSTED'
                    ? 'Your Drop 002 allocation quota has been reached.'
                    : 'An active Drop 002 waitlist invitation is required for exclusive items.',
            });
            return;
          }
          res.status(500).json({
            code: 'ORDER_PERSISTENCE_FAILED',
            error: 'Could not reserve stock and commit checkout order.',
          });
          return;
        }

        pendingOrderCommitted = true;

        const nameParts = customerName.split(/\s+/).filter(Boolean);
        const firstName = nameParts[0] || customerName;
        const lastName = nameParts.length > 1 ? nameParts.slice(1).join(' ') : undefined;

        try {
          const saleResult = await gateway.transaction.sale({
            amount: finalAmountUsd,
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

          if (!saleResult.success || !saleResult.transaction?.id) {
            const declineNow = Date.now();
            await cancelAtomicOrderRepo({
              orderIdOrNumber: orderId,
              nextPaymentStatus: 'CANCELLED',
              cancelledBy: 'braintree-gateway',
              cancelReason: 'Payment gateway declined',
              nowMs: declineNow,
            });
            await updateIdempotencyStatusByOrderIdRepo(orderId, 'FAILED', declineNow);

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

          const saleCheck = verifyBraintreeTransactionAmountAndCurrency(
            saleResult.transaction,
            finalTotalCents,
            pendingRecord.currency || 'USD'
          );
          if (!saleCheck.ok) {
            const mismatchNow = Date.now();
            const reversal = await voidOrRefundBraintreeTransaction(
              saleResult.transaction.id,
              gateway
            );
            await cancelAtomicOrderRepo({
              orderIdOrNumber: orderId,
              nextPaymentStatus: reversal.ok ? 'REFUNDED' : 'CANCELLED',
              cancelledBy: 'braintree-verification',
              cancelReason: saleCheck.reason || 'Transaction amount or currency mismatch',
              ...(reversal.ok && reversal.refundId
                ? { refundReferenceId: reversal.refundId, refundedAtMs: mismatchNow }
                : {}),
              nowMs: mismatchNow,
            });
            await updateIdempotencyStatusByOrderIdRepo(orderId, 'FAILED', mismatchNow);
            await appendAuditRepo({
              action: 'BRAINTREE_PAYMENT_DISCREPANCY',
              actorUid: pendingRecord.buyerUid,
              actorLabel: isVerifiedCaller
                ? caller?.email || caller?.phoneNumber || caller?.uid || 'member'
                : `Guest (${customerName})`,
              targetId: pendingRecord.orderNumber,
              branchId: branchInfo.branchId,
              summary: `Reversed/rejected mismatched Braintree payment (${saleResult.transaction.id}) for ${pendingRecord.orderNumber}: ${saleCheck.reason}`,
            });

            res.status(402).json({
              code: 'BRAINTREE_AMOUNT_OR_CURRENCY_MISMATCH',
              error:
                'Payment amount or currency did not match the verified USD order total and was reversed.',
            });
            return;
          }

          if (appliedPromoCode) {
            await incrementPromoUsage(appliedPromoCode);
          }
          const braintreeTransactionId = saleResult.transaction.id;
          const braintreePaymentInstrument =
            saleResult.transaction.paymentInstrumentType || 'braintree';
          const settledAt = Date.now();

          const completedRecord: ServerOrderRecord = {
            ...pendingRecord,
            paymentStatus: 'PAID',
            braintreeTransactionId,
            braintreePaymentInstrument,
            paidAtMs: settledAt,
            updatedAtMs: settledAt,
          };

          await upsertOrderRepo(completedRecord);
          await updateIdempotencyStatusByOrderIdRepo(orderId, 'COMPLETED', settledAt);
          await appendAuditRepo({
            action: 'BRAINTREE_PAYMENT_SUCCEEDED',
            actorUid: completedRecord.buyerUid,
            actorLabel: isVerifiedCaller
              ? caller?.email || caller?.phoneNumber || caller?.uid || 'member'
              : `Guest (${customerName})`,
            targetId: completedRecord.orderNumber,
            branchId: branchInfo.branchId,
            summary: `PayPal Braintree settled ${completedRecord.orderNumber} [${branchInfo.branchName}] ($${completedRecord.total.toFixed(2)} goods${completedRecord.driverDeliveryFee > 0 ? ` · $${completedRecord.driverDeliveryFee.toFixed(2)} driver fee separate` : ''})`,
          });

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
          const errNow = Date.now();
          await upsertOrderRepo({
            ...pendingRecord,
            status: 'CONFIRMED',
            paymentStatus: 'PENDING_BRAINTREE',
            updatedAtMs: errNow,
          }).catch(() => {});
          await updateIdempotencyStatusByOrderIdRepo(
            orderId,
            'PENDING_GATEWAY',
            errNow
          ).catch(() => {});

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
          await deleteInProgressIdempotencyRepo(
            rawIdempotencyKey,
            'braintree',
            orderId
          ).catch(() => {});
        }
      }
    }
  );

  router.post(
    '/payments/braintree/webhook',
    express.urlencoded({ extended: false, limit: '1mb' }),
    async (req, res) => {
      const gateway = resolveGateway();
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
        const webhookTx =
          'transaction' in notification && notification.transaction
            ? notification.transaction
            : undefined;
        const txId =
          webhookTx?.id
            ? webhookTx.id
            : 'dispute' in notification && notification.dispute?.transaction?.id
              ? notification.dispute.transaction.id
              : undefined;
        const txOrderId =
          webhookTx?.orderId
            ? String(webhookTx.orderId)
            : 'dispute' in notification && notification.dispute?.transaction?.orderId
              ? String(notification.dispute.transaction.orderId)
              : undefined;

        if (txId || txOrderId) {
          const prev = await findOrderByBraintreeRefRepo(txId, txOrderId);
          if (prev) {
            const now = Date.now();
            if (kind.includes('dispute_opened') || kind.includes('settlement_declined')) {
              const shouldCancelAndRestock =
                prev.status !== 'CANCELLED' && prev.status !== 'COMPLETED';
              if (shouldCancelAndRestock) {
                await cancelAtomicOrderRepo({
                  orderIdOrNumber: prev.id,
                  nextPaymentStatus: 'CANCELLED',
                  cancelledBy: 'braintree-webhook',
                  cancelReason: `Braintree ${kind}`,
                  nowMs: now,
                });
              } else {
                await upsertOrderRepo({
                  ...prev,
                  ...(txId && !prev.braintreeTransactionId ? { braintreeTransactionId: txId } : {}),
                  paymentStatus: 'CANCELLED',
                  updatedAtMs: now,
                });
              }
              await updateIdempotencyStatusByOrderIdRepo(prev.id, 'FAILED', now);
              await appendAuditRepo({
                action: 'BRAINTREE_WEBHOOK_DISPUTED',
                actorUid: prev.buyerUid,
                actorLabel: 'braintree-webhook',
                targetId: prev.orderNumber,
                branchId: prev.branchId,
                summary: `Braintree webhook (${kind}) flagged ${prev.orderNumber}${shouldCancelAndRestock ? ' (cancelled & restocked)' : ''}`,
              });
            } else if (kind.includes('settled') || kind.includes('disbursed')) {
              if (
                prev.status === 'CANCELLED' ||
                prev.paymentStatus === 'REFUNDED' ||
                prev.paymentStatus === 'CANCELLED'
              ) {
                await appendAuditRepo({
                  action: 'BRAINTREE_WEBHOOK_SETTLED',
                  actorUid: prev.buyerUid,
                  actorLabel: 'braintree-webhook',
                  targetId: prev.orderNumber,
                  branchId: prev.branchId,
                  summary: `Ignored late Braintree (${kind}) settlement for already ${prev.status}/${prev.paymentStatus} order ${prev.orderNumber}`,
                });
              } else {
                const txCheck = verifyBraintreeTransactionAmountAndCurrency(
                  webhookTx,
                  prev.totalCents,
                  prev.currency || 'USD'
                );
                if (!txCheck.ok) {
                  await appendAuditRepo({
                    action: 'BRAINTREE_PAYMENT_DISCREPANCY',
                    actorUid: prev.buyerUid,
                    actorLabel: 'braintree-webhook',
                    targetId: prev.orderNumber,
                    branchId: prev.branchId,
                    summary: `Rejected Braintree webhook (${kind}) settlement for ${prev.orderNumber}: ${txCheck.reason}`,
                  });
                  res.json({ received: true, kind, discrepancy: true });
                  return;
                }

                await upsertOrderRepo({
                  ...prev,
                  ...(txId && !prev.braintreeTransactionId
                    ? { braintreeTransactionId: txId }
                    : {}),
                  paymentStatus: 'PAID',
                  paidAtMs: prev.paidAtMs ?? now,
                  updatedAtMs: now,
                });
                await updateIdempotencyStatusByOrderIdRepo(prev.id, 'COMPLETED', now);
                await appendAuditRepo({
                  action: 'BRAINTREE_WEBHOOK_SETTLED',
                  actorUid: prev.buyerUid,
                  actorLabel: 'braintree-webhook',
                  targetId: prev.orderNumber,
                  branchId: prev.branchId,
                  summary: `Braintree webhook (${kind}) confirmed settlement for ${prev.orderNumber}`,
                });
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
