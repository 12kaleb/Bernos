import { useEffect, useRef, useState, type FormEvent } from 'react';
import { motion } from 'motion/react';
import {
  ArrowLeft,
  ArrowRight,
  Crown,
  Heart,
  Lock,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import {
  ALL_CLOTHES,
  type FitProfile,
  type ProductItem,
} from '../data/collection';
import { signInWithGoogleSupabase, type BernosAuthUser } from '../supabase';
import {
  getProductGalleryPhotos,
  MAX_CLOTH_TOTAL_IMAGES,
} from '../utils/adminCatalog';
import {
  getBagQuantityForProduct,
  getEffectiveProductStock,
  getEffectiveSizeStockMap,
  getExclusiveBagQuantity,
  type OrderRecordSummary,
  type ProductStatsRecord,
} from '../utils/adminOperations';
import {
  formatUsdPriceString,
  getAdjacentProduct,
  getColorVariantStockCount,
  getSizeMeasurements,
  type BagEntry,
  type ProductColorVariant,
} from '../utils/catalog';
import { ResponsiveImage } from './ResponsiveImage';
import { RestockAlertBox } from './RestockAlertBox';
import {
  resolveVisibleOriginRect,
  toFlyRect,
  type FlyOriginPayload,
} from '../utils/flyToBag';
import {
  getUserSecondaryContact,
  isVerifiedAuthUser,
} from '../utils/authVerification';
import {
  CURRENT_EXCLUSIVE_DROP_ID,
  TOP_CUSTOMER_MIN_ORDERS,
  TOP_CUSTOMER_MIN_SPENT,
  TOP_CUSTOMER_MIN_UNITS,
  type ExclusiveWaitlistEntry,
  type TopCustomerEvaluation,
} from '../utils/exclusiveWaitlist';
import {
  deleteProductReviewRemote,
  subscribeToProductReviews,
  upsertProductReviewRemote,
} from '../utils/supabaseReviews';
import {
  formatShortTimestamp,
  REVIEW_COMMENT_MAX,
  sortReviewsForDisplay,
  summarizeProductReviews,
  validateReviewInput,
  type ProductReviewFormErrors,
  type ProductReviewRecord,
} from '../utils/reviews';

const FIT_PROFILES: FitProfile[] = ['REGULAR', 'RELAXED', 'BOXY', 'OVERSIZED'];
const STAR_VALUES = [1, 2, 3, 4, 5] as const;

interface ProductDetailsModalProps {
  product: ProductItem | null;
  products?: ProductItem[];
  onClose: () => void;
  onSelectProduct: (product: ProductItem) => void;
  onAddToBag: (productId: string, size: string, origin?: FlyOriginPayload) => void;
  onOpenCart: () => void;
  bag?: BagEntry[];
  bagCount: number;
  bagPulseKey?: number;
  user?: BernosAuthUser | null;
  userOrders?: OrderRecordSummary[];
  liked?: boolean;
  likesCount?: number;
  stockCount?: number;
  statsMap?: Record<string, ProductStatsRecord>;
  hasExclusiveAccess?: boolean;
  remainingDropUnits?: number;
  waitlistEntry?: ExclusiveWaitlistEntry | null;
  topCustomerEval?: TopCustomerEvaluation;
  onOpenAuth?: () => void;
  onToggleLike?: (productId: string) => void;
  disableEscape?: boolean;
  subscribeReviews?: typeof subscribeToProductReviews;
}

export function ProductDetailsModal({
  product,
  products = ALL_CLOTHES,
  onClose,
  onSelectProduct,
  onAddToBag,
  onOpenCart,
  bag = [],
  bagCount,
  bagPulseKey = 0,
  user = null,
  userOrders = [],
  liked = false,
  likesCount = 0,
  stockCount,
  statsMap = {},
  hasExclusiveAccess = true,
  remainingDropUnits,
  waitlistEntry = null,
  topCustomerEval,
  onOpenAuth,
  onToggleLike,
  disableEscape = false,
  subscribeReviews = subscribeToProductReviews,
}: ProductDetailsModalProps) {
  const [selectedSize, setSelectedSize] = useState<string>('');
  const [selectedVariantId, setSelectedVariantId] = useState<string | null>(null);
  const [activePhotoIndex, setActivePhotoIndex] = useState(0);
  const [justAdded, setJustAdded] = useState(false);
  const [imageError, setImageError] = useState(false);
  const [isBagReceiving, setIsBagReceiving] = useState(false);
  const heroImageRef = useRef<HTMLDivElement | null>(null);
  const addButtonRef = useRef<HTMLButtonElement | null>(null);

  const [reviews, setReviews] = useState<ProductReviewRecord[]>([]);
  const [rating, setRating] = useState<number>(5);
  const [comment, setComment] = useState<string>('');
  const [reviewErrors, setReviewErrors] = useState<ProductReviewFormErrors>({});
  const [reviewSubmitting, setReviewSubmitting] = useState(false);
  const [reviewDeleting, setReviewDeleting] = useState(false);
  const [reviewNotice, setReviewNotice] = useState<string | null>(null);
  const [reviewSubmitError, setReviewSubmitError] = useState<string | null>(null);
  const [signingInReview, setSigningInReview] = useState(false);

  useEffect(() => {
    if (bagPulseKey <= 0) return;
    setIsBagReceiving(true);
    const timer = window.setTimeout(() => setIsBagReceiving(false), 420);
    return () => window.clearTimeout(timer);
  }, [bagPulseKey]);

  useEffect(() => {
    if (!product) {
      setReviews([]);
      return;
    }
    setSelectedSize(product.sizes[1] ?? product.sizes[0] ?? 'M');
    setSelectedVariantId(product.colorVariants?.[0]?.id ?? null);
    setActivePhotoIndex(0);
    setJustAdded(false);
    setImageError(false);
    setReviewErrors({});
    setReviewNotice(null);
    setReviewSubmitError(null);

    const unsubscribe = subscribeReviews(
      product.id,
      (nextReviews) => {
        setReviews(nextReviews);
      },
      () => {
        setReviews([]);
      }
    );
    return () => unsubscribe();
  }, [product, subscribeReviews]);

  const isVerifiedMember = isVerifiedAuthUser(user);
  const ownReview =
    isVerifiedMember && product
      ? reviews.find((item) => item.userId === user?.uid)
      : undefined;

  const hasOwnReview = Boolean(ownReview);
  const ownReviewRating = ownReview?.rating ?? 5;
  const ownReviewComment = ownReview?.comment ?? '';

  useEffect(() => {
    if (hasOwnReview) {
      setRating(ownReviewRating);
      setComment(ownReviewComment);
    } else {
      setRating(5);
      setComment('');
    }
  }, [hasOwnReview, ownReviewRating, ownReviewComment, product?.id]);

  useEffect(() => {
    if (!product) return;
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
  }, [product, onClose, disableEscape]);

  if (!product) return null;

  const activeSize = selectedSize || product.sizes[0] || 'M';
  const measurements = getSizeMeasurements(product.category, activeSize);
  const sizeStockMap = getEffectiveSizeStockMap(product, statsMap);
  const totalProductStock =
    stockCount ?? getEffectiveProductStock(product, statsMap);
  const effectiveStock = sizeStockMap
    ? Math.max(0, sizeStockMap[activeSize] ?? 0)
    : totalProductStock;
  const inBagQuantity = getBagQuantityForProduct(
    bag,
    product.id,
    sizeStockMap ? activeSize : undefined
  );
  const remainingStock = Math.max(0, effectiveStock - inBagQuantity);
  const isSoldOut = effectiveStock <= 0;
  const exclusiveProductIds = new Set(
    products.filter((p) => p.isExclusive).map((p) => p.id)
  );
  const exclusiveInBag = getExclusiveBagQuantity(bag, exclusiveProductIds);
  const isExclusiveUninvited = Boolean(product.isExclusive && !hasExclusiveAccess);
  const isDropLimitReached = Boolean(
    product.isExclusive &&
      hasExclusiveAccess &&
      typeof remainingDropUnits === 'number' &&
      (remainingDropUnits <= 0 || exclusiveInBag + 1 > remainingDropUnits)
  );
  const isExclusiveLocked = isExclusiveUninvited || isDropLimitReached;
  const isStockLimitReached = !isSoldOut && remainingStock <= 0;

  const reviewSummary = summarizeProductReviews(reviews);
  const sortedReviews = sortReviewsForDisplay(reviews, user?.uid);
  const purchasedInOrder = userOrders.find((order) =>
    order.items.some((item) => item.productId === product.id)
  );

  const activeVariant: ProductColorVariant | undefined =
    product.colorVariants?.find((v) => v.id === selectedVariantId) ??
    product.colorVariants?.[0];
  const variantSizeStock = getColorVariantStockCount(activeVariant, activeSize);

  const galleryPhotos = getProductGalleryPhotos(product, MAX_CLOTH_TOTAL_IMAGES);
  const boundedPhotoIndex =
    galleryPhotos.length > 0
      ? Math.min(activePhotoIndex, galleryPhotos.length - 1)
      : 0;
  const activePhotoSrc =
    (boundedPhotoIndex === 0 && activeVariant?.image) ||
    galleryPhotos[boundedPhotoIndex] ||
    product.image;

  const handleCyclePhoto = (direction: 'prev' | 'next') => {
    if (galleryPhotos.length <= 1) return;
    setImageError(false);
    setActivePhotoIndex((prev) => {
      const current = Math.min(prev, galleryPhotos.length - 1);
      return direction === 'next'
        ? (current + 1) % galleryPhotos.length
        : (current - 1 + galleryPhotos.length) % galleryPhotos.length;
    });
  };

  const handleAdd = () => {
    if (isSoldOut || isStockLimitReached || isExclusiveLocked) return;
    const preferredRect = heroImageRef.current
      ? toFlyRect(heroImageRef.current.getBoundingClientRect())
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
      activeSize,
      sourceRect
        ? {
            imageSrc: activePhotoSrc,
            alt: product.alt,
            badgeText: '+1',
            sourceRect,
            preferredTarget: 'product',
          }
        : undefined
    );
    setJustAdded(true);
    window.setTimeout(() => setJustAdded(false), 1400);
  };

  const handleStep = (direction: 'prev' | 'next') => {
    const adjacent = getAdjacentProduct(products, product.id, direction);
    if (adjacent) {
      onSelectProduct(adjacent);
    }
  };

  const handleSignInForReview = async () => {
    if (onOpenAuth) {
      onOpenAuth();
      return;
    }
    setSigningInReview(true);
    setReviewSubmitError(null);
    try {
      await signInWithGoogleSupabase();
    } catch {
      setReviewSubmitError(
        'Google sign-in could not start. Retry to post a review.'
      );
    } finally {
      setSigningInReview(false);
    }
  };

  const handleSubmitReview = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!isVerifiedMember || !user || reviewSubmitting) return;

    const validation = validateReviewInput({ rating, comment });
    if (!validation.isValid) {
      setReviewErrors(validation.errors);
      return;
    }

    setReviewSubmitting(true);
    setReviewSubmitError(null);
    setReviewNotice(null);
    try {
      await upsertProductReviewRemote({
        productId: product.id,
        userId: user.uid,
        displayName: user.displayName || user.phoneNumber || 'Bernos Member',
        email: getUserSecondaryContact(user) || 'Bernos Member',
        rating,
        comment,
      });
      setReviewErrors({});
      setReviewNotice(ownReview ? 'REVIEW UPDATED.' : 'REVIEW POSTED.');
    } catch {
      setReviewSubmitError('Could not save your review right now. Please retry.');
    } finally {
      setReviewSubmitting(false);
    }
  };

  const handleDeleteOwnReview = async () => {
    if (!ownReview || reviewDeleting) return;
    setReviewDeleting(true);
    setReviewSubmitError(null);
    setReviewNotice(null);
    try {
      await deleteProductReviewRemote(ownReview.id);
      setRating(5);
      setComment('');
      setReviewNotice('REVIEW REMOVED.');
    } catch {
      setReviewSubmitError('Could not delete review right now.');
    } finally {
      setReviewDeleting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="product-detail-title"
      className="fixed inset-0 z-[60] bg-[#F1F0EA] text-[#101010] overflow-y-auto"
    >
      <div className="min-h-full w-full bg-[#F1F0EA] text-[#101010] flex flex-col">
        <div className="sticky top-0 z-10 bg-[#101010] text-[#F1F0EA] px-4 sm:px-8 py-3.5 sm:py-4 flex items-center justify-between gap-2 sm:gap-4">
          <div className="flex items-center gap-2 sm:gap-4 min-w-0">
            <span className="font-display font-black text-[15px] sm:text-[22px] tracking-[-0.04em] text-[#F1F0EA] whitespace-nowrap">
              BERNOS® / {product.sku}
            </span>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
            <motion.button
              type="button"
              data-bag-target="product"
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
              className={`border px-2 sm:px-3 py-1 sm:py-2 font-body text-[11px] sm:text-[12px] tracking-[0.03em] transition-colors cursor-pointer whitespace-nowrap tabular-nums focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#C1FF00] ${
                bagCount > 0
                  ? 'border-[#C1FF00] text-[#C1FF00] hover:bg-[#C1FF00] hover:text-[#101010]'
                  : 'border-white/25 text-[#F1F0EA] hover:border-[#C1FF00] hover:text-[#C1FF00]'
              }`}
            >
              BAG ({bagCount})
            </motion.button>
            <button
              type="button"
              onClick={() => handleStep('prev')}
              aria-label="Previous garment"
              className="inline-flex items-center justify-center border border-white/25 hover:border-[#C1FF00] text-[#F1F0EA] hover:text-[#C1FF00] p-1.5 sm:p-2 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#C1FF00]"
            >
              <ArrowLeft className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            </button>
            <button
              type="button"
              onClick={() => handleStep('next')}
              aria-label="Next garment"
              className="inline-flex items-center justify-center border border-white/25 hover:border-[#C1FF00] text-[#F1F0EA] hover:text-[#C1FF00] p-1.5 sm:p-2 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#C1FF00]"
            >
              <ArrowRight className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close garment details"
              className="inline-flex items-center gap-1.5 sm:gap-2 bg-[#C1FF00] hover:bg-[#d2ff47] text-[#101010] px-2.5 sm:px-4 py-1.5 sm:py-2 font-body text-[11px] sm:text-[12px] tracking-[0.03em] transition-colors cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
            >
              <span>CLOSE</span>
              <X className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            </button>
          </div>
        </div>

        <div className="max-w-[1320px] w-full mx-auto px-5 sm:px-8 py-8 sm:py-12 flex-1">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-start">
            <div className="lg:col-span-7 flex flex-col gap-3">
              <div
                ref={heroImageRef}
                className="relative bg-[#D8D7D2] aspect-[427/460] w-full overflow-hidden"
              >
                {!imageError ? (
                  <ResponsiveImage
                    src={activePhotoSrc}
                    alt={`${product.alt}${galleryPhotos.length > 1 ? ` — view ${boundedPhotoIndex + 1} of ${galleryPhotos.length}` : ''}`}
                    eager
                    sizes="(max-width: 1023px) 94vw, 56vw"
                    onError={() => setImageError(true)}
                    className="w-full h-full object-cover object-center"
                  />
                ) : (
                  <div className="w-full h-full flex flex-col items-center justify-center bg-gradient-to-b from-[#DFDED8] to-[#CECDC6] p-8 text-center">
                    <span className="font-display font-black text-[24px] tracking-[-0.02em] text-[#101010]">
                      {product.name}
                    </span>
                    <span className="mt-2 font-body text-[14px] text-[#101010]/70">
                      {product.specs}
                    </span>
                  </div>
                )}
                {galleryPhotos.length > 1 && (
                  <>
                    <div className="absolute bottom-3 left-3 flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleCyclePhoto('prev')}
                        aria-label="Previous garment photo"
                        className="w-8 h-8 bg-[#101010]/90 hover:bg-[#C1FF00] text-[#F1F0EA] hover:text-[#101010] border border-white/15 flex items-center justify-center transition-colors cursor-pointer"
                      >
                        <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleCyclePhoto('next')}
                        aria-label="Next garment photo"
                        className="w-8 h-8 bg-[#101010]/90 hover:bg-[#C1FF00] text-[#F1F0EA] hover:text-[#101010] border border-white/15 flex items-center justify-center transition-colors cursor-pointer"
                      >
                        <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    </div>
                    <span className="pointer-events-none absolute bottom-3 right-3 bg-[#101010]/90 text-[#C1FF00] px-2.5 py-1 font-body text-[10px] tracking-[0.04em] tabular-nums">
                      PHOTO {boundedPhotoIndex + 1} / {galleryPhotos.length}
                    </span>
                  </>
                )}
              </div>

              {galleryPhotos.length > 1 && (
                <div
                  role="group"
                  aria-label={`Select photo view for ${product.name}`}
                  className="grid grid-cols-4 gap-2"
                >
                  {galleryPhotos.map((src, idx) => {
                    const isActive = idx === boundedPhotoIndex;
                    return (
                      <button
                        key={`${src}-${idx}`}
                        type="button"
                        aria-pressed={isActive}
                        aria-label={`View photo ${idx + 1} of ${product.name}`}
                        onClick={() => {
                          setActivePhotoIndex(idx);
                          setImageError(false);
                        }}
                        className={`aspect-square overflow-hidden border-2 bg-[#D8D7D2] cursor-pointer transition-colors ${
                          isActive
                            ? 'border-[#101010] ring-2 ring-[#C1FF00]'
                            : 'border-transparent hover:border-[#101010]/50 opacity-75 hover:opacity-100'
                        }`}
                      >
                        <ResponsiveImage
                          src={src}
                          alt={`${product.name} thumbnail ${idx + 1}`}
                          sizes="96px"
                          className="w-full h-full object-cover object-center"
                        />
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="lg:col-span-5 lg:sticky lg:top-[84px] flex flex-col gap-6">
              <div className="border-b border-[#101010]/15 pb-6">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-body text-[12px] leading-[1.2] tracking-[0.03em] text-[#101010]/70 tabular-nums">
                      {product.sku} / {product.category} ·{' '}
                      {isSoldOut
                        ? sizeStockMap
                          ? `SIZE ${activeSize} SOLD OUT`
                          : 'SOLD OUT'
                        : effectiveStock <= 5
                          ? sizeStockMap
                            ? `LOW STOCK (${effectiveStock} IN ${activeSize})`
                            : `LOW STOCK (${effectiveStock} LEFT)`
                          : sizeStockMap
                            ? `${effectiveStock} LEFT IN ${activeSize}`
                            : `${effectiveStock} IN STOCK`}
                    </p>
                    {product.isExclusive && (
                      <span className="inline-flex items-center gap-1 bg-[#101010] text-[#C1FF00] px-2 py-0.5 font-body text-[10px] font-semibold tracking-[0.04em]">
                        <Crown className="w-3 h-3" aria-hidden="true" />
                        <span>VIP EXCLUSIVE</span>
                      </span>
                    )}
                  </div>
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
                      className={`inline-flex items-center gap-1.5 border px-2.5 py-1 font-body text-[11px] tracking-[0.03em] transition-colors cursor-pointer tabular-nums shrink-0 ${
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
                </div>

                <div className="mt-3 flex items-baseline justify-between gap-4">
                  <h2
                    id="product-detail-title"
                    className="font-display font-black text-[30px] sm:text-[40px] leading-[1] tracking-[-0.04em] text-[#101010]"
                  >
                    {product.name}
                  </h2>
                  <span className="font-body text-[22px] leading-[1.2] tracking-[0.03em] text-[#101010] tabular-nums shrink-0">
                    {formatUsdPriceString(product.price)}
                  </span>
                </div>

                <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                  <p className="font-body text-[14px] leading-[1.2] tracking-[0.03em] text-[#101010]/75">
                    {product.specs}
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      document
                        .getElementById('product-reviews-section')
                        ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                    }}
                    className="inline-flex items-center gap-1.5 font-body text-[12px] tracking-[0.03em] text-[#101010] hover:underline underline-offset-4 cursor-pointer tabular-nums"
                  >
                    <Star
                      className={`w-3.5 h-3.5 ${
                        reviewSummary.count > 0
                          ? 'fill-[#101010] text-[#101010]'
                          : 'text-[#101010]/45'
                      }`}
                      aria-hidden="true"
                    />
                    <span>
                      {reviewSummary.count > 0
                        ? `${reviewSummary.formattedAverage} / 5 (${reviewSummary.count} REVIEW${reviewSummary.count === 1 ? '' : 'S'})`
                        : 'BE FIRST TO REVIEW'}
                    </span>
                  </button>
                </div>
              </div>

              <p className="font-body text-[15px] sm:text-[16px] leading-[1.6] tracking-[0.02em] text-[#101010]">
                {product.description}
              </p>

              <div className="flex flex-col gap-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-body text-[12px] tracking-[0.03em] text-[#101010]">
                    SELECT SIZE
                  </span>
                  <span className="font-body text-[12px] tracking-[0.02em] text-[#101010]/70 tabular-nums">
                    {measurements}
                  </span>
                </div>

                <div
                  role="group"
                  aria-label={`Choose size for ${product.name}`}
                  className="grid grid-cols-4 gap-2"
                >
                  {product.sizes.map((size) => {
                    const isSelected = activeSize === size;
                    const sizeUnits = sizeStockMap
                      ? Math.max(0, sizeStockMap[size] ?? 0)
                      : null;
                    const sizeEmpty = sizeUnits !== null && sizeUnits <= 0;
                    return (
                      <button
                        key={size}
                        type="button"
                        onClick={() => setSelectedSize(size)}
                        aria-pressed={isSelected}
                        className={`border py-2.5 flex flex-col items-center justify-center font-body text-[13px] tracking-[0.03em] transition-colors cursor-pointer whitespace-nowrap ${
                          isSelected
                            ? 'border-[#101010] bg-[#101010] text-[#C1FF00]'
                            : sizeEmpty
                              ? 'border-[#101010]/15 bg-[#E8E7E0]/60 text-[#101010]/45 hover:border-[#101010]/40'
                              : 'border-[#101010]/25 bg-transparent text-[#101010] hover:border-[#101010]'
                        }`}
                      >
                        <span className={sizeEmpty ? 'line-through' : ''}>
                          {size}
                        </span>
                        {sizeUnits !== null && (
                          <span className="text-[9px] tracking-[0.03em] opacity-75 tabular-nums">
                            {sizeEmpty ? 'OUT' : `${sizeUnits} LEFT`}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>

                {product.colorVariants && product.colorVariants.length > 0 && (
                  <div className="pt-2 flex flex-col gap-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-body text-[11.5px] tracking-[0.03em] text-[#101010]">
                        COLOR: {activeVariant?.name.toUpperCase()}
                      </span>
                      {variantSizeStock !== null && (
                        <span className="font-body text-[11px] tracking-[0.02em] text-[#101010]/70 tabular-nums">
                          {variantSizeStock > 0
                            ? `${variantSizeStock} IN ${activeSize}`
                            : `OUT IN ${activeSize}`}
                        </span>
                      )}
                    </div>
                    <div
                      role="group"
                      aria-label={`Choose color for ${product.name}`}
                      className="flex items-center gap-2.5"
                    >
                      {product.colorVariants.map((variant) => {
                        const isSelected = activeVariant?.id === variant.id;
                        const vStock = getColorVariantStockCount(variant, activeSize);
                        const vEmpty = vStock !== null && vStock <= 0;
                        return (
                          <button
                            key={variant.id}
                            type="button"
                            onClick={() => {
                              setSelectedVariantId(variant.id);
                              setActivePhotoIndex(0);
                            }}
                            aria-pressed={isSelected}
                            aria-label={`${variant.name}${vStock !== null ? ` (${vStock} in ${activeSize})` : ''}`}
                            className={`w-7 h-7 rounded-full border transition-all cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#101010] ${
                              isSelected
                                ? 'border-[#101010] ring-2 ring-[#101010] ring-offset-2 ring-offset-[#F1F0EA]'
                                : 'border-[#101010]/35 hover:border-[#101010]'
                            } ${vEmpty ? 'opacity-35' : ''}`}
                            style={{ backgroundColor: variant.hex }}
                          />
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              {isExclusiveLocked && (
                <div className="bg-[#101010] text-[#F1F0EA] p-4 flex flex-col gap-2 border border-[#101010]">
                  <div className="flex items-center gap-1.5 text-[#C1FF00] font-body text-[11px] font-semibold tracking-[0.04em]">
                    <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>
                      {isDropLimitReached
                        ? `${waitlistEntry?.dropId ?? CURRENT_EXCLUSIVE_DROP_ID} ALLOCATION LIMIT REACHED`
                        : 'INVITED DROP ACCESS ONLY'}
                    </span>
                  </div>
                  <p className="font-body text-[12px] leading-[1.45] text-[#F1F0EA]/80">
                    {isDropLimitReached
                      ? `Your active ${waitlistEntry?.dropId ?? CURRENT_EXCLUSIVE_DROP_ID} invitation allows ${remainingDropUnits ?? 0} remaining piece${remainingDropUnits === 1 ? '' : 's'} (${exclusiveInBag} currently in your bag).`
                      : `Reaching ${TOP_CUSTOMER_MIN_ORDERS}+ orders, $${TOP_CUSTOMER_MIN_SPENT}+ spent, or ${TOP_CUSTOMER_MIN_UNITS}+ pieces purchased qualifies you to join the VIP waitlist. Exclusive checkout unlocks once invited for a limited drop window.`}
                  </p>
                  {isDropLimitReached ? null : isVerifiedMember && waitlistEntry ? (
                    <p className="font-body text-[11px] text-[#C1FF00] tabular-nums">
                      {waitlistEntry.status === 'INVITED'
                        ? `INVITE ${waitlistEntry.dropId ?? CURRENT_EXCLUSIVE_DROP_ID} EXPIRED OR CLAIMED (${waitlistEntry.unitsClaimed ?? 0}/${waitlistEntry.maxUnits ?? 0} USED)`
                        : 'ON WAITLIST QUEUE · AWAITING TOP-N DROP INVITE'}
                    </p>
                  ) : isVerifiedMember && topCustomerEval ? (
                    <p className="font-body text-[11px] text-[#C1FF00] tabular-nums">
                      {topCustomerEval.isEligible
                        ? `MILESTONE MET (${topCustomerEval.summaryLine}) — JOIN WAITLIST BELOW`
                        : `YOUR PROGRESS: ${topCustomerEval.summaryLine}`}
                    </p>
                  ) : (
                    onOpenAuth && (
                      <button
                        type="button"
                        onClick={onOpenAuth}
                        className="self-start bg-[#C1FF00] hover:bg-[#d2ff47] text-[#101010] px-3.5 py-2 font-body text-[11px] font-semibold tracking-[0.03em] cursor-pointer"
                      >
                        SIGN IN TO CHECK ELIGIBILITY
                      </button>
                    )
                  )}
                </div>
              )}

              <button
                ref={addButtonRef}
                type="button"
                disabled={isSoldOut || isStockLimitReached || isExclusiveLocked}
                onClick={handleAdd}
                className="w-full bg-[#C1FF00] hover:bg-[#d2ff47] active:bg-[#b2eb00] disabled:bg-[#D8D7D2] disabled:text-[#101010]/50 text-[#101010] py-4 px-6 font-body text-[14px] leading-[1.2] tracking-[0.03em] transition-colors cursor-pointer disabled:cursor-not-allowed whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#101010]"
              >
                {isExclusiveUninvited
                  ? 'INVITED DROP ONLY'
                  : isDropLimitReached
                    ? 'DROP LIMIT REACHED'
                    : isSoldOut
                      ? sizeStockMap
                        ? `SIZE ${activeSize} OUT OF STOCK`
                        : 'CURRENTLY OUT OF STOCK'
                      : isStockLimitReached
                        ? `MAX AVAILABLE IN BAG (${effectiveStock})`
                        : justAdded
                          ? `ADDED SIZE ${activeSize} TO BAG`
                          : `ADD TO BAG — ${formatUsdPriceString(product.price)}`}
              </button>

              {isSoldOut && (
                <RestockAlertBox
                  productId={product.id}
                  productName={product.name}
                  size={activeSize}
                  defaultEmail={user?.email ?? ''}
                />
              )}

              <dl className="border-t border-[#101010]/15 pt-5 grid grid-cols-1 gap-3 text-[13px] leading-[1.4]">
                <div className="flex justify-between gap-4 border-b border-[#101010]/10 pb-2.5">
                  <dt className="text-[#101010]/65 shrink-0">FABRIC</dt>
                  <dd className="text-right text-[#101010]">{product.fabric}</dd>
                </div>
                <div className="flex justify-between gap-4 border-b border-[#101010]/10 pb-2.5">
                  <dt className="text-[#101010]/65 shrink-0">FIT</dt>
                  <dd className="text-right text-[#101010]">{product.fit}</dd>
                </div>
                <div className="flex justify-between gap-4 border-b border-[#101010]/10 pb-2.5">
                  <dt className="text-[#101010]/65 shrink-0">COLORWAY</dt>
                  <dd className="text-right text-[#101010]">{product.colorway}</dd>
                </div>
                <div className="flex justify-between gap-4 pb-1">
                  <dt className="text-[#101010]/65 shrink-0">CARE</dt>
                  <dd className="text-right text-[#101010]">{product.care}</dd>
                </div>
              </dl>

              <div className="border-t border-[#101010]/15 pt-5 flex flex-col gap-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-body text-[12px] tracking-[0.03em] text-[#101010]">
                    FIT &amp; SILHOUETTE GUIDE
                  </span>
                  <span className="font-body text-[11px] tracking-[0.03em] text-[#101010]/70">
                    {product.fitProfile}
                  </span>
                </div>

                <div
                  aria-label={`Fit profile: ${product.fitProfile}`}
                  className="grid grid-cols-4 gap-1.5"
                >
                  {FIT_PROFILES.map((profile) => {
                    const active = product.fitProfile === profile;
                    return (
                      <div key={profile} className="flex flex-col gap-1.5">
                        <div
                          className={`h-1.5 w-full ${
                            active ? 'bg-[#101010]' : 'bg-[#101010]/15'
                          }`}
                        />
                        <span
                          className={`font-body text-[10px] tracking-[0.03em] text-center ${
                            active
                              ? 'text-[#101010] font-bold'
                              : 'text-[#101010]/50'
                          }`}
                        >
                          {profile}
                        </span>
                      </div>
                    );
                  })}
                </div>

                <p className="font-body text-[12px] leading-[1.45] text-[#101010]/80 bg-[#E8E7E0] border-l-2 border-[#101010] px-3 py-2.5">
                  {product.modelNote}
                </p>

                <ul className="flex flex-col gap-1.5 text-[12px] leading-[1.4] text-[#101010]/80">
                  {product.craftDetails.map((detail) => (
                    <li key={detail} className="flex items-start gap-2">
                      <span className="text-[#101010] font-bold shrink-0">
                        /
                      </span>
                      <span>{detail}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </div>

          <section
            id="product-reviews-section"
            aria-labelledby="product-reviews-heading"
            className="mt-12 border-t border-[#101010]/15 pt-8 sm:pt-10"
          >
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-start">
              <div className="lg:col-span-5 flex flex-col gap-5">
                <div>
                  <p className="font-body text-[11px] tracking-[0.04em] text-[#101010]/65">
                    GARMENT FEEDBACK / VERIFIED MEMBERS
                  </p>
                  <div className="mt-1.5 flex items-baseline justify-between gap-4">
                    <h3
                      id="product-reviews-heading"
                      className="font-display font-black text-[24px] sm:text-[30px] leading-[1] tracking-[-0.03em] text-[#101010]"
                    >
                      REVIEWS ({reviewSummary.count})
                    </h3>
                    <div className="flex items-center gap-1.5 tabular-nums">
                      <Star
                        className={`w-4 h-4 ${
                          reviewSummary.count > 0
                            ? 'fill-[#101010] text-[#101010]'
                            : 'text-[#101010]/40'
                        }`}
                        aria-hidden="true"
                      />
                      <span className="font-display font-black text-[20px] tracking-[-0.02em]">
                        {reviewSummary.count > 0
                          ? reviewSummary.formattedAverage
                          : '—'}
                      </span>
                      <span className="font-body text-[12px] text-[#101010]/60">
                        / 5
                      </span>
                    </div>
                  </div>
                </div>

                {!isVerifiedMember ? (
                  <div className="bg-[#E8E7E0] border border-[#101010]/25 p-5 flex flex-col gap-3">
                    <p className="font-body text-[12px] tracking-[0.04em] text-[#101010]">
                      LEAVE A 5-STAR RATING &amp; COMMENT
                    </p>
                    <p className="font-body text-[13px] leading-[1.45] text-[#101010]/75">
                      Verify with Google, Email Link, or Phone SMS OTP to rate{' '}
                      {product.name} and share fit or fabric notes with other
                      shoppers.
                    </p>
                    {reviewSubmitError && (
                      <p
                        role="alert"
                        className="font-body text-[12px] text-[#991b1b] bg-[#fee2e2] border border-[#991b1b]/30 px-3 py-2"
                      >
                        {reviewSubmitError}
                      </p>
                    )}
                    <button
                      type="button"
                      disabled={signingInReview}
                      onClick={handleSignInForReview}
                      className="w-full bg-[#101010] hover:bg-[#262626] text-[#C1FF00] py-3 px-4 font-body text-[12px] tracking-[0.04em] transition-colors cursor-pointer disabled:opacity-50"
                    >
                      {signingInReview
                        ? 'CONNECTING...'
                        : onOpenAuth
                          ? 'SIGN IN OR VERIFY TO REVIEW'
                          : 'SIGN IN WITH GOOGLE TO REVIEW'}
                    </button>
                  </div>
                ) : (
                  <form
                    onSubmit={handleSubmitReview}
                    noValidate
                    className="bg-[#F8F7F3] border border-[#101010]/20 p-5 flex flex-col gap-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-body text-[12px] tracking-[0.04em] text-[#101010]">
                        {ownReview ? 'EDIT YOUR REVIEW' : 'WRITE A REVIEW'}
                      </span>
                      {purchasedInOrder && (
                        <span className="bg-[#101010] text-[#C1FF00] px-2 py-0.5 font-body text-[10px] tracking-[0.03em]">
                          PURCHASED · #{purchasedInOrder.orderNumber}
                        </span>
                      )}
                    </div>

                    <div>
                      <span className="block font-body text-[11px] tracking-[0.04em] text-[#101010]/75 mb-1.5">
                        STAR RATING ({rating} / 5)
                      </span>
                      <div
                        role="group"
                        aria-label="Select 5-star rating"
                        className="flex items-center gap-1.5"
                      >
                        {STAR_VALUES.map((starVal) => {
                          const filled = starVal <= rating;
                          return (
                            <button
                              key={starVal}
                              type="button"
                              aria-label={`Rate ${starVal} ${starVal === 1 ? 'star' : 'stars'}`}
                              aria-pressed={rating === starVal}
                              onClick={() => {
                                setRating(starVal);
                                if (reviewErrors.rating) {
                                  setReviewErrors((prev) => ({
                                    ...prev,
                                    rating: undefined,
                                  }));
                                }
                              }}
                              className={`w-10 h-10 border flex items-center justify-center transition-colors cursor-pointer ${
                                filled
                                  ? 'border-[#101010] bg-[#101010] text-[#C1FF00]'
                                  : 'border-[#101010]/25 bg-white text-[#101010]/40 hover:border-[#101010] hover:text-[#101010]'
                              }`}
                            >
                              <Star
                                className={`w-4 h-4 ${filled ? 'fill-[#C1FF00]' : ''}`}
                                aria-hidden="true"
                              />
                            </button>
                          );
                        })}
                      </div>
                      {reviewErrors.rating && (
                        <p className="mt-1 font-body text-[11px] text-[#B91C1C]">
                          {reviewErrors.rating}
                        </p>
                      )}
                    </div>

                    <div>
                      <div className="flex items-center justify-between gap-2 mb-1.5">
                        <label
                          htmlFor="product-review-comment"
                          className="font-body text-[11px] tracking-[0.04em] text-[#101010]/75"
                        >
                          YOUR COMMENT
                        </label>
                        <span className="font-body text-[11px] text-[#101010]/60 tabular-nums">
                          {comment.trim().length}/{REVIEW_COMMENT_MAX}
                        </span>
                      </div>
                      <textarea
                        id="product-review-comment"
                        rows={3}
                        maxLength={REVIEW_COMMENT_MAX}
                        value={comment}
                        onChange={(e) => {
                          setComment(e.target.value);
                          if (reviewErrors.comment) {
                            setReviewErrors((prev) => ({
                              ...prev,
                              comment: undefined,
                            }));
                          }
                          if (reviewNotice) setReviewNotice(null);
                        }}
                        placeholder="Share fit, fabric weight, or sizing impressions..."
                        className="w-full bg-white border border-[#101010]/25 focus:border-[#101010] px-3.5 py-2.5 font-body text-[13px] text-[#101010] outline-none resize-y"
                      />
                      {reviewErrors.comment && (
                        <p className="mt-1 font-body text-[11px] text-[#B91C1C]">
                          {reviewErrors.comment}
                        </p>
                      )}
                    </div>

                    {reviewSubmitError && (
                      <p
                        role="alert"
                        className="font-body text-[12px] text-[#991b1b] bg-[#fee2e2] border border-[#991b1b]/30 px-3 py-2"
                      >
                        {reviewSubmitError}
                      </p>
                    )}

                    {reviewNotice && (
                      <p
                        role="status"
                        className="font-body text-[11px] tracking-[0.03em] bg-[#101010] text-[#C1FF00] px-3 py-2"
                      >
                        {reviewNotice}
                      </p>
                    )}

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="submit"
                        disabled={reviewSubmitting}
                        className="flex-1 bg-[#C1FF00] hover:bg-[#d2ff47] active:bg-[#b2eb00] text-[#101010] py-3 px-4 font-body text-[12px] tracking-[0.04em] transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap"
                      >
                        {reviewSubmitting
                          ? 'SAVING REVIEW...'
                          : ownReview
                            ? 'UPDATE REVIEW'
                            : 'POST REVIEW'}
                      </button>

                      {ownReview && (
                        <button
                          type="button"
                          disabled={reviewDeleting}
                          onClick={handleDeleteOwnReview}
                          aria-label="Delete your review"
                          className="inline-flex items-center gap-1.5 border border-[#101010]/30 hover:border-[#991b1b] hover:text-[#991b1b] px-3.5 py-3 font-body text-[11px] tracking-[0.03em] transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                        >
                          <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>{reviewDeleting ? 'REMOVING...' : 'DELETE'}</span>
                        </button>
                      )}
                    </div>
                  </form>
                )}
              </div>

              <div className="lg:col-span-7 flex flex-col gap-3">
                {sortedReviews.length === 0 ? (
                  <div className="bg-[#E8E7E0] border border-[#101010]/15 p-6 sm:p-8">
                    <p className="font-display font-black text-[20px] tracking-[-0.02em] text-[#101010]">
                      NO MEMBER REVIEWS YET.
                    </p>
                    <p className="mt-2 font-body text-[13px] leading-[1.5] text-[#101010]/70">
                      Be the first verified member to share how {product.name}{' '}
                      fits and wears in rotation.
                    </p>
                  </div>
                ) : (
                  <ul className="flex flex-col gap-3">
                    {sortedReviews.map((item) => {
                      const isOwn = user?.uid === item.userId;
                      return (
                        <li
                          key={item.id}
                          className={`border p-4 sm:p-5 flex flex-col gap-2.5 ${
                            isOwn
                              ? 'border-[#101010] bg-[#F8F7F3]'
                              : 'border-[#101010]/15 bg-[#E8E7E0]/60'
                          }`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2 min-w-0">
                              <span className="font-body text-[13px] font-bold tracking-[0.02em] text-[#101010] truncate">
                                {item.userName.toUpperCase()}
                              </span>
                              {item.isStaff === true && (
                                <span className="bg-[#C1FF00] text-[#101010] border border-[#101010] px-1.5 py-0.5 font-body text-[10px] font-semibold tracking-[0.03em]">
                                  BERNOS STAFF
                                </span>
                              )}
                              {isOwn && (
                                <span className="bg-[#101010] text-[#C1FF00] px-1.5 py-0.5 font-body text-[10px] tracking-[0.03em]">
                                  YOUR REVIEW
                                </span>
                              )}
                            </div>

                            <span className="font-body text-[11px] tracking-[0.03em] text-[#101010]/60 tabular-nums">
                              {formatShortTimestamp(
                                item.updatedAtMs ?? item.createdAtMs
                              )}
                            </span>
                          </div>

                          <div
                            aria-label={`${item.rating} out of 5 stars`}
                            className="flex items-center gap-1"
                          >
                            {STAR_VALUES.map((starVal) => (
                              <Star
                                key={starVal}
                                className={`w-3.5 h-3.5 ${
                                  starVal <= item.rating
                                    ? 'fill-[#101010] text-[#101010]'
                                    : 'text-[#101010]/25'
                                }`}
                                aria-hidden="true"
                              />
                            ))}
                          </div>

                          <p className="font-body text-[14px] leading-[1.5] text-[#101010]/90">
                            {item.comment}
                          </p>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
