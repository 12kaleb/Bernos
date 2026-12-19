import { useState, type FormEvent } from 'react';
import { Bell, Check } from 'lucide-react';
import { subscribeRestockAlertOnBackend } from '../utils/backendApi';

export interface RestockAlertBoxProps {
  productId: string;
  productName: string;
  size: string;
  defaultEmail?: string;
}

export function RestockAlertBox({
  productId,
  productName,
  size,
  defaultEmail = '',
}: RestockAlertBoxProps) {
  const [email, setEmail] = useState(defaultEmail);
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setError('Enter a valid email address.');
      return;
    }
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      const res = await subscribeRestockAlertOnBackend({
        productId,
        size,
        email: cleanEmail,
      });
      setNotice(
        res.alreadySubscribed
          ? `Already watching ${productName} in size ${size}.`
          : `Saved! We’ll notify ${cleanEmail} when size ${size} restocks.`
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Could not save restock alert.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form
      onSubmit={(e) => void handleSubmit(e)}
      aria-label={`Restock alert for ${productName} size ${size}`}
      className="border border-[#101010]/20 bg-[#E8E7E0] p-3.5 flex flex-col gap-2.5"
    >
      <div className="flex items-center gap-2 font-body text-[11px] font-semibold tracking-[0.03em] text-[#101010]">
        <Bell className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>NOTIFY WHEN SIZE {size} RESTOCKS</span>
      </div>

      {notice ? (
        <p
          role="status"
          className="inline-flex items-center gap-1.5 font-body text-[12px] text-[#101010] bg-[#C1FF00] px-3 py-2 font-medium"
        >
          <Check className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>{notice}</span>
        </p>
      ) : (
        <div className="flex gap-2">
          <input
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@domain.com"
            aria-label="Email address for restock alert"
            className="flex-1 min-w-0 bg-white border border-[#101010]/25 focus:border-[#101010] px-3 py-2 font-body text-[12px] text-[#101010] placeholder:text-[#101010]/45 focus:outline-none"
          />
          <button
            type="submit"
            disabled={submitting}
            className="bg-[#101010] hover:bg-[#262626] disabled:bg-[#101010]/40 text-[#C1FF00] px-3.5 py-2 font-body text-[11px] font-semibold tracking-[0.04em] cursor-pointer whitespace-nowrap shrink-0"
          >
            {submitting ? 'SAVING...' : 'NOTIFY ME'}
          </button>
        </div>
      )}

      {error && (
        <p role="alert" className="font-body text-[11.5px] text-[#991b1b]">
          {error}
        </p>
      )}
    </form>
  );
}
