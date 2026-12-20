import { lazy, Suspense, useEffect, useState, type FormEvent } from 'react';
import type { BernosAuthUser } from '../../supabase';
import type { BraintreeDropinInstance } from 'braintree-web-drop-in';
import {
  ArrowLeft,
  Bookmark,
  Check,
  CreditCard,
  MapPin,
  ShieldCheck,
  Store,
  Truck,
  X,
} from 'lucide-react';
import type { ShopLocation } from '../../data/shops';
import type { BagStockValidationResult } from '../../utils/adminOperations';
import { getUserSecondaryContact } from '../../utils/authVerification';
import type { BackendPaymentConfig } from '../../utils/backendApi';
import {
  DELIVERY_BASE_FEE,
  DELIVERY_PER_KM_RATE,
  formatCurrency,
  MAX_COURIER_DELIVERY_RADIUS_KM,
  type BagTotals,
  type CheckoutFormErrors,
  type CheckoutFormFields,
  type CheckoutPaymentChoice,
  type FulfillmentType,
} from '../../utils/catalog';
import type { LngLatPoint } from '../../utils/mapboxDelivery';
import {
  loadPreferredBranchId,
  loadSavedAddresses,
  removeSavedAddress,
  saveDeliveryAddress,
  savePreferredBranchId,
  type SavedDeliveryAddress,
} from '../../utils/savedPreferences';
import type { SelectedDeliveryLocation } from '../DeliveryMapboxPicker';
import { PromoCodeBox } from './PromoCodeBox';

const LazyBraintreeDropInPanel = lazy(() =>
  import('../BraintreeDropInPanel').then((mod) => ({
    default: mod.BraintreeDropInPanel,
  }))
);

const LazyDeliveryMapboxPicker = lazy(() =>
  import('../DeliveryMapboxPicker').then((mod) => ({
    default: mod.DeliveryMapboxPicker,
  }))
);

interface CartCheckoutFormProps {
  activeShop: ShopLocation;
  authUser: BernosAuthUser | null;
  isVerifiedMember: boolean;
  signingIn: boolean;
  fulfillmentType: FulfillmentType;
  paymentChoice: CheckoutPaymentChoice;
  paymentConfig: BackendPaymentConfig | null;
  loadingPaymentConfig: boolean;
  braintreeClientToken: string | null;
  loadingBraintreeToken: boolean;
  braintreeTokenError: string | null;
  braintreeRequestable: boolean;
  braintreePaypalReady: boolean;
  form: CheckoutFormFields;
  errors: CheckoutFormErrors;
  totals: BagTotals;
  selectedMapPoint: LngLatPoint | null;
  selectedMapLabel: string | null;
  parsedDistanceKm: number | null;
  hasPickedMapDistance: boolean;
  isOutOfDeliveryZone: boolean;
  stockValidation: BagStockValidationResult;
  checkoutError: string | null;
  submittingOrder: boolean;
  hasOpenAuthHandler: boolean;
  onBackToBag: () => void;
  onCheckoutSignIn: () => void;
  onSelectFulfillment: (mode: FulfillmentType) => void;
  onSelectPaymentChoice: (choice: CheckoutPaymentChoice) => void;
  onFieldChange: (field: keyof CheckoutFormFields, value: string) => void;
  onMapboxLocationSelect: (loc: SelectedDeliveryLocation) => void;
  onBraintreeInstanceChange: (instance: BraintreeDropinInstance | null) => void;
  onBraintreeRequestableChange: (requestable: boolean) => void;
  onBraintreePaypalReadyChange: (ready: boolean) => void;
  onRetryBraintreeToken: () => void;
  onRemoveBlockedItems: () => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  promoItems?: Array<{
    productId: string;
    size: string;
    quantity: number;
    bundleId?: string;
  }>;
  appliedPromo?: import('../../../../shared/types').PromoValidationQuote | null;
  onApplyPromo?: (promo: import('../../../../shared/types').PromoValidationQuote | null) => void;
}

export function CartCheckoutForm({
  activeShop,
  authUser,
  isVerifiedMember,
  signingIn,
  fulfillmentType,
  paymentChoice,
  paymentConfig,
  loadingPaymentConfig,
  braintreeClientToken,
  loadingBraintreeToken,
  braintreeTokenError,
  braintreeRequestable,
  braintreePaypalReady,
  form,
  errors,
  totals,
  selectedMapPoint,
  selectedMapLabel,
  parsedDistanceKm,
  hasPickedMapDistance,
  isOutOfDeliveryZone,
  stockValidation,
  checkoutError,
  submittingOrder,
  hasOpenAuthHandler,
  onBackToBag,
  onCheckoutSignIn,
  onSelectFulfillment,
  onSelectPaymentChoice,
  onFieldChange,
  onMapboxLocationSelect,
  onBraintreeInstanceChange,
  onBraintreeRequestableChange,
  onBraintreePaypalReadyChange,
  onRetryBraintreeToken,
  onRemoveBlockedItems,
  onSubmit,
  promoItems = [],
  appliedPromo = null,
  onApplyPromo,
}: CartCheckoutFormProps) {
  const fmt = (amountUsd: number) => formatCurrency(amountUsd);
  const prefScope = authUser?.uid || authUser?.email || 'guest';
  const [savedAddresses, setSavedAddresses] = useState<SavedDeliveryAddress[]>(
    () => loadSavedAddresses(prefScope)
  );
  const [preferredBranchId, setPreferredBranchId] = useState<string | null>(() =>
    loadPreferredBranchId(prefScope)
  );
  const [addressSavedFlash, setAddressSavedFlash] = useState(false);

  useEffect(() => {
    setSavedAddresses(loadSavedAddresses(prefScope));
    setPreferredBranchId(loadPreferredBranchId(prefScope));
  }, [prefScope]);

  const handleApplySavedAddress = (saved: SavedDeliveryAddress) => {
    onFieldChange('address', saved.address);
    onFieldChange('city', saved.city);
    onFieldChange('postalCode', saved.postalCode);
    if (saved.phone) onFieldChange('phone', saved.phone);
    if (saved.deliveryNote) onFieldChange('deliveryNote', saved.deliveryNote);
  };

  const handleSaveCurrentAddress = () => {
    if (form.address.trim().length < 5 || !form.city.trim() || form.postalCode.trim().length < 3) {
      return;
    }
    const next = saveDeliveryAddress(prefScope, {
      label: form.city.trim().toUpperCase(),
      address: form.address,
      city: form.city,
      postalCode: form.postalCode,
      phone: form.phone,
      deliveryNote: form.deliveryNote,
      ...(typeof parsedDistanceKm === 'number' && Number.isFinite(parsedDistanceKm)
        ? { distanceKm: parsedDistanceKm }
        : {}),
      ...(selectedMapPoint ? { coordinates: selectedMapPoint } : {}),
    });
    setSavedAddresses(next);
    setAddressSavedFlash(true);
    window.setTimeout(() => setAddressSavedFlash(false), 1800);
  };

  const handleRemoveSavedAddress = (id: string) => {
    setSavedAddresses(removeSavedAddress(prefScope, id));
  };

  const handleSavePreferredBranch = () => {
    savePreferredBranchId(prefScope, activeShop.id);
    setPreferredBranchId(activeShop.id);
  };

  const onlineConfigured = Boolean(paymentConfig?.braintreeConfigured);
  const isOnlineSelected = paymentChoice === 'PAYPAL_BRAINTREE';

  const braintreeSubmitBlocked =
    paymentChoice === 'PAYPAL_BRAINTREE' &&
    (loadingPaymentConfig ||
      !paymentConfig?.braintreeConfigured ||
      loadingBraintreeToken ||
      !braintreeClientToken);

  return (
    <form
      onSubmit={onSubmit}
      noValidate
      className="flex-1 flex flex-col overflow-hidden"
    >
      <div className="flex-1 overflow-y-auto px-5 sm:px-6 py-6 flex flex-col gap-5">
        <div className="flex items-center justify-between border-b border-[#101010]/15 pb-4">
          <button
            type="button"
            onClick={onBackToBag}
            className="inline-flex items-center gap-2 font-body text-[12px] tracking-[0.03em] text-[#101010] hover:underline underline-offset-4 cursor-pointer whitespace-nowrap"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>BACK TO BAG</span>
          </button>
          <span className="font-body text-[13px] text-[#101010]/75 tabular-nums">
            {totals.itemCount} ITEM{totals.itemCount === 1 ? '' : 'S'} ·{' '}
            {fmt(totals.total)}
          </span>
        </div>

        {!isVerifiedMember ? (
          <div className="bg-[#101010] text-[#F1F0EA] border border-[#101010] p-3.5 flex flex-col gap-2.5">
            <div className="flex items-start gap-2.5">
              <ShieldCheck
                className="w-4 h-4 text-[#C1FF00] shrink-0 mt-0.5"
                aria-hidden="true"
              />
              <div className="flex flex-col gap-0.5">
                <p className="font-body text-[11px] font-semibold tracking-[0.04em] text-[#C1FF00]">
                  VERIFY ACCOUNT FOR INSTANT ORDER CONFIRMATION
                </p>
                <p className="font-body text-[11.5px] leading-[1.4] text-[#F1F0EA]/80">
                  Verified members unlock instant COD confirmation and order
                  sync. Guest cash-on-delivery orders require phone verification
                  by studio staff before dispatch.
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={signingIn}
              onClick={onCheckoutSignIn}
              className="self-start bg-[#C1FF00] hover:bg-[#d2ff47] text-[#101010] px-3 py-2 font-body text-[11px] font-semibold tracking-[0.03em] transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50"
            >
              {signingIn
                ? 'CONNECTING...'
                : hasOpenAuthHandler
                  ? 'VERIFY / SIGN IN (RECOMMENDED)'
                  : 'SIGN IN WITH GOOGLE (RECOMMENDED)'}
            </button>
          </div>
        ) : (
          <div className="bg-[#101010] text-[#F1F0EA] px-3.5 py-2.5 flex items-center gap-2 font-body text-[11px] tracking-[0.03em]">
            <ShieldCheck
              className="w-4 h-4 text-[#C1FF00] shrink-0"
              aria-hidden="true"
            />
            <span>
              VERIFIED ACCOUNT (
              {(getUserSecondaryContact(authUser) || 'MEMBER').toUpperCase()}) ·
              ORDER &amp; STOCK SYNC ENABLED
            </span>
          </div>
        )}

        <div>
          <span className="block font-body text-[12px] tracking-[0.03em] text-[#101010] mb-2">
            FULFILLMENT
          </span>
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              aria-pressed={fulfillmentType === 'PICKUP'}
              onClick={() => onSelectFulfillment('PICKUP')}
              className={`border p-3 text-left transition-colors cursor-pointer ${
                fulfillmentType === 'PICKUP'
                  ? 'border-[#101010] bg-[#101010] text-[#C1FF00]'
                  : 'border-[#101010]/25 bg-white text-[#101010] hover:border-[#101010]'
              }`}
            >
              <div className="flex items-center gap-1.5 font-body text-[11px] font-semibold tracking-[0.03em]">
                <Store className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>PICK UP</span>
              </div>
              <p className="mt-1 font-body text-[11px] opacity-80 leading-[1.3]">
                Studio Counter · Free Pick Up (Prepaid)
              </p>
            </button>

            <button
              type="button"
              aria-pressed={fulfillmentType === 'DELIVERY'}
              onClick={() => onSelectFulfillment('DELIVERY')}
              className={`border p-3 text-left transition-colors cursor-pointer ${
                fulfillmentType === 'DELIVERY'
                  ? 'border-[#101010] bg-[#101010] text-[#C1FF00]'
                  : 'border-[#101010]/25 bg-white text-[#101010] hover:border-[#101010]'
              }`}
            >
              <div className="flex items-center gap-1.5 font-body text-[11px] font-semibold tracking-[0.03em]">
                <Truck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>DELIVERY</span>
              </div>
              <p className="mt-1 font-body text-[11px] opacity-80 leading-[1.3]">
                {fmt(DELIVERY_BASE_FEE)} start + {fmt(DELIVERY_PER_KM_RATE)}/km ·
                To driver
              </p>
            </button>
          </div>
        </div>

        <div>
          <div className="flex items-center justify-between gap-2 mb-2">
            <span className="font-body text-[12px] tracking-[0.03em] text-[#101010]">
              PAYMENT METHOD
            </span>
            <span className="font-body text-[10px] tracking-[0.04em] text-[#101010]/65">
              {loadingPaymentConfig
                ? 'CHECKING GATEWAY...'
                : paymentConfig?.braintreeConfigured
                  ? `BRAINTREE ${paymentConfig.mode.toUpperCase()} MODE`
                  : 'BRAINTREE READY FOR API KEYS'}
            </span>
          </div>

          <div
            className={`grid gap-2.5 ${
              fulfillmentType === 'DELIVERY' ? 'grid-cols-2' : 'grid-cols-1'
            }`}
          >
            {fulfillmentType === 'DELIVERY' && (
              <button
                type="button"
                data-testid="payment-option-arrival"
                aria-pressed={paymentChoice === 'PAY_ON_ARRIVAL'}
                onClick={() => onSelectPaymentChoice('PAY_ON_ARRIVAL')}
                className={`border p-3 text-left transition-colors cursor-pointer ${
                  paymentChoice === 'PAY_ON_ARRIVAL'
                    ? 'border-[#101010] bg-[#101010] text-[#C1FF00]'
                    : 'border-[#101010]/25 bg-white text-[#101010] hover:border-[#101010]'
                }`}
              >
                <div className="flex items-center justify-between gap-1.5">
                  <span className="font-body text-[11px] font-semibold tracking-[0.03em]">
                    PAY ON ARRIVAL
                  </span>
                  <span
                    className={`px-1.5 py-0.5 font-body text-[9px] tracking-[0.04em] shrink-0 ${
                      paymentChoice === 'PAY_ON_ARRIVAL'
                        ? 'bg-[#C1FF00] text-[#101010]'
                        : 'bg-[#E8E7E0] text-[#101010]'
                    }`}
                  >
                    COD
                  </span>
                </div>
                <p className="mt-1 font-body text-[11px] opacity-80 leading-[1.3]">
                  Cash on delivery · Goods + driver at handoff
                </p>
              </button>
            )}

            <button
              type="button"
              data-testid="payment-option-braintree"
              aria-pressed={isOnlineSelected}
              onClick={() => onSelectPaymentChoice('PAYPAL_BRAINTREE')}
              className={`border p-3 text-left transition-colors cursor-pointer ${
                isOnlineSelected
                  ? 'border-[#101010] bg-[#101010] text-[#C1FF00]'
                  : 'border-[#101010]/25 bg-white text-[#101010] hover:border-[#101010]'
              }`}
            >
              <div className="flex items-center justify-between gap-1.5">
                <span className="inline-flex items-center gap-1 font-body text-[11px] font-semibold tracking-[0.03em]">
                  <CreditCard
                    className="w-3.5 h-3.5 shrink-0"
                    aria-hidden="true"
                  />
                  <span>PAYPAL / BRAINTREE</span>
                </span>
                <span
                  className={`px-1.5 py-0.5 font-body text-[9px] tracking-[0.04em] shrink-0 ${
                    onlineConfigured
                      ? isOnlineSelected
                        ? 'bg-[#C1FF00] text-[#101010]'
                        : 'bg-[#101010] text-[#C1FF00]'
                      : isOnlineSelected
                        ? 'bg-[#FEF3C7] text-[#101010]'
                        : 'bg-[#E8E7E0] text-[#101010]/80'
                  }`}
                >
                  {onlineConfigured
                    ? paymentConfig?.mode === 'live'
                      ? 'LIVE'
                      : 'SANDBOX'
                    : 'API KEYS'}
                </span>
              </div>
              <p className="mt-1 font-body text-[11px] opacity-80 leading-[1.3]">
                {fulfillmentType === 'DELIVERY'
                  ? 'PayPal or card · Driver fee arrival'
                  : 'Prepaid online · Required for Studio Pick Up'}
              </p>
            </button>
          </div>

          {fulfillmentType === 'PICKUP' && (
            <p className="mt-2 font-body text-[11px] leading-[1.4] text-[#101010]/75">
              Studio pick-up orders must be settled online via PayPal / Braintree
              before collection.
            </p>
          )}

          {paymentChoice === 'PAYPAL_BRAINTREE' && (
            <div className="mt-2.5 flex flex-col gap-2">
              {fulfillmentType === 'DELIVERY' && (
                <div className="border border-[#101010]/25 bg-[#E8E7E0] px-3 py-2 font-body text-[11px] leading-[1.4] text-[#101010]">
                  PayPal Braintree bills ONLY garments ({fmt(totals.total)}). Your{' '}
                  {hasPickedMapDistance
                    ? `${fmt(totals.driverDeliveryFee)} `
                    : `${fmt(DELIVERY_BASE_FEE)}+ `}
                  courier delivery fee stays separate and is paid to the driver
                  on arrival.
                </div>
              )}

              {!loadingPaymentConfig && !paymentConfig?.braintreeConfigured ? (
                <div
                  data-testid="braintree-awaiting-key-notice"
                  className="border border-[#101010] bg-[#FEF3C7] text-[#101010] p-3 flex flex-col gap-2"
                >
                  <p className="font-body text-[11px] font-semibold tracking-[0.03em]">
                    PAYPAL BRAINTREE ARMED — ADD CREDENTIALS TO ACTIVATE
                  </p>
                  <p className="font-body text-[11.5px] leading-[1.4] text-[#101010]/85">
                    Add BRAINTREE_MERCHANT_ID, BRAINTREE_PUBLIC_KEY, and
                    BRAINTREE_PRIVATE_KEY in secrets to accept PayPal &amp;
                    cards, or switch to Delivery + Pay on Arrival.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      if (fulfillmentType === 'PICKUP') {
                        onSelectFulfillment('DELIVERY');
                      }
                      onSelectPaymentChoice('PAY_ON_ARRIVAL');
                    }}
                    className="self-start bg-[#101010] hover:bg-[#262626] text-[#C1FF00] px-3 py-1.5 font-body text-[10px] tracking-[0.04em] cursor-pointer"
                  >
                    {fulfillmentType === 'PICKUP'
                      ? 'SWITCH TO DELIVERY (PAY DRIVER)'
                      : 'SWITCH TO PAY ON ARRIVAL'}
                  </button>
                </div>
              ) : (
                <Suspense
                  fallback={
                    <div className="border border-[#101010]/25 bg-white px-3.5 py-4 font-body text-[12px] text-[#101010]/75">
                      LOADING PAYPAL &amp; CARD WIDGET...
                    </div>
                  }
                >
                  <LazyBraintreeDropInPanel
                    clientToken={braintreeClientToken}
                    loadingToken={loadingBraintreeToken}
                    tokenError={braintreeTokenError}
                    amountUsd={totals.total}
                    paymentMode={paymentConfig?.mode}
                    onInstanceChange={onBraintreeInstanceChange}
                    onRequestableChange={onBraintreeRequestableChange}
                    onPaypalReadyChange={onBraintreePaypalReadyChange}
                    onRetryToken={onRetryBraintreeToken}
                  />
                </Suspense>
              )}
            </div>
          )}
        </div>

        <div className="flex flex-col gap-4">
          <div>
            <label
              htmlFor="checkout-full-name"
              className="block font-body text-[12px] tracking-[0.03em] text-[#101010] mb-1.5"
            >
              FULL NAME
            </label>
            <input
              id="checkout-full-name"
              type="text"
              value={form.fullName}
              onChange={(e) => onFieldChange('fullName', e.target.value)}
              aria-invalid={Boolean(errors.fullName)}
              placeholder="Alex Mercer"
              className="w-full border border-[#101010]/30 focus:border-[#101010] bg-white px-3.5 py-2.5 font-body text-[14px] text-[#101010] outline-none"
            />
            {errors.fullName && (
              <p className="mt-1 font-body text-[12px] text-[#B91C1C]">
                {errors.fullName}
              </p>
            )}
          </div>

          <div>
            <label
              htmlFor="checkout-email"
              className="block font-body text-[12px] tracking-[0.03em] text-[#101010] mb-1.5"
            >
              EMAIL ADDRESS
            </label>
            <input
              id="checkout-email"
              type="email"
              value={form.email}
              onChange={(e) => onFieldChange('email', e.target.value)}
              aria-invalid={Boolean(errors.email)}
              placeholder="alex@domain.com"
              className="w-full border border-[#101010]/30 focus:border-[#101010] bg-white px-3.5 py-2.5 font-body text-[14px] text-[#101010] outline-none"
            />
            {errors.email && (
              <p className="mt-1 font-body text-[12px] text-[#B91C1C]">
                {errors.email}
              </p>
            )}
          </div>

          {fulfillmentType === 'DELIVERY' && (
            <div>
              <label
                htmlFor="checkout-phone"
                className="block font-body text-[12px] tracking-[0.03em] text-[#101010] mb-1.5"
              >
                CONTACT PHONE (FOR DELIVERY DRIVER &amp; CONFIRMATION)
              </label>
              <input
                id="checkout-phone"
                type="tel"
                maxLength={32}
                value={form.phone ?? ''}
                onChange={(e) => onFieldChange('phone', e.target.value)}
                aria-invalid={Boolean(errors.phone)}
                placeholder={activeShop.phoneHint || '+251 91 100 0000'}
                className="w-full border border-[#101010]/30 focus:border-[#101010] bg-white px-3.5 py-2.5 font-body text-[14px] text-[#101010] outline-none"
              />
              {errors.phone && (
                <p className="mt-1 font-body text-[12px] text-[#B91C1C]">
                  {errors.phone}
                </p>
              )}
            </div>
          )}

          {fulfillmentType === 'PICKUP' ? (
            <div className="bg-[#E8E7E0] border border-[#101010] p-4 flex items-start gap-3">
              <MapPin
                className="w-4 h-4 text-[#101010] shrink-0 mt-0.5"
                aria-hidden="true"
              />
              <div className="flex flex-col gap-1">
                <p className="font-body text-[12px] font-semibold tracking-[0.03em] text-[#101010]">
                  {activeShop.name} PICK UP COUNTER
                </p>
                <p className="font-body text-[11.5px] font-medium text-[#101010]">
                  {activeShop.address}, {activeShop.city}{' '}
                  {activeShop.postalCode} ({activeShop.country})
                </p>
                <p className="font-body text-[12px] leading-[1.45] text-[#101010]/80">
                  No shipping fee. Settle {fmt(totals.total)} via PayPal /
                  Braintree now, then show your generated verification code at
                  the {activeShop.city} studio counter to collect your garments.
                </p>
                <button
                  type="button"
                  onClick={handleSavePreferredBranch}
                  className={`mt-1 self-start inline-flex items-center gap-1 border px-2 py-1 font-body text-[9.5px] tracking-[0.04em] cursor-pointer ${
                    preferredBranchId === activeShop.id
                      ? 'bg-[#101010] border-[#101010] text-[#C1FF00]'
                      : 'bg-white border-[#101010]/25 text-[#101010] hover:border-[#101010]'
                  }`}
                >
                  {preferredBranchId === activeShop.id ? (
                    <>
                      <Check className="w-3 h-3" aria-hidden="true" />
                      <span>PREFERRED PICKUP BRANCH</span>
                    </>
                  ) : (
                    <>
                      <Bookmark className="w-3 h-3" aria-hidden="true" />
                      <span>SAVE AS PREFERRED BRANCH</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          ) : (
            <>
              <Suspense
                fallback={
                  <div className="border border-[#101010]/20 bg-white px-3.5 py-5 font-body text-[12px] text-[#101010]/70">
                    LOADING DELIVERY MAP...
                  </div>
                }
              >
                <LazyDeliveryMapboxPicker
                  activeShop={activeShop}
                  selectedCoordinates={selectedMapPoint}
                  currentDistanceKm={parsedDistanceKm}
                  onSelectLocation={onMapboxLocationSelect}
                  onSwitchToPickup={() => onSelectFulfillment('PICKUP')}
                />
              </Suspense>

              {savedAddresses.length > 0 && (
                <div className="flex flex-col gap-1.5">
                  <span className="font-body text-[10px] tracking-[0.04em] text-[#101010]/65">
                    SAVED ADDRESSES
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {savedAddresses.map((saved) => (
                      <div
                        key={saved.id}
                        className="inline-flex items-center border border-[#101010]/25 bg-white"
                      >
                        <button
                          type="button"
                          onClick={() => handleApplySavedAddress(saved)}
                          className="px-2.5 py-1 font-body text-[10.5px] text-[#101010] hover:bg-[#101010] hover:text-[#C1FF00] transition-colors cursor-pointer"
                        >
                          {saved.label}: {saved.address.slice(0, 22)}
                        </button>
                        <button
                          type="button"
                          aria-label={`Remove saved address ${saved.address}`}
                          onClick={() => handleRemoveSavedAddress(saved.id)}
                          className="px-1.5 py-1 border-l border-[#101010]/15 text-[#101010]/60 hover:text-[#991b1b] cursor-pointer"
                        >
                          <X className="w-3 h-3" aria-hidden="true" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div>
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <label
                    htmlFor="checkout-address"
                    className="font-body text-[12px] tracking-[0.03em] text-[#101010]"
                  >
                    DELIVERY STREET ADDRESS
                  </label>
                  {form.address.trim().length >= 5 &&
                    form.city.trim().length > 0 &&
                    form.postalCode.trim().length >= 3 && (
                      <button
                        type="button"
                        onClick={handleSaveCurrentAddress}
                        className="inline-flex items-center gap-1 font-body text-[10px] tracking-[0.04em] text-[#101010]/75 hover:text-[#101010] underline underline-offset-2 cursor-pointer"
                      >
                        {addressSavedFlash ? (
                          <>
                            <Check className="w-3 h-3 text-[#15803d]" aria-hidden="true" />
                            <span>SAVED</span>
                          </>
                        ) : (
                          <>
                            <Bookmark className="w-3 h-3" aria-hidden="true" />
                            <span>SAVE ADDRESS</span>
                          </>
                        )}
                      </button>
                    )}
                </div>
                <input
                  id="checkout-address"
                  type="text"
                  value={form.address}
                  onChange={(e) => onFieldChange('address', e.target.value)}
                  aria-invalid={Boolean(errors.address)}
                  placeholder={activeShop.address}
                  className="w-full border border-[#101010]/30 focus:border-[#101010] bg-white px-3.5 py-2.5 font-body text-[14px] text-[#101010] outline-none"
                />
                {errors.address && (
                  <p className="mt-1 font-body text-[12px] text-[#B91C1C]">
                    {errors.address}
                  </p>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="checkout-city"
                    className="block font-body text-[12px] tracking-[0.03em] text-[#101010] mb-1.5"
                  >
                    CITY
                  </label>
                  <input
                    id="checkout-city"
                    type="text"
                    value={form.city}
                    onChange={(e) => onFieldChange('city', e.target.value)}
                    aria-invalid={Boolean(errors.city)}
                    placeholder={activeShop.city}
                    className="w-full border border-[#101010]/30 focus:border-[#101010] bg-white px-3.5 py-2.5 font-body text-[14px] text-[#101010] outline-none"
                  />
                  {errors.city && (
                    <p className="mt-1 font-body text-[12px] text-[#B91C1C]">
                      {errors.city}
                    </p>
                  )}
                </div>

                <div>
                  <label
                    htmlFor="checkout-postal"
                    className="block font-body text-[12px] tracking-[0.03em] text-[#101010] mb-1.5"
                  >
                    POSTAL CODE
                  </label>
                  <input
                    id="checkout-postal"
                    type="text"
                    value={form.postalCode}
                    onChange={(e) => onFieldChange('postalCode', e.target.value)}
                    aria-invalid={Boolean(errors.postalCode)}
                    placeholder={activeShop.postalCode}
                    className="w-full border border-[#101010]/30 focus:border-[#101010] bg-white px-3.5 py-2.5 font-body text-[14px] text-[#101010] outline-none"
                  />
                  {errors.postalCode && (
                    <p className="mt-1 font-body text-[12px] text-[#B91C1C]">
                      {errors.postalCode}
                    </p>
                  )}
                </div>
              </div>

              <div>
                <label
                  htmlFor="checkout-delivery-note"
                  className="block font-body text-[12px] tracking-[0.03em] text-[#101010] mb-1.5"
                >
                  DELIVERY NOTE FOR COURIER (OPTIONAL)
                </label>
                <input
                  id="checkout-delivery-note"
                  type="text"
                  maxLength={240}
                  value={form.deliveryNote ?? ''}
                  onChange={(e) =>
                    onFieldChange('deliveryNote', e.target.value)
                  }
                  aria-invalid={Boolean(errors.deliveryNote)}
                  placeholder="Gate code, concierge instructions, or call upon arrival..."
                  className="w-full border border-[#101010]/30 focus:border-[#101010] bg-white px-3.5 py-2.5 font-body text-[13px] text-[#101010] outline-none"
                />
                {errors.deliveryNote && (
                  <p className="mt-1 font-body text-[12px] text-[#B91C1C]">
                    {errors.deliveryNote}
                  </p>
                )}
              </div>

              <div
                data-testid="checkout-map-distance-summary"
                className={`border px-3.5 py-3 flex flex-col gap-1 ${
                  errors.distanceKm
                    ? 'border-[#B91C1C] bg-[#fee2e2]/45'
                    : 'border-[#101010]/20 bg-white'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-body text-[11px] font-semibold tracking-[0.03em] text-[#101010]">
                    MAP-CALCULATED DISTANCE
                  </span>
                  <span className="font-body text-[11px] text-[#101010]/70 tabular-nums">
                    {fmt(DELIVERY_BASE_FEE)} START + {fmt(DELIVERY_PER_KM_RATE)}
                    /KM
                  </span>
                </div>
                {hasPickedMapDistance ? (
                  <div className="flex items-center justify-between gap-2 pt-0.5">
                    <span className="font-body text-[13px] font-medium text-[#101010] tabular-nums">
                      {totals.deliveryDistanceKm} KM
                      {selectedMapLabel ? ` · ${selectedMapLabel}` : ''}
                    </span>
                    <span className="bg-[#101010] text-[#C1FF00] px-2 py-0.5 font-body text-[11px] font-semibold tabular-nums shrink-0">
                      {fmt(totals.driverDeliveryFee)} DRIVER
                    </span>
                  </div>
                ) : (
                  <p className="font-body text-[12px] text-[#101010]/75">
                    Pick your drop-off point on the map above to calculate km
                    &amp; driver fee.
                  </p>
                )}
                {errors.distanceKm && (
                  <p className="mt-0.5 font-body text-[12px] text-[#B91C1C]">
                    {errors.distanceKm}
                  </p>
                )}
              </div>
            </>
          )}
        </div>
      </div>

      <div className="border-t border-[#101010]/15 bg-[#F1F0EA] px-5 sm:px-6 py-5 flex flex-col gap-3 shrink-0">
        {onApplyPromo && promoItems.length > 0 && (
          <PromoCodeBox
            items={promoItems}
            appliedPromo={appliedPromo}
            onApplyPromo={onApplyPromo}
          />
        )}
        {totals.bundleDiscount > 0 && (
          <div className="flex justify-between text-[13px] text-[#101010]">
            <span className="text-[#101010]/75">FIT BUNDLE SAVINGS</span>
            <span className="tabular-nums font-bold">
              -{fmt(totals.bundleDiscount)}
            </span>
          </div>
        )}
        {appliedPromo && appliedPromo.discount > 0 && (
          <div className="flex justify-between text-[13px] text-[#101010]">
            <span className="text-[#101010]/75">PROMO ({appliedPromo.code})</span>
            <span className="tabular-nums font-bold">
              -{fmt(appliedPromo.discount)}
            </span>
          </div>
        )}
        <div className="flex justify-between text-[13px] text-[#101010]/75">
          <span>
            {fulfillmentType === 'PICKUP'
              ? 'STUDIO PICK UP'
              : hasPickedMapDistance
                ? `DRIVER FEE (${fmt(DELIVERY_BASE_FEE)} + ${fmt(DELIVERY_PER_KM_RATE)}/KM × ${totals.deliveryDistanceKm} KM)`
                : `DRIVER FEE (${fmt(DELIVERY_BASE_FEE)} START + ${fmt(DELIVERY_PER_KM_RATE)}/KM)`}
          </span>
          <span className="tabular-nums font-medium text-[#101010]">
            {fulfillmentType === 'PICKUP'
              ? 'FREE PICK UP'
              : hasPickedMapDistance
                ? `${fmt(totals.driverDeliveryFee)} TO DRIVER`
                : `PICK ON MAP (${fmt(DELIVERY_BASE_FEE)}+)`}
          </span>
        </div>
        <div className="flex justify-between font-display font-black text-[16px] tracking-[-0.02em] text-[#101010] pt-1.5 border-t border-[#101010]/15">
          <span>
            {paymentChoice === 'PAYPAL_BRAINTREE'
              ? 'GOODS DUE VIA BRAINTREE'
              : fulfillmentType === 'PICKUP'
                ? 'DUE AT PICK UP'
                : 'GOODS TOTAL (TO BERNOS)'}
          </span>
          <span className="tabular-nums">
            {fmt(
              appliedPromo
                ? Math.max(0, Math.round((totals.total - appliedPromo.discount) * 100) / 100)
                : totals.total
            )}
          </span>
        </div>

        {(checkoutError || stockValidation.blockingMessage) && (
          <div
            role="alert"
            className="font-body text-[12px] text-[#991b1b] bg-[#fee2e2] border border-[#991b1b]/30 px-3 py-2 flex flex-col gap-1.5"
          >
            <p>{checkoutError || stockValidation.blockingMessage}</p>
            {(stockValidation.soldOutProductIds.size > 0 ||
              stockValidation.exclusiveLockedProductIds.size > 0) && (
              <button
                type="button"
                onClick={onRemoveBlockedItems}
                className="self-start underline underline-offset-4 font-semibold cursor-pointer"
              >
                {stockValidation.exclusiveLockedProductIds.size > 0
                  ? 'REMOVE RESTRICTED ITEMS'
                  : 'REMOVE SOLD OUT ITEMS'}
              </button>
            )}
          </div>
        )}

        <button
          type="submit"
          disabled={
            submittingOrder ||
            !stockValidation.isValid ||
            isOutOfDeliveryZone ||
            braintreeSubmitBlocked
          }
          className="w-full bg-[#C1FF00] hover:bg-[#d2ff47] active:bg-[#b2eb00] disabled:bg-[#D8D7D2] disabled:text-[#101010]/50 text-[#101010] py-4 px-4 sm:px-6 font-body text-[12px] sm:text-[13px] tracking-[0.03em] text-center transition-colors cursor-pointer disabled:cursor-not-allowed"
        >
          {(() => {
            const displayTotal = appliedPromo
              ? Math.max(0, Math.round((totals.total - appliedPromo.discount) * 100) / 100)
              : totals.total;
            return submittingOrder
              ? paymentChoice === 'PAYPAL_BRAINTREE'
                ? 'SETTLING PAYPAL BRAINTREE PAYMENT...'
                : 'RECORDING AUTHORITATIVE ORDER...'
              : !stockValidation.isValid
                ? 'CHECKOUT BLOCKED BY STOCK'
                : isOutOfDeliveryZone
                  ? `OUTSIDE ${MAX_COURIER_DELIVERY_RADIUS_KM} KM ZONE — MOVE PIN OR PICK UP`
                  : paymentChoice === 'PAYPAL_BRAINTREE'
                    ? loadingPaymentConfig
                      ? 'CHECKING BRAINTREE STATUS...'
                      : !paymentConfig?.braintreeConfigured
                        ? 'ADD BRAINTREE KEYS OR PICK PAY ON ARRIVAL'
                        : loadingBraintreeToken || !braintreeClientToken
                          ? 'LOADING PAYPAL & CARD WIDGET...'
                          : !braintreeRequestable
                            ? braintreePaypalReady
                              ? `SELECT PAYPAL OR CARD TO PAY ${fmt(displayTotal)}`
                              : `COMPLETE CARD DETAILS TO PAY ${fmt(displayTotal)}`
                            : `PAY ${fmt(displayTotal)} WITH PAYPAL / BRAINTREE`
                    : !isVerifiedMember
                      ? `PLACE GUEST COD ORDER (${fmt(displayTotal)})`
                      : `CONFIRM DELIVERY (${fmt(displayTotal)})`;
          })()}
        </button>
      </div>
    </form>
  );
}
