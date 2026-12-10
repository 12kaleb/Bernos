import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { signInWithPopup, type User } from 'firebase/auth';
import type { BraintreeDropinInstance } from 'braintree-web-drop-in';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowLeft,
  Check,
  Copy,
  CreditCard,
  Download,
  MapPin,
  Minus,
  Plus,
  ShieldCheck,
  ShoppingBag,
  Store,
  Trash2,
  Truck,
  X,
} from 'lucide-react';
import { ALL_CLOTHES, type ProductItem } from '../data/collection';
import { DEFAULT_SHOP_LOCATION, type ShopLocation } from '../data/shops';
import { auth, googleProvider } from '../firebase';
import {
  canAddProductToBag,
  generateVerificationCode,
  getEffectiveSizeStockMap,
  getLocalGuestOrders,
  saveLocalGuestOrder,
  validateBagStock,
  type OrderRecordSummary,
  type ProductStatsRecord,
} from '../utils/adminOperations';
import {
  calculateBagTotals,
  DELIVERY_BASE_FEE,
  DELIVERY_PER_KM_RATE,
  formatCurrency,
  formatOrderNumber,
  formatPaymentMethodLabel,
  getDetailedBagItems,
  getPaymentMethodForFulfillment,
  isWithinDeliveryZone,
  MAX_COURIER_DELIVERY_RADIUS_KM,
  parseDeliveryDistanceInput,
  resolvePaymentChoiceForFulfillment,
  validateCheckoutForm,
  type BagEntry,
  type CheckoutFormErrors,
  type CheckoutFormFields,
  type CheckoutPaymentChoice,
  type DetailedBagItem,
  type FulfillmentType,
  type PaymentMethod,
  type PaymentStatus,
} from '../utils/catalog';
import { calculateHaversineKm, type LngLatPoint } from '../utils/mapboxDelivery';
import {
  getUserSecondaryContact,
  isVerifiedFirebaseUser,
} from '../utils/authVerification';
import { OrderQrPassCard } from './OrderQrPassCard';
import {
  checkoutWithBraintreeOnBackend,
  fetchBraintreeClientToken,
  fetchPaymentConfig,
  recordOrderToBackend,
  type BackendPaymentConfig,
} from '../utils/backendApi';
import {
  buildOrderReceiptText,
  formatOrderCredentialsText,
} from '../utils/orderCodes';
import { BraintreeDropInPanel } from './BraintreeDropInPanel';
import {
  DeliveryMapboxPicker,
  type SelectedDeliveryLocation,
} from './DeliveryMapboxPicker';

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
      parsed.paymentChoice === 'PAYPAL_BRAINTREE'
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
    // Ignore storage removal errors
  }
}

export interface CheckoutOrderPayload {
  orderNumber: string;
  customerName: string;
  email: string;
  customerPhone?: string;
  shippingAddress: string;
  deliveryNote?: string;
  fulfillmentType: FulfillmentType;
  paymentMethod: PaymentMethod;
  paymentStatus?: PaymentStatus;
  braintreeTransactionId?: string;
  verificationCode: string;
  detailedItems: DetailedBagItem[];
  subtotal: number;
  bundleDiscount: number;
  shipping: number;
  deliveryDistanceKm: number;
  driverDeliveryFee: number;
  deliveryCoordinates?: LngLatPoint;
  total: number;
}

interface OrderReceipt {
  orderNumber: string;
  verificationCode: string;
  fulfillmentType: FulfillmentType;
  paymentMethod: PaymentMethod;
  paymentStatus?: PaymentStatus;
  braintreeTransactionId?: string;
  customerName: string;
  email: string;
  customerPhone?: string;
  shippingAddress: string;
  deliveryNote?: string;
  items: DetailedBagItem[];
  subtotal: number;
  bundleDiscount: number;
  shipping: number;
  deliveryDistanceKm: number;
  driverDeliveryFee: number;
  deliveryCoordinates?: LngLatPoint;
  total: number;
  syncedToCloud: boolean;
  syncedToBackend: boolean;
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
  onOpenAuth?: () => void;
  onOpenOrderHistory?: () => void;
  onTrackOrder?: (orderNumber: string, verificationCode: string) => void;
  onRecordOrder?: (payload: CheckoutOrderPayload) => Promise<void>;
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
  onOpenAuth,
  onOpenOrderHistory,
  onTrackOrder,
  onRecordOrder,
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
    fetchPaymentConfig()
      .then((cfg) => {
        if (active) setPaymentConfig(cfg);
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
  }, [isOpen]);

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

  const isVerifiedMember = isVerifiedFirebaseUser(authUser);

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
      setPaymentChoice('PAYPAL_BRAINTREE');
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
    setPaymentChoice(resolvePaymentChoiceForFulfillment(fulfillmentType, nextChoice));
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

  const handleDownloadReceipt = (targetReceipt: OrderReceipt) => {
    const content = buildOrderReceiptText({
      orderNumber: targetReceipt.orderNumber,
      verificationCode: targetReceipt.verificationCode,
      customerName: targetReceipt.customerName,
      email: targetReceipt.email,
      customerPhone: targetReceipt.customerPhone,
      fulfillmentType: targetReceipt.fulfillmentType,
      shippingAddress: targetReceipt.shippingAddress,
      deliveryNote: targetReceipt.deliveryNote,
      paymentMethod: targetReceipt.paymentMethod,
      paymentStatus: targetReceipt.paymentStatus,
      subtotal: targetReceipt.subtotal,
      bundleDiscount: targetReceipt.bundleDiscount,
      driverDeliveryFee: targetReceipt.driverDeliveryFee,
      deliveryDistanceKm: targetReceipt.deliveryDistanceKm,
      total: targetReceipt.total,
      items: targetReceipt.items.map((item) => ({
        name: item.product.name,
        size: item.entry.size,
        quantity: item.entry.quantity,
        lineTotal: Math.round(item.lineTotal),
      })),
    });
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `bernos-receipt-${targetReceipt.orderNumber.toLowerCase()}.txt`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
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

    const orderNumber = formatOrderNumber();
    const verificationCode = generateVerificationCode();
    const paymentMethod = getPaymentMethodForFulfillment(
      fulfillmentType,
      paymentChoice
    );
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
      fulfillmentType === 'DELIVERY' ? (selectedMapPoint ?? undefined) : undefined;

    if (fulfillmentType === 'PICKUP' && paymentChoice !== 'PAYPAL_BRAINTREE') {
      setPaymentChoice('PAYPAL_BRAINTREE');
      setCheckoutError(
        'Studio pick-up orders must be paid online via PayPal / Braintree.'
      );
      return;
    }

    if (paymentChoice === 'PAYPAL_BRAINTREE') {
      if (!paymentConfig?.braintreeConfigured) {
        setCheckoutError(
          'PayPal Braintree credentials are not yet configured. Add BRAINTREE_MERCHANT_ID, BRAINTREE_PUBLIC_KEY, and BRAINTREE_PRIVATE_KEY in AI Studio Secrets or switch to Pay on Arrival.'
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
          orderNumber,
          customerName,
          email,
          customerPhone,
          shippingAddress,
          deliveryNote,
          fulfillmentType,
          verificationCode,
          deliveryDistanceKm: totals.deliveryDistanceKm,
          deliveryCoordinates,
          paymentMethodNonce: paymentPayload.nonce,
          ...(paymentPayload.deviceData
            ? { deviceData: paymentPayload.deviceData }
            : {}),
          items: detailedItems.map((item) => ({
            productId: item.product.id,
            name: item.product.name,
            sku: item.product.sku,
            size: item.entry.size,
            quantity: item.entry.quantity,
            lineTotal: Math.round(item.lineTotal),
            ...(item.entry.bundleId ? { bundleId: item.entry.bundleId } : {}),
          })),
        });

        const txId = braintreeResult.transaction.id;
        let syncedToCloud = false;

        if (isVerifiedMember && onRecordOrder) {
          try {
            await onRecordOrder({
              orderNumber,
              customerName,
              email,
              customerPhone,
              shippingAddress,
              deliveryNote,
              fulfillmentType,
              paymentMethod: 'PAYPAL_BRAINTREE',
              paymentStatus: 'PAID',
              braintreeTransactionId: txId,
              verificationCode,
              detailedItems,
              subtotal: totals.subtotal,
              bundleDiscount: totals.bundleDiscount,
              shipping: totals.shipping,
              deliveryDistanceKm: totals.deliveryDistanceKm,
              driverDeliveryFee: totals.driverDeliveryFee,
              deliveryCoordinates,
              total: totals.total,
            });
            syncedToCloud = true;
          } catch {
            syncedToCloud = false;
          }
        }

        const lineItemsPayload = detailedItems.map((item) => ({
          productId: item.product.id,
          name: item.product.name,
          sku: item.product.sku,
          size: item.entry.size,
          quantity: item.entry.quantity,
          lineTotal: Math.round(item.lineTotal),
        }));

        if (!syncedToCloud) {
          saveLocalGuestOrder({
            id: `guest_${Date.now()}_${verificationCode}`,
            orderNumber,
            buyerUid: 'guest-local',
            customerName,
            email,
            customerPhone,
            shippingAddress,
            deliveryNote,
            fulfillmentType,
            paymentMethod: 'PAYPAL_BRAINTREE',
            paymentStatus: 'PAID',
            braintreeTransactionId: txId,
            verificationCode,
            itemCount: totals.itemCount,
            subtotal: totals.subtotal,
            bundleDiscount: totals.bundleDiscount,
            shipping: totals.shipping,
            deliveryDistanceKm: totals.deliveryDistanceKm,
            driverDeliveryFee: totals.driverDeliveryFee,
            deliveryCoordinates,
            total: totals.total,
            items: lineItemsPayload,
            status: 'CONFIRMED',
            createdAtMs: Date.now(),
            isLocalGuestPreview: true,
          });
        }

        const confirmedReceipt: OrderReceipt = {
          orderNumber,
          verificationCode,
          fulfillmentType,
          paymentMethod: 'PAYPAL_BRAINTREE',
          paymentStatus: 'PAID',
          braintreeTransactionId: txId,
          customerName,
          email,
          customerPhone,
          shippingAddress,
          deliveryNote,
          items: detailedItems,
          subtotal: totals.subtotal,
          bundleDiscount: totals.bundleDiscount,
          shipping: totals.shipping,
          deliveryDistanceKm: totals.deliveryDistanceKm,
          driverDeliveryFee: totals.driverDeliveryFee,
          deliveryCoordinates,
          total: totals.total,
          syncedToCloud,
          syncedToBackend: true,
        };

        clearPersistedDeliverySelection();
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
        setSubmittingOrder(false);
        return;
      } catch (err) {
        const rawMessage = err instanceof Error ? err.message : '';
        setCheckoutError(
          rawMessage ||
            'Could not complete PayPal Braintree payment right now. Retry or switch to Pay on Arrival.'
        );
        setBraintreeTokenRefreshKey((k) => k + 1);
        setSubmittingOrder(false);
        return;
      }
    }

    let syncedToCloud = false;
    let syncedToBackend = false;
    const paymentStatus: PaymentStatus = 'UNPAID_ON_ARRIVAL';

    setSubmittingOrder(true);
    setCheckoutError(null);

    if (isVerifiedMember && onRecordOrder) {
      try {
        await onRecordOrder({
          orderNumber,
          customerName,
          email,
          customerPhone,
          shippingAddress,
          deliveryNote,
          fulfillmentType,
          paymentMethod,
          paymentStatus,
          verificationCode,
          detailedItems,
          subtotal: totals.subtotal,
          bundleDiscount: totals.bundleDiscount,
          shipping: totals.shipping,
          deliveryDistanceKm: totals.deliveryDistanceKm,
          driverDeliveryFee: totals.driverDeliveryFee,
          deliveryCoordinates,
          total: totals.total,
        });
        syncedToCloud = true;
      } catch (err) {
        const rawMessage = err instanceof Error ? err.message : '';
        if (rawMessage.startsWith('SOLD_OUT:')) {
          setCheckoutError(rawMessage.slice('SOLD_OUT:'.length));
        } else if (rawMessage.startsWith('INSUFFICIENT_STOCK:')) {
          setCheckoutError(rawMessage.slice('INSUFFICIENT_STOCK:'.length));
        } else {
          setCheckoutError(
            'Could not record your order to cloud inventory right now. Please try again.'
          );
        }
        setSubmittingOrder(false);
        return;
      }
    }

    const lineItemsPayload = detailedItems.map((item) => ({
      productId: item.product.id,
      name: item.product.name,
      sku: item.product.sku,
      size: item.entry.size,
      quantity: item.entry.quantity,
      lineTotal: Math.round(item.lineTotal),
    }));

    try {
      await recordOrderToBackend({
        orderNumber,
        customerName,
        email,
        customerPhone,
        shippingAddress,
        deliveryNote,
        fulfillmentType,
        paymentMethod,
        paymentStatus,
        verificationCode,
        deliveryDistanceKm: totals.deliveryDistanceKm,
        deliveryCoordinates,
        subtotal: totals.subtotal,
        bundleDiscount: totals.bundleDiscount,
        total: totals.total,
        items: lineItemsPayload,
      });
      syncedToBackend = true;
    } catch {
      syncedToBackend = false;
    } finally {
      setSubmittingOrder(false);
    }

    if (!syncedToCloud) {
      saveLocalGuestOrder({
        id: `guest_${Date.now()}_${verificationCode}`,
        orderNumber,
        buyerUid: 'guest-local',
        customerName,
        email,
        customerPhone,
        shippingAddress,
        deliveryNote,
        fulfillmentType,
        paymentMethod,
        paymentStatus,
        verificationCode,
        itemCount: totals.itemCount,
        subtotal: totals.subtotal,
        bundleDiscount: totals.bundleDiscount,
        shipping: totals.shipping,
        deliveryDistanceKm: totals.deliveryDistanceKm,
        driverDeliveryFee: totals.driverDeliveryFee,
        deliveryCoordinates,
        total: totals.total,
        items: lineItemsPayload,
        status: 'CONFIRMED',
        createdAtMs: Date.now(),
        isLocalGuestPreview: true,
      });
    }

    const confirmedReceipt: OrderReceipt = {
      orderNumber,
      verificationCode,
      fulfillmentType,
      paymentMethod,
      paymentStatus,
      customerName,
      email,
      customerPhone,
      shippingAddress,
      deliveryNote,
      items: detailedItems,
      subtotal: totals.subtotal,
      bundleDiscount: totals.bundleDiscount,
      shipping: totals.shipping,
      deliveryDistanceKm: totals.deliveryDistanceKm,
      driverDeliveryFee: totals.driverDeliveryFee,
      deliveryCoordinates,
      total: totals.total,
      syncedToCloud,
      syncedToBackend,
    };

    clearPersistedDeliverySelection();
    setCopiedReceiptTarget(null);
    setReceipt(confirmedReceipt);
    setStep('confirmed');
    setErrors({});
    setCheckoutError(null);
    setForm(INITIAL_FORM);
    setSelectedMapPoint(null);
    setSelectedMapLabel(null);
    setShowBagMap(false);
    onClearBag();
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
                    ? 'ORDER CONFIRMED'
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
              <div className="flex-1 overflow-y-auto px-5 sm:px-6 py-8 flex flex-col justify-between gap-8">
                <div className="flex flex-col gap-5">
                  <div className="bg-[#101010] text-[#F1F0EA] p-5">
                    <p className="font-body text-[12px] tracking-[0.04em] text-[#C1FF00]">
                      ORDER #{receipt.orderNumber} CONFIRMED
                      {receipt.syncedToCloud || receipt.syncedToBackend
                        ? ' · RECORDED IN STUDIO'
                        : ''}
                    </p>
                    <h3 className="mt-2 font-display font-black text-[24px] leading-[1.05] tracking-[-0.03em]">
                      {receipt.fulfillmentType === 'PICKUP'
                        ? 'READYING FOR STUDIO PICK UP'
                        : 'DELIVERY DISPATCH · CODE ISSUED'}
                    </h3>
                    <p className="mt-3 font-body text-[13px] leading-[1.5] text-[#F1F0EA]/80">
                      Confirmation for {receipt.email}
                      {receipt.customerPhone ? ` · ${receipt.customerPhone}` : ''}.{' '}
                      {receipt.fulfillmentType === 'PICKUP'
                        ? receipt.paymentStatus === 'PAID'
                          ? `Collect at ${receipt.shippingAddress}. Garments (${formatCurrency(receipt.total)}) already paid via PayPal Braintree.`
                          : `Collect at ${receipt.shippingAddress} and settle ${formatCurrency(receipt.total)} at pickup.`
                        : receipt.paymentStatus === 'PAID'
                          ? `Delivering to ${receipt.shippingAddress} (${receipt.deliveryDistanceKm} km). Garments (${formatCurrency(receipt.total)}) already paid via PayPal Braintree; pay the ${formatCurrency(receipt.driverDeliveryFee)} delivery fee directly to the delivery driver at arrival.`
                          : `Delivering to ${receipt.shippingAddress} (${receipt.deliveryDistanceKm} km). Goods total is ${formatCurrency(receipt.total)}; pay the ${formatCurrency(receipt.driverDeliveryFee)} delivery fee (${formatCurrency(DELIVERY_BASE_FEE)} start + ${formatCurrency(DELIVERY_PER_KM_RATE)}/km) directly to the delivery driver at arrival.`}
                    </p>
                    {receipt.deliveryNote && (
                      <p className="mt-2 font-body text-[12px] text-[#C1FF00]/90">
                        DRIVER NOTE: {receipt.deliveryNote}
                      </p>
                    )}
                  </div>

                  {/* Unique Order # & Verification Code Box */}
                  <div className="border-2 border-[#101010] bg-[#C1FF00] text-[#101010] p-4 flex flex-col gap-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-body text-[11px] font-semibold tracking-[0.04em]">
                        ORDER &amp; TRACKING CODES
                      </span>
                      <span className="bg-[#101010] text-[#C1FF00] px-2 py-0.5 font-body text-[10px] tracking-[0.04em]">
                        {formatPaymentMethodLabel(
                          receipt.paymentMethod,
                          receipt.paymentStatus
                        )}
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 bg-white border border-[#101010] p-3">
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="font-body text-[9.5px] tracking-[0.04em] text-[#101010]/60">
                            ORDER NUMBER (4 DIGITS)
                          </p>
                          <p
                            data-testid="receipt-order-number"
                            className="font-display font-black text-[18px] leading-tight tracking-[0.02em] text-[#101010] tabular-nums"
                          >
                            {receipt.orderNumber}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            void handleCopyReceiptTarget('ORDER', receipt.orderNumber)
                          }
                          aria-label={`Copy order number ${receipt.orderNumber}`}
                          className="inline-flex items-center gap-1 border border-[#101010] hover:bg-[#101010] hover:text-[#C1FF00] px-2.5 py-1.5 font-body text-[10px] tracking-[0.04em] cursor-pointer shrink-0 transition-colors"
                        >
                          {copiedReceiptTarget === 'ORDER' ? (
                            <>
                              <Check className="w-3 h-3" aria-hidden="true" />
                              <span>COPIED</span>
                            </>
                          ) : (
                            <>
                              <Copy className="w-3 h-3" aria-hidden="true" />
                              <span>COPY</span>
                            </>
                          )}
                        </button>
                      </div>

                      <div className="flex items-center justify-between gap-2 sm:border-l sm:border-[#101010]/15 sm:pl-2.5">
                        <div className="min-w-0">
                          <p className="font-body text-[9.5px] tracking-[0.04em] text-[#101010]/60">
                            VERIFICATION CODE
                          </p>
                          <p
                            data-testid="purchase-verification-code"
                            className="font-display font-black text-[18px] leading-tight tracking-[0.03em] text-[#101010] tabular-nums"
                          >
                            {receipt.verificationCode}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            void handleCopyReceiptTarget(
                              'CODE',
                              receipt.verificationCode
                            )
                          }
                          aria-label={`Copy verification code ${receipt.verificationCode}`}
                          className="inline-flex items-center gap-1 bg-[#101010] hover:bg-[#262626] text-[#C1FF00] px-2.5 py-1.5 font-body text-[10px] tracking-[0.04em] cursor-pointer shrink-0 transition-colors"
                        >
                          {copiedReceiptTarget === 'CODE' ? (
                            <>
                              <Check className="w-3 h-3" aria-hidden="true" />
                              <span>COPIED</span>
                            </>
                          ) : (
                            <>
                              <Copy className="w-3 h-3" aria-hidden="true" />
                              <span>COPY</span>
                            </>
                          )}
                        </button>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          void handleCopyReceiptTarget(
                            'BOTH',
                            formatOrderCredentialsText(
                              receipt.orderNumber,
                              receipt.verificationCode
                            )
                          )
                        }
                        className="inline-flex items-center gap-1.5 bg-[#101010] hover:bg-[#262626] text-[#C1FF00] px-3 py-1.5 font-body text-[10.5px] tracking-[0.04em] cursor-pointer"
                      >
                        {copiedReceiptTarget === 'BOTH' ? (
                          <>
                            <Check className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>COPIED BOTH CODES</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>COPY BOTH CODES</span>
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDownloadReceipt(receipt)}
                        className="inline-flex items-center gap-1.5 border border-[#101010] bg-white hover:bg-[#101010] hover:text-[#C1FF00] text-[#101010] px-3 py-1.5 font-body text-[10.5px] tracking-[0.04em] transition-colors cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>SAVE RECEIPT (.TXT)</span>
                      </button>
                    </div>

                    <p className="font-body text-[12px] leading-[1.4] text-[#101010]/85">
                      {receipt.braintreeTransactionId
                        ? `Braintree TX ${receipt.braintreeTransactionId} · `
                        : ''}
                      {receipt.fulfillmentType === 'PICKUP'
                        ? 'Present your QR code or codes to the Bernos team at studio pickup, or enter them in Track Order anytime.'
                        : 'Present your QR code or verification code to your courier / team at handoff, or check live progress in Track Order.'}
                    </p>
                  </div>

                  <OrderQrPassCard
                    orderNumber={receipt.orderNumber}
                    verificationCode={receipt.verificationCode}
                    fulfillmentType={receipt.fulfillmentType}
                    collapsible={false}
                    defaultExpanded={true}
                    compact={true}
                  />

                  {!receipt.syncedToCloud && (
                    <div className="font-body text-[12px] leading-[1.45] text-[#101010]/85 bg-[#E8E7E0] border border-[#101010]/25 px-3.5 py-2.5 flex flex-col gap-1">
                      <span className="font-semibold tracking-[0.03em] text-[11px]">
                        {receipt.syncedToBackend
                          ? 'TRACKABLE GUEST ORDER (BACKEND SYNCED)'
                          : 'LOCAL GUEST PREVIEW ORDER (THIS BROWSER)'}
                      </span>
                      <span>
                        {receipt.syncedToBackend
                          ? 'Your order & verification code are saved on our backend tracker. Verify with Google, Email, or Phone SMS before future checkouts to reserve live cloud stock and unlock VIP standing.'
                          : 'Saved locally for receipt reference and same-browser code checks. Verify your account before future checkouts to reserve live studio stock.'}
                      </span>
                    </div>
                  )}

                  <div className="border-t border-[#101010]/15 pt-4 flex flex-col gap-3">
                    <p className="font-body text-[12px] tracking-[0.03em] text-[#101010]/70">
                      PURCHASED GOODS · {receipt.customerName.toUpperCase()}
                    </p>

                    <ul className="divide-y divide-[#101010]/10">
                      {receipt.items.map((item) => (
                        <li
                          key={`${item.product.id}-${item.entry.size}-${item.entry.bundleId ?? 'single'}`}
                          className="py-3 flex items-baseline justify-between gap-4 text-[14px]"
                        >
                          <div className="min-w-0">
                            <p className="font-body text-[#101010]">
                              {item.product.name}
                            </p>
                            <p className="font-body text-[12px] text-[#101010]/65">
                              SIZE {item.entry.size} · QTY {item.entry.quantity}
                              {item.bundleDiscountRate > 0
                                ? ` · FIT BUNDLE (${Math.round(item.bundleDiscountRate * 100)}% OFF)`
                                : ''}
                            </p>
                          </div>
                          <span className="font-body text-[#101010] tabular-nums shrink-0">
                            {formatCurrency(item.lineTotal)}
                          </span>
                        </li>
                      ))}
                    </ul>

                    <div className="border-t border-[#101010]/15 pt-3 flex flex-col gap-2 text-[14px]">
                      <div className="flex justify-between">
                        <span className="text-[#101010]/70">SUBTOTAL</span>
                        <span className="tabular-nums">
                          {formatCurrency(receipt.subtotal)}
                        </span>
                      </div>
                      {receipt.bundleDiscount > 0 && (
                        <div className="flex justify-between text-[#101010]">
                          <span className="text-[#101010]/70">
                            FIT BUNDLE SAVINGS
                          </span>
                          <span className="tabular-nums font-bold">
                            -{formatCurrency(receipt.bundleDiscount)}
                          </span>
                        </div>
                      )}
                      <div className="flex justify-between">
                        <span className="text-[#101010]/70">
                          {receipt.fulfillmentType === 'PICKUP'
                            ? 'STUDIO PICK UP'
                            : `DRIVER FEE (${formatCurrency(DELIVERY_BASE_FEE)} + ${formatCurrency(DELIVERY_PER_KM_RATE)}/KM × ${receipt.deliveryDistanceKm} KM)`}
                        </span>
                        <span className="tabular-nums font-medium">
                          {receipt.fulfillmentType === 'PICKUP'
                            ? 'FREE'
                            : `${formatCurrency(receipt.driverDeliveryFee)} TO DRIVER`}
                        </span>
                      </div>
                      <div className="flex justify-between font-display font-black text-[18px] tracking-[-0.02em] pt-2 border-t border-[#101010]/15">
                        <span>
                          {receipt.paymentStatus === 'PAID'
                            ? 'GOODS PAID (BRAINTREE)'
                            : receipt.paymentMethod === 'PAY_AT_PICKUP'
                              ? 'DUE AT PICK UP'
                              : 'GOODS TOTAL (TO BERNOS)'}
                        </span>
                        <span className="tabular-nums">
                          {formatCurrency(receipt.total)}
                        </span>
                      </div>
                      {receipt.fulfillmentType === 'DELIVERY' && (
                        <p className="font-body text-[11px] leading-[1.4] text-[#101010]/70">
                          Customer pays {formatCurrency(receipt.driverDeliveryFee)} delivery fee directly to driver at arrival (total with goods: {formatCurrency(receipt.total + receipt.driverDeliveryFee)}).
                        </p>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex flex-col gap-2.5">
                  {receipt.syncedToBackend && onTrackOrder && (
                    <button
                      type="button"
                      onClick={() => {
                        const ordNo = receipt.orderNumber;
                        const code = receipt.verificationCode;
                        handleClose();
                        onTrackOrder(ordNo, code);
                      }}
                      className="w-full bg-[#101010] hover:bg-[#262626] text-[#C1FF00] py-3.5 px-6 font-body text-[13px] tracking-[0.03em] transition-colors cursor-pointer whitespace-nowrap"
                    >
                      TRACK THIS ORDER LIVE
                    </button>
                  )}
                  {receipt.syncedToCloud && onOpenOrderHistory && (
                    <button
                      type="button"
                      onClick={() => {
                        handleClose();
                        onOpenOrderHistory();
                      }}
                      className="w-full border border-[#101010] bg-white hover:bg-[#101010] hover:text-[#C1FF00] text-[#101010] py-3.5 px-6 font-body text-[13px] tracking-[0.03em] transition-colors cursor-pointer whitespace-nowrap"
                    >
                      VIEW ORDER HISTORY ({ordersCount})
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleClose}
                    className="w-full bg-[#C1FF00] hover:bg-[#d2ff47] active:bg-[#b2eb00] text-[#101010] py-4 px-6 font-body text-[14px] tracking-[0.03em] transition-colors cursor-pointer whitespace-nowrap"
                  >
                    CONTINUE SHOPPING
                  </button>
                </div>
              </div>
            ) : detailedItems.length === 0 ? (
              <div className="flex-1 px-5 sm:px-6 py-12 flex flex-col items-start justify-center gap-6">
                <div className="w-12 h-12 bg-[#101010] text-[#C1FF00] flex items-center justify-center">
                  <ShoppingBag className="w-5 h-5" />
                </div>

                <div>
                  <h3 className="font-display font-black text-[28px] leading-[1] tracking-[-0.04em] text-[#101010]">
                    YOUR BAG IS EMPTY.
                  </h3>
                  <p className="mt-3 font-body text-[15px] leading-[1.5] text-[#101010]/75 max-w-[34ch]">
                    Add heavyweight hoodies, dry-hand tees, or ripstop cargos
                    from Drop 001 to build your uniform.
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

                {recentLocalOrders.length > 0 && (
                  <div className="w-full bg-[#E8E7E0] border border-[#101010]/25 p-4 flex flex-col gap-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-body text-[10px] tracking-[0.04em] text-[#101010]/65">
                        LAST SAVED ORDER ON THIS DEVICE
                      </span>
                      <span className="font-body text-[10px] font-semibold text-[#101010] tabular-nums">
                        {recentLocalOrders[0].orderNumber}
                      </span>
                    </div>
                    <p className="font-body text-[12px] font-semibold text-[#101010] tabular-nums">
                      CODE: {recentLocalOrders[0].verificationCode}
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          void handleCopyReceiptTarget(
                            'RECENT',
                            formatOrderCredentialsText(
                              recentLocalOrders[0].orderNumber,
                              recentLocalOrders[0].verificationCode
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
                            const latest = recentLocalOrders[0];
                            onClose();
                            onTrackOrder(
                              latest.orderNumber,
                              latest.verificationCode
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
            ) : step === 'checkout' ? (
              <form
                onSubmit={handleSubmitCheckout}
                noValidate
                className="flex-1 flex flex-col overflow-hidden"
              >
                <div className="flex-1 overflow-y-auto px-5 sm:px-6 py-6 flex flex-col gap-5">
                  <div className="flex items-center justify-between border-b border-[#101010]/15 pb-4">
                    <button
                      type="button"
                      onClick={() => setStep('bag')}
                      className="inline-flex items-center gap-2 font-body text-[12px] tracking-[0.03em] text-[#101010] hover:underline underline-offset-4 cursor-pointer whitespace-nowrap"
                    >
                      <ArrowLeft className="w-4 h-4" />
                      <span>BACK TO BAG</span>
                    </button>
                    <span className="font-body text-[13px] text-[#101010]/75 tabular-nums">
                      {totals.itemCount} ITEM{totals.itemCount === 1 ? '' : 'S'}{' '}
                      · {formatCurrency(totals.total)}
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
                            VERIFY ACCOUNT FOR LIVE TEAM CODE &amp; STOCK
                          </p>
                          <p className="font-body text-[11.5px] leading-[1.4] text-[#F1F0EA]/80">
                            Verify with Google, Email Link, or Phone SMS to sync to cloud stock. Or continue as guest and track anytime with your Order # + Code.
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={signingIn}
                        onClick={handleCheckoutSignIn}
                        className="self-start bg-[#C1FF00] hover:bg-[#d2ff47] text-[#101010] px-3 py-2 font-body text-[11px] font-semibold tracking-[0.03em] transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50"
                      >
                        {signingIn
                          ? 'CONNECTING...'
                          : onOpenAuth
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
                        VERIFIED ACCOUNT ({(getUserSecondaryContact(authUser) || 'MEMBER').toUpperCase()}) · ORDER &amp; STOCK WILL SYNC
                      </span>
                    </div>
                  )}

                  {/* Fulfillment Mode Selector */}
                  <div>
                    <span className="block font-body text-[12px] tracking-[0.03em] text-[#101010] mb-2">
                      FULFILLMENT
                    </span>
                    <div className="grid grid-cols-2 gap-2.5">
                      <button
                        type="button"
                        aria-pressed={fulfillmentType === 'PICKUP'}
                        onClick={() => handleSelectFulfillment('PICKUP')}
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
                        onClick={() => handleSelectFulfillment('DELIVERY')}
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
                          {formatCurrency(DELIVERY_BASE_FEE)} start + {formatCurrency(DELIVERY_PER_KM_RATE)}/km · To driver
                        </p>
                      </button>
                    </div>
                  </div>

                  {/* Payment Method Selector */}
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
                          onClick={() => handleSelectPaymentChoice('PAY_ON_ARRIVAL')}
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
                              ACTIVE
                            </span>
                          </div>
                          <p className="mt-1 font-body text-[11px] opacity-80 leading-[1.3]">
                            Pay goods &amp; driver at arrival
                          </p>
                        </button>
                      )}

                      <button
                        type="button"
                        data-testid="payment-option-braintree"
                        aria-pressed={paymentChoice === 'PAYPAL_BRAINTREE'}
                        onClick={() => handleSelectPaymentChoice('PAYPAL_BRAINTREE')}
                        className={`border p-3 text-left transition-colors cursor-pointer ${
                          paymentChoice === 'PAYPAL_BRAINTREE'
                            ? 'border-[#101010] bg-[#101010] text-[#C1FF00]'
                            : 'border-[#101010]/25 bg-white text-[#101010] hover:border-[#101010]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1.5">
                          <span className="inline-flex items-center gap-1 font-body text-[11px] font-semibold tracking-[0.03em]">
                            <CreditCard className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                            <span>PAYPAL / BRAINTREE</span>
                          </span>
                          <span
                            className={`px-1.5 py-0.5 font-body text-[9px] tracking-[0.04em] shrink-0 ${
                              paymentConfig?.braintreeConfigured
                                ? paymentChoice === 'PAYPAL_BRAINTREE'
                                  ? 'bg-[#C1FF00] text-[#101010]'
                                  : 'bg-[#101010] text-[#C1FF00]'
                                : paymentChoice === 'PAYPAL_BRAINTREE'
                                  ? 'bg-[#FEF3C7] text-[#101010]'
                                  : 'bg-[#E8E7E0] text-[#101010]/80'
                            }`}
                          >
                            {paymentConfig?.braintreeConfigured
                              ? paymentConfig.mode === 'live'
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
                        Pay at the shop has been removed. Studio pick-up orders must be paid online via PayPal / Braintree before collection.
                      </p>
                    )}

                    {paymentChoice === 'PAYPAL_BRAINTREE' && (
                      <div className="mt-2.5 flex flex-col gap-2">
                        {fulfillmentType === 'DELIVERY' && (
                          <div className="border border-[#101010]/25 bg-[#E8E7E0] px-3 py-2 font-body text-[11px] leading-[1.4] text-[#101010]">
                            PayPal Braintree bills ONLY garments ({formatCurrency(totals.total)}). Your{' '}
                            {hasPickedMapDistance
                              ? `${formatCurrency(totals.driverDeliveryFee)} `
                              : `${formatCurrency(DELIVERY_BASE_FEE)}+ `}
                            courier delivery fee stays separate and is paid to the driver on arrival.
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
                              {fulfillmentType === 'PICKUP'
                                ? 'Studio pick-up orders require online payment via PayPal / Braintree. Add BRAINTREE_MERCHANT_ID, BRAINTREE_PUBLIC_KEY, and BRAINTREE_PRIVATE_KEY in AI Studio Secrets, or switch to Delivery to pay on arrival.'
                                : 'Server client-token, transaction sale, and webhook routes are ready. Add BRAINTREE_MERCHANT_ID, BRAINTREE_PUBLIC_KEY, and BRAINTREE_PRIVATE_KEY in AI Studio Secrets to accept PayPal & cards, or switch to Pay on Arrival now.'}
                            </p>
                            <button
                              type="button"
                              onClick={() => {
                                if (fulfillmentType === 'PICKUP') {
                                  setFulfillmentType('DELIVERY');
                                  setPaymentChoice('PAY_ON_ARRIVAL');
                                  setCheckoutError(null);
                                } else {
                                  handleSelectPaymentChoice('PAY_ON_ARRIVAL');
                                }
                              }}
                              className="self-start bg-[#101010] hover:bg-[#262626] text-[#C1FF00] px-3 py-1.5 font-body text-[10px] tracking-[0.04em] cursor-pointer"
                            >
                              {fulfillmentType === 'PICKUP'
                                ? 'SWITCH TO DELIVERY (PAY DRIVER)'
                                : 'SWITCH TO PAY ON ARRIVAL'}
                            </button>
                          </div>
                        ) : (
                          <BraintreeDropInPanel
                            clientToken={braintreeClientToken}
                            loadingToken={loadingBraintreeToken}
                            tokenError={braintreeTokenError}
                            amountUsd={totals.total}
                            paymentMode={paymentConfig?.mode}
                            onInstanceChange={handleBraintreeInstanceChange}
                            onRequestableChange={setBraintreeRequestable}
                            onPaypalReadyChange={setBraintreePaypalReady}
                            onRetryToken={() =>
                              setBraintreeTokenRefreshKey((k) => k + 1)
                            }
                          />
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
                        onChange={(e) =>
                          handleFieldChange('fullName', e.target.value)
                        }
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
                        onChange={(e) =>
                          handleFieldChange('email', e.target.value)
                        }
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
                          CONTACT PHONE (FOR DELIVERY DRIVER)
                        </label>
                        <input
                          id="checkout-phone"
                          type="tel"
                          maxLength={32}
                          value={form.phone ?? ''}
                          onChange={(e) =>
                            handleFieldChange('phone', e.target.value)
                          }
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
                            No shipping fee. Settle {formatCurrency(totals.total)} via PayPal / Braintree now, then show your generated verification code at the {activeShop.city} studio counter to collect your garments.
                          </p>
                        </div>
                      </div>
                    ) : (
                      <>
                        <DeliveryMapboxPicker
                          activeShop={activeShop}
                          selectedCoordinates={selectedMapPoint}
                          currentDistanceKm={parsedDistanceKm}
                          onSelectLocation={handleMapboxLocationSelect}
                          onSwitchToPickup={() =>
                            handleSelectFulfillment('PICKUP')
                          }
                        />

                        <div>
                          <label
                            htmlFor="checkout-address"
                            className="block font-body text-[12px] tracking-[0.03em] text-[#101010] mb-1.5"
                          >
                            DELIVERY STREET ADDRESS
                          </label>
                          <input
                            id="checkout-address"
                            type="text"
                            value={form.address}
                            onChange={(e) =>
                              handleFieldChange('address', e.target.value)
                            }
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
                              onChange={(e) =>
                                handleFieldChange('city', e.target.value)
                              }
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
                              onChange={(e) =>
                                handleFieldChange('postalCode', e.target.value)
                              }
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
                              handleFieldChange('deliveryNote', e.target.value)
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
                              {formatCurrency(DELIVERY_BASE_FEE)} START +{' '}
                              {formatCurrency(DELIVERY_PER_KM_RATE)}/KM
                            </span>
                          </div>
                          {hasPickedMapDistance ? (
                            <div className="flex items-center justify-between gap-2 pt-0.5">
                              <span className="font-body text-[13px] font-medium text-[#101010] tabular-nums">
                                {totals.deliveryDistanceKm} KM
                                {selectedMapLabel ? ` · ${selectedMapLabel}` : ''}
                              </span>
                              <span className="bg-[#101010] text-[#C1FF00] px-2 py-0.5 font-body text-[11px] font-semibold tabular-nums shrink-0">
                                {formatCurrency(totals.driverDeliveryFee)} DRIVER
                              </span>
                            </div>
                          ) : (
                            <p className="font-body text-[12px] text-[#101010]/75">
                              Pick your drop-off point on the map above to calculate km &amp; driver fee.
                            </p>
                          )}
                          {errors.distanceKm && (
                            <p className="mt-0.5 font-body text-[12px] text-[#B91C1C]">
                              {errors.distanceKm}
                            </p>
                          )}
                        </div>

                        <p className="font-body text-[12px] leading-[1.45] text-[#101010]/80 bg-[#E8E7E0] border border-[#101010]/15 px-3.5 py-2.5">
                          {hasPickedMapDistance
                            ? `Goods total: ${formatCurrency(totals.total)}. Delivery fee is ${formatCurrency(totals.driverDeliveryFee)} (${formatCurrency(DELIVERY_BASE_FEE)} starting fee + ${totals.deliveryDistanceKm} km × ${formatCurrency(DELIVERY_PER_KM_RATE)}/km), paid directly by you to the delivery driver on arrival (not charged by Bernos).`
                            : `Goods total: ${formatCurrency(totals.total)}. Pick your delivery location on the map above to calculate your driver fee (${formatCurrency(DELIVERY_BASE_FEE)} starting fee + ${formatCurrency(DELIVERY_PER_KM_RATE)}/km, paid directly to driver at arrival).`}
                        </p>
                      </>
                    )}
                  </div>
                </div>

                <div className="border-t border-[#101010]/15 bg-[#F1F0EA] px-5 sm:px-6 py-5 flex flex-col gap-3 shrink-0">
                  {totals.bundleDiscount > 0 && (
                    <div className="flex justify-between text-[13px] text-[#101010]">
                      <span className="text-[#101010]/75">
                        FIT BUNDLE SAVINGS
                      </span>
                      <span className="tabular-nums font-bold">
                        -{formatCurrency(totals.bundleDiscount)}
                      </span>
                    </div>
                  )}
                  <div className="flex justify-between text-[13px] text-[#101010]/75">
                    <span>
                      {fulfillmentType === 'PICKUP'
                        ? 'STUDIO PICK UP'
                        : hasPickedMapDistance
                          ? `DRIVER FEE (${formatCurrency(DELIVERY_BASE_FEE)} + ${formatCurrency(DELIVERY_PER_KM_RATE)}/KM × ${totals.deliveryDistanceKm} KM)`
                          : `DRIVER FEE (${formatCurrency(DELIVERY_BASE_FEE)} START + ${formatCurrency(DELIVERY_PER_KM_RATE)}/KM)`}
                    </span>
                    <span className="tabular-nums font-medium text-[#101010]">
                      {fulfillmentType === 'PICKUP'
                        ? 'FREE PICK UP'
                        : hasPickedMapDistance
                          ? `${formatCurrency(totals.driverDeliveryFee)} TO DRIVER`
                          : 'PICK ON MAP ($5+)'}
                    </span>
                  </div>
                  <div className="flex justify-between font-display font-black text-[16px] tracking-[-0.02em] text-[#101010] pt-1.5 border-t border-[#101010]/15">
                    <span>
                      {paymentChoice === 'PAYPAL_BRAINTREE'
                        ? fulfillmentType === 'PICKUP'
                          ? 'GOODS DUE VIA BRAINTREE'
                          : 'GOODS DUE VIA BRAINTREE (TO BERNOS)'
                        : fulfillmentType === 'PICKUP'
                          ? 'DUE AT PICK UP'
                          : 'GOODS TOTAL (TO BERNOS)'}
                    </span>
                    <span className="tabular-nums">
                      {formatCurrency(totals.total)}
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
                          onClick={handleRemoveBlockedItems}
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
                      (paymentChoice === 'PAYPAL_BRAINTREE' &&
                        (loadingPaymentConfig ||
                          !paymentConfig?.braintreeConfigured ||
                          loadingBraintreeToken ||
                          !braintreeClientToken))
                    }
                    className="w-full bg-[#C1FF00] hover:bg-[#d2ff47] active:bg-[#b2eb00] disabled:bg-[#D8D7D2] disabled:text-[#101010]/50 text-[#101010] py-4 px-4 sm:px-6 font-body text-[12px] sm:text-[13px] tracking-[0.03em] text-center transition-colors cursor-pointer disabled:cursor-not-allowed"
                  >
                    {submittingOrder
                      ? paymentChoice === 'PAYPAL_BRAINTREE'
                        ? 'SETTLING PAYPAL BRAINTREE PAYMENT...'
                        : 'GENERATING CODE & RECORDING...'
                      : !stockValidation.isValid
                        ? 'CHECKOUT BLOCKED BY STOCK'
                        : isOutOfDeliveryZone
                          ? `OUTSIDE ${MAX_COURIER_DELIVERY_RADIUS_KM} KM ZONE — MOVE PIN OR PICK UP`
                          : paymentChoice === 'PAYPAL_BRAINTREE'
                            ? loadingPaymentConfig
                              ? 'CHECKING BRAINTREE STATUS...'
                              : !paymentConfig?.braintreeConfigured
                                ? fulfillmentType === 'PICKUP'
                                  ? 'ADD BRAINTREE KEYS OR SWITCH TO DELIVERY'
                                  : 'ADD BRAINTREE KEYS OR PICK PAY ON ARRIVAL'
                                : loadingBraintreeToken || !braintreeClientToken
                                  ? 'LOADING PAYPAL & CARD WIDGET...'
                                  : !braintreeRequestable
                                    ? braintreePaypalReady
                                      ? `SELECT PAYPAL OR CARD TO PAY ${formatCurrency(totals.total)}`
                                      : `COMPLETE CARD DETAILS TO PAY ${formatCurrency(totals.total)}`
                                    : fulfillmentType === 'PICKUP'
                                      ? `PAY ${formatCurrency(totals.total)} WITH PAYPAL / BRAINTREE`
                                      : hasPickedMapDistance
                                        ? `PAY ${formatCurrency(totals.total)} VIA BRAINTREE (+ ${formatCurrency(totals.driverDeliveryFee)} DRIVER)`
                                        : `PAY ${formatCurrency(totals.total)} VIA BRAINTREE`
                            : !isVerifiedMember
                              ? `PLACE GUEST ORDER (${formatCurrency(totals.total)})`
                              : fulfillmentType === 'PICKUP'
                                ? `CONFIRM PICK UP (PAY ${formatCurrency(totals.total)} AT ARRIVAL)`
                                : hasPickedMapDistance
                                  ? `CONFIRM DELIVERY (GOODS ${formatCurrency(totals.total)} + ${formatCurrency(totals.driverDeliveryFee)} DRIVER)`
                                  : `CONFIRM DELIVERY (GOODS ${formatCurrency(totals.total)})`}
                  </button>
                </div>
              </form>
            ) : (
              <>
                <div className="flex-1 overflow-y-auto min-h-0 flex flex-col">
                  <div className="px-5 sm:px-6 py-3.5 border-b border-[#101010]/15 bg-[#E7E6DF] shrink-0 flex flex-col gap-3">
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        aria-pressed={fulfillmentType === 'PICKUP'}
                        onClick={() => handleSelectFulfillment('PICKUP')}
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
                        onClick={() => handleSelectFulfillment('DELIVERY')}
                        className={`inline-flex items-center justify-center gap-1.5 border py-2 px-2.5 font-body text-[11px] tracking-[0.03em] transition-colors cursor-pointer ${
                          fulfillmentType === 'DELIVERY'
                            ? 'border-[#101010] bg-[#101010] text-[#C1FF00]'
                            : 'border-[#101010]/25 bg-white text-[#101010] hover:border-[#101010]'
                        }`}
                      >
                        <Truck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        <span>DELIVERY ({formatCurrency(DELIVERY_BASE_FEE)} + {formatCurrency(DELIVERY_PER_KM_RATE)}/KM)</span>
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
                            DRIVER RATE: {formatCurrency(DELIVERY_BASE_FEE)} START +{' '}
                            {formatCurrency(DELIVERY_PER_KM_RATE)}/KM
                          </span>
                          <span className="bg-[#101010] text-[#C1FF00] px-1.5 py-0.5 text-[10px] font-semibold tabular-nums shrink-0">
                            {hasPickedMapDistance
                              ? `${formatCurrency(totals.driverDeliveryFee)} TO DRIVER`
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
                            onClick={() => setShowBagMap((prev) => !prev)}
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
                            <DeliveryMapboxPicker
                              compact
                              activeShop={activeShop}
                              selectedCoordinates={selectedMapPoint}
                              currentDistanceKm={parsedDistanceKm}
                              onSelectLocation={handleMapboxLocationSelect}
                              onSwitchToPickup={() =>
                                handleSelectFulfillment('PICKUP')
                              }
                            />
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
                      });
                      const availableStock = bagEligibility.availableStock;
                      const productBagQty = bagEligibility.inBagQuantity;
                      const isItemSoldOut = availableStock <= 0;
                      const isExclusiveLocked = Boolean(
                        product.isExclusive && !hasExclusiveAccess
                      );
                      const isOverStock =
                        !isItemSoldOut && productBagQty > availableStock;
                      const canIncrement = bagEligibility.allowed;

                      return (
                        <div
                          key={`${product.id}-${entry.size}-${entry.bundleId ?? 'single'}`}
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
                            <img
                              src={product.image}
                              alt={product.alt}
                              referrerPolicy="no-referrer"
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
                                {formatCurrency(lineTotal)}
                              </span>
                            </div>

                            <p className="font-body text-[12px] tracking-[0.03em] text-[#101010]/70">
                              {product.sku} · SIZE {entry.size} ·{' '}
                              {product.price} EA
                              {bundleDiscountRate > 0
                                ? ` · FIT BUNDLE (${Math.round(bundleDiscountRate * 100)}% OFF)`
                                : ''}
                            </p>

                            {isExclusiveLocked ? (
                              <p className="font-body text-[11px] tracking-[0.03em] text-[#991b1b] bg-[#fee2e2] px-2 py-1 self-start">
                                TOP CUSTOMERS ONLY — REMOVE TO CHECKOUT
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
                                      entry.bundleId
                                    )
                                  }
                                  aria-label={`Decrease quantity of ${product.name} size ${entry.size}`}
                                  className="w-8 h-8 flex items-center justify-center text-[#101010] hover:bg-[#101010] hover:text-[#C1FF00] transition-colors cursor-pointer"
                                >
                                  <Minus className="w-3.5 h-3.5" />
                                </button>
                                <span
                                  aria-label={`Quantity of ${product.name} size ${entry.size}`}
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
                                      entry.bundleId
                                    )
                                  }
                                  aria-label={`Increase quantity of ${product.name} size ${entry.size}`}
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
                                    entry.bundleId
                                  )
                                }
                                aria-label={`Remove ${product.name} size ${entry.size} from bag`}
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
                      {totals.itemCount} PIECE{totals.itemCount === 1 ? '' : 'S'}{' '}
                      SELECTED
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
                      <span className="tabular-nums">
                        {formatCurrency(totals.subtotal)}
                      </span>
                    </div>
                    {totals.bundleDiscount > 0 && (
                      <div className="flex justify-between bg-[#101010] text-[#C1FF00] px-2.5 py-1.5 text-[12px] tracking-[0.03em]">
                        <span>
                          FIT BUNDLE SAVINGS (
                          {totals.activeBundleRates.map((r) => `${r}%`).join(' + ')}{' '}
                          OFF)
                        </span>
                        <span className="tabular-nums font-bold">
                          -{formatCurrency(totals.bundleDiscount)}
                        </span>
                      </div>
                    )}
                    <div className="flex justify-between">
                      <span className="text-[#101010]/75">
                        {fulfillmentType === 'PICKUP'
                          ? 'STUDIO PICK UP'
                          : hasPickedMapDistance
                            ? `DRIVER FEE (${formatCurrency(DELIVERY_BASE_FEE)} + ${formatCurrency(DELIVERY_PER_KM_RATE)}/KM × ${totals.deliveryDistanceKm} KM)`
                            : `DRIVER FEE (${formatCurrency(DELIVERY_BASE_FEE)} + ${formatCurrency(DELIVERY_PER_KM_RATE)}/KM)`}
                      </span>
                      <span className="tabular-nums font-medium text-[#101010]">
                        {fulfillmentType === 'PICKUP'
                          ? 'FREE'
                          : hasPickedMapDistance
                            ? `${formatCurrency(totals.driverDeliveryFee)} TO DRIVER`
                            : 'PICK ON MAP ($5+)'}
                      </span>
                    </div>
                    <div className="flex justify-between font-display font-black text-[18px] tracking-[-0.02em] pt-2 border-t border-[#101010]/15">
                      <span>
                        {fulfillmentType === 'PICKUP'
                          ? 'PICK UP TOTAL (PREPAID)'
                          : 'GOODS TOTAL'}
                      </span>
                      <span className="tabular-nums">
                        {formatCurrency(totals.total)}
                      </span>
                    </div>
                    {fulfillmentType === 'DELIVERY' && (
                      <p className="font-body text-[11px] leading-[1.4] text-[#101010]/70">
                        {hasPickedMapDistance
                          ? `Driver fee (${formatCurrency(totals.driverDeliveryFee)}) is paid directly to the delivery driver on arrival (combined arrival payment: ${formatCurrency(totals.totalWithDriverFee)}).`
                          : 'Pick your delivery location on the map to calculate the exact driver fee ($5 starting fee + $0.50 per km), paid directly to driver at arrival.'}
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
                          onClick={handleRemoveBlockedItems}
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
                    onClick={() => {
                      if (!stockValidation.isValid) return;
                      setCheckoutError(null);
                      setStep('checkout');
                    }}
                    className="mt-1 w-full bg-[#C1FF00] hover:bg-[#d2ff47] active:bg-[#b2eb00] disabled:bg-[#D8D7D2] disabled:text-[#101010]/50 text-[#101010] py-4 px-6 font-body text-[14px] tracking-[0.03em] transition-colors cursor-pointer disabled:cursor-not-allowed whitespace-nowrap"
                  >
                    {!stockValidation.isValid
                      ? stockValidation.exclusiveLockedProductIds.size > 0
                        ? 'REMOVE RESTRICTED ITEM TO CHECKOUT'
                        : 'REMOVE SOLD OUT TO CHECKOUT'
                      : `PROCEED TO CHECKOUT — ${formatCurrency(totals.total)}`}
                  </button>
                </div>
              </>
            )}
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
