import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { ChevronDown, ChevronUp, Download, QrCode } from 'lucide-react';
import { encodeOrderQrPayload } from '../utils/orderManagement';
import type { FulfillmentType } from '../utils/catalog';

interface OrderQrPassCardProps {
  orderNumber: string;
  verificationCode: string;
  fulfillmentType: FulfillmentType;
  collapsible?: boolean;
  defaultExpanded?: boolean;
  compact?: boolean;
}

export function OrderQrPassCard({
  orderNumber,
  verificationCode,
  fulfillmentType,
  collapsible = false,
  defaultExpanded = true,
  compact = false,
}: OrderQrPassCardProps) {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [qrError, setQrError] = useState(false);

  const qrPayload = encodeOrderQrPayload(orderNumber, verificationCode);

  useEffect(() => {
    if (!expanded || !qrPayload) return;
    let active = true;
    setQrError(false);

    QRCode.toDataURL(qrPayload, {
      width: 240,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: {
        dark: '#101010',
        light: '#FFFFFF',
      },
    })
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => {
        if (active) setQrError(true);
      });

    return () => {
      active = false;
    };
  }, [expanded, qrPayload]);

  if (!verificationCode.trim() || !orderNumber.trim()) {
    return null;
  }

  const handleDownloadQrPng = () => {
    if (!qrDataUrl) return;
    const anchor = document.createElement('a');
    anchor.href = qrDataUrl;
    anchor.download = `BERNOS-${orderNumber.trim().toUpperCase()}-QR.png`;
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
  };

  const fulfillmentLabel =
    fulfillmentType === 'PICKUP'
      ? 'STUDIO PICK UP QR PASS'
      : 'COURIER DELIVERY QR PASS';

  return (
    <div
      data-testid={`order-qr-pass-${orderNumber.toUpperCase()}`}
      className="border border-[#101010] bg-white text-[#101010]"
    >
      {collapsible ? (
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((prev) => !prev)}
          className="w-full px-3 py-2 bg-[#101010] text-[#F1F0EA] flex items-center justify-between gap-2 font-body text-[10.5px] font-semibold tracking-[0.04em] cursor-pointer hover:bg-[#222222] transition-colors"
        >
          <span className="inline-flex items-center gap-1.5 text-[#C1FF00]">
            <QrCode className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{fulfillmentLabel}</span>
          </span>
          <span className="inline-flex items-center gap-1 text-[#F1F0EA]/85">
            <span>{expanded ? 'HIDE QR' : 'SHOW QR TO SCAN'}</span>
            {expanded ? (
              <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
            )}
          </span>
        </button>
      ) : (
        <div className="px-3 py-2 bg-[#101010] text-[#C1FF00] flex items-center justify-between gap-2 font-body text-[10.5px] font-semibold tracking-[0.04em]">
          <span className="inline-flex items-center gap-1.5">
            <QrCode className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{fulfillmentLabel}</span>
          </span>
          <span className="text-[#F1F0EA]/80 tabular-nums">
            #{orderNumber.toUpperCase()}
          </span>
        </div>
      )}

      {expanded && (
        <div
          className={`flex flex-col sm:flex-row items-center gap-3.5 ${
            compact ? 'p-3' : 'p-3.5'
          }`}
        >
          <div className="bg-white border border-[#101010] p-1.5 shrink-0 flex items-center justify-center">
            {qrError ? (
              <div className="w-[120px] h-[120px] flex items-center justify-center bg-[#E8E7E0] p-2 text-center font-body text-[10px] text-[#991b1b]">
                Could not render QR image.
              </div>
            ) : qrDataUrl ? (
              <img
                src={qrDataUrl}
                alt={`QR verification pass for order ${orderNumber} code ${verificationCode}`}
                data-qr-payload={qrPayload}
                className={
                  compact
                    ? 'w-[116px] h-[116px] block'
                    : 'w-[136px] h-[136px] block'
                }
              />
            ) : (
              <div
                className={`${
                  compact ? 'w-[116px] h-[116px]' : 'w-[136px] h-[136px]'
                } bg-[#F8F7F3] flex items-center justify-center font-body text-[10px] text-[#101010]/60`}
              >
                GENERATING QR...
              </div>
            )}
          </div>

          <div className="min-w-0 flex-1 flex flex-col gap-2 text-center sm:text-left">
            <div>
              <p className="font-body text-[10px] tracking-[0.04em] text-[#101010]/60">
                BERNOS HANDOFF VERIFICATION
              </p>
              <p className="font-display font-black text-[16px] tracking-[-0.02em] text-[#101010] tabular-nums">
                #{orderNumber.toUpperCase()} · {verificationCode.toUpperCase()}
              </p>
            </div>
            <p className="font-body text-[11px] leading-[1.4] text-[#101010]/75">
              {fulfillmentType === 'PICKUP'
                ? 'Show this QR code from your account at Studio Pick Up so Bernos staff can scan & match your order.'
                : 'Show this QR code from your account to your courier / team at handoff to confirm delivery match.'}
            </p>
            {qrDataUrl && (
              <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2">
                <button
                  type="button"
                  onClick={handleDownloadQrPng}
                  className="inline-flex items-center gap-1.5 border border-[#101010] bg-[#F8F7F3] hover:bg-[#101010] hover:text-[#C1FF00] text-[#101010] px-2.5 py-1 font-body text-[10px] font-semibold tracking-[0.04em] transition-colors cursor-pointer"
                >
                  <Download className="w-3 h-3" aria-hidden="true" />
                  <span>SAVE QR (.PNG)</span>
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
