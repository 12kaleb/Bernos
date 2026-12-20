import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
import {
  onBernosAuthStateChanged,
  refreshCurrentBernosUser,
  type BernosAuthUser,
} from '../supabase';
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
import { isVerifiedAuthUser } from '../utils/authVerification';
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
  getRemainingDropUnits,
  hasActiveDropAllocation,
  type CustomerStatsRecord,
  type ExclusiveWaitlistEntry,
} from '../utils/exclusiveWaitlist';
import {
  fetchRemoteClothesOnce,
  fetchRemoteStyledFitsOnce,
  subscribeToRemoteClothes,
  subscribeToRemoteStyledFits,
} from '../utils/supabaseCatalog';
import { ensureUserProfile } from '../utils/supabaseSavedFits';
import {
  checkOwnTeamMembership,
  fetchAdminProductStatsOnce,
  fetchProductStatsOnce,
  subscribeToUserProductLikes,
  toggleProductLikeRemote,
} from '../utils/supabaseTeamStats';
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
  supabaseStats: Record<string, ProductStatsRecord>,
  backendStock: Record<string, ProductStockEntry>
): Record<string, ProductStatsRecord> {
  const merged: Record<string, ProductStatsRecord> = {};

  for (const [productId, stat] of Object.entries(supabaseStats)) {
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

  const [authUser, setAuthUser] = useState<BernosAuthUser | null>(null);
  const [authRevision, setAuthRevision] = useState(0);
  const [authReady, setAuthReady] = useState(false);
  const [teamMembership, setTeamMembership] = useState<TeamMemberRecord | null>(
    null
  );
  const [backendTeamMembers, setBackendTeamMembers] = useState<
    TeamMemberRecord[]
  >([]);
  const [backendAdminOrders, setBackendAdminOrders] = useState<
    BackendOrderRecord[]
  >([]);
  const [backendMyOrders, setBackendMyOrders] = useState<BackendOrderRecord[]>(
    []
  );
  const [backendWaitlistEntry, setBackendWaitlistEntry] =
    useState<ExclusiveWaitlistEntry | null>(null);
  const [backendWaitlistEntries, setBackendWaitlistEntries] = useState<
    ExclusiveWaitlistEntry[]
  >([]);
  const [supabaseStatsMap, setSupabaseStatsMap] = useState<
    Record<string, ProductStatsRecord>
  >({});
  const [backendStockMap, setBackendStockMap] = useState<
    Record<string, ProductStockEntry>
  >({});
  const statsMap = useMemo(
    () => mergeProductStatsWithBackendStock(supabaseStatsMap, backendStockMap),
    [supabaseStatsMap, backendStockMap]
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
    () => isVerifiedAuthUser(authUser),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [authUser, authRevision]
  );

  const hasRootClaim = Boolean(
    authUser?.emailVerified &&
      (authUser.appMetadata.role === 'ROOT_ADMIN' ||
        authUser.appMetadata.rootAdmin === true)
  );
  const hasAdminClaim = Boolean(
    hasRootClaim ||
      (authUser?.emailVerified && authUser.appMetadata.role === 'ADMIN')
  );
  const hasActiveAdminAccess = Boolean(
    hasAdminClaim ||
      (teamMembership?.status === 'ACTIVE' && teamMembership.role === 'ADMIN')
  );
  const isRootAdmin = Boolean(
    hasRootClaim ||
      backendSession?.user?.isRootAdmin ||
      isAdminEmail(authUser?.email)
  );
  const isAdminManager = Boolean(
    backendSession?.user?.isAdminManager ||
      hasActiveAdminAccess ||
      isAuthorizedAdmin(authUser, hasAdminClaim)
  );
  const isTeamAuthorized = Boolean(
    backendSession?.user?.isTeamAuthorized ||
      isAdminManager ||
      (authUser?.emailVerified && authUser.appMetadata.role === 'TEAM') ||
      teamMembership?.status === 'ACTIVE'
  );
  const callerBranchId = isRootAdmin
    ? 'ALL'
    : normalizeBranchId(
        backendSession?.user?.branchId ||
          authUser?.appMetadata.branchId ||
          teamMembership?.branchId
      );
  const callerBranchName = isRootAdmin
    ? 'ALL BRANCHES'
    : backendSession?.user?.branchName ||
      authUser?.appMetadata.branchName ||
      teamMembership?.branchName ||
      resolveBranchShortLabel(callerBranchId, shopLocations);

  const teamMembers = useMemo<TeamMemberRecord[]>(
    () => backendTeamMembers,
    [backendTeamMembers]
  );

  const orders = useMemo<OrderRecordSummary[]>(
    () =>
      backendAdminOrders
        .map(backendOrderToSummary)
        .sort((a, b) => (b.createdAtMs ?? 0) - (a.createdAtMs ?? 0)),
    [backendAdminOrders]
  );

  const mergedUserOrders = useMemo<OrderRecordSummary[]>(
    () =>
      backendMyOrders
        .map(backendOrderToSummary)
        .sort((a, b) => (b.createdAtMs ?? 0) - (a.createdAtMs ?? 0)),
    [backendMyOrders]
  );

  const waitlistEntry = backendWaitlistEntry;

  const waitlistEntries = useMemo<ExclusiveWaitlistEntry[]>(
    () =>
      [...backendWaitlistEntries].sort(
        (a, b) => (b.createdAtMs ?? 0) - (a.createdAtMs ?? 0)
      ),
    [backendWaitlistEntries]
  );

  const customerStats: CustomerStatsRecord | null = null;
  const topCustomerEval = useMemo(
    () =>
      evaluateTopCustomerEligibility(
        mergedUserOrders.filter(
          (o) => o.status === 'COMPLETED' && o.paymentStatus === 'PAID'
        ),
        customerStats
      ),
    [mergedUserOrders, customerStats]
  );
  const remainingDropUnits = useMemo(
    () => getRemainingDropUnits(waitlistEntry),
    [waitlistEntry]
  );
  const hasExclusiveAccess = useMemo(
    () => hasActiveDropAllocation(waitlistEntry),
    [waitlistEntry]
  );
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
    const refreshed = await refreshCurrentBernosUser();
    setAuthUser(refreshed);
    setAuthRevision((n) => n + 1);
  };

  useEffect(() => {
    void refreshLookbookFrames();
    void refreshShopLocations();
  }, []);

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

  const refreshProductStats = useCallback(async () => {
    try {
      const fetchStatsFn =
        authReady && authUser?.emailVerified && isAdminManager
          ? fetchAdminProductStatsOnce
          : fetchProductStatsOnce;
      const [nextStats, backendStock] = await Promise.all([
        fetchStatsFn().catch(() => null),
        fetchBackendCatalogStock().catch(() => null),
      ]);
      if (nextStats) setSupabaseStatsMap(nextStats);
      if (backendStock) setBackendStockMap(backendStock);
    } catch (err) {
      console.warn('Product stats refresh deferred:', err instanceof Error ? err.message : err);
    }
  }, [authReady, authUser?.emailVerified, isAdminManager]);

  const refreshTeamMembers = async () => {
    if (!authReady || !authUser || !authUser.emailVerified || !isAdminManager) {
      setBackendTeamMembers([]);
      return;
    }
    try {
      const members = await fetchTeamMembersFromBackend(
        isRootAdmin ? undefined : callerBranchId
      );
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
    } catch (err) {
      console.warn('Team members refresh deferred:', err instanceof Error ? err.message : err);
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
    const unsubClothes = subscribeToRemoteClothes(
      (items) => {
        if (!cancelled) setRemoteClothes(items);
      },
      (err) => {
        console.warn('Catalog subscription deferred:', err instanceof Error ? err.message : err);
      }
    );
    const unsubFits = subscribeToRemoteStyledFits(
      (fits) => {
        if (!cancelled) setRemoteStyledFits(fits);
      },
      (err) => {
        console.warn('Styled fits subscription deferred:', err instanceof Error ? err.message : err);
      }
    );

    void Promise.all([
      fetchProductStatsOnce().catch((err) => {
        console.warn('Product stats initial load deferred:', err instanceof Error ? err.message : err);
        return null;
      }),
      fetchBackendCatalogStock().catch((err) => {
        console.warn('Backend catalog stock initial load deferred:', err instanceof Error ? err.message : err);
        return null;
      }),
    ]).then(([nextStats, backendStock]) => {
      if (cancelled) return;
      if (nextStats) setSupabaseStatsMap(nextStats);
      if (backendStock) setBackendStockMap(backendStock);
    });
    return () => {
      cancelled = true;
      unsubClothes();
      unsubFits();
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
    const unsubscribe = onBernosAuthStateChanged((nextUser) => {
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
        setTeamMembership(null);
        setBackendTeamMembers([]);
        setBackendAdminOrders([]);
        setBackendMyOrders([]);
        setBackendWaitlistEntry(null);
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
    if (!authReady || !authUser || !isVerifiedMember) {
      setTeamMembership(null);
      setBackendSession(null);
      return;
    }
    let cancelled = false;
    void Promise.all([
      authUser.email && authUser.emailVerified
        ? checkOwnTeamMembership(authUser.email).catch(() => null)
        : Promise.resolve(null),
      fetchBackendSession().catch(() => null),
    ]).then(([membership, sessionInfo]) => {
      if (!cancelled) {
        setTeamMembership(membership);
        setBackendSession(sessionInfo);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [authReady, authUser, isVerifiedMember, authRevision]);

  useEffect(() => {
    if (!authReady || !authUser || !authUser.emailVerified || !isAdminManager) {
      return;
    }
    let cancelled = false;
    void fetchAdminProductStatsOnce()
      .then((nextStats) => {
        if (!cancelled) {
          setSupabaseStatsMap(nextStats);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [authReady, authUser, authRevision, isAdminManager]);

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
            void refreshProductStats();
          });
        }
      }
    });
    return () => unsubscribe();
  }, [authReady, authUser, isVerifiedMember, refreshProductStats]);

  useEffect(() => {
    if (
      !authReady ||
      !authUser ||
      !authUser.emailVerified ||
      !isAdminManager
    ) {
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
    return () => {
      cancelled = true;
    };
  }, [
    authReady,
    authUser,
    authRevision,
    isAdminManager,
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
        // Optional when offline
      });
    return () => {
      cancelled = true;
    };
  }, [
    authReady,
    authUser,
    authRevision,
    isAdminManager,
    isRootAdmin,
    callerBranchId,
  ]);

  useEffect(() => {
    if (!authReady || !authUser || !isVerifiedMember) {
      setBackendMyOrders([]);
      return;
    }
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
    };
  }, [authReady, authUser, isVerifiedMember]);

  useEffect(() => {
    if (!authReady || !authUser || !isVerifiedMember) {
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
        // Optional fallback
      });
    return () => {
      cancelled = true;
    };
  }, [authReady, authUser, isVerifiedMember]);

  useEffect(() => {
    if (
      !authReady ||
      !authUser ||
      !authUser.emailVerified ||
      !isAdminManager
    ) {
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
        // Optional fallback
      });
    return () => {
      cancelled = true;
    };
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
    remainingDropUnits,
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
    setBackendMyOrders,
    refreshRemoteCatalog,
    refreshProductStats,
    refreshTeamMembers,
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
