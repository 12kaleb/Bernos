import { useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { DEFAULT_USD_TO_ETB_RATE } from '../../../shared/money';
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
import type { ProductStockEntry } from '../../../shared/types';
import {
  deleteCustomShopOnBackend,
  fetchAdminOrdersFromBackend,
  fetchAdminWaitlistFromBackend,
  fetchBackendCatalogStock,
  fetchBackendSession,
  fetchLookbookFramesFromBackend,
  fetchMyOrdersFromBackend,
  fetchMyWaitlistFromBackend,
  fetchPaymentConfig,
  fetchShopLocationsFromBackend,
  fetchTeamMembersFromBackend,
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

function backendOrderToSummary(bOrder: BackendOrderRecord): OrderRecordSummary {
  return {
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
  };
}

function mergeProductStatsWithBackendStock(
  firestoreStats: Record<string, ProductStatsRecord>,
  backendStock: Record<string, ProductStockEntry>
): Record<string, ProductStatsRecord> {
  const merged: Record<string, ProductStatsRecord> = {};

  for (const [productId, stat] of Object.entries(firestoreStats)) {
    merged[productId] = {
      productId: stat.productId || productId,
      likesCount: stat.likesCount ?? 0,
      salesCount: stat.salesCount ?? 0,
      revenueTotal: stat.revenueTotal ?? 0,
      lastOrderId: stat.lastOrderId,
      updatedAtMs: stat.updatedAtMs,
    };
  }

  for (const [productId, entry] of Object.entries(backendStock)) {
    const existing = merged[productId];
    merged[productId] = {
      productId,
      likesCount: existing?.likesCount ?? 0,
      salesCount: existing?.salesCount ?? 0,
      revenueTotal: existing?.revenueTotal ?? 0,
      lastOrderId: existing?.lastOrderId,
      updatedAtMs: Math.max(existing?.updatedAtMs ?? 0, entry.updatedAtMs ?? 0) || undefined,
      stockOverride: entry.stock,
      ...(entry.sizeStock && Object.keys(entry.sizeStock).length > 0
        ? { sizeStock: { ...entry.sizeStock } }
        : {}),
    };
  }

  return merged;
}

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
  const [hasRootClaim, setHasRootClaim] = useState(false);
  const [teamMembership, setTeamMembership] = useState<TeamMemberRecord | null>(
    null
  );
  const [firestoreTeamMembers, setFirestoreTeamMembers] = useState<
    TeamMemberRecord[]
  >([]);
  const [backendTeamMembers, setBackendTeamMembers] = useState<
    TeamMemberRecord[]
  >([]);
  const [firestoreOrders, setFirestoreOrders] = useState<OrderRecordSummary[]>(
    []
  );
  const [backendAdminOrders, setBackendAdminOrders] = useState<
    BackendOrderRecord[]
  >([]);
  const [userOrders, setUserOrders] = useState<OrderRecordSummary[]>([]);
  const [backendMyOrders, setBackendMyOrders] = useState<BackendOrderRecord[]>(
    []
  );
  const [customerStats, setCustomerStats] = useState<CustomerStatsRecord | null>(
    null
  );
  const [firestoreWaitlistEntry, setFirestoreWaitlistEntry] =
    useState<ExclusiveWaitlistEntry | null>(null);
  const [backendWaitlistEntry, setBackendWaitlistEntry] =
    useState<ExclusiveWaitlistEntry | null>(null);
  const [firestoreWaitlistEntries, setFirestoreWaitlistEntries] = useState<
    ExclusiveWaitlistEntry[]
  >([]);
  const [backendWaitlistEntries, setBackendWaitlistEntries] = useState<
    ExclusiveWaitlistEntry[]
  >([]);
  const [firestoreStatsMap, setFirestoreStatsMap] = useState<
    Record<string, ProductStatsRecord>
  >({});
  const [backendStockMap, setBackendStockMap] = useState<
    Record<string, ProductStockEntry>
  >({});
  const statsMap = useMemo(
    () => mergeProductStatsWithBackendStock(firestoreStatsMap, backendStockMap),
    [firestoreStatsMap, backendStockMap]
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

  const hasFirestoreAdminAccess = Boolean(
    hasRootClaim ||
      hasAdminRecord ||
      (teamMembership?.status === 'ACTIVE' && teamMembership.role === 'ADMIN')
  );
  const isRootAdmin = Boolean(
    hasRootClaim ||
      backendSession?.user?.isRootAdmin ||
      isAdminEmail(authUser?.email)
  );
  const isAdminManager = Boolean(
    backendSession?.user?.isAdminManager ||
      hasFirestoreAdminAccess ||
      isAuthorizedAdmin(authUser, hasAdminRecord)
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

  const teamMembers = useMemo<TeamMemberRecord[]>(() => {
    const byEmail = new Map<string, TeamMemberRecord>();
    for (const member of firestoreTeamMembers) {
      byEmail.set(member.email.toLowerCase(), member);
    }
    for (const bMember of backendTeamMembers) {
      const prev = byEmail.get(bMember.email.toLowerCase());
      byEmail.set(bMember.email.toLowerCase(), {
        ...(prev ?? {}),
        ...bMember,
      });
    }
    return Array.from(byEmail.values());
  }, [firestoreTeamMembers, backendTeamMembers]);

  const orders = useMemo<OrderRecordSummary[]>(() => {
    const byOrderNumber = new Map<string, OrderRecordSummary>();
    for (const order of firestoreOrders) {
      byOrderNumber.set(order.orderNumber, order);
    }
    for (const bOrder of backendAdminOrders) {
      const prev = byOrderNumber.get(bOrder.orderNumber);
      const summary = backendOrderToSummary(bOrder);
      byOrderNumber.set(bOrder.orderNumber, {
        ...(prev ?? {}),
        ...summary,
      });
    }
    return Array.from(byOrderNumber.values()).sort(
      (a, b) => (b.createdAtMs ?? 0) - (a.createdAtMs ?? 0)
    );
  }, [firestoreOrders, backendAdminOrders]);

  const mergedUserOrders = useMemo<OrderRecordSummary[]>(() => {
    const backendByOrderNo = new Map(
      backendMyOrders.map((b) => [b.orderNumber, b])
    );
    const seenOrderNumbers = new Set<string>();
    const combined: OrderRecordSummary[] = userOrders.map((order) => {
      seenOrderNumbers.add(order.orderNumber);
      const backendMatch = backendByOrderNo.get(order.orderNumber);
      if (!backendMatch) return order;
      const summary = backendOrderToSummary(backendMatch);
      return {
        ...order,
        ...summary,
        customerPhone: summary.customerPhone || order.customerPhone,
        deliveryNote: summary.deliveryNote || order.deliveryNote,
      };
    });

    for (const bOrder of backendMyOrders) {
      if (seenOrderNumbers.has(bOrder.orderNumber)) continue;
      combined.push(backendOrderToSummary(bOrder));
    }

    combined.sort((a, b) => (b.createdAtMs ?? 0) - (a.createdAtMs ?? 0));
    return combined;
  }, [userOrders, backendMyOrders]);

  const waitlistEntry = backendWaitlistEntry ?? firestoreWaitlistEntry;

  const waitlistEntries = useMemo<ExclusiveWaitlistEntry[]>(() => {
    const byUserId = new Map<string, ExclusiveWaitlistEntry>();
    for (const entry of firestoreWaitlistEntries) {
      byUserId.set(entry.userId, entry);
    }
    for (const entry of backendWaitlistEntries) {
      byUserId.set(entry.userId, entry);
    }
    return Array.from(byUserId.values()).sort(
      (a, b) => (b.createdAtMs ?? 0) - (a.createdAtMs ?? 0)
    );
  }, [firestoreWaitlistEntries, backendWaitlistEntries]);

  const topCustomerEval = useMemo(
    () =>
      evaluateTopCustomerEligibility(
        mergedUserOrders.filter((o) => o.status !== 'CANCELLED'),
        customerStats
      ),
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
      const [nextStats, backendStock] = await Promise.all([
        fetchProductStatsOnce().catch(() => null),
        fetchBackendCatalogStock().catch(() => null),
      ]);
      if (nextStats) setFirestoreStatsMap(nextStats);
      if (backendStock) setBackendStockMap(backendStock);
    } catch (err) {
      console.warn('Product stats refresh deferred:', err instanceof Error ? err.message : err);
    }
  };

  const refreshAdminOrders = async () => {
    if (!authReady || !authUser || !authUser.emailVerified || !isAdminManager) {
      setBackendAdminOrders([]);
      return;
    }
    try {
      const list = await fetchAdminOrdersFromBackend(
        isRootAdmin ? undefined : callerBranchId
      );
      setBackendAdminOrders(list);
    } catch (err) {
      console.warn('Admin orders refresh deferred:', err instanceof Error ? err.message : err);
    }
  };

  const refreshWaitlist = async () => {
    if (!authReady || !authUser) {
      setBackendWaitlistEntry(null);
      setBackendWaitlistEntries([]);
      return;
    }
    const tasks: Array<Promise<void>> = [];
    if (isVerifiedMember) {
      tasks.push(
        fetchMyWaitlistFromBackend()
          .then((res) => setBackendWaitlistEntry(res.entry))
          .catch(() => undefined)
      );
    }
    if (authUser.emailVerified && isAdminManager) {
      tasks.push(
        fetchAdminWaitlistFromBackend()
          .then((entries) => setBackendWaitlistEntries(entries))
          .catch(() => undefined)
      );
    }
    await Promise.all(tasks);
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
      fetchBackendCatalogStock().catch((err) => {
        console.warn('Backend catalog stock initial load deferred:', err instanceof Error ? err.message : err);
        return null;
      }),
    ]).then(([items, fits, nextStats, backendStock]) => {
      if (cancelled) return;
      if (items) setRemoteClothes(items);
      if (fits) setRemoteStyledFits(fits);
      if (nextStats) setFirestoreStatsMap(nextStats);
      if (backendStock) setBackendStockMap(backendStock);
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
        setHasRootClaim(false);
        setTeamMembership(null);
        setFirestoreTeamMembers([]);
        setBackendTeamMembers([]);
        setFirestoreOrders([]);
        setBackendAdminOrders([]);
        setUserOrders([]);
        setBackendMyOrders([]);
        setCustomerStats(null);
        setFirestoreWaitlistEntry(null);
        setBackendWaitlistEntry(null);
        setFirestoreWaitlistEntries([]);
        setBackendWaitlistEntries([]);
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
      setHasRootClaim(false);
      setTeamMembership(null);
      setBackendSession(null);
      return;
    }
    let cancelled = false;
    void Promise.all([
      authUser
        .getIdTokenResult()
        .then(
          (res) =>
            res.claims?.role === 'ROOT_ADMIN' || res.claims?.rootAdmin === true
        )
        .catch(() => false),
      checkUserAdminRecord(authUser.uid).catch(() => false),
      authUser.email
        ? checkOwnTeamMembership(authUser.email).catch(() => null)
        : Promise.resolve(null),
      fetchBackendSession().catch(() => null),
    ]).then(([rootClaim, exists, membership, sessionInfo]) => {
      if (!cancelled) {
        setHasRootClaim(rootClaim);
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
      !isAdminManager
    ) {
      setFirestoreTeamMembers([]);
      setBackendTeamMembers([]);
      return;
    }
    let cancelled = false;
    void fetchTeamMembersFromBackend(isRootAdmin ? undefined : callerBranchId)
      .then((members) => {
        if (!cancelled) {
          setBackendTeamMembers(
            members.map((m) => ({
              id: m.email.toLowerCase().replace(/[^a-z0-9_-]/g, '_'),
              email: m.email,
              name: m.name || m.email.split('@')[0] || 'Team Member',
              role: m.role,
              branchId: m.branchId,
              branchName: m.branchName,
              status: m.status,
              addedBy: m.addedBy || 'backend',
              addedByEmail: m.addedByEmail || '',
              createdAtMs: m.createdAtMs,
            }))
          );
        }
      })
      .catch(() => undefined);
    const unsubscribe =
      hasFirestoreAdminAccess && authUser.email
        ? subscribeToTeamRoster(
            {
              userEmail: authUser.email,
              userUid: authUser.uid,
              branchId: callerBranchId,
              isRootAdmin,
            },
            (members) => setFirestoreTeamMembers(members),
            () => setFirestoreTeamMembers([])
          )
        : () => undefined;
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [
    authReady,
    authUser,
    authRevision,
    isAdminManager,
    hasFirestoreAdminAccess,
    isRootAdmin,
    callerBranchId,
  ]);

  useEffect(() => {
    if (
      !authReady ||
      !authUser ||
      !authUser.emailVerified ||
      !isAdminManager
    ) {
      setFirestoreOrders([]);
      setBackendAdminOrders([]);
      return;
    }
    let cancelled = false;
    void fetchAdminOrdersFromBackend(isRootAdmin ? undefined : callerBranchId)
      .then((list) => {
        if (!cancelled) {
          setBackendAdminOrders(list);
        }
      })
      .catch(() => {
        // Optional Firestore fallback when offline
      });
    const unsubscribe =
      hasFirestoreAdminAccess && authUser.email
        ? subscribeToOrders(
            {
              userEmail: authUser.email,
              userUid: authUser.uid,
              isRootAdmin,
              isAdminManager,
              branchId: callerBranchId,
            },
            (nextOrders) => setFirestoreOrders(nextOrders),
            () => setFirestoreOrders([])
          )
        : () => undefined;
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [
    authReady,
    authUser,
    authRevision,
    isAdminManager,
    hasFirestoreAdminAccess,
    isRootAdmin,
    callerBranchId,
  ]);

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
      setFirestoreWaitlistEntry(null);
      setBackendWaitlistEntry(null);
      return;
    }
    let cancelled = false;
    void fetchMyWaitlistFromBackend()
      .then((res) => {
        if (!cancelled) {
          setBackendWaitlistEntry(res.entry);
        }
      })
      .catch(() => {
        // Optional Firestore fallback
      });
    const unsubStats = subscribeToOwnCustomerStats(
      authUser.uid,
      (nextStats) => setCustomerStats(nextStats),
      () => setCustomerStats(null)
    );
    const unsubWaitlist = subscribeToOwnWaitlistEntry(
      authUser.uid,
      (nextEntry) => setFirestoreWaitlistEntry(nextEntry),
      () => setFirestoreWaitlistEntry(null)
    );
    return () => {
      cancelled = true;
      unsubStats();
      unsubWaitlist();
    };
  }, [authReady, authUser, isVerifiedMember]);

  useEffect(() => {
    if (
      !authReady ||
      !authUser ||
      !authUser.emailVerified ||
      !isAdminManager
    ) {
      setFirestoreWaitlistEntries([]);
      setBackendWaitlistEntries([]);
      return;
    }
    let cancelled = false;
    void fetchAdminWaitlistFromBackend()
      .then((entries) => {
        if (!cancelled) {
          setBackendWaitlistEntries(entries);
        }
      })
      .catch(() => {
        // Optional Firestore fallback
      });
    const unsubscribe =
      hasFirestoreAdminAccess && authUser.email
        ? subscribeToExclusiveWaitlistAdmin(
            { userEmail: authUser.email, userUid: authUser.uid, isRootAdmin },
            (entries) => setFirestoreWaitlistEntries(entries),
            () => setFirestoreWaitlistEntries([])
          )
        : () => undefined;
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [
    authReady,
    authUser,
    authRevision,
    isAdminManager,
    hasFirestoreAdminAccess,
    isRootAdmin,
  ]);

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
    refreshAdminOrders,
    refreshWaitlist,
    refreshLookbookFrames,
    handleSelectActiveShop,
    handleSaveCustomShop,
    handleDeleteCustomShop,
    handleRestoreDefaultShops,
    handleRefreshAuthUser,
  };
}
