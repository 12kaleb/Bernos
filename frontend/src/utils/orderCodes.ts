import type { OrderRecordSummary } from './adminOperations';
import { formatCurrency, formatPaymentMethodLabel } from './catalog';

export function formatOrderCredentialsText(
  orderNumber: string,
  verificationCode: string
): string {
  const cleanOrder = orderNumber.trim().toUpperCase();
  const cleanCode = verificationCode.trim().toUpperCase();
  if (!cleanCode) {
    return `Order #: ${cleanOrder}`;
  }
  return `Order #: ${cleanOrder} | Verification Code: ${cleanCode}`;
}

export interface PrintableOrderReceiptInput {
  orderNumber: string;
  verificationCode: string;
  customerName: string;
  email: string;
  customerPhone?: string;
  fulfillmentType: 'PICKUP' | 'DELIVERY';
  shippingAddress: string;
  deliveryNote?: string;
  paymentMethod: OrderRecordSummary['paymentMethod'];
  paymentStatus?: OrderRecordSummary['paymentStatus'];
  subtotal: number;
  bundleDiscount: number;
  driverDeliveryFee: number;
  deliveryDistanceKm: number;
  total: number;
  items: Array<{
    name: string;
    size: string;
    quantity: number;
    lineTotal: number;
  }>;
}

export function buildOrderReceiptText(input: PrintableOrderReceiptInput): string {
  const lines: string[] = [
    'BERNOS — ORDER RECEIPT',
    '========================================',
    `Order Number:      ${input.orderNumber}`,
    `Verification Code: ${input.verificationCode}`,
    `Customer:          ${input.customerName} (${input.email}${input.customerPhone ? ` · ${input.customerPhone}` : ''})`,
    `Fulfillment:       ${input.fulfillmentType === 'PICKUP' ? 'Studio Pick Up' : `Courier Delivery (${input.deliveryDistanceKm} km)`}`,
    `Address / Studio:  ${input.shippingAddress}`,
  ];

  if (input.deliveryNote) {
    lines.push(`Delivery Note:     ${input.deliveryNote}`);
  }

  lines.push(
    `Payment:           ${formatPaymentMethodLabel(input.paymentMethod, input.paymentStatus)}`,
    '----------------------------------------',
    'ITEMS:'
  );

  for (const item of input.items) {
    lines.push(
      `- ${item.name} · Size ${item.size} × ${item.quantity}: ${formatCurrency(item.lineTotal)}`
    );
  }

  lines.push(
    '----------------------------------------',
    `Subtotal:          ${formatCurrency(input.subtotal)}`
  );

  if (input.bundleDiscount > 0) {
    lines.push(`Bundle Savings:    -${formatCurrency(input.bundleDiscount)}`);
  }

  lines.push(`Goods Total:       ${formatCurrency(input.total)}`);

  if (input.fulfillmentType === 'DELIVERY' && input.driverDeliveryFee > 0) {
    lines.push(
      `Driver Fee (at arrival): ${formatCurrency(input.driverDeliveryFee)}`
    );
  }

  lines.push(
    '========================================',
    'Keep your Order Number and Verification Code to track live status or verify pickup/delivery.'
  );

  return lines.join('\n');
}

export function mergeOrderHistorySources(
  memberOrders: OrderRecordSummary[],
  localGuestOrders: OrderRecordSummary[]
): OrderRecordSummary[] {
  const seenKeys = new Set<string>();
  const merged: OrderRecordSummary[] = [];

  for (const order of memberOrders) {
    const key = `${order.orderNumber.toUpperCase()}::${(order.verificationCode || '').toUpperCase()}`;
    seenKeys.add(key);
    merged.push(order);
  }

  for (const localOrder of localGuestOrders) {
    const key = `${localOrder.orderNumber.toUpperCase()}::${(localOrder.verificationCode || '').toUpperCase()}`;
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    merged.push(localOrder);
  }

  merged.sort((a, b) => (b.createdAtMs ?? 0) - (a.createdAtMs ?? 0));
  return merged;
}
