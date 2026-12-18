import {
  classifyBraintreeTransactionStatus,
  findBraintreeTransactionByOrderNumber,
  getBraintreeGateway,
} from '../payments.ts';
import type { ServerOrderRecord } from '../store.ts';
import {
  appendAuditRepo,
  cancelAtomicOrderRepo,
  listOrdersRepo,
  updateIdempotencyStatusByOrderIdRepo,
  upsertOrderRepo,
} from './repo.ts';

export const UNPAID_ORDER_EXPIRY_MS = 45 * 60 * 1000;

export interface ReconciliationSummary {
  checkedCount: number;
  reconciledPaidCount: number;
  flaggedDiscrepancyCount: number;
  expiredCancelledCount: number;
  details: Array<{
    orderNumber: string;
    gateway: string;
    outcome: 'MATCHED' | 'MARKED_PAID' | 'MARKED_CANCELLED' | 'EXPIRED_CANCELLED' | 'SKIPPED';
  }>;
}

async function cancelAndRestockPendingOrder(
  order: ServerOrderRecord,
  reason: string,
  nowMs: number
): Promise<void> {
  await cancelAtomicOrderRepo({
    orderIdOrNumber: order.id,
    nextPaymentStatus: 'CANCELLED',
    cancelledBy: 'system-reconciler',
    cancelReason: reason,
    nowMs,
  });
  await updateIdempotencyStatusByOrderIdRepo(order.id, 'FAILED', nowMs);
}

export async function runPaymentReconciliation(
  actorUid = 'system-reconciler',
  nowMs = Date.now()
): Promise<ReconciliationSummary> {
  const pendingOrders = await listOrdersRepo({
    excludeCancelled: true,
    paymentStatuses: ['PENDING_BRAINTREE', 'PENDING_PAYMENT'],
  });

  let reconciledPaidCount = 0;
  let flaggedDiscrepancyCount = 0;
  let expiredCancelledCount = 0;
  const details: ReconciliationSummary['details'] = [];

  const btGateway = getBraintreeGateway();

  for (const order of pendingOrders) {
    const isExpired = nowMs - order.createdAtMs >= UNPAID_ORDER_EXPIRY_MS;

    if (order.paymentMethod === 'PAYPAL_BRAINTREE') {
      let resolvedState: 'PAID' | 'CANCELLED' | 'PENDING' = 'PENDING';
      let foundTxId = order.braintreeTransactionId;

      if (btGateway) {
        try {
          const tx = order.braintreeTransactionId
            ? await btGateway.transaction.find(order.braintreeTransactionId)
            : await findBraintreeTransactionByOrderNumber(btGateway, order.orderNumber);

          if (tx) {
            if (!foundTxId && tx.id) {
              foundTxId = tx.id;
            }
            resolvedState = classifyBraintreeTransactionStatus(tx.status);
          }
        } catch (err) {
          console.warn(
            '[reconcile] Braintree transaction lookup failed for',
            order.orderNumber,
            err instanceof Error ? err.message : err
          );
        }
      }

      if (resolvedState === 'PAID') {
        const updatedOrder: ServerOrderRecord = {
          ...order,
          ...(foundTxId ? { braintreeTransactionId: foundTxId } : {}),
          paymentStatus: 'PAID',
          paidAtMs: order.paidAtMs ?? nowMs,
          updatedAtMs: nowMs,
        };
        await upsertOrderRepo(updatedOrder);
        await updateIdempotencyStatusByOrderIdRepo(order.id, 'COMPLETED', nowMs);
        reconciledPaidCount += 1;
        details.push({
          orderNumber: order.orderNumber,
          gateway: 'PAYPAL_BRAINTREE',
          outcome: 'MARKED_PAID',
        });
      } else if (resolvedState === 'CANCELLED') {
        await cancelAndRestockPendingOrder(
          foundTxId ? { ...order, braintreeTransactionId: foundTxId } : order,
          'Braintree transaction declined or voided',
          nowMs
        );
        flaggedDiscrepancyCount += 1;
        details.push({
          orderNumber: order.orderNumber,
          gateway: 'PAYPAL_BRAINTREE',
          outcome: 'MARKED_CANCELLED',
        });
      } else if (isExpired) {
        await cancelAndRestockPendingOrder(
          order,
          'Unpaid Braintree checkout expired after 45 minutes',
          nowMs
        );
        expiredCancelledCount += 1;
        flaggedDiscrepancyCount += 1;
        details.push({
          orderNumber: order.orderNumber,
          gateway: 'PAYPAL_BRAINTREE',
          outcome: 'EXPIRED_CANCELLED',
        });
      } else {
        details.push({
          orderNumber: order.orderNumber,
          gateway: 'PAYPAL_BRAINTREE',
          outcome: 'SKIPPED',
        });
      }
      continue;
    }

    if (isExpired) {
      await cancelAndRestockPendingOrder(
        order,
        'Unpaid checkout expired after 45 minutes',
        nowMs
      );
      expiredCancelledCount += 1;
      flaggedDiscrepancyCount += 1;
      details.push({
        orderNumber: order.orderNumber,
        gateway: order.paymentMethod,
        outcome: 'EXPIRED_CANCELLED',
      });
    }
  }

  if (reconciledPaidCount > 0 || flaggedDiscrepancyCount > 0 || expiredCancelledCount > 0) {
    await appendAuditRepo({
      action: 'RECONCILIATION_RUN',
      actorUid,
      actorLabel: actorUid,
      targetId: 'reconciliation',
      summary: `Reconciled ${reconciledPaidCount} settled order(s), cancelled & restocked ${flaggedDiscrepancyCount} declined/expired order(s)`,
    });
  }

  return {
    checkedCount: pendingOrders.length,
    reconciledPaidCount,
    flaggedDiscrepancyCount,
    expiredCancelledCount,
    details,
  };
}
