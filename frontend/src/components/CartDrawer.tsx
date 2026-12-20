import { useEffect, useState } from 'react';
import type { PromoValidationQuote } from '../../../shared/types';
import type { BernosAuthUser } from '../supabase';
import { AnimatePresence, motion } from 'motion/react';
import { ShoppingBag, X } from 'lucide-react';
import { ALL_CLOTHES, type ProductItem } from '../data/collection';
import { DEFAULT_SHOP_LOCATION, type ShopLocation } from '../data/shops';
import {
  useCheckout,
  type CheckoutServiceDeps,
  type OrderRecordedResult,
} from '../hooks/useCheckout';
import type { ProductStatsRecord } from '../utils/adminOperations';
import type { BackendOrderRecord } from '../utils/backendApi';
import type { BagEntry } from '../utils/catalog';
import { CartCheckoutForm } from './cart/CartCheckoutForm';
import { CartItemList } from './cart/CartItemList';
import { CartReceiptView } from './cart/CartReceiptView';

const EASE = [0.16, 1, 0.3, 1] as const;

export interface CartDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  activeShop?: ShopLocation;
  shopsLoaded?: boolean;
  products?: ProductItem[];
  bag: BagEntry[];
  authUser?: BernosAuthUser | null;
  statsMap?: Record<string, ProductStatsRecord>;
  hasExclusiveAccess?: boolean;
  remainingDropUnits?: number;
  ordersCount?: number;
  onOpenAuth?: () => void;
  onOpenOrderHistory?: () => void;
  onTrackOrder?: (orderNumber: string, verificationCode: string) => void;
  onOrderRecorded?: (
    order: BackendOrderRecord
  ) => Promise<OrderRecordedResult | void> | OrderRecordedResult | void;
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
  onExploreClothes: () => void;
  onSelectProduct: (product: ProductItem) => void;
  services?: CheckoutServiceDeps;
}

export function CartDrawer({
  isOpen,
  onClose,
  activeShop = DEFAULT_SHOP_LOCATION,
  shopsLoaded = true,
  products = ALL_CLOTHES,
  bag,
  authUser = null,
  statsMap = {},
  hasExclusiveAccess = true,
  remainingDropUnits,
  ordersCount = 0,
  onOpenAuth,
  onOpenOrderHistory,
  onTrackOrder,
  onOrderRecorded,
  onUpdateQuantity,
  onRemoveItem,
  onClearBag,
  onExploreClothes,
  onSelectProduct,
  services,
}: CartDrawerProps) {
  const [appliedPromo, setAppliedPromo] = useState<PromoValidationQuote | null>(null);
  const bagSignature = bag
    .map((e) => `${e.productId}:${e.size}:${e.colorVariantId ?? ''}:${e.quantity}:${e.bundleId ?? ''}`)
    .join('|');

  useEffect(() => {
    setAppliedPromo(null);
  }, [bagSignature]);

  const checkout = useCheckout({
    isOpen,
    onClose,
    activeShop,
    shopsLoaded,
    products,
    bag,
    authUser,
    statsMap,
    hasExclusiveAccess,
    remainingDropUnits,
    onOpenAuth,
    onOrderRecorded,
    onRemoveItem,
    onClearBag,
    promoCode: appliedPromo?.code,
    services,
  });

  useEffect(() => {
    if (checkout.step === 'confirmed') {
      setAppliedPromo(null);
    }
  }, [checkout.step]);

  return (
    <AnimatePresence>
      {isOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="cart-drawer-title"
          className="fixed inset-0 z-[70] flex justify-end"
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2, ease: EASE }}
            onClick={checkout.handleClose}
            aria-hidden="true"
            className="fixed inset-0 bg-black/65"
          />

          <motion.div
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={{ duration: 0.28, ease: EASE }}
            className="relative z-10 w-full max-w-[480px] h-full bg-[#F1F0EA] text-[#101010] flex flex-col shadow-2xl"
          >
            <div className="bg-[#101010] text-[#F1F0EA] px-5 sm:px-6 py-4 flex items-center justify-between gap-4 shrink-0">
              <div className="flex items-center gap-3 min-w-0">
                <ShoppingBag className="w-4 h-4 text-[#C1FF00] shrink-0" />
                <h2
                  id="cart-drawer-title"
                  className="font-display font-black text-[18px] sm:text-[22px] tracking-[-0.04em] text-[#F1F0EA] whitespace-nowrap tabular-nums"
                >
                  {checkout.step === 'confirmed'
                    ? 'ORDER RECEIPT'
                    : checkout.step === 'checkout'
                      ? 'CHECKOUT'
                      : `YOUR BAG (${checkout.totals.itemCount})`}
                </h2>
              </div>

              <button
                type="button"
                onClick={checkout.handleClose}
                aria-label="Close shopping bag"
                className="inline-flex items-center gap-1.5 bg-[#C1FF00] hover:bg-[#d2ff47] active:bg-[#b2eb00] text-[#101010] px-3 sm:px-3.5 py-2 font-body text-[12px] tracking-[0.03em] transition-colors cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
              >
                <span>CLOSE</span>
                <X className="w-4 h-4" />
              </button>
            </div>

            {checkout.step === 'confirmed' && checkout.receipt ? (
              <CartReceiptView
                receipt={checkout.receipt}
                ordersCount={ordersCount}
                copiedReceiptTarget={checkout.copiedReceiptTarget}
                onCopyReceiptTarget={(t, txt) =>
                  void checkout.handleCopyReceiptTarget(t, txt)
                }
                onTrackOrder={onTrackOrder}
                onOpenOrderHistory={onOpenOrderHistory}
                onClose={checkout.handleClose}
              />
            ) : checkout.step === 'checkout' &&
              checkout.detailedItems.length > 0 ? (
              <CartCheckoutForm
                activeShop={activeShop}
                authUser={authUser}
                isVerifiedMember={checkout.isVerifiedMember}
                signingIn={checkout.signingIn}
                fulfillmentType={checkout.fulfillmentType}
                paymentChoice={checkout.paymentChoice}
                paymentConfig={checkout.paymentConfig}
                loadingPaymentConfig={checkout.loadingPaymentConfig}
                braintreeClientToken={checkout.braintreeClientToken}
                loadingBraintreeToken={checkout.loadingBraintreeToken}
                braintreeTokenError={checkout.braintreeTokenError}
                braintreeRequestable={checkout.braintreeRequestable}
                braintreePaypalReady={checkout.braintreePaypalReady}
                form={checkout.form}
                errors={checkout.errors}
                totals={checkout.totals}
                selectedMapPoint={checkout.selectedMapPoint}
                selectedMapLabel={checkout.selectedMapLabel}
                parsedDistanceKm={checkout.parsedDistanceKm}
                hasPickedMapDistance={checkout.hasPickedMapDistance}
                isOutOfDeliveryZone={checkout.isOutOfDeliveryZone}
                stockValidation={checkout.stockValidation}
                checkoutError={checkout.checkoutError}
                submittingOrder={checkout.submittingOrder}
                hasOpenAuthHandler={Boolean(onOpenAuth)}
                onBackToBag={() => checkout.setStep('bag')}
                onCheckoutSignIn={() => void checkout.handleCheckoutSignIn()}
                onSelectFulfillment={checkout.handleSelectFulfillment}
                onSelectPaymentChoice={checkout.handleSelectPaymentChoice}
                onFieldChange={checkout.handleFieldChange}
                onMapboxLocationSelect={checkout.handleMapboxLocationSelect}
                onBraintreeInstanceChange={checkout.handleBraintreeInstanceChange}
                onBraintreeRequestableChange={checkout.setBraintreeRequestable}
                onBraintreePaypalReadyChange={checkout.setBraintreePaypalReady}
                onRetryBraintreeToken={checkout.retryBraintreeToken}
                onRemoveBlockedItems={checkout.handleRemoveBlockedItems}
                onSubmit={(e) => void checkout.handleSubmitCheckout(e)}
                promoItems={checkout.detailedItems.map((item) => ({
                  productId: item.product.id,
                  size: item.entry.size,
                  quantity: item.entry.quantity,
                  ...(item.entry.bundleId ? { bundleId: item.entry.bundleId } : {}),
                  ...(item.entry.colorVariantId
                    ? { colorVariantId: item.entry.colorVariantId }
                    : {}),
                }))}
                appliedPromo={appliedPromo}
                onApplyPromo={setAppliedPromo}
              />
            ) : (
              <CartItemList
                activeShop={activeShop}
                bag={bag}
                detailedItems={checkout.detailedItems}
                totals={checkout.totals}
                statsMap={statsMap}
                hasExclusiveAccess={hasExclusiveAccess}
                remainingDropUnits={remainingDropUnits}
                isVerifiedMember={checkout.isVerifiedMember}
                ordersCount={ordersCount}
                fulfillmentType={checkout.fulfillmentType}
                selectedMapPoint={checkout.selectedMapPoint}
                selectedMapLabel={checkout.selectedMapLabel}
                parsedDistanceKm={checkout.parsedDistanceKm}
                hasPickedMapDistance={checkout.hasPickedMapDistance}
                showBagMap={checkout.showBagMap}
                stockValidation={checkout.stockValidation}
                recentLocalOrders={checkout.recentLocalOrders}
                copiedReceiptTarget={checkout.copiedReceiptTarget}
                onToggleBagMap={checkout.toggleBagMap}
                onSelectFulfillment={checkout.handleSelectFulfillment}
                onMapboxLocationSelect={checkout.handleMapboxLocationSelect}
                onUpdateQuantity={onUpdateQuantity}
                onRemoveItem={onRemoveItem}
                onClearBag={onClearBag}
                onRemoveBlockedItems={checkout.handleRemoveBlockedItems}
                onProceedToCheckout={checkout.proceedToCheckout}
                onCopyReceiptTarget={(t, txt) =>
                  void checkout.handleCopyReceiptTarget(t, txt)
                }
                onClose={onClose}
                onExploreClothes={onExploreClothes}
                onOpenOrderHistory={onOpenOrderHistory}
                onTrackOrder={onTrackOrder}
                onSelectProduct={onSelectProduct}
              />
            )}
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
