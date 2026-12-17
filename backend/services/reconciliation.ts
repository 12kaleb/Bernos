import {
  classifyBraintreeTransactionStatus,
  findBraintreeTransactionByOrderNumber,
  getBraintreeGateway,
} from '../payments.ts';
import { restoreStockForLines } from './stock.ts';
import {
  appendAuditLog,
  loadBackendState,
  saveBackendStateStrictly,
  type BackendDatabaseState,
  type ServerOrderRecord,
} from '../store.ts';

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

function markIdempotencyStatusForOrder(
  state: BackendDatabaseState,
  orderId: string,
  status: 'COMPLETED' | 'FAILED',
  nowMs: number
): void {
  for (const idRec of state.idempotencyRecords) {
    if (idRec.orderId === orderId) {
      idRec.status = status;
      idRec.updatedAtMs = nowMs;
    }
  }
}

function cancelAndRestockPendingOrder(
  state: BackendDatabaseState,
  order: ServerOrderRecord,
  reason: string,
  nowMs: number
): void {
  if (order.status !== 'CANCELLED') {
    restoreStockForLines(
      state,
      order.items.map((item) => ({
        productId: item.productId,
        size: item.size,
        quantity: item.quantity,
      }))
    );
  }
  order.status = 'CANCELLED';
  order.paymentStatus = 'CANCELLED';
  order.cancelledAtMs = nowMs;
  order.cancelledBy = 'system-reconciler';
  order.cancelReason = reason;
  order.updatedAtMs = nowMs;
  markIdempotencyStatusForOrder(state, order.id, 'FAILED', nowMs);
}

export async function runPaymentReconciliation(
  actorUid = 'system-reconciler',
  nowMs = Date.now()
): Promise<ReconciliationSummary> {
  const state = loadBackendState();
  const pendingOrders = state.orders.filter(
    (order) =>
      order.status !== 'CANCELLED' &&
      (order.paymentStatus === 'PENDING_BRAINTREE' ||
        order.paymentStatus === 'PENDING_PAYMENT')
  );

  let reconciledPaidCount = 0;
  let flaggedDiscrepancyCount = 0;
  let expiredCancelledCount = 0;
  const details: ReconciliationSummary['details'] = [];

  const btGateway = getBraintreeGateway();

  for (const order of pendingOrders) {
    const isExpired = nowMs - order.createdAtMs >= UNPAID_ORDER_EXPIRY_MS;

    if (order.paymentMethod === 'PAYPAL_BRAINTREE') {
      let resolvedState: 'PAID' | 'CANCELLED' | 'PENDING' = 'PENDING';

      if (btGateway) {
        try {
          const tx = order.braintreeTransactionId
            ? await btGateway.transaction.find(order.braintreeTransactionId)
            : await findBraintreeTransactionByOrderNumber(btGateway, order.orderNumber);

          if (tx) {
            if (!order.braintreeTransactionId && tx.id) {
              order.braintreeTransactionId = tx.id;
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
        order.paymentStatus = 'PAID';
        order.paidAtMs = order.paidAtMs ?? nowMs;
        order.updatedAtMs = nowMs;
        markIdempotencyStatusForOrder(state, order.id, 'COMPLETED', nowMs);
        reconciledPaidCount += 1;
        details.push({
          orderNumber: order.orderNumber,
          gateway: 'PAYPAL_BRAINTREE',
          outcome: 'MARKED_PAID',
        });
      } else if (resolvedState === 'CANCELLED') {
        cancelAndRestockPendingOrder(
          state,
          order,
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
        cancelAndRestockPendingOrder(
          state,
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

    // Fallback for any other PENDING_PAYMENT online order
    if (isExpired) {
      cancelAndRestockPendingOrder(
        state,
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
    appendAuditLog(state, {
      action: 'RECONCILIATION_RUN',
      actorUid,
      actorLabel: actorUid,
      targetId: 'reconciliation',
      summary: `Reconciled ${reconciledPaidCount} settled order(s), cancelled & restocked ${flaggedDiscrepancyCount} declined/expired order(s)`,
    });
    await saveBackendStateStrictly(state);
  }

  return {
    checkedCount: pendingOrders.length,
    reconciledPaidCount,
    flaggedDiscrepancyCount,
    expiredCancelledCount,
    details,
  };
}
