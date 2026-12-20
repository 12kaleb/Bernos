import { Router, type RequestHandler } from 'express';
import { ALL_CLOTHES, type ProductItem } from '../../shared/catalog.ts';
import type { AuthenticatedRequest } from '../middleware/auth.ts';
import { computeAuthoritativeCartPricing } from '../payments.ts';
import { computeAdminAnalytics, normalizeAnalyticsDays } from '../services/analytics.ts';
import {
  sendOrderConfirmationEmail,
  sendOrderStatusUpdateEmail,
} from '../services/email.ts';
import {
  checkExclusiveOrderAccess,
  findExclusiveProductsInOrder,
} from '../services/exclusive.ts';
import {
  evaluatePromoCode,
  findPromoCode,
  incrementPromoUsage,
  listReturnRequests,
  normalizePromoCode,
  notifyPendingRestockAlertsForStockChange,
} from '../services/commerce.ts';
import {
  buildPublicOrderView,
  buildRedactedIdempotentOrderView,
  canCallerViewIdempotentOrder,
  cancelAndRefundOrder,
  canTransitionOrderStatus,
  checkGuestCodAbuseLimits,
  CUSTOMER_CANCELLABLE_STATUSES,
  extractRequiredIdempotencyKey,
  generateServerOrderId,
  generateServerOrderNumber,
  generateServerVerificationCode,
  resolveServerDeliveryQuote,
} from '../services/orderRules.ts';
import { runPaymentReconciliation } from '../services/reconciliation.ts';
import {
  appendAuditRepo,
  commitAtomicOrderRepo,
  deleteInProgressIdempotencyRepo,
  findIdempotencyRepo,
  findOrderByIdempotencyKeyRepo,
  findOrderByIdOrNumberRepo,
  findOrderByNumberCaseInsensitiveRepo,
  findOrderByVerificationOrNumberRepo,
  findWaitlistByUserIdRepo,
  getAllProductStockSnapshotRepo,
  listAuditLogsRepo,
  listClothesRepo,
  listOpenCodOrdersRepo,
  listOrdersRepo,
  resolveBranchInfoRepo,
  updateProductStockLevelRepo,
  upsertIdempotencyRepo,
  upsertOrderRepo,
} from '../services/repo.ts';
import { parseClothRowToProductItem } from '../services/supabaseStore.ts';
import { getCallerBranchId, orderBelongsToBranch, sanitizeBranchId } from '../services/shops.ts';
import {
  resolveExtraCatalogProducts,
  resolvePublicOrigin,
  sanitizeShortText,
} from '../services/utils.ts';
import {
  DEFAULT_BACKEND_SHOP_ID,
  formatOrdersToCsv,
  isValidOrderStatusValue,
  type ServerOrderRecord,
  type ServerOrderStatus,
} from '../store.ts';

async function generateUniqueOrderNumber(): Promise<string> {
  for (let i = 0; i < 4; i++) {
    const candidate = generateServerOrderNumber(new Set());
    const collision = await findOrderByNumberCaseInsensitiveRepo(candidate);
    if (!collision) return candidate;
  }
  return generateServerOrderNumber(new Set());
}

export function createOrdersRouter(params: {
  auth: ReturnType<typeof import('../middleware/auth.ts').createAuthMiddleware>;
  orderTrackLimiter: RequestHandler;
  guestOrderLimiter: RequestHandler;
  disableEmailSend?: boolean;
}) {
  const { auth, orderTrackLimiter, guestOrderLimiter, disableEmailSend } = params;
  const router = Router();

  router.get('/catalog/stock', async (_req, res) => {
    const stock = await getAllProductStockSnapshotRepo();
    res.json({ stock });
  });

  router.patch(
    '/catalog/stock/:productId',
    auth.requireTeamAuth,
    async (req: AuthenticatedRequest, res) => {
      const caller = req.caller!;
      const productId = sanitizeShortText(req.params.productId, 80);
      if (!/^[a-zA-Z0-9_-]+$/.test(productId)) {
        res.status(400).json({ error: 'Invalid product ID.' });
        return;
      }

      const snapshot = await getAllProductStockSnapshotRepo();
      const previousEntry = snapshot[productId] ?? null;

      const rawStock = req.body?.stock;
      const rawSizeStock = req.body?.sizeStock;
      const updated = await updateProductStockLevelRepo(productId, {
        stock: typeof rawStock === 'number' ? rawStock : undefined,
        sizeStock:
          rawSizeStock && typeof rawSizeStock === 'object' && !Array.isArray(rawSizeStock)
            ? (rawSizeStock as Record<string, number>)
            : undefined,
      });

      const notifyResult = await notifyPendingRestockAlertsForStockChange({
        productId,
        previous: previousEntry,
        next: updated,
        originUrl: resolvePublicOrigin(req),
        disableEmailSend,
      }).catch(() => ({ claimedCount: 0, sentCount: 0, restockedSizes: [] }));

      await appendAuditRepo({
        action: 'STOCK_UPDATED',
        actorUid: caller.uid,
        actorLabel: caller.email || caller.uid,
        targetId: productId,
        branchId: caller.isRootAdmin ? undefined : getCallerBranchId(caller),
        summary: `Updated inventory stock for ${productId} -> ${updated.stock} unit(s)`,
      });

      if (notifyResult.claimedCount > 0) {
        await appendAuditRepo({
          action: 'RESTOCK_ALERT_NOTIFIED',
          actorUid: caller.uid,
          actorLabel: caller.email || caller.uid,
          targetId: productId,
          branchId: caller.isRootAdmin ? undefined : getCallerBranchId(caller),
          summary: `Triggered ${notifyResult.claimedCount} restock alert(s) (${notifyResult.sentCount} emailed) for ${productId}`,
        }).catch(() => {});
      }

      res.json({ productId, entry: updated, restockAlertsTriggered: notifyResult.claimedCount });
    }
  );

  router.post(
    '/orders',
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
      const fulfillmentType = body.fulfillmentType === 'PICKUP' ? 'PICKUP' : 'DELIVERY';

      if (fulfillmentType === 'PICKUP') {
        res.status(400).json({
          error:
            'Studio pick-up orders must be paid online via PayPal Braintree. Pay at the shop is not available.',
        });
        return;
      }

      if (
        body.paymentMethod === 'PAYPAL_BRAINTREE' ||
        body.paymentStatus === 'PAID'
      ) {
        res.status(400).json({
          error:
            'Online paid orders must settle through /api/payments/braintree/checkout.',
        });
        return;
      }

      const rawItems: unknown[] = Array.isArray(body.items) ? body.items : [];
      if (
        customerName.length < 2 ||
        !email.includes('@') ||
        shippingAddress.length < 5 ||
        rawItems.length === 0
      ) {
        res.status(400).json({ error: 'Incomplete checkout payload.' });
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

      const existingIdemp = await findIdempotencyRepo(rawIdempotencyKey, 'cod');
      if (existingIdemp?.status === 'IN_PROGRESS') {
        res.status(409).json({
          code: 'CHECKOUT_IN_PROGRESS',
          error: 'Order submission is already in progress for this Idempotency-Key.',
        });
        return;
      }

      const dupOrder = existingIdemp
        ? await findOrderByIdOrNumberRepo(existingIdemp.orderId)
        : await findOrderByIdempotencyKeyRepo(rawIdempotencyKey);
      if (dupOrder) {
        const canView = canCallerViewIdempotentOrder(dupOrder, req.caller, email);
        res.status(409).json({
          code: 'DUPLICATE_ORDER_SUBMISSION',
          error: 'Duplicate order submission detected for this Idempotency-Key.',
          ...(canView ? { order: buildRedactedIdempotentOrderView(dupOrder) } : {}),
        });
        return;
      }

      if (typeof body.id === 'string' && body.id.trim()) {
        const collision = await findOrderByIdOrNumberRepo(body.id.trim());
        if (collision) {
          res.status(409).json({ error: 'Order ID already exists.' });
          return;
        }
      }

      const caller = req.caller;
      const isVerifiedCaller = Boolean(caller?.isVerified);
      const buyerUid = isVerifiedCaller && caller ? caller.uid : 'guest-web';

      if (!isVerifiedCaller) {
        const openCodOrders = await listOpenCodOrdersRepo();
        const abuseCheck = checkGuestCodAbuseLimits(
          openCodOrders,
          customerPhone,
          shippingAddress
        );
        if (abuseCheck.allowed === false) {
          res.status(429).json({ error: abuseCheck.error });
          return;
        }
      }

      const lockCreatedAt = Date.now();
      const orderId = generateServerOrderId();
      await upsertIdempotencyRepo({
        key: rawIdempotencyKey,
        route: 'cod',
        orderId,
        buyerUid,
        email,
        createdAtMs: lockCreatedAt,
        updatedAtMs: lockCreatedAt,
        status: 'IN_PROGRESS',
      });

      let orderCommitted = false;
      try {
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
                  : 'Could not verify cart pricing.',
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

        const now = Date.now();
        const initialStatus: ServerOrderStatus = isVerifiedCaller
          ? 'CONFIRMED'
          : 'AWAITING_STAFF_CONFIRMATION';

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

        const record: ServerOrderRecord = {
          id: orderId,
          orderNumber,
          buyerUid,
          buyerAuthProvider: isVerifiedCaller && caller ? caller.provider : 'guest',
          customerName,
          email,
          ...(customerPhone ? { customerPhone } : {}),
          shippingAddress,
          ...(deliveryNote ? { deliveryNote } : {}),
          fulfillmentType: 'DELIVERY',
          paymentMethod: 'PAY_CARRIER_AT_ARRIVAL',
          paymentStatus: 'UNPAID_ON_ARRIVAL',
          paymentGateway: 'COD',
          branchId: branchInfo.branchId,
          branchName: branchInfo.branchName,
          verificationCode,
          phoneConfirmed: isVerifiedCaller && Boolean(caller?.phoneNumber),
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
          status: initialStatus,
          createdAtMs: now,
          updatedAtMs: now,
          isGuestOrder: !isVerifiedCaller,
          idempotencyKey: rawIdempotencyKey,
        };

        let rpcOutcome;
        try {
          rpcOutcome = await commitAtomicOrderRepo({
            idempotencyKey: rawIdempotencyKey,
            route: 'cod',
            idempotencyStatus: 'COMPLETED',
            order: record,
            lines: reservationLines,
            extraProducts,
            exclusiveClaim: exclusiveCheck.exclusiveClaim ?? null,
            auditEntry: {
              action: 'ORDER_CREATED',
              actorUid: record.buyerUid,
              actorLabel: isVerifiedCaller
                ? caller?.email || caller?.phoneNumber || caller?.uid || 'member'
                : `Guest (${customerName})`,
              targetId: record.orderNumber,
              branchId: branchInfo.branchId,
              summary: `${record.orderNumber} · [${branchInfo.branchName}] · ${record.fulfillmentType} · ${record.status} · Goods $${record.total.toFixed(2)}${record.driverDeliveryFee > 0 ? ` + Driver $${record.driverDeliveryFee.toFixed(2)}` : ''}`,
            },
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
              code: 'DUPLICATE_ORDER_SUBMISSION',
              error: 'Duplicate order submission detected for this Idempotency-Key.',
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
            error: 'Could not commit order to PostgreSQL.',
          });
          return;
        }

        orderCommitted = true;
        if (appliedPromoCode) {
          await incrementPromoUsage(appliedPromoCode);
        }

        void sendOrderConfirmationEmail({
          order: record,
          originUrl: resolvePublicOrigin(req),
          disableEmailSend,
        });

        res.status(201).json({ order: record });
      } finally {
        if (!orderCommitted) {
          await deleteInProgressIdempotencyRepo(rawIdempotencyKey, 'cod', orderId).catch(() => {});
        }
      }
    }
  );

  router.get('/orders/track', orderTrackLimiter, async (req, res) => {
    const orderNumber = sanitizeShortText(req.query.orderNumber, 32).toUpperCase();
    const code = sanitizeShortText(req.query.code, 24)
      .toUpperCase()
      .replace(/[^A-Z0-9-]/g, '');

    if (!orderNumber || !code) {
      res.status(400).json({
        error: 'Enter both your Order # (e.g. BRN-XXXXXX) and Verification Code.',
      });
      return;
    }

    const matched = await findOrderByNumberCaseInsensitiveRepo(orderNumber);
    if (!matched || matched.verificationCode.toUpperCase() !== code) {
      res.status(404).json({
        error: 'No order matched that Order # and Verification Code combination.',
      });
      return;
    }

    res.json({ order: buildPublicOrderView(matched) });
  });

  router.get('/orders/mine', auth.requireVerifiedAuth, async (req: AuthenticatedRequest, res) => {
    const uid = req.caller?.uid;
    const owned = uid ? await listOrdersRepo({ buyerUid: uid }) : [];
    res.json({ orders: owned });
  });

  router.post(
    '/orders/:id/cancel',
    auth.requireVerifiedAuth,
    async (req: AuthenticatedRequest, res) => {
      const orderId = sanitizeShortText(req.params.id, 100);
      const reason = sanitizeShortText(req.body?.reason, 200) || 'Cancelled by request';
      const caller = req.caller!;
      const target = await findOrderByIdOrNumberRepo(orderId);
      if (!target) {
        res.status(404).json({ error: 'Order record not found on server.' });
        return;
      }

      const isOwner = target.buyerUid === caller.uid;
      if (!caller.isAdminManager && !isOwner) {
        res.status(403).json({
          error: 'Only the order owner or an Admin can cancel & restock this order.',
        });
        return;
      }
      if (
        !isOwner &&
        !caller.isRootAdmin &&
        !orderBelongsToBranch(target, getCallerBranchId(caller))
      ) {
        res.status(403).json({
          error: 'Branch Admins can only cancel orders belonging to their assigned branch.',
        });
        return;
      }
      if (target.status === 'CANCELLED') {
        res.json({ order: target, alreadyCancelled: true });
        return;
      }
      if (target.status === 'COMPLETED' && !caller.isAdminManager) {
        res.status(400).json({ error: 'Completed orders can only be cancelled by an admin.' });
        return;
      }
      if (!caller.isAdminManager && !CUSTOMER_CANCELLABLE_STATUSES.has(target.status)) {
        res.status(409).json({
          code: 'ORDER_CANNOT_BE_CANCELLED_AT_STAGE',
          error:
            'Order is already ready for pickup or out for delivery and can no longer be cancelled online. Contact studio support.',
        });
        return;
      }

      const outcome = await cancelAndRefundOrder({
        orderIdOrNumber: target.id,
        targetOrder: target,
        actorUid: caller.uid,
        actorLabel: caller.email || caller.phoneNumber || caller.uid,
        reason,
      });
      if (outcome.ok === false) {
        res.status(outcome.status).json({ code: outcome.code, error: outcome.error });
        return;
      }

      res.json({
        order: outcome.order,
        restoredUnits: outcome.restoredUnits,
        ...(outcome.alreadyCancelled ? { alreadyCancelled: true } : {}),
      });
    }
  );

  router.get('/team/orders/lookup', auth.requireTeamAuth, async (req: AuthenticatedRequest, res) => {
    const caller = req.caller!;
    const rawCode = sanitizeShortText(req.query.code, 32)
      .toUpperCase()
      .replace(/[^A-Z0-9-]/g, '');

    if (!rawCode || rawCode.length < 4) {
      res.status(400).json({ error: 'Enter a valid order verification code or order number.' });
      return;
    }

    const bare = rawCode.replace(/^BRN-/, '');
    const prefixed = rawCode.startsWith('BRN-') ? rawCode : `BRN-${bare}`;

    const matched = await findOrderByVerificationOrNumberRepo(rawCode, prefixed);
    if (!matched) {
      res.status(404).json({ error: 'No order matched that verification code.' });
      return;
    }

    if (!caller.isRootAdmin && !orderBelongsToBranch(matched, getCallerBranchId(caller))) {
      res.status(403).json({
        error: `Order #${matched.orderNumber} belongs to ${matched.branchName || matched.branchId || 'another branch'}. Cross-branch verification requires Root Admin.`,
      });
      return;
    }

    res.json({ order: matched });
  });

  router.get('/admin/orders', auth.requireAdminAuth, async (req: AuthenticatedRequest, res) => {
    const caller = req.caller!;
    const requestedBranch = sanitizeBranchId(req.query.branchId);
    const targetBranch = caller.isRootAdmin
      ? requestedBranch && requestedBranch !== 'all'
        ? requestedBranch
        : ''
      : getCallerBranchId(caller);

    const orders = await listOrdersRepo(targetBranch ? { branchId: targetBranch } : undefined);
    res.json({ orders });
  });

  router.patch(
    '/admin/orders/:id/status',
    auth.requireTeamAuth,
    async (req: AuthenticatedRequest, res) => {
      const caller = req.caller!;
      const id = sanitizeShortText(req.params.id, 100);
      const nextStatus = req.body?.status;
      if (!isValidOrderStatusValue(nextStatus)) {
        res.status(400).json({ error: 'Invalid order status value.' });
        return;
      }

      const prev = await findOrderByIdOrNumberRepo(id);
      if (!prev) {
        res.status(404).json({ error: 'Order not found on custom backend.' });
        return;
      }
      if (!caller.isRootAdmin && !orderBelongsToBranch(prev, getCallerBranchId(caller))) {
        res.status(403).json({
          error: 'Cannot update orders belonging to another branch studio.',
        });
        return;
      }

      const transition = canTransitionOrderStatus({
        fromStatus: prev.status,
        toStatus: nextStatus,
        fulfillmentType: prev.fulfillmentType,
        paymentStatus: prev.paymentStatus,
        isAdminManager: caller.isAdminManager,
      });

      if (!transition.allowed) {
        res
          .status(
            prev.status === 'COMPLETED' ||
              prev.status === 'CANCELLED' ||
              nextStatus === 'CANCELLED'
              ? 403
              : 400
          )
          .json({
            error: transition.reason || 'Invalid order status transition.',
          });
        return;
      }

      if (nextStatus === 'CANCELLED') {
        const reason =
          sanitizeShortText(req.body?.reason, 200) || `Cancelled from ${prev.status} by Admin`;
        const outcome = await cancelAndRefundOrder({
          orderIdOrNumber: prev.id,
          targetOrder: prev,
          actorUid: caller.uid,
          actorLabel: caller.email || caller.uid,
          reason,
          auditPrefix: `Moved ${prev.status} -> CANCELLED:`,
        });
        if (outcome.ok === false) {
          res.status(outcome.status).json({ code: outcome.code, error: outcome.error });
          return;
        }
        const emailOutcome = await sendOrderStatusUpdateEmail({
          order: outcome.order,
          originUrl: resolvePublicOrigin(req),
          disableEmailSend,
        }).catch(() => ({ sent: false }));
        if (emailOutcome.sent) {
          await appendAuditRepo({
            action: 'ORDER_STATUS_EMAIL_SENT',
            actorUid: caller.uid,
            actorLabel: caller.email || caller.uid,
            targetId: outcome.order.orderNumber,
            branchId: outcome.order.branchId || DEFAULT_BACKEND_SHOP_ID,
            summary: `Sent CANCELLED email to ${outcome.order.email}`,
          }).catch(() => {});
        }
        res.json({ order: outcome.order, restoredUnits: outcome.restoredUnits });
        return;
      }

      const updated: ServerOrderRecord = {
        ...prev,
        status: nextStatus,
        updatedAtMs: Date.now(),
      };
      await upsertOrderRepo(updated);
      await appendAuditRepo({
        action: 'ORDER_STATUS_UPDATED',
        actorUid: caller.uid,
        actorLabel: caller.email || caller.uid,
        targetId: updated.orderNumber,
        branchId: updated.branchId || DEFAULT_BACKEND_SHOP_ID,
        summary: `${updated.orderNumber} moved ${prev.status} -> ${nextStatus}`,
      });
      const emailOutcome = await sendOrderStatusUpdateEmail({
        order: updated,
        originUrl: resolvePublicOrigin(req),
        disableEmailSend,
      }).catch(() => ({ sent: false }));
      if (emailOutcome.sent) {
        await appendAuditRepo({
          action: 'ORDER_STATUS_EMAIL_SENT',
          actorUid: caller.uid,
          actorLabel: caller.email || caller.uid,
          targetId: updated.orderNumber,
          branchId: updated.branchId || DEFAULT_BACKEND_SHOP_ID,
          summary: `Sent ${nextStatus} email to ${updated.email}`,
        }).catch(() => {});
      }
      res.json({ order: updated, statusEmailSent: emailOutcome.sent });
    }
  );

  router.get('/admin/driver-dispatch', auth.requireTeamAuth, async (req: AuthenticatedRequest, res) => {
    const caller = req.caller!;
    const requestedBranch = sanitizeBranchId(req.query.branchId);
    const targetBranch = caller.isRootAdmin
      ? requestedBranch && requestedBranch !== 'all'
        ? requestedBranch
        : ''
      : getCallerBranchId(caller);

    const deliveries = await listOrdersRepo({
      fulfillmentType: 'DELIVERY',
      excludeCancelled: true,
      ...(targetBranch ? { branchId: targetBranch } : {}),
    });
    const activeQueue = deliveries.filter((order) => order.status !== 'COMPLETED');
    const completedDeliveries = deliveries.filter((order) => order.status === 'COMPLETED');
    const totalDriverFeesActive = activeQueue.reduce(
      (sum, item) => sum + (item.driverDeliveryFee || 0),
      0
    );
    const totalGoodsDueActive = activeQueue.reduce(
      (sum, item) => (item.paymentStatus === 'PAID' ? sum : sum + item.total),
      0
    );

    res.json({
      activeQueue,
      completedCount: completedDeliveries.length,
      totalDriverFeesActive: Math.round(totalDriverFeesActive * 100) / 100,
      totalGoodsDueActive: Math.round(totalGoodsDueActive * 100) / 100,
    });
  });

  router.post(
    '/admin/driver-dispatch/:orderId/handoff',
    auth.requireTeamAuth,
    async (req: AuthenticatedRequest, res) => {
      const caller = req.caller!;
      const orderId = sanitizeShortText(req.params.orderId, 100);
      const verificationCode = sanitizeShortText(req.body?.verificationCode, 24)
        .toUpperCase()
        .replace(/[^A-Z0-9-]/g, '');

      const order = await findOrderByIdOrNumberRepo(orderId);
      if (!order) {
        res.status(404).json({ error: 'Delivery order not found.' });
        return;
      }
      if (!caller.isRootAdmin && !orderBelongsToBranch(order, getCallerBranchId(caller))) {
        res.status(403).json({
          error: 'Cannot settle dispatch handoffs belonging to another branch studio.',
        });
        return;
      }
      if (order.fulfillmentType !== 'DELIVERY') {
        res.status(400).json({
          code: 'NOT_DELIVERY_ORDER',
          error: 'Courier handoff is only valid for delivery orders.',
        });
        return;
      }
      if (order.status === 'CANCELLED' || order.status === 'COMPLETED') {
        res.status(409).json({
          code: 'ORDER_FINALIZED',
          error:
            order.status === 'CANCELLED'
              ? 'Cancelled orders cannot be handed off.'
              : 'This delivery order has already been completed.',
        });
        return;
      }
      if (!verificationCode) {
        res.status(400).json({
          code: 'VERIFICATION_CODE_REQUIRED',
          error: `Verification code is required to complete courier handoff for ${order.orderNumber}.`,
        });
        return;
      }
      if (order.verificationCode.toUpperCase() !== verificationCode) {
        res.status(400).json({
          code: 'VERIFICATION_CODE_MISMATCH',
          error: `Verification code mismatch for ${order.orderNumber}.`,
        });
        return;
      }
      if (
        order.paymentMethod === 'PAYPAL_BRAINTREE' &&
        order.paymentStatus !== 'PAID'
      ) {
        res.status(409).json({
          code: 'ONLINE_PAYMENT_UNSETTLED',
          error: `Online payment (${order.paymentMethod}) has not settled yet (${order.paymentStatus}).`,
        });
        return;
      }

      const transition = canTransitionOrderStatus({
        fromStatus: order.status,
        toStatus: 'COMPLETED',
        fulfillmentType: order.fulfillmentType,
        paymentStatus: order.paymentStatus,
        isAdminManager: caller.isAdminManager,
      });
      if (!transition.allowed) {
        res.status(400).json({
          code: 'INVALID_HANDOFF_STAGE',
          error:
            transition.reason ||
            'Mark the order Out for Delivery or Shipped before completing courier handoff.',
        });
        return;
      }

      const now = Date.now();
      const settled: ServerOrderRecord = {
        ...order,
        paymentStatus:
          order.paymentMethod === 'PAY_CARRIER_AT_ARRIVAL' ||
          order.paymentMethod === 'PAY_AT_PICKUP'
            ? 'PAID'
            : order.paymentStatus,
        paidAtMs:
          order.paymentMethod === 'PAY_CARRIER_AT_ARRIVAL' ||
          order.paymentMethod === 'PAY_AT_PICKUP'
            ? (order.paidAtMs ?? now)
            : order.paidAtMs,
        status: 'COMPLETED',
        updatedAtMs: now,
        handoffSettledAtMs: now,
        handoffSettledBy: caller.email || caller.uid || 'team',
      };
      await upsertOrderRepo(settled);
      await appendAuditRepo({
        action: 'DRIVER_HANDOFF_SETTLED',
        actorUid: caller.uid,
        actorLabel: caller.email || caller.uid,
        targetId: settled.orderNumber,
        branchId: settled.branchId || DEFAULT_BACKEND_SHOP_ID,
        summary: `Courier handoff settled ${settled.orderNumber} (${settled.paymentMethod === 'PAYPAL_BRAINTREE' ? 'Goods pre-paid' : `Goods $${settled.total.toFixed(2)}`} + Driver $${settled.driverDeliveryFee.toFixed(2)})`,
      });
      res.json({ order: settled });
    }
  );

  router.get('/admin/audit-logs', auth.requireAdminAuth, async (req: AuthenticatedRequest, res) => {
    const caller = req.caller!;
    const requestedBranch = sanitizeBranchId(req.query.branchId);
    const targetBranch = caller.isRootAdmin
      ? requestedBranch && requestedBranch !== 'all'
        ? requestedBranch
        : ''
      : getCallerBranchId(caller);

    const logs = await listAuditLogsRepo(targetBranch || undefined, 150);
    res.json({ logs });
  });

  router.get('/admin/export/orders.csv', auth.requireAdminAuth, async (req: AuthenticatedRequest, res) => {
    const caller = req.caller!;
    const requestedBranch = sanitizeBranchId(req.query.branchId);
    const targetBranch = caller.isRootAdmin
      ? requestedBranch && requestedBranch !== 'all'
        ? requestedBranch
        : ''
      : getCallerBranchId(caller);

    const orders = await listOrdersRepo(targetBranch ? { branchId: targetBranch } : undefined);

    await appendAuditRepo({
      action: 'ORDERS_CSV_EXPORTED',
      actorUid: caller.uid,
      actorLabel: caller.email || caller.uid,
      targetId: targetBranch || 'ALL',
      branchId: caller.isRootAdmin ? targetBranch || undefined : getCallerBranchId(caller),
      summary: `Exported ${orders.length} order record(s) to CSV (verification codes redacted)`,
    });

    const csv = formatOrdersToCsv(orders);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="bernos-orders-${new Date().toISOString().slice(0, 10)}.csv"`
    );
    res.send(csv);
  });

  router.get('/admin/analytics', auth.requireAdminAuth, async (req: AuthenticatedRequest, res) => {
    const caller = req.caller!;
    const requestedBranch = sanitizeBranchId(req.query.branchId);
    const targetBranch = caller.isRootAdmin
      ? requestedBranch && requestedBranch !== 'all'
        ? requestedBranch
        : ''
      : getCallerBranchId(caller);
    const days = normalizeAnalyticsDays(req.query.days);

    const [orders, stockSnapshot, clothRows, returns] = await Promise.all([
      listOrdersRepo(targetBranch ? { branchId: targetBranch } : undefined),
      getAllProductStockSnapshotRepo(),
      listClothesRepo(),
      listReturnRequests(targetBranch || undefined),
    ]);

    const extraProducts = clothRows
      .map(parseClothRowToProductItem)
      .filter((p): p is ProductItem => p !== null);
    const products = [...ALL_CLOTHES, ...extraProducts];
    const summary = computeAdminAnalytics({
      orders,
      stockSnapshot,
      products,
      returns,
      branchFilter: targetBranch || undefined,
      days,
    });
    res.json({ analytics: summary });
  });

  router.post(
    '/admin/reconcile',
    auth.requireAdminAuth,
    async (req: AuthenticatedRequest, res) => {
      const summary = await runPaymentReconciliation(req.caller!.email || req.caller!.uid);
      res.json(summary);
    }
  );

  return router;
}
