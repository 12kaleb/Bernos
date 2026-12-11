import { useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { Heart } from 'lucide-react';
import { MotionConfig } from 'motion/react';
import { Navbar } from './components/Navbar';
import { HeroSection } from './components/HeroSection';
import { StatementBanner } from './components/StatementBanner';
import { DropSection } from './components/DropSection';
import { BestSellersSection } from './components/BestSellersSection';
import { LookbookSection } from './components/LookbookSection';
import { FitBuilderSection } from './components/FitBuilderSection';
import { StorySection } from './components/StorySection';
import { Footer } from './components/Footer';
import { ExploreClothesModal } from './components/ExploreClothesModal';
import { ProductDetailsModal } from './components/ProductDetailsModal';
import { CartDrawer } from './components/CartDrawer';
import { PrivacyPolicyModal } from './components/PrivacyPolicyModal';
import { BagToast, type BagToastItem } from './components/BagToast';
import { FlyToBagLayer, type ActiveFlyItem } from './components/FlyToBagLayer';
import {
  AccountAuthModal,
  type AccountModalTab,
} from './components/AccountAuthModal';
import { AdminClothModal } from './components/AdminClothModal';
import { OrderTrackingModal } from './components/OrderTrackingModal';
import { TeamInviteAcceptModal } from './components/TeamInviteAcceptModal';
import { auth } from './firebase';
import { DEFAULT_USD_TO_ETB_RATE } from '../shared/money';
import type { DisplayCurrency } from '../shared/types';
import { useProductRouting } from './hooks/useProductRouting';
import {
  ALL_CLOTHES,
  FIT_PRESETS,
  LOOKBOOK_SECTION,
  type FitPreset,
  type LookbookEntry,
  type ModelGender,
  type ProductItem,
} from './data/collection';
import {
  DEFAULT_SHOP_LOCATION,
  DEFAULT_SHOP_LOCATIONS,
  resolveActiveShop,
  type ShopLocation,
} from './data/shops';
import { isVerifiedFirebaseUser } from './utils/authVerification';
import {
  addTeamMemberOnBackend,
  cancelOrderOnBackend,
  deleteCustomShopOnBackend,
  fetchBackendSession,
  fetchLookbookFramesFromBackend,
  fetchMyOrdersFromBackend,
  fetchPaymentConfig,
  fetchShopLocationsFromBackend,
  lookupOrderByCodeOnBackend,
  removeTeamMemberOnBackend,
  restoreDefaultShopsOnBackend,
  saveCustomShopOnBackend,
  selectActiveShopOnBackend,
  updateBackendOrderStatus,
  updateTeamMemberOnBackend,
  type BackendLookbookFrame,
  type BackendOrderRecord,
  type BackendSessionInfo,
} from './utils/backendApi';
import {
  addFitBundleToBag,
  addItemToBag,
  calculateFitBundleQuote,
  formatCurrency,
  getBagCount,
  getDetailedBagItems,
  removeBagItem,
  updateBagItemQuantity,
  type BagEntry,
  type FitSelectionMap,
} from './utils/catalog';
import { ensureUserProfile } from './utils/firebaseSavedFits';
import {
  isAdminEmail,
  isAuthorizedAdmin,
  mergeCatalogProducts,
  type ClothDocumentUpdatePayload,
  type ClothDocumentWritePayload,
  type RemoteProductItem,
} from './utils/adminCatalog';
import {
  checkUserAdminRecord,
  createRemoteCloth,
  createRemoteStyledFit,
  deleteRemoteCloth,
  deleteRemoteStyledFit,
  subscribeToRemoteClothes,
  subscribeToRemoteStyledFits,
  updateRemoteCloth,
  updateRemoteStyledFit,
} from './utils/firebaseCatalog';
import {
  fitPresetToSelectionMap,
  mergeStyledFits,
  type RemoteFitPreset,
  type StyledFitUpdatePayload,
  type StyledFitWritePayload,
} from './utils/styledFits';
import {
  canAddFitBundleToBag,
  canAddProductToBag,
  getEffectiveProductLikes,
  getEffectiveProductStock,
  normalizeBranchId,
  resolveBranchShortLabel,
  type OrderRecordSummary,
  type OrderStatus,
  type ProductStatsRecord,
  type TeamMemberRecord,
  type TeamMemberRole,
  type TeamMemberStatus,
  type TeamMemberWritePayload,
} from './utils/adminOperations';
import {
  evaluateTopCustomerEligibility,
  type CustomerStatsRecord,
  type ExclusiveWaitlistEntry,
  type WaitlistPreferredCategory,
  type WaitlistStatus,
} from './utils/exclusiveWaitlist';
import {
  cancelAndRestockOrderRemote,
  checkOwnTeamMembership,
  deleteTeamMemberRemote,
  inviteAllWaitingTopCustomersRemote,
  joinExclusiveWaitlistRemote,
  leaveExclusiveWaitlistRemote,
  lookupOrderByVerificationCodeRemote,
  recordCheckoutOrderRemote,
  subscribeToExclusiveWaitlistAdmin,
  subscribeToOrders,
  subscribeToOwnCustomerStats,
  subscribeToOwnWaitlistEntry,
  subscribeToProductStats,
  subscribeToTeamRoster,
  subscribeToUserOrders,
  subscribeToUserProductLikes,
  toggleProductLikeRemote,
  updateOrderStatusRemote,
  updateProductSizeStockRemote,
  updateProductStockRemote,
  updateTeamMemberRemote,
  updateWaitlistMemberStatusRemote,
  upsertTeamMemberRemote,
} from './utils/firebaseTeamStats';
import {
  getActiveSectionId,
  scrollToSection,
  type ActiveSection,
} from './utils/navigation';
import {
  computeFlyArcKeyframes,
  findVisibleBagTargetElement,
  toFlyRect,
  type FlyOriginPayload,
  type FlyTargetScope,
} from './utils/flyToBag';
import { extractInviteTokenFromSearch } from './utils/passwordPolicy';

const BAG_STORAGE_KEY = 'bernos_shopping_bag_v1';
const GUEST_LIKES_STORAGE_KEY = 'bernos_guest_likes_v1';
const DISPLAY_CURRENCY_STORAGE_KEY = 'bernos_display_currency_v1';

const INITIAL_FIT_SELECTIONS: FitSelectionMap = {
  OUTERWEAR: { productId: 'signature-hoodie', size: 'L' },
  TOPS: { productId: 'everyday-tee', size: 'M' },
  BOTTOMS: { productId: 'utility-cargo', size: '32' },
};

function loadInitialDisplayCurrency(): DisplayCurrency {
  if (typeof window === 'undefined') return 'USD';
  try {
    return window.localStorage.getItem(DISPLAY_CURRENCY_STORAGE_KEY) === 'ETB'
      ? 'ETB'
      : 'USD';
  } catch {
    return 'USD';
  }
}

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
      .map((entry) =>
        entry.bundleId
          ? {
              productId: entry.productId,
              size: entry.size,
              quantity: entry.quantity,
              bundleId: entry.bundleId,
            }
          : {
              productId: entry.productId,
              size: entry.size,
              quantity: entry.quantity,
            }
      );
  } catch {
    return [];
  }
}

function loadInitialGuestLikes(): Set<string> {
  if (typeof window === 'undefined') return new Set();
  try {
    const raw = window.localStorage.getItem(GUEST_LIKES_STORAGE_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(
      parsed.filter((item): item is string => typeof item === 'string' && item.length > 0)
    );
  } catch {
    return new Set();
  }
}

export default function App() {
  const [isExploreOpen, setIsExploreOpen] = useState(false);
  const [isCartOpen, setIsCartOpen] = useState(false);
  const [isAuthOpen, setIsAuthOpen] = useState(false);
  const [authModalTab, setAuthModalTab] = useState<AccountModalTab>('OVERVIEW');
  const [isTrackOrderOpen, setIsTrackOrderOpen] = useState(false);
  const [trackOrderPrefill, setTrackOrderPrefill] = useState<{
    orderNumber: string;
    verificationCode: string;
  }>({ orderNumber: '', verificationCode: '' });
  const [pendingInviteToken, setPendingInviteToken] = useState<string | null>(() =>
    typeof window !== 'undefined'
      ? extractInviteTokenFromSearch(window.location.search)
      : null
  );
  const [isAdminOpen, setIsAdminOpen] = useState(false);
  const [isPrivacyOpen, setIsPrivacyOpen] = useState(false);
  const [displayCurrency, setDisplayCurrency] = useState<DisplayCurrency>(
    loadInitialDisplayCurrency
  );
  const [usdToEtbRate, setUsdToEtbRate] = useState<number>(
    DEFAULT_USD_TO_ETB_RATE
  );
  const [selectedProduct, setSelectedProduct] = useState<ProductItem | null>(
    null
  );
  const [bag, setBag] = useState<BagEntry[]>(loadInitialBag);
  const [activeSection, setActiveSection] = useState<ActiveSection>('top');
  const [fitGender, setFitGender] = useState<ModelGender>('MEN');
  const [fitSelections, setFitSelections] = useState<FitSelectionMap>(
    INITIAL_FIT_SELECTIONS
  );
  const [remoteClothes, setRemoteClothes] = useState<RemoteProductItem[]>([]);
  const allClothes = useMemo(
    () => mergeCatalogProducts(ALL_CLOTHES, remoteClothes),
    [remoteClothes]
  );
  const [remoteStyledFits, setRemoteStyledFits] = useState<RemoteFitPreset[]>(
    []
  );
  const allStyledFits = useMemo(
    () => mergeStyledFits(FIT_PRESETS, remoteStyledFits),
    [remoteStyledFits]
  );

  const [backendLookbook, setBackendLookbook] = useState<{
    frames: BackendLookbookFrame[];
    deletedDefaultIds: string[];
  }>({ frames: [], deletedDefaultIds: [] });

  const [shopLocations, setShopLocations] = useState<ShopLocation[]>(
    DEFAULT_SHOP_LOCATIONS
  );
  const [activeShopId, setActiveShopId] = useState<string>(
    DEFAULT_SHOP_LOCATION.id
  );
  const [deletedDefaultShopIds, setDeletedDefaultShopIds] = useState<string[]>([]);
  const [shopsLoaded, setShopsLoaded] = useState(false);
  const activeShop = useMemo(
    () => resolveActiveShop(shopLocations, activeShopId),
    [shopLocations, activeShopId]
  );

  const activeLookbookEntries = useMemo<LookbookEntry[]>(() => {
    const deletedSet = new Set(backendLookbook.deletedDefaultIds);
    const frameById = new Map(backendLookbook.frames.map((f) => [f.id, f]));
    const defaultsRemaining = LOOKBOOK_SECTION.looks
      .filter((def) => !deletedSet.has(def.id))
      .map((def) => frameById.get(def.id) ?? def);
    const extraFrames = backendLookbook.frames.filter(
      (f) => !LOOKBOOK_SECTION.looks.some((def) => def.id === f.id)
    );
    return [...extraFrames, ...defaultsRemaining];
  }, [backendLookbook]);

  const [authUser, setAuthUser] = useState<User | null>(null);
  const [authRevision, setAuthRevision] = useState(0);
  const [authReady, setAuthReady] = useState(false);
  const [profileReadyUid, setProfileReadyUid] = useState<string | null>(null);
  const [hasAdminRecord, setHasAdminRecord] = useState(false);
  const [teamMembership, setTeamMembership] = useState<TeamMemberRecord | null>(
    null
  );
  const [teamMembers, setTeamMembers] = useState<TeamMemberRecord[]>([]);
  const [orders, setOrders] = useState<OrderRecordSummary[]>([]);
  const [userOrders, setUserOrders] = useState<OrderRecordSummary[]>([]);
  const [backendMyOrders, setBackendMyOrders] = useState<BackendOrderRecord[]>(
    []
  );
  const [customerStats, setCustomerStats] = useState<CustomerStatsRecord | null>(
    null
  );
  const [waitlistEntry, setWaitlistEntry] =
    useState<ExclusiveWaitlistEntry | null>(null);
  const [waitlistEntries, setWaitlistEntries] = useState<
    ExclusiveWaitlistEntry[]
  >([]);
  const [statsMap, setStatsMap] = useState<Record<string, ProductStatsRecord>>(
    {}
  );
  const [guestLikedIds, setGuestLikedIds] = useState<Set<string>>(
    loadInitialGuestLikes
  );
  const [remoteLikedIds, setRemoteLikedIds] = useState<Set<string>>(
    () => new Set()
  );

  const syncedLikesUidRef = useRef<string | null>(null);
  const lookedUpOrdersRef = useRef<Map<string, OrderRecordSummary>>(new Map());
  const guestLikedIdsRef = useRef(guestLikedIds);
  guestLikedIdsRef.current = guestLikedIds;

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

  const [backendSession, setBackendSession] =
    useState<BackendSessionInfo | null>(null);

  const isVerifiedMember = useMemo(
    () => isVerifiedFirebaseUser(authUser),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [authUser, authRevision]
  );

  const isRootAdmin = Boolean(
    backendSession?.user?.isRootAdmin || isAdminEmail(authUser?.email)
  );
  const isAdminManager = Boolean(
    backendSession?.user?.isAdminManager ||
      isAuthorizedAdmin(authUser, hasAdminRecord) ||
      (teamMembership?.status === 'ACTIVE' && teamMembership.role === 'ADMIN')
  );
  const isTeamAuthorized = Boolean(
    backendSession?.user?.isTeamAuthorized ||
      isAdminManager ||
      teamMembership?.status === 'ACTIVE'
  );
  const callerBranchId = isRootAdmin
    ? 'ALL'
    : normalizeBranchId(
        backendSession?.user?.branchId || teamMembership?.branchId
      );
  const callerBranchName = isRootAdmin
    ? 'ALL BRANCHES'
    : backendSession?.user?.branchName ||
      teamMembership?.branchName ||
      resolveBranchShortLabel(callerBranchId, shopLocations);

  const mergedUserOrders = useMemo<OrderRecordSummary[]>(() => {
    const backendByOrderNo = new Map(
      backendMyOrders.map((b) => [b.orderNumber, b])
    );
    const seenOrderNumbers = new Set<string>();
    const combined: OrderRecordSummary[] = userOrders.map((order) => {
      seenOrderNumbers.add(order.orderNumber);
      const backendMatch = backendByOrderNo.get(order.orderNumber);
      if (!backendMatch) return order;
      const effectiveStatus =
        backendMatch.status === 'CANCELLED' ||
        order.status === 'CONFIRMED' ||
        backendMatch.updatedAtMs > (order.createdAtMs ?? 0)
          ? backendMatch.status
          : order.status;
      return {
        ...order,
        status: effectiveStatus,
        paymentStatus: backendMatch.paymentStatus ?? order.paymentStatus,
        braintreeTransactionId:
          backendMatch.braintreeTransactionId ?? order.braintreeTransactionId,
        branchId: backendMatch.branchId ?? order.branchId,
        branchName: backendMatch.branchName ?? order.branchName,
        customerPhone: order.customerPhone || backendMatch.customerPhone,
        deliveryNote: order.deliveryNote || backendMatch.deliveryNote,
      };
    });

    for (const bOrder of backendMyOrders) {
      if (seenOrderNumbers.has(bOrder.orderNumber)) continue;
      combined.push({
        id: bOrder.id,
        orderNumber: bOrder.orderNumber,
        buyerUid: bOrder.buyerUid,
        customerName: bOrder.customerName,
        email: bOrder.email,
        customerPhone: bOrder.customerPhone,
        shippingAddress: bOrder.shippingAddress,
        deliveryNote: bOrder.deliveryNote,
        fulfillmentType: bOrder.fulfillmentType,
        paymentMethod: bOrder.paymentMethod,
        paymentStatus: bOrder.paymentStatus,
        braintreeTransactionId: bOrder.braintreeTransactionId,
        branchId: bOrder.branchId,
        branchName: bOrder.branchName,
        verificationCode: bOrder.verificationCode,
        itemCount: bOrder.itemCount,
        subtotal: bOrder.subtotal,
        bundleDiscount: bOrder.bundleDiscount,
        shipping: bOrder.shipping,
        deliveryDistanceKm: bOrder.deliveryDistanceKm,
        driverDeliveryFee: bOrder.driverDeliveryFee,
        deliveryCoordinates: bOrder.deliveryCoordinates,
        total: bOrder.total,
        items: bOrder.items,
        status: bOrder.status,
        createdAtMs: bOrder.createdAtMs,
      });
    }

    combined.sort((a, b) => (b.createdAtMs ?? 0) - (a.createdAtMs ?? 0));
    return combined;
  }, [userOrders, backendMyOrders]);

  const topCustomerEval = useMemo(
    () => evaluateTopCustomerEligibility(mergedUserOrders, customerStats),
    [mergedUserOrders, customerStats]
  );
  const hasExclusiveAccess = topCustomerEval.isEligible || isTeamAuthorized;
  const exclusiveClothesCount = useMemo(
    () => allClothes.filter((item) => item.isExclusive).length,
    [allClothes]
  );

  const refreshLookbookFrames = async () => {
    try {
      const data = await fetchLookbookFramesFromBackend();
      setBackendLookbook(data);
    } catch {
      // Fall back to static default lookbook frames cleanly
    }
  };

  const refreshShopLocations = async () => {
    try {
      const data = await fetchShopLocationsFromBackend();
      if (Array.isArray(data.shops) && data.shops.length > 0) {
        setShopLocations(data.shops);
        setActiveShopId(data.activeShopId);
        setDeletedDefaultShopIds(
          Array.isArray(data.deletedDefaultIds) ? data.deletedDefaultIds : []
        );
      }
    } catch {
      // Fall back to default built-in shop locations cleanly
    } finally {
      setShopsLoaded(true);
    }
  };

  const handleSelectActiveShop = async (shopId: string) => {
    const data = await selectActiveShopOnBackend(shopId);
    setShopLocations(data.shops);
    setActiveShopId(data.activeShopId);
    setDeletedDefaultShopIds(
      Array.isArray(data.deletedDefaultIds) ? data.deletedDefaultIds : []
    );
  };

  const handleSaveCustomShop = async (input: {
    id?: string;
    name: string;
    shortLabel?: string;
    address: string;
    city: string;
    country: string;
    postalCode?: string;
    phoneHint?: string;
    coordinates: { lng: number; lat: number };
    setActive?: boolean;
  }) => {
    const data = await saveCustomShopOnBackend(input);
    setShopLocations(data.shops);
    setActiveShopId(data.activeShopId);
    setDeletedDefaultShopIds(
      Array.isArray(data.deletedDefaultIds) ? data.deletedDefaultIds : []
    );
  };

  const handleDeleteCustomShop = async (shopId: string) => {
    const data = await deleteCustomShopOnBackend(shopId);
    setShopLocations(data.shops);
    setActiveShopId(data.activeShopId);
    setDeletedDefaultShopIds(
      Array.isArray(data.deletedDefaultIds) ? data.deletedDefaultIds : []
    );
  };

  const handleRestoreDefaultShops = async () => {
    const data = await restoreDefaultShopsOnBackend();
    setShopLocations(data.shops);
    setActiveShopId(data.activeShopId);
    setDeletedDefaultShopIds(
      Array.isArray(data.deletedDefaultIds) ? data.deletedDefaultIds : []
    );
  };

  useProductRouting({
    products: allClothes,
    selectedProduct,
    setSelectedProduct,
    isPrivacyOpen,
    setIsPrivacyOpen,
  });

  useEffect(() => {
    try {
      window.localStorage.setItem(
        DISPLAY_CURRENCY_STORAGE_KEY,
        displayCurrency
      );
    } catch {
      // Ignore storage quota errors
    }
  }, [displayCurrency]);

  useEffect(() => {
    void refreshLookbookFrames();
    void refreshShopLocations();
  }, []);

  useEffect(() => {
    let active = true;
    void fetchPaymentConfig(activeShop.id)
      .then((cfg) => {
        if (
          active &&
          typeof cfg.usdToEtbRate === 'number' &&
          Number.isFinite(cfg.usdToEtbRate) &&
          cfg.usdToEtbRate > 0
        ) {
          setUsdToEtbRate(cfg.usdToEtbRate);
        }
      })
      .catch(() => {
        // Keep default USD/ETB rate
      });
    return () => {
      active = false;
    };
  }, [activeShop.id]);

  useEffect(() => {
    const unsubscribe = subscribeToRemoteClothes((items) => {
      setRemoteClothes(items);
    });
    return () => unsubscribe();
  }, []);

  useEffect(() => {
    const unsubscribe = subscribeToRemoteStyledFits((fits) => {
      setRemoteStyledFits(fits);
    });
    return () => unsubscribe();
  }, []);

  useEffect(() => {
    const unsubscribe = subscribeToProductStats((nextStats) => {
      setStatsMap(nextStats);
    });
    return () => unsubscribe();
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        GUEST_LIKES_STORAGE_KEY,
        JSON.stringify(Array.from(guestLikedIds))
      );
    } catch {
      // Ignore storage quota errors cleanly
    }
  }, [guestLikedIds]);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (nextUser) => {
      setAuthUser(nextUser);
      setAuthRevision((n) => n + 1);
      setAuthReady(true);
      if (!nextUser) {
        setBackendSession(null);
        setProfileReadyUid(null);
        setHasAdminRecord(false);
        setTeamMembership(null);
        setTeamMembers([]);
        setOrders([]);
        setUserOrders([]);
        setBackendMyOrders([]);
        setCustomerStats(null);
        setWaitlistEntry(null);
        setWaitlistEntries([]);
        setRemoteLikedIds(new Set());
        syncedLikesUidRef.current = null;
      }
    });
    return () => unsubscribe();
  }, []);

  useEffect(() => {
    if (!authReady || !authUser || !isVerifiedMember) {
      setProfileReadyUid(null);
      return;
    }
    let cancelled = false;
    void ensureUserProfile(authUser)
      .then(() => {
        if (!cancelled) {
          setProfileReadyUid(authUser.uid);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setProfileReadyUid(null);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [authReady, authUser, isVerifiedMember]);

  useEffect(() => {
    if (!authReady || !authUser || !authUser.emailVerified) {
      setHasAdminRecord(false);
      setTeamMembership(null);
      setBackendSession(null);
      return;
    }
    let cancelled = false;
    void Promise.all([
      checkUserAdminRecord(authUser.uid).catch(() => false),
      authUser.email
        ? checkOwnTeamMembership(authUser.email).catch(() => null)
        : Promise.resolve(null),
      fetchBackendSession().catch(() => null),
    ]).then(([exists, membership, sessionInfo]) => {
      if (!cancelled) {
        setHasAdminRecord(exists);
        setTeamMembership(membership);
        setBackendSession(sessionInfo);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [authReady, authUser, authRevision]);

  useEffect(() => {
    if (!authReady || !authUser || !isVerifiedMember) return;
    const uid = authUser.uid;
    const unsubscribe = subscribeToUserProductLikes(uid, (remoteSet) => {
      setRemoteLikedIds(remoteSet);
      if (syncedLikesUidRef.current !== uid) {
        syncedLikesUidRef.current = uid;
        const guestIds = Array.from(guestLikedIdsRef.current);
        const toSync = guestIds.filter((id) => !remoteSet.has(id));
        if (toSync.length > 0) {
          void Promise.all(
            toSync.map((productId) =>
              toggleProductLikeRemote({
                productId,
                userId: uid,
                shouldLike: true,
              })
            )
          ).then(() => {
            setGuestLikedIds((prev) => {
              const next = new Set(prev);
              for (const id of toSync) {
                next.delete(id);
              }
              return next;
            });
          });
        }
      }
    });
    return () => unsubscribe();
  }, [authReady, authUser, isVerifiedMember]);

  useEffect(() => {
    if (
      !authReady ||
      !authUser ||
      !authUser.emailVerified ||
      !authUser.email ||
      !isAdminManager
    ) {
      setTeamMembers([]);
      return;
    }
    const unsubscribe = subscribeToTeamRoster(
      {
        userEmail: authUser.email,
        userUid: authUser.uid,
        branchId: callerBranchId,
        isRootAdmin,
      },
      (members) => setTeamMembers(members)
    );
    return () => unsubscribe();
  }, [authReady, authUser, authRevision, isAdminManager, isRootAdmin, callerBranchId]);

  useEffect(() => {
    if (
      !authReady ||
      !authUser ||
      !authUser.emailVerified ||
      !authUser.email ||
      !isAdminManager
    ) {
      setOrders([]);
      return;
    }
    const unsubscribe = subscribeToOrders(
      {
        userEmail: authUser.email,
        userUid: authUser.uid,
        isRootAdmin,
        isAdminManager,
        branchId: callerBranchId,
      },
      (nextOrders) => setOrders(nextOrders)
    );
    return () => unsubscribe();
  }, [authReady, authUser, authRevision, isAdminManager, isRootAdmin, callerBranchId]);

  useEffect(() => {
    if (!authReady || !authUser || !isVerifiedMember) {
      setUserOrders([]);
      setBackendMyOrders([]);
      return;
    }
    const unsubscribe = subscribeToUserOrders(
      authUser.uid,
      (nextOrders) => setUserOrders(nextOrders),
      () => setUserOrders([])
    );
    let cancelled = false;
    void fetchMyOrdersFromBackend()
      .then((mine) => {
        if (!cancelled) {
          setBackendMyOrders(mine);
        }
      })
      .catch(() => {
        // Offline/backend optional fallback
      });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [authReady, authUser, isVerifiedMember]);

  useEffect(() => {
    if (!authReady || !authUser || !isVerifiedMember) {
      setCustomerStats(null);
      setWaitlistEntry(null);
      return;
    }
    const unsubStats = subscribeToOwnCustomerStats(
      authUser.uid,
      (nextStats) => setCustomerStats(nextStats),
      () => setCustomerStats(null)
    );
    const unsubWaitlist = subscribeToOwnWaitlistEntry(
      authUser.uid,
      (nextEntry) => setWaitlistEntry(nextEntry),
      () => setWaitlistEntry(null)
    );
    return () => {
      unsubStats();
      unsubWaitlist();
    };
  }, [authReady, authUser, isVerifiedMember]);

  useEffect(() => {
    if (
      !authReady ||
      !authUser ||
      !authUser.emailVerified ||
      !authUser.email ||
      !isAdminManager
    ) {
      setWaitlistEntries([]);
      return;
    }
    const unsubscribe = subscribeToExclusiveWaitlistAdmin(
      { userEmail: authUser.email, userUid: authUser.uid },
      (entries) => setWaitlistEntries(entries),
      () => setWaitlistEntries([])
    );
    return () => unsubscribe();
  }, [authReady, authUser, authRevision, isAdminManager]);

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

  useEffect(() => {
    const updateActiveSection = () => {
      const dropEl = document.getElementById('drop');
      const lookbookEl = document.getElementById('lookbook');
      const fitBuilderEl = document.getElementById('fit-builder');
      const storyEl = document.getElementById('story');
      if (!dropEl || !storyEl) return;

      const scrollY = window.scrollY;
      const sections: Array<{
        id: 'drop' | 'lookbook' | 'fit-builder' | 'story';
        top: number;
      }> = [{ id: 'drop', top: dropEl.offsetTop }];
      if (lookbookEl) {
        sections.push({ id: 'lookbook', top: lookbookEl.offsetTop });
      }
      if (fitBuilderEl) {
        sections.push({ id: 'fit-builder', top: fitBuilderEl.offsetTop });
      }
      sections.push({ id: 'story', top: storyEl.offsetTop });
      const next = getActiveSectionId(scrollY, sections);
      setActiveSection(next);
    };

    updateActiveSection();
    window.addEventListener('scroll', updateActiveSection, { passive: true });
    return () => window.removeEventListener('scroll', updateActiveSection);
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
    origin?: FlyOriginPayload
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
      });
      if (!latestCheck.allowed) return prev;
      return addItemToBag(prev, productId, size);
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
      hasExclusiveAccess
    );
    if (!bundleStock.allowed) return;

    const bundleId = `fit-${Date.now()}`;
    setBag((prev) => {
      const latestStock = canAddFitBundleToBag(
        selections,
        allClothes,
        prev,
        statsMap,
        hasExclusiveAccess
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
    bundleId?: string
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
        });
        if (!eligibility.allowed) return prev;
      }
      return updateBagItemQuantity(prev, productId, size, delta, bundleId);
    });
  };

  const handleRemoveItem = (
    productId: string,
    size: string,
    bundleId?: string
  ) => {
    setBag((prev) => removeBagItem(prev, productId, size, bundleId));
  };

  const handleClearBag = () => {
    setBag([]);
  };

  const handleOpenAuthModal = (tab: AccountModalTab = 'OVERVIEW') => {
    setAuthModalTab(tab);
    setIsAuthOpen(true);
  };

  const handleOpenTrackOrder = (
    orderNumber = '',
    verificationCode = ''
  ) => {
    setTrackOrderPrefill({ orderNumber, verificationCode });
    setIsTrackOrderOpen(true);
  };

  const handleRefreshAuthUser = async () => {
    if (!auth.currentUser) return;
    await auth.currentUser.reload();
    setAuthUser(auth.currentUser);
    setAuthRevision((n) => n + 1);
  };

  const handleCreateRemoteCloth = async (payload: ClothDocumentWritePayload) => {
    await createRemoteCloth(payload);
  };

  const handleUpdateRemoteCloth = async (
    clothId: string,
    payload: ClothDocumentUpdatePayload,
    clearSizeStock = false
  ) => {
    await updateRemoteCloth(clothId, payload, clearSizeStock);
  };

  const handleDeleteRemoteCloth = async (clothId: string) => {
    await deleteRemoteCloth(clothId);
    setSelectedProduct((prev) => (prev?.id === clothId ? null : prev));
  };

  const handleCreateRemoteStyledFit = async (
    payload: StyledFitWritePayload
  ) => {
    await createRemoteStyledFit(payload);
  };

  const handleUpdateRemoteStyledFit = async (
    fitId: string,
    payload: StyledFitUpdatePayload,
    clearImage = false
  ) => {
    await updateRemoteStyledFit(fitId, payload, clearImage);
  };

  const handleDeleteRemoteStyledFit = async (fitId: string) => {
    await deleteRemoteStyledFit(fitId);
  };

  const handlePreviewStyledFit = (preset: FitPreset) => {
    setFitSelections(fitPresetToSelectionMap(preset, allClothes));
    setIsAdminOpen(false);
    window.setTimeout(() => {
      scrollToSection('fit-builder');
    }, 60);
  };

  const handleToggleLike = (productId: string) => {
    if (authUser && isVerifiedMember) {
      const currentlyLiked =
        remoteLikedIds.has(productId) || guestLikedIds.has(productId);
      const nextLiked = !currentlyLiked;
      setRemoteLikedIds((prev) => {
        const next = new Set(prev);
        if (nextLiked) {
          next.add(productId);
        } else {
          next.delete(productId);
        }
        return next;
      });
      if (guestLikedIds.has(productId)) {
        setGuestLikedIds((prev) => {
          const next = new Set(prev);
          next.delete(productId);
          return next;
        });
      }
      void toggleProductLikeRemote({
        productId,
        userId: authUser.uid,
        shouldLike: nextLiked,
      });
      return;
    }

    setGuestLikedIds((prev) => {
      const next = new Set(prev);
      if (next.has(productId)) {
        next.delete(productId);
      } else {
        next.add(productId);
      }
      return next;
    });
  };

  const handleUpdateStock = async (product: ProductItem, nextStock: number) => {
    await updateProductStockRemote({
      product,
      nextStock,
      existingStats: statsMap[product.id],
    });
  };

  const handleUpdateSizeStock = async (
    product: ProductItem,
    nextSizeStock: Record<string, number>
  ) => {
    await updateProductSizeStockRemote({
      product,
      nextSizeStock,
    });
  };

  const handleAddTeamMember = async (payload: TeamMemberWritePayload) => {
    await upsertTeamMemberRemote(payload);
    await addTeamMemberOnBackend({
      email: payload.email,
      name: payload.name,
      role: payload.role,
      status: payload.status,
      branchId: payload.branchId,
    }).catch(async () => {
      await updateTeamMemberOnBackend(payload.email, {
        name: payload.name,
        role: payload.role,
        status: payload.status,
        branchId: payload.branchId,
      }).catch(() => undefined);
    });
  };

  const handleUpdateTeamMember = async (
    memberId: string,
    patch: {
      role?: TeamMemberRole;
      status?: TeamMemberStatus;
      branchId?: string;
      branchName?: string;
    }
  ) => {
    const memberEmail = teamMembers.find((m) => m.id === memberId)?.email;
    await updateTeamMemberRemote(memberId, patch);
    if (memberEmail) {
      await updateTeamMemberOnBackend(memberEmail, {
        role: patch.role,
        status: patch.status,
        branchId: patch.branchId,
      }).catch(() => undefined);
    }
  };

  const handleRemoveTeamMember = async (memberId: string) => {
    const memberEmail = teamMembers.find((m) => m.id === memberId)?.email;
    await deleteTeamMemberRemote(memberId);
    if (memberEmail) {
      await removeTeamMemberOnBackend(memberEmail).catch(() => undefined);
    }
  };

  const handleUpdateOrderStatus = async (
    orderId: string,
    status: OrderStatus
  ) => {
    const matchedOrder =
      orders.find((o) => o.id === orderId) ??
      lookedUpOrdersRef.current.get(orderId);
    let firestoreUpdated = false;
    let firestoreError: unknown = null;
    try {
      await updateOrderStatusRemote(orderId, status);
      firestoreUpdated = true;
    } catch (err) {
      firestoreError = err;
    }
    let backendUpdated = false;
    let backendError: unknown = null;
    try {
      await updateBackendOrderStatus(
        matchedOrder?.orderNumber ?? orderId,
        status
      );
      backendUpdated = true;
    } catch (err) {
      backendError = err;
    }
    if (!firestoreUpdated && !backendUpdated) {
      throw (
        firestoreError ??
        backendError ??
        new Error('Could not update order status.')
      );
    }
  };

  const handleAdminCancelOrder = async (order: OrderRecordSummary) => {
    await cancelAndRestockOrderRemote({
      orderId: order.id,
      order,
      products: allClothes,
    });
    await cancelOrderOnBackend(order.orderNumber, 'Cancelled & restocked by studio').catch(
      () => {
        // Order may predate backend sync
      }
    );
  };

  const handleCustomerCancelOrder = async (order: OrderRecordSummary) => {
    await cancelOrderOnBackend(order.orderNumber, 'Cancelled by customer');
    if (isAdminManager) {
      await cancelAndRestockOrderRemote({
        orderId: order.id,
        order,
        products: allClothes,
      }).catch(() => {
        // Ignore if Firestore doc wasn't created for this order
      });
    }
    const mine = await fetchMyOrdersFromBackend().catch(() => null);
    if (mine) {
      setBackendMyOrders(mine);
    }
  };

  const handleLookupOrderByCode = async (
    code: string
  ): Promise<OrderRecordSummary | null> => {
    const remoteMatch = await lookupOrderByVerificationCodeRemote(code).catch(
      () => null
    );
    if (remoteMatch) {
      lookedUpOrdersRef.current.set(remoteMatch.id, remoteMatch);
      return remoteMatch;
    }
    const backendOrder = await lookupOrderByCodeOnBackend(code).catch(() => null);
    if (!backendOrder) {
      return null;
    }
    const mapped: OrderRecordSummary = {
      id: backendOrder.id,
      orderNumber: backendOrder.orderNumber,
      buyerUid: backendOrder.buyerUid,
      customerName: backendOrder.customerName,
      email: backendOrder.email,
      customerPhone: backendOrder.customerPhone,
      shippingAddress: backendOrder.shippingAddress,
      deliveryNote: backendOrder.deliveryNote,
      fulfillmentType: backendOrder.fulfillmentType,
      paymentMethod: backendOrder.paymentMethod,
      paymentStatus: backendOrder.paymentStatus,
      braintreeTransactionId: backendOrder.braintreeTransactionId,
      branchId: backendOrder.branchId,
      branchName: backendOrder.branchName,
      verificationCode: backendOrder.verificationCode,
      itemCount: backendOrder.itemCount,
      subtotal: backendOrder.subtotal,
      bundleDiscount: backendOrder.bundleDiscount,
      shipping: backendOrder.shipping,
      deliveryDistanceKm: backendOrder.deliveryDistanceKm,
      driverDeliveryFee: backendOrder.driverDeliveryFee,
      deliveryCoordinates: backendOrder.deliveryCoordinates,
      total: backendOrder.total,
      items: backendOrder.items,
      status: backendOrder.status,
      createdAtMs: backendOrder.createdAtMs,
    };
    lookedUpOrdersRef.current.set(mapped.id, mapped);
    return mapped;
  };

  const handleOrderRecorded = async (serverOrder: BackendOrderRecord) => {
    if (!authUser || !isVerifiedMember) return;
    if (
      serverOrder.status === 'CONFIRMED' &&
      serverOrder.paymentMethod !== 'CHAPA_TELEBIRR'
    ) {
      const detailedItems = getDetailedBagItems(
        serverOrder.items.map((line) => ({
          productId: line.productId,
          size: line.size,
          quantity: line.quantity,
        })),
        allClothes
      );
      if (detailedItems.length > 0) {
        await recordCheckoutOrderRemote({
          orderNumber: serverOrder.orderNumber,
          buyerUid: authUser.uid,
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
          braintreeTransactionId: serverOrder.braintreeTransactionId,
          verificationCode: serverOrder.verificationCode,
          detailedItems,
          subtotal: Math.round(serverOrder.subtotal),
          bundleDiscount: Math.round(serverOrder.bundleDiscount),
          shipping: Math.round(serverOrder.shipping),
          deliveryDistanceKm: serverOrder.deliveryDistanceKm,
          driverDeliveryFee: serverOrder.driverDeliveryFee,
          deliveryCoordinates: serverOrder.deliveryCoordinates,
          total: Math.round(serverOrder.total),
          products: allClothes,
          statsMap,
        }).catch(() => undefined);
      }
    }
    const mine = await fetchMyOrdersFromBackend().catch(() => null);
    if (mine) {
      setBackendMyOrders(mine);
    }
  };

  const handleJoinWaitlist = async (
    preferredCategory: WaitlistPreferredCategory,
    preferredSize: string
  ) => {
    if (!authUser || !isVerifiedMember) {
      throw new Error('Sign in with a verified Bernos member account first.');
    }
    if (!topCustomerEval.isEligible) {
      throw new Error('Top-customer purchase threshold not yet met.');
    }
    const waitlistEmail =
      authUser.email?.trim() ||
      `${authUser.uid.slice(0, 12).toLowerCase()}@phone.bernos.studio`;
    await joinExclusiveWaitlistRemote({
      userId: authUser.uid,
      customerName:
        authUser.displayName?.trim() ||
        authUser.phoneNumber?.trim() ||
        waitlistEmail.split('@')[0] ||
        'VIP',
      email: waitlistEmail,
      preferredCategory,
      preferredSize,
      evaluation: topCustomerEval,
    });
  };

  const handleLeaveWaitlist = async () => {
    if (!authUser || !isVerifiedMember) return;
    await leaveExclusiveWaitlistRemote(authUser.uid);
  };

  const handleUpdateWaitlistStatus = async (
    userId: string,
    status: WaitlistStatus
  ) => {
    await updateWaitlistMemberStatusRemote(userId, status);
  };

  const handleInviteAllWaiting = async (): Promise<number> => {
    return inviteAllWaitingTopCustomersRemote(waitlistEntries);
  };

  const likedProductIds = useMemo(() => {
    if (!authUser || !isVerifiedMember) return guestLikedIds;
    const combined = new Set(remoteLikedIds);
    for (const id of guestLikedIds) {
      combined.add(id);
    }
    return combined;
  }, [authUser, isVerifiedMember, remoteLikedIds, guestLikedIds]);

  const unsyncedLikedIds = useMemo(() => {
    if (!authUser || !isVerifiedMember) return guestLikedIds;
    const unsynced = new Set<string>();
    for (const id of guestLikedIds) {
      if (!remoteLikedIds.has(id)) {
        unsynced.add(id);
      }
    }
    return unsynced;
  }, [authUser, isVerifiedMember, remoteLikedIds, guestLikedIds]);

  const bagCount = getBagCount(bag);

  return (
    <MotionConfig reducedMotion="user">
      <div id="top" className="min-h-screen w-full bg-[#101010] flex flex-col">
        <header className="contents">
          <Navbar
            onExploreClothes={() => setIsExploreOpen(true)}
            onOpenTrackOrder={() => handleOpenTrackOrder()}
            onOpenCart={() => setIsCartOpen(true)}
            onOpenAuth={() => handleOpenAuthModal('OVERVIEW')}
            onOpenAdmin={() => setIsAdminOpen(true)}
            user={authUser}
            isAdmin={isTeamAuthorized}
            isAdminManager={isAdminManager}
            isRootAdmin={isRootAdmin}
            bagCount={bagCount}
            bagPulseKey={bagPulseByScope.navbar}
            activeSection={activeSection}
            displayCurrency={displayCurrency}
            onChangeDisplayCurrency={setDisplayCurrency}
          />
        </header>

        <main className="w-full flex-1">
          <HeroSection />
          <StatementBanner />
          <DropSection
            onSelectProduct={setSelectedProduct}
            statsMap={statsMap}
            likedProductIds={likedProductIds}
            unsyncedLikedIds={unsyncedLikedIds}
            onToggleLike={handleToggleLike}
            displayCurrency={displayCurrency}
            usdToEtbRate={usdToEtbRate}
          />

          {remoteClothes.length > 0 && (
            <section
              aria-labelledby="studio-releases-heading"
              className="w-full bg-[#F1F0EA] border-t border-[#101010]/15 px-5 sm:px-8 py-12 sm:py-16"
            >
              <div className="max-w-[1320px] mx-auto flex flex-col gap-6 sm:gap-8">
                <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
                  <div>
                    <p className="font-body text-[12px] tracking-[0.04em] text-[#101010]/70">
                      STUDIO RELEASES / JUST ADDED
                    </p>
                    <h2
                      id="studio-releases-heading"
                      className="mt-1.5 font-display font-black text-[28px] sm:text-[40px] leading-[1] tracking-[-0.04em] text-[#101010]"
                    >
                      LATEST STUDIO ADDITIONS
                    </h2>
                  </div>
                  <button
                    type="button"
                    onClick={() => setIsExploreOpen(true)}
                    className="self-start sm:self-auto border border-[#101010] bg-transparent hover:bg-[#101010] hover:text-[#C1FF00] text-[#101010] px-3.5 py-2 font-body text-[11px] sm:text-[12px] tracking-[0.03em] transition-colors cursor-pointer whitespace-nowrap"
                  >
                    VIEW FULL ARCHIVE ({allClothes.length})
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-8 lg:gap-5">
                  {remoteClothes.map((product) => {
                    const liked = likedProductIds.has(product.id);
                    const likesCount = getEffectiveProductLikes(
                      product.id,
                      statsMap,
                      unsyncedLikedIds
                    );
                    const stockCount = getEffectiveProductStock(
                      product,
                      statsMap
                    );

                    return (
                      <article key={product.id} className="flex flex-col">
                        <button
                          type="button"
                          onClick={() => setSelectedProduct(product)}
                          aria-label={`View details for ${product.name}`}
                          className="group text-left flex flex-col w-full cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#101010]"
                        >
                          <div className="relative w-full aspect-[427/460] bg-[#D8D7D2] overflow-hidden">
                            <img
                              src={product.image}
                              alt={product.alt}
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-cover object-center transition-transform duration-300 ease-out group-hover:scale-[1.03]"
                            />
                            {stockCount <= 0 && (
                              <span className="pointer-events-none absolute top-3 left-3 bg-[#101010] text-[#F1F0EA] px-2.5 py-1 font-body text-[10px] tracking-[0.04em]">
                                SOLD OUT
                              </span>
                            )}
                            {product.isExclusive && (
                              <span className="pointer-events-none absolute top-3 right-3 bg-[#C1FF00] text-[#101010] px-2.5 py-1 font-body text-[10px] font-semibold tracking-[0.04em]">
                                VIP EXCLUSIVE
                              </span>
                            )}
                          </div>
                          <div className="mt-4 w-full flex items-baseline justify-between gap-4">
                            <h3 className="font-body text-[17px] leading-[1.2] tracking-[0.03em] text-[#101010] group-hover:underline underline-offset-4">
                              {product.name}
                            </h3>
                            <span className="font-body text-[17px] leading-[1.2] tracking-[0.03em] text-[#101010] tabular-nums shrink-0">
                              {product.price}
                            </span>
                          </div>
                          <p className="mt-2 font-body text-[13px] leading-[1.2] tracking-[0.03em] text-[#101010]/75">
                            {product.specs} · {product.category}
                          </p>
                        </button>

                        <div className="mt-3 pt-2.5 border-t border-[#101010]/10 flex items-center justify-between gap-2">
                          <span className="font-body text-[11px] tracking-[0.03em] text-[#101010]/65 tabular-nums">
                            {product.isExclusive && !hasExclusiveAccess
                              ? 'TOP CUSTOMERS ONLY · '
                              : ''}
                            {stockCount <= 0
                              ? 'SOLD OUT'
                              : stockCount <= 5
                                ? `LOW STOCK · ${stockCount}`
                                : `STOCK · ${stockCount}`}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleToggleLike(product.id)}
                            aria-pressed={liked}
                            aria-label={`${liked ? 'Unlike' : 'Like'} ${product.name}`}
                            className={`inline-flex items-center gap-1.5 border px-2.5 py-1 font-body text-[11px] tracking-[0.03em] transition-colors cursor-pointer tabular-nums ${
                              liked
                                ? 'border-[#101010] bg-[#101010] text-[#C1FF00]'
                                : 'border-[#101010]/20 bg-transparent text-[#101010]/75 hover:border-[#101010] hover:text-[#101010]'
                            }`}
                          >
                            <Heart
                              className={`w-3.5 h-3.5 ${liked ? 'fill-[#C1FF00] text-[#C1FF00]' : ''}`}
                              aria-hidden="true"
                            />
                            <span>{likesCount}</span>
                          </button>
                        </div>
                      </article>
                    );
                  })}
                </div>
              </div>
            </section>
          )}

          <BestSellersSection
            onSelectProduct={setSelectedProduct}
            onExploreClothes={() => setIsExploreOpen(true)}
            statsMap={statsMap}
            likedProductIds={likedProductIds}
            unsyncedLikedIds={unsyncedLikedIds}
            onToggleLike={handleToggleLike}
            displayCurrency={displayCurrency}
            usdToEtbRate={usdToEtbRate}
          />
          <LookbookSection
            products={allClothes}
            looks={activeLookbookEntries}
            onSelectProduct={setSelectedProduct}
            onExploreClothes={() => setIsExploreOpen(true)}
            displayCurrency={displayCurrency}
            usdToEtbRate={usdToEtbRate}
          />
          <FitBuilderSection
            products={allClothes}
            presets={allStyledFits}
            gender={fitGender}
            onChangeGender={setFitGender}
            selections={fitSelections}
            onChangeSelections={setFitSelections}
            onAddFitToBag={handleAddFitToBag}
            onSelectProduct={setSelectedProduct}
            statsMap={statsMap}
            bag={bag}
            hasExclusiveAccess={hasExclusiveAccess}
            displayCurrency={displayCurrency}
            usdToEtbRate={usdToEtbRate}
          />
          <StorySection />
        </main>

        <Footer
          onExploreClothes={() => setIsExploreOpen(true)}
          onOpenTrackOrder={() => handleOpenTrackOrder()}
          onOpenCart={() => setIsCartOpen(true)}
          onOpenAdmin={() => setIsAdminOpen(true)}
          onOpenPrivacy={() => setIsPrivacyOpen(true)}
          displayCurrency={displayCurrency}
          onChangeDisplayCurrency={setDisplayCurrency}
          isAdminManager={isAdminManager}
          isTeamAuthorized={isTeamAuthorized}
          isRootAdmin={isRootAdmin}
          bagCount={bagCount}
          user={authUser}
          topCustomerEval={topCustomerEval}
          waitlistEntry={waitlistEntry}
          exclusiveClothesCount={exclusiveClothesCount}
          onSignIn={() => handleOpenAuthModal('OVERVIEW')}
          onJoinWaitlist={handleJoinWaitlist}
          onLeaveWaitlist={handleLeaveWaitlist}
        />

        <ExploreClothesModal
          isOpen={isExploreOpen}
          onClose={() => setIsExploreOpen(false)}
          products={allClothes}
          onAddToBag={handleAddToBag}
          onSelectProduct={setSelectedProduct}
          onOpenCart={() => setIsCartOpen(true)}
          bag={bag}
          bagCount={bagCount}
          bagPulseKey={bagPulseByScope.explore}
          statsMap={statsMap}
          likedProductIds={likedProductIds}
          unsyncedLikedIds={unsyncedLikedIds}
          hasExclusiveAccess={hasExclusiveAccess}
          onToggleLike={handleToggleLike}
          displayCurrency={displayCurrency}
          usdToEtbRate={usdToEtbRate}
          disableEscape={
            Boolean(selectedProduct) || isCartOpen || isTrackOrderOpen
          }
        />

        <AccountAuthModal
          isOpen={isAuthOpen}
          onClose={() => setIsAuthOpen(false)}
          user={authUser}
          isAdmin={isTeamAuthorized}
          isAdminManager={isAdminManager}
          isRootAdmin={isRootAdmin}
          branchLabel={callerBranchName}
          orders={mergedUserOrders}
          products={allClothes}
          initialTab={authModalTab}
          topCustomerEval={topCustomerEval}
          waitlistEntry={waitlistEntry}
          displayCurrency={displayCurrency}
          usdToEtbRate={usdToEtbRate}
          onGoToWaitlist={() => scrollToSection('contact')}
          onOpenAdmin={() => setIsAdminOpen(true)}
          onRefreshUser={handleRefreshAuthUser}
          onCancelOrder={handleCustomerCancelOrder}
          onSelectProductForReview={setSelectedProduct}
          onExploreClothes={() => setIsExploreOpen(true)}
          onTrackOrder={(orderNumber, verificationCode) =>
            handleOpenTrackOrder(orderNumber, verificationCode)
          }
          onAccountDeleted={() => {
            setUserOrders([]);
            setBackendMyOrders([]);
          }}
          disableEscape={
            Boolean(selectedProduct) || isCartOpen || isTrackOrderOpen
          }
        />

        <AdminClothModal
          isOpen={isAdminOpen}
          onClose={() => setIsAdminOpen(false)}
          user={authUser}
          isTeamAuthorized={isTeamAuthorized}
          isAdminManager={isAdminManager}
          isRootAdmin={isRootAdmin}
          teamMembership={teamMembership}
          allProducts={allClothes}
          remoteProducts={remoteClothes}
          styledFits={allStyledFits}
          remoteStyledFits={remoteStyledFits}
          statsMap={statsMap}
          unsyncedLikedIds={unsyncedLikedIds}
          teamMembers={teamMembers}
          orders={orders}
          waitlistEntries={waitlistEntries}
          lookbookFrames={activeLookbookEntries}
          deletedDefaultLookbookIds={backendLookbook.deletedDefaultIds}
          onCreateCloth={handleCreateRemoteCloth}
          onUpdateCloth={handleUpdateRemoteCloth}
          onDeleteCloth={handleDeleteRemoteCloth}
          onCreateStyledFit={handleCreateRemoteStyledFit}
          onUpdateStyledFit={handleUpdateRemoteStyledFit}
          onDeleteStyledFit={handleDeleteRemoteStyledFit}
          onPreviewStyledFit={handlePreviewStyledFit}
          onUpdateStock={handleUpdateStock}
          onUpdateSizeStock={handleUpdateSizeStock}
          onAddTeamMember={handleAddTeamMember}
          onUpdateTeamMember={handleUpdateTeamMember}
          onRemoveTeamMember={handleRemoveTeamMember}
          onUpdateOrderStatus={handleUpdateOrderStatus}
          onCancelOrder={handleAdminCancelOrder}
          onRefreshLookbook={refreshLookbookFrames}
          onUpdateWaitlistStatus={handleUpdateWaitlistStatus}
          onInviteAllWaiting={handleInviteAllWaiting}
          onLookupOrderByCode={handleLookupOrderByCode}
          shops={shopLocations}
          activeShop={activeShop}
          deletedDefaultShopIds={deletedDefaultShopIds}
          onSelectActiveShop={handleSelectActiveShop}
          onSaveCustomShop={handleSaveCustomShop}
          onDeleteCustomShop={handleDeleteCustomShop}
          onRestoreDefaultShops={handleRestoreDefaultShops}
          onSelectProduct={setSelectedProduct}
          onOpenArchive={() => setIsExploreOpen(true)}
          disableEscape={
            Boolean(selectedProduct) || isCartOpen || isTrackOrderOpen
          }
        />

        <ProductDetailsModal
          product={selectedProduct}
          products={allClothes}
          onClose={() => setSelectedProduct(null)}
          onSelectProduct={setSelectedProduct}
          onAddToBag={handleAddToBag}
          onOpenCart={() => setIsCartOpen(true)}
          bag={bag}
          bagCount={bagCount}
          bagPulseKey={bagPulseByScope.product}
          statsMap={statsMap}
          user={authUser}
          userOrders={mergedUserOrders}
          liked={selectedProduct ? likedProductIds.has(selectedProduct.id) : false}
          likesCount={
            selectedProduct
              ? getEffectiveProductLikes(
                  selectedProduct.id,
                  statsMap,
                  unsyncedLikedIds
                )
              : 0
          }
          stockCount={
            selectedProduct
              ? getEffectiveProductStock(selectedProduct, statsMap)
              : undefined
          }
          hasExclusiveAccess={hasExclusiveAccess}
          topCustomerEval={topCustomerEval}
          onOpenAuth={() => {
            setSelectedProduct(null);
            handleOpenAuthModal('OVERVIEW');
          }}
          onToggleLike={handleToggleLike}
          displayCurrency={displayCurrency}
          usdToEtbRate={usdToEtbRate}
          disableEscape={isCartOpen || isTrackOrderOpen}
        />

        <CartDrawer
          isOpen={isCartOpen}
          onClose={() => setIsCartOpen(false)}
          activeShop={activeShop}
          shopsLoaded={shopsLoaded}
          products={allClothes}
          bag={bag}
          authUser={authUser}
          statsMap={statsMap}
          hasExclusiveAccess={hasExclusiveAccess}
          ordersCount={mergedUserOrders.length}
          displayCurrency={displayCurrency}
          usdToEtbRate={usdToEtbRate}
          onOpenAuth={() => handleOpenAuthModal('OVERVIEW')}
          onOpenOrderHistory={() => handleOpenAuthModal('ORDERS')}
          onTrackOrder={(orderNumber, verificationCode) =>
            handleOpenTrackOrder(orderNumber, verificationCode)
          }
          onOrderRecorded={handleOrderRecorded}
          onUpdateQuantity={handleUpdateQuantity}
          onRemoveItem={handleRemoveItem}
          onClearBag={handleClearBag}
          onExploreClothes={() => setIsExploreOpen(true)}
          onSelectProduct={setSelectedProduct}
        />

        <OrderTrackingModal
          isOpen={isTrackOrderOpen}
          onClose={() => setIsTrackOrderOpen(false)}
          orders={mergedUserOrders}
          isSignedIn={Boolean(authUser)}
          displayCurrency={displayCurrency}
          usdToEtbRate={usdToEtbRate}
          onOpenAuth={() => {
            setIsTrackOrderOpen(false);
            handleOpenAuthModal('OVERVIEW');
          }}
          initialOrderNumber={trackOrderPrefill.orderNumber}
          initialVerificationCode={trackOrderPrefill.verificationCode}
        />

        <PrivacyPolicyModal
          isOpen={isPrivacyOpen}
          onClose={() => setIsPrivacyOpen(false)}
          isSignedIn={Boolean(authUser && isVerifiedMember)}
          onOpenAccountDeletion={() => {
            setIsPrivacyOpen(false);
            handleOpenAuthModal('OVERVIEW');
          }}
        />

        <BagToast
          toast={isCartOpen ? null : bagToast}
          onDismiss={() => setBagToast(null)}
          onOpenCart={() => {
            setBagToast(null);
            setIsCartOpen(true);
          }}
        />

        <FlyToBagLayer
          items={flyingItems}
          onFlightComplete={handleFlightComplete}
        />

        <TeamInviteAcceptModal
          inviteToken={pendingInviteToken}
          onClose={() => {
            setPendingInviteToken(null);
            if (typeof window !== 'undefined') {
              const url = new URL(window.location.href);
              if (url.searchParams.has('invite')) {
                url.searchParams.delete('invite');
                window.history.replaceState(
                  {},
                  '',
                  url.pathname + (url.search ? url.search : '') + url.hash
                );
              }
            }
          }}
          onRefreshUser={handleRefreshAuthUser}
          onOpenAuthSignIn={() => handleOpenAuthModal('OVERVIEW')}
          onOpenStudio={() => setIsAdminOpen(true)}
        />
      </div>
    </MotionConfig>
  );
}
