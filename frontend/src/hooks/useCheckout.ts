import { useCallback, useEffect, useReducer, useRef, type FormEvent } from 'react';
import { signInWithPopup, type User } from 'firebase/auth';
import type { BraintreeDropinInstance } from 'braintree-web-drop-in';
import type { ProductItem } from '../data/collection';
import type { ShopLocation } from '../data/shops';
import type { DisplayCurrency } from '../../../shared/types';
import { auth, googleProvider } from '../firebase';
import {
  clearPersistedDeliverySelection,
  DELIVERY_SELECTION_STORAGE_KEY,
  getLocalGuestOrders,
  saveLocalGuestOrder,
  validateBagStock,
  type OrderRecordSummary,
  type ProductStatsRecord,
} from '../utils/adminOperations';
import { isVerifiedFirebaseUser } from '../utils/authVerification';
import {
  ApiRequestError,
  checkoutWithBraintreeOnBackend,
  createIdempotencyKey,
  fetchBraintreeClientToken,
  fetchPaymentConfig,
  initializeChapaCheckoutOnBackend,
  recordOrderToBackend,
  type BackendOrderRecord,
  type BackendPaymentConfig,
} from '../utils/backendApi';
import {
  calculateBagTotals,
  getDetailedBagItems,
  getPaymentMethodForFulfillment,
  isWithinDeliveryZone,
  parseDeliveryDistanceInput,
  resolvePaymentChoiceForFulfillment,
  validateCheckoutForm,
  type BagEntry,
  type CheckoutFormErrors,
  type CheckoutFormFields,
  type CheckoutPaymentChoice,
  type DetailedBagItem,
  type FulfillmentType,
} from '../utils/catalog';
import { calculateHaversineKm, type LngLatPoint } from '../utils/mapboxDelivery';
import type { SelectedDeliveryLocation } from '../components/DeliveryMapboxPicker';
import type { OrderReceipt } from '../components/cart/CartReceiptView';

export type CheckoutStep = 'bag' | 'checkout' | 'confirmed';

interface PersistedDeliverySelection {
  shopId?: string;
  fulfillmentType: FulfillmentType;
  paymentChoice: CheckoutPaymentChoice;
  phone: string;
  address: string;
  city: string;
  postalCode: string;
  distanceKm: string;
  deliveryNote: string;
  selectedMapPoint: LngLatPoint | null;
  selectedMapLabel: string | null;
}

export const INITIAL_CHECKOUT_FORM: CheckoutFormFields = {
  fullName: '',
  email: '',
  phone: '',
  address: '',
  city: '',
  postalCode: '',
  distanceKm: '',
  deliveryNote: '',
};

function loadPersistedDeliverySelection(): PersistedDeliverySelection | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(DELIVERY_SELECTION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedDeliverySelection>;
    if (!parsed || typeof parsed !== 'object') return null;
    const pt =
      parsed.selectedMapPoint &&
      typeof parsed.selectedMapPoint.lng === 'number' &&
      typeof parsed.selectedMapPoint.lat === 'number' &&
      Number.isFinite(parsed.selectedMapPoint.lng) &&
      Number.isFinite(parsed.selectedMapPoint.lat)
        ? {
            lng: parsed.selectedMapPoint.lng,
            lat: parsed.selectedMapPoint.lat,
          }
        : null;
    const savedFulfillment: FulfillmentType =
      parsed.fulfillmentType === 'PICKUP' ? 'PICKUP' : 'DELIVERY';
    const rawChoice: CheckoutPaymentChoice =
      parsed.paymentChoice === 'CHAPA_TELEBIRR'
        ? 'CHAPA_TELEBIRR'
        : parsed.paymentChoice === 'PAYPAL_BRAINTREE'
          ? 'PAYPAL_BRAINTREE'
          : 'PAY_ON_ARRIVAL';
    return {
      shopId:
        typeof parsed.shopId === 'string' && parsed.shopId.trim()
          ? parsed.shopId.trim()
          : undefined,
      fulfillmentType: savedFulfillment,
      paymentChoice: resolvePaymentChoiceForFulfillment(
        savedFulfillment,
        rawChoice
      ),
      phone: typeof parsed.phone === 'string' ? parsed.phone : '',
      address: typeof parsed.address === 'string' ? parsed.address : '',
      city: typeof parsed.city === 'string' ? parsed.city : '',
      postalCode:
        typeof parsed.postalCode === 'string' ? parsed.postalCode : '',
      distanceKm:
        typeof parsed.distanceKm === 'string' ? parsed.distanceKm : '',
      deliveryNote:
        typeof parsed.deliveryNote === 'string' ? parsed.deliveryNote : '',
      selectedMapPoint: pt,
      selectedMapLabel:
        typeof parsed.selectedMapLabel === 'string'
          ? parsed.selectedMapLabel
          : null,
    };
  } catch (err) {
    console.warn(
      'Could not load persisted delivery selection:',
      err instanceof Error ? err.message : err
    );
    return null;
  }
}

function mergeBackendOrderIntoDetailedItems(
  serverOrder: BackendOrderRecord,
  fallbackItems: DetailedBagItem[],
  products: ProductItem[]
): DetailedBagItem[] {
  const byId = new Map(products.map((p) => [p.id, p]));
  return serverOrder.items.map((line) => {
    const product =
      byId.get(line.productId) ??
      fallbackItems.find((fi) => fi.product.id === line.productId)?.product ??
      ({
        id: line.productId,
        sku: line.sku,
        name: line.name,
        price: `$${Math.round(line.lineTotal / Math.max(1, line.quantity))}`,
        specs: 'Bernos Piece',
        image: '/images/product-hoodie.png',
        alt: line.name,
        category: 'OUTERWEAR',
        sizes: [line.size],
        description: '',
        fabric: '',
        fit: '',
        fitProfile: 'REGULAR',
        modelNote: '',
        craftDetails: [],
        colorway: '',
        care: '',
        silhouette: 'pullover-hoodie',
        visualTone: { base: '#252628', shade: '#17181A', accent: '#3B3D42' },
      } as ProductItem);

    return {
      entry: {
        productId: line.productId,
        size: line.size,
        quantity: line.quantity,
      },
      product,
      unitPrice: line.lineTotal / Math.max(1, line.quantity),
      lineTotal: line.lineTotal,
      bundleDiscountRate: 0,
    };
  });
}

export function shouldPreserveIdempotencyKeyOnError(error: unknown): boolean {
  if (error instanceof ApiRequestError) {
    if (error.isTimeout || error.isNetworkError) return true;
    if (error.code === 'CHECKOUT_IN_PROGRESS') return true;
    if (error.status >= 500 || error.status === 0) return true;
    // Explicit 4xx declines or invalid input (402 / 400 / 409 validation) rotate cleanly
    return false;
  }
  // Unknown transport errors preserve the key so a dropped response never double-charges
  return true;
}

export interface OrderRecordedResult {
  syncedToCloud: boolean;
  syncError?: string;
}

export interface CheckoutServiceDeps {
  fetchPaymentConfig?: typeof fetchPaymentConfig;
  fetchBraintreeClientToken?: typeof fetchBraintreeClientToken;
  checkoutWithBraintreeOnBackend?: typeof checkoutWithBraintreeOnBackend;
  initializeChapaCheckoutOnBackend?: typeof initializeChapaCheckoutOnBackend;
  recordOrderToBackend?: typeof recordOrderToBackend;
  redirectToUrl?: (url: string) => void;
}

interface CheckoutState {
  step: CheckoutStep;
  fulfillmentType: FulfillmentType;
  paymentChoice: CheckoutPaymentChoice;
  paymentConfig: BackendPaymentConfig | null;
  loadingPaymentConfig: boolean;
  braintreeClientToken: string | null;
  loadingBraintreeToken: boolean;
  braintreeTokenError: string | null;
  braintreeRequestable: boolean;
  braintreePaypalReady: boolean;
  braintreeTokenRefreshKey: number;
  form: CheckoutFormFields;
  errors: CheckoutFormErrors;
  receipt: OrderReceipt | null;
  submittingOrder: boolean;
  checkoutError: string | null;
  signingIn: boolean;
  copiedReceiptTarget: 'ORDER' | 'CODE' | 'BOTH' | 'RECENT' | null;
  recentLocalOrders: OrderRecordSummary[];
  selectedMapPoint: LngLatPoint | null;
  selectedMapLabel: string | null;
  pinShopId: string;
  showBagMap: boolean;
}

type CheckoutAction =
  | { type: 'SET_STEP'; step: CheckoutStep }
  | { type: 'RESET_FOR_CLOSE' }
  | { type: 'OPEN_DRAWER_RESET_CONFIRMED' }
  | { type: 'SET_RECENT_LOCAL_ORDERS'; orders: OrderRecordSummary[] }
  | { type: 'SET_FULFILLMENT'; fulfillmentType: FulfillmentType; gateway: 'CHAPA' | 'PAYPAL_BRAINTREE' }
  | { type: 'SET_PAYMENT_CHOICE'; paymentChoice: CheckoutPaymentChoice }
  | { type: 'PAYMENT_CONFIG_LOADING'; loading: boolean }
  | { type: 'PAYMENT_CONFIG_LOADED'; config: BackendPaymentConfig | null }
  | { type: 'BRAINTREE_TOKEN_LOADING'; loading: boolean }
  | { type: 'BRAINTREE_TOKEN_LOADED'; clientToken: string }
  | { type: 'BRAINTREE_TOKEN_ERROR'; error: string }
  | { type: 'REFRESH_BRAINTREE_TOKEN' }
  | { type: 'SET_BRAINTREE_REQUESTABLE'; requestable: boolean }
  | { type: 'SET_BRAINTREE_PAYPAL_READY'; ready: boolean }
  | { type: 'SET_FIELD'; field: keyof CheckoutFormFields; value: string }
  | { type: 'HYDRATE_MEMBER_DEFAULTS'; fullName: string; email: string; phone: string }
  | { type: 'SET_ERRORS'; errors: CheckoutFormErrors }
  | { type: 'SET_CHECKOUT_ERROR'; error: string | null }
  | { type: 'SET_SUBMITTING'; submitting: boolean }
  | { type: 'SET_SIGNING_IN'; signingIn: boolean }
  | { type: 'SET_COPIED_TARGET'; target: 'ORDER' | 'CODE' | 'BOTH' | 'RECENT' | null }
  | { type: 'TOGGLE_BAG_MAP' }
  | { type: 'APPLY_MAP_LOCATION'; shopId: string; location: SelectedDeliveryLocation }
  | { type: 'RESET_PIN_FOR_SHOP'; shopId: string }
  | { type: 'CONFIRM_ORDER'; receipt: OrderReceipt };

function createInitialState(initialShopId: string): CheckoutState {
  const saved = loadPersistedDeliverySelection();
  const savedFulfillment: FulfillmentType = saved?.fulfillmentType ?? 'DELIVERY';
  return {
    step: 'bag',
    fulfillmentType: savedFulfillment,
    paymentChoice: resolvePaymentChoiceForFulfillment(
      savedFulfillment,
      saved?.paymentChoice ?? 'PAY_ON_ARRIVAL'
    ),
    paymentConfig: null,
    loadingPaymentConfig: false,
    braintreeClientToken: null,
    loadingBraintreeToken: false,
    braintreeTokenError: null,
    braintreeRequestable: false,
    braintreePaypalReady: true,
    braintreeTokenRefreshKey: 0,
    form: saved
      ? {
          ...INITIAL_CHECKOUT_FORM,
          phone: saved.phone,
          address: saved.address,
          city: saved.city,
          postalCode: saved.postalCode,
          distanceKm: saved.distanceKm,
          deliveryNote: saved.deliveryNote,
        }
      : INITIAL_CHECKOUT_FORM,
    errors: {},
    receipt: null,
    submittingOrder: false,
    checkoutError: null,
    signingIn: false,
    copiedReceiptTarget: null,
    recentLocalOrders: [],
    selectedMapPoint: saved?.selectedMapPoint ?? null,
    selectedMapLabel: saved?.selectedMapLabel ?? null,
    pinShopId: saved?.shopId ?? initialShopId,
    showBagMap: false,
  };
}

function checkoutReducer(
  state: CheckoutState,
  action: CheckoutAction
): CheckoutState {
  switch (action.type) {
    case 'SET_STEP':
      return {
        ...state,
        step: action.step,
        checkoutError: null,
      };
    case 'RESET_FOR_CLOSE':
      return {
        ...state,
        step: 'bag',
        receipt: state.step === 'confirmed' ? null : state.receipt,
        checkoutError: null,
      };
    case 'OPEN_DRAWER_RESET_CONFIRMED':
      return {
        ...state,
        step: 'bag',
        receipt: null,
      };
    case 'SET_RECENT_LOCAL_ORDERS':
      return { ...state, recentLocalOrders: action.orders };
    case 'SET_FULFILLMENT': {
      const nextPaymentChoice =
        action.fulfillmentType === 'PICKUP'
          ? resolvePaymentChoiceForFulfillment(
              'PICKUP',
              state.paymentChoice,
              action.gateway
            )
          : state.paymentChoice;
      return {
        ...state,
        fulfillmentType: action.fulfillmentType,
        paymentChoice: nextPaymentChoice,
        checkoutError: null,
        errors:
          action.fulfillmentType === 'PICKUP'
            ? {
                ...state.errors,
                phone: undefined,
                address: undefined,
                city: undefined,
                postalCode: undefined,
                distanceKm: undefined,
                deliveryNote: undefined,
              }
            : state.errors,
      };
    }
    case 'SET_PAYMENT_CHOICE':
      return {
        ...state,
        paymentChoice: action.paymentChoice,
        checkoutError: null,
      };
    case 'PAYMENT_CONFIG_LOADING':
      return { ...state, loadingPaymentConfig: action.loading };
    case 'PAYMENT_CONFIG_LOADED': {
      const cfg = action.config;
      if (!cfg) {
        return { ...state, paymentConfig: null };
      }
      const nextChoice =
        state.paymentChoice === 'PAY_ON_ARRIVAL' &&
        state.fulfillmentType === 'DELIVERY'
          ? state.paymentChoice
          : cfg.activeBranchGateway === 'CHAPA'
            ? 'CHAPA_TELEBIRR'
            : 'PAYPAL_BRAINTREE';
      return {
        ...state,
        paymentConfig: cfg,
        paymentChoice: nextChoice,
      };
    }
    case 'BRAINTREE_TOKEN_LOADING':
      return {
        ...state,
        loadingBraintreeToken: action.loading,
        ...(action.loading ? { braintreeTokenError: null } : {}),
      };
    case 'BRAINTREE_TOKEN_LOADED':
      return {
        ...state,
        braintreeClientToken: action.clientToken,
        braintreeTokenError: null,
      };
    case 'BRAINTREE_TOKEN_ERROR':
      return {
        ...state,
        braintreeClientToken: null,
        braintreeTokenError: action.error,
      };
    case 'REFRESH_BRAINTREE_TOKEN':
      return {
        ...state,
        braintreeTokenRefreshKey: state.braintreeTokenRefreshKey + 1,
      };
    case 'SET_BRAINTREE_REQUESTABLE':
      return { ...state, braintreeRequestable: action.requestable };
    case 'SET_BRAINTREE_PAYPAL_READY':
      return { ...state, braintreePaypalReady: action.ready };
    case 'SET_FIELD':
      return {
        ...state,
        form: { ...state.form, [action.field]: action.value },
        errors: state.errors[action.field]
          ? { ...state.errors, [action.field]: undefined }
          : state.errors,
        checkoutError: null,
      };
    case 'HYDRATE_MEMBER_DEFAULTS':
      return {
        ...state,
        form: {
          ...state.form,
          fullName: state.form.fullName || action.fullName,
          email: state.form.email || action.email,
          phone: state.form.phone || action.phone,
        },
      };
    case 'SET_ERRORS':
      return { ...state, errors: action.errors };
    case 'SET_CHECKOUT_ERROR':
      return { ...state, checkoutError: action.error };
    case 'SET_SUBMITTING':
      return { ...state, submittingOrder: action.submitting };
    case 'SET_SIGNING_IN':
      return { ...state, signingIn: action.signingIn };
    case 'SET_COPIED_TARGET':
      return { ...state, copiedReceiptTarget: action.target };
    case 'TOGGLE_BAG_MAP':
      return { ...state, showBagMap: !state.showBagMap };
    case 'APPLY_MAP_LOCATION': {
      const { location, shopId } = action;
      const isMapboxSource =
        location.source === 'MAPBOX_ROUTE' || location.source === 'MAPBOX_PIN';
      return {
        ...state,
        pinShopId: shopId,
        selectedMapPoint: location.coordinates,
        selectedMapLabel: location.placeName ?? null,
        form: {
          ...state.form,
          distanceKm: String(location.distanceKm),
          ...(location.streetAddress ? { address: location.streetAddress } : {}),
          ...(location.city && (isMapboxSource || !state.form.city.trim())
            ? { city: location.city }
            : {}),
          ...(location.postalCode &&
          (isMapboxSource || !state.form.postalCode.trim())
            ? { postalCode: location.postalCode }
            : {}),
        },
        errors: {
          ...state.errors,
          distanceKm: undefined,
          ...(location.streetAddress ? { address: undefined } : {}),
          ...(location.city ? { city: undefined } : {}),
          ...(location.postalCode ? { postalCode: undefined } : {}),
        },
        checkoutError: null,
      };
    }
    case 'RESET_PIN_FOR_SHOP':
      return {
        ...state,
        pinShopId: action.shopId,
        selectedMapPoint: null,
        selectedMapLabel: null,
        form: {
          ...state.form,
          address: '',
          city: '',
          postalCode: '',
          distanceKm: '',
        },
        errors: {
          ...state.errors,
          address: undefined,
          city: undefined,
          postalCode: undefined,
          distanceKm: undefined,
        },
      };
    case 'CONFIRM_ORDER':
      return {
        ...state,
        step: 'confirmed',
        receipt: action.receipt,
        copiedReceiptTarget: null,
        errors: {},
        checkoutError: null,
        form: INITIAL_CHECKOUT_FORM,
        selectedMapPoint: null,
        selectedMapLabel: null,
        showBagMap: false,
        braintreeClientToken: null,
      };
    default:
      return state;
  }
}

export interface UseCheckoutParams {
  isOpen: boolean;
  onClose: () => void;
  activeShop: ShopLocation;
  shopsLoaded: boolean;
  products: ProductItem[];
  bag: BagEntry[];
  authUser: User | null;
  statsMap: Record<string, ProductStatsRecord>;
  hasExclusiveAccess: boolean;
  displayCurrency: DisplayCurrency;
  usdToEtbRate: number;
  onOpenAuth?: () => void;
  onOrderRecorded?: (
    order: BackendOrderRecord
  ) => Promise<OrderRecordedResult | void> | OrderRecordedResult | void;
  onRemoveItem: (productId: string, size: string, bundleId?: string) => void;
  onClearBag: () => void;
  services?: CheckoutServiceDeps;
}

export function useCheckout({
  isOpen,
  onClose,
  activeShop,
  shopsLoaded,
  products,
  bag,
  authUser,
  statsMap,
  hasExclusiveAccess,
  displayCurrency,
  usdToEtbRate,
  onOpenAuth,
  onOrderRecorded,
  onRemoveItem,
  onClearBag,
  services,
}: UseCheckoutParams) {
  const [state, dispatch] = useReducer(
    checkoutReducer,
    activeShop.id,
    createInitialState
  );

  const braintreeInstanceRef = useRef<BraintreeDropinInstance | null>(null);
  const idempotencyKeyRef = useRef<string>(createIdempotencyKey());
  const checkoutIntentSignatureRef = useRef<string>('');
  const servicesRef = useRef(services);
  servicesRef.current = services;

  const redirectToUrl = (url: string) => {
    if (servicesRef.current?.redirectToUrl) {
      servicesRef.current.redirectToUrl(url);
    } else {
      window.location.assign(url);
    }
  };

  const effectiveRate = state.paymentConfig?.usdToEtbRate ?? usdToEtbRate;
  const parsedDistanceKm = parseDeliveryDistanceInput(state.form.distanceKm);
  const hasPickedMapDistance = parsedDistanceKm !== null;
  const isOutOfDeliveryZone =
    state.fulfillmentType === 'DELIVERY' &&
    parsedDistanceKm !== null &&
    !isWithinDeliveryZone(parsedDistanceKm);
  const detailedItems = getDetailedBagItems(bag, products);
  const totals = calculateBagTotals(
    bag,
    products,
    state.fulfillmentType,
    parsedDistanceKm ?? 0
  );
  const stockValidation = validateBagStock(
    bag,
    products,
    statsMap,
    hasExclusiveAccess
  );
  const isVerifiedMember = isVerifiedFirebaseUser(authUser);

  const activeBranchGateway: 'CHAPA' | 'PAYPAL_BRAINTREE' =
    state.paymentConfig?.activeBranchGateway ??
    (activeShop.country.toLowerCase() === 'ethiopia' ||
    activeShop.id.startsWith('addis')
      ? 'CHAPA'
      : 'PAYPAL_BRAINTREE');

  // Keep idempotency key stable for the same cart/shop/fulfillment/payment intent;
  // only rotate when checkout payload parameters actually change.
  const checkoutIntentSignature = `${activeShop.id}|${state.fulfillmentType}|${state.paymentChoice}|${bag
    .map((b) => `${b.productId}:${b.size}:${b.quantity}:${b.bundleId ?? ''}`)
    .join(',')}`;
  useEffect(() => {
    if (
      checkoutIntentSignatureRef.current &&
      checkoutIntentSignatureRef.current !== checkoutIntentSignature
    ) {
      idempotencyKeyRef.current = createIdempotencyKey();
    }
    checkoutIntentSignatureRef.current = checkoutIntentSignature;
  }, [checkoutIntentSignature]);

  useEffect(() => {
    if (!isOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, onClose]);

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    const fetchCfg = servicesRef.current?.fetchPaymentConfig ?? fetchPaymentConfig;
    dispatch({ type: 'PAYMENT_CONFIG_LOADING', loading: true });
    fetchCfg(activeShop.id)
      .then((cfg) => {
        if (active) {
          dispatch({ type: 'PAYMENT_CONFIG_LOADED', config: cfg });
        }
      })
      .catch((err) => {
        console.warn(
          'Could not load branch payment config:',
          err instanceof Error ? err.message : err
        );
        if (active) dispatch({ type: 'PAYMENT_CONFIG_LOADED', config: null });
      })
      .finally(() => {
        if (active) dispatch({ type: 'PAYMENT_CONFIG_LOADING', loading: false });
      });
    return () => {
      active = false;
    };
  }, [isOpen, activeShop.id]);

  useEffect(() => {
    if (
      !isOpen ||
      state.step !== 'checkout' ||
      state.paymentChoice !== 'PAYPAL_BRAINTREE' ||
      !state.paymentConfig?.braintreeConfigured
    ) {
      return;
    }
    let active = true;
    const fetchBtToken =
      servicesRef.current?.fetchBraintreeClientToken ?? fetchBraintreeClientToken;
    dispatch({ type: 'BRAINTREE_TOKEN_LOADING', loading: true });
    fetchBtToken()
      .then((res) => {
        if (active) {
          dispatch({ type: 'BRAINTREE_TOKEN_LOADED', clientToken: res.clientToken });
        }
      })
      .catch((err) => {
        if (active) {
          dispatch({
            type: 'BRAINTREE_TOKEN_ERROR',
            error:
              err instanceof Error
                ? err.message
                : 'Could not initialize PayPal Braintree checkout.',
          });
        }
      })
      .finally(() => {
        if (active) dispatch({ type: 'BRAINTREE_TOKEN_LOADING', loading: false });
      });
    return () => {
      active = false;
    };
  }, [
    isOpen,
    state.step,
    state.paymentChoice,
    state.paymentConfig?.braintreeConfigured,
    state.braintreeTokenRefreshKey,
  ]);

  useEffect(() => {
    if (isOpen) {
      dispatch({ type: 'SET_RECENT_LOCAL_ORDERS', orders: getLocalGuestOrders() });
    }
    if (isOpen && state.step === 'confirmed' && bag.length > 0) {
      dispatch({ type: 'OPEN_DRAWER_RESET_CONFIRMED' });
    }
  }, [isOpen, state.step, bag.length]);

  useEffect(() => {
    if (state.step !== 'checkout' || !authUser) return;
    dispatch({
      type: 'HYDRATE_MEMBER_DEFAULTS',
      fullName: authUser.displayName?.trim() || '',
      email: authUser.email?.trim() || '',
      phone: authUser.phoneNumber?.trim() || '',
    });
  }, [state.step, authUser]);

  useEffect(() => {
    if (!shopsLoaded) return;
    const isDifferentShop = state.pinShopId !== activeShop.id;
    const isFarLegacyPin =
      state.selectedMapPoint !== null &&
      calculateHaversineKm(state.selectedMapPoint, activeShop.coordinates) > 120;

    if (isDifferentShop || isFarLegacyPin) {
      dispatch({ type: 'RESET_PIN_FOR_SHOP', shopId: activeShop.id });
    }
  }, [
    shopsLoaded,
    activeShop.id,
    activeShop.coordinates,
    state.pinShopId,
    state.selectedMapPoint,
  ]);

  useEffect(() => {
    if (typeof window === 'undefined' || state.step === 'confirmed') return;
    try {
      const payload: PersistedDeliverySelection = {
        shopId: state.pinShopId,
        fulfillmentType: state.fulfillmentType,
        paymentChoice: state.paymentChoice,
        phone: state.form.phone ?? '',
        address: state.form.address,
        city: state.form.city,
        postalCode: state.form.postalCode,
        distanceKm: state.form.distanceKm ?? '',
        deliveryNote: state.form.deliveryNote ?? '',
        selectedMapPoint: state.selectedMapPoint,
        selectedMapLabel: state.selectedMapLabel,
      };
      window.localStorage.setItem(
        DELIVERY_SELECTION_STORAGE_KEY,
        JSON.stringify(payload)
      );
    } catch (err) {
      console.warn(
        'Could not save delivery selection:',
        err instanceof Error ? err.message : err
      );
    }
  }, [
    state.step,
    state.pinShopId,
    state.fulfillmentType,
    state.paymentChoice,
    state.form.phone,
    state.form.address,
    state.form.city,
    state.form.postalCode,
    state.form.distanceKm,
    state.form.deliveryNote,
    state.selectedMapPoint,
    state.selectedMapLabel,
  ]);

  const handleClose = useCallback(() => {
    dispatch({ type: 'RESET_FOR_CLOSE' });
    onClose();
  }, [onClose]);

  const handleBraintreeInstanceChange = useCallback(
    (instance: BraintreeDropinInstance | null) => {
      braintreeInstanceRef.current = instance;
    },
    []
  );

  const handleRemoveBlockedItems = useCallback(() => {
    for (const issue of stockValidation.issues) {
      if (issue.reason === 'SOLD_OUT' || issue.reason === 'EXCLUSIVE_LOCKED') {
        onRemoveItem(
          issue.entry.productId,
          issue.entry.size,
          issue.entry.bundleId
        );
      }
    }
    dispatch({ type: 'SET_CHECKOUT_ERROR', error: null });
  }, [stockValidation.issues, onRemoveItem]);

  const handleCheckoutSignIn = useCallback(async () => {
    if (onOpenAuth) {
      onOpenAuth();
      return;
    }
    dispatch({ type: 'SET_SIGNING_IN', signingIn: true });
    dispatch({ type: 'SET_CHECKOUT_ERROR', error: null });
    try {
      await signInWithPopup(auth, googleProvider);
    } catch {
      dispatch({
        type: 'SET_CHECKOUT_ERROR',
        error:
          'Google sign-in popup was cancelled. You can retry or complete guest checkout.',
      });
    } finally {
      dispatch({ type: 'SET_SIGNING_IN', signingIn: false });
    }
  }, [onOpenAuth]);

  const handleCopyReceiptTarget = useCallback(
    async (target: 'ORDER' | 'CODE' | 'BOTH' | 'RECENT', text: string) => {
      try {
        await navigator.clipboard.writeText(text);
        dispatch({ type: 'SET_COPIED_TARGET', target });
        window.setTimeout(() => {
          dispatch({ type: 'SET_COPIED_TARGET', target: null });
        }, 2000);
      } catch {
        dispatch({ type: 'SET_COPIED_TARGET', target: null });
      }
    },
    []
  );

  const finalizeConfirmedServerOrder = useCallback(
    async (
      serverOrder: BackendOrderRecord,
      txId?: string
    ): Promise<void> => {
      // Guard: never transition to 'confirmed' unless an authoritative server record exists
      if (!serverOrder || !serverOrder.id || !serverOrder.orderNumber) {
        throw new Error(
          'Order could not be confirmed by the Bernos store server. Please retry.'
        );
      }

      const authoritativeItems = mergeBackendOrderIntoDetailedItems(
        serverOrder,
        detailedItems,
        products
      );

      let syncedToCloud = false;
      if (onOrderRecorded) {
        try {
          const outcome = await onOrderRecorded(serverOrder);
          syncedToCloud =
            outcome && typeof outcome === 'object'
              ? Boolean(outcome.syncedToCloud)
              : isVerifiedMember;
        } catch (err) {
          console.warn(
            'Cloud receipt sync deferred after authoritative server write:',
            err instanceof Error ? err.message : err
          );
          syncedToCloud = false;
        }
      }

      if (!isVerifiedMember) {
        saveLocalGuestOrder({
          id: serverOrder.id,
          orderNumber: serverOrder.orderNumber,
          buyerUid: serverOrder.buyerUid || 'guest-local',
          customerName: serverOrder.customerName,
          email: serverOrder.email,
          customerPhone: serverOrder.customerPhone,
          shippingAddress: serverOrder.shippingAddress,
          deliveryNote: serverOrder.deliveryNote,
          fulfillmentType: serverOrder.fulfillmentType,
          branchId: serverOrder.branchId,
          branchName: serverOrder.branchName,
          paymentMethod: serverOrder.paymentMethod,
          paymentStatus: serverOrder.paymentStatus,
          braintreeTransactionId: txId ?? serverOrder.braintreeTransactionId,
          verificationCode: serverOrder.verificationCode,
          itemCount: serverOrder.itemCount,
          subtotal: serverOrder.subtotal,
          bundleDiscount: serverOrder.bundleDiscount,
          shipping: serverOrder.shipping,
          deliveryDistanceKm: serverOrder.deliveryDistanceKm,
          driverDeliveryFee: serverOrder.driverDeliveryFee,
          deliveryCoordinates: serverOrder.deliveryCoordinates,
          total: serverOrder.total,
          items: serverOrder.items,
          status: serverOrder.status,
          createdAtMs: serverOrder.createdAtMs,
          isLocalGuestPreview: false,
        });
      }

      const confirmedReceipt: OrderReceipt = {
        orderNumber: serverOrder.orderNumber,
        verificationCode: serverOrder.verificationCode,
        status: serverOrder.status,
        fulfillmentType: serverOrder.fulfillmentType,
        paymentMethod: serverOrder.paymentMethod,
        paymentStatus: serverOrder.paymentStatus,
        braintreeTransactionId: txId ?? serverOrder.braintreeTransactionId,
        customerName: serverOrder.customerName,
        email: serverOrder.email,
        customerPhone: serverOrder.customerPhone,
        shippingAddress: serverOrder.shippingAddress,
        deliveryNote: serverOrder.deliveryNote,
        items: authoritativeItems,
        subtotal: serverOrder.subtotal,
        bundleDiscount: serverOrder.bundleDiscount,
        shipping: serverOrder.shipping,
        deliveryDistanceKm: serverOrder.deliveryDistanceKm,
        driverDeliveryFee: serverOrder.driverDeliveryFee,
        deliveryCoordinates: serverOrder.deliveryCoordinates,
        total: serverOrder.total,
        syncedToCloud,
        syncedToBackend: true,
      };

      clearPersistedDeliverySelection();
      idempotencyKeyRef.current = createIdempotencyKey();
      dispatch({ type: 'CONFIRM_ORDER', receipt: confirmedReceipt });
      onClearBag();
    },
    [detailedItems, isVerifiedMember, onClearBag, onOrderRecorded, products]
  );

  const handleSubmitCheckout = useCallback(
    async (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      if (state.submittingOrder) return;

      const latestStockCheck = validateBagStock(
        bag,
        products,
        statsMap,
        hasExclusiveAccess
      );
      if (!latestStockCheck.isValid) {
        dispatch({
          type: 'SET_CHECKOUT_ERROR',
          error: latestStockCheck.blockingMessage,
        });
        return;
      }

      const validation = validateCheckoutForm(state.form, state.fulfillmentType);
      if (state.fulfillmentType === 'DELIVERY' && !state.selectedMapPoint) {
        dispatch({
          type: 'SET_ERRORS',
          errors: {
            ...validation.errors,
            distanceKm:
              validation.errors.distanceKm ||
              'Pick your delivery location on the map to calculate distance.',
          },
        });
        return;
      }
      if (!validation.isValid) {
        dispatch({ type: 'SET_ERRORS', errors: validation.errors });
        return;
      }

      const customerName = state.form.fullName.trim();
      const email = state.form.email.trim();
      const customerPhone = state.form.phone?.trim() || undefined;
      const deliveryNote =
        state.fulfillmentType === 'DELIVERY'
          ? state.form.deliveryNote?.trim().slice(0, 240) || undefined
          : undefined;
      const shippingAddress =
        state.fulfillmentType === 'PICKUP'
          ? `${activeShop.name} — ${activeShop.address}, ${activeShop.city} ${activeShop.postalCode}`
          : `${state.form.address.trim()}, ${state.form.city.trim()} ${state.form.postalCode.trim()}`;
      const deliveryCoordinates =
        state.fulfillmentType === 'DELIVERY'
          ? (state.selectedMapPoint ?? undefined)
          : undefined;

      if (
        state.fulfillmentType === 'PICKUP' &&
        state.paymentChoice === 'PAY_ON_ARRIVAL'
      ) {
        dispatch({
          type: 'SET_PAYMENT_CHOICE',
          paymentChoice:
            activeBranchGateway === 'CHAPA'
              ? 'CHAPA_TELEBIRR'
              : 'PAYPAL_BRAINTREE',
        });
        dispatch({
          type: 'SET_CHECKOUT_ERROR',
          error: `Studio pick-up orders must be paid online via ${
            activeBranchGateway === 'CHAPA'
              ? 'Chapa / Telebirr'
              : 'PayPal / Braintree'
          }.`,
        });
        return;
      }

      const activeIdempotencyKey = idempotencyKeyRef.current;
      const basePayload = {
        customerName,
        email,
        customerPhone,
        shippingAddress,
        deliveryNote,
        fulfillmentType: state.fulfillmentType,
        branchId: activeShop.id,
        branchName: activeShop.name,
        deliveryDistanceKm: totals.deliveryDistanceKm,
        deliveryCoordinates,
        currency: displayCurrency,
        idempotencyKey: activeIdempotencyKey,
        items: detailedItems.map((item) => ({
          productId: item.product.id,
          name: item.product.name,
          sku: item.product.sku,
          size: item.entry.size,
          quantity: item.entry.quantity,
          ...(item.entry.bundleId ? { bundleId: item.entry.bundleId } : {}),
        })),
      };

      if (state.paymentChoice === 'CHAPA_TELEBIRR') {
        if (!state.paymentConfig?.chapaConfigured) {
          dispatch({
            type: 'SET_CHECKOUT_ERROR',
            error:
              'Chapa Telebirr is not configured yet (missing CHAPA_SECRET_KEY). Switch to Delivery + Pay on Arrival or ask an admin to configure Chapa.',
          });
          return;
        }
        dispatch({ type: 'SET_SUBMITTING', submitting: true });
        dispatch({ type: 'SET_CHECKOUT_ERROR', error: null });
        try {
          const initChapa =
            servicesRef.current?.initializeChapaCheckoutOnBackend ??
            initializeChapaCheckoutOnBackend;
          const res = await initChapa(basePayload);
          saveLocalGuestOrder({
            id: res.order.id,
            orderNumber: res.order.orderNumber,
            buyerUid: res.order.buyerUid || 'guest-local',
            customerName: res.order.customerName,
            email: res.order.email,
            customerPhone: res.order.customerPhone,
            shippingAddress: res.order.shippingAddress,
            deliveryNote: res.order.deliveryNote,
            fulfillmentType: res.order.fulfillmentType,
            branchId: res.order.branchId,
            branchName: res.order.branchName,
            paymentMethod: res.order.paymentMethod,
            paymentStatus: res.order.paymentStatus,
            verificationCode: res.order.verificationCode,
            itemCount: res.order.itemCount,
            subtotal: res.order.subtotal,
            bundleDiscount: res.order.bundleDiscount,
            shipping: res.order.shipping,
            deliveryDistanceKm: res.order.deliveryDistanceKm,
            driverDeliveryFee: res.order.driverDeliveryFee,
            deliveryCoordinates: res.order.deliveryCoordinates,
            total: res.order.total,
            items: res.order.items,
            status: res.order.status,
            createdAtMs: res.order.createdAtMs,
          });
          clearPersistedDeliverySelection();
          onClearBag();
          redirectToUrl(res.checkoutUrl);
        } catch (err) {
          dispatch({
            type: 'SET_CHECKOUT_ERROR',
            error:
              err instanceof Error
                ? err.message
                : 'Could not initialize Chapa Telebirr payment right now.',
          });
          if (!shouldPreserveIdempotencyKeyOnError(err)) {
            idempotencyKeyRef.current = createIdempotencyKey();
          }
          dispatch({ type: 'SET_SUBMITTING', submitting: false });
        }
        return;
      }

      if (state.paymentChoice === 'PAYPAL_BRAINTREE') {
        if (!state.paymentConfig?.braintreeConfigured) {
          dispatch({
            type: 'SET_CHECKOUT_ERROR',
            error:
              'PayPal Braintree credentials are not yet configured. Switch to Pay on Arrival.',
          });
          return;
        }
        const dropinInstance = braintreeInstanceRef.current;
        if (!dropinInstance) {
          dispatch({
            type: 'SET_CHECKOUT_ERROR',
            error:
              'PayPal Braintree payment widget is still initializing. Wait a moment or switch to Pay on Arrival.',
          });
          return;
        }
        dispatch({ type: 'SET_SUBMITTING', submitting: true });
        dispatch({ type: 'SET_CHECKOUT_ERROR', error: null });
        try {
          let paymentPayload;
          try {
            paymentPayload = await dropinInstance.requestPaymentMethod();
          } catch {
            dispatch({
              type: 'SET_CHECKOUT_ERROR',
              error:
                'Enter a valid card or sign in to PayPal in the Braintree widget above to complete payment.',
            });
            dispatch({ type: 'SET_SUBMITTING', submitting: false });
            return;
          }

          const checkoutBraintree =
            servicesRef.current?.checkoutWithBraintreeOnBackend ??
            checkoutWithBraintreeOnBackend;
          const braintreeResult = await checkoutBraintree({
            ...basePayload,
            paymentMethodNonce: paymentPayload.nonce,
            ...(paymentPayload.deviceData
              ? { deviceData: paymentPayload.deviceData }
              : {}),
          });
          await finalizeConfirmedServerOrder(
            braintreeResult.order,
            braintreeResult.transaction.id
          );
        } catch (err) {
          const preserveKey = shouldPreserveIdempotencyKeyOnError(err);
          dispatch({
            type: 'SET_CHECKOUT_ERROR',
            error: preserveKey
              ? 'Connection was interrupted while confirming your Braintree payment. Retry now — your payment confirmation key is preserved so you will not be charged twice.'
              : err instanceof Error
                ? err.message
                : 'Could not complete PayPal Braintree payment right now. Retry or switch to Pay on Arrival.',
          });
          if (!preserveKey) {
            idempotencyKeyRef.current = createIdempotencyKey();
            dispatch({ type: 'REFRESH_BRAINTREE_TOKEN' });
          }
        } finally {
          dispatch({ type: 'SET_SUBMITTING', submitting: false });
        }
        return;
      }

      // Pay on Arrival / COD: confirmation requires an authoritative server write
      dispatch({ type: 'SET_SUBMITTING', submitting: true });
      dispatch({ type: 'SET_CHECKOUT_ERROR', error: null });
      try {
        const recordOrder =
          servicesRef.current?.recordOrderToBackend ?? recordOrderToBackend;
        const serverOrder = await recordOrder({
          ...basePayload,
          paymentMethod: getPaymentMethodForFulfillment(
            state.fulfillmentType,
            state.paymentChoice,
            activeBranchGateway
          ),
        });
        await finalizeConfirmedServerOrder(serverOrder);
      } catch (err) {
        dispatch({
          type: 'SET_CHECKOUT_ERROR',
          error:
            err instanceof Error
              ? err.message
              : 'Could not place your order right now. Please try again.',
        });
        if (!shouldPreserveIdempotencyKeyOnError(err)) {
          idempotencyKeyRef.current = createIdempotencyKey();
        }
      } finally {
        dispatch({ type: 'SET_SUBMITTING', submitting: false });
      }
    },
    [
      state.submittingOrder,
      state.form,
      state.fulfillmentType,
      state.selectedMapPoint,
      state.paymentChoice,
      state.paymentConfig,
      bag,
      products,
      statsMap,
      hasExclusiveAccess,
      activeShop,
      activeBranchGateway,
      totals.deliveryDistanceKm,
      displayCurrency,
      detailedItems,
      onClearBag,
      finalizeConfirmedServerOrder,
    ]
  );

  return {
    step: state.step,
    fulfillmentType: state.fulfillmentType,
    paymentChoice: state.paymentChoice,
    paymentConfig: state.paymentConfig,
    loadingPaymentConfig: state.loadingPaymentConfig,
    braintreeClientToken: state.braintreeClientToken,
    loadingBraintreeToken: state.loadingBraintreeToken,
    braintreeTokenError: state.braintreeTokenError,
    braintreeRequestable: state.braintreeRequestable,
    braintreePaypalReady: state.braintreePaypalReady,
    form: state.form,
    errors: state.errors,
    receipt: state.receipt,
    submittingOrder: state.submittingOrder,
    checkoutError: state.checkoutError,
    signingIn: state.signingIn,
    copiedReceiptTarget: state.copiedReceiptTarget,
    recentLocalOrders: state.recentLocalOrders,
    selectedMapPoint: state.selectedMapPoint,
    selectedMapLabel: state.selectedMapLabel,
    showBagMap: state.showBagMap,
    effectiveRate,
    parsedDistanceKm,
    hasPickedMapDistance,
    isOutOfDeliveryZone,
    detailedItems,
    totals,
    stockValidation,
    isVerifiedMember,
    getCurrentIdempotencyKey: () => idempotencyKeyRef.current,
    setStep: (step: CheckoutStep) => dispatch({ type: 'SET_STEP', step }),
    setBraintreeRequestable: (requestable: boolean) =>
      dispatch({ type: 'SET_BRAINTREE_REQUESTABLE', requestable }),
    setBraintreePaypalReady: (ready: boolean) =>
      dispatch({ type: 'SET_BRAINTREE_PAYPAL_READY', ready }),
    retryBraintreeToken: () => dispatch({ type: 'REFRESH_BRAINTREE_TOKEN' }),
    toggleBagMap: () => dispatch({ type: 'TOGGLE_BAG_MAP' }),
    proceedToCheckout: () => {
      if (!stockValidation.isValid) return;
      idempotencyKeyRef.current = createIdempotencyKey();
      dispatch({ type: 'SET_STEP', step: 'checkout' });
    },
    handleClose,
    handleFieldChange: (field: keyof CheckoutFormFields, value: string) =>
      dispatch({ type: 'SET_FIELD', field, value }),
    handleCheckoutSignIn,
    handleSelectFulfillment: (nextMode: FulfillmentType) =>
      dispatch({
        type: 'SET_FULFILLMENT',
        fulfillmentType: nextMode,
        gateway: activeBranchGateway,
      }),
    handleSelectPaymentChoice: (nextChoice: CheckoutPaymentChoice) =>
      dispatch({
        type: 'SET_PAYMENT_CHOICE',
        paymentChoice: resolvePaymentChoiceForFulfillment(
          state.fulfillmentType,
          nextChoice,
          activeBranchGateway
        ),
      }),
    handleMapboxLocationSelect: (location: SelectedDeliveryLocation) =>
      dispatch({
        type: 'APPLY_MAP_LOCATION',
        shopId: activeShop.id,
        location,
      }),
    handleBraintreeInstanceChange,
    handleCopyReceiptTarget,
    handleRemoveBlockedItems,
    handleSubmitCheckout,
  };
}
