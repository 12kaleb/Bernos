import { AnimatePresence, motion } from 'motion/react';
import { X } from 'lucide-react';
import type { ProductItem } from '../data/collection';

export interface BagToastItem {
  id: number;
  product: ProductItem;
  size: string;
  bundleSummary?: {
    pieceCount: number;
    discountPercent: number;
    finalPrice: string;
  };
}

interface BagToastProps {
  toast: BagToastItem | null;
  onDismiss: () => void;
  onOpenCart: () => void;
}

export function BagToast({ toast, onDismiss, onOpenCart }: BagToastProps) {
  return (
    <div
      aria-live="polite"
      className="fixed bottom-4 right-4 sm:bottom-6 sm:right-6 z-[75] pointer-events-none"
    >
      <AnimatePresence>
        {toast && (
          <motion.div
            key={toast.id}
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 12 }}
            transition={{ duration: 0.25, ease: [0.16, 1, 0.3, 1] }}
            role="status"
            className="pointer-events-auto w-[calc(100vw-2rem)] sm:w-[360px] bg-[#101010] text-[#F1F0EA] border border-[#C1FF00] p-3.5 shadow-2xl flex items-center gap-3"
          >
            <div className="w-12 h-14 bg-[#262626] shrink-0 overflow-hidden">
              <img
                src={toast.product.image}
                alt={toast.product.alt}
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover object-center"
              />
            </div>

            <div className="flex-1 min-w-0">
              <p className="font-body text-[10px] tracking-[0.04em] text-[#C1FF00]">
                {toast.bundleSummary
                  ? `ADDED ${toast.bundleSummary.pieceCount}-PIECE FIT · ${toast.bundleSummary.discountPercent}% OFF`
                  : 'ADDED TO BAG'}
              </p>
              <p className="mt-0.5 font-body text-[13px] tracking-[0.02em] text-[#F1F0EA] truncate">
                {toast.bundleSummary
                  ? `${toast.product.name} + ${toast.bundleSummary.pieceCount - 1} MORE`
                  : toast.product.name}
              </p>
              <p className="font-body text-[11px] tracking-[0.02em] text-[#F1F0EA]/70 tabular-nums">
                {toast.bundleSummary
                  ? `BUNDLE TOTAL ${toast.bundleSummary.finalPrice}`
                  : `SIZE ${toast.size} · ${toast.product.price}`}
              </p>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => {
                  onDismiss();
                  onOpenCart();
                }}
                className="bg-[#C1FF00] hover:bg-[#d2ff47] text-[#101010] px-2.5 py-2 font-body text-[11px] tracking-[0.03em] transition-colors cursor-pointer whitespace-nowrap"
              >
                VIEW BAG
              </button>
              <button
                type="button"
                onClick={onDismiss}
                aria-label="Dismiss bag notification"
                className="p-1.5 text-[#F1F0EA]/60 hover:text-[#F1F0EA] transition-colors cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
