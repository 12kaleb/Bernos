import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Heart, ShoppingBag, Trash2, X } from 'lucide-react';
import type { ProductItem } from '../data/collection';
import {
  getEffectiveProductStock,
  getEffectiveSizeStockMap,
  type ProductStatsRecord,
} from '../utils/adminOperations';
import { formatUsdPriceString } from '../utils/catalog';
import { ResponsiveImage } from './ResponsiveImage';

const EASE = [0.16, 1, 0.3, 1] as const;

export interface WishlistDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  products: ProductItem[];
  likedProductIds: Set<string>;
  statsMap?: Record<string, ProductStatsRecord>;
  isSignedIn: boolean;
  onToggleLike: (productId: string) => void;
  onAddToBag: (productId: string, size: string) => void;
  onSelectProduct: (product: ProductItem) => void;
  onOpenAuth?: () => void;
  onExploreClothes: () => void;
}

export function WishlistDrawer({
  isOpen,
  onClose,
  products,
  likedProductIds,
  statsMap = {},
  isSignedIn,
  onToggleLike,
  onAddToBag,
  onSelectProduct,
  onOpenAuth,
  onExploreClothes,
}: WishlistDrawerProps) {
  const [selectedSizes, setSelectedSizes] = useState<Record<string, string>>({});
  const [addedFeedbackId, setAddedFeedbackId] = useState<string | null>(null);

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

  const savedProducts = products.filter((p) => likedProductIds.has(p.id));

  const getActiveSize = (product: ProductItem) => {
    const picked = selectedSizes[product.id];
    if (picked && product.sizes.includes(picked)) return picked;
    return product.sizes[1] ?? product.sizes[0] ?? 'M';
  };

  const handleQuickAdd = (product: ProductItem) => {
    const size = getActiveSize(product);
    onAddToBag(product.id, size);
    setAddedFeedbackId(product.id);
    window.setTimeout(() => {
      setAddedFeedbackId((curr) => (curr === product.id ? null : curr));
    }, 1100);
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="wishlist-drawer-title"
          className="fixed inset-0 z-[70] flex justify-end"
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2, ease: EASE }}
            onClick={onClose}
            aria-hidden="true"
            className="fixed inset-0 bg-black/65"
          />

          <motion.div
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={{ duration: 0.28, ease: EASE }}
            className="relative z-10 w-full max-w-[460px] h-full bg-[#F1F0EA] text-[#101010] flex flex-col shadow-2xl"
          >
            <div className="bg-[#101010] text-[#F1F0EA] px-5 sm:px-6 py-4 flex items-center justify-between gap-4 shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <Heart className="w-4 h-4 text-[#C1FF00] fill-[#C1FF00] shrink-0" aria-hidden="true" />
                <h2
                  id="wishlist-drawer-title"
                  className="font-display font-black text-[18px] sm:text-[22px] tracking-[-0.04em] text-[#F1F0EA] whitespace-nowrap tabular-nums"
                >
                  SAVED ({savedProducts.length})
                </h2>
              </div>

              <button
                type="button"
                onClick={onClose}
                aria-label="Close saved wishlist"
                className="inline-flex items-center gap-1.5 bg-[#C1FF00] hover:bg-[#d2ff47] text-[#101010] px-3 sm:px-3.5 py-2 font-body text-[12px] tracking-[0.03em] transition-colors cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
              >
                <span>CLOSE</span>
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            {!isSignedIn && (
              <div className="bg-[#E8E7E0] border-b border-[#101010]/15 px-5 py-3 flex items-center justify-between gap-3 shrink-0">
                <p className="font-body text-[11.5px] leading-[1.35] text-[#101010]/80">
                  Saved pieces are stored on this device. Sign in to sync across devices.
                </p>
                {onOpenAuth && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenAuth();
                    }}
                    className="border border-[#101010] bg-[#101010] text-[#C1FF00] hover:bg-[#262626] px-3 py-1.5 font-body text-[10px] tracking-[0.04em] whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    SIGN IN
                  </button>
                )}
              </div>
            )}

            <div className="flex-1 overflow-y-auto px-5 sm:px-6 py-5">
              {savedProducts.length === 0 ? (
                <div className="h-full min-h-[280px] flex flex-col items-center justify-center text-center gap-4">
                  <Heart className="w-8 h-8 text-[#101010]/25" aria-hidden="true" />
                  <p className="font-display font-black text-[20px] tracking-[-0.02em] text-[#101010]">
                    NO SAVED PIECES YET
                  </p>
                  <p className="font-body text-[13px] text-[#101010]/65 max-w-[260px]">
                    Tap the heart on any garment to keep it ready for your next rotation.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onExploreClothes();
                    }}
                    className="bg-[#101010] hover:bg-[#262626] text-[#C1FF00] px-5 py-2.5 font-body text-[12px] tracking-[0.03em] cursor-pointer"
                  >
                    EXPLORE ARCHIVE
                  </button>
                </div>
              ) : (
                <ul className="divide-y divide-[#101010]/15">
                  {savedProducts.map((product) => {
                    const size = getActiveSize(product);
                    const totalStock = getEffectiveProductStock(product, statsMap);
                    const sizeStockMap = getEffectiveSizeStockMap(product, statsMap);
                    const sizeStock = sizeStockMap
                      ? Math.max(0, sizeStockMap[size] ?? 0)
                      : totalStock;
                    const isOut = sizeStock <= 0;
                    const isAdded = addedFeedbackId === product.id;

                    return (
                      <li key={product.id} className="py-4 first:pt-0 flex gap-3.5">
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            onSelectProduct(product);
                          }}
                          className="w-20 h-24 bg-[#D8D7D2] overflow-hidden shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#101010]"
                          aria-label={`View ${product.name}`}
                        >
                          <ResponsiveImage
                            src={product.image}
                            alt={product.alt}
                            sizes="80px"
                            className="w-full h-full object-cover object-center"
                          />
                        </button>

                        <div className="flex-1 min-w-0 flex flex-col justify-between gap-2">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <button
                                type="button"
                                onClick={() => {
                                  onClose();
                                  onSelectProduct(product);
                                }}
                                className="font-body text-[13px] font-semibold tracking-[0.03em] text-[#101010] hover:underline text-left truncate block w-full cursor-pointer"
                              >
                                {product.name}
                              </button>
                              <p className="font-body text-[11px] text-[#101010]/65 mt-0.5 truncate">
                                {product.specs}
                              </p>
                            </div>
                            <span className="font-body text-[13px] font-semibold tabular-nums text-[#101010] shrink-0">
                              {formatUsdPriceString(product.price)}
                            </span>
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-1" role="group" aria-label={`Select size for ${product.name}`}>
                              {product.sizes.map((s) => (
                                <button
                                  key={s}
                                  type="button"
                                  onClick={() =>
                                    setSelectedSizes((prev) => ({
                                      ...prev,
                                      [product.id]: s,
                                    }))
                                  }
                                  aria-pressed={size === s}
                                  className={`min-w-[26px] h-7 px-1.5 font-body text-[10.5px] tracking-[0.02em] border transition-colors cursor-pointer ${
                                    size === s
                                      ? 'border-[#101010] bg-[#101010] text-[#C1FF00]'
                                      : 'border-[#101010]/20 bg-white text-[#101010] hover:border-[#101010]'
                                  }`}
                                >
                                  {s}
                                </button>
                              ))}
                            </div>

                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => onToggleLike(product.id)}
                                aria-label={`Remove ${product.name} from saved wishlist`}
                                className="inline-flex items-center justify-center w-8 h-8 border border-[#101010]/20 hover:border-[#101010] text-[#101010]/70 hover:text-[#101010] transition-colors cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                              </button>
                              <button
                                type="button"
                                disabled={isOut || Boolean(product.isExclusive)}
                                onClick={() => handleQuickAdd(product)}
                                className="inline-flex items-center gap-1.5 h-8 px-3 bg-[#C1FF00] hover:bg-[#d2ff47] disabled:bg-[#101010]/15 disabled:text-[#101010]/45 text-[#101010] font-body text-[10.5px] font-semibold tracking-[0.03em] transition-colors cursor-pointer disabled:cursor-not-allowed whitespace-nowrap"
                              >
                                <ShoppingBag className="w-3 h-3" aria-hidden="true" />
                                <span>
                                  {isAdded
                                    ? 'ADDED'
                                    : product.isExclusive
                                      ? 'VIP ONLY'
                                      : isOut
                                        ? 'SOLD OUT'
                                        : 'ADD'}
                                </span>
                              </button>
                            </div>
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
