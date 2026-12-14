import { useEffect, useMemo, useRef, useState } from 'react';
import type { BraintreeDropinInstance } from 'braintree-web-drop-in';
import 'braintree-web-drop-in/dropin.css';
import { Check, Copy, RefreshCw } from 'lucide-react';
import { inspectBraintreeClientToken } from '../utils/braintreeToken';

interface BraintreeDropInPanelProps {
  clientToken: string | null;
  loadingToken: boolean;
  tokenError: string | null;
  amountUsd: number;
  paymentMode?: 'live' | 'sandbox' | 'unconfigured';
  onInstanceChange: (instance: BraintreeDropinInstance | null) => void;
  onRequestableChange: (requestable: boolean) => void;
  onPaypalReadyChange?: (ready: boolean) => void;
  onRetryToken: () => void;
}

export function BraintreeDropInPanel({
  clientToken,
  loadingToken,
  tokenError,
  amountUsd,
  paymentMode = 'sandbox',
  onInstanceChange,
  onRequestableChange,
  onPaypalReadyChange,
  onRetryToken,
}: BraintreeDropInPanelProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [copiedTestCard, setCopiedTestCard] = useState(false);
  const formattedAmount = Math.max(0, amountUsd).toFixed(2);
  const tokenStatus = useMemo(
    () => inspectBraintreeClientToken(clientToken),
    [clientToken]
  );

  useEffect(() => {
    onPaypalReadyChange?.(tokenStatus.paypalCheckoutReady);
  }, [onPaypalReadyChange, tokenStatus.paypalCheckoutReady]);

  useEffect(() => {
    if (!clientToken || !containerRef.current) {
      onInstanceChange(null);
      onRequestableChange(false);
      return;
    }

    let cancelled = false;
    let mountedInstance: BraintreeDropinInstance | null = null;
    const targetEl = containerRef.current;
    targetEl.innerHTML = '';

    void import('braintree-web-drop-in')
      .then(async (mod) => {
        if (cancelled) return;
        const dropinApi =
          mod.default ??
          (mod as unknown as typeof import('braintree-web-drop-in').default);
        const instance = await dropinApi.create({
          authorization: clientToken,
          container: targetEl,
          paymentOptionPriority: tokenStatus.paypalCheckoutReady
            ? ['paypal', 'card']
            : ['card'],
          card: {
            cardholderName: {
              required: true,
            },
          },
          ...(tokenStatus.paypalCheckoutReady
            ? {
                paypal: {
                  flow: 'checkout',
                  amount: formattedAmount,
                  currency: 'USD',
                },
              }
            : {}),
        });
        if (cancelled) {
          await instance.teardown().catch(() => undefined);
          return;
        }
        mountedInstance = instance;
        onInstanceChange(instance);
        onRequestableChange(instance.isPaymentMethodRequestable());
        instance.on('paymentMethodRequestable', () => {
          onRequestableChange(true);
        });
        instance.on('noPaymentMethodRequestable', () => {
          onRequestableChange(false);
        });
      })
      .catch(() => {
        if (!cancelled) {
          onInstanceChange(null);
          onRequestableChange(false);
        }
      });

    return () => {
      cancelled = true;
      onInstanceChange(null);
      onRequestableChange(false);
      if (mountedInstance) {
        void mountedInstance.teardown().catch(() => undefined);
      }
      targetEl.innerHTML = '';
    };
  }, [
    clientToken,
    formattedAmount,
    tokenStatus.paypalCheckoutReady,
    onInstanceChange,
    onRequestableChange,
  ]);

  if (loadingToken) {
    return (
      <div className="border border-[#101010]/25 bg-white px-3.5 py-4 font-body text-[12px] text-[#101010]/75">
        LOADING PAYPAL &amp; CARD CHECKOUT WIDGET...
      </div>
    );
  }

  if (tokenError) {
    return (
      <div className="border border-[#991b1b]/40 bg-[#fee2e2] text-[#991b1b] p-3 flex flex-col gap-2">
        <p className="font-body text-[12px] leading-[1.4]">{tokenError}</p>
        <button
          type="button"
          onClick={onRetryToken}
          className="self-start inline-flex items-center gap-1.5 bg-[#101010] text-[#C1FF00] px-3 py-1.5 font-body text-[10px] tracking-[0.04em] cursor-pointer"
        >
          <RefreshCw className="w-3 h-3" aria-hidden="true" />
          <span>RETRY PAYPAL BRAINTREE</span>
        </button>
      </div>
    );
  }

  if (!clientToken) {
    return null;
  }

  const handleCopySandboxCard = async () => {
    try {
      await navigator.clipboard.writeText('4111111111111111');
      setCopiedTestCard(true);
      window.setTimeout(() => setCopiedTestCard(false), 2000);
    } catch {
      setCopiedTestCard(false);
    }
  };

  return (
    <div className="flex flex-col gap-2">
      {paymentMode === 'sandbox' && (
        <div
          data-testid="braintree-sandbox-test-cards"
          className="border border-[#101010]/30 bg-[#E8E7E0] text-[#101010] px-3 py-2 flex flex-wrap items-center justify-between gap-2"
        >
          <p className="font-body text-[11px] leading-[1.4] min-w-0">
            <strong className="tracking-[0.03em]">SANDBOX TEST MODE:</strong>{' '}
            Real cards are declined. Use Visa{' '}
            <span className="font-semibold tabular-nums">4111 1111 1111 1111</span>{' '}
            or Mastercard{' '}
            <span className="font-semibold tabular-nums">5555 5555 5555 4444</span>{' '}
            (exp <span className="tabular-nums">12/29</span>, CVV{' '}
            <span className="tabular-nums">123</span>).
          </p>
          <button
            type="button"
            onClick={() => void handleCopySandboxCard()}
            className="inline-flex items-center gap-1 bg-[#101010] hover:bg-[#262626] text-[#C1FF00] px-2.5 py-1 font-body text-[9.5px] tracking-[0.04em] cursor-pointer shrink-0"
          >
            {copiedTestCard ? (
              <>
                <Check className="w-3 h-3" aria-hidden="true" />
                <span>COPIED 4111</span>
              </>
            ) : (
              <>
                <Copy className="w-3 h-3" aria-hidden="true" />
                <span>COPY 4111 TEST CARD</span>
              </>
            )}
          </button>
        </div>
      )}
      {tokenStatus.paypalStatus === 'sandbox_not_linked' && (
        <div
          data-testid="braintree-paypal-link-notice"
          className="border border-[#101010]/30 bg-[#FEF3C7] text-[#101010] px-3 py-2 font-body text-[11px] leading-[1.4]"
        >
          Credit/Debit Cards are active in Braintree Sandbox below. To also show the PayPal Wallet button, link a PayPal Sandbox Business account under Braintree Control Panel &rarr; Settings &rarr; Processing &rarr; PayPal.
        </div>
      )}
      <div
        data-testid="braintree-dropin-panel"
        className="border border-[#101010] bg-white p-3"
      >
        <div ref={containerRef} />
      </div>
    </div>
  );
}
