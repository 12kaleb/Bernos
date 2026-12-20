import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from 'react';
import jsQR from 'jsqr';
import {
  AlertTriangle,
  Camera,
  Check,
  CheckCircle2,
  ImagePlus,
  QrCode,
  RefreshCw,
  Search,
  ShieldCheck,
  Truck,
  Store,
  X,
} from 'lucide-react';
import {
  findLocalGuestOrderByCode,
  formatOrderStatusLabel,
  type OrderRecordSummary,
  type OrderStatus,
} from '../utils/adminOperations';
import { formatCurrency, formatPaymentMethodLabel } from '../utils/catalog';
import {
  getNextOrderStatusAction,
  matchScannedOrderQr,
  parseOrderQrPayload,
  type QrOrderMatchResult,
} from '../utils/orderManagement';

interface OrderQrScannerModalProps {
  isOpen: boolean;
  onClose: () => void;
  orders: OrderRecordSummary[];
  targetOrder?: OrderRecordSummary | null;
  onLookupRemoteByCode?: (code: string) => Promise<OrderRecordSummary | null>;
  onAdvanceOrderStatus?: (
    order: OrderRecordSummary,
    nextStatus: OrderStatus
  ) => Promise<void>;
  onOrderMatched?: (order: OrderRecordSummary) => void;
}

export function OrderQrScannerModal({
  isOpen,
  onClose,
  orders,
  targetOrder = null,
  onLookupRemoteByCode,
  onAdvanceOrderStatus,
  onOrderMatched,
}: OrderQrScannerModalProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);

  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [manualInput, setManualInput] = useState('');
  const [scanningFile, setScanningFile] = useState(false);
  const [lookingUpRemote, setLookingUpRemote] = useState(false);
  const [updatingStatus, setUpdatingStatus] = useState(false);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [matchResult, setMatchResult] = useState<QrOrderMatchResult | null>(null);

  const stopCamera = useCallback(() => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
  }, []);

  useEffect(() => {
    if (!isOpen) {
      stopCamera();
      setMatchResult(null);
      setCameraError(null);
      setManualInput('');
      setStatusNotice(null);
      return;
    }
    return () => {
      stopCamera();
    };
  }, [isOpen, stopCamera]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  const evaluateScannedPayload = useCallback(
    async (rawQrText: string) => {
      setStatusNotice(null);
      const localResult = matchScannedOrderQr(
        orders,
        rawQrText,
        targetOrder?.id
      );

      if (localResult.matched && localResult.order) {
        stopCamera();
        setMatchResult(localResult);
        onOrderMatched?.(localResult.order);
        return;
      }

      // If not found in local orders list and not locked to a mismatch on targetOrder,
      // check local guest preview & remote backend lookup by verification code.
      const parsed = parseOrderQrPayload(rawQrText);
      if (
        !targetOrder &&
        localResult.reason === 'NOT_FOUND' &&
        parsed.verificationCode
      ) {
        const guestMatch = findLocalGuestOrderByCode(parsed.verificationCode);
        if (guestMatch) {
          const guestChecked = matchScannedOrderQr([guestMatch], rawQrText);
          stopCamera();
          setMatchResult(guestChecked);
          if (guestChecked.matched && guestChecked.order) {
            onOrderMatched?.(guestChecked.order);
          }
          return;
        }

        if (onLookupRemoteByCode) {
          setLookingUpRemote(true);
          try {
            const remoteOrder = await onLookupRemoteByCode(
              parsed.verificationCode
            );
            if (remoteOrder) {
              const remoteChecked = matchScannedOrderQr(
                [remoteOrder],
                rawQrText
              );
              stopCamera();
              setMatchResult(remoteChecked);
              if (remoteChecked.matched && remoteChecked.order) {
                onOrderMatched?.(remoteChecked.order);
              }
              return;
            }
          } catch {
            // Fall through to NOT_FOUND result
          } finally {
            setLookingUpRemote(false);
          }
        }
      }

      setMatchResult(localResult);
    },
    [orders, targetOrder, onLookupRemoteByCode, onOrderMatched, stopCamera]
  );

  const startCamera = useCallback(async () => {
    setCameraError(null);
    setMatchResult(null);
    setStatusNotice(null);

    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== 'function'
    ) {
      setCameraError(
        'Camera capture is not supported in this browser. Upload a QR screenshot or paste the code below.'
      );
      return;
    }

    try {
      stopCamera();
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' } },
        audio: false,
      });
      streamRef.current = stream;
      setCameraActive(true);

      const video = videoRef.current;
      if (video) {
        video.srcObject = stream;
        await video.play();
      }

      const scanFrame = () => {
        const activeVideo = videoRef.current;
        const canvas = canvasRef.current;
        if (!activeVideo || !canvas || !streamRef.current) return;

        if (
          activeVideo.readyState >= activeVideo.HAVE_ENOUGH_DATA &&
          activeVideo.videoWidth > 0 &&
          activeVideo.videoHeight > 0
        ) {
          canvas.width = activeVideo.videoWidth;
          canvas.height = activeVideo.videoHeight;
          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          if (ctx) {
            ctx.drawImage(activeVideo, 0, 0, canvas.width, canvas.height);
            const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
            const decoded = jsQR(imgData.data, imgData.width, imgData.height, {
              inversionAttempts: 'attemptBoth',
            });
            if (decoded && decoded.data) {
              void evaluateScannedPayload(decoded.data);
              return;
            }
          }
        }

        rafRef.current = window.requestAnimationFrame(scanFrame);
      };

      rafRef.current = window.requestAnimationFrame(scanFrame);
    } catch {
      stopCamera();
      setCameraError(
        'Could not access camera. Check camera permissions or upload the customer QR screenshot below.'
      );
    }
  }, [evaluateScannedPayload, stopCamera]);

  const handleUploadQrImage = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    setScanningFile(true);
    setCameraError(null);
    setStatusNotice(null);

    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result ?? ''));
        reader.onerror = () => reject(new Error('Failed to read file'));
        reader.readAsDataURL(file);
      });

      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const imageEl = new Image();
        imageEl.onload = () => resolve(imageEl);
        imageEl.onerror = () => reject(new Error('Unsupported image format'));
        imageEl.src = dataUrl;
      });

      const canvas = canvasRef.current ?? document.createElement('canvas');
      const maxDim = 960;
      const scale = Math.min(1, maxDim / Math.max(img.width, img.height, 1));
      canvas.width = Math.max(1, Math.round(img.width * scale));
      canvas.height = Math.max(1, Math.round(img.height * scale));
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) {
        throw new Error('Canvas 2D context unavailable');
      }

      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const decoded = jsQR(imageData.data, imageData.width, imageData.height, {
        inversionAttempts: 'attemptBoth',
      });

      if (!decoded || !decoded.data) {
        setMatchResult({
          matched: false,
          reason: 'INVALID_QR',
          parsed: { raw: '', format: 'INVALID' },
          message:
            'No readable QR code was detected in that image. Upload a sharper screenshot or enter the code manually.',
        });
        return;
      }

      await evaluateScannedPayload(decoded.data);
    } catch {
      setCameraError(
        'Could not decode that image file. Try a PNG/JPG screenshot of the Account QR Pass.'
      );
    } finally {
      setScanningFile(false);
    }
  };

  const handleManualSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!manualInput.trim()) return;
    void evaluateScannedPayload(manualInput.trim());
  };

  const handleAdvanceMatchedOrder = async (nextStatus: OrderStatus) => {
    if (!matchResult?.order || !onAdvanceOrderStatus) return;
    setUpdatingStatus(true);
    setStatusNotice(null);
    try {
      await onAdvanceOrderStatus(matchResult.order, nextStatus);
      const updatedOrder: OrderRecordSummary = {
        ...matchResult.order,
        status: nextStatus,
      };
      setMatchResult((prev) =>
        prev ? { ...prev, order: updatedOrder } : prev
      );
      setStatusNotice(
        `ORDER #${updatedOrder.orderNumber} UPDATED TO ${formatOrderStatusLabel(nextStatus)}.`
      );
    } catch {
      setCameraError('Could not update order status right now.');
    } finally {
      setUpdatingStatus(false);
    }
  };

  if (!isOpen) return null;

  const matchedOrder = matchResult?.matched ? matchResult.order : undefined;
  const matchedNextAction = matchedOrder
    ? getNextOrderStatusAction(matchedOrder.status, matchedOrder.fulfillmentType)
    : null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="qr-scanner-modal-title"
      data-testid="order-qr-scanner-modal"
      className="fixed inset-0 z-[80] bg-black/70 backdrop-blur-[2px] flex items-center justify-center p-4"
    >
      <div className="w-full max-w-[660px] max-h-[92vh] overflow-y-auto bg-[#F1F0EA] text-[#101010] border-2 border-[#101010] flex flex-col">
        <div className="sticky top-0 z-10 bg-[#101010] text-[#F1F0EA] px-5 py-4 flex items-center justify-between gap-3 border-b border-white/15">
          <div>
            <p className="inline-flex items-center gap-1.5 font-body text-[10.5px] tracking-[0.04em] text-[#C1FF00]">
              <QrCode className="w-3.5 h-3.5" aria-hidden="true" />
              <span>
                {targetOrder
                  ? `TARGETED MATCH · ORDER #${targetOrder.orderNumber}`
                  : 'STUDIO PICK UP & COURIER HANDOFF SCANNER'}
              </span>
            </p>
            <h2
              id="qr-scanner-modal-title"
              className="mt-0.5 font-display font-black text-[22px] tracking-[-0.03em] text-[#F1F0EA]"
            >
              SCAN CUSTOMER ACCOUNT QR CODE
            </h2>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close QR scanner"
            className="inline-flex items-center gap-1.5 bg-[#C1FF00] hover:bg-[#d2ff47] text-[#101010] px-3 py-1.5 font-body text-[11px] font-semibold tracking-[0.04em] cursor-pointer shrink-0"
          >
            <span>CLOSE</span>
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 flex flex-col gap-4">
          {targetOrder && (
            <div className="bg-[#101010] text-[#F1F0EA] px-4 py-3 flex flex-wrap items-center justify-between gap-2">
              <div className="font-body text-[12px]">
                <span className="text-[#C1FF00] font-semibold">
                  VERIFYING ORDER #{targetOrder.orderNumber}
                </span>{' '}
                · {targetOrder.customerName.toUpperCase()} ·{' '}
                {targetOrder.fulfillmentType === 'PICKUP'
                  ? 'STUDIO PICK UP'
                  : 'COURIER DELIVERY'}
              </div>
              <span className="border border-white/25 px-2 py-0.5 font-body text-[10px] tracking-[0.04em]">
                {formatOrderStatusLabel(targetOrder.status)}
              </span>
            </div>
          )}

          {/* Camera + Upload Controls */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => {
                if (cameraActive) {
                  stopCamera();
                } else {
                  void startCamera();
                }
              }}
              className={`inline-flex items-center justify-center gap-2 py-3 px-4 font-body text-[11.5px] font-semibold tracking-[0.04em] cursor-pointer transition-colors ${
                cameraActive
                  ? 'bg-[#991b1b] text-white hover:bg-[#7f1d1d]'
                  : 'bg-[#101010] text-[#C1FF00] hover:bg-[#262626]'
              }`}
            >
              <Camera className="w-4 h-4" aria-hidden="true" />
              <span>
                {cameraActive ? 'STOP LIVE CAMERA' : 'START LIVE CAMERA SCAN'}
              </span>
            </button>

            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              data-testid="qr-scanner-file-input"
              onChange={handleUploadQrImage}
              className="sr-only"
            />
            <button
              type="button"
              disabled={scanningFile}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center justify-center gap-2 border border-[#101010] bg-white hover:bg-[#101010] hover:text-[#C1FF00] text-[#101010] py-3 px-4 font-body text-[11.5px] font-semibold tracking-[0.04em] cursor-pointer transition-colors disabled:opacity-50"
            >
              <ImagePlus className="w-4 h-4" aria-hidden="true" />
              <span>
                {scanningFile
                  ? 'DECODING QR IMAGE...'
                  : 'SCAN QR SCREENSHOT / PHOTO'}
              </span>
            </button>
          </div>

          {/* Live Camera Viewport */}
          <div
            className={`relative bg-[#101010] border border-[#101010] overflow-hidden ${
              cameraActive ? 'block' : 'hidden'
            }`}
          >
            <video
              ref={videoRef}
              playsInline
              muted
              className="w-full max-h-[280px] object-cover block"
            />
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <div className="w-44 h-44 border-2 border-[#C1FF00] shadow-[0_0_0_9999px_rgba(16,16,16,0.45)]" />
            </div>
            <p className="bg-[#101010] text-[#C1FF00] px-3 py-1.5 font-body text-[10.5px] tracking-[0.04em] text-center">
              POINT CAMERA AT CUSTOMER ACCOUNT QR PASS OR RECEIPT
            </p>
          </div>
          <canvas ref={canvasRef} className="hidden" />

          {/* Manual / Keyboard-Wedge Scanner Input */}
          <form onSubmit={handleManualSubmit} className="flex flex-col gap-1.5">
            <label
              htmlFor="qr-manual-payload-input"
              className="font-body text-[10.5px] tracking-[0.04em] text-[#101010]/75"
            >
              OR PASTE / HARDWARE-SCAN QR PAYLOAD OR CODE
            </label>
            <div className="flex gap-2">
              <input
                id="qr-manual-payload-input"
                type="text"
                value={manualInput}
                onChange={(e) => setManualInput(e.target.value)}
                placeholder="BERNOS-ORDER|BRN-4455|BRN-T62050 OR BRN-T62050"
                className="flex-1 bg-white border border-[#101010]/30 focus:border-[#101010] px-3 py-2.5 font-body text-[12px] tracking-[0.03em] text-[#101010] outline-none"
              />
              <button
                type="submit"
                disabled={lookingUpRemote || !manualInput.trim()}
                className="inline-flex items-center gap-1.5 bg-[#C1FF00] hover:bg-[#d2ff47] border border-[#101010] text-[#101010] px-4 py-2.5 font-body text-[11px] font-semibold tracking-[0.04em] cursor-pointer disabled:opacity-45 whitespace-nowrap"
              >
                <Search className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{lookingUpRemote ? 'CHECKING...' : 'VERIFY MATCH'}</span>
              </button>
            </div>
          </form>

          {cameraError && (
            <div
              role="alert"
              className="bg-[#fee2e2] border border-[#991b1b] text-[#991b1b] px-3.5 py-2.5 font-body text-[12px] flex items-start gap-2"
            >
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{cameraError}</span>
            </div>
          )}

          {statusNotice && (
            <div
              role="status"
              className="bg-[#C1FF00] border border-[#101010] text-[#101010] px-3.5 py-2.5 font-body text-[12px] font-semibold flex items-center gap-2"
            >
              <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>{statusNotice}</span>
            </div>
          )}

          {/* Verification Result */}
          {matchResult && (
            <div
              data-testid="qr-scanner-match-result"
              className={`border-2 p-4 flex flex-col gap-3.5 ${
                matchResult.matched
                  ? 'border-[#101010] bg-white'
                  : 'border-[#991b1b] bg-[#fee2e2]'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-current/15 pb-3">
                <div className="flex items-center gap-2">
                  {matchResult.matched ? (
                    <span className="inline-flex items-center gap-1.5 bg-[#C1FF00] border border-[#101010] text-[#101010] px-2.5 py-1 font-body text-[11px] font-bold tracking-[0.04em]">
                      <ShieldCheck className="w-4 h-4" aria-hidden="true" />
                      <span>QR MATCH CONFIRMED</span>
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 bg-[#991b1b] text-white px-2.5 py-1 font-body text-[11px] font-bold tracking-[0.04em]">
                      <AlertTriangle className="w-4 h-4" aria-hidden="true" />
                      <span>NO MATCH / MISMATCH</span>
                    </span>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setMatchResult(null);
                    setStatusNotice(null);
                    setManualInput('');
                  }}
                  className="inline-flex items-center gap-1 border border-[#101010]/30 hover:border-[#101010] bg-white px-2.5 py-1 font-body text-[10px] tracking-[0.04em] text-[#101010] cursor-pointer"
                >
                  <RefreshCw className="w-3 h-3" aria-hidden="true" />
                  <span>SCAN ANOTHER</span>
                </button>
              </div>

              <p
                className={`font-body text-[12.5px] font-medium ${
                  matchResult.matched ? 'text-[#101010]' : 'text-[#991b1b]'
                }`}
              >
                {matchResult.message}
              </p>

              {matchedOrder && (
                <>
                  <div className="bg-[#F8F7F3] border border-[#101010]/20 p-3.5 flex flex-col gap-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-display font-black text-[18px] tracking-[-0.02em] text-[#101010] tabular-nums">
                          #{matchedOrder.orderNumber}
                        </span>
                        <span className="bg-[#101010] text-[#C1FF00] px-2 py-0.5 font-body text-[10px] font-semibold tracking-[0.04em] tabular-nums">
                          {matchedOrder.verificationCode}
                        </span>
                        <span className="inline-flex items-center gap-1 border border-[#101010]/30 bg-white px-2 py-0.5 font-body text-[10px] font-semibold">
                          {matchedOrder.fulfillmentType === 'PICKUP' ? (
                            <Store className="w-3 h-3" aria-hidden="true" />
                          ) : (
                            <Truck className="w-3 h-3" aria-hidden="true" />
                          )}
                          <span>
                            {matchedOrder.fulfillmentType === 'PICKUP'
                              ? 'STUDIO PICK UP'
                              : 'COURIER DELIVERY PICK UP'}
                          </span>
                        </span>
                      </div>
                      <span className="font-display font-black text-[18px] tabular-nums">
                        {formatCurrency(matchedOrder.total)}
                      </span>
                    </div>

                    <p className="font-body text-[12px] text-[#101010]">
                      <strong>{matchedOrder.customerName.toUpperCase()}</strong> ·{' '}
                      {matchedOrder.email} ·{' '}
                      {formatPaymentMethodLabel(
                        matchedOrder.paymentMethod,
                        matchedOrder.paymentStatus
                      )}
                    </p>
                    <p className="font-body text-[11px] text-[#101010]/70">
                      CURRENT STATUS: {formatOrderStatusLabel(matchedOrder.status)}
                    </p>
                  </div>

                  <ul className="divide-y divide-[#101010]/10 border border-[#101010]/15 bg-[#F8F7F3]">
                    {matchedOrder.items.map((item, idx) => (
                      <li
                        key={`${matchedOrder.id}-qr-item-${idx}`}
                        className="px-3 py-2 flex items-center justify-between gap-2 font-body text-[12px]"
                      >
                        <span>
                          {item.name} · SIZE {item.size}
                          {item.colorName ? ` · ${item.colorName.toUpperCase()}` : ''} ×{' '}
                          {item.quantity}
                        </span>
                        <span className="font-semibold tabular-nums">
                          {formatCurrency(item.lineTotal)}
                        </span>
                      </li>
                    ))}
                  </ul>

                  {onAdvanceOrderStatus &&
                    matchedOrder.status !== 'COMPLETED' &&
                    matchedOrder.status !== 'CANCELLED' && (
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        {matchedNextAction &&
                          matchedNextAction.nextStatus !== 'COMPLETED' && (
                            <button
                              type="button"
                              disabled={updatingStatus}
                              onClick={() =>
                                void handleAdvanceMatchedOrder(
                                  matchedNextAction.nextStatus
                                )
                              }
                              className="border border-[#101010] bg-white hover:bg-[#101010] hover:text-[#C1FF00] text-[#101010] px-3.5 py-2 font-body text-[11px] font-semibold tracking-[0.04em] cursor-pointer disabled:opacity-45"
                            >
                              {matchedNextAction.buttonLabel}
                            </button>
                          )}

                        <button
                          type="button"
                          disabled={updatingStatus}
                          onClick={() =>
                            void handleAdvanceMatchedOrder('COMPLETED')
                          }
                          className="inline-flex items-center gap-1.5 bg-[#101010] hover:bg-[#262626] text-[#C1FF00] px-4 py-2 font-body text-[11px] font-semibold tracking-[0.04em] cursor-pointer disabled:opacity-45"
                        >
                          <Check className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>
                            {updatingStatus
                              ? 'UPDATING...'
                              : 'CONFIRM MATCH & HAND OFF'}
                          </span>
                        </button>
                      </div>
                    )}
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
