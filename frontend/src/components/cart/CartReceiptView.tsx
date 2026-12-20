import { Check, Copy, Download } from 'lucide-react';
import type { OrderStatus } from '../../../../shared/types';
import {
  DELIVERY_BASE_FEE,
  DELIVERY_PER_KM_RATE,
  formatCurrency,
  formatPaymentMethodLabel,
  type DetailedBagItem,
  type FulfillmentType,
  type PaymentMethod,
  type PaymentStatus,
} from '../../utils/catalog';
import type { LngLatPoint } from '../../utils/mapboxDelivery';
import {
  buildOrderReceiptText,
  formatOrderCredentialsText,
} from '../../utils/orderCodes';
import { OrderQrPassCard } from '../OrderQrPassCard';

export interface OrderReceipt {
  orderNumber: string;
  verificationCode: string;
  status: OrderStatus;
  fulfillmentType: FulfillmentType;
  paymentMethod: PaymentMethod;
  paymentStatus?: PaymentStatus;
  braintreeTransactionId?: string;
  customerName: string;
  email: string;
  customerPhone?: string;
  shippingAddress: string;
  deliveryNote?: string;
  items: DetailedBagItem[];
  subtotal: number;
  bundleDiscount: number;
  shipping: number;
  deliveryDistanceKm: number;
  driverDeliveryFee: number;
  deliveryCoordinates?: LngLatPoint;
  total: number;
  syncedToCloud: boolean;
  syncedToBackend: boolean;
}

interface CartReceiptViewProps {
  receipt: OrderReceipt;
  ordersCount: number;
  copiedReceiptTarget: 'ORDER' | 'CODE' | 'BOTH' | 'RECENT' | null;
  onCopyReceiptTarget: (
    target: 'ORDER' | 'CODE' | 'BOTH' | 'RECENT',
    text: string
  ) => void;
  onTrackOrder?: (orderNumber: string, verificationCode: string) => void;
  onOpenOrderHistory?: () => void;
  onClose: () => void;
}

export function CartReceiptView({
  receipt,
  ordersCount,
  copiedReceiptTarget,
  onCopyReceiptTarget,
  onTrackOrder,
  onOpenOrderHistory,
  onClose,
}: CartReceiptViewProps) {
  const fmt = (amountUsd: number) => formatCurrency(amountUsd);

  const handleDownloadReceipt = () => {
    const content = buildOrderReceiptText({
      orderNumber: receipt.orderNumber,
      verificationCode: receipt.verificationCode,
      customerName: receipt.customerName,
      email: receipt.email,
      customerPhone: receipt.customerPhone,
      fulfillmentType: receipt.fulfillmentType,
      shippingAddress: receipt.shippingAddress,
      deliveryNote: receipt.deliveryNote,
      paymentMethod: receipt.paymentMethod,
      paymentStatus: receipt.paymentStatus,
      subtotal: receipt.subtotal,
      bundleDiscount: receipt.bundleDiscount,
      driverDeliveryFee: receipt.driverDeliveryFee,
      deliveryDistanceKm: receipt.deliveryDistanceKm,
      total: receipt.total,
      items: receipt.items.map((item) => ({
        name: item.product.name,
        size: item.entry.size,
        quantity: item.entry.quantity,
        lineTotal: Math.round(item.lineTotal * 100) / 100,
      })),
    });
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `bernos-receipt-${receipt.orderNumber.toLowerCase()}.txt`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const isAwaitingConfirmation =
    receipt.status === 'AWAITING_STAFF_CONFIRMATION';
  const hasVisibleCode = Boolean(receipt.verificationCode?.trim());

  return (
    <div className="flex-1 overflow-y-auto px-5 sm:px-6 py-8 flex flex-col justify-between gap-8">
      <div className="flex flex-col gap-5">
        <div className="bg-[#101010] text-[#F1F0EA] p-5">
          <p className="font-body text-[12px] tracking-[0.04em] text-[#C1FF00]">
            ORDER #{receipt.orderNumber}{' '}
            {isAwaitingConfirmation
              ? 'RECORDED · PENDING STAFF CONFIRMATION'
              : 'CONFIRMED'}
            {receipt.syncedToBackend ? ' · SERVER VERIFIED' : ''}
          </p>
          <h3 className="mt-2 font-display font-black text-[24px] leading-[1.05] tracking-[-0.03em]">
            {receipt.fulfillmentType === 'PICKUP'
              ? 'READYING FOR STUDIO PICK UP'
              : isAwaitingConfirmation
                ? 'GUEST COD ORDER · AWAITING CONFIRMATION'
                : 'DELIVERY DISPATCH · CODE ISSUED'}
          </h3>
          <p className="mt-3 font-body text-[13px] leading-[1.5] text-[#F1F0EA]/80">
            Confirmation sent to {receipt.email}
            {receipt.customerPhone ? ` · ${receipt.customerPhone}` : ''}.{' '}
            {receipt.fulfillmentType === 'PICKUP'
              ? receipt.paymentStatus === 'PAID'
                ? `Collect at ${receipt.shippingAddress}. Garments (${fmt(receipt.total)}) already settled online.`
                : `Collect at ${receipt.shippingAddress} and settle ${fmt(receipt.total)} at pickup.`
              : receipt.paymentStatus === 'PAID'
                ? `Delivering to ${receipt.shippingAddress} (${receipt.deliveryDistanceKm} km). Garments (${fmt(receipt.total)}) already paid online; pay the ${fmt(receipt.driverDeliveryFee)} delivery fee directly to the delivery driver at arrival.`
                : isAwaitingConfirmation
                  ? `Delivering to ${receipt.shippingAddress} (${receipt.deliveryDistanceKm} km). Our branch team will confirm your phone number before courier dispatch. Goods total: ${fmt(receipt.total)}; driver fee (${fmt(receipt.driverDeliveryFee)}) paid to driver at arrival.`
                  : `Delivering to ${receipt.shippingAddress} (${receipt.deliveryDistanceKm} km). Goods total is ${fmt(receipt.total)}; pay the ${fmt(receipt.driverDeliveryFee)} delivery fee (${fmt(DELIVERY_BASE_FEE)} start + ${fmt(DELIVERY_PER_KM_RATE)}/km) directly to the delivery driver at arrival.`}
          </p>
          {receipt.deliveryNote && (
            <p className="mt-2 font-body text-[12px] text-[#C1FF00]/90">
              DRIVER NOTE: {receipt.deliveryNote}
            </p>
          )}
        </div>

        <div className="border-2 border-[#101010] bg-[#C1FF00] text-[#101010] p-4 flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-body text-[11px] font-semibold tracking-[0.04em]">
              ORDER &amp; TRACKING CODES
            </span>
            <span className="bg-[#101010] text-[#C1FF00] px-2 py-0.5 font-body text-[10px] tracking-[0.04em]">
              {formatPaymentMethodLabel(
                receipt.paymentMethod,
                receipt.paymentStatus
              )}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 bg-white border border-[#101010] p-3">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="font-body text-[9.5px] tracking-[0.04em] text-[#101010]/60">
                  ORDER NUMBER
                </p>
                <p
                  data-testid="receipt-order-number"
                  className="font-display font-black text-[18px] leading-tight tracking-[0.02em] text-[#101010] tabular-nums"
                >
                  {receipt.orderNumber}
                </p>
              </div>
              <button
                type="button"
                onClick={() =>
                  onCopyReceiptTarget('ORDER', receipt.orderNumber)
                }
                aria-label={`Copy order number ${receipt.orderNumber}`}
                className="inline-flex items-center gap-1 border border-[#101010] hover:bg-[#101010] hover:text-[#C1FF00] px-2.5 py-1.5 font-body text-[10px] tracking-[0.04em] cursor-pointer shrink-0 transition-colors"
              >
                {copiedReceiptTarget === 'ORDER' ? (
                  <>
                    <Check className="w-3 h-3" aria-hidden="true" />
                    <span>COPIED</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3 h-3" aria-hidden="true" />
                    <span>COPY</span>
                  </>
                )}
              </button>
            </div>

            <div className="flex items-center justify-between gap-2 sm:border-l sm:border-[#101010]/15 sm:pl-2.5">
              <div className="min-w-0">
                <p className="font-body text-[9.5px] tracking-[0.04em] text-[#101010]/60">
                  VERIFICATION CODE
                </p>
                <p
                  data-testid="purchase-verification-code"
                  className={`font-display font-black leading-tight tracking-[0.03em] text-[#101010] tabular-nums ${
                    hasVisibleCode ? 'text-[18px]' : 'text-[12px]'
                  }`}
                >
                  {hasVisibleCode ? receipt.verificationCode : 'SENT VIA EMAIL / ACCOUNT'}
                </p>
              </div>
              {hasVisibleCode && (
                <button
                  type="button"
                  onClick={() =>
                    onCopyReceiptTarget('CODE', receipt.verificationCode)
                  }
                  aria-label={`Copy verification code ${receipt.verificationCode}`}
                  className="inline-flex items-center gap-1 bg-[#101010] hover:bg-[#262626] text-[#C1FF00] px-2.5 py-1.5 font-body text-[10px] tracking-[0.04em] cursor-pointer shrink-0 transition-colors"
                >
                  {copiedReceiptTarget === 'CODE' ? (
                    <>
                      <Check className="w-3 h-3" aria-hidden="true" />
                      <span>COPIED</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3 h-3" aria-hidden="true" />
                      <span>COPY</span>
                    </>
                  )}
                </button>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {hasVisibleCode && (
              <button
                type="button"
                onClick={() =>
                  onCopyReceiptTarget(
                    'BOTH',
                    formatOrderCredentialsText(
                      receipt.orderNumber,
                      receipt.verificationCode
                    )
                  )
                }
                className="inline-flex items-center gap-1.5 bg-[#101010] hover:bg-[#262626] text-[#C1FF00] px-3 py-1.5 font-body text-[10.5px] tracking-[0.04em] cursor-pointer"
              >
                {copiedReceiptTarget === 'BOTH' ? (
                  <>
                    <Check className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>COPIED BOTH CODES</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>COPY BOTH CODES</span>
                  </>
                )}
              </button>
            )}
            <button
              type="button"
              onClick={handleDownloadReceipt}
              className="inline-flex items-center gap-1.5 border border-[#101010] bg-white hover:bg-[#101010] hover:text-[#C1FF00] text-[#101010] px-3 py-1.5 font-body text-[10.5px] tracking-[0.04em] transition-colors cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              <span>SAVE RECEIPT (.TXT)</span>
            </button>
          </div>

          <p className="font-body text-[12px] leading-[1.4] text-[#101010]/85">
            {receipt.braintreeTransactionId
              ? `Payment Ref ${receipt.braintreeTransactionId} · `
              : ''}
            {receipt.fulfillmentType === 'PICKUP'
              ? 'Present your QR code or verification code at studio pickup, or enter them in Track Order anytime.'
              : 'Present your QR code or verification code to your courier / team at handoff, or check live progress in Track Order.'}
          </p>
        </div>

        <OrderQrPassCard
          orderNumber={receipt.orderNumber}
          verificationCode={receipt.verificationCode}
          fulfillmentType={receipt.fulfillmentType}
          collapsible={false}
          defaultExpanded={true}
          compact={true}
        />

        <div className="border-t border-[#101010]/15 pt-4 flex flex-col gap-3">
          <p className="font-body text-[12px] tracking-[0.03em] text-[#101010]/70">
            PURCHASED GOODS · {receipt.customerName.toUpperCase()}
          </p>

          <ul className="divide-y divide-[#101010]/10">
            {receipt.items.map((item) => (
              <li
                key={`${item.product.id}-${item.entry.size}-${item.entry.colorVariantId ?? 'default'}-${item.entry.bundleId ?? 'single'}`}
                className="py-3 flex items-baseline justify-between gap-4 text-[14px]"
              >
                <div className="min-w-0">
                  <p className="font-body text-[#101010]">
                    {item.product.name}
                  </p>
                  <p className="font-body text-[12px] text-[#101010]/65">
                    SIZE {item.entry.size}
                    {item.entry.colorName ? ` · ${item.entry.colorName.toUpperCase()}` : ''} · QTY{' '}
                    {item.entry.quantity}
                    {item.bundleDiscountRate > 0
                      ? ` · FIT BUNDLE (${Math.round(item.bundleDiscountRate * 100)}% OFF)`
                      : ''}
                  </p>
                </div>
                <span className="font-body text-[#101010] tabular-nums shrink-0">
                  {fmt(item.lineTotal)}
                </span>
              </li>
            ))}
          </ul>

          <div className="border-t border-[#101010]/15 pt-3 flex flex-col gap-2 text-[14px]">
            <div className="flex justify-between">
              <span className="text-[#101010]/70">SUBTOTAL</span>
              <span className="tabular-nums">{fmt(receipt.subtotal)}</span>
            </div>
            {receipt.bundleDiscount > 0 && (
              <div className="flex justify-between text-[#101010]">
                <span className="text-[#101010]/70">FIT BUNDLE SAVINGS</span>
                <span className="tabular-nums font-bold">
                  -{fmt(receipt.bundleDiscount)}
                </span>
              </div>
            )}
            <div className="flex justify-between">
              <span className="text-[#101010]/70">
                {receipt.fulfillmentType === 'PICKUP'
                  ? 'STUDIO PICK UP'
                  : `DRIVER FEE (${fmt(DELIVERY_BASE_FEE)} + ${fmt(DELIVERY_PER_KM_RATE)}/KM × ${receipt.deliveryDistanceKm} KM)`}
              </span>
              <span className="tabular-nums font-medium">
                {receipt.fulfillmentType === 'PICKUP'
                  ? 'FREE'
                  : `${fmt(receipt.driverDeliveryFee)} TO DRIVER`}
              </span>
            </div>
            <div className="flex justify-between font-display font-black text-[18px] tracking-[-0.02em] pt-2 border-t border-[#101010]/15">
              <span>
                {receipt.paymentStatus === 'PAID'
                  ? 'GOODS PAID ONLINE'
                  : receipt.paymentMethod === 'PAY_AT_PICKUP'
                    ? 'DUE AT PICK UP'
                    : 'GOODS TOTAL (TO BERNOS)'}
              </span>
              <span className="tabular-nums">{fmt(receipt.total)}</span>
            </div>
            {receipt.fulfillmentType === 'DELIVERY' && (
              <p className="font-body text-[11px] leading-[1.4] text-[#101010]/70">
                Customer pays {fmt(receipt.driverDeliveryFee)} delivery fee
                directly to driver at arrival (total with goods:{' '}
                {fmt(receipt.total + receipt.driverDeliveryFee)}).
              </p>
            )}
          </div>
        </div>
      </div>

      <div className="flex flex-col gap-2.5">
        {receipt.syncedToBackend && onTrackOrder && (
          <button
            type="button"
            onClick={() => {
              const ordNo = receipt.orderNumber;
              const code = receipt.verificationCode;
              onClose();
              onTrackOrder(ordNo, code);
            }}
            className="w-full bg-[#101010] hover:bg-[#262626] text-[#C1FF00] py-3.5 px-6 font-body text-[13px] tracking-[0.03em] transition-colors cursor-pointer whitespace-nowrap"
          >
            TRACK THIS ORDER LIVE
          </button>
        )}
        {receipt.syncedToCloud && onOpenOrderHistory && (
          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenOrderHistory();
            }}
            className="w-full border border-[#101010] bg-white hover:bg-[#101010] hover:text-[#C1FF00] text-[#101010] py-3.5 px-6 font-body text-[13px] tracking-[0.03em] transition-colors cursor-pointer whitespace-nowrap"
          >
            VIEW ORDER HISTORY ({ordersCount})
          </button>
        )}
        <button
          type="button"
          onClick={onClose}
          className="w-full bg-[#C1FF00] hover:bg-[#d2ff47] active:bg-[#b2eb00] text-[#101010] py-4 px-6 font-body text-[14px] tracking-[0.03em] transition-colors cursor-pointer whitespace-nowrap"
        >
          CONTINUE SHOPPING
        </button>
      </div>
    </div>
  );
}
