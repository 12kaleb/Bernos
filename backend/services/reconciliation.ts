import type braintree from 'braintree';
import {
  classifyBraintreeTransactionStatus,
  findBraintreeTransactionByOrderNumber,
  getBraintreeGateway,
  verifyBraintreeTransactionAmountAndCurrency,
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
    outcome:
      | 'MATCHED'
      | 'MARKED_PAID'
      | 'MARKED_CANCELLED'
      | 'EXPIRED_CANCELLED'
      | 'SKIPPED'
      | 'DISCREPANCY';
    reason?: string;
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
  nowMs = Date.now(),
  options?: { gateway?: braintree.BraintreeGateway | null }
): Promise<ReconciliationSummary> {
  const pendingOrders = await listOrdersRepo({
    excludeCancelled: true,
    paymentStatuses: ['PENDING_BRAINTREE', 'PENDING_PAYMENT'],
  });

  let reconciledPaidCount = 0;
  let flaggedDiscrepancyCount = 0;
  let expiredCancelledCount = 0;
  const details: ReconciliationSummary['details'] = [];

  const btGateway =
    options && 'gateway' in options ? (options.gateway ?? null) : getBraintreeGateway();

  for (const order of pendingOrders) {
    const isExpired = nowMs - order.createdAtMs >= UNPAID_ORDER_EXPIRY_MS;

    if (order.paymentMethod === 'PAYPAL_BRAINTREE') {
      let resolvedState: 'PAID' | 'CANCELLED' | 'PENDING' = 'PENDING';
      let foundTxId = order.braintreeTransactionId;
      let resolvedTx: braintree.Transaction | null = null;
      let gatewayLookupFailed = false;
      let gatewayVerifiedNoTransaction = false;

      if (btGateway) {
        try {
          const tx = order.braintreeTransactionId
            ? await btGateway.transaction.find(order.braintreeTransactionId)
            : await findBraintreeTransactionByOrderNumber(btGateway, order.orderNumber);

          if (tx) {
            resolvedTx = tx;
            if (!foundTxId && tx.id) {
              foundTxId = tx.id;
            }
            resolvedState = classifyBraintreeTransactionStatus(tx.status);
          } else {
            gatewayVerifiedNoTransaction = true;
          }
        } catch (err) {
          gatewayLookupFailed = true;
          console.warn(
            '[reconcile] Braintree transaction lookup failed for',
            order.orderNumber,
            err instanceof Error ? err.message : err
          );
        }
      }

      if (resolvedState === 'PAID') {
        const txCheck = verifyBraintreeTransactionAmountAndCurrency(
          resolvedTx,
          order.totalCents,
          order.currency || 'USD'
        );
        if (!txCheck.ok) {
          flaggedDiscrepancyCount += 1;
          await appendAuditRepo({
            action: 'BRAINTREE_PAYMENT_DISCREPANCY',
            actorUid,
            actorLabel: actorUid,
            targetId: order.orderNumber,
            branchId: order.branchId,
            summary: `Reconciliation flagged ${order.orderNumber} without marking PAID: ${txCheck.reason}`,
          });
          details.push({
            orderNumber: order.orderNumber,
            gateway: 'PAYPAL_BRAINTREE',
            outcome: 'DISCREPANCY',
            reason: txCheck.reason,
          });
          continue;
        }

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
      } else if (resolvedTx) {
        // Active in-progress gateway transaction (e.g., authorized / settlement_pending):
        // Never expire-cancel blindly; link tx ID if newly discovered and wait for settlement.
        if (foundTxId && foundTxId !== order.braintreeTransactionId) {
          await upsertOrderRepo({
            ...order,
            braintreeTransactionId: foundTxId,
            updatedAtMs: nowMs,
          });
        }
        details.push({
          orderNumber: order.orderNumber,
          gateway: 'PAYPAL_BRAINTREE',
          outcome: 'SKIPPED',
          reason: `Gateway transaction ${foundTxId || ''} is still ${String(resolvedTx.status || 'pending')}`,
        });
      } else if (isExpired && btGateway && !gatewayLookupFailed && gatewayVerifiedNoTransaction) {
        // Only expire & restock when the gateway confirmed cleanly that no transaction exists.
        await cancelAndRestockPendingOrder(
          order,
          'Unpaid Braintree checkout expired after 45 minutes (confirmed absent at gateway)',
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
          ...(isExpired && !btGateway
            ? { reason: 'Braintree gateway unavailable; skipped expiry cancellation' }
            : isExpired && gatewayLookupFailed
              ? { reason: 'Braintree lookup failed; skipped expiry cancellation' }
              : {}),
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
      summary: `Reconciled ${reconciledPaidCount} settled order(s), flagged/cancelled ${flaggedDiscrepancyCount} order(s)`,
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
