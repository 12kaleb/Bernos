import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Heart, ShoppingBag } from 'lucide-react';
import {
  motion,
  useReducedMotion,
  useScroll,
  useTransform,
  type MotionValue,
} from 'motion/react';
import { DROP_SECTION, type ProductItem } from '../data/collection';
import { getProductGalleryPhotos } from '../utils/adminCatalog';
import {
  getEffectiveProductLikes,
  getEffectiveProductStock,
  getEffectiveSizeStockMap,
  type ProductStatsRecord,
} from '../utils/adminOperations';
import {
  formatSizeFilterLabel,
  formatUsdPriceString,
  getColorVariantStockCount,
  isProductAvailableInSize,
  LETTER_SIZE_OPTIONS,
  WAIST_SIZE_OPTIONS,
  type SizeFilterOption,
} from '../utils/catalog';
import { type FlyOriginPayload, toFlyRect } from '../utils/flyToBag';
import { getSequentialScrollRange } from '../utils/navigation';
import { ResponsiveImage } from './ResponsiveImage';

const EASE = [0.16, 1, 0.3, 1] as const;

interface DropSectionProps {
  onSelectProduct: (product: ProductItem) => void;
  onAddToBag?: (
    productId: string,
    size: string,
    origin?: FlyOriginPayload,
    colorVariantId?: string,
    colorName?: string
  ) => void;
  statsMap?: Record<string, ProductStatsRecord>;
  likedProductIds?: Set<string>;
  unsyncedLikedIds?: Set<string>;
  onToggleLike?: (productId: string) => void;
}

function DropCard({
  product,
  index,
  total,
  scrollYProgress,
  isDesktop,
  prefersReducedMotion,
  forceVisible = false,
  onSelect,
  onAddToBag,
  liked,
  likesCount,
  stockCount,
  sizeStockMap,
  onToggleLike,
}: {
  product: ProductItem;
  index: number;
  total: number;
  scrollYProgress: MotionValue<number>;
  isDesktop: boolean;
  prefersReducedMotion: boolean;
  forceVisible?: boolean;
  onSelect: (activeProduct: ProductItem) => void;
  onAddToBag?: DropSectionProps['onAddToBag'];
  liked: boolean;
  likesCount: number;
  stockCount: number;
  sizeStockMap: Record<string, number> | null;
  onToggleLike?: (productId: string) => void;
}) {
  const isSoldOut = stockCount <= 0;
  const [imageError, setImageError] = useState(false);
  const [selectedSize, setSelectedSize] = useState<string>(
    () => product.sizes[1] ?? product.sizes[0] ?? 'M'
  );
  const [selectedColorId, setSelectedColorId] = useState<string>(
    () => product.colorVariants?.[0]?.id ?? ''
  );
  const [justAdded, setJustAdded] = useState(false);
  const imageBoxRef = useRef<HTMLDivElement>(null);

  const activeVariant =
    product.colorVariants?.find((v) => v.id === selectedColorId) ??
    product.colorVariants?.[0];

  const getSizeCount = (size: string): number => {
    if (sizeStockMap) {
      return Math.max(0, Math.round(sizeStockMap[size] ?? 0));
    }
    return stockCount;
  };

  const activeSizeStock = getSizeCount(selectedSize);
  const activeVariantSizeStock = getColorVariantStockCount(activeVariant, selectedSize);
  const activeSizeSoldOut = isSoldOut || activeSizeStock <= 0;

  const [start, end] = getSequentialScrollRange(index, total);

  const rawOpacity = useTransform(scrollYProgress, [start, end], [0, 1]);
  const rawY = useTransform(scrollYProgress, [start, end], [42, 0]);
  const rawScale = useTransform(scrollYProgress, [start, end], [1.06, 1]);

  const useDesktopReveal = isDesktop && !prefersReducedMotion && !forceVisible;
  const opacity = !useDesktopReveal || index === 0 ? 1 : rawOpacity;
  const y = !useDesktopReveal || index === 0 ? 0 : rawY;
  const scale = !useDesktopReveal || index === 0 ? 1 : rawScale;

  const galleryPhotos = getProductGalleryPhotos(product);
  const primaryImage = activeVariant?.image || product.image;
  const secondaryImage = galleryPhotos[1];

  const handleQuickAdd = () => {
    if (!onAddToBag || activeSizeSoldOut) return;
    const rect = imageBoxRef.current?.getBoundingClientRect();
    const origin: FlyOriginPayload | undefined = rect
      ? {
          imageSrc: primaryImage,
          alt: product.alt,
          badgeText: selectedSize,
          sourceRect: toFlyRect(rect),
          preferredTarget: 'navbar',
        }
      : undefined;
    onAddToBag(
      product.id,
      selectedSize,
      origin,
      activeVariant?.id,
      activeVariant?.name
    );
    setJustAdded(true);
    window.setTimeout(() => setJustAdded(false), 1100);
  };

  const renderCardBody = (isMobileReveal: boolean) => {
    return (
      <>
        <button
          type="button"
          onClick={() => onSelect(product)}
          aria-label={`View details for ${product.name}`}
          className="group text-left flex flex-col w-full cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#101010]"
        >
          <div
            ref={imageBoxRef}
            className={`relative w-full aspect-[427/460] ${
              isMobileReveal ? '' : 'max-h-[48vh]'
            } bg-[#D8D7D2] overflow-hidden`}
          >
            {!imageError ? (
              isMobileReveal ? (
                <motion.div
                  initial={{ scale: 1.06 }}
                  whileInView={{ scale: 1 }}
                  viewport={{ once: false, amount: 0.18 }}
                  transition={{ duration: 0.8, ease: EASE }}
                  className="relative w-full h-full"
                >
                  <ResponsiveImage
                    src={primaryImage}
                    alt={product.alt}
                    sizes="(max-width: 767px) 92vw, 31vw"
                    onError={() => setImageError(true)}
                    className="w-full h-full object-cover object-center transition-transform duration-300 ease-out group-hover:scale-[1.03]"
                  />
                  {secondaryImage && (
                    <ResponsiveImage
                      src={secondaryImage}
                      alt={`${product.alt} — alternate view`}
                      sizes="(max-width: 767px) 92vw, 31vw"
                      className="pointer-events-none absolute inset-0 w-full h-full object-cover object-center opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 transition-opacity duration-300 ease-out"
                    />
                  )}
                </motion.div>
              ) : (
                <motion.div style={{ scale }} className="relative w-full h-full">
                  <ResponsiveImage
                    src={primaryImage}
                    alt={product.alt}
                    sizes="(max-width: 767px) 92vw, 31vw"
                    onError={() => setImageError(true)}
                    className="w-full h-full object-cover object-center transition-transform duration-300 ease-out group-hover:scale-[1.03]"
                  />
                  {secondaryImage && (
                    <ResponsiveImage
                      src={secondaryImage}
                      alt={`${product.alt} — alternate view`}
                      sizes="(max-width: 767px) 92vw, 31vw"
                      className="pointer-events-none absolute inset-0 w-full h-full object-cover object-center opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 transition-opacity duration-300 ease-out"
                    />
                  )}
                </motion.div>
              )
            ) : (
              <div className="w-full h-full flex flex-col items-center justify-center bg-gradient-to-b from-[#DFDED8] to-[#CECDC6] p-6 text-center">
                <span className="font-display font-black text-[18px] tracking-[-0.02em] text-[#101010]">
                  {product.name}
                </span>
                <span className="mt-1 font-body text-[13px] text-[#101010]/70">
                  {product.specs}
                </span>
              </div>
            )}
            {isSoldOut && (
              <span className="pointer-events-none absolute top-3 left-3 bg-[#101010] text-[#F1F0EA] px-2.5 py-1 font-body text-[10px] tracking-[0.04em]">
                SOLD OUT
              </span>
            )}
            {galleryPhotos.length > 1 && (
              <span className="pointer-events-none absolute bottom-2.5 right-2.5 bg-[#101010]/85 text-[#F1F0EA] px-2 py-0.5 font-body text-[9.5px] tracking-[0.04em] tabular-nums">
                {galleryPhotos.length} PHOTOS
              </span>
            )}
          </div>

          <div className="mt-4 w-full flex items-baseline justify-between gap-4">
            <h3 className="font-body text-[16px] sm:text-[18px] leading-[1.2] tracking-[0.03em] text-[#101010] group-hover:underline underline-offset-4">
              {product.name}
            </h3>
            <span className="font-body text-[16px] sm:text-[18px] leading-[1.2] tracking-[0.03em] text-[#101010] tabular-nums shrink-0">
              {formatUsdPriceString(product.price)}
            </span>
          </div>

          <p className="mt-2 font-body text-[12.5px] leading-[1.2] tracking-[0.03em] text-[#101010]">
            {product.specs}
            {isSoldOut ? ' · SOLD OUT' : ''}
          </p>
        </button>

        {product.colorVariants && product.colorVariants.length > 0 && (
          <div
            className="mt-2.5 flex items-center gap-2"
            role="group"
            aria-label={`Available colors for ${product.name}`}
          >
            <div className="flex items-center gap-1.5">
              {product.colorVariants.map((variant) => {
                const isSelected = activeVariant?.id === variant.id;
                const vCount = getColorVariantStockCount(variant, selectedSize);
                const variantOut = vCount !== null && vCount <= 0;
                return (
                  <button
                    key={variant.id}
                    type="button"
                    aria-pressed={isSelected}
                    aria-label={`${variant.name}${vCount !== null ? ` (${vCount} left in ${selectedSize})` : ''}`}
                    title={`${variant.name}${vCount !== null ? ` (${vCount} left in ${selectedSize})` : ''}`}
                    onClick={() => {
                      setSelectedColorId(variant.id);
                      setImageError(false);
                    }}
                    className={`w-5 h-5 rounded-full border p-[2px] cursor-pointer transition-all ${
                      isSelected
                        ? 'border-[#101010] ring-1 ring-[#101010]'
                        : 'border-[#101010]/30 hover:border-[#101010]/70'
                    } ${variantOut ? 'opacity-35' : ''}`}
                  >
                    <span
                      className="block w-full h-full rounded-full"
                      style={{ backgroundColor: variant.hex }}
                    />
                  </button>
                );
              })}
            </div>
            {activeVariant && (
              <span className="font-body text-[10px] tracking-[0.03em] text-[#101010]/70 uppercase truncate">
                {activeVariant.name}
                {activeVariantSizeStock !== null ? ` · ${activeVariantSizeStock} LEFT` : ''}
              </span>
            )}
          </div>
        )}

        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
          <div
            className="flex flex-wrap items-center gap-1"
            role="group"
            aria-label={`Quick size selector for ${product.name}`}
          >
            {product.sizes.map((size) => {
              const count = getSizeCount(size);
              const sizeOut = isSoldOut || count <= 0;
              const isSelected = selectedSize === size;
              return (
                <button
                  key={size}
                  type="button"
                  disabled={sizeOut}
                  aria-pressed={isSelected}
                  onClick={() => setSelectedSize(size)}
                  className={`min-w-[28px] px-1.5 py-1 border font-body text-[10.5px] leading-none tracking-[0.02em] transition-colors cursor-pointer disabled:opacity-35 disabled:line-through disabled:cursor-not-allowed ${
                    isSelected
                      ? 'border-[#101010] bg-[#101010] text-[#C1FF00]'
                      : 'border-[#101010]/20 bg-white text-[#101010] hover:border-[#101010]'
                  }`}
                >
                  {size}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {onToggleLike && (
              <button
                type="button"
                onClick={() => onToggleLike(product.id)}
                aria-pressed={liked}
                aria-label={
                  liked
                    ? `Unlike ${product.name} (${likesCount} likes)`
                    : `Like ${product.name} (${likesCount} likes)`
                }
                className={`inline-flex items-center gap-1 border px-2 py-1 font-body text-[10.5px] tracking-[0.03em] transition-colors cursor-pointer tabular-nums ${
                  liked
                    ? 'border-[#101010] bg-[#101010] text-[#C1FF00]'
                    : 'border-[#101010]/20 text-[#101010]/75 hover:border-[#101010] hover:text-[#101010]'
                }`}
              >
                <Heart
                  className={`w-3 h-3 ${liked ? 'fill-[#C1FF00]' : ''}`}
                  aria-hidden="true"
                />
                <span>{likesCount}</span>
              </button>
            )}
            {onAddToBag && (
              <button
                type="button"
                disabled={activeSizeSoldOut}
                onClick={handleQuickAdd}
                aria-label={`Quick add ${product.name} size ${selectedSize}${activeVariant ? ` in ${activeVariant.name}` : ''} to bag`}
                className="inline-flex items-center gap-1 bg-[#C1FF00] hover:bg-[#d2ff47] disabled:bg-[#101010]/15 disabled:text-[#101010]/45 text-[#101010] px-2.5 py-1 font-body text-[10.5px] font-semibold tracking-[0.03em] transition-colors cursor-pointer disabled:cursor-not-allowed whitespace-nowrap"
              >
                {justAdded ? (
                  <>
                    <Check className="w-3 h-3" aria-hidden="true" />
                    <span>ADDED</span>
                  </>
                ) : (
                  <>
                    <ShoppingBag className="w-3 h-3" aria-hidden="true" />
                    <span>{activeSizeSoldOut ? 'OUT' : 'ADD'}</span>
                  </>
                )}
              </button>
            )}
          </div>
        </div>
      </>
    );
  };

  if (!isDesktop && !prefersReducedMotion && !forceVisible) {
    return (
      <motion.article
        initial={{ opacity: 0, y: 42 }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: false, amount: 0.18 }}
        transition={{ duration: 0.65, ease: EASE }}
        className="w-full flex flex-col"
      >
        {renderCardBody(true)}
      </motion.article>
    );
  }

  return (
    <motion.article style={{ opacity, y }} className="w-full flex flex-col">
      {renderCardBody(false)}
    </motion.article>
  );
}

export function DropSection({
  onSelectProduct,
  onAddToBag,
  statsMap = {},
  likedProductIds,
  unsyncedLikedIds,
  onToggleLike,
}: DropSectionProps) {
  const sectionRef = useRef<HTMLElement>(null);
  const prefersReducedMotion = Boolean(useReducedMotion());
  const [isDesktop, setIsDesktop] = useState(true);
  const [selectedSize, setSelectedSize] = useState<SizeFilterOption>('ALL');

  const { scrollYProgress } = useScroll({
    target: sectionRef,
    offset: ['start 0.12', 'end 0.96'],
  });

  useEffect(() => {
    const update = () => {
      setIsDesktop(window.matchMedia('(min-width: 768px)').matches);
    };
    update();
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);

  const isFilteredBySize = selectedSize !== 'ALL';
  const filteredProducts = isFilteredBySize
    ? DROP_SECTION.products.filter((product) =>
        isProductAvailableInSize(product, selectedSize, statsMap)
      )
    : DROP_SECTION.products;

  const useSticky = isDesktop && !prefersReducedMotion && !isFilteredBySize;

  return (
    <section
      id="drop"
      ref={sectionRef}
      aria-labelledby="drop-heading"
      className={`relative w-full bg-[#F1F0EA] scroll-mt-[84px] ${
        useSticky ? 'min-h-[185vh]' : 'py-12 sm:py-16'
      }`}
    >
      <div
        className={
          useSticky
            ? 'sticky top-[72px] sm:top-[84px] h-[calc(100vh-72px)] sm:h-[calc(100vh-84px)] min-h-[480px] w-full flex flex-col justify-center px-5 sm:px-8 py-6 sm:py-10 overflow-hidden'
            : 'w-full px-5 sm:px-8'
        }
      >
        <div className="max-w-[1320px] w-full mx-auto flex flex-col gap-6 sm:gap-8">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 sm:gap-4">
            <h2
              id="drop-heading"
              className="font-display font-black text-[32px] sm:text-[48px] leading-[1] tracking-[-0.04em] text-[#101010]"
            >
              {DROP_SECTION.heading}
            </h2>
            <div className="flex flex-wrap items-center gap-3 sm:gap-4 sm:justify-end">
              <p className="font-body text-[13px] sm:text-[14px] leading-[1.2] tracking-[0.03em] text-[#101010] whitespace-nowrap">
                {isFilteredBySize
                  ? `${String(filteredProducts.length).padStart(3, '0')} OF ${String(DROP_SECTION.products.length).padStart(3, '0')} / ${formatSizeFilterLabel(selectedSize)}`
                  : DROP_SECTION.subheading}
              </p>
              <div className="flex items-center gap-2 shrink-0">
                <label
                  htmlFor="drop-size-filter"
                  className="font-body text-[11px] tracking-[0.03em] text-[#101010]/70 whitespace-nowrap"
                >
                  SIZE
                </label>
                <div className="relative">
                  <select
                    id="drop-size-filter"
                    aria-label="Filter drop products by available size"
                    value={selectedSize}
                    onChange={(e) =>
                      setSelectedSize(e.target.value as SizeFilterOption)
                    }
                    className="appearance-none bg-white border border-[#101010]/25 focus:border-[#101010] pl-3 pr-8 py-2 font-body text-[12px] tracking-[0.03em] text-[#101010] focus:outline-none cursor-pointer"
                  >
                    <option value="ALL">ALL SIZES</option>
                    <optgroup label="LETTER SIZES (S–XXL)">
                      {LETTER_SIZE_OPTIONS.map((size) => (
                        <option key={size} value={size}>
                          {size}
                        </option>
                      ))}
                    </optgroup>
                    <optgroup label="WAIST SIZES (BOTTOMS)">
                      {WAIST_SIZE_OPTIONS.map((size) => (
                        <option key={size} value={size}>
                          {`W${size}`}
                        </option>
                      ))}
                    </optgroup>
                  </select>
                  <ChevronDown
                    className="w-3.5 h-3.5 text-[#101010]/70 pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2"
                    aria-hidden="true"
                  />
                </div>
              </div>
            </div>
          </div>

          {filteredProducts.length > 0 ? (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-8 md:gap-5 w-full">
              {filteredProducts.map((product, index) => (
                <DropCard
                  key={product.id}
                  product={product}
                  index={index}
                  total={filteredProducts.length}
                  scrollYProgress={scrollYProgress}
                  isDesktop={isDesktop}
                  prefersReducedMotion={prefersReducedMotion}
                  forceVisible={isFilteredBySize}
                  onSelect={onSelectProduct}
                  onAddToBag={onAddToBag}
                  liked={Boolean(likedProductIds?.has(product.id))}
                  likesCount={getEffectiveProductLikes(
                    product.id,
                    statsMap,
                    unsyncedLikedIds
                  )}
                  stockCount={getEffectiveProductStock(product, statsMap)}
                  sizeStockMap={getEffectiveSizeStockMap(product, statsMap)}
                  onToggleLike={onToggleLike}
                />
              ))}
            </div>
          ) : (
            <div className="border border-[#101010]/15 bg-[#E8E7E0] p-8 sm:p-10 text-center flex flex-col items-center gap-4">
              <p className="font-display font-black text-[20px] tracking-[-0.02em] text-[#101010]">
                NO DROP PIECES AVAILABLE IN SIZE {selectedSize}
              </p>
              <p className="font-body text-[13px] text-[#101010]/70">
                Try another fit or reset to view the full current rotation.
              </p>
              <button
                type="button"
                onClick={() => setSelectedSize('ALL')}
                className="bg-[#101010] hover:bg-[#262626] text-[#C1FF00] px-5 py-2.5 font-body text-[12px] tracking-[0.03em] cursor-pointer"
              >
                SHOW ALL SIZES
              </button>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

