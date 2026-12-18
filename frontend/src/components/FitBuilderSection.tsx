import { useRef, useState } from 'react';
import { motion } from 'motion/react';
import { ArrowUpRight, Ruler } from 'lucide-react';
import {
  ALL_CLOTHES,
  FIT_MODEL_PROFILES,
  FIT_PRESETS,
  FIT_SLOT_CATEGORIES,
  type FitPreset,
  type FitSlotCategory,
  type ModelGender,
  type ProductItem,
} from '../data/collection';
import {
  canAddFitBundleToBag,
  type ProductStatsRecord,
} from '../utils/adminOperations';
import {
  calculateFitBundleQuote,
  formatCurrency,
  type BagEntry,
  type FitSelectionMap,
} from '../utils/catalog';
import { findMatchingPresetId } from '../utils/fitPreview';
import {
  resolveVisibleOriginRect,
  toFlyRect,
  type FlyOriginPayload,
} from '../utils/flyToBag';
import { fitPresetToSelectionMap } from '../utils/styledFits';
import { SizeGuideModal } from './SizeGuideModal';
import { StudioDummyPreview } from './StudioDummyPreview';

const EASE = [0.16, 1, 0.3, 1] as const;

interface FitBuilderSectionProps {
  products?: ProductItem[];
  presets?: FitPreset[];
  gender: ModelGender;
  onChangeGender: (gender: ModelGender) => void;
  selections: FitSelectionMap;
  onChangeSelections: (next: FitSelectionMap) => void;
  onAddFitToBag: (selections: FitSelectionMap, origin?: FlyOriginPayload) => void;
  onSelectProduct: (product: ProductItem) => void;
  statsMap?: Record<string, ProductStatsRecord>;
  bag?: BagEntry[];
  hasExclusiveAccess?: boolean;
  remainingDropUnits?: number;
}

export function FitBuilderSection({
  products = ALL_CLOTHES,
  presets = FIT_PRESETS,
  gender,
  onChangeGender,
  selections,
  onChangeSelections,
  onAddFitToBag,
  onSelectProduct,
  statsMap = {},
  bag = [],
  hasExclusiveAccess = true,
  remainingDropUnits,
}: FitBuilderSectionProps) {
  const [isSizeGuideOpen, setIsSizeGuideOpen] = useState(false);
  const stageContainerRef = useRef<HTMLDivElement | null>(null);
  const addFitButtonRef = useRef<HTMLButtonElement | null>(null);
  const productById = new Map(products.map((p) => [p.id, p]));
  const matchedPresetId = findMatchingPresetId(selections, presets);
  const activePreset =
    presets.find((preset) => preset.id === matchedPresetId) ??
    presets[0] ??
    null;
  const activePresetId = activePreset?.id ?? null;
  const displaySelections =
    matchedPresetId || !activePreset
      ? selections
      : fitPresetToSelectionMap(activePreset, products);

  const outerwear = displaySelections.OUTERWEAR
    ? (productById.get(displaySelections.OUTERWEAR.productId) ?? null)
    : null;
  const top = displaySelections.TOPS
    ? (productById.get(displaySelections.TOPS.productId) ?? null)
    : null;
  const bottoms = displaySelections.BOTTOMS
    ? (productById.get(displaySelections.BOTTOMS.productId) ?? null)
    : null;

  const selectedSizes: Partial<Record<FitSlotCategory, string>> = {
    OUTERWEAR: displaySelections.OUTERWEAR?.size,
    TOPS: displaySelections.TOPS?.size,
    BOTTOMS: displaySelections.BOTTOMS?.size,
  };

  const selectedPieces = FIT_SLOT_CATEGORIES.flatMap((slot) => {
    const choice = displaySelections[slot];
    if (!choice) return [];
    const product = productById.get(choice.productId);
    if (!product) return [];
    return [{ slot, product, size: choice.size }];
  });

  const quote = calculateFitBundleQuote(displaySelections, products);
  const bundleStock = canAddFitBundleToBag(
    displaySelections,
    products,
    bag,
    statsMap,
    hasExclusiveAccess,
    remainingDropUnits
  );
  const isDropAllocationCapped =
    bundleStock.exclusiveLockedNames.length > 0 && hasExclusiveAccess;
  const modelProfile = FIT_MODEL_PROFILES[gender];

  const handleApplyPreset = (preset: FitPreset) => {
    onChangeSelections(fitPresetToSelectionMap(preset, products));
  };

  return (
    <section
      id="fit-builder"
      aria-labelledby="fit-builder-heading"
      className="w-full bg-[#E8E7E0] text-[#101010] border-t border-[#101010]/15 px-5 sm:px-8 py-14 sm:py-20 scroll-mt-[84px]"
    >
      <div className="max-w-[1320px] mx-auto grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-center">
        {/* Left Men / Women Lookbook Model Stage */}
        <motion.div
          initial={{ opacity: 0, y: 24 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, amount: 0.02 }}
          transition={{ duration: 0.55, ease: EASE }}
          className="lg:col-span-5 flex flex-col gap-3 w-full max-w-[445px] mx-auto lg:mx-0"
        >
          <div className="flex items-center justify-between gap-2">
            <div
              role="group"
              aria-label="Preview fit on Men or Women model"
              className="inline-flex border border-[#101010]"
            >
              {(['MEN', 'WOMEN'] as ModelGender[]).map((g) => {
                const active = gender === g;
                return (
                  <button
                    key={g}
                    type="button"
                    onClick={() => onChangeGender(g)}
                    aria-pressed={active}
                    className={`px-3.5 py-2 font-body text-[11px] sm:text-[12px] tracking-[0.03em] transition-colors cursor-pointer whitespace-nowrap ${
                      active
                        ? 'bg-[#101010] text-[#C1FF00]'
                        : 'bg-transparent text-[#101010] hover:bg-[#101010]/10'
                    }`}
                  >
                    {g} MODEL
                  </button>
                );
              })}
            </div>

            <span className="font-body text-[11px] tracking-[0.03em] text-[#101010]/70 whitespace-nowrap">
              {modelProfile.height}
            </span>
          </div>

          <div ref={stageContainerRef}>
            <StudioDummyPreview
              gender={gender}
              outerwear={outerwear}
              top={top}
              bottoms={bottoms}
              selectedSizes={selectedSizes}
              wholeImage={activePreset?.image ?? null}
              wholeImageAlt={
                activePreset ? `${activePreset.name} styled fit look` : undefined
              }
              compact
            />
          </div>
        </motion.div>

        {/* Right Editorial Overview, Look Switcher & Bundle Checkout Bar */}
        <motion.div
          initial={{ opacity: 0, y: 24 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, amount: 0.02 }}
          transition={{ duration: 0.55, delay: 0.08, ease: EASE }}
          className="lg:col-span-7 flex flex-col gap-7"
        >
          <div>
            <p className="font-body text-[12px] tracking-[0.04em] text-[#101010]/70">
              BERNOS STYLED FITS · 10% OFF 2 PIECES · 15% OFF 3 PIECES
            </p>
            <h2
              id="fit-builder-heading"
              className="mt-2 font-display font-black text-[34px] sm:text-[48px] leading-[1] tracking-[-0.04em] text-[#101010]"
            >
              HOUSE SUGGESTED FITS.
            </h2>
            <p className="mt-4 font-body text-[15px] sm:text-[16px] leading-[1.6] text-[#101010]/80 max-w-lg">
              Curated uniforms styled by Bernos on our Men and Women studio
              models. Pick a look below and add it straight to your bag.
            </p>
          </div>

          {/* Preset Selector */}
          <div className="flex flex-col gap-3">
            <div className="flex items-center justify-between gap-3">
              <span className="font-body text-[11px] tracking-[0.04em] text-[#101010]/65">
                CHOOSE A FIT
              </span>
              <button
                type="button"
                onClick={() => setIsSizeGuideOpen(true)}
                className="inline-flex items-center gap-1.5 font-body text-[11px] tracking-[0.04em] text-[#101010]/75 hover:text-[#101010] hover:underline underline-offset-4 cursor-pointer whitespace-nowrap"
              >
                <Ruler className="w-3.5 h-3.5" aria-hidden="true" />
                <span>SIZE GUIDE</span>
              </button>
            </div>

            <div className="flex flex-wrap gap-2">
              {presets.map((preset) => {
                const isActive = activePresetId === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    aria-pressed={isActive}
                    onClick={() => handleApplyPreset(preset)}
                    className={`border px-4 py-2.5 font-body text-[12px] tracking-[0.03em] transition-colors cursor-pointer whitespace-nowrap ${
                      isActive
                        ? 'border-[#101010] bg-[#101010] text-[#C1FF00]'
                        : 'border-[#101010]/25 bg-[#F1F0EA] text-[#101010] hover:border-[#101010] hover:bg-[#101010] hover:text-[#C1FF00]'
                    }`}
                  >
                    {preset.code} · {preset.name}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Clean Hairline Fit Info Summary */}
          <div className="border-t border-b border-[#101010]/15 py-5 flex flex-col gap-3">
            {activePreset && (
              <>
                <p className="font-body text-[11px] tracking-[0.04em] text-[#101010]/60">
                  {activePreset.occasion} · {selectedPieces.length} PIECES
                </p>

                <p className="font-body text-[14px] sm:text-[15px] leading-[1.55] text-[#101010]/85 max-w-xl">
                  {activePreset.stylistNote}
                </p>
              </>
            )}

            {selectedPieces.length > 0 && (
              <div className="pt-1 flex flex-wrap items-center gap-x-2 gap-y-1 font-body text-[12.5px] text-[#101010]/75">
                {selectedPieces.map(({ slot, product, size }, index) => (
                  <span key={slot} className="inline-flex items-center gap-2">
                    {index > 0 && (
                      <span aria-hidden="true" className="text-[#101010]/35">
                        /
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => onSelectProduct(product)}
                      className="text-[#101010] hover:underline underline-offset-4 cursor-pointer"
                    >
                      {product.name}{' '}
                      <span className="text-[#101010]/60 tabular-nums">
                        ({size})
                      </span>
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>

          {/* Price & Primary Actions */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-[#101010] text-[#F1F0EA] p-5">
            <div>
              <p className="font-body text-[11px] tracking-[0.04em] text-[#C1FF00]">
                {bundleStock.exclusiveLockedNames.length > 0
                  ? isDropAllocationCapped
                    ? `DROP ALLOCATION LIMIT REACHED: ${bundleStock.exclusiveLockedNames.join(', ')}`
                    : `INVITED TOP CUSTOMERS ONLY: ${bundleStock.exclusiveLockedNames.join(', ')}`
                  : bundleStock.soldOutNames.length > 0
                    ? `SOLD OUT: ${bundleStock.soldOutNames.join(', ')}`
                    : bundleStock.limitReachedNames.length > 0
                      ? `MAX STOCK IN BAG: ${bundleStock.limitReachedNames.join(', ')}`
                      : quote.statusLabel}
              </p>
              <div className="mt-1 flex items-baseline gap-2.5">
                <span className="font-display font-black text-[26px] leading-none tracking-[-0.03em] tabular-nums">
                  {formatCurrency(quote.finalPrice)}
                </span>
                {quote.discountAmount > 0 && (
                  <span className="font-body text-[13px] text-[#F1F0EA]/55 line-through tabular-nums">
                    {formatCurrency(quote.originalSubtotal)}
                  </span>
                )}
                {quote.discountAmount > 0 && (
                  <span className="font-body text-[12px] text-[#C1FF00] tabular-nums">
                    SAVE {formatCurrency(quote.discountAmount)}
                  </span>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                ref={addFitButtonRef}
                type="button"
                disabled={!quote.isEligible || !bundleStock.allowed}
                onClick={() => {
                  const stageImgEl =
                    stageContainerRef.current?.querySelector('img');
                  const preferredRect = stageContainerRef.current
                    ? toFlyRect(stageContainerRef.current.getBoundingClientRect())
                    : null;
                  const fallbackRect = addFitButtonRef.current
                    ? toFlyRect(addFitButtonRef.current.getBoundingClientRect())
                    : null;
                  const sourceRect = resolveVisibleOriginRect(
                    preferredRect,
                    fallbackRect,
                    window.innerWidth,
                    window.innerHeight
                  );
                  const previewImage =
                    stageImgEl?.getAttribute('src') ||
                    activePreset?.image ||
                    outerwear?.image ||
                    top?.image ||
                    bottoms?.image ||
                    '';
                  const previewAlt =
                    activePreset?.name ??
                    outerwear?.alt ??
                    top?.alt ??
                    bottoms?.alt ??
                    'Bernos styled fit';
                  onAddFitToBag(
                    displaySelections,
                    sourceRect && previewImage
                      ? {
                          imageSrc: previewImage,
                          alt: previewAlt,
                          badgeText: `${selectedPieces.length} PCS`,
                          sourceRect,
                          preferredTarget: 'navbar',
                        }
                      : undefined
                  );
                }}
                className="inline-flex items-center gap-2 bg-[#C1FF00] hover:bg-[#d2ff47] active:bg-[#b2eb00] disabled:bg-white/15 disabled:text-white/45 text-[#101010] px-5 py-3 font-body text-[12px] tracking-[0.03em] transition-colors cursor-pointer disabled:cursor-not-allowed whitespace-nowrap"
              >
                <span>
                  {bundleStock.exclusiveLockedNames.length > 0
                    ? isDropAllocationCapped
                      ? 'DROP LIMIT REACHED'
                      : 'INVITED DROP ONLY'
                    : bundleStock.soldOutNames.length > 0
                      ? 'CONTAINS SOLD OUT PIECE'
                      : bundleStock.limitReachedNames.length > 0
                        ? 'STOCK LIMIT IN BAG'
                        : 'ADD FIT TO BAG'}
                </span>
                <ArrowUpRight className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        </motion.div>
      </div>

      <SizeGuideModal
        isOpen={isSizeGuideOpen}
        onClose={() => setIsSizeGuideOpen(false)}
        gender={gender}
        onChangeGender={onChangeGender}
        selections={displaySelections}
      />
    </section>
  );
}
