import { useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { DEFAULT_USD_TO_ETB_RATE } from '../../shared/money';
import {
  ALL_CLOTHES,
  FIT_PRESETS,
  LOOKBOOK_SECTION,
  type LookbookEntry,
} from '../data/collection';
import {
  DEFAULT_SHOP_LOCATION,
  DEFAULT_SHOP_LOCATIONS,
  resolveActiveShop,
  type ShopLocation,
} from '../data/shops';
import { auth } from '../firebase';
import {
  isAdminEmail,
  isAuthorizedAdmin,
  mergeCatalogProducts,
  type RemoteProductItem,
} from '../utils/adminCatalog';
import {
  clearLocalGuestOrders,
  clearPersistedDeliverySelection,
  normalizeBranchId,
  resolveBranchShortLabel,
  type OrderRecordSummary,
  type ProductStatsRecord,
  type TeamMemberRecord,
} from '../utils/adminOperations';
import { isVerifiedFirebaseUser } from '../utils/authVerification';
import {
  deleteCustomShopOnBackend,
  fetchBackendSession,
  fetchLookbookFramesFromBackend,
  fetchMyOrdersFromBackend,
  fetchPaymentConfig,
  fetchShopLocationsFromBackend,
  restoreDefaultShopsOnBackend,
  saveCustomShopOnBackend,
  selectActiveShopOnBackend,
  type BackendLookbookFrame,
  type BackendOrderRecord,
  type BackendSessionInfo,
} from '../utils/backendApi';
import {
  evaluateTopCustomerEligibility,
  type CustomerStatsRecord,
  type ExclusiveWaitlistEntry,
} from '../utils/exclusiveWaitlist';
import {
  checkUserAdminRecord,
  fetchRemoteClothesOnce,
  fetchRemoteStyledFitsOnce,
} from '../utils/firebaseCatalog';
import { ensureUserProfile } from '../utils/firebaseSavedFits';
import {
  checkOwnTeamMembership,
  fetchProductStatsOnce,
  subscribeToExclusiveWaitlistAdmin,
  subscribeToOrders,
  subscribeToOwnCustomerStats,
  subscribeToOwnWaitlistEntry,
  subscribeToTeamRoster,
  subscribeToUserOrders,
  subscribeToUserProductLikes,
} from '../utils/firebaseTeamStats';
import { mergeStyledFits, type RemoteFitPreset } from '../utils/styledFits';

const GUEST_LIKES_STORAGE_KEY = 'bernos_guest_likes_v1';

function loadInitialGuestLikes(): Set<string> {
  if (typeof window === 'undefined') return new Set();
  try {
    const raw = window.localStorage.getItem(GUEST_LIKES_STORAGE_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(
      parsed.filter(
        (item): item is string => typeof item === 'string' && item.length > 0
      )
    );
  } catch (err) {
    console.warn('Could not load saved guest likes:', err instanceof Error ? err.message : err);
    return new Set();
  }
}

export function useStorefrontSync() {
  const [usdToEtbRate, setUsdToEtbRate] = useState<number>(
    DEFAULT_USD_TO_ETB_RATE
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
  const [deletedDefaultShopIds, setDeletedDefaultShopIds] = useState<string[]>(
    []
  );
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
  const wasSignedInRef = useRef<boolean>(false);
  const guestLikedIdsRef = useRef(guestLikedIds);
  guestLikedIdsRef.current = guestLikedIds;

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
    } catch (err) {
      console.warn('Lookbook sync deferred:', err instanceof Error ? err.message : err);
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
    } catch (err) {
      console.warn('Shop locations sync deferred:', err instanceof Error ? err.message : err);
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

  const handleRefreshAuthUser = async () => {
    if (!auth.currentUser) return;
    await auth.currentUser.reload();
    setAuthUser(auth.currentUser);
    setAuthRevision((n) => n + 1);
  };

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

  const refreshRemoteCatalog = async () => {
    try {
      const [items, fits] = await Promise.all([
        fetchRemoteClothesOnce(),
        fetchRemoteStyledFitsOnce(),
      ]);
      setRemoteClothes(items);
      setRemoteStyledFits(fits);
    } catch (err) {
      console.warn('Catalog refresh deferred:', err instanceof Error ? err.message : err);
    }
  };

  const refreshProductStats = async () => {
    try {
      const nextStats = await fetchProductStatsOnce();
      setStatsMap(nextStats);
    } catch (err) {
      console.warn('Product stats refresh deferred:', err instanceof Error ? err.message : err);
    }
  };

  useEffect(() => {
    let cancelled = false;
    void Promise.all([
      fetchRemoteClothesOnce().catch((err) => {
        console.warn('Catalog initial load deferred:', err instanceof Error ? err.message : err);
        return null;
      }),
      fetchRemoteStyledFitsOnce().catch((err) => {
        console.warn('Styled fits initial load deferred:', err instanceof Error ? err.message : err);
        return null;
      }),
      fetchProductStatsOnce().catch((err) => {
        console.warn('Product stats initial load deferred:', err instanceof Error ? err.message : err);
        return null;
      }),
    ]).then(([items, fits, nextStats]) => {
      if (cancelled) return;
      if (items) setRemoteClothes(items);
      if (fits) setRemoteStyledFits(fits);
      if (nextStats) setStatsMap(nextStats);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        GUEST_LIKES_STORAGE_KEY,
        JSON.stringify(Array.from(guestLikedIds))
      );
    } catch (err) {
      console.warn('Could not persist guest likes:', err instanceof Error ? err.message : err);
    }
  }, [guestLikedIds]);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (nextUser) => {
      const previouslySignedIn = wasSignedInRef.current;
      wasSignedInRef.current = Boolean(nextUser);
      setAuthUser(nextUser);
      setAuthRevision((n) => n + 1);
      setAuthReady(true);
      if (!nextUser) {
        if (previouslySignedIn) {
          clearLocalGuestOrders();
          clearPersistedDeliverySelection();
        }
        setBackendSession(null);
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
    if (!authReady || !authUser || !isVerifiedMember) return;
    void ensureUserProfile(authUser).catch(() => undefined);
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
          void import('../utils/firebaseTeamStats').then(({ toggleProductLikeRemote }) =>
            Promise.all(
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
              void refreshProductStats();
            })
          );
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
      (members) => setTeamMembers(members),
      () => setTeamMembers([])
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
      (nextOrders) => setOrders(nextOrders),
      () => setOrders([])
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
      { userEmail: authUser.email, userUid: authUser.uid, isRootAdmin },
      (entries) => setWaitlistEntries(entries),
      () => setWaitlistEntries([])
    );
    return () => unsubscribe();
  }, [authReady, authUser, authRevision, isAdminManager, isRootAdmin]);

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

  return {
    usdToEtbRate,
    remoteClothes,
    allClothes,
    remoteStyledFits,
    allStyledFits,
    backendLookbook,
    activeLookbookEntries,
    shopLocations,
    activeShop,
    deletedDefaultShopIds,
    shopsLoaded,
    authUser,
    isVerifiedMember,
    isRootAdmin,
    isAdminManager,
    isTeamAuthorized,
    teamMembership,
    teamMembers,
    callerBranchName,
    orders,
    mergedUserOrders,
    topCustomerEval,
    hasExclusiveAccess,
    exclusiveClothesCount,
    waitlistEntry,
    waitlistEntries,
    statsMap,
    guestLikedIds,
    remoteLikedIds,
    likedProductIds,
    unsyncedLikedIds,
    setGuestLikedIds,
    setRemoteLikedIds,
    setUserOrders,
    setBackendMyOrders,
    refreshRemoteCatalog,
    refreshProductStats,
    refreshLookbookFrames,
    handleSelectActiveShop,
    handleSaveCustomShop,
    handleDeleteCustomShop,
    handleRestoreDefaultShops,
    handleRefreshAuthUser,
  };
}
