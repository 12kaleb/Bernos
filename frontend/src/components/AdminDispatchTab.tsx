import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from 'react';
import {
  Camera,
  Check,
  ExternalLink,
  MapPin,
  Pencil,
  Phone,
  QrCode,
  RefreshCw,
  Trash2,
  Truck,
  Upload,
  X,
} from 'lucide-react';
import type { LookbookEntry, ProductItem } from '../data/collection';
import {
  formatOrderStatusLabel,
  normalizeVerificationCode,
  resolveBranchShortLabel,
  type OrderRecordSummary,
  type OrderStatus,
} from '../utils/adminOperations';
import { OrderQrScannerModal } from './OrderQrScannerModal';
import {
  deleteLookbookFrameOnBackend,
  fetchDriverDispatchQueue,
  saveLookbookFrameOnBackend,
  settleDriverHandoffOnBackend,
  uploadImageToBackend,
  type BackendDriverDispatchResponse,
} from '../utils/backendApi';
import {
  formatCurrency,
  formatPaymentMethodLabel,
} from '../utils/catalog';
import {
  MAX_CATALOG_IMAGE_DATA_LENGTH,
  MAX_CATALOG_IMAGE_DIMENSION,
  readImportedImageFileAsDataUrl,
} from '../utils/imageImport';
import {
  buildGoogleMapsPinUrl,
  formatCoordinatesShort,
} from '../utils/mapboxDelivery';

interface AdminDispatchTabProps {
  allProducts: ProductItem[];
  lookbookFrames: LookbookEntry[];
  canManageLookbook?: boolean;
  branchFilter?: string;
  onRefreshLookbook?: () => Promise<void>;
  onUpdateOrderStatus?: (
    orderId: string,
    status: 'OUT_FOR_DELIVERY' | 'COMPLETED'
  ) => Promise<void>;
}

interface LookbookFormState {
  id: string;
  number: string;
  title: string;
  location: string;
  image: string;
  caption: string;
  featuredProductIds: string[];
}

function createEmptyLookbookForm(nextIndex: number): LookbookFormState {
  return {
    id: '',
    number: `LOOK ${String(nextIndex).padStart(2, '0')}`,
    title: '',
    location: 'STUDIO ARCHIVE — FLOOR 02',
    image: '',
    caption: '',
    featuredProductIds: [],
  };
}

export function AdminDispatchTab({
  allProducts,
  lookbookFrames,
  canManageLookbook = false,
  branchFilter,
  onRefreshLookbook,
  onUpdateOrderStatus,
}: AdminDispatchTabProps) {
  const [dispatchData, setDispatchData] =
    useState<BackendDriverDispatchResponse | null>(null);
  const [dispatchLoading, setDispatchLoading] = useState(true);
  const [dispatchError, setDispatchError] = useState<string | null>(null);
  const [handoffCodes, setHandoffCodes] = useState<Record<string, string>>({});
  const [settlingId, setSettlingId] = useState<string | null>(null);
  const [markingDispatchId, setMarkingDispatchId] = useState<string | null>(null);
  const [handoffMessage, setHandoffMessage] = useState<string | null>(null);
  const [qrScannerOpen, setQrScannerOpen] = useState(false);
  const [qrTargetOrder, setQrTargetOrder] =
    useState<OrderRecordSummary | null>(null);

  const [lookForm, setLookForm] = useState<LookbookFormState>(() =>
    createEmptyLookbookForm(lookbookFrames.length + 1)
  );
  const [editingLookId, setEditingLookId] = useState<string | null>(null);
  const [lookUploading, setLookUploading] = useState(false);
  const [lookSaving, setLookSaving] = useState(false);
  const [lookDeletingId, setLookDeletingId] = useState<string | null>(null);
  const [lookError, setLookError] = useState<string | null>(null);
  const [lookNotice, setLookNotice] = useState<string | null>(null);
  const lookFileInputRef = useRef<HTMLInputElement>(null);

  const loadDispatch = useCallback(async (targetBranch = branchFilter) => {
    setDispatchLoading(true);
    setDispatchError(null);
    try {
      const data = await fetchDriverDispatchQueue(targetBranch);
      setDispatchData(data);
    } catch (err) {
      setDispatchError(
        err instanceof Error
          ? err.message
          : 'Could not load driver dispatch queue.'
      );
    } finally {
      setDispatchLoading(false);
    }
  }, [branchFilter]);

  useEffect(() => {
    void loadDispatch(branchFilter);
  }, [branchFilter, loadDispatch]);

  const handleMarkOutForDelivery = async (orderId: string, orderNumber: string) => {
    if (!onUpdateOrderStatus) return;
    setMarkingDispatchId(orderId);
    setDispatchError(null);
    setHandoffMessage(null);
    try {
      await onUpdateOrderStatus(orderId, 'OUT_FOR_DELIVERY');
      setHandoffMessage(
        `ORDER #${orderNumber} MARKED OUT FOR DELIVERY — READY FOR COURIER HANDOFF.`
      );
      await loadDispatch();
    } catch (err) {
      setDispatchError(
        err instanceof Error
          ? err.message
          : 'Could not mark order out for delivery.'
      );
    } finally {
      setMarkingDispatchId(null);
    }
  };

  const handleSettleHandoff = async (orderId: string, orderNumber: string) => {
    const rawCode = handoffCodes[orderId] ?? '';
    const canonical = normalizeVerificationCode(rawCode) || rawCode.trim().toUpperCase();
    if (!canonical) {
      setDispatchError(
        `Enter the customer verification code for order #${orderNumber}.`
      );
      return;
    }

    setSettlingId(orderId);
    setDispatchError(null);
    setHandoffMessage(null);
    try {
      const settled = await settleDriverHandoffOnBackend(orderNumber, canonical);
      if (onUpdateOrderStatus) {
        await onUpdateOrderStatus(orderId, 'COMPLETED').catch(() => {
          // Order may exist only in custom backend
        });
      }
      setHandoffMessage(
        `ORDER #${settled.orderNumber} SETTLED (${formatCurrency(settled.total)} GOODS${settled.driverDeliveryFee > 0 ? ` + ${formatCurrency(settled.driverDeliveryFee)} DRIVER` : ''}).`
      );
      setHandoffCodes((prev) => ({ ...prev, [orderId]: '' }));
      await loadDispatch();
    } catch (err) {
      setDispatchError(
        err instanceof Error ? err.message : 'Could not settle handoff.'
      );
    } finally {
      setSettlingId(null);
    }
  };

  const handleUploadLookImage = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setLookUploading(true);
    setLookError(null);
    try {
      const dataUrl = await readImportedImageFileAsDataUrl(file, {
        maxDimension: MAX_CATALOG_IMAGE_DIMENSION,
        maxLength: MAX_CATALOG_IMAGE_DATA_LENGTH,
      });
      const uploaded = await uploadImageToBackend(dataUrl);
      setLookForm((prev) => ({ ...prev, image: uploaded.url }));
    } catch (err) {
      setLookError(
        err instanceof Error ? err.message : 'Could not upload lookbook photo.'
      );
    } finally {
      setLookUploading(false);
    }
  };

  const handleToggleFeaturedProduct = (productId: string) => {
    setLookForm((prev) => {
      const exists = prev.featuredProductIds.includes(productId);
      const next = exists
        ? prev.featuredProductIds.filter((id) => id !== productId)
        : [...prev.featuredProductIds, productId].slice(0, 6);
      return { ...prev, featuredProductIds: next };
    });
  };

  const handleSaveLookFrame = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setLookError(null);
    setLookNotice(null);
    setLookSaving(true);
    try {
      const saved = await saveLookbookFrameOnBackend({
        id: editingLookId || lookForm.id || undefined,
        number: lookForm.number.trim(),
        title: lookForm.title.trim(),
        location: lookForm.location.trim(),
        image: lookForm.image.trim(),
        caption: lookForm.caption.trim(),
        featuredProductIds: lookForm.featuredProductIds,
      });
      setLookNotice(`${saved.number} — ${saved.title} PUBLISHED TO LOOKBOOK.`);
      setEditingLookId(null);
      setLookForm(createEmptyLookbookForm(lookbookFrames.length + 2));
      if (onRefreshLookbook) {
        await onRefreshLookbook();
      }
    } catch (err) {
      setLookError(
        err instanceof Error ? err.message : 'Could not save lookbook frame.'
      );
    } finally {
      setLookSaving(false);
    }
  };

  const handleStartEditLook = (frame: LookbookEntry) => {
    setEditingLookId(frame.id);
    setLookForm({
      id: frame.id,
      number: frame.number,
      title: frame.title,
      location: frame.location,
      image: frame.image,
      caption: frame.caption,
      featuredProductIds: [...frame.featuredProductIds],
    });
    setLookError(null);
    setLookNotice(null);
  };

  const handleDeleteLookFrame = async (frame: LookbookEntry) => {
    setLookDeletingId(frame.id);
    setLookError(null);
    setLookNotice(null);
    try {
      await deleteLookbookFrameOnBackend(frame.id);
      if (editingLookId === frame.id) {
        setEditingLookId(null);
        setLookForm(createEmptyLookbookForm(lookbookFrames.length));
      }
      setLookNotice(`REMOVED ${frame.number} FROM STOREFRONT LOOKBOOK.`);
      if (onRefreshLookbook) {
        await onRefreshLookbook();
      }
    } catch (err) {
      setLookError(
        err instanceof Error ? err.message : 'Could not delete lookbook frame.'
      );
    } finally {
      setLookDeletingId(null);
    }
  };

  return (
    <div className="flex flex-col gap-8">
      {/* Section 1: Courier Dispatch & Cash Settlement Queue */}
      <section
        aria-labelledby="admin-dispatch-queue-heading"
        className="bg-[#101010] text-[#F1F0EA] border border-[#101010] p-5 sm:p-6 flex flex-col gap-5"
      >
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-white/15 pb-4">
          <div>
            <p className="inline-flex items-center gap-1.5 font-body text-[11px] tracking-[0.04em] text-[#C1FF00]">
              <Truck className="w-3.5 h-3.5" aria-hidden="true" />
              <span>COURIER DROP-OFF &amp; COD VERIFICATION</span>
            </p>
            <h3
              id="admin-dispatch-queue-heading"
              className="mt-1 font-display font-black text-[22px] sm:text-[26px] tracking-[-0.03em] text-[#F1F0EA]"
            >
              ACTIVE DISPATCH QUEUE
            </h3>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {dispatchData && (
              <div className="flex flex-wrap gap-2 font-body text-[11px] tabular-nums">
                <span className="border border-white/20 px-2.5 py-1.5 text-[#F1F0EA]">
                  ACTIVE: {dispatchData.activeQueue.length}
                </span>
                <span className="border border-[#C1FF00]/40 bg-[#C1FF00]/10 px-2.5 py-1.5 text-[#C1FF00]">
                  GOODS DUE: {formatCurrency(dispatchData.totalGoodsDueActive)}
                </span>
                <span className="border border-white/20 px-2.5 py-1.5 text-[#F1F0EA]/85">
                  DRIVER FEES: ${dispatchData.totalDriverFeesActive.toFixed(2)}
                </span>
              </div>
            )}
            <button
              type="button"
              onClick={() => {
                setQrTargetOrder(null);
                setQrScannerOpen(true);
              }}
              className="inline-flex items-center gap-1.5 bg-[#C1FF00] hover:bg-[#d2ff47] text-[#101010] px-3 py-1.5 font-body text-[11px] font-semibold tracking-[0.04em] cursor-pointer"
            >
              <QrCode className="w-3.5 h-3.5" aria-hidden="true" />
              <span>SCAN ACCOUNT QR</span>
            </button>
            <button
              type="button"
              disabled={dispatchLoading}
              onClick={() => void loadDispatch()}
              className="inline-flex items-center gap-1.5 border border-white/25 hover:border-[#C1FF00] hover:text-[#C1FF00] text-[#F1F0EA] px-3 py-1.5 font-body text-[11px] tracking-[0.04em] cursor-pointer disabled:opacity-50"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${dispatchLoading ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>REFRESH</span>
            </button>
          </div>
        </div>

        {handoffMessage && (
          <p
            role="status"
            className="bg-[#C1FF00] text-[#101010] px-4 py-2.5 font-body text-[12px] font-semibold tracking-[0.03em]"
          >
            {handoffMessage}
          </p>
        )}

        {dispatchError && (
          <p
            role="alert"
            className="bg-[#7f1d1d]/40 border border-[#f87171]/40 text-[#fca5a5] px-4 py-2.5 font-body text-[12px]"
          >
            {dispatchError}
          </p>
        )}

        {dispatchLoading ? (
          <p className="font-body text-[12.5px] text-[#F1F0EA]/70 py-3">
            Loading backend dispatch queue...
          </p>
        ) : !dispatchData || dispatchData.activeQueue.length === 0 ? (
          <div className="bg-[#1B1B1B] border border-white/15 p-5 font-body text-[13px] text-[#F1F0EA]/75">
            No active courier deliveries awaiting handoff right now. Completed{' '}
            {dispatchData?.completedCount ?? 0} total orders on server.
          </div>
        ) : (
          <ul className="flex flex-col gap-4">
            {dispatchData.activeQueue.map((order) => (
              <li
                key={order.id}
                className="bg-[#F8F7F3] text-[#101010] border-2 border-white/20 p-4 sm:p-5 flex flex-col gap-3.5"
              >
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#101010]/15 pb-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="bg-[#101010] text-[#C1FF00] px-2 py-0.5 font-body text-[11px] font-semibold tracking-[0.04em] tabular-nums">
                        #{order.orderNumber}
                      </span>
                      <span className="border border-[#101010]/30 bg-white text-[#101010] px-2 py-0.5 font-body text-[10px] font-semibold tracking-[0.04em]">
                        {order.branchName || resolveBranchShortLabel(order.branchId)}
                      </span>
                      <span className="bg-[#E8E7E0] text-[#101010] px-2 py-0.5 font-body text-[10px] font-semibold tracking-[0.04em]">
                        {formatOrderStatusLabel(order.status)}
                      </span>
                      <span className="bg-[#C1FF00] text-[#101010] px-2 py-0.5 font-body text-[10px] font-semibold tracking-[0.04em] tabular-nums">
                        {order.deliveryDistanceKm} KM · $
                        {order.driverDeliveryFee.toFixed(2)} DRIVER
                      </span>
                    </div>
                    <p className="mt-2 font-display font-black text-[18px] tracking-[-0.02em] text-[#101010]">
                      {order.customerName.toUpperCase()}
                    </p>
                    <p className="font-body text-[12px] text-[#101010]/80">
                      {order.shippingAddress}
                    </p>
                    {order.customerPhone && (
                      <a
                        href={`tel:${order.customerPhone.replace(/\s+/g, '')}`}
                        className="mt-1 inline-flex items-center gap-1.5 font-body text-[11.5px] font-semibold text-[#101010] underline underline-offset-4"
                      >
                        <Phone className="w-3 h-3" aria-hidden="true" />
                        <span>CALL {order.customerPhone}</span>
                      </a>
                    )}
                    {order.deliveryNote && (
                      <p className="mt-1.5 bg-[#E8E7E0] border-l-2 border-[#101010] px-2.5 py-1.5 font-body text-[11.5px] text-[#101010]">
                        <strong>NOTE:</strong> {order.deliveryNote}
                      </p>
                    )}
                  </div>

                  <div className="text-right tabular-nums shrink-0">
                    <span className="block font-body text-[10px] tracking-[0.04em] text-[#101010]/65">
                      {order.paymentStatus === 'PAID'
                        ? 'GOODS PRE-PAID (BRAINTREE)'
                        : 'GOODS TO COLLECT'}
                    </span>
                    <span className="font-display font-black text-[22px] text-[#101010]">
                      {order.paymentStatus === 'PAID'
                        ? '$0 DUE GOODS'
                        : formatCurrency(order.total)}
                    </span>
                    <div className="mt-1">
                      <span className="inline-block border border-[#101010]/25 bg-white px-2 py-0.5 font-body text-[9.5px] font-semibold tracking-[0.04em] text-[#101010]">
                        {formatPaymentMethodLabel(
                          order.paymentMethod,
                          order.paymentStatus
                        )}
                      </span>
                    </div>
                    {order.deliveryCoordinates && (
                      <div className="mt-1.5">
                        <a
                          href={buildGoogleMapsPinUrl(order.deliveryCoordinates)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 bg-[#101010] hover:bg-[#262626] text-[#C1FF00] px-2.5 py-1 font-body text-[10px] font-semibold tracking-[0.04em]"
                        >
                          <MapPin className="w-3 h-3" aria-hidden="true" />
                          <span>
                            OPEN PIN ({formatCoordinatesShort(order.deliveryCoordinates)})
                          </span>
                          <ExternalLink className="w-3 h-3" aria-hidden="true" />
                        </a>
                      </div>
                    )}
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <p className="font-body text-[11.5px] text-[#101010]/75">
                    {order.items
                      .map((i) => `${i.name} (${i.size}×${i.quantity})`)
                      .join(', ')}
                  </p>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {(order.status === 'CONFIRMED' ||
                      order.status === 'PROCESSING') &&
                      onUpdateOrderStatus && (
                        <button
                          type="button"
                          disabled={markingDispatchId === order.id}
                          onClick={() =>
                            void handleMarkOutForDelivery(
                              order.id,
                              order.orderNumber
                            )
                          }
                          className="inline-flex items-center gap-1.5 border border-[#101010] bg-[#C1FF00] hover:bg-[#d2ff47] text-[#101010] px-3 py-2 font-body text-[11px] font-semibold tracking-[0.04em] cursor-pointer disabled:opacity-50 whitespace-nowrap"
                        >
                          <Truck className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>
                            {markingDispatchId === order.id
                              ? 'DISPATCHING...'
                              : 'MARK OUT FOR DELIVERY'}
                          </span>
                        </button>
                      )}
                    <button
                      type="button"
                      onClick={() => {
                        setQrTargetOrder(order);
                        setQrScannerOpen(true);
                      }}
                      className="inline-flex items-center gap-1.5 border border-[#101010] bg-white hover:bg-[#C1FF00] text-[#101010] px-3 py-2 font-body text-[11px] font-semibold tracking-[0.04em] cursor-pointer whitespace-nowrap"
                    >
                      <QrCode className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>SCAN QR</span>
                    </button>
                    <label
                      htmlFor={`handoff-code-${order.id}`}
                      className="sr-only"
                    >
                      Verification code for {order.orderNumber}
                    </label>
                    <input
                      id={`handoff-code-${order.id}`}
                      type="text"
                      maxLength={20}
                      value={handoffCodes[order.id] ?? ''}
                      onChange={(e) =>
                        setHandoffCodes((prev) => ({
                          ...prev,
                          [order.id]: e.target.value.toUpperCase(),
                        }))
                      }
                      placeholder="BRN-XXXXXX"
                      className="w-[140px] bg-white border border-[#101010] px-3 py-2 font-body text-[12px] tracking-[0.05em] text-[#101010] uppercase focus:outline-none"
                    />
                    <button
                      type="button"
                      disabled={
                        settlingId === order.id ||
                        order.status !== 'OUT_FOR_DELIVERY'
                      }
                      title={
                        order.status !== 'OUT_FOR_DELIVERY'
                          ? 'Mark order OUT FOR DELIVERY before settling handoff'
                          : 'Confirm code and complete courier handoff'
                      }
                      onClick={() =>
                        void handleSettleHandoff(order.id, order.orderNumber)
                      }
                      className="inline-flex items-center gap-1.5 bg-[#101010] hover:bg-[#262626] text-[#C1FF00] px-3.5 py-2 font-body text-[11px] font-semibold tracking-[0.04em] cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap"
                    >
                      <Check className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>
                        {settlingId === order.id
                          ? 'SETTLING...'
                          : 'SETTLE HANDOFF'}
                      </span>
                    </button>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Section 2: Lookbook Frame Studio (Root Admin Only) */}
      {canManageLookbook ? (
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        <form
          onSubmit={handleSaveLookFrame}
          noValidate
          className="lg:col-span-6 bg-[#F8F7F3] border border-[#101010]/20 p-5 sm:p-6 flex flex-col gap-4"
        >
          <div className="border-b border-[#101010]/15 pb-3 flex items-center justify-between gap-2">
            <div>
              <p className="inline-flex items-center gap-1.5 font-body text-[11px] tracking-[0.04em] text-[#101010]/65">
                <Camera className="w-3.5 h-3.5" aria-hidden="true" />
                <span>EDITORIAL LOOKBOOK CMS</span>
              </p>
              <h3 className="mt-0.5 font-display font-black text-[22px] tracking-[-0.03em] text-[#101010]">
                {editingLookId ? 'EDIT LOOKBOOK FRAME' : 'ADD LOOKBOOK FRAME'}
              </h3>
            </div>
            {editingLookId && (
              <button
                type="button"
                onClick={() => {
                  setEditingLookId(null);
                  setLookForm(createEmptyLookbookForm(lookbookFrames.length + 1));
                }}
                className="border border-[#101010]/30 hover:border-[#101010] px-2.5 py-1 font-body text-[10px] tracking-[0.04em] text-[#101010] cursor-pointer"
              >
                CANCEL EDIT
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="look-number-input"
                className="block font-body text-[11px] tracking-[0.04em] text-[#101010] mb-1"
              >
                LOOK NUMBER *
              </label>
              <input
                id="look-number-input"
                type="text"
                maxLength={24}
                value={lookForm.number}
                onChange={(e) =>
                  setLookForm((prev) => ({ ...prev, number: e.target.value }))
                }
                placeholder="LOOK 04"
                className="w-full bg-white border border-[#101010]/25 focus:border-[#101010] px-3 py-2 font-body text-[13px] text-[#101010] focus:outline-none"
              />
            </div>
            <div>
              <label
                htmlFor="look-title-input"
                className="block font-body text-[11px] tracking-[0.04em] text-[#101010] mb-1"
              >
                TITLE *
              </label>
              <input
                id="look-title-input"
                type="text"
                maxLength={80}
                value={lookForm.title}
                onChange={(e) =>
                  setLookForm((prev) => ({ ...prev, title: e.target.value }))
                }
                placeholder="NOCTURNE ARCHIVE DROP"
                className="w-full bg-white border border-[#101010]/25 focus:border-[#101010] px-3 py-2 font-body text-[13px] text-[#101010] focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="look-location-input"
              className="block font-body text-[11px] tracking-[0.04em] text-[#101010] mb-1"
            >
              SHOOT LOCATION *
            </label>
            <input
              id="look-location-input"
              type="text"
              maxLength={80}
              value={lookForm.location}
              onChange={(e) =>
                setLookForm((prev) => ({ ...prev, location: e.target.value }))
              }
              placeholder="ADDIS / STUDIO ROOFTOP 03"
              className="w-full bg-white border border-[#101010]/25 focus:border-[#101010] px-3 py-2 font-body text-[13px] text-[#101010] focus:outline-none"
            />
          </div>

          <div>
            <label
              htmlFor="look-image-input"
              className="block font-body text-[11px] tracking-[0.04em] text-[#101010] mb-1"
            >
              EDITORIAL PHOTO *
            </label>
            <input
              ref={lookFileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif"
              onChange={handleUploadLookImage}
              className="sr-only"
            />
            <div className="flex flex-wrap items-center gap-2 mb-2">
              <button
                type="button"
                disabled={lookUploading}
                onClick={() => lookFileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 bg-[#101010] hover:bg-[#262626] text-[#C1FF00] px-3.5 py-2 font-body text-[11px] font-semibold tracking-[0.04em] cursor-pointer disabled:opacity-50"
              >
                <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                <span>
                  {lookUploading ? 'UPLOADING PHOTO...' : 'UPLOAD PHOTO TO SERVER'}
                </span>
              </button>
              {lookForm.image && (
                <button
                  type="button"
                  onClick={() => setLookForm((prev) => ({ ...prev, image: '' }))}
                  className="inline-flex items-center gap-1 border border-[#101010]/25 px-2.5 py-2 font-body text-[10px] text-[#101010]/75 hover:text-[#991b1b] cursor-pointer"
                >
                  <X className="w-3 h-3" aria-hidden="true" />
                  <span>CLEAR</span>
                </button>
              )}
            </div>
            <input
              id="look-image-input"
              type="text"
              value={lookForm.image}
              onChange={(e) =>
                setLookForm((prev) => ({ ...prev, image: e.target.value }))
              }
              placeholder="/api/uploads/... or /images/lookbook-01.png or https://..."
              className="w-full bg-white border border-[#101010]/25 focus:border-[#101010] px-3 py-2 font-body text-[13px] text-[#101010] focus:outline-none"
            />
          </div>

          <div>
            <label
              htmlFor="look-caption-input"
              className="block font-body text-[11px] tracking-[0.04em] text-[#101010] mb-1"
            >
              EDITORIAL CAPTION *
            </label>
            <textarea
              id="look-caption-input"
              rows={2}
              maxLength={320}
              value={lookForm.caption}
              onChange={(e) =>
                setLookForm((prev) => ({ ...prev, caption: e.target.value }))
              }
              placeholder="480 GSM fleece layered over enzyme-washed utility cargo."
              className="w-full bg-white border border-[#101010]/25 focus:border-[#101010] px-3 py-2 font-body text-[13px] text-[#101010] focus:outline-none"
            />
          </div>

          <div>
            <span className="block font-body text-[11px] tracking-[0.04em] text-[#101010] mb-1.5">
              TAG SHOPPABLE PIECES ({lookForm.featuredProductIds.length}/6)
            </span>
            <div className="flex flex-wrap gap-1.5 max-h-[120px] overflow-y-auto p-2 bg-white border border-[#101010]/15">
              {allProducts.map((item) => {
                const active = lookForm.featuredProductIds.includes(item.id);
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => handleToggleFeaturedProduct(item.id)}
                    className={`border px-2 py-1 font-body text-[10px] tracking-[0.03em] cursor-pointer ${
                      active
                        ? 'border-[#101010] bg-[#101010] text-[#C1FF00]'
                        : 'border-[#101010]/20 bg-[#F8F7F3] text-[#101010] hover:border-[#101010]'
                    }`}
                  >
                    {item.name}
                  </button>
                );
              })}
            </div>
          </div>

          {lookNotice && (
            <p
              role="status"
              className="bg-[#C1FF00]/40 border border-[#101010] px-3.5 py-2 font-body text-[12px] text-[#101010]"
            >
              {lookNotice}
            </p>
          )}
          {lookError && (
            <p
              role="alert"
              className="bg-[#fee2e2] border border-[#991b1b]/30 px-3.5 py-2 font-body text-[12px] text-[#991b1b]"
            >
              {lookError}
            </p>
          )}

          <button
            type="submit"
            disabled={lookSaving}
            className="w-full bg-[#101010] hover:bg-[#262626] text-[#C1FF00] py-3.5 px-5 font-body text-[12px] font-semibold tracking-[0.04em] cursor-pointer disabled:opacity-50"
          >
            {lookSaving
              ? 'SAVING LOOKBOOK FRAME...'
              : editingLookId
                ? 'UPDATE LOOKBOOK FRAME'
                : 'PUBLISH LOOKBOOK FRAME'}
          </button>
        </form>

        <div className="lg:col-span-6 bg-[#F8F7F3] border border-[#101010]/20 p-5 sm:p-6 flex flex-col gap-4">
          <div className="border-b border-[#101010]/15 pb-3">
            <p className="font-body text-[11px] tracking-[0.04em] text-[#101010]/65">
              LIVE ON STOREFRONT
            </p>
            <h3 className="mt-0.5 font-display font-black text-[22px] tracking-[-0.03em] text-[#101010]">
              LOOKBOOK FRAMES ({lookbookFrames.length})
            </h3>
          </div>

          {lookbookFrames.length === 0 ? (
            <p className="font-body text-[13px] text-[#101010]/70 py-2">
              No active lookbook frames. Publish a frame on the left to showcase editorial imagery.
            </p>
          ) : (
            <ul className="divide-y divide-[#101010]/15">
              {lookbookFrames.map((frame) => (
                <li
                  key={frame.id}
                  className="py-3.5 flex items-start justify-between gap-3"
                >
                  <div className="flex items-start gap-3 min-w-0">
                    <img
                      src={frame.image}
                      alt={frame.alt}
                      referrerPolicy="no-referrer"
                      className="w-16 h-12 object-cover bg-[#D8D7D2] shrink-0"
                    />
                    <div className="min-w-0">
                      <p className="font-body text-[10px] tracking-[0.04em] text-[#101010]/65">
                        {frame.number} · {frame.location}
                      </p>
                      <p className="font-body text-[13px] font-semibold text-[#101010] truncate">
                        {frame.title}
                      </p>
                      <p className="font-body text-[11px] text-[#101010]/70 truncate">
                        {frame.featuredProductIds.length} tagged garment
                        {frame.featuredProductIds.length === 1 ? '' : 's'}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleStartEditLook(frame)}
                      aria-label={`Edit ${frame.title}`}
                      className="border border-[#101010]/25 hover:border-[#101010] px-2.5 py-1.5 font-body text-[10px] tracking-[0.03em] text-[#101010] cursor-pointer inline-flex items-center gap-1"
                    >
                      <Pencil className="w-3 h-3" aria-hidden="true" />
                      <span>EDIT</span>
                    </button>
                    <button
                      type="button"
                      disabled={lookDeletingId === frame.id}
                      onClick={() => void handleDeleteLookFrame(frame)}
                      aria-label={`Delete ${frame.title}`}
                      className="p-1.5 border border-[#101010]/25 hover:border-[#991b1b] hover:text-[#991b1b] text-[#101010]/75 cursor-pointer disabled:opacity-40"
                    >
                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
      ) : (
        <div className="bg-[#E8E7E0] border border-[#101010]/20 p-5 flex flex-col gap-1.5">
          <p className="font-body text-[11px] font-semibold tracking-[0.04em] text-[#101010]">
            EDITORIAL LOOKBOOK CMS — ROOT ADMIN ONLY
          </p>
          <p className="font-body text-[12px] leading-[1.5] text-[#101010]/75">
            Adding, editing, and removing homepage lookbook frames is restricted to the verified Root Administrator account. Use the Active Courier Dispatch Queue above to scan customer QR passes and settle deliveries.
          </p>
        </div>
      )}

      <OrderQrScannerModal
        isOpen={qrScannerOpen}
        onClose={() => {
          setQrScannerOpen(false);
          setQrTargetOrder(null);
        }}
        orders={dispatchData?.activeQueue ?? []}
        targetOrder={qrTargetOrder}
        onOrderMatched={(matched) => {
          setHandoffCodes((prev) => ({
            ...prev,
            [matched.id]: matched.verificationCode,
          }));
        }}
        onAdvanceOrderStatus={async (matched, nextStatus: OrderStatus) => {
          if (nextStatus === 'COMPLETED') {
            const settled = await settleDriverHandoffOnBackend(
              matched.orderNumber,
              matched.verificationCode
            );
            if (onUpdateOrderStatus) {
              await onUpdateOrderStatus(matched.id, 'COMPLETED').catch(() => {});
            }
            setHandoffMessage(
              `QR VERIFIED & SETTLED #${settled.orderNumber} (${formatCurrency(settled.total)} GOODS${settled.driverDeliveryFee > 0 ? ` + ${formatCurrency(settled.driverDeliveryFee)} DRIVER` : ''}).`
            );
            await loadDispatch();
          }
        }}
      />
    </div>
  );
}
