import { useState } from 'react';
import { Tag, X } from 'lucide-react';
import type { PromoValidationQuote } from '../../../../shared/types';
import { validatePromoCodeOnBackend } from '../../utils/backendApi';
import { formatCurrency } from '../../utils/catalog';

export interface PromoCodeBoxProps {
  items: Array<{
    productId: string;
    size: string;
    quantity: number;
    bundleId?: string;
  }>;
  appliedPromo: PromoValidationQuote | null;
  onApplyPromo: (promo: PromoValidationQuote | null) => void;
}

export function PromoCodeBox({
  items,
  appliedPromo,
  onApplyPromo,
}: PromoCodeBoxProps) {
  const [input, setInput] = useState(appliedPromo?.code ?? '');
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleApply = async () => {
    const clean = input.trim().toUpperCase();
    if (!clean) {
      setError('Enter a promo code first.');
      return;
    }
    setChecking(true);
    setError(null);
    try {
      const quote = await validatePromoCodeOnBackend({ code: clean, items });
      onApplyPromo(quote);
      setInput(quote.code);
    } catch (err) {
      onApplyPromo(null);
      setError(
        err instanceof Error ? err.message : 'Promo code could not be applied.'
      );
    } finally {
      setChecking(false);
    }
  };

  const handleClear = () => {
    setInput('');
    setError(null);
    onApplyPromo(null);
  };

  if (appliedPromo) {
    return (
      <div className="border border-[#101010] bg-white px-3 py-2 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Tag className="w-3.5 h-3.5 text-[#101010] shrink-0" aria-hidden="true" />
          <span className="font-body text-[11.5px] font-semibold tracking-[0.03em] text-[#101010] truncate">
            {appliedPromo.code} · -{formatCurrency(appliedPromo.discount)}
          </span>
        </div>
        <button
          type="button"
          onClick={handleClear}
          aria-label={`Remove promo code ${appliedPromo.code}`}
          className="inline-flex items-center gap-1 font-body text-[10px] tracking-[0.03em] text-[#101010]/70 hover:text-[#101010] cursor-pointer shrink-0"
        >
          <span>REMOVE</span>
          <X className="w-3 h-3" aria-hidden="true" />
        </button>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex gap-2">
        <label htmlFor="checkout-promo-input" className="sr-only">
          Promo code
        </label>
        <input
          id="checkout-promo-input"
          type="text"
          value={input}
          onChange={(e) => {
            setInput(e.target.value.toUpperCase());
            if (error) setError(null);
          }}
          placeholder="PROMO CODE"
          className="flex-1 min-w-0 bg-white border border-[#101010]/25 focus:border-[#101010] px-3 py-2 font-body text-[11.5px] tracking-[0.05em] text-[#101010] placeholder:text-[#101010]/45 focus:outline-none uppercase"
        />
        <button
          type="button"
          disabled={checking || !input.trim()}
          onClick={() => void handleApply()}
          className="border border-[#101010] bg-[#101010] hover:bg-[#262626] disabled:bg-[#101010]/35 disabled:border-transparent text-[#C1FF00] px-3.5 py-2 font-body text-[10.5px] font-semibold tracking-[0.04em] cursor-pointer whitespace-nowrap shrink-0"
        >
          {checking ? 'CHECKING...' : 'APPLY'}
        </button>
      </div>
      {error && (
        <p role="alert" className="font-body text-[11px] text-[#991b1b]">
          {error}
        </p>
      )}
    </div>
  );
}
