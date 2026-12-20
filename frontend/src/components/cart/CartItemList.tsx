import { lazy, Suspense } from 'react';
import {
  Check,
  Copy,
  MapPin,
  Minus,
  Plus,
  ShoppingBag,
  Store,
  Trash2,
  Truck,
} from 'lucide-react';
import type { ProductItem } from '../../data/collection';
import type { ShopLocation } from '../../data/shops';
import {
  canAddProductToBag,
  getEffectiveSizeStockMap,
  getExclusiveBagQuantity,
  type BagStockValidationResult,
  type OrderRecordSummary,
  type ProductStatsRecord,
} from '../../utils/adminOperations';
import {
  DELIVERY_BASE_FEE,
  DELIVERY_PER_KM_RATE,
  formatCurrency,
  type BagEntry,
  type BagTotals,
  type DetailedBagItem,
  type FulfillmentType,
} from '../../utils/catalog';
import type { LngLatPoint } from '../../utils/mapboxDelivery';
import { formatOrderCredentialsText } from '../../utils/orderCodes';
import type { SelectedDeliveryLocation } from '../DeliveryMapboxPicker';
import { ResponsiveImage } from '../ResponsiveImage';

const LazyDeliveryMapboxPicker = lazy(() =>
  import('../DeliveryMapboxPicker').then((mod) => ({
    default: mod.DeliveryMapboxPicker,
  }))
);

interface CartItemListProps {
  activeShop: ShopLocation;
  bag: BagEntry[];
  detailedItems: DetailedBagItem[];
  totals: BagTotals;
  statsMap: Record<string, ProductStatsRecord>;
  hasExclusiveAccess: boolean;
  remainingDropUnits?: number;
  isVerifiedMember: boolean;
  ordersCount: number;
  fulfillmentType: FulfillmentType;
  selectedMapPoint: LngLatPoint | null;
  selectedMapLabel: string | null;
  parsedDistanceKm: number | null;
  hasPickedMapDistance: boolean;
  showBagMap: boolean;
  stockValidation: BagStockValidationResult;
  recentLocalOrders: OrderRecordSummary[];
  copiedReceiptTarget: 'ORDER' | 'CODE' | 'BOTH' | 'RECENT' | null;
  onToggleBagMap: () => void;
  onSelectFulfillment: (mode: FulfillmentType) => void;
  onMapboxLocationSelect: (loc: SelectedDeliveryLocation) => void;
  onUpdateQuantity: (
    productId: string,
    size: string,
    delta: number,
    bundleId?: string,
    colorVariantId?: string
  ) => void;
  onRemoveItem: (
    productId: string,
    size: string,
    bundleId?: string,
    colorVariantId?: string
  ) => void;
  onClearBag: () => void;
  onRemoveBlockedItems: () => void;
  onProceedToCheckout: () => void;
  onCopyReceiptTarget: (
    target: 'ORDER' | 'CODE' | 'BOTH' | 'RECENT',
    text: string
  ) => void;
  onClose: () => void;
  onExploreClothes: () => void;
  onOpenOrderHistory?: () => void;
  onTrackOrder?: (orderNumber: string, verificationCode: string) => void;
  onSelectProduct: (product: ProductItem) => void;
}

export function CartItemList({
  activeShop,
  bag,
  detailedItems,
  totals,
  statsMap,
  hasExclusiveAccess,
  remainingDropUnits,
  isVerifiedMember,
  ordersCount,
  fulfillmentType,
  selectedMapPoint,
  selectedMapLabel,
  parsedDistanceKm,
  hasPickedMapDistance,
  showBagMap,
  stockValidation,
  recentLocalOrders,
  copiedReceiptTarget,
  onToggleBagMap,
  onSelectFulfillment,
  onMapboxLocationSelect,
  onUpdateQuantity,
  onRemoveItem,
  onClearBag,
  onRemoveBlockedItems,
  onProceedToCheckout,
  onCopyReceiptTarget,
  onClose,
  onExploreClothes,
  onOpenOrderHistory,
  onTrackOrder,
  onSelectProduct,
}: CartItemListProps) {
  const fmt = (amountUsd: number) => formatCurrency(amountUsd);
  const exclusiveProductIds = new Set(
    detailedItems.filter((item) => item.product.isExclusive).map((item) => item.product.id)
  );
  const exclusiveInBag = getExclusiveBagQuantity(bag, exclusiveProductIds);

  if (detailedItems.length === 0) {
    const latestLocal = recentLocalOrders[0];
    return (
      <div className="flex-1 px-5 sm:px-6 py-12 flex flex-col items-start justify-center gap-6">
        <div className="w-12 h-12 bg-[#101010] text-[#C1FF00] flex items-center justify-center">
          <ShoppingBag className="w-5 h-5" />
        </div>

        <div>
          <h3 className="font-display font-black text-[28px] leading-[1] tracking-[-0.04em] text-[#101010]">
            YOUR BAG IS EMPTY.
          </h3>
          <p className="mt-3 font-body text-[15px] leading-[1.5] text-[#101010]/75 max-w-[34ch]">
            Add heavyweight hoodies, dry-hand tees, or ripstop cargos from Drop
            001 to build your uniform.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => {
              onClose();
              onExploreClothes();
            }}
            className="bg-[#C1FF00] hover:bg-[#d2ff47] active:bg-[#b2eb00] text-[#101010] px-6 py-3.5 font-body text-[13px] tracking-[0.03em] transition-colors cursor-pointer whitespace-nowrap"
          >
            EXPLORE CLOTHES
          </button>
          {isVerifiedMember && onOpenOrderHistory && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenOrderHistory();
              }}
              className="border border-[#101010] bg-transparent hover:bg-[#101010] hover:text-[#C1FF00] text-[#101010] px-5 py-3.5 font-body text-[12px] tracking-[0.03em] transition-colors cursor-pointer whitespace-nowrap tabular-nums"
            >
              ORDER HISTORY ({ordersCount})
            </button>
          )}
        </div>

        {latestLocal && (
          <div className="w-full bg-[#E8E7E0] border border-[#101010]/25 p-4 flex flex-col gap-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="font-body text-[10px] tracking-[0.04em] text-[#101010]/65">
                LAST SAVED ORDER ON THIS DEVICE
              </span>
              <span className="font-body text-[10px] font-semibold text-[#101010] tabular-nums">
                {latestLocal.orderNumber}
              </span>
            </div>
            <p className="font-body text-[12px] font-semibold text-[#101010] tabular-nums">
              CODE: {latestLocal.verificationCode}
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() =>
                  onCopyReceiptTarget(
                    'RECENT',
                    formatOrderCredentialsText(
                      latestLocal.orderNumber,
                      latestLocal.verificationCode
                    )
                  )
                }
                className="inline-flex items-center gap-1 border border-[#101010] bg-white hover:bg-[#101010] hover:text-[#C1FF00] px-3 py-1.5 font-body text-[10.5px] tracking-[0.04em] cursor-pointer"
              >
                {copiedReceiptTarget === 'RECENT' ? (
                  <>
                    <Check className="w-3 h-3" aria-hidden="true" />
                    <span>COPIED BOTH</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3 h-3" aria-hidden="true" />
                    <span>COPY ORDER # &amp; CODE</span>
                  </>
                )}
              </button>
              {onTrackOrder && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onTrackOrder(
                      latestLocal.orderNumber,
                      latestLocal.verificationCode
                    );
                  }}
                  className="bg-[#101010] hover:bg-[#2a2a2a] text-[#C1FF00] px-3 py-1.5 font-body text-[10.5px] tracking-[0.04em] cursor-pointer"
                >
                  TRACK THIS ORDER
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <>
      <div className="flex-1 overflow-y-auto min-h-0 flex flex-col">
        <div className="px-5 sm:px-6 py-3.5 border-b border-[#101010]/15 bg-[#E7E6DF] shrink-0 flex flex-col gap-3">
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              aria-pressed={fulfillmentType === 'PICKUP'}
              onClick={() => onSelectFulfillment('PICKUP')}
              className={`inline-flex items-center justify-center gap-1.5 border py-2 px-2.5 font-body text-[11px] tracking-[0.03em] transition-colors cursor-pointer ${
                fulfillmentType === 'PICKUP'
                  ? 'border-[#101010] bg-[#101010] text-[#C1FF00]'
                  : 'border-[#101010]/25 bg-white text-[#101010] hover:border-[#101010]'
              }`}
            >
              <Store className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>PICK UP (FREE)</span>
            </button>
            <button
              type="button"
              aria-pressed={fulfillmentType === 'DELIVERY'}
              onClick={() => onSelectFulfillment('DELIVERY')}
              className={`inline-flex items-center justify-center gap-1.5 border py-2 px-2.5 font-body text-[11px] tracking-[0.03em] transition-colors cursor-pointer ${
                fulfillmentType === 'DELIVERY'
                  ? 'border-[#101010] bg-[#101010] text-[#C1FF00]'
                  : 'border-[#101010]/25 bg-white text-[#101010] hover:border-[#101010]'
              }`}
            >
              <Truck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>
                DELIVERY ({fmt(DELIVERY_BASE_FEE)} + {fmt(DELIVERY_PER_KM_RATE)}/KM)
              </span>
            </button>
          </div>

          {fulfillmentType === 'PICKUP' ? (
            <div className="border border-[#101010]/20 bg-[#F1F0EA] px-3 py-2 flex items-center justify-between gap-2 text-[11px] tracking-[0.03em] text-[#101010]">
              <span className="truncate">
                {activeShop.shortLabel} PICK UP · {activeShop.address},{' '}
                {activeShop.city}
              </span>
              <span className="bg-[#101010] text-[#C1FF00] px-1.5 py-0.5 text-[10px] font-semibold shrink-0">
                FREE
              </span>
            </div>
          ) : (
            <div className="border border-[#101010]/20 bg-[#F1F0EA] p-2.5 flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2 text-[11px] tracking-[0.03em] text-[#101010]">
                <span>
                  DRIVER RATE: {fmt(DELIVERY_BASE_FEE)} START +{' '}
                  {fmt(DELIVERY_PER_KM_RATE)}/KM
                </span>
                <span className="bg-[#101010] text-[#C1FF00] px-1.5 py-0.5 text-[10px] font-semibold tabular-nums shrink-0">
                  {hasPickedMapDistance
                    ? `${fmt(totals.driverDeliveryFee)} TO DRIVER`
                    : 'PICK ON MAP'}
                </span>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-body text-[11px] text-[#101010]/80 truncate">
                  {hasPickedMapDistance
                    ? `${totals.deliveryDistanceKm} KM${
                        selectedMapLabel
                          ? ` · ${selectedMapLabel}`
                          : ` FROM ${activeShop.shortLabel}`
                      }`
                    : `Pin drop-off around ${activeShop.city} (${activeShop.shortLabel})`}
                </span>
                <button
                  type="button"
                  onClick={onToggleBagMap}
                  aria-expanded={showBagMap}
                  className="inline-flex items-center gap-1.5 bg-[#101010] hover:bg-[#262626] text-[#C1FF00] px-2.5 py-1 font-body text-[10px] tracking-[0.04em] cursor-pointer whitespace-nowrap shrink-0"
                >
                  <MapPin className="w-3 h-3" aria-hidden="true" />
                  <span>
                    {showBagMap
                      ? 'HIDE MAP'
                      : hasPickedMapDistance
                        ? 'CHANGE MAP PIN'
                        : 'PICK ON MAP'}
                  </span>
                </button>
              </div>

              {showBagMap && (
                <div className="pt-1">
                  <Suspense
                    fallback={
                      <div className="border border-[#101010]/20 bg-white px-3 py-4 font-body text-[11px] text-[#101010]/70">
                        LOADING MAPBOX PIN PICKER...
                      </div>
                    }
                  >
                    <LazyDeliveryMapboxPicker
                      compact
                      activeShop={activeShop}
                      selectedCoordinates={selectedMapPoint}
                      currentDistanceKm={parsedDistanceKm}
                      onSelectLocation={onMapboxLocationSelect}
                      onSwitchToPickup={() => onSelectFulfillment('PICKUP')}
                    />
                  </Suspense>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="px-5 sm:px-6 divide-y divide-[#101010]/15">
          {detailedItems.map(
            ({ entry, product, lineTotal, bundleDiscountRate }) => {
              const hasSizeStock = Boolean(
                getEffectiveSizeStockMap(product, statsMap)
              );
              const bagEligibility = canAddProductToBag({
                product,
                size: entry.size,
                bag,
                statsMap,
                hasExclusiveAccess,
                remainingDropUnits,
                exclusiveProductIds,
              });
              const availableStock = bagEligibility.availableStock;
              const productBagQty = bagEligibility.inBagQuantity;
              const isItemSoldOut = availableStock <= 0;
              const isExclusiveUninvited = Boolean(
                product.isExclusive && !hasExclusiveAccess
              );
              const isDropLimitExceeded = Boolean(
                product.isExclusive &&
                  hasExclusiveAccess &&
                  typeof remainingDropUnits === 'number' &&
                  exclusiveInBag > remainingDropUnits
              );
              const isExclusiveLocked = isExclusiveUninvited || isDropLimitExceeded;
              const isOverStock =
                !isItemSoldOut && productBagQty > availableStock;
              const canIncrement = bagEligibility.allowed;

              const matchedVariant = entry.colorVariantId
                ? product.colorVariants?.find((v) => v.id === entry.colorVariantId)
                : undefined;
              const displayColor = entry.colorName || matchedVariant?.name;

              return (
                <div
                  key={`${product.id}-${entry.size}-${entry.colorVariantId ?? 'default'}-${entry.bundleId ?? 'single'}`}
                  className="py-5 flex gap-4 items-start"
                >
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onSelectProduct(product);
                    }}
                    aria-label={`View ${product.name} details`}
                    className="relative w-24 aspect-[427/460] bg-[#D8D7D2] shrink-0 overflow-hidden cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#101010]"
                  >
                    <ResponsiveImage
                      src={matchedVariant?.image || product.image}
                      alt={product.alt}
                      sizes="96px"
                      className="w-full h-full object-cover object-center"
                    />
                    {isItemSoldOut && (
                      <span className="absolute top-1.5 left-1.5 bg-[#101010] text-[#F1F0EA] px-1.5 py-0.5 font-body text-[9px] tracking-[0.04em]">
                        SOLD OUT
                      </span>
                    )}
                    {product.isExclusive && (
                      <span className="absolute bottom-1.5 left-1.5 bg-[#C1FF00] text-[#101010] px-1.5 py-0.5 font-body text-[9px] font-semibold tracking-[0.04em]">
                        VIP
                      </span>
                    )}
                  </button>

                  <div className="flex-1 min-w-0 flex flex-col gap-2">
                    <div className="flex items-baseline justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onSelectProduct(product);
                        }}
                        className="font-body text-[15px] leading-[1.2] tracking-[0.02em] text-[#101010] hover:underline underline-offset-4 text-left cursor-pointer"
                      >
                        {product.name}
                      </button>
                      <span className="font-body text-[15px] text-[#101010] tabular-nums shrink-0">
                        {fmt(lineTotal)}
                      </span>
                    </div>

                    <p className="font-body text-[12px] tracking-[0.03em] text-[#101010]/70">
                      {product.sku} · SIZE {entry.size}
                      {displayColor ? ` · ${displayColor.toUpperCase()}` : ''} ·{' '}
                      {fmt(lineTotal / Math.max(1, entry.quantity))} EA
                      {bundleDiscountRate > 0
                        ? ` · FIT BUNDLE (${Math.round(bundleDiscountRate * 100)}% OFF)`
                        : ''}
                    </p>

                    {isExclusiveLocked ? (
                      <p className="font-body text-[11px] tracking-[0.03em] text-[#991b1b] bg-[#fee2e2] px-2 py-1 self-start">
                        {isDropLimitExceeded
                          ? `DROP ALLOCATION LIMIT (${remainingDropUnits} MAX) — REDUCE QUANTITY`
                          : 'TOP CUSTOMERS ONLY — REMOVE TO CHECKOUT'}
                      </p>
                    ) : isItemSoldOut ? (
                      <p className="font-body text-[11px] tracking-[0.03em] text-[#991b1b] bg-[#fee2e2] px-2 py-1 self-start">
                        {hasSizeStock
                          ? `SIZE ${entry.size} SOLD OUT — REMOVE TO CHECKOUT`
                          : 'SOLD OUT — REMOVE TO CHECKOUT'}
                      </p>
                    ) : isOverStock ? (
                      <p className="font-body text-[11px] tracking-[0.03em] text-[#991b1b] bg-[#fee2e2] px-2 py-1 self-start">
                        {hasSizeStock
                          ? `ONLY ${availableStock} LEFT IN SIZE ${entry.size}`
                          : `ONLY ${availableStock} LEFT IN STOCK`}
                      </p>
                    ) : null}

                    <div className="mt-2 flex items-center justify-between gap-3">
                      <div className="inline-flex items-center border border-[#101010]/25 bg-white">
                        <button
                          type="button"
                          onClick={() =>
                            onUpdateQuantity(
                              product.id,
                              entry.size,
                              -1,
                              entry.bundleId,
                              entry.colorVariantId
                            )
                          }
                          aria-label={`Decrease quantity of ${product.name} size ${entry.size}${displayColor ? ` ${displayColor}` : ''}`}
                          className="w-8 h-8 flex items-center justify-center text-[#101010] hover:bg-[#101010] hover:text-[#C1FF00] transition-colors cursor-pointer"
                        >
                          <Minus className="w-3.5 h-3.5" />
                        </button>
                        <span
                          aria-label={`Quantity of ${product.name} size ${entry.size}${displayColor ? ` ${displayColor}` : ''}`}
                          className="min-w-[32px] text-center font-body text-[13px] tabular-nums text-[#101010]"
                        >
                          {entry.quantity}
                        </span>
                        <button
                          type="button"
                          disabled={!canIncrement}
                          onClick={() =>
                            onUpdateQuantity(
                              product.id,
                              entry.size,
                              1,
                              entry.bundleId,
                              entry.colorVariantId
                            )
                          }
                          aria-label={`Increase quantity of ${product.name} size ${entry.size}${displayColor ? ` ${displayColor}` : ''}`}
                          className="w-8 h-8 flex items-center justify-center text-[#101010] hover:bg-[#101010] hover:text-[#C1FF00] disabled:opacity-35 disabled:cursor-not-allowed disabled:hover:bg-transparent disabled:hover:text-[#101010] transition-colors cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      <button
                        type="button"
                        onClick={() =>
                          onRemoveItem(
                            product.id,
                            entry.size,
                            entry.bundleId,
                            entry.colorVariantId
                          )
                        }
                        aria-label={`Remove ${product.name} size ${entry.size}${displayColor ? ` ${displayColor}` : ''} from bag`}
                        className="inline-flex items-center gap-1 font-body text-[11px] tracking-[0.03em] text-[#101010]/65 hover:text-[#101010] transition-colors cursor-pointer py-1"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>REMOVE</span>
                      </button>
                    </div>
                  </div>
                </div>
              );
            }
          )}
        </div>
      </div>

      <div className="border-t border-[#101010]/15 bg-[#F1F0EA] px-5 sm:px-6 py-5 flex flex-col gap-3 shrink-0">
        <div className="flex items-center justify-between gap-3 text-[12px] tracking-[0.03em]">
          <span className="text-[#101010]/65">
            {totals.itemCount} PIECE{totals.itemCount === 1 ? '' : 'S'} SELECTED
          </span>
          <div className="flex items-center gap-3">
            {isVerifiedMember && onOpenOrderHistory && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenOrderHistory();
                }}
                className="text-[#101010] hover:underline underline-offset-4 cursor-pointer tabular-nums"
              >
                ORDER HISTORY ({ordersCount})
              </button>
            )}
            <button
              type="button"
              onClick={onClearBag}
              className="text-[#101010]/65 hover:text-[#101010] underline underline-offset-4 cursor-pointer"
            >
              CLEAR BAG
            </button>
          </div>
        </div>

        <div className="flex flex-col gap-1.5 text-[14px]">
          <div className="flex justify-between">
            <span className="text-[#101010]/75">SUBTOTAL</span>
            <span className="tabular-nums">{fmt(totals.subtotal)}</span>
          </div>
          {totals.bundleDiscount > 0 && (
            <div className="flex justify-between bg-[#101010] text-[#C1FF00] px-2.5 py-1.5 text-[12px] tracking-[0.03em]">
              <span>
                FIT BUNDLE SAVINGS (
                {totals.activeBundleRates.map((r) => `${r}%`).join(' + ')} OFF)
              </span>
              <span className="tabular-nums font-bold">
                -{fmt(totals.bundleDiscount)}
              </span>
            </div>
          )}
          <div className="flex justify-between">
            <span className="text-[#101010]/75">
              {fulfillmentType === 'PICKUP'
                ? 'STUDIO PICK UP'
                : hasPickedMapDistance
                  ? `DRIVER FEE (${fmt(DELIVERY_BASE_FEE)} + ${fmt(DELIVERY_PER_KM_RATE)}/KM × ${totals.deliveryDistanceKm} KM)`
                  : `DRIVER FEE (${fmt(DELIVERY_BASE_FEE)} + ${fmt(DELIVERY_PER_KM_RATE)}/KM)`}
            </span>
            <span className="tabular-nums font-medium text-[#101010]">
              {fulfillmentType === 'PICKUP'
                ? 'FREE'
                : hasPickedMapDistance
                  ? `${fmt(totals.driverDeliveryFee)} TO DRIVER`
                  : `PICK ON MAP (${fmt(DELIVERY_BASE_FEE)}+)`}
            </span>
          </div>
          <div className="flex justify-between font-display font-black text-[18px] tracking-[-0.02em] pt-2 border-t border-[#101010]/15">
            <span>
              {fulfillmentType === 'PICKUP'
                ? 'PICK UP TOTAL (PREPAID)'
                : 'GOODS TOTAL'}
            </span>
            <span className="tabular-nums">{fmt(totals.total)}</span>
          </div>
          {fulfillmentType === 'DELIVERY' && (
            <p className="font-body text-[11px] leading-[1.4] text-[#101010]/70">
              {hasPickedMapDistance
                ? `Driver fee (${fmt(totals.driverDeliveryFee)}) is paid directly to the delivery driver on arrival (combined arrival payment: ${fmt(totals.totalWithDriverFee)}).`
                : `Pick your delivery location on the map to calculate the exact driver fee (${fmt(DELIVERY_BASE_FEE)} starting fee + ${fmt(DELIVERY_PER_KM_RATE)} per km), paid directly to driver at arrival.`}
            </p>
          )}
        </div>

        {!stockValidation.isValid && (
          <div
            role="alert"
            className="font-body text-[12px] text-[#991b1b] bg-[#fee2e2] border border-[#991b1b]/30 px-3 py-2.5 flex flex-col gap-1.5"
          >
            <p>{stockValidation.blockingMessage}</p>
            {(stockValidation.soldOutProductIds.size > 0 ||
              stockValidation.exclusiveLockedProductIds.size > 0) && (
              <button
                type="button"
                onClick={onRemoveBlockedItems}
                className="self-start bg-[#101010] text-[#C1FF00] px-2.5 py-1 font-body text-[10px] tracking-[0.04em] cursor-pointer"
              >
                {stockValidation.exclusiveLockedProductIds.size > 0
                  ? 'REMOVE RESTRICTED ITEMS'
                  : 'REMOVE SOLD OUT'}
              </button>
            )}
          </div>
        )}

        <button
          type="button"
          disabled={!stockValidation.isValid}
          onClick={onProceedToCheckout}
          className="mt-1 w-full bg-[#C1FF00] hover:bg-[#d2ff47] active:bg-[#b2eb00] disabled:bg-[#D8D7D2] disabled:text-[#101010]/50 text-[#101010] py-4 px-6 font-body text-[14px] tracking-[0.03em] transition-colors cursor-pointer disabled:cursor-not-allowed whitespace-nowrap"
        >
          {!stockValidation.isValid
            ? stockValidation.exclusiveLockedProductIds.size > 0
              ? 'REMOVE RESTRICTED ITEM TO CHECKOUT'
              : 'REMOVE SOLD OUT TO CHECKOUT'
            : `PROCEED TO CHECKOUT — ${fmt(totals.total)}`}
        </button>
      </div>
    </>
  );
}
