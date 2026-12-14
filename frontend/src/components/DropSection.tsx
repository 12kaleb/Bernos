import { useEffect, useRef, useState } from 'react';
import { Heart } from 'lucide-react';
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
  type ProductStatsRecord,
} from '../utils/adminOperations';
import {
  formatUsdPriceString,
  type DisplayCurrency,
} from '../utils/catalog';
import { getSequentialScrollRange } from '../utils/navigation';
import { ResponsiveImage } from './ResponsiveImage';

const EASE = [0.16, 1, 0.3, 1] as const;

interface DropSectionProps {
  onSelectProduct: (product: ProductItem) => void;
  statsMap?: Record<string, ProductStatsRecord>;
  likedProductIds?: Set<string>;
  unsyncedLikedIds?: Set<string>;
  onToggleLike?: (productId: string) => void;
  displayCurrency?: DisplayCurrency;
  usdToEtbRate?: number;
}

function DropCard({
  product,
  index,
  total,
  scrollYProgress,
  isDesktop,
  prefersReducedMotion,
  onSelect,
  liked,
  likesCount,
  stockCount,
  onToggleLike,
  displayCurrency = 'USD',
  usdToEtbRate = 128,
}: {
  product: ProductItem;
  index: number;
  total: number;
  scrollYProgress: MotionValue<number>;
  isDesktop: boolean;
  prefersReducedMotion: boolean;
  onSelect: (activeProduct: ProductItem) => void;
  liked: boolean;
  likesCount: number;
  stockCount: number;
  onToggleLike?: (productId: string) => void;
  displayCurrency?: DisplayCurrency;
  usdToEtbRate?: number;
}) {
  const isSoldOut = stockCount <= 0;
  const [imageError, setImageError] = useState(false);

  const [start, end] = getSequentialScrollRange(index, total);

  const rawOpacity = useTransform(scrollYProgress, [start, end], [0, 1]);
  const rawY = useTransform(scrollYProgress, [start, end], [42, 0]);
  const rawScale = useTransform(scrollYProgress, [start, end], [1.06, 1]);

  const useDesktopReveal = isDesktop && !prefersReducedMotion;
  const opacity = !useDesktopReveal || index === 0 ? 1 : rawOpacity;
  const y = !useDesktopReveal || index === 0 ? 0 : rawY;
  const scale = !useDesktopReveal || index === 0 ? 1 : rawScale;

  const galleryPhotos = getProductGalleryPhotos(product);
  const secondaryImage = galleryPhotos[1];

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
                    src={product.image}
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
                    src={product.image}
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
              {formatUsdPriceString(product.price, displayCurrency, usdToEtbRate)}
            </span>
          </div>

          <p className="mt-2.5 font-body text-[13px] leading-[1.2] tracking-[0.03em] text-[#101010]">
            {product.specs}
            {isSoldOut ? ' · SOLD OUT' : ''}
          </p>
        </button>
        {onToggleLike && (
          <div
            className={`${
              isMobileReveal ? 'mt-2.5' : 'mt-2'
            } flex items-center justify-end`}
          >
            <button
              type="button"
              onClick={() => onToggleLike(product.id)}
              aria-pressed={liked}
              aria-label={
                liked
                  ? `Unlike ${product.name} (${likesCount} likes)`
                  : `Like ${product.name} (${likesCount} likes)`
              }
              className={`inline-flex items-center gap-1.5 border px-2 py-1 font-body text-[11px] tracking-[0.03em] transition-colors cursor-pointer tabular-nums ${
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
          </div>
        )}
      </>
    );
  };

  if (!isDesktop && !prefersReducedMotion) {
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
  statsMap = {},
  likedProductIds,
  unsyncedLikedIds,
  onToggleLike,
  displayCurrency = 'USD',
  usdToEtbRate = 128,
}: DropSectionProps) {
  const sectionRef = useRef<HTMLElement>(null);
  const prefersReducedMotion = Boolean(useReducedMotion());
  const [isDesktop, setIsDesktop] = useState(true);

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

  const useSticky = isDesktop && !prefersReducedMotion;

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
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
            <h2
              id="drop-heading"
              className="font-display font-black text-[32px] sm:text-[48px] leading-[1] tracking-[-0.04em] text-[#101010]"
            >
              {DROP_SECTION.heading}
            </h2>
            <p className="font-body text-[13px] sm:text-[14px] leading-[1.2] tracking-[0.03em] text-[#101010] whitespace-nowrap">
              {DROP_SECTION.subheading}
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-8 md:gap-5 w-full">
            {DROP_SECTION.products.map((product, index) => (
              <DropCard
                key={product.id}
                product={product}
                index={index}
                total={DROP_SECTION.products.length}
                scrollYProgress={scrollYProgress}
                isDesktop={isDesktop}
                prefersReducedMotion={prefersReducedMotion}
                onSelect={onSelectProduct}
                liked={Boolean(likedProductIds?.has(product.id))}
                likesCount={getEffectiveProductLikes(
                  product.id,
                  statsMap,
                  unsyncedLikedIds
                )}
                stockCount={getEffectiveProductStock(product, statsMap)}
                onToggleLike={onToggleLike}
                displayCurrency={displayCurrency}
                usdToEtbRate={usdToEtbRate}
              />
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

