import crypto from 'crypto';
import { ALL_CLOTHES, type ProductItem } from '../../shared/catalog.ts';
import {
  DEFAULT_SHOP_LOCATIONS,
  mergeShopLocations,
  removeShopFromState,
  resolveActiveShop,
  type ShopLocation,
} from '../../shared/shops.ts';
import type {
  ExclusiveOrderClaim,
  ProductStockEntry,
  StockReservationLine,
} from '../../shared/types.ts';
import {
  appendAuditLog,
  DEFAULT_BACKEND_SHOP_ID,
  loadBackendState,
  saveBackendStateLocally,
  type IdempotencyRecord,
  type ServerAuditEntry,
  type ServerLookbookFrame,
  type ServerOrderRecord,
  type ServerShopLocation,
  type ServerTeamAccessEntry,
  type ServerTeamInviteRecord,
  type ServerWaitlistEntry,
} from '../store.ts';
import { orderBelongsToBranch, sanitizeBranchId } from './shops.ts';
import {
  getAllProductStockSnapshot as getLocalStockSnapshot,
  reserveAndDecrementStock,
  restoreStockForLines,
  updateProductStockLevel,
} from './stock.ts';
import { isSupabaseBackendConfigured } from './supabase.ts';
import {
  anonymizeFinalizedOrdersForUserInSupabase,
  cancelOrderViaSupabaseRpc,
  commitOrderViaSupabaseRpc,
  countOrdersFromSupabase,
  deleteClothFromSupabase,
  deleteInProgressIdempotencyInSupabase,
  deleteLookbookFrameFromSupabase,
  deleteShopLocationFromSupabase,
  deleteStyledFitFromSupabase,
  deleteTeamMemberByEmailFromSupabase,
  deleteWaitlistByUserIdFromSupabase,
  findClothByIdFromSupabase,
  findIdempotencyFromSupabase,
  findLookbookFrameByIdFromSupabase,
  findOrderByBraintreeRefFromSupabase,
  findOrderByIdempotencyKeyFromSupabase,
  findOrderByIdOrNumberFromSupabase,
  findOrderByNumberCaseInsensitiveFromSupabase,
  findOrderByVerificationOrNumberFromSupabase,
  findProductStockFromSupabase,
  findStyledFitByIdFromSupabase,
  findTeamInviteByTokenHashFromSupabase,
  findTeamMemberByEmailFromSupabase,
  findWaitlistEntryByUserIdFromSupabase,
  insertAuditLogToSupabase,
  listActiveOrdersForUserFromSupabase,
  listAuditLogsFromSupabase,
  listClothesFromSupabase,
  listLookbookFromSupabase,
  listOpenCodOrdersFromSupabase,
  listOrdersFromSupabase,
  listProductStockFromSupabase,
  listStyledFitsFromSupabase,
  listTeamInvitesFromSupabase,
  listTeamMembersFromSupabase,
  listWaitlistFromSupabase,
  loadShopsAndSettingsFromSupabase,
  parseClothRowToProductItem,
  revokePendingTeamInvitesForEmailInSupabase,
  saveStoreSettingsToSupabase,
  updateIdempotencyStatusByOrderIdInSupabase,
  upsertClothToSupabase,
  upsertIdempotencyToSupabase,
  upsertLookbookFrameToSupabase,
  upsertOrderToSupabase,
  upsertProductStockToSupabase,
  upsertShopLocationToSupabase,
  upsertStyledFitToSupabase,
  upsertTeamInviteToSupabase,
  upsertTeamMemberToSupabase,
  upsertWaitlistEntryToSupabase,
  type AtomicOrderRpcOutcome,
} from './supabaseStore.ts';

function shouldUseSupabaseDatabase(operation = 'store operation'): boolean {
  if (isSupabaseBackendConfigured()) {
    return true;
  }
  if (process.env.NODE_ENV === 'production') {
    throw new Error(
      `PRODUCTION_DATABASE_REQUIRED: Refused local storage fallback for ${operation} in production.`
    );
  }
  return false;
}

function buildAuditEntry(
  entry: Omit<ServerAuditEntry, 'id' | 'createdAtMs'>
): ServerAuditEntry {
  return {
    id: `aud_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
    createdAtMs: Date.now(),
    ...entry,
  };
}

export async function appendAuditRepo(
  entry: Omit<ServerAuditEntry, 'id' | 'createdAtMs'>
): Promise<ServerAuditEntry> {
  if (shouldUseSupabaseDatabase('appendAuditRepo')) {
    const full = buildAuditEntry(entry);
    await insertAuditLogToSupabase(full);
    return full;
  }
  const state = loadBackendState();
  const full = appendAuditLog(state, entry);
  saveBackendStateLocally(state);
  return full;
}

export async function listAuditLogsRepo(
  branchId?: string,
  limit = 150
): Promise<ServerAuditEntry[]> {
  if (shouldUseSupabaseDatabase()) {
    return listAuditLogsFromSupabase(branchId, limit);
  }
  const state = loadBackendState();
  const logs = branchId
    ? state.auditLogs.filter(
        (entry) =>
          (sanitizeBranchId(entry.branchId) || DEFAULT_BACKEND_SHOP_ID) === branchId
      )
    : state.auditLogs;
  return logs.slice(0, limit);
}

// ---------------------------------------------------------------------------
// Shops & Store Settings
// ---------------------------------------------------------------------------

export async function getResolvedShopsStateRepo(): Promise<{
  shops: ShopLocation[];
  activeShopId: string;
  activeShop: ShopLocation;
  deletedDefaultIds: string[];
  deletedDefaultLookbookIds: string[];
  customShops: ServerShopLocation[];
}> {
  if (shouldUseSupabaseDatabase()) {
    const raw = await loadShopsAndSettingsFromSupabase();
    const shops = mergeShopLocations(
      DEFAULT_SHOP_LOCATIONS,
      raw.shops,
      raw.deletedDefaultShopIds
    );
    const activeShop = resolveActiveShop(shops, raw.activeShopId);
    return {
      shops,
      activeShopId: activeShop.id,
      activeShop,
      deletedDefaultIds: raw.deletedDefaultShopIds,
      deletedDefaultLookbookIds: raw.deletedDefaultLookbookIds,
      customShops: raw.shops,
    };
  }

  const state = loadBackendState();
  const shops = mergeShopLocations(
    DEFAULT_SHOP_LOCATIONS,
    state.shops,
    state.deletedDefaultShopIds
  );
  const activeShop = resolveActiveShop(shops, state.activeShopId);
  return {
    shops,
    activeShopId: activeShop.id,
    activeShop,
    deletedDefaultIds: state.deletedDefaultShopIds,
    deletedDefaultLookbookIds: state.deletedDefaultLookbookIds,
    customShops: state.shops,
  };
}

export async function resolveBranchInfoRepo(
  requestedBranchId?: unknown,
  fallbackToActiveShop = false
): Promise<{
  branchId: string;
  branchName: string;
  country: string;
  coordinates: { lng: number; lat: number };
}> {
  const resolved = await getResolvedShopsStateRepo();
  const candidate = sanitizeBranchId(requestedBranchId);
  if (candidate) {
    const matched = resolved.shops.find((s) => s.id === candidate);
    if (matched) {
      return {
        branchId: matched.id,
        branchName: (matched.shortLabel || matched.name || matched.id).toUpperCase(),
        country: matched.country,
        coordinates: matched.coordinates,
      };
    }
  }
  if (fallbackToActiveShop) {
    return {
      branchId: resolved.activeShop.id,
      branchName: (
        resolved.activeShop.shortLabel ||
        resolved.activeShop.name ||
        resolved.activeShop.id
      ).toUpperCase(),
      country: resolved.activeShop.country,
      coordinates: resolved.activeShop.coordinates,
    };
  }
  const defaultShop =
    resolved.shops.find((s) => s.id === DEFAULT_BACKEND_SHOP_ID) || resolved.activeShop;
  return {
    branchId: candidate || defaultShop.id,
    branchName: (
      defaultShop.shortLabel ||
      defaultShop.name ||
      defaultShop.id
    ).toUpperCase(),
    country: defaultShop.country,
    coordinates: defaultShop.coordinates,
  };
}

export async function setActiveShopRepo(shopId: string): Promise<void> {
  if (shouldUseSupabaseDatabase()) {
    const resolved = await getResolvedShopsStateRepo();
    await saveStoreSettingsToSupabase({
      activeShopId: shopId,
      deletedDefaultShopIds: resolved.deletedDefaultIds,
      deletedDefaultLookbookIds: resolved.deletedDefaultLookbookIds,
    });
    return;
  }
  const state = loadBackendState();
  state.activeShopId = shopId;
  saveBackendStateLocally(state);
}

export async function upsertShopRepo(
  savedShop: ServerShopLocation,
  setActive: boolean
): Promise<void> {
  if (shouldUseSupabaseDatabase()) {
    const resolved = await getResolvedShopsStateRepo();
    await upsertShopLocationToSupabase(savedShop);
    const nextDeleted = resolved.deletedDefaultIds.filter((id) => id !== savedShop.id);
    const nextActive = setActive ? savedShop.id : resolved.activeShopId;
    if (nextDeleted.length !== resolved.deletedDefaultIds.length || setActive) {
      await saveStoreSettingsToSupabase({
        activeShopId: nextActive,
        deletedDefaultShopIds: nextDeleted,
        deletedDefaultLookbookIds: resolved.deletedDefaultLookbookIds,
      });
    }
    return;
  }

  const state = loadBackendState();
  const idx = state.shops.findIndex((s) => s.id === savedShop.id);
  if (idx >= 0) {
    state.shops[idx] = savedShop;
  } else {
    state.shops.push(savedShop);
  }
  state.deletedDefaultShopIds = state.deletedDefaultShopIds.filter(
    (deletedId) => deletedId !== savedShop.id
  );
  if (setActive) {
    state.activeShopId = savedShop.id;
  }
  saveBackendStateLocally(state);
}

export async function restoreDefaultShopsRepo(): Promise<number> {
  if (shouldUseSupabaseDatabase()) {
    const resolved = await getResolvedShopsStateRepo();
    const count = resolved.deletedDefaultIds.length;
    if (count > 0) {
      await saveStoreSettingsToSupabase({
        activeShopId: resolved.activeShopId,
        deletedDefaultShopIds: [],
        deletedDefaultLookbookIds: resolved.deletedDefaultLookbookIds,
      });
    }
    return count;
  }
  const state = loadBackendState();
  const count = state.deletedDefaultShopIds.length;
  state.deletedDefaultShopIds = [];
  if (count > 0) saveBackendStateLocally(state);
  return count;
}

export async function removeShopRepo(shopId: string) {
  if (shouldUseSupabaseDatabase()) {
    const resolved = await getResolvedShopsStateRepo();
    const outcome = removeShopFromState({
      customShops: resolved.customShops,
      deletedDefaultIds: resolved.deletedDefaultIds,
      activeShopId: resolved.activeShopId,
      shopIdToRemove: shopId,
    });
    if (outcome.ok === false) return outcome;
    await deleteShopLocationFromSupabase(shopId);
    await saveStoreSettingsToSupabase({
      activeShopId: outcome.activeShopId,
      deletedDefaultShopIds: outcome.deletedDefaultIds,
      deletedDefaultLookbookIds: resolved.deletedDefaultLookbookIds,
    });
    return outcome;
  }

  const state = loadBackendState();
  const outcome = removeShopFromState({
    customShops: state.shops,
    deletedDefaultIds: state.deletedDefaultShopIds,
    activeShopId: state.activeShopId,
    shopIdToRemove: shopId,
  });
  if (outcome.ok === false) return outcome;
  state.shops = outcome.customShops as ServerShopLocation[];
  state.deletedDefaultShopIds = outcome.deletedDefaultIds;
  state.activeShopId = outcome.activeShopId;
  saveBackendStateLocally(state);
  return outcome;
}

// ---------------------------------------------------------------------------
// Team Members & Invites
// ---------------------------------------------------------------------------

export async function findTeamMemberByEmailRepo(
  email: string
): Promise<ServerTeamAccessEntry | null> {
  if (shouldUseSupabaseDatabase()) {
    return findTeamMemberByEmailFromSupabase(email);
  }
  const state = loadBackendState();
  return (
    state.teamAccess.find((m) => m.email.toLowerCase() === email.toLowerCase()) ?? null
  );
}

export async function listTeamMembersRepo(): Promise<ServerTeamAccessEntry[]> {
  if (shouldUseSupabaseDatabase()) {
    return listTeamMembersFromSupabase();
  }
  return loadBackendState().teamAccess;
}

export async function upsertTeamMemberRepo(
  member: ServerTeamAccessEntry
): Promise<void> {
  if (shouldUseSupabaseDatabase()) {
    await upsertTeamMemberToSupabase(member);
    return;
  }
  const state = loadBackendState();
  const idx = state.teamAccess.findIndex(
    (entry) => entry.email.toLowerCase() === member.email.toLowerCase()
  );
  if (idx >= 0) {
    state.teamAccess[idx] = member;
  } else {
    state.teamAccess.push(member);
  }
  saveBackendStateLocally(state);
}

export async function deleteTeamMemberRepo(email: string): Promise<void> {
  if (shouldUseSupabaseDatabase()) {
    await deleteTeamMemberByEmailFromSupabase(email);
    return;
  }
  const state = loadBackendState();
  state.teamAccess = state.teamAccess.filter(
    (entry) => entry.email.toLowerCase() !== email.toLowerCase()
  );
  saveBackendStateLocally(state);
}

export async function listTeamInvitesRepo(limit = 500): Promise<ServerTeamInviteRecord[]> {
  if (shouldUseSupabaseDatabase()) {
    return listTeamInvitesFromSupabase(limit);
  }
  return loadBackendState().teamInvites;
}

export async function findTeamInviteByTokenHashRepo(
  tokenHash: string
): Promise<ServerTeamInviteRecord | null> {
  if (shouldUseSupabaseDatabase()) {
    return findTeamInviteByTokenHashFromSupabase(tokenHash);
  }
  const state = loadBackendState();
  return state.teamInvites.find((inv) => inv.tokenHash === tokenHash) ?? null;
}

export async function upsertTeamInviteRepo(invite: ServerTeamInviteRecord): Promise<void> {
  if (shouldUseSupabaseDatabase()) {
    await upsertTeamInviteToSupabase(invite);
    return;
  }
  const state = loadBackendState();
  const idx = state.teamInvites.findIndex((i) => i.id === invite.id);
  if (idx >= 0) {
    state.teamInvites[idx] = invite;
  } else {
    state.teamInvites.unshift(invite);
    if (state.teamInvites.length > 500) {
      state.teamInvites = state.teamInvites.slice(0, 500);
    }
  }
  saveBackendStateLocally(state);
}

export async function revokePendingTeamInvitesForEmailRepo(
  email: string,
  nowMs: number
): Promise<number> {
  if (shouldUseSupabaseDatabase()) {
    return revokePendingTeamInvitesForEmailInSupabase(email, nowMs);
  }
  const state = loadBackendState();
  let revokedCount = 0;
  for (const inv of state.teamInvites) {
    if (inv.email.toLowerCase() === email.toLowerCase() && !inv.consumedAtMs && !inv.revokedAtMs) {
      inv.revokedAtMs = nowMs;
      revokedCount += 1;
    }
  }
  if (revokedCount > 0) saveBackendStateLocally(state);
  return revokedCount;
}

// ---------------------------------------------------------------------------
// Orders & Idempotency
// ---------------------------------------------------------------------------

export async function findIdempotencyRepo(
  key: string,
  route: string
): Promise<IdempotencyRecord | null> {
  if (shouldUseSupabaseDatabase()) {
    return findIdempotencyFromSupabase(key, route);
  }
  const state = loadBackendState();
  return state.idempotencyRecords.find((r) => r.key === key && r.route === route) ?? null;
}

export async function upsertIdempotencyRepo(rec: IdempotencyRecord): Promise<void> {
  if (shouldUseSupabaseDatabase()) {
    await upsertIdempotencyToSupabase(rec);
    return;
  }
  const state = loadBackendState();
  const idx = state.idempotencyRecords.findIndex(
    (r) => r.key === rec.key && r.route === rec.route
  );
  if (idx >= 0) {
    state.idempotencyRecords[idx] = rec;
  } else {
    state.idempotencyRecords.unshift(rec);
    if (state.idempotencyRecords.length > 500) {
      state.idempotencyRecords.length = 500;
    }
  }
  saveBackendStateLocally(state);
}

export async function updateIdempotencyStatusByOrderIdRepo(
  orderId: string,
  status: IdempotencyRecord['status'],
  nowMs: number
): Promise<void> {
  if (shouldUseSupabaseDatabase()) {
    await updateIdempotencyStatusByOrderIdInSupabase(orderId, status, nowMs);
    return;
  }
  const state = loadBackendState();
  for (const idRec of state.idempotencyRecords) {
    if (idRec.orderId === orderId) {
      idRec.status = status;
      idRec.updatedAtMs = nowMs;
    }
  }
  saveBackendStateLocally(state);
}

export async function deleteInProgressIdempotencyRepo(
  key: string,
  route: string,
  orderId: string
): Promise<void> {
  if (shouldUseSupabaseDatabase()) {
    await deleteInProgressIdempotencyInSupabase(key, route, orderId);
    return;
  }
  const state = loadBackendState();
  const idx = state.idempotencyRecords.findIndex(
    (rec) =>
      rec.key === key &&
      rec.route === route &&
      rec.orderId === orderId &&
      rec.status === 'IN_PROGRESS'
  );
  if (idx >= 0) {
    state.idempotencyRecords.splice(idx, 1);
    saveBackendStateLocally(state);
  }
}

export async function findOrderByIdOrNumberRepo(
  idOrNumber: string
): Promise<ServerOrderRecord | null> {
  if (shouldUseSupabaseDatabase()) {
    return findOrderByIdOrNumberFromSupabase(idOrNumber);
  }
  const state = loadBackendState();
  return (
    state.orders.find((o) => o.id === idOrNumber || o.orderNumber === idOrNumber) ?? null
  );
}

export async function findOrderByNumberCaseInsensitiveRepo(
  orderNumber: string
): Promise<ServerOrderRecord | null> {
  if (shouldUseSupabaseDatabase()) {
    return findOrderByNumberCaseInsensitiveFromSupabase(orderNumber);
  }
  const target = orderNumber.toUpperCase();
  return (
    loadBackendState().orders.find((o) => o.orderNumber.toUpperCase() === target) ?? null
  );
}

export async function findOrderByVerificationOrNumberRepo(
  rawCode: string,
  prefixed: string
): Promise<ServerOrderRecord | null> {
  if (shouldUseSupabaseDatabase()) {
    return findOrderByVerificationOrNumberFromSupabase(rawCode, prefixed);
  }
  return (
    loadBackendState().orders.find((item) => {
      const itemCode = item.verificationCode.toUpperCase();
      const itemOrderNo = item.orderNumber.toUpperCase();
      return (
        itemCode === rawCode ||
        itemCode === prefixed ||
        itemOrderNo === rawCode ||
        itemOrderNo === prefixed
      );
    }) ?? null
  );
}

export async function findOrderByBraintreeRefRepo(
  txId?: string,
  orderNumber?: string
): Promise<ServerOrderRecord | null> {
  if (shouldUseSupabaseDatabase()) {
    return findOrderByBraintreeRefFromSupabase(txId, orderNumber);
  }
  return (
    loadBackendState().orders.find(
      (item) =>
        (txId && item.braintreeTransactionId === txId) ||
        (orderNumber && item.orderNumber === orderNumber)
    ) ?? null
  );
}

export async function findOrderByIdempotencyKeyRepo(
  key: string,
  paymentMethod?: string
): Promise<ServerOrderRecord | null> {
  if (shouldUseSupabaseDatabase()) {
    return findOrderByIdempotencyKeyFromSupabase(key, paymentMethod);
  }
  return (
    loadBackendState().orders.find(
      (o) =>
        o.idempotencyKey === key &&
        (!paymentMethod || o.paymentMethod === paymentMethod)
    ) ?? null
  );
}

export async function listOrdersRepo(filter?: {
  buyerUid?: string;
  branchId?: string;
  fulfillmentType?: 'DELIVERY' | 'PICKUP';
  excludeCancelled?: boolean;
  paymentStatuses?: string[];
}): Promise<ServerOrderRecord[]> {
  if (shouldUseSupabaseDatabase()) {
    return listOrdersFromSupabase(filter);
  }
  let orders = loadBackendState().orders;
  if (filter?.buyerUid) {
    orders = orders.filter((o) => o.buyerUid === filter.buyerUid);
  }
  if (filter?.branchId) {
    orders = orders.filter((o) => orderBelongsToBranch(o, filter.branchId!));
  }
  if (filter?.fulfillmentType) {
    orders = orders.filter((o) => o.fulfillmentType === filter.fulfillmentType);
  }
  if (filter?.excludeCancelled) {
    orders = orders.filter((o) => o.status !== 'CANCELLED');
  }
  if (filter?.paymentStatuses && filter.paymentStatuses.length > 0) {
    const allowed = new Set(filter.paymentStatuses);
    orders = orders.filter((o) => allowed.has(o.paymentStatus));
  }
  return orders;
}

export async function countOrdersForHealthRepo(): Promise<number> {
  if (shouldUseSupabaseDatabase('countOrdersForHealthRepo')) {
    return countOrdersFromSupabase();
  }
  return loadBackendState().orders.length;
}

export async function listOpenCodOrdersRepo(): Promise<ServerOrderRecord[]> {
  if (shouldUseSupabaseDatabase()) {
    return listOpenCodOrdersFromSupabase();
  }
  return loadBackendState().orders.filter(
    (order) =>
      order.paymentMethod === 'PAY_CARRIER_AT_ARRIVAL' &&
      order.status !== 'COMPLETED' &&
      order.status !== 'CANCELLED'
  );
}

export async function upsertOrderRepo(order: ServerOrderRecord): Promise<void> {
  if (shouldUseSupabaseDatabase()) {
    await upsertOrderToSupabase(order);
    return;
  }
  const state = loadBackendState();
  const idx = state.orders.findIndex((o) => o.id === order.id);
  if (idx >= 0) {
    state.orders[idx] = order;
  } else {
    state.orders.unshift(order);
  }
  saveBackendStateLocally(state);
}

export async function listActiveOrdersForUserRepo(
  buyerUid: string
): Promise<ServerOrderRecord[]> {
  if (shouldUseSupabaseDatabase()) {
    return listActiveOrdersForUserFromSupabase(buyerUid);
  }
  return loadBackendState().orders.filter(
    (order) =>
      order.buyerUid === buyerUid &&
      order.status !== 'COMPLETED' &&
      order.status !== 'CANCELLED'
  );
}

export async function anonymizeUserDataOnAccountDeleteRepo(
  buyerUid: string,
  email: string,
  nowMs: number
): Promise<number> {
  if (shouldUseSupabaseDatabase()) {
    const scrubbedOrders = await anonymizeFinalizedOrdersForUserInSupabase(buyerUid, nowMs);
    await deleteWaitlistByUserIdFromSupabase(buyerUid);
    if (email) {
      await deleteTeamMemberByEmailFromSupabase(email);
      await revokePendingTeamInvitesForEmailInSupabase(email, nowMs);
    }
    return scrubbedOrders;
  }

  const state = loadBackendState();
  let scrubbedOrders = 0;
  state.orders = state.orders.map((order) => {
    if (order.buyerUid !== buyerUid) return order;
    if (order.status !== 'COMPLETED' && order.status !== 'CANCELLED') return order;
    scrubbedOrders += 1;
    const next = { ...order };
    next.buyerUid = 'deleted-user';
    next.customerName = 'Deleted Customer';
    next.email = 'deleted@redacted.local';
    delete next.customerPhone;
    next.shippingAddress = 'Redacted upon account deletion';
    delete next.deliveryNote;
    delete next.deliveryCoordinates;
    next.updatedAtMs = nowMs;
    return next;
  });
  state.waitlist = state.waitlist.filter((entry) => entry.userId !== buyerUid);
  if (email) {
    const norm = email.toLowerCase();
    state.teamAccess = state.teamAccess.filter((e) => e.email.toLowerCase() !== norm);
    state.teamInvites = state.teamInvites.map((inv) =>
      inv.email.toLowerCase() === norm && !inv.revokedAtMs
        ? { ...inv, revokedAtMs: nowMs }
        : inv
    );
  }
  saveBackendStateLocally(state);
  return scrubbedOrders;
}

// ---------------------------------------------------------------------------
// Stock & Atomic Order Commit / Cancel
// ---------------------------------------------------------------------------

export async function getAllProductStockSnapshotRepo(): Promise<
  Record<string, ProductStockEntry>
> {
  if (shouldUseSupabaseDatabase()) {
    const dbStock = await listProductStockFromSupabase();
    const rows = await listClothesFromSupabase();
    const extraPublished = rows
      .map(parseClothRowToProductItem)
      .filter((p): p is ProductItem => p !== null);

    const snapshot: Record<string, ProductStockEntry> = {};
    for (const item of [...ALL_CLOTHES, ...extraPublished]) {
      const existing = dbStock[item.id];
      const defaultStock =
        typeof item.stock === 'number' && Number.isFinite(item.stock)
          ? Math.max(0, Math.round(item.stock))
          : item.sizeStock
            ? Object.values(item.sizeStock).reduce((s, v) => s + Math.max(0, v), 0)
            : 0;
      const defaultVariantStock =
        item.colorVariants && item.colorVariants.length > 0
          ? Object.fromEntries(
              item.colorVariants
                .filter((v) => v.sizeStock && Object.keys(v.sizeStock).length > 0)
                .map((v) => [v.id, { ...v.sizeStock! }])
            )
          : undefined;
      snapshot[item.id] = existing ?? {
        productId: item.id,
        stock: defaultStock,
        ...(item.sizeStock ? { sizeStock: { ...item.sizeStock } } : {}),
        ...(defaultVariantStock && Object.keys(defaultVariantStock).length > 0
          ? { variantStock: defaultVariantStock }
          : {}),
        updatedAtMs: 0,
      };
    }
    for (const [id, entry] of Object.entries(dbStock)) {
      if (!snapshot[id]) snapshot[id] = entry;
    }
    return snapshot;
  }

  const state = loadBackendState();
  const extraPublished = (state.localClothes ?? [])
    .map(parseClothRowToProductItem)
    .filter((p): p is ProductItem => p !== null);
  return getLocalStockSnapshot(state, extraPublished);
}

export async function updateProductStockLevelRepo(
  productId: string,
  input: {
    stock?: number;
    sizeStock?: Record<string, number>;
    variantStock?: Record<string, Record<string, number>>;
  }
): Promise<ProductStockEntry> {
  if (shouldUseSupabaseDatabase()) {
    const existing = await findProductStockFromSupabase(productId);
    const now = Date.now();
    let cleanedVariantStock: Record<string, Record<string, number>> | undefined;
    if (input.variantStock) {
      const cleaned: Record<string, Record<string, number>> = {};
      for (const [vid, sizeMap] of Object.entries(input.variantStock)) {
        if (!vid || !sizeMap || typeof sizeMap !== 'object') continue;
        const sizes: Record<string, number> = {};
        for (const [sk, sv] of Object.entries(sizeMap)) {
          sizes[sk] = Math.max(0, Math.min(100000, Math.round(Number(sv) || 0)));
        }
        if (Object.keys(sizes).length > 0) cleaned[vid] = sizes;
      }
      if (Object.keys(cleaned).length > 0) cleanedVariantStock = cleaned;
    } else if (existing?.variantStock) {
      cleanedVariantStock = existing.variantStock;
    }

    let nextEntry: ProductStockEntry;
    if (input.sizeStock && Object.keys(input.sizeStock).length > 0) {
      const cleaned: Record<string, number> = {};
      let total = 0;
      for (const [k, v] of Object.entries(input.sizeStock)) {
        const safe = Math.max(0, Math.min(100000, Math.round(Number(v) || 0)));
        cleaned[k] = safe;
        total += safe;
      }
      nextEntry = {
        productId,
        stock: total,
        sizeStock: cleaned,
        ...(cleanedVariantStock ? { variantStock: cleanedVariantStock } : {}),
        updatedAtMs: now,
      };
    } else if (typeof input.stock === 'number' && Number.isFinite(input.stock)) {
      nextEntry = {
        productId,
        stock: Math.max(0, Math.min(100000, Math.round(input.stock))),
        ...(cleanedVariantStock ? { variantStock: cleanedVariantStock } : {}),
        updatedAtMs: now,
      };
    } else if (existing) {
      nextEntry = {
        ...existing,
        ...(cleanedVariantStock ? { variantStock: cleanedVariantStock } : {}),
        updatedAtMs: now,
      };
    } else {
      const catalogMatch = ALL_CLOTHES.find((c) => c.id === productId);
      const defaultStock =
        typeof catalogMatch?.stock === 'number'
          ? Math.max(0, Math.round(catalogMatch.stock))
          : 0;
      nextEntry = {
        productId,
        stock: defaultStock,
        ...(catalogMatch?.sizeStock ? { sizeStock: { ...catalogMatch.sizeStock } } : {}),
        ...(cleanedVariantStock ? { variantStock: cleanedVariantStock } : {}),
        updatedAtMs: now,
      };
    }
    await upsertProductStockToSupabase(nextEntry);
    return nextEntry;
  }

  const state = loadBackendState();
  const entry = updateProductStockLevel(state, productId, input);
  saveBackendStateLocally(state);
  return entry;
}

export async function commitAtomicOrderRepo(params: {
  idempotencyKey: string;
  route: 'cod' | 'braintree';
  idempotencyStatus: 'IN_PROGRESS' | 'PENDING_GATEWAY' | 'COMPLETED';
  order: ServerOrderRecord;
  lines: StockReservationLine[];
  extraProducts?: ProductItem[];
  auditEntry?: Omit<ServerAuditEntry, 'id' | 'createdAtMs'> | null;
  exclusiveClaim?: ExclusiveOrderClaim | null;
}): Promise<AtomicOrderRpcOutcome> {
  const fullAudit: ServerAuditEntry | null = params.auditEntry
    ? buildAuditEntry(params.auditEntry)
    : null;

  if (shouldUseSupabaseDatabase()) {
    return commitOrderViaSupabaseRpc({
      idempotencyKey: params.idempotencyKey,
      route: params.route,
      idempotencyStatus: params.idempotencyStatus,
      order: params.order,
      lines: params.lines,
      extraProducts: params.extraProducts,
      auditEntry: fullAudit,
      exclusiveClaim: params.exclusiveClaim,
    });
  }

  // Local unconfigured dev / unit-test transactional equivalent:
  // stage every read and write on a full clone so any failure leaves persisted state untouched.
  const draftState = structuredClone(loadBackendState());
  const now = Date.now();
  if (!params.idempotencyKey?.trim() || !params.order?.id?.trim()) {
    return {
      ok: false,
      code: 'TX_FAILED',
      error: 'Missing order or idempotency key.',
    };
  }
  if (
    !Array.isArray(params.lines) ||
    params.lines.length === 0 ||
    params.lines.some(
      (line) =>
        !line.productId?.trim() ||
        !line.size?.trim() ||
        !Number.isFinite(line.quantity) ||
        line.quantity <= 0
    )
  ) {
    return {
      ok: false,
      code: 'TX_FAILED',
      error: 'Order must include valid product, size, and positive quantity lines.',
    };
  }

  const dupIdemp = draftState.idempotencyRecords.find(
    (rec) =>
      rec.key === params.idempotencyKey &&
      rec.route === params.route &&
      rec.orderId !== params.order.id &&
      (rec.status === 'IN_PROGRESS' ||
        rec.status === 'PENDING_GATEWAY' ||
        rec.status === 'COMPLETED')
  );
  if (dupIdemp) {
    return {
      ok: false,
      code: 'DUPLICATE_ORDER_SUBMISSION',
      orderId: dupIdemp.orderId,
    };
  }

  let matchedWaitlistIdx = -1;
  if (params.exclusiveClaim) {
    matchedWaitlistIdx = draftState.waitlist.findIndex(
      (entry) => entry.userId === params.exclusiveClaim!.userId
    );
    const wl = matchedWaitlistIdx >= 0 ? draftState.waitlist[matchedWaitlistIdx]! : null;
    if (!wl || wl.status !== 'INVITED') {
      return { ok: false, code: 'EXCLUSIVE_ACCESS_REQUIRED' };
    }
    if (
      params.exclusiveClaim.dropId &&
      wl.dropId &&
      wl.dropId !== params.exclusiveClaim.dropId
    ) {
      return { ok: false, code: 'EXCLUSIVE_ACCESS_REQUIRED' };
    }
    if (!wl.expiresAtMs || wl.expiresAtMs <= now) {
      return { ok: false, code: 'EXCLUSIVE_INVITE_EXPIRED' };
    }
    const maxUnits = wl.maxUnits ?? 0;
    const claimed = wl.unitsClaimed ?? 0;
    if (claimed + params.exclusiveClaim.units > maxUnits) {
      return {
        ok: false,
        code: 'EXCLUSIVE_ALLOCATION_EXHAUSTED',
        maxUnits,
        unitsClaimed: claimed,
        requestedUnits: params.exclusiveClaim.units,
      };
    }
  }

  const stockRes = reserveAndDecrementStock(draftState, params.lines, params.extraProducts);
  if (stockRes.ok === false) {
    return {
      ok: false,
      code: 'INSUFFICIENT_STOCK',
      productId: stockRes.productId,
      available: stockRes.available,
      requested: stockRes.requested,
    };
  }

  if (
    draftState.orders.some(
      (o) => o.id === params.order.id || o.orderNumber === params.order.orderNumber
    )
  ) {
    return {
      ok: false,
      code: 'TX_FAILED',
      error: `Duplicate order identifier or order number (${params.order.orderNumber}).`,
    };
  }

  if (matchedWaitlistIdx >= 0 && params.exclusiveClaim) {
    const wl = draftState.waitlist[matchedWaitlistIdx]!;
    draftState.waitlist[matchedWaitlistIdx] = {
      ...wl,
      unitsClaimed: (wl.unitsClaimed ?? 0) + params.exclusiveClaim.units,
      updatedAtMs: now,
    };
  }

  draftState.orders.unshift(params.order);
  const existingIdempIdx = draftState.idempotencyRecords.findIndex(
    (rec) => rec.key === params.idempotencyKey && rec.route === params.route
  );
  const nextIdemp: IdempotencyRecord = {
    key: params.idempotencyKey,
    route: params.route,
    orderId: params.order.id,
    buyerUid: params.order.buyerUid,
    email: params.order.email,
    createdAtMs:
      existingIdempIdx >= 0
        ? draftState.idempotencyRecords[existingIdempIdx]!.createdAtMs
        : now,
    updatedAtMs: now,
    status: params.idempotencyStatus,
  };
  if (existingIdempIdx >= 0) {
    draftState.idempotencyRecords[existingIdempIdx] = nextIdemp;
  } else {
    draftState.idempotencyRecords.unshift(nextIdemp);
  }
  if (fullAudit) {
    draftState.auditLogs.unshift(fullAudit);
  }
  saveBackendStateLocally(draftState);
  return { ok: true, orderId: params.order.id };
}

export async function cancelAtomicOrderRepo(params: {
  orderIdOrNumber: string;
  nextPaymentStatus: ServerOrderRecord['paymentStatus'];
  cancelledBy: string;
  cancelReason: string;
  refundReferenceId?: string;
  refundedAtMs?: number;
  nowMs: number;
  auditEntry?: Omit<ServerAuditEntry, 'id' | 'createdAtMs'> | null;
}): Promise<{
  ok: boolean;
  alreadyCancelled?: boolean;
  restoredUnits?: number;
  order?: ServerOrderRecord;
}> {
  const fullAudit: ServerAuditEntry | null = params.auditEntry
    ? buildAuditEntry(params.auditEntry)
    : null;

  if (shouldUseSupabaseDatabase()) {
    const rpcRes = await cancelOrderViaSupabaseRpc({
      orderIdOrNumber: params.orderIdOrNumber,
      nextPaymentStatus: params.nextPaymentStatus,
      cancelledBy: params.cancelledBy,
      cancelReason: params.cancelReason,
      refundReferenceId: params.refundReferenceId,
      refundedAtMs: params.refundedAtMs,
      nowMs: params.nowMs,
      auditEntry: fullAudit,
    });
    if (!rpcRes.ok) return { ok: false };
    const updatedOrder = await findOrderByIdOrNumberFromSupabase(params.orderIdOrNumber);
    return {
      ok: true,
      alreadyCancelled: rpcRes.alreadyCancelled,
      restoredUnits: rpcRes.restoredUnits,
      ...(updatedOrder ? { order: updatedOrder } : {}),
    };
  }

  const state = loadBackendState();
  const idx = state.orders.findIndex(
    (item) =>
      item.id === params.orderIdOrNumber || item.orderNumber === params.orderIdOrNumber
  );
  if (idx < 0) return { ok: false };
  const target = state.orders[idx]!;
  if (target.status === 'CANCELLED') {
    return { ok: true, alreadyCancelled: true, restoredUnits: 0, order: target };
  }

  const extraPublished = (state.localClothes ?? [])
    .map(parseClothRowToProductItem)
    .filter((p): p is ProductItem => p !== null);

  const restoredUnits = restoreStockForLines(
    state,
    target.items.map((item) => ({
      productId: item.productId,
      size: item.size,
      ...(item.colorVariantId ? { colorVariantId: item.colorVariantId } : {}),
      quantity: item.quantity,
    })),
    extraPublished
  );

  if (target.exclusiveClaim && target.exclusiveClaim.units > 0) {
    const wlIdx = state.waitlist.findIndex(
      (entry) =>
        entry.userId === target.exclusiveClaim!.userId &&
        (!target.exclusiveClaim!.dropId || entry.dropId === target.exclusiveClaim!.dropId)
    );
    if (wlIdx >= 0) {
      const wl = state.waitlist[wlIdx]!;
      state.waitlist[wlIdx] = {
        ...wl,
        unitsClaimed: Math.max(0, (wl.unitsClaimed ?? 0) - target.exclusiveClaim.units),
        updatedAtMs: params.nowMs,
      };
    }
  }

  const updated: ServerOrderRecord = {
    ...target,
    status: 'CANCELLED',
    paymentStatus: params.nextPaymentStatus,
    ...(params.refundReferenceId ? { refundReferenceId: params.refundReferenceId } : {}),
    ...(params.refundedAtMs ? { refundedAtMs: params.refundedAtMs } : {}),
    updatedAtMs: params.nowMs,
    cancelledAtMs: params.nowMs,
    cancelledBy: params.cancelledBy,
    cancelReason: params.cancelReason,
  };
  state.orders[idx] = updated;

  for (const idRec of state.idempotencyRecords) {
    if (
      idRec.orderId === updated.id &&
      (idRec.status === 'IN_PROGRESS' || idRec.status === 'PENDING_GATEWAY')
    ) {
      idRec.status = 'FAILED';
      idRec.updatedAtMs = params.nowMs;
    }
  }

  if (fullAudit) {
    state.auditLogs.unshift(fullAudit);
  }
  saveBackendStateLocally(state);
  return { ok: true, alreadyCancelled: false, restoredUnits, order: updated };
}

// ---------------------------------------------------------------------------
// Exclusive Waitlist
// ---------------------------------------------------------------------------

export async function findWaitlistByUserIdRepo(
  userId: string
): Promise<ServerWaitlistEntry | null> {
  if (shouldUseSupabaseDatabase()) {
    return findWaitlistEntryByUserIdFromSupabase(userId);
  }
  return loadBackendState().waitlist.find((w) => w.userId === userId) ?? null;
}

export async function listWaitlistRepo(): Promise<ServerWaitlistEntry[]> {
  if (shouldUseSupabaseDatabase()) {
    return listWaitlistFromSupabase();
  }
  return loadBackendState().waitlist;
}

export async function upsertWaitlistEntryRepo(entry: ServerWaitlistEntry): Promise<void> {
  if (shouldUseSupabaseDatabase()) {
    await upsertWaitlistEntryToSupabase(entry);
    return;
  }
  const state = loadBackendState();
  const idx = state.waitlist.findIndex((item) => item.userId === entry.userId);
  if (idx >= 0) {
    state.waitlist[idx] = entry;
  } else {
    state.waitlist.unshift(entry);
  }
  saveBackendStateLocally(state);
}

export async function deleteWaitlistByUserIdRepo(userId: string): Promise<boolean> {
  if (shouldUseSupabaseDatabase()) {
    return deleteWaitlistByUserIdFromSupabase(userId);
  }
  const state = loadBackendState();
  const prevLen = state.waitlist.length;
  state.waitlist = state.waitlist.filter((item) => item.userId !== userId);
  if (state.waitlist.length !== prevLen) {
    saveBackendStateLocally(state);
    return true;
  }
  return false;
}

// ---------------------------------------------------------------------------
// Lookbook
// ---------------------------------------------------------------------------

export async function getLookbookRepo(): Promise<{
  frames: ServerLookbookFrame[];
  deletedDefaultIds: string[];
}> {
  if (shouldUseSupabaseDatabase()) {
    const [frames, settings] = await Promise.all([
      listLookbookFromSupabase(),
      loadShopsAndSettingsFromSupabase(),
    ]);
    return {
      frames,
      deletedDefaultIds: settings.deletedDefaultLookbookIds,
    };
  }
  const state = loadBackendState();
  return {
    frames: state.lookbook,
    deletedDefaultIds: state.deletedDefaultLookbookIds,
  };
}

export async function findLookbookFrameByIdRepo(
  id: string
): Promise<ServerLookbookFrame | null> {
  if (shouldUseSupabaseDatabase()) {
    return findLookbookFrameByIdFromSupabase(id);
  }
  return loadBackendState().lookbook.find((f) => f.id === id) ?? null;
}

export async function saveLookbookFrameRepo(frame: ServerLookbookFrame): Promise<void> {
  if (shouldUseSupabaseDatabase()) {
    await upsertLookbookFrameToSupabase(frame);
    const settings = await loadShopsAndSettingsFromSupabase();
    if (settings.deletedDefaultLookbookIds.includes(frame.id)) {
      await saveStoreSettingsToSupabase({
        activeShopId: settings.activeShopId,
        deletedDefaultShopIds: settings.deletedDefaultShopIds,
        deletedDefaultLookbookIds: settings.deletedDefaultLookbookIds.filter(
          (id) => id !== frame.id
        ),
      });
    }
    return;
  }
  const state = loadBackendState();
  const idx = state.lookbook.findIndex((item) => item.id === frame.id);
  if (idx >= 0) {
    state.lookbook[idx] = frame;
  } else {
    state.lookbook.unshift(frame);
  }
  state.deletedDefaultLookbookIds = state.deletedDefaultLookbookIds.filter(
    (deletedId) => deletedId !== frame.id
  );
  saveBackendStateLocally(state);
}

export async function deleteLookbookFrameRepo(id: string): Promise<void> {
  if (shouldUseSupabaseDatabase()) {
    const deletedCustom = await deleteLookbookFrameFromSupabase(id);
    if (!deletedCustom) {
      const settings = await loadShopsAndSettingsFromSupabase();
      if (!settings.deletedDefaultLookbookIds.includes(id)) {
        await saveStoreSettingsToSupabase({
          activeShopId: settings.activeShopId,
          deletedDefaultShopIds: settings.deletedDefaultShopIds,
          deletedDefaultLookbookIds: [...settings.deletedDefaultLookbookIds, id],
        });
      }
    }
    return;
  }
  const state = loadBackendState();
  const prevLen = state.lookbook.length;
  state.lookbook = state.lookbook.filter((frame) => frame.id !== id);
  if (prevLen === state.lookbook.length && !state.deletedDefaultLookbookIds.includes(id)) {
    state.deletedDefaultLookbookIds.push(id);
  }
  saveBackendStateLocally(state);
}

// ---------------------------------------------------------------------------
// Catalog (Clothes & Styled Fits)
// ---------------------------------------------------------------------------

export async function listClothesRepo(): Promise<Array<Record<string, unknown>>> {
  if (shouldUseSupabaseDatabase()) {
    return listClothesFromSupabase();
  }
  return loadBackendState().localClothes ?? [];
}

export async function findClothByIdRepo(
  id: string
): Promise<Record<string, unknown> | null> {
  if (shouldUseSupabaseDatabase()) {
    return findClothByIdFromSupabase(id);
  }
  return (
    (loadBackendState().localClothes ?? []).find((c) => c.id === id) ?? null
  );
}

export async function saveClothRepo(
  row: Record<string, unknown>,
  isNew: boolean
): Promise<Record<string, unknown>> {
  if (shouldUseSupabaseDatabase()) {
    return upsertClothToSupabase(row, isNew);
  }
  const state = loadBackendState();
  const list = state.localClothes ?? [];
  const idx = list.findIndex((c) => c.id === row.id);
  if (idx >= 0) {
    list[idx] = row;
  } else {
    list.push(row);
  }
  state.localClothes = list;
  saveBackendStateLocally(state);
  return row;
}

export async function deleteClothRepo(id: string): Promise<boolean> {
  if (shouldUseSupabaseDatabase()) {
    return deleteClothFromSupabase(id);
  }
  const state = loadBackendState();
  const list = state.localClothes ?? [];
  const next = list.filter((c) => c.id !== id);
  if (next.length === list.length) return false;
  state.localClothes = next;
  saveBackendStateLocally(state);
  return true;
}

export async function listStyledFitsRepo(): Promise<Array<Record<string, unknown>>> {
  if (shouldUseSupabaseDatabase()) {
    return listStyledFitsFromSupabase();
  }
  return loadBackendState().localStyledFits ?? [];
}

export async function findStyledFitByIdRepo(
  id: string
): Promise<Record<string, unknown> | null> {
  if (shouldUseSupabaseDatabase()) {
    return findStyledFitByIdFromSupabase(id);
  }
  return (
    (loadBackendState().localStyledFits ?? []).find((f) => f.id === id) ?? null
  );
}

export async function saveStyledFitRepo(
  row: Record<string, unknown>,
  isNew: boolean
): Promise<Record<string, unknown>> {
  if (shouldUseSupabaseDatabase()) {
    return upsertStyledFitToSupabase(row, isNew);
  }
  const state = loadBackendState();
  const list = state.localStyledFits ?? [];
  const idx = list.findIndex((f) => f.id === row.id);
  if (idx >= 0) {
    list[idx] = row;
  } else {
    list.push(row);
  }
  state.localStyledFits = list;
  saveBackendStateLocally(state);
  return row;
}

export async function deleteStyledFitRepo(id: string): Promise<boolean> {
  if (shouldUseSupabaseDatabase()) {
    return deleteStyledFitFromSupabase(id);
  }
  const state = loadBackendState();
  const list = state.localStyledFits ?? [];
  const next = list.filter((f) => f.id !== id);
  if (next.length === list.length) return false;
  state.localStyledFits = next;
  saveBackendStateLocally(state);
  return true;
}
