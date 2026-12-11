import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { signInWithPopup, type User } from 'firebase/auth';
import type { BraintreeDropinInstance } from 'braintree-web-drop-in';
import { AnimatePresence, motion } from 'motion/react';
import { ShoppingBag, X } from 'lucide-react';
import { ALL_CLOTHES, type ProductItem } from '../data/collection';
import { DEFAULT_SHOP_LOCATION, type ShopLocation } from '../data/shops';
import type { DisplayCurrency } from '../../shared/types';
import { DEFAULT_USD_TO_ETB_RATE } from '../../shared/money';
import { auth, googleProvider } from '../firebase';
import {
  getLocalGuestOrders,
  saveLocalGuestOrder,
  validateBagStock,
  type OrderRecordSummary,
  type ProductStatsRecord,
} from '../utils/adminOperations';
import { isVerifiedFirebaseUser } from '../utils/authVerification';
import {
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
import type { SelectedDeliveryLocation } from './DeliveryMapboxPicker';
import { CartCheckoutForm } from './cart/CartCheckoutForm';
import { CartItemList } from './cart/CartItemList';
import { CartReceiptView, type OrderReceipt } from './cart/CartReceiptView';

const EASE = [0.16, 1, 0.3, 1] as const;
const DELIVERY_SELECTION_STORAGE_KEY = 'bernos_delivery_selection_v1';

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
  } catch {
    return null;
  }
}

function clearPersistedDeliverySelection(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(DELIVERY_SELECTION_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

interface CartDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  activeShop?: ShopLocation;
  shopsLoaded?: boolean;
  products?: ProductItem[];
  bag: BagEntry[];
  authUser?: User | null;
  statsMap?: Record<string, ProductStatsRecord>;
  hasExclusiveAccess?: boolean;
  ordersCount?: number;
  displayCurrency?: DisplayCurrency;
  usdToEtbRate?: number;
  onOpenAuth?: () => void;
  onOpenOrderHistory?: () => void;
  onTrackOrder?: (orderNumber: string, verificationCode: string) => void;
  onOrderRecorded?: (order: BackendOrderRecord) => Promise<void> | void;
  onUpdateQuantity: (
    productId: string,
    size: string,
    delta: number,
    bundleId?: string
  ) => void;
  onRemoveItem: (productId: string, size: string, bundleId?: string) => void;
  onClearBag: () => void;
  onExploreClothes: () => void;
  onSelectProduct: (product: ProductItem) => void;
}

const INITIAL_FORM: CheckoutFormFields = {
  fullName: '',
  email: '',
  phone: '',
  address: '',
  city: '',
  postalCode: '',
  distanceKm: '',
  deliveryNote: '',
};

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
  ordersCount = 0,
  displayCurrency = 'USD',
  usdToEtbRate = DEFAULT_USD_TO_ETB_RATE,
  onOpenAuth,
  onOpenOrderHistory,
  onTrackOrder,
  onOrderRecorded,
  onUpdateQuantity,
  onRemoveItem,
  onClearBag,
  onExploreClothes,
  onSelectProduct,
}: CartDrawerProps) {
  const [step, setStep] = useState<'bag' | 'checkout' | 'confirmed'>('bag');
  const [fulfillmentType, setFulfillmentType] = useState<FulfillmentType>(() => {
    const saved = loadPersistedDeliverySelection();
    return saved?.fulfillmentType ?? 'DELIVERY';
  });
  const [paymentChoice, setPaymentChoice] = useState<CheckoutPaymentChoice>(() => {
    const saved = loadPersistedDeliverySelection();
    return resolvePaymentChoiceForFulfillment(
      saved?.fulfillmentType ?? 'DELIVERY',
      saved?.paymentChoice ?? 'PAY_ON_ARRIVAL'
    );
  });
  const [paymentConfig, setPaymentConfig] = useState<BackendPaymentConfig | null>(
    null
  );
  const [loadingPaymentConfig, setLoadingPaymentConfig] = useState(false);
  const [braintreeClientToken, setBraintreeClientToken] = useState<string | null>(
    null
  );
  const [loadingBraintreeToken, setLoadingBraintreeToken] = useState(false);
  const [braintreeTokenError, setBraintreeTokenError] = useState<string | null>(
    null
  );
  const [braintreeRequestable, setBraintreeRequestable] = useState(false);
  const [braintreePaypalReady, setBraintreePaypalReady] = useState(true);
  const [braintreeTokenRefreshKey, setBraintreeTokenRefreshKey] = useState(0);
  const braintreeInstanceRef = useRef<BraintreeDropinInstance | null>(null);
  const idempotencyKeyRef = useRef<string>(createIdempotencyKey());
  const [form, setForm] = useState<CheckoutFormFields>(() => {
    const saved = loadPersistedDeliverySelection();
    if (!saved) return INITIAL_FORM;
    return {
      ...INITIAL_FORM,
      phone: saved.phone,
      address: saved.address,
      city: saved.city,
      postalCode: saved.postalCode,
      distanceKm: saved.distanceKm,
      deliveryNote: saved.deliveryNote,
    };
  });
  const [errors, setErrors] = useState<CheckoutFormErrors>({});
  const [receipt, setReceipt] = useState<OrderReceipt | null>(null);
  const [submittingOrder, setSubmittingOrder] = useState(false);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const [signingIn, setSigningIn] = useState(false);
  const [copiedReceiptTarget, setCopiedReceiptTarget] = useState<
    'ORDER' | 'CODE' | 'BOTH' | 'RECENT' | null
  >(null);
  const [recentLocalOrders, setRecentLocalOrders] = useState<
    OrderRecordSummary[]
  >([]);
  const [selectedMapPoint, setSelectedMapPoint] = useState<LngLatPoint | null>(
    () => loadPersistedDeliverySelection()?.selectedMapPoint ?? null
  );
  const [selectedMapLabel, setSelectedMapLabel] = useState<string | null>(
    () => loadPersistedDeliverySelection()?.selectedMapLabel ?? null
  );
  const [pinShopId, setPinShopId] = useState<string>(
    () => loadPersistedDeliverySelection()?.shopId ?? activeShop.id
  );
  const [showBagMap, setShowBagMap] = useState(false);

  const effectiveRate = paymentConfig?.usdToEtbRate ?? usdToEtbRate;
  const parsedDistanceKm = parseDeliveryDistanceInput(form.distanceKm);
  const hasPickedMapDistance = parsedDistanceKm !== null;
  const isOutOfDeliveryZone =
    fulfillmentType === 'DELIVERY' &&
    parsedDistanceKm !== null &&
    !isWithinDeliveryZone(parsedDistanceKm);
  const detailedItems = getDetailedBagItems(bag, products);
  const totals = calculateBagTotals(
    bag,
    products,
    fulfillmentType,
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
    paymentConfig?.activeBranchGateway ??
    (activeShop.country.toLowerCase() === 'ethiopia' ||
    activeShop.id.startsWith('addis')
      ? 'CHAPA'
      : 'PAYPAL_BRAINTREE');

  const handleRemoveBlockedItems = () => {
    for (const issue of stockValidation.issues) {
      if (issue.reason === 'SOLD_OUT' || issue.reason === 'EXCLUSIVE_LOCKED') {
        onRemoveItem(
          issue.entry.productId,
          issue.entry.size,
          issue.entry.bundleId
        );
      }
    }
    setCheckoutError(null);
  };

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
    setLoadingPaymentConfig(true);
    fetchPaymentConfig(activeShop.id)
      .then((cfg) => {
        if (active) {
          setPaymentConfig(cfg);
          setPaymentChoice((prev) => {
            if (prev === 'PAY_ON_ARRIVAL' && fulfillmentType === 'DELIVERY') {
              return prev;
            }
            return cfg.activeBranchGateway === 'CHAPA'
              ? 'CHAPA_TELEBIRR'
              : 'PAYPAL_BRAINTREE';
          });
        }
      })
      .catch(() => {
        if (active) setPaymentConfig(null);
      })
      .finally(() => {
        if (active) setLoadingPaymentConfig(false);
      });
    return () => {
      active = false;
    };
  }, [isOpen, activeShop.id, fulfillmentType]);

  useEffect(() => {
    if (
      !isOpen ||
      step !== 'checkout' ||
      paymentChoice !== 'PAYPAL_BRAINTREE' ||
      !paymentConfig?.braintreeConfigured
    ) {
      return;
    }
    let active = true;
    setLoadingBraintreeToken(true);
    setBraintreeTokenError(null);
    fetchBraintreeClientToken()
      .then((res) => {
        if (active) {
          setBraintreeClientToken(res.clientToken);
        }
      })
      .catch((err) => {
        if (active) {
          setBraintreeClientToken(null);
          setBraintreeTokenError(
            err instanceof Error
              ? err.message
              : 'Could not initialize PayPal Braintree checkout.'
          );
        }
      })
      .finally(() => {
        if (active) setLoadingBraintreeToken(false);
      });
    return () => {
      active = false;
    };
  }, [
    isOpen,
    step,
    paymentChoice,
    paymentConfig?.braintreeConfigured,
    braintreeTokenRefreshKey,
  ]);

  const handleBraintreeInstanceChange = useCallback(
    (instance: BraintreeDropinInstance | null) => {
      braintreeInstanceRef.current = instance;
    },
    []
  );

  useEffect(() => {
    if (isOpen) {
      setRecentLocalOrders(getLocalGuestOrders());
    }
    if (isOpen && step === 'confirmed' && bag.length > 0) {
      setStep('bag');
      setReceipt(null);
    }
  }, [isOpen, step, bag.length]);

  useEffect(() => {
    if (step !== 'checkout' || !authUser) return;
    setForm((prev) => ({
      ...prev,
      fullName: prev.fullName || authUser.displayName?.trim() || '',
      email: prev.email || authUser.email?.trim() || '',
      phone: prev.phone || authUser.phoneNumber?.trim() || '',
    }));
  }, [step, authUser]);

  useEffect(() => {
    if (!shopsLoaded) return;
    const isDifferentShop = pinShopId !== activeShop.id;
    const isFarLegacyPin =
      selectedMapPoint !== null &&
      calculateHaversineKm(selectedMapPoint, activeShop.coordinates) > 120;

    if (isDifferentShop || isFarLegacyPin) {
      setSelectedMapPoint(null);
      setSelectedMapLabel(null);
      setPinShopId(activeShop.id);
      setForm((prev) => ({
        ...prev,
        address: '',
        city: '',
        postalCode: '',
        distanceKm: '',
      }));
      setErrors((prev) => ({
        ...prev,
        address: undefined,
        city: undefined,
        postalCode: undefined,
        distanceKm: undefined,
      }));
    }
  }, [
    shopsLoaded,
    activeShop.id,
    activeShop.coordinates,
    pinShopId,
    selectedMapPoint,
  ]);

  useEffect(() => {
    if (typeof window === 'undefined' || step === 'confirmed') return;
    try {
      const payload: PersistedDeliverySelection = {
        shopId: pinShopId,
        fulfillmentType,
        paymentChoice,
        phone: form.phone ?? '',
        address: form.address,
        city: form.city,
        postalCode: form.postalCode,
        distanceKm: form.distanceKm ?? '',
        deliveryNote: form.deliveryNote ?? '',
        selectedMapPoint,
        selectedMapLabel,
      };
      window.localStorage.setItem(
        DELIVERY_SELECTION_STORAGE_KEY,
        JSON.stringify(payload)
      );
    } catch {
      // Ignore storage quota errors
    }
  }, [
    step,
    pinShopId,
    fulfillmentType,
    paymentChoice,
    form.phone,
    form.address,
    form.city,
    form.postalCode,
    form.distanceKm,
    form.deliveryNote,
    selectedMapPoint,
    selectedMapLabel,
  ]);

  const handleClose = () => {
    if (step === 'confirmed') {
      setStep('bag');
      setReceipt(null);
    } else if (step === 'checkout') {
      setStep('bag');
    }
    setCheckoutError(null);
    onClose();
  };

  const handleFieldChange = (
    field: keyof CheckoutFormFields,
    value: string
  ) => {
    setForm((prev) => ({ ...prev, [field]: value }));
    if (errors[field]) {
      setErrors((prev) => ({ ...prev, [field]: undefined }));
    }
    if (checkoutError) {
      setCheckoutError(null);
    }
  };

  const handleCheckoutSignIn = async () => {
    if (onOpenAuth) {
      onOpenAuth();
      return;
    }
    setSigningIn(true);
    setCheckoutError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch {
      setCheckoutError(
        'Google sign-in popup was cancelled. You can retry or complete guest checkout.'
      );
    } finally {
      setSigningIn(false);
    }
  };

  const handleSelectFulfillment = (nextMode: FulfillmentType) => {
    setFulfillmentType(nextMode);
    if (nextMode === 'PICKUP') {
      setPaymentChoice(
        resolvePaymentChoiceForFulfillment(
          'PICKUP',
          paymentChoice,
          activeBranchGateway
        )
      );
      setErrors((prev) => ({
        ...prev,
        phone: undefined,
        address: undefined,
        city: undefined,
        postalCode: undefined,
        distanceKm: undefined,
        deliveryNote: undefined,
      }));
    }
    if (checkoutError) {
      setCheckoutError(null);
    }
  };

  const handleSelectPaymentChoice = (nextChoice: CheckoutPaymentChoice) => {
    setPaymentChoice(
      resolvePaymentChoiceForFulfillment(
        fulfillmentType,
        nextChoice,
        activeBranchGateway
      )
    );
    if (checkoutError) {
      setCheckoutError(null);
    }
  };

  const handleMapboxLocationSelect = (location: SelectedDeliveryLocation) => {
    const isMapboxSource =
      location.source === 'MAPBOX_ROUTE' || location.source === 'MAPBOX_PIN';
    setPinShopId(activeShop.id);
    setSelectedMapPoint(location.coordinates);
    setSelectedMapLabel(location.placeName ?? null);
    setForm((prev) => ({
      ...prev,
      distanceKm: String(location.distanceKm),
      ...(location.streetAddress ? { address: location.streetAddress } : {}),
      ...(location.city && (isMapboxSource || !prev.city.trim())
        ? { city: location.city }
        : {}),
      ...(location.postalCode && (isMapboxSource || !prev.postalCode.trim())
        ? { postalCode: location.postalCode }
        : {}),
    }));
    setErrors((prev) => ({
      ...prev,
      distanceKm: undefined,
      ...(location.streetAddress ? { address: undefined } : {}),
      ...(location.city ? { city: undefined } : {}),
      ...(location.postalCode ? { postalCode: undefined } : {}),
    }));
    if (checkoutError) {
      setCheckoutError(null);
    }
  };

  const handleCopyReceiptTarget = async (
    target: 'ORDER' | 'CODE' | 'BOTH' | 'RECENT',
    text: string
  ) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedReceiptTarget(target);
      window.setTimeout(() => {
        setCopiedReceiptTarget((prev) => (prev === target ? null : prev));
      }, 2000);
    } catch {
      setCopiedReceiptTarget(null);
    }
  };

  const finalizeConfirmedServerOrder = async (
    serverOrder: BackendOrderRecord,
    txId?: string
  ) => {
    const authoritativeItems = mergeBackendOrderIntoDetailedItems(
      serverOrder,
      detailedItems,
      products
    );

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

    await onOrderRecorded?.(serverOrder);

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
      syncedToCloud: isVerifiedMember,
      syncedToBackend: true,
    };

    clearPersistedDeliverySelection();
    idempotencyKeyRef.current = createIdempotencyKey();
    setCopiedReceiptTarget(null);
    setReceipt(confirmedReceipt);
    setStep('confirmed');
    setErrors({});
    setCheckoutError(null);
    setForm(INITIAL_FORM);
    setSelectedMapPoint(null);
    setSelectedMapLabel(null);
    setShowBagMap(false);
    setBraintreeClientToken(null);
    onClearBag();
  };

  const handleSubmitCheckout = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submittingOrder) return;

    const latestStockCheck = validateBagStock(
      bag,
      products,
      statsMap,
      hasExclusiveAccess
    );
    if (!latestStockCheck.isValid) {
      setCheckoutError(latestStockCheck.blockingMessage);
      return;
    }

    const validation = validateCheckoutForm(form, fulfillmentType);
    if (!validation.isValid) {
      setErrors(validation.errors);
      return;
    }

    const customerName = form.fullName.trim();
    const email = form.email.trim();
    const customerPhone = form.phone?.trim() || undefined;
    const deliveryNote =
      fulfillmentType === 'DELIVERY'
        ? form.deliveryNote?.trim().slice(0, 240) || undefined
        : undefined;
    const shippingAddress =
      fulfillmentType === 'PICKUP'
        ? `${activeShop.name} — ${activeShop.address}, ${activeShop.city} ${activeShop.postalCode}`
        : `${form.address.trim()}, ${form.city.trim()} ${form.postalCode.trim()}`;
    const deliveryCoordinates =
      fulfillmentType === 'DELIVERY'
        ? (selectedMapPoint ?? undefined)
        : undefined;

    if (fulfillmentType === 'PICKUP' && paymentChoice === 'PAY_ON_ARRIVAL') {
      setPaymentChoice(
        activeBranchGateway === 'CHAPA' ? 'CHAPA_TELEBIRR' : 'PAYPAL_BRAINTREE'
      );
      setCheckoutError(
        `Studio pick-up orders must be paid online via ${
          activeBranchGateway === 'CHAPA'
            ? 'Chapa / Telebirr'
            : 'PayPal / Braintree'
        }.`
      );
      return;
    }

    const basePayload = {
      customerName,
      email,
      customerPhone,
      shippingAddress,
      deliveryNote,
      fulfillmentType,
      branchId: activeShop.id,
      branchName: activeShop.name,
      deliveryDistanceKm: totals.deliveryDistanceKm,
      deliveryCoordinates,
      currency: displayCurrency,
      idempotencyKey: idempotencyKeyRef.current,
      items: detailedItems.map((item) => ({
        productId: item.product.id,
        name: item.product.name,
        sku: item.product.sku,
        size: item.entry.size,
        quantity: item.entry.quantity,
        ...(item.entry.bundleId ? { bundleId: item.entry.bundleId } : {}),
      })),
    };

    if (paymentChoice === 'CHAPA_TELEBIRR') {
      if (!paymentConfig?.chapaConfigured) {
        setCheckoutError(
          'Chapa Telebirr is not configured yet (missing CHAPA_SECRET_KEY). Switch to Delivery + Pay on Arrival or ask an admin to configure Chapa.'
        );
        return;
      }
      setSubmittingOrder(true);
      setCheckoutError(null);
      try {
        const res = await initializeChapaCheckoutOnBackend(basePayload);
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
        window.location.assign(res.checkoutUrl);
      } catch (err) {
        setCheckoutError(
          err instanceof Error
            ? err.message
            : 'Could not initialize Chapa Telebirr payment right now.'
        );
        idempotencyKeyRef.current = createIdempotencyKey();
        setSubmittingOrder(false);
      }
      return;
    }

    if (paymentChoice === 'PAYPAL_BRAINTREE') {
      if (!paymentConfig?.braintreeConfigured) {
        setCheckoutError(
          'PayPal Braintree credentials are not yet configured. Switch to Pay on Arrival.'
        );
        return;
      }
      const dropinInstance = braintreeInstanceRef.current;
      if (!dropinInstance) {
        setCheckoutError(
          'PayPal Braintree payment widget is still initializing. Wait a moment or switch to Pay on Arrival.'
        );
        return;
      }
      setSubmittingOrder(true);
      setCheckoutError(null);
      try {
        let paymentPayload;
        try {
          paymentPayload = await dropinInstance.requestPaymentMethod();
        } catch {
          setCheckoutError(
            'Enter a valid card or sign in to PayPal in the Braintree widget above to complete payment.'
          );
          setSubmittingOrder(false);
          return;
        }
        const braintreeResult = await checkoutWithBraintreeOnBackend({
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
        setCheckoutError(
          err instanceof Error
            ? err.message
            : 'Could not complete PayPal Braintree payment right now. Retry or switch to Pay on Arrival.'
        );
        idempotencyKeyRef.current = createIdempotencyKey();
        setBraintreeTokenRefreshKey((k) => k + 1);
      } finally {
        setSubmittingOrder(false);
      }
      return;
    }

    // Pay on Arrival / COD (server-authoritative pricing, code generation & stock reservation)
    setSubmittingOrder(true);
    setCheckoutError(null);
    try {
      const serverOrder = await recordOrderToBackend({
        ...basePayload,
        paymentMethod: getPaymentMethodForFulfillment(
          fulfillmentType,
          paymentChoice,
          activeBranchGateway
        ),
      });
      await finalizeConfirmedServerOrder(serverOrder);
    } catch (err) {
      setCheckoutError(
        err instanceof Error
          ? err.message
          : 'Could not place your order right now. Please try again.'
      );
      idempotencyKeyRef.current = createIdempotencyKey();
    } finally {
      setSubmittingOrder(false);
    }
  };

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
            onClick={handleClose}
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
                  {step === 'confirmed'
                    ? 'ORDER RECEIPT'
                    : step === 'checkout'
                      ? 'CHECKOUT'
                      : `YOUR BAG (${totals.itemCount})`}
                </h2>
              </div>

              <button
                type="button"
                onClick={handleClose}
                aria-label="Close shopping bag"
                className="inline-flex items-center gap-1.5 bg-[#C1FF00] hover:bg-[#d2ff47] active:bg-[#b2eb00] text-[#101010] px-3 sm:px-3.5 py-2 font-body text-[12px] tracking-[0.03em] transition-colors cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
              >
                <span>CLOSE</span>
                <X className="w-4 h-4" />
              </button>
            </div>

            {step === 'confirmed' && receipt ? (
              <CartReceiptView
                receipt={receipt}
                ordersCount={ordersCount}
                copiedReceiptTarget={copiedReceiptTarget}
                displayCurrency={displayCurrency}
                usdToEtbRate={effectiveRate}
                onCopyReceiptTarget={(t, txt) =>
                  void handleCopyReceiptTarget(t, txt)
                }
                onTrackOrder={onTrackOrder}
                onOpenOrderHistory={onOpenOrderHistory}
                onClose={handleClose}
              />
            ) : step === 'checkout' && detailedItems.length > 0 ? (
              <CartCheckoutForm
                activeShop={activeShop}
                authUser={authUser}
                isVerifiedMember={isVerifiedMember}
                signingIn={signingIn}
                fulfillmentType={fulfillmentType}
                paymentChoice={paymentChoice}
                paymentConfig={paymentConfig}
                loadingPaymentConfig={loadingPaymentConfig}
                braintreeClientToken={braintreeClientToken}
                loadingBraintreeToken={loadingBraintreeToken}
                braintreeTokenError={braintreeTokenError}
                braintreeRequestable={braintreeRequestable}
                braintreePaypalReady={braintreePaypalReady}
                form={form}
                errors={errors}
                totals={totals}
                selectedMapPoint={selectedMapPoint}
                selectedMapLabel={selectedMapLabel}
                parsedDistanceKm={parsedDistanceKm}
                hasPickedMapDistance={hasPickedMapDistance}
                isOutOfDeliveryZone={isOutOfDeliveryZone}
                stockValidation={stockValidation}
                checkoutError={checkoutError}
                submittingOrder={submittingOrder}
                displayCurrency={displayCurrency}
                usdToEtbRate={effectiveRate}
                hasOpenAuthHandler={Boolean(onOpenAuth)}
                onBackToBag={() => setStep('bag')}
                onCheckoutSignIn={() => void handleCheckoutSignIn()}
                onSelectFulfillment={handleSelectFulfillment}
                onSelectPaymentChoice={handleSelectPaymentChoice}
                onFieldChange={handleFieldChange}
                onMapboxLocationSelect={handleMapboxLocationSelect}
                onBraintreeInstanceChange={handleBraintreeInstanceChange}
                onBraintreeRequestableChange={setBraintreeRequestable}
                onBraintreePaypalReadyChange={setBraintreePaypalReady}
                onRetryBraintreeToken={() =>
                  setBraintreeTokenRefreshKey((k) => k + 1)
                }
                onRemoveBlockedItems={handleRemoveBlockedItems}
                onSubmit={(e) => void handleSubmitCheckout(e)}
              />
            ) : (
              <CartItemList
                activeShop={activeShop}
                bag={bag}
                detailedItems={detailedItems}
                totals={totals}
                statsMap={statsMap}
                hasExclusiveAccess={hasExclusiveAccess}
                isVerifiedMember={isVerifiedMember}
                ordersCount={ordersCount}
                fulfillmentType={fulfillmentType}
                selectedMapPoint={selectedMapPoint}
                selectedMapLabel={selectedMapLabel}
                parsedDistanceKm={parsedDistanceKm}
                hasPickedMapDistance={hasPickedMapDistance}
                showBagMap={showBagMap}
                stockValidation={stockValidation}
                recentLocalOrders={recentLocalOrders}
                copiedReceiptTarget={copiedReceiptTarget}
                displayCurrency={displayCurrency}
                usdToEtbRate={effectiveRate}
                onToggleBagMap={() => setShowBagMap((prev) => !prev)}
                onSelectFulfillment={handleSelectFulfillment}
                onMapboxLocationSelect={handleMapboxLocationSelect}
                onUpdateQuantity={onUpdateQuantity}
                onRemoveItem={onRemoveItem}
                onClearBag={onClearBag}
                onRemoveBlockedItems={handleRemoveBlockedItems}
                onProceedToCheckout={() => {
                  if (!stockValidation.isValid) return;
                  setCheckoutError(null);
                  idempotencyKeyRef.current = createIdempotencyKey();
                  setStep('checkout');
                }}
                onCopyReceiptTarget={(t, txt) =>
                  void handleCopyReceiptTarget(t, txt)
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
