import { useEffect, useRef, useState } from 'react';
import type { BagToastItem } from '../components/BagToast';
import type { ActiveFlyItem } from '../components/FlyToBagLayer';
import type { ProductItem } from '../data/collection';
import {
  canAddFitBundleToBag,
  canAddProductToBag,
  type ProductStatsRecord,
} from '../utils/adminOperations';
import {
  addFitBundleToBag,
  addItemToBag,
  calculateFitBundleQuote,
  formatCurrency,
  getBagCount,
  removeBagItem,
  updateBagItemQuantity,
  type BagEntry,
  type FitSelectionMap,
} from '../utils/catalog';
import {
  computeFlyArcKeyframes,
  findVisibleBagTargetElement,
  toFlyRect,
  type FlyOriginPayload,
  type FlyTargetScope,
} from '../utils/flyToBag';

const BAG_STORAGE_KEY = 'bernos_shopping_bag_v1';

function loadInitialBag(): BagEntry[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(BAG_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (entry): entry is BagEntry =>
          typeof entry?.productId === 'string' &&
          typeof entry?.size === 'string' &&
          typeof entry?.quantity === 'number' &&
          entry.quantity > 0 &&
          (entry.bundleId === undefined || typeof entry.bundleId === 'string')
      )
      .map((entry) => ({
        productId: entry.productId,
        size: entry.size,
        quantity: entry.quantity,
        ...(entry.bundleId ? { bundleId: entry.bundleId } : {}),
        ...(typeof entry.colorVariantId === 'string' && entry.colorVariantId
          ? { colorVariantId: entry.colorVariantId }
          : {}),
        ...(typeof entry.colorName === 'string' && entry.colorName
          ? { colorName: entry.colorName }
          : {}),
      }));
  } catch {
    return [];
  }
}

export function useBagManager(params: {
  allClothes: ProductItem[];
  statsMap: Record<string, ProductStatsRecord>;
  hasExclusiveAccess: boolean;
  remainingDropUnits?: number;
}) {
  const { allClothes, statsMap, hasExclusiveAccess, remainingDropUnits } = params;
  const exclusiveProductIds = new Set(
    allClothes.filter((p) => p.isExclusive).map((p) => p.id)
  );
  const [bag, setBag] = useState<BagEntry[]>(loadInitialBag);
  const [bagToast, setBagToast] = useState<BagToastItem | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const [flyingItems, setFlyingItems] = useState<ActiveFlyItem[]>([]);
  const [bagPulseByScope, setBagPulseByScope] = useState<
    Record<FlyTargetScope, number>
  >({
    navbar: 0,
    explore: 0,
    product: 0,
  });
  const flySequenceRef = useRef(0);
  const flySafetyTimersRef = useRef<Map<number, number>>(new Map());

  useEffect(() => {
    try {
      window.localStorage.setItem(BAG_STORAGE_KEY, JSON.stringify(bag));
    } catch {
      // Ignore storage quota errors cleanly
    }
  }, [bag]);

  useEffect(() => {
    const safetyTimers = flySafetyTimersRef.current;
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
      for (const timer of safetyTimers.values()) {
        window.clearTimeout(timer);
      }
      safetyTimers.clear();
    };
  }, []);

  const showToast = (nextToast: BagToastItem) => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    setBagToast(nextToast);
    toastTimerRef.current = window.setTimeout(() => {
      setBagToast(null);
    }, 3800);
  };

  const handleFlightComplete = (id: number, targetScope: FlyTargetScope) => {
    const existingTimer = flySafetyTimersRef.current.get(id);
    if (existingTimer !== undefined) {
      window.clearTimeout(existingTimer);
      flySafetyTimersRef.current.delete(id);
    }
    let removedAny = false;
    setFlyingItems((prev) => {
      const next = prev.filter((item) => item.id !== id);
      removedAny = next.length !== prev.length;
      return next;
    });
    if (removedAny) {
      setBagPulseByScope((prev) => ({
        ...prev,
        [targetScope]: prev[targetScope] + 1,
      }));
    }
  };

  const triggerFlyToBag = (origin?: FlyOriginPayload) => {
    if (!origin || typeof window === 'undefined') return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      return;
    }
    const targetEl = findVisibleBagTargetElement(origin.preferredTarget);
    if (!targetEl) return;

    const targetRect = toFlyRect(targetEl.getBoundingClientRect());
    const resolvedScope =
      (targetEl.dataset.bagTarget as FlyTargetScope | undefined) ??
      origin.preferredTarget ??
      'navbar';
    const arc = computeFlyArcKeyframes(origin.sourceRect, targetRect);

    flySequenceRef.current += 1;
    const flyId = flySequenceRef.current;
    const nextItem: ActiveFlyItem = {
      id: flyId,
      imageSrc: origin.imageSrc,
      alt: origin.alt,
      badgeText: origin.badgeText,
      arc,
      targetScope: resolvedScope,
    };

    setFlyingItems((prev) => [...prev.slice(-5), nextItem]);

    const safetyDelayMs = Math.round(arc.durationSec * 1000) + 300;
    const timer = window.setTimeout(() => {
      handleFlightComplete(flyId, resolvedScope);
    }, safetyDelayMs);
    flySafetyTimersRef.current.set(flyId, timer);
  };

  const handleAddToBag = (
    productId: string,
    size: string,
    origin?: FlyOriginPayload,
    colorVariantId?: string,
    colorName?: string
  ) => {
    const addedProduct = allClothes.find((item) => item.id === productId);
    if (!addedProduct) return;

    const eligibility = canAddProductToBag({
      product: addedProduct,
      size,
      bag,
      statsMap,
      addQuantity: 1,
      hasExclusiveAccess,
      remainingDropUnits,
      exclusiveProductIds,
    });
    if (!eligibility.allowed) return;

    setBag((prev) => {
      const latestCheck = canAddProductToBag({
        product: addedProduct,
        size,
        bag: prev,
        statsMap,
        addQuantity: 1,
        hasExclusiveAccess,
        remainingDropUnits,
        exclusiveProductIds,
      });
      if (!latestCheck.allowed) return prev;
      return addItemToBag(prev, productId, size, undefined, colorVariantId, colorName);
    });

    triggerFlyToBag(origin);

    showToast({
      id: Date.now(),
      product: addedProduct,
      size,
    });
  };

  const handleAddFitToBag = (
    selections: FitSelectionMap,
    origin?: FlyOriginPayload
  ) => {
    const quote = calculateFitBundleQuote(selections, allClothes);
    if (!quote.isEligible) return;

    const bundleStock = canAddFitBundleToBag(
      selections,
      allClothes,
      bag,
      statsMap,
      hasExclusiveAccess,
      remainingDropUnits
    );
    if (!bundleStock.allowed) return;

    const bundleId = `fit-${Date.now()}`;
    setBag((prev) => {
      const latestStock = canAddFitBundleToBag(
        selections,
        allClothes,
        prev,
        statsMap,
        hasExclusiveAccess,
        remainingDropUnits
      );
      if (!latestStock.allowed) return prev;
      return addFitBundleToBag(prev, selections, allClothes, bundleId);
    });

    triggerFlyToBag(origin);

    const leadChoice =
      selections.OUTERWEAR ?? selections.TOPS ?? selections.BOTTOMS;
    const leadProduct = leadChoice
      ? allClothes.find((item) => item.id === leadChoice.productId)
      : undefined;

    if (leadProduct && leadChoice) {
      showToast({
        id: Date.now(),
        product: leadProduct,
        size: leadChoice.size,
        bundleSummary: {
          pieceCount: quote.pieceCount,
          discountPercent: quote.discountPercent,
          finalPrice: formatCurrency(quote.finalPrice),
        },
      });
    }
  };

  const handleUpdateQuantity = (
    productId: string,
    size: string,
    delta: number,
    bundleId?: string,
    colorVariantId?: string
  ) => {
    setBag((prev) => {
      if (delta > 0) {
        const product = allClothes.find((item) => item.id === productId);
        if (!product) return prev;
        const eligibility = canAddProductToBag({
          product,
          size,
          bag: prev,
          statsMap,
          addQuantity: delta,
          hasExclusiveAccess,
          remainingDropUnits,
          exclusiveProductIds,
        });
        if (!eligibility.allowed) return prev;
      }
      return updateBagItemQuantity(prev, productId, size, delta, bundleId, colorVariantId);
    });
  };

  const handleRemoveItem = (
    productId: string,
    size: string,
    bundleId?: string,
    colorVariantId?: string
  ) => {
    setBag((prev) => removeBagItem(prev, productId, size, bundleId, colorVariantId));
  };

  const handleClearBag = () => {
    setBag([]);
  };

  return {
    bag,
    bagCount: getBagCount(bag),
    bagToast,
    setBagToast,
    flyingItems,
    bagPulseByScope,
    handleFlightComplete,
    handleAddToBag,
    handleAddFitToBag,
    handleUpdateQuantity,
    handleRemoveItem,
    handleClearBag,
  };
}
