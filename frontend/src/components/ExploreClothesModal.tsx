import { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { ChevronDown, Heart, Search, X } from 'lucide-react';
import {
  ALL_CLOTHES,
  CLOTHING_CATEGORIES,
  type ClothingCategory,
  type ProductItem,
} from '../data/collection';
import { getProductGalleryPhotos } from '../utils/adminCatalog';
import {
  getBagQuantityForProduct,
  getEffectiveProductLikes,
  getEffectiveProductStock,
  getEffectiveSizeStockMap,
  getExclusiveBagQuantity,
  type ProductStatsRecord,
} from '../utils/adminOperations';
import {
  formatCatalogRange,
  formatSizeFilterLabel,
  formatUsdPriceString,
  getColorVariantStockCount,
  LETTER_SIZE_OPTIONS,
  queryCatalogProducts,
  WAIST_SIZE_OPTIONS,
  type BagEntry,
  type CatalogSortOption,
  type ProductColorVariant,
  type SizeFilterOption,
} from '../utils/catalog';
import {
  resolveVisibleOriginRect,
  toFlyRect,
  type FlyOriginPayload,
} from '../utils/flyToBag';
import { ResponsiveImage } from './ResponsiveImage';

interface ExploreClothesModalProps {
  isOpen: boolean;
  onClose: () => void;
  products?: ProductItem[];
  onAddToBag: (productId: string, size: string, origin?: FlyOriginPayload) => void;
  onSelectProduct: (product: ProductItem) => void;
  onOpenCart: () => void;
  bag?: BagEntry[];
  bagCount: number;
  bagPulseKey?: number;
  statsMap?: Record<string, ProductStatsRecord>;
  likedProductIds?: Set<string>;
  unsyncedLikedIds?: Set<string>;
  hasExclusiveAccess?: boolean;
  remainingDropUnits?: number;
  exclusiveProductIds?: Set<string>;
  onToggleLike?: (productId: string) => void;
  disableEscape?: boolean;
}

function CatalogCard({
  product,
  onAddToBag,
  onSelect,
  liked,
  likesCount,
  stockCount,
  sizeStockMap,
  bag,
  hasExclusiveAccess = true,
  remainingDropUnits,
  exclusiveProductIds,
  preferredSize,
  onToggleLike,
}: {
  product: ProductItem;
  onAddToBag: (productId: string, size: string, origin?: FlyOriginPayload) => void;
  onSelect: () => void;
  liked: boolean;
  likesCount: number;
  stockCount: number;
  sizeStockMap: Record<string, number> | null;
  bag: BagEntry[];
  hasExclusiveAccess?: boolean;
  remainingDropUnits?: number;
  exclusiveProductIds?: Set<string>;
  preferredSize?: string;
  onToggleLike?: (productId: string) => void;
}) {
  const [imageError, setImageError] = useState(false);
  const [selectedSize, setSelectedSize] = useState<string>(() =>
    preferredSize && product.sizes.includes(preferredSize)
      ? preferredSize
      : product.sizes[1] ?? product.sizes[0] ?? 'M'
  );
  const [selectedVariantId, setSelectedVariantId] = useState<string | null>(
    () => product.colorVariants?.[0]?.id ?? null
  );
  const activeVariant: ProductColorVariant | undefined =
    product.colorVariants?.find((v) => v.id === selectedVariantId) ??
    product.colorVariants?.[0];
  useEffect(() => {
    if (preferredSize && product.sizes.includes(preferredSize)) {
      setSelectedSize(preferredSize);
    }
  }, [preferredSize, product.sizes]);
  const [justAdded, setJustAdded] = useState(false);
  const cardImageRef = useRef<HTMLDivElement | null>(null);
  const addButtonRef = useRef<HTMLButtonElement | null>(null);
  const isAllSoldOut = stockCount <= 0;
  const variantSizeStock = getColorVariantStockCount(activeVariant, selectedSize);
  const baseActiveStock = sizeStockMap
    ? Math.max(0, sizeStockMap[selectedSize] ?? 0)
    : stockCount;
  const activeStock =
    variantSizeStock !== null
      ? Math.min(baseActiveStock, variantSizeStock)
      : baseActiveStock;
  const inBagQuantity = getBagQuantityForProduct(
    bag,
    product.id,
    sizeStockMap ? selectedSize : undefined
  );
  const isSoldOut = activeStock <= 0;
  const isExclusiveUninvited = Boolean(product.isExclusive && !hasExclusiveAccess);
  const exclusiveInBag = getExclusiveBagQuantity(
    bag,
    exclusiveProductIds ?? new Set([product.id])
  );
  const isDropLimitReached = Boolean(
    product.isExclusive &&
      hasExclusiveAccess &&
      typeof remainingDropUnits === 'number' &&
      (remainingDropUnits <= 0 || exclusiveInBag + 1 > remainingDropUnits)
  );
  const isExclusiveLocked = isExclusiveUninvited || isDropLimitReached;
  const isStockLimitReached = !isSoldOut && inBagQuantity >= activeStock;

  const handleAdd = () => {
    if (isSoldOut || isStockLimitReached || isExclusiveLocked) return;
    const preferredRect = cardImageRef.current
      ? toFlyRect(cardImageRef.current.getBoundingClientRect())
      : null;
    const fallbackRect = addButtonRef.current
      ? toFlyRect(addButtonRef.current.getBoundingClientRect())
      : null;
    const sourceRect = resolveVisibleOriginRect(
      preferredRect,
      fallbackRect,
      window.innerWidth,
      window.innerHeight
    );
    onAddToBag(
      product.id,
      selectedSize,
      sourceRect
        ? {
            imageSrc: product.image,
            alt: product.alt,
            badgeText: '+1',
            sourceRect,
            preferredTarget: 'explore',
          }
        : undefined
    );
    setJustAdded(true);
    window.setTimeout(() => setJustAdded(false), 1200);
  };

  const galleryPhotos = getProductGalleryPhotos(product);
  const secondaryImage = galleryPhotos[1];

  return (
    <article className="flex flex-col">
      <button
        type="button"
        onClick={onSelect}
        aria-label={`View details for ${product.name}`}
        className="group text-left flex flex-col w-full cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#101010]"
      >
        <div
          ref={cardImageRef}
          className="relative w-full aspect-[427/460] bg-[#D8D7D2] overflow-hidden"
        >
          {!imageError ? (
            <>
              <ResponsiveImage
                src={activeVariant?.image || product.image}
                alt={activeVariant ? `${product.alt} in ${activeVariant.name}` : product.alt}
                sizes="(max-width: 639px) 92vw, (max-width: 1023px) 46vw, 31vw"
                onError={() => setImageError(true)}
                className="w-full h-full object-cover object-center transition-transform duration-300 ease-out group-hover:scale-[1.03]"
              />
              {secondaryImage && (
                <ResponsiveImage
                  src={secondaryImage}
                  alt={`${product.alt} — alternate view`}
                  sizes="(max-width: 639px) 92vw, (max-width: 1023px) 46vw, 31vw"
                  className="pointer-events-none absolute inset-0 w-full h-full object-cover object-center opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 transition-opacity duration-300 ease-out"
                />
              )}
            </>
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
          {isAllSoldOut && (
            <span className="pointer-events-none absolute top-3 left-3 bg-[#101010] text-[#F1F0EA] px-2.5 py-1 font-body text-[10px] tracking-[0.04em]">
              SOLD OUT
            </span>
          )}
          {product.isExclusive && (
            <span className="pointer-events-none absolute top-3 right-3 bg-[#C1FF00] text-[#101010] px-2.5 py-1 font-body text-[10px] font-semibold tracking-[0.04em]">
              VIP EXCLUSIVE
            </span>
          )}
          {galleryPhotos.length > 1 && (
            <span className="pointer-events-none absolute bottom-2.5 right-2.5 bg-[#101010]/85 text-[#F1F0EA] px-2 py-0.5 font-body text-[9.5px] tracking-[0.04em] tabular-nums">
              {galleryPhotos.length} PHOTOS
            </span>
          )}
        </div>

        <div className="mt-4 w-full flex items-baseline justify-between gap-4">
          <h3 className="font-body text-[18px] leading-[1.2] tracking-[0.03em] text-[#101010] group-hover:underline underline-offset-4">
            {product.name}
          </h3>
          <span className="font-body text-[18px] leading-[1.2] tracking-[0.03em] text-[#101010] tabular-nums shrink-0">
            {formatUsdPriceString(product.price)}
          </span>
        </div>

        <p className="mt-2 font-body text-[13px] leading-[1.2] tracking-[0.03em] text-[#101010]/75">
          {product.specs} · {product.category}
          {isAllSoldOut
            ? ' · SOLD OUT'
            : sizeStockMap && activeStock <= 0
              ? ` · ${selectedSize} OUT`
              : ''}
        </p>
      </button>

      {product.colorVariants && product.colorVariants.length > 0 && (
        <div
          role="group"
          aria-label={`Select color for ${product.name}`}
          className="mt-2.5 flex items-center gap-2"
        >
          {product.colorVariants.map((variant) => {
            const isSelected = activeVariant?.id === variant.id;
            const vStock = getColorVariantStockCount(variant, selectedSize);
            const vEmpty = vStock !== null && vStock <= 0;
            return (
              <button
                key={variant.id}
                type="button"
                aria-label={`${variant.name}${vStock !== null ? ` (${vStock} in ${selectedSize})` : ''}`}
                aria-pressed={isSelected}
                onClick={() => setSelectedVariantId(variant.id)}
                className={`w-5 h-5 rounded-full border transition-all cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#101010] ${
                  isSelected
                    ? 'border-[#101010] ring-2 ring-[#101010] ring-offset-1 ring-offset-[#F1F0EA]'
                    : 'border-[#101010]/35 hover:border-[#101010]'
                } ${vEmpty ? 'opacity-35' : ''}`}
                style={{ backgroundColor: variant.hex }}
              />
            );
          })}
          {activeVariant && (
            <span className="font-body text-[10px] tracking-[0.03em] text-[#101010]/70 tabular-nums">
              {activeVariant.name.toUpperCase()}
              {variantSizeStock !== null ? ` · ${variantSizeStock} LEFT` : ''}
            </span>
          )}
        </div>
      )}

      <div className="mt-4 flex items-center justify-between gap-2 pt-3 border-t border-[#101010]/15">
        <div
          role="group"
          aria-label={`Select size for ${product.name}`}
          className="flex items-center gap-1 flex-wrap"
        >
          {product.sizes.map((size) => {
            const sizeEmpty =
              sizeStockMap !== null && Math.max(0, sizeStockMap[size] ?? 0) <= 0;
            return (
              <button
                key={size}
                type="button"
                onClick={() => setSelectedSize(size)}
                aria-pressed={selectedSize === size}
                className={`min-w-[30px] h-8 px-1.5 font-body text-[12px] tracking-[0.03em] transition-colors cursor-pointer whitespace-nowrap ${
                  selectedSize === size
                    ? 'bg-[#101010] text-[#C1FF00]'
                    : sizeEmpty
                      ? 'bg-transparent text-[#101010]/40 line-through hover:bg-[#101010]/10'
                      : 'bg-transparent text-[#101010] hover:bg-[#101010]/10'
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
              className={`inline-flex items-center gap-1 border h-8 px-2 font-body text-[11px] tracking-[0.02em] transition-colors cursor-pointer tabular-nums ${
                liked
                  ? 'border-[#101010] bg-[#101010] text-[#C1FF00]'
                  : 'border-[#101010]/25 bg-transparent text-[#101010] hover:border-[#101010]'
              }`}
            >
              <Heart
                className={`w-3.5 h-3.5 ${liked ? 'fill-[#C1FF00]' : ''}`}
                aria-hidden="true"
              />
              <span>{likesCount}</span>
            </button>
          )}
          <button
            ref={addButtonRef}
            type="button"
            disabled={isSoldOut || isStockLimitReached || isExclusiveLocked}
            onClick={handleAdd}
            className="bg-[#C1FF00] hover:bg-[#d2ff47] active:bg-[#b2eb00] disabled:bg-[#D8D7D2] disabled:text-[#101010]/50 text-[#101010] px-3 py-2 font-body text-[12px] leading-[1.2] tracking-[0.03em] transition-colors cursor-pointer disabled:cursor-not-allowed whitespace-nowrap shrink-0"
          >
            {isExclusiveUninvited
              ? 'INVITED DROP ONLY'
              : isDropLimitReached
                ? 'DROP LIMIT REACHED'
                : isAllSoldOut
                ? 'SOLD OUT'
                : isSoldOut
                  ? `${selectedSize} OUT`
                  : isStockLimitReached
                    ? 'MAX IN BAG'
                    : justAdded
                      ? 'ADDED'
                      : 'ADD TO BAG'}
          </button>
        </div>
      </div>
    </article>
  );
}

export function ExploreClothesModal({
  isOpen,
  onClose,
  products = ALL_CLOTHES,
  onAddToBag,
  onSelectProduct,
  onOpenCart,
  bag = [],
  bagCount,
  bagPulseKey = 0,
  statsMap = {},
  likedProductIds,
  unsyncedLikedIds,
  hasExclusiveAccess = true,
  remainingDropUnits,
  onToggleLike,
  disableEscape = false,
}: ExploreClothesModalProps) {
  const [activeCategory, setActiveCategory] = useState<ClothingCategory>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedSize, setSelectedSize] = useState<SizeFilterOption>('ALL');
  const [sortBy, setSortBy] = useState<CatalogSortOption>('FEATURED');
  const [inStockOnly, setInStockOnly] = useState(false);
  const [exclusiveOnly, setExclusiveOnly] = useState(false);
  const [isBagReceiving, setIsBagReceiving] = useState(false);

  useEffect(() => {
    if (bagPulseKey <= 0) return;
    setIsBagReceiving(true);
    const timer = window.setTimeout(() => setIsBagReceiving(false), 420);
    return () => window.clearTimeout(timer);
  }, [bagPulseKey]);

  useEffect(() => {
    if (!isOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !disableEscape) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, onClose, disableEscape]);

  if (!isOpen) return null;

  const exclusiveProductIds = new Set(
    products.filter((p) => p.isExclusive).map((p) => p.id)
  );
  const filteredProducts = queryCatalogProducts(products, {
    category: activeCategory,
    query: searchQuery,
    size: selectedSize,
    sort: sortBy,
    inStockOnly,
    exclusiveOnly,
    stockMap: statsMap,
  });

  const handleResetFilters = () => {
    setActiveCategory('ALL');
    setSearchQuery('');
    setSelectedSize('ALL');
    setSortBy('FEATURED');
    setInStockOnly(false);
    setExclusiveOnly(false);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="explore-clothes-heading"
      className="fixed inset-0 z-50 bg-[#F1F0EA] text-[#101010] overflow-y-auto"
    >
      <div className="min-h-full w-full bg-[#F1F0EA] text-[#101010]">
        <div className="sticky top-0 z-10 bg-[#101010] text-[#F1F0EA] px-5 sm:px-8 py-4 flex items-center justify-between gap-4">
          <div className="flex items-center gap-4 min-w-0">
            <span className="font-display font-black text-[18px] sm:text-[24px] tracking-[-0.04em] text-[#F1F0EA] whitespace-nowrap">
              BERNOS® ARCHIVE
            </span>
          </div>

          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            <motion.button
              type="button"
              data-bag-target="explore"
              onClick={onOpenCart}
              aria-label={`Open shopping bag (${bagCount} items)`}
              animate={
                isBagReceiving
                  ? {
                      scale: [1, 1.15, 0.96, 1],
                      boxShadow: [
                        '0 0 0 0 rgba(193, 255, 0, 0.85)',
                        '0 0 0 10px rgba(193, 255, 0, 0)',
                      ],
                    }
                  : { scale: 1, boxShadow: '0 0 0 0 rgba(193, 255, 0, 0)' }
              }
              transition={{ duration: 0.38, ease: [0.16, 1, 0.3, 1] }}
              className={`border px-3 py-2 font-body text-[12px] tracking-[0.03em] transition-colors cursor-pointer whitespace-nowrap tabular-nums focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#C1FF00] ${
                bagCount > 0
                  ? 'border-[#C1FF00] text-[#C1FF00] hover:bg-[#C1FF00] hover:text-[#101010]'
                  : 'border-white/25 text-[#F1F0EA] hover:border-[#C1FF00] hover:text-[#C1FF00]'
              }`}
            >
              BAG ({bagCount})
            </motion.button>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close explore clothes catalog"
              className="inline-flex items-center gap-2 bg-[#C1FF00] hover:bg-[#d2ff47] text-[#101010] px-3.5 sm:px-4 py-2 font-body text-[12px] tracking-[0.03em] transition-colors cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
            >
              <span>CLOSE</span>
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="max-w-[1320px] mx-auto px-5 sm:px-8 py-10 sm:py-14 flex flex-col gap-8">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 sm:gap-4 border-b border-[#101010]/15 pb-6">
            <div className="min-w-0">
              <h2
                id="explore-clothes-heading"
                className="font-display font-black text-[22px] sm:text-[24px] md:text-[28px] lg:text-[40px] xl:text-[48px] leading-[1] tracking-[-0.04em] text-[#101010] whitespace-nowrap"
              >
                EXPLORE MORE CLOTHES
              </h2>
              <p className="mt-2 font-body text-[14px] leading-[1.2] tracking-[0.03em] text-[#101010] tabular-nums whitespace-nowrap">
                {formatCatalogRange(filteredProducts.length, activeCategory)}
              </p>
            </div>

            <div
              role="tablist"
              aria-label="Filter clothes by category"
              className="flex flex-nowrap items-center gap-1.5 lg:gap-2 shrink-0"
            >
              {CLOTHING_CATEGORIES.map((category) => {
                const isActive = activeCategory === category;
                return (
                  <button
                    key={category}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    onClick={() => setActiveCategory(category)}
                    className={`border px-2.5 lg:px-4 py-2 font-body text-[11px] lg:text-[12px] leading-[1.2] tracking-[0.03em] transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                      isActive
                        ? 'border-[#101010] bg-[#101010] text-[#C1FF00]'
                        : 'border-[#101010]/25 text-[#101010] hover:border-[#101010]'
                    }`}
                  >
                    {category}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="relative flex-1 max-w-md">
              <Search
                className="w-4 h-4 text-[#101010]/55 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="text"
                role="searchbox"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search pieces, fabric, colorway..."
                aria-label="Search clothes catalog"
                className="w-full bg-white border border-[#101010]/25 focus:border-[#101010] pl-10 pr-9 py-2.5 font-body text-[13px] tracking-[0.02em] text-[#101010] placeholder:text-[#101010]/45 focus:outline-none"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear search query"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#101010]/60 hover:text-[#101010] cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                aria-pressed={inStockOnly}
                onClick={() => setInStockOnly((prev) => !prev)}
                className={`border px-3 py-2.5 font-body text-[11px] tracking-[0.03em] transition-colors cursor-pointer whitespace-nowrap ${
                  inStockOnly
                    ? 'border-[#101010] bg-[#101010] text-[#C1FF00]'
                    : 'border-[#101010]/25 bg-white text-[#101010] hover:border-[#101010]'
                }`}
              >
                IN STOCK ONLY
              </button>

              <button
                type="button"
                aria-pressed={exclusiveOnly}
                onClick={() => setExclusiveOnly((prev) => !prev)}
                className={`border px-3 py-2.5 font-body text-[11px] tracking-[0.03em] transition-colors cursor-pointer whitespace-nowrap ${
                  exclusiveOnly
                    ? 'border-[#101010] bg-[#101010] text-[#C1FF00]'
                    : 'border-[#101010]/25 bg-white text-[#101010] hover:border-[#101010]'
                }`}
              >
                VIP EXCLUSIVE ONLY
              </button>

              <div className="flex items-center gap-2 shrink-0">
                <label
                  htmlFor="catalog-size-filter"
                  className="font-body text-[11px] tracking-[0.03em] text-[#101010]/70 whitespace-nowrap"
                >
                  SIZE
                </label>
                <div className="relative">
                  <select
                    id="catalog-size-filter"
                    aria-label="Filter archive products by available size"
                    value={selectedSize}
                    onChange={(e) =>
                      setSelectedSize(e.target.value as SizeFilterOption)
                    }
                    className="appearance-none bg-white border border-[#101010]/25 focus:border-[#101010] pl-3 pr-8 py-2.5 font-body text-[12px] tracking-[0.03em] text-[#101010] focus:outline-none cursor-pointer"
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
                          {formatSizeFilterLabel(size)}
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

              <div className="flex items-center gap-2 shrink-0">
                <label
                  htmlFor="catalog-sort"
                  className="font-body text-[11px] tracking-[0.03em] text-[#101010]/70 whitespace-nowrap"
                >
                  SORT BY
                </label>
                <select
                  id="catalog-sort"
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as CatalogSortOption)}
                  className="bg-white border border-[#101010]/25 focus:border-[#101010] px-3 py-2.5 font-body text-[12px] tracking-[0.03em] text-[#101010] focus:outline-none cursor-pointer"
                >
                  <option value="FEATURED">FEATURED</option>
                  <option value="PRICE_ASC">PRICE: LOW TO HIGH</option>
                  <option value="PRICE_DESC">PRICE: HIGH TO LOW</option>
                </select>
              </div>
            </div>
          </div>

          {filteredProducts.length > 0 ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-8 lg:gap-5">
              {filteredProducts.map((product) => (
                <CatalogCard
                  key={product.id}
                  product={product}
                  onAddToBag={onAddToBag}
                  onSelect={() => onSelectProduct(product)}
                  liked={Boolean(likedProductIds?.has(product.id))}
                  likesCount={getEffectiveProductLikes(
                    product.id,
                    statsMap,
                    unsyncedLikedIds
                  )}
                  stockCount={getEffectiveProductStock(product, statsMap)}
                  sizeStockMap={getEffectiveSizeStockMap(product, statsMap)}
                  bag={bag}
                  hasExclusiveAccess={hasExclusiveAccess}
                  remainingDropUnits={remainingDropUnits}
                  exclusiveProductIds={exclusiveProductIds}
                  preferredSize={selectedSize !== 'ALL' ? selectedSize : undefined}
                  onToggleLike={onToggleLike}
                />
              ))}
            </div>
          ) : (
            <div className="border border-[#101010]/15 bg-[#E8E7E0] p-10 text-center flex flex-col items-center gap-4">
              <p className="font-display font-black text-[20px] tracking-[-0.02em] text-[#101010]">
                {searchQuery.trim()
                  ? `NO PIECES MATCH “${searchQuery.toUpperCase()}”`
                  : selectedSize !== 'ALL'
                    ? `NO PIECES AVAILABLE IN SIZE ${selectedSize}`
                    : 'NO PIECES MATCH ACTIVE FILTERS'}
              </p>
              <p className="font-body text-[13px] text-[#101010]/70">
                Try clearing your search, choosing another size, or switching back to the full archive.
              </p>
              <button
                type="button"
                onClick={handleResetFilters}
                className="bg-[#101010] hover:bg-[#262626] text-[#C1FF00] px-5 py-2.5 font-body text-[12px] tracking-[0.03em] cursor-pointer"
              >
                RESET FILTERS
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
