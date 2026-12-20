import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  MapPin,
  PackageSearch,
  RotateCcw,
  Search,
  Truck,
  X,
} from 'lucide-react';
import type { ReturnRequestKind } from '../../../shared/types';
import type { ProductItem } from '../data/collection';
import {
  formatOrderStatusLabel,
  getLocalGuestOrders,
  normalizeVerificationCode,
  type OrderRecordSummary,
} from '../utils/adminOperations';
import {
  submitReturnRequestOnBackend,
  trackOrderOnBackend,
  type BackendOrderStatus,
  type BackendPublicOrderTrackResult,
} from '../utils/backendApi';
import {
  DELIVERY_BASE_FEE,
  DELIVERY_PER_KM_RATE,
  formatCurrency,
  formatPaymentMethodLabel,
} from '../utils/catalog';
import { filterOrderHistory } from '../utils/orderAnalytics';
import {
  formatOrderCredentialsText,
  mergeOrderHistorySources,
} from '../utils/orderCodes';
import { formatShortTimestamp } from '../utils/reviews';
import { OrderHistorySearchBar } from './OrderHistorySearchBar';
import { OrderQrPassCard } from './OrderQrPassCard';

interface OrderTrackingModalProps {
  isOpen: boolean;
  onClose: () => void;
  orders?: OrderRecordSummary[];
  isSignedIn?: boolean;
  onOpenAuth?: () => void;
  initialOrderNumber?: string;
  initialVerificationCode?: string;
  products?: ProductItem[];
  disableEscape?: boolean;
}

const DELIVERY_STEPS: { key: BackendOrderStatus; label: string }[] = [
  { key: 'CONFIRMED', label: 'CONFIRMED' },
  { key: 'PROCESSING', label: 'PREPARING' },
  { key: 'OUT_FOR_DELIVERY', label: 'OUT FOR DELIVERY' },
  { key: 'COMPLETED', label: 'HANDED OFF' },
];

const PICKUP_STEPS: { key: BackendOrderStatus; label: string }[] = [
  { key: 'CONFIRMED', label: 'CONFIRMED' },
  { key: 'PROCESSING', label: 'PREPARING' },
  { key: 'READY_FOR_PICKUP', label: 'READY FOR PICK UP' },
  { key: 'COMPLETED', label: 'PICKED UP' },
];

function getStepProgressIndex(
  status: BackendOrderStatus,
  fulfillmentType: 'DELIVERY' | 'PICKUP'
): number {
  if (status === 'CANCELLED') return -1;
  if (status === 'COMPLETED') return 3;
  if (
    status === 'OUT_FOR_DELIVERY' ||
    status === 'READY_FOR_PICKUP' ||
    status === 'SHIPPED'
  ) {
    return fulfillmentType === 'DELIVERY' && status === 'READY_FOR_PICKUP'
      ? 1
      : 2;
  }
  if (status === 'PROCESSING') return 1;
  if (status === 'AWAITING_STAFF_CONFIRMATION') return 0;
  return 0;
}

export function OrderTrackingModal({
  isOpen,
  onClose,
  orders = [],
  isSignedIn = false,
  onOpenAuth,
  initialOrderNumber = '',
  initialVerificationCode = '',
  products = [],
  disableEscape = false,
}: OrderTrackingModalProps) {
  const [orderNumber, setOrderNumber] = useState(initialOrderNumber);
  const [verificationCode, setVerificationCode] = useState(
    initialVerificationCode
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<BackendPublicOrderTrackResult | null>(
    null
  );
  const [historySearchQuery, setHistorySearchQuery] = useState('');
  const [historyDateFilter, setHistoryDateFilter] = useState('');
  const [localGuestOrders, setLocalGuestOrders] = useState<OrderRecordSummary[]>(
    []
  );
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [returnKind, setReturnKind] = useState<ReturnRequestKind>('EXCHANGE');
  const [returnItemIndex, setReturnItemIndex] = useState(0);
  const [returnTargetSize, setReturnTargetSize] = useState('');
  const [returnReason, setReturnReason] = useState('');
  const [returnSubmitting, setReturnSubmitting] = useState(false);
  const [returnNotice, setReturnNotice] = useState<string | null>(null);
  const [returnError, setReturnError] = useState<string | null>(null);

  const handleCopyValue = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      window.setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? null : prev));
      }, 2000);
    } catch {
      setCopiedKey(null);
    }
  };

  const runLookup = async (rawOrderNumber: string, rawCode: string) => {
    const cleanOrder = rawOrderNumber.trim().toUpperCase();
    const cleanCode = normalizeVerificationCode(rawCode) || rawCode.trim().toUpperCase();
    if (!cleanOrder || !cleanCode) {
      setError('Enter both your Order # (e.g. BRN-482190) and Verification Code.');
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const tracked = await trackOrderOnBackend(cleanOrder, cleanCode);
      setResult(tracked);
      setReturnItemIndex(0);
      setReturnTargetSize('');
      setReturnReason('');
      setReturnNotice(null);
      setReturnError(null);
    } catch (err) {
      setResult(null);
      setError(
        err instanceof Error
          ? err.message
          : 'No matching order found for that Order # and Verification Code.'
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    if (initialOrderNumber || initialVerificationCode) {
      setOrderNumber(initialOrderNumber);
      setVerificationCode(initialVerificationCode);
      if (initialOrderNumber && initialVerificationCode) {
        void runLookup(initialOrderNumber, initialVerificationCode);
      }
    }
  }, [isOpen, initialOrderNumber, initialVerificationCode]);

  useEffect(() => {
    if (!isOpen) {
      setError(null);
      setLoading(false);
      setHistorySearchQuery('');
      setHistoryDateFilter('');
      setCopiedKey(null);
      setReturnNotice(null);
      setReturnError(null);
      setReturnReason('');
      return;
    }
    setLocalGuestOrders(getLocalGuestOrders());
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !disableEscape) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, onClose, disableEscape]);

  const historyOrders = useMemo(
    () => mergeOrderHistorySources(orders, localGuestOrders),
    [orders, localGuestOrders]
  );

  const filteredHistoryOrders = useMemo(
    () =>
      filterOrderHistory(historyOrders, historySearchQuery, historyDateFilter),
    [historyOrders, historySearchQuery, historyDateFilter]
  );

  if (!isOpen) return null;

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void runLookup(orderNumber, verificationCode);
  };

  const steps =
    result?.fulfillmentType === 'PICKUP' ? PICKUP_STEPS : DELIVERY_STEPS;
  const activeStepIdx = result
    ? getStepProgressIndex(result.status, result.fulfillmentType)
    : 0;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="order-tracking-heading"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-[76] bg-[#101010]/80 backdrop-blur-[2px] flex items-center justify-center p-4 sm:p-6 overflow-y-auto"
    >
      <div className="w-full max-w-[620px] max-h-[90vh] bg-[#F1F0EA] text-[#101010] border border-[#101010] shadow-2xl overflow-hidden my-auto flex flex-col">
        <div className="bg-[#101010] text-[#F1F0EA] px-5 py-4 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <PackageSearch className="w-4 h-4 text-[#C1FF00] shrink-0" aria-hidden="true" />
            <div className="min-w-0">
              <p className="font-body text-[10px] tracking-[0.04em] text-[#C1FF00]">
                PUBLIC ORDER TRACKER / NO LOGIN NEEDED
              </p>
              <h2
                id="order-tracking-heading"
                className="font-display font-black text-[20px] sm:text-[24px] tracking-[-0.03em] leading-[1.05]"
              >
                TRACK YOUR BERNOS ORDER
              </h2>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close order tracker"
            className="inline-flex items-center gap-1.5 bg-[#C1FF00] hover:bg-[#d2ff47] text-[#101010] px-3 py-1.5 font-body text-[11px] tracking-[0.03em] transition-colors cursor-pointer shrink-0"
          >
            <span>CLOSE</span>
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 sm:p-6 flex flex-col gap-5 overflow-y-auto flex-1">
          <form
            onSubmit={handleSubmit}
            noValidate
            className="bg-[#E8E7E0] border border-[#101010]/25 p-4 flex flex-col gap-3"
          >
            <p className="font-body text-[12px] leading-[1.45] text-[#101010]/80">
              Enter your Order # and Verification Code from checkout to check live kitchen/studio prep, courier distance, and arrival status.
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="track-order-number"
                  className="block font-body text-[10.5px] tracking-[0.04em] text-[#101010] mb-1"
                >
                  ORDER NUMBER
                </label>
                <input
                  id="track-order-number"
                  type="text"
                  value={orderNumber}
                  onChange={(e) => setOrderNumber(e.target.value.toUpperCase())}
                  placeholder="BRN-482190"
                  className="w-full bg-white border border-[#101010]/30 focus:border-[#101010] px-3 py-2.5 font-body text-[13px] tracking-[0.03em] text-[#101010] uppercase outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="track-verification-code"
                  className="block font-body text-[10.5px] tracking-[0.04em] text-[#101010] mb-1"
                >
                  VERIFICATION CODE
                </label>
                <input
                  id="track-verification-code"
                  type="text"
                  value={verificationCode}
                  onChange={(e) =>
                    setVerificationCode(e.target.value.toUpperCase())
                  }
                  placeholder="BRN-A9K4M2B8"
                  className="w-full bg-white border border-[#101010]/30 focus:border-[#101010] px-3 py-2.5 font-body text-[13px] tracking-[0.04em] text-[#101010] uppercase outline-none"
                />
              </div>
            </div>

            <p className="font-body text-[11px] leading-[1.4] text-[#101010]/70">
              Your Order # and Verification Code appear on your Checkout Receipt, in Account → Order History, and on any saved order card below.
            </p>

            {error && (
              <p
                role="alert"
                className="font-body text-[12px] text-[#991b1b] bg-[#fee2e2] border border-[#991b1b]/30 px-3 py-2"
              >
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full inline-flex items-center justify-center gap-2 bg-[#101010] hover:bg-[#262626] text-[#C1FF00] py-3 px-5 font-body text-[12px] tracking-[0.04em] transition-colors cursor-pointer disabled:opacity-50"
            >
              <Search className="w-4 h-4" aria-hidden="true" />
              <span>{loading ? 'LOOKING UP ORDER...' : 'TRACK ORDER STATUS'}</span>
            </button>
          </form>

          {result && (
            <div
              data-testid="tracked-order-result"
              className="bg-[#F8F7F3] border border-[#101010] p-4 sm:p-5 flex flex-col gap-4"
            >
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#101010]/15 pb-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-display font-black text-[20px] tracking-[-0.02em] tabular-nums">
                      ORDER #{result.orderNumber}
                    </span>
                    <span
                      className={`px-2 py-0.5 font-body text-[10px] tracking-[0.04em] ${
                        result.status === 'CANCELLED'
                          ? 'bg-[#fee2e2] text-[#991b1b] border border-[#991b1b]'
                          : result.status === 'COMPLETED'
                            ? 'bg-[#C1FF00] text-[#101010] border border-[#101010] font-semibold'
                            : 'bg-[#101010] text-[#C1FF00]'
                      }`}
                    >
                      {formatOrderStatusLabel(result.status)}
                    </span>
                  </div>
                  <p className="mt-1 font-body text-[11px] text-[#101010]/65">
                    {result.customerFirstName.toUpperCase()} · PLACED{' '}
                    {formatShortTimestamp(result.createdAtMs)}
                  </p>
                </div>

                <div className="text-right tabular-nums">
                  <p className="font-body text-[10px] tracking-[0.04em] text-[#101010]/60">
                    {result.paymentStatus === 'PAID'
                      ? 'GOODS PRE-PAID ONLINE'
                      : result.paymentMethod === 'PAY_AT_PICKUP'
                        ? 'DUE AT PICK UP'
                        : 'GOODS TOTAL (TO BERNOS)'}
                  </p>
                  <p className="font-display font-black text-[20px] text-[#101010]">
                    {formatCurrency(result.total)}
                  </p>
                  <p className="mt-1 inline-block bg-[#101010] text-[#C1FF00] px-2 py-0.5 font-body text-[9.5px] font-semibold tracking-[0.04em]">
                    {formatPaymentMethodLabel(
                      result.paymentMethod,
                      result.paymentStatus
                    )}
                  </p>
                  {result.fulfillmentType === 'DELIVERY' &&
                    result.driverDeliveryFee > 0 && (
                      <p className="mt-1 font-body text-[10.5px] text-[#101010]/75">
                        + {formatCurrency(result.driverDeliveryFee)} TO DRIVER (
                        {result.deliveryDistanceKm} KM)
                      </p>
                    )}
                </div>
              </div>

              {result.status === 'CANCELLED' ? (
                <div className="bg-[#fee2e2] border border-[#991b1b]/40 p-3 flex items-start gap-2.5 text-[#991b1b]">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                  <div className="font-body text-[12px]">
                    <p className="font-semibold">
                      ORDER CANCELLED{' '}
                      {result.cancelledAtMs
                        ? `· ${formatShortTimestamp(result.cancelledAtMs)}`
                        : ''}
                    </p>
                    {result.cancelReason && (
                      <p className="mt-0.5 opacity-90">{result.cancelReason}</p>
                    )}
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {steps.map((s, idx) => {
                    const done = idx <= activeStepIdx;
                    return (
                      <div
                        key={s.key}
                        className={`border p-2.5 flex flex-col gap-1 ${
                          done
                            ? 'border-[#101010] bg-[#101010] text-[#C1FF00]'
                            : 'border-[#101010]/20 bg-white text-[#101010]/45'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="font-body text-[9.5px] tabular-nums">
                            0{idx + 1}
                          </span>
                          {done && (
                            <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
                          )}
                        </div>
                        <span className="font-body text-[10px] font-semibold tracking-[0.03em]">
                          {s.label}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}

              <div className="bg-white border border-[#101010]/15 p-3 flex flex-col gap-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 font-body text-[11px] font-semibold tracking-[0.03em] text-[#101010]">
                    {result.fulfillmentType === 'PICKUP' ? (
                      <MapPin className="w-3.5 h-3.5" aria-hidden="true" />
                    ) : (
                      <Truck className="w-3.5 h-3.5" aria-hidden="true" />
                    )}
                    <span>
                      {result.fulfillmentType === 'PICKUP'
                        ? 'STUDIO PICK UP COUNTER'
                        : `DELIVERY ZONE (${result.deliveryDistanceKm} KM)`}
                    </span>
                  </span>
                  <div className="flex items-center gap-1.5">
                    <span className="bg-[#E8E7E0] px-2 py-0.5 font-body text-[10px] tracking-[0.03em] tabular-nums">
                      CODE: {result.verificationCode}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        void handleCopyValue(
                          `result-code-${result.id}`,
                          result.verificationCode
                        )
                      }
                      aria-label={`Copy verification code ${result.verificationCode}`}
                      className="inline-flex items-center gap-1 border border-[#101010]/25 hover:border-[#101010] px-2 py-0.5 font-body text-[10px] tracking-[0.03em] text-[#101010] cursor-pointer"
                    >
                      {copiedKey === `result-code-${result.id}` ? (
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
                </div>

                <p className="font-body text-[12px] text-[#101010]/80">
                  {result.deliveryArea}
                </p>

                {result.deliveryNote && (
                  <p className="font-body text-[11.5px] text-[#101010] bg-[#E8E7E0]/75 border-l-2 border-[#101010] px-2.5 py-1.5 mt-1">
                    DRIVER NOTE: {result.deliveryNote}
                  </p>
                )}

                {result.fulfillmentType === 'DELIVERY' && (
                  <p className="font-body text-[11px] text-[#101010]/70 mt-0.5">
                    Driver fee rate: {formatCurrency(DELIVERY_BASE_FEE)} starting fee +{' '}
                    {formatCurrency(DELIVERY_PER_KM_RATE)}/km paid directly to your driver on arrival.
                  </p>
                )}
              </div>

              <ul className="divide-y divide-[#101010]/10 border-t border-[#101010]/15">
                {result.items.map((item, idx) => (
                  <li
                    key={`${result.id}-${item.productId}-${item.size}-${item.colorVariantId ?? ''}-${idx}`}
                    className="py-2 flex items-center justify-between gap-3 text-[12.5px]"
                  >
                    <span className="font-body text-[#101010]">
                      {item.name} · SIZE {item.size}
                      {item.colorName ? ` · ${item.colorName.toUpperCase()}` : ''} × {item.quantity}
                    </span>
                    <span className="font-body text-[#101010] tabular-nums shrink-0">
                      {formatCurrency(item.lineTotal)}
                    </span>
                  </li>
                ))}
              </ul>

              {result.status === 'COMPLETED' && result.items.length > 0 && (() => {
                const selectedLine =
                  result.items[returnItemIndex] ?? result.items[0];
                const catalogMatch = products.find(
                  (p) => p.id === selectedLine?.productId
                );
                const sizeOptions = (
                  catalogMatch?.sizes?.length
                    ? catalogMatch.sizes
                    : ['S', 'M', 'L', 'XL', 'XXL']
                ).filter(
                  (s) => s.toUpperCase() !== selectedLine?.size.toUpperCase()
                );
                const activeTargetSize =
                  returnTargetSize && sizeOptions.includes(returnTargetSize)
                    ? returnTargetSize
                    : sizeOptions[0] ?? '';

                const handleReturnSubmit = async (e: FormEvent<HTMLFormElement>) => {
                  e.preventDefault();
                  if (!selectedLine) return;
                  if (returnReason.trim().length < 5) {
                    setReturnError('Please add a brief reason (at least 5 characters).');
                    return;
                  }
                  setReturnSubmitting(true);
                  setReturnError(null);
                  setReturnNotice(null);
                  try {
                    const created = await submitReturnRequestOnBackend({
                      orderNumber: result.orderNumber,
                      verificationCode: result.verificationCode,
                      kind: returnKind,
                      productId: selectedLine.productId,
                      size: selectedLine.size,
                      ...(returnKind === 'EXCHANGE'
                        ? { requestedSize: activeTargetSize }
                        : {}),
                      reason: returnReason.trim(),
                    });
                    setReturnNotice(
                      `${created.kind === 'EXCHANGE' ? 'Size exchange' : 'Return'} request submitted (${created.status}) for ${created.productName} · SIZE ${created.size}${created.requestedSize ? ` → ${created.requestedSize}` : ''}.`
                    );
                    setReturnReason('');
                  } catch (err) {
                    setReturnError(
                      err instanceof Error
                        ? err.message
                        : 'Could not submit return or exchange request.'
                    );
                  } finally {
                    setReturnSubmitting(false);
                  }
                };

                return (
                  <form
                    onSubmit={(e) => void handleReturnSubmit(e)}
                    className="bg-[#E8E7E0] border border-[#101010]/25 p-3.5 flex flex-col gap-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 font-body text-[11px] font-semibold tracking-[0.04em] text-[#101010]">
                        <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>REQUEST RETURN OR SIZE EXCHANGE</span>
                      </span>
                      <div className="flex items-center gap-1">
                        {(['EXCHANGE', 'RETURN'] as const).map((kind) => (
                          <button
                            key={kind}
                            type="button"
                            onClick={() => {
                              setReturnKind(kind);
                              setReturnError(null);
                            }}
                            className={`px-2 py-1 font-body text-[10px] tracking-[0.04em] border cursor-pointer ${
                              returnKind === kind
                                ? 'bg-[#101010] border-[#101010] text-[#C1FF00]'
                                : 'bg-white border-[#101010]/25 text-[#101010]'
                            }`}
                          >
                            {kind}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <select
                        aria-label="Select garment for return or exchange"
                        value={returnItemIndex}
                        onChange={(e) => {
                          setReturnItemIndex(Number(e.target.value));
                          setReturnTargetSize('');
                          setReturnError(null);
                        }}
                        className="bg-white border border-[#101010]/25 px-2.5 py-2 font-body text-[11.5px] text-[#101010] outline-none"
                      >
                        {result.items.map((item, idx) => (
                          <option key={`${item.productId}-${item.size}-${idx}`} value={idx}>
                            {item.name} · SIZE {item.size}
                            {item.colorName ? ` (${item.colorName})` : ''}
                          </option>
                        ))}
                      </select>

                      {returnKind === 'EXCHANGE' && (
                        <select
                          aria-label="Select replacement size"
                          value={activeTargetSize}
                          onChange={(e) => setReturnTargetSize(e.target.value)}
                          className="bg-white border border-[#101010]/25 px-2.5 py-2 font-body text-[11.5px] text-[#101010] outline-none"
                        >
                          {sizeOptions.map((sz) => (
                            <option key={sz} value={sz}>
                              EXCHANGE FOR SIZE {sz}
                            </option>
                          ))}
                        </select>
                      )}
                    </div>

                    <input
                      type="text"
                      maxLength={280}
                      value={returnReason}
                      onChange={(e) => setReturnReason(e.target.value)}
                      placeholder={
                        returnKind === 'EXCHANGE'
                          ? 'Reason (e.g. Need a roomier fit in shoulders)'
                          : 'Reason for return'
                      }
                      className="w-full bg-white border border-[#101010]/25 px-2.5 py-2 font-body text-[12px] text-[#101010] outline-none focus:border-[#101010]"
                    />

                    {returnError && (
                      <p role="alert" className="font-body text-[11px] text-[#991b1b]">
                        {returnError}
                      </p>
                    )}
                    {returnNotice && (
                      <p role="status" className="font-body text-[11px] font-semibold text-[#15803d]">
                        {returnNotice}
                      </p>
                    )}

                    <button
                      type="submit"
                      disabled={returnSubmitting}
                      className="self-start bg-[#101010] hover:bg-[#262626] text-[#C1FF00] px-3.5 py-2 font-body text-[10.5px] tracking-[0.04em] cursor-pointer disabled:opacity-50"
                    >
                      {returnSubmitting
                        ? 'SUBMITTING...'
                        : returnKind === 'EXCHANGE'
                          ? 'SUBMIT SIZE EXCHANGE'
                          : 'SUBMIT RETURN REQUEST'}
                    </button>
                  </form>
                );
              })()}

              {result.verificationCode && (
                <OrderQrPassCard
                  orderNumber={result.orderNumber}
                  verificationCode={result.verificationCode}
                  fulfillmentType={result.fulfillmentType}
                  collapsible={false}
                  defaultExpanded={true}
                  compact={true}
                />
              )}
            </div>
          )}

          <section
            aria-labelledby="tracking-order-history-heading"
            data-testid="tracking-order-history-section"
            className="border-t border-[#101010]/20 pt-4 flex flex-col gap-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="font-body text-[10px] tracking-[0.04em] text-[#101010]/60">
                  {isSignedIn ? 'SYNCED ACCOUNT ARCHIVE' : 'RECENT ORDER HISTORY'}
                </p>
                <h3
                  id="tracking-order-history-heading"
                  className="font-display font-black text-[17px] tracking-[-0.02em] text-[#101010]"
                >
                  SEARCH YOUR ORDER HISTORY
                </h3>
              </div>
              {!isSignedIn && onOpenAuth && (
                <button
                  type="button"
                  onClick={onOpenAuth}
                  className="border border-[#101010] hover:bg-[#101010] hover:text-[#C1FF00] text-[#101010] px-3 py-1.5 font-body text-[10px] tracking-[0.04em] transition-colors cursor-pointer"
                >
                  SIGN IN TO SYNC ORDERS
                </button>
              )}
            </div>

            <OrderHistorySearchBar
              inputIdPrefix="tracking"
              searchQuery={historySearchQuery}
              onSearchQueryChange={setHistorySearchQuery}
              dateFilter={historyDateFilter}
              onDateFilterChange={setHistoryDateFilter}
              totalCount={historyOrders.length}
              filteredCount={filteredHistoryOrders.length}
            />

            {historyOrders.length === 0 ? (
              <div className="bg-[#F8F7F3] border border-[#101010]/15 p-4 flex flex-col gap-1.5">
                <p className="font-body text-[12px] text-[#101010]/80">
                  {isSignedIn
                    ? 'No orders placed under this account yet. Your completed and active orders will appear here for instant filtering by product name or date.'
                    : 'No saved orders on this device yet. Sign in to sync your account order history or look up any order above with its Order # and Verification Code.'}
                </p>
              </div>
            ) : filteredHistoryOrders.length === 0 ? (
              <div className="bg-[#F8F7F3] border border-[#101010]/15 p-4 flex flex-col items-start gap-2.5">
                <p className="font-body text-[12px] text-[#101010]/80">
                  No orders matched your product name or order date filter.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setHistorySearchQuery('');
                    setHistoryDateFilter('');
                  }}
                  className="bg-[#101010] hover:bg-[#2a2a2a] text-[#C1FF00] px-3 py-1.5 font-body text-[10.5px] tracking-[0.04em] cursor-pointer"
                >
                  CLEAR SEARCH
                </button>
              </div>
            ) : (
              <ul className="flex flex-col gap-2.5">
                {filteredHistoryOrders.map((order) => (
                  <li
                    key={order.id}
                    className="bg-[#F8F7F3] border border-[#101010]/20 p-3.5 flex flex-col gap-2.5"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-display font-black text-[15px] tracking-[-0.02em] text-[#101010] tabular-nums">
                            ORDER #{order.orderNumber}
                          </span>
                          <span className="bg-[#101010] text-[#C1FF00] px-2 py-0.5 font-body text-[9.5px] tracking-[0.04em]">
                            {formatOrderStatusLabel(order.status)}
                          </span>
                        </div>
                        <p className="mt-0.5 font-body text-[11px] text-[#101010]/65 tabular-nums">
                          {formatShortTimestamp(order.createdAtMs)} ·{' '}
                          {order.itemCount}{' '}
                          {order.itemCount === 1 ? 'PIECE' : 'PIECES'} ·{' '}
                          {formatCurrency(order.total)}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        {order.verificationCode && (
                          <button
                            type="button"
                            onClick={() =>
                              void handleCopyValue(
                                `both-${order.id}`,
                                formatOrderCredentialsText(
                                  order.orderNumber,
                                  order.verificationCode
                                )
                              )
                            }
                            aria-label={`Copy order number and verification code for ${order.orderNumber}`}
                            className="inline-flex items-center gap-1 border border-[#101010]/30 bg-white hover:border-[#101010] px-2.5 py-1.5 font-body text-[10px] tracking-[0.04em] text-[#101010] transition-colors cursor-pointer"
                          >
                            {copiedKey === `both-${order.id}` ? (
                              <>
                                <Check className="w-3 h-3" aria-hidden="true" />
                                <span>COPIED BOTH</span>
                              </>
                            ) : (
                              <>
                                <Copy className="w-3 h-3" aria-hidden="true" />
                                <span>COPY BOTH</span>
                              </>
                            )}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setOrderNumber(order.orderNumber);
                            setVerificationCode(order.verificationCode);
                            void runLookup(
                              order.orderNumber,
                              order.verificationCode
                            );
                          }}
                          className="border border-[#101010] bg-[#101010] hover:bg-[#2a2a2a] text-[#C1FF00] px-2.5 py-1.5 font-body text-[10px] tracking-[0.04em] transition-colors cursor-pointer"
                        >
                          AUTO-FILL &amp; TRACK
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 bg-white border border-[#101010]/15 p-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="font-body text-[9px] tracking-[0.04em] text-[#101010]/60">
                            ORDER NUMBER
                          </p>
                          <p className="font-body text-[12px] font-semibold tracking-[0.03em] text-[#101010] tabular-nums">
                            {order.orderNumber}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            void handleCopyValue(
                              `ord-${order.id}`,
                              order.orderNumber
                            )
                          }
                          aria-label={`Copy order number ${order.orderNumber}`}
                          className="inline-flex items-center gap-1 border border-[#101010]/25 hover:border-[#101010] px-2 py-1 font-body text-[9.5px] tracking-[0.04em] text-[#101010] cursor-pointer shrink-0"
                        >
                          {copiedKey === `ord-${order.id}` ? (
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
                          <p className="font-body text-[9px] tracking-[0.04em] text-[#101010]/60">
                            VERIFICATION CODE
                          </p>
                          <p className="font-body text-[12px] font-semibold tracking-[0.04em] text-[#101010] tabular-nums">
                            {order.verificationCode || 'NOT SET'}
                          </p>
                        </div>
                        {order.verificationCode && (
                          <button
                            type="button"
                            onClick={() =>
                              void handleCopyValue(
                                `code-${order.id}`,
                                order.verificationCode
                              )
                            }
                            aria-label={`Copy verification code ${order.verificationCode}`}
                            className="inline-flex items-center gap-1 bg-[#C1FF00] border border-[#101010] hover:bg-[#d2ff47] px-2 py-1 font-body text-[9.5px] font-semibold tracking-[0.04em] text-[#101010] cursor-pointer shrink-0"
                          >
                            {copiedKey === `code-${order.id}` ? (
                              <>
                                <Check className="w-3 h-3" aria-hidden="true" />
                                <span>COPIED</span>
                              </>
                            ) : (
                              <>
                                <Copy className="w-3 h-3" aria-hidden="true" />
                                <span>COPY CODE</span>
                              </>
                            )}
                          </button>
                        )}
                      </div>
                    </div>

                    <ul className="divide-y divide-[#101010]/10 border-t border-[#101010]/10 pt-1.5">
                      {order.items.map((item, idx) => (
                        <li
                          key={`${order.id}-hist-${item.productId}-${item.size}-${item.colorVariantId ?? ''}-${idx}`}
                          className="py-1 flex items-center justify-between gap-2 font-body text-[11.5px] text-[#101010]/85"
                        >
                          <span className="truncate">
                            {item.name} · SIZE {item.size}
                            {item.colorName ? ` · ${item.colorName.toUpperCase()}` : ''} × {item.quantity}
                          </span>
                          <span className="tabular-nums shrink-0">
                            {formatCurrency(item.lineTotal)}
                          </span>
                        </li>
                      ))}
                    </ul>

                    {order.verificationCode && (
                      <OrderQrPassCard
                        orderNumber={order.orderNumber}
                        verificationCode={order.verificationCode}
                        fulfillmentType={order.fulfillmentType}
                        collapsible={true}
                        defaultExpanded={false}
                        compact={true}
                      />
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
