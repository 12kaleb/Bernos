import { getBraintreeGateway } from '../payments.ts';
import { verifyChapaTransaction } from './chapa.ts';
import { appendAuditLog, loadBackendState, saveBackendState } from '../store.ts';

export interface ReconciliationSummary {
  checkedCount: number;
  reconciledPaidCount: number;
  flaggedDiscrepancyCount: number;
  details: Array<{
    orderNumber: string;
    gateway: string;
    outcome: 'MATCHED' | 'MARKED_PAID' | 'MARKED_CANCELLED' | 'SKIPPED';
  }>;
}

export async function runPaymentReconciliation(
  actorUid = 'system-reconciler'
): Promise<ReconciliationSummary> {
  const state = loadBackendState();
  const pendingOrders = state.orders.filter(
    (order) =>
      order.status !== 'CANCELLED' &&
      (order.paymentStatus === 'PENDING_BRAINTREE' ||
        order.paymentStatus === 'PENDING_CHAPA' ||
        order.paymentStatus === 'PENDING_PAYMENT')
  );

  let reconciledPaidCount = 0;
  let flaggedDiscrepancyCount = 0;
  const details: ReconciliationSummary['details'] = [];

  const btGateway = getBraintreeGateway();

  for (const order of pendingOrders) {
    if (order.chapaTxRef) {
      const check = await verifyChapaTransaction(order.chapaTxRef);
      if (check.verified) {
        order.paymentStatus = 'PAID';
        order.paidAtMs = order.paidAtMs ?? Date.now();
        order.updatedAtMs = Date.now();
        reconciledPaidCount += 1;
        details.push({
          orderNumber: order.orderNumber,
          gateway: 'CHAPA',
          outcome: 'MARKED_PAID',
        });
      } else {
        details.push({
          orderNumber: order.orderNumber,
          gateway: 'CHAPA',
          outcome: 'SKIPPED',
        });
      }
      continue;
    }

    if (order.braintreeTransactionId && btGateway) {
      try {
        const tx = await btGateway.transaction.find(order.braintreeTransactionId);
        const st = String(tx.status ?? '').toLowerCase();
        if (st === 'settled' || st === 'settling' || st === 'submitted_for_settlement') {
          order.paymentStatus = 'PAID';
          order.paidAtMs = order.paidAtMs ?? Date.now();
          order.updatedAtMs = Date.now();
          reconciledPaidCount += 1;
          details.push({
            orderNumber: order.orderNumber,
            gateway: 'PAYPAL_BRAINTREE',
            outcome: 'MARKED_PAID',
          });
        } else if (st === 'voided' || st === 'processor_declined' || st === 'gateway_rejected') {
          order.paymentStatus = 'CANCELLED';
          order.updatedAtMs = Date.now();
          flaggedDiscrepancyCount += 1;
          details.push({
            orderNumber: order.orderNumber,
            gateway: 'PAYPAL_BRAINTREE',
            outcome: 'MARKED_CANCELLED',
          });
        } else {
          details.push({
            orderNumber: order.orderNumber,
            gateway: 'PAYPAL_BRAINTREE',
            outcome: 'SKIPPED',
          });
        }
      } catch (err) {
        console.warn(
          '[reconcile] Braintree transaction lookup failed for',
          order.orderNumber,
          err instanceof Error ? err.message : err
        );
        details.push({
          orderNumber: order.orderNumber,
          gateway: 'PAYPAL_BRAINTREE',
          outcome: 'SKIPPED',
        });
      }
    }
  }

  if (reconciledPaidCount > 0 || flaggedDiscrepancyCount > 0) {
    appendAuditLog(state, {
      action: 'RECONCILIATION_RUN',
      actorUid,
      actorLabel: actorUid,
      targetId: 'reconciliation',
      summary: `Reconciled ${reconciledPaidCount} settled order(s), flagged ${flaggedDiscrepancyCount} discrepancy(ies)`,
    });
    saveBackendState(state);
  }

  return {
    checkedCount: pendingOrders.length,
    reconciledPaidCount,
    flaggedDiscrepancyCount,
    details,
  };
}
