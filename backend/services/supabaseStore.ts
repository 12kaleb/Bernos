import { ALL_CLOTHES, type ProductItem } from '../../shared/catalog.ts';
import type { ProductStockEntry, StockReservationLine } from '../../shared/types.ts';
import {
  DEFAULT_BACKEND_SHOP_ID,
  type BackendDatabaseState,
  type IdempotencyRecord,
  type ServerAuditEntry,
  type ServerLookbookFrame,
  type ServerOrderRecord,
  type ServerShopLocation,
  type ServerTeamAccessEntry,
  type ServerTeamInviteRecord,
  type ServerWaitlistEntry,
} from '../store.ts';
import { getSupabaseAdminClient, isSupabaseBackendConfigured } from './supabase.ts';

let persistQueue: Promise<void> = Promise.resolve();

function resolvePriceStringFromRow(row: Record<string, unknown>): string {
  const cents = Number(row.price_cents);
  if (Number.isFinite(cents) && cents > 0) {
    const dollars = cents / 100;
    return Number.isInteger(dollars) ? `$${dollars}` : `$${dollars.toFixed(2)}`;
  }
  return typeof row.price === 'string' ? row.price : '';
}

export function parseClothRowToProductItem(row: Record<string, unknown>): ProductItem | null {
  const status = typeof row.status === 'string' ? row.status : '';
  const price = resolvePriceStringFromRow(row);
  const name = typeof row.name === 'string' ? row.name : '';
  const id = typeof row.id === 'string' ? row.id : '';
  if (!id || status !== 'PUBLISHED' || !price || !name) return null;

  const cat =
    row.category === 'OUTERWEAR' || row.category === 'TOPS' || row.category === 'BOTTOMS'
      ? row.category
      : 'TOPS';
  const sizes = Array.isArray(row.sizes)
    ? row.sizes.filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
    : ['S', 'M', 'L', 'XL'];

  let sizeStock: Record<string, number> | undefined;
  if (row.size_stock && typeof row.size_stock === 'object' && !Array.isArray(row.size_stock)) {
    const cleaned: Record<string, number> = {};
    for (const [k, v] of Object.entries(row.size_stock as Record<string, unknown>)) {
      const n = Number(v);
      if (Number.isFinite(n)) cleaned[k.slice(0, 12)] = Math.max(0, Math.round(n));
    }
    if (Object.keys(cleaned).length > 0) sizeStock = cleaned;
  }

  const rawStock =
    typeof row.stock === 'number' && Number.isFinite(row.stock)
      ? Math.max(0, Math.round(row.stock))
      : sizeStock
        ? Object.values(sizeStock).reduce((sum, v) => sum + v, 0)
        : 0;

  return {
    id,
    sku: typeof row.sku === 'string' && row.sku ? row.sku : '000',
    name,
    price,
    specs: typeof row.specs === 'string' ? row.specs : '',
    image: typeof row.image === 'string' ? row.image : '',
    alt: typeof row.alt === 'string' && row.alt ? row.alt : name,
    category: cat,
    sizes: sizes.length > 0 ? sizes : ['S', 'M', 'L', 'XL'],
    description: typeof row.description === 'string' ? row.description : '',
    fabric: typeof row.fabric === 'string' ? row.fabric : '',
    fit: typeof row.fit === 'string' ? row.fit : '',
    fitProfile: 'BOXY',
    modelNote: typeof row.model_note === 'string' ? row.model_note : '',
    craftDetails: Array.isArray(row.craft_details)
      ? row.craft_details.filter((d): d is string => typeof d === 'string')
      : [],
    colorway: typeof row.colorway === 'string' ? row.colorway : '',
    care: typeof row.care === 'string' ? row.care : '',
    silhouette: 'tee',
    visualTone: { base: '#101010', shade: '#1F1F1F', accent: '#C1FF00' },
    stock: rawStock,
    ...(sizeStock ? { sizeStock } : {}),
    ...(row.is_exclusive === true ? { isExclusive: true } : {}),
  };
}

function teamMemberRowId(email: string): string {
  return email.toLowerCase().replace(/[^a-z0-9_-]/g, '_');
}

function assertSupabaseOk(
  result: { error: { message: string } | null },
  context: string
): void {
  if (result.error) {
    throw new Error(`SUPABASE_${context}_FAILED: ${result.error.message}`);
  }
}

function mapOrderToRow(order: ServerOrderRecord) {
  return {
    id: order.id,
    order_number: order.orderNumber,
    buyer_uid: order.buyerUid,
    email: order.email,
    branch_id: order.branchId || DEFAULT_BACKEND_SHOP_ID,
    status: order.status,
    payment_method: order.paymentMethod,
    payment_status: order.paymentStatus || 'UNPAID_ON_ARRIVAL',
    total_cents: Math.max(
      0,
      Math.round(order.totalCents ?? Math.round((order.total || 0) * 100))
    ),
    created_at_ms: order.createdAtMs,
    updated_at_ms: order.updatedAtMs ?? order.createdAtMs,
    payload: order,
  };
}

function mapAuditToRow(entry: ServerAuditEntry) {
  return {
    id: entry.id,
    action: entry.action,
    actor_uid: entry.actorUid,
    actor_label: entry.actorLabel,
    target_id: entry.targetId,
    branch_id: entry.branchId ?? null,
    summary: entry.summary,
    created_at_ms: entry.createdAtMs,
  };
}

/**
 * Hydrates authoritative storefront state directly from normalized PostgreSQL tables.
 * Replaces the legacy single-row app_state JSON blob completely (no 500-order cap).
 */
export async function loadBackendStateFromSupabase(): Promise<Partial<BackendDatabaseState> | null> {
  const admin = getSupabaseAdminClient();
  if (!admin) return null;

  const [
    ordersRes,
    stockRes,
    idempRes,
    auditRes,
    teamRes,
    invitesRes,
    waitlistRes,
    lookbookRes,
    shopsRes,
    settingsRes,
  ] = await Promise.all([
    admin.from('orders').select('payload').order('created_at_ms', { ascending: false }),
    admin.from('product_stock').select('product_id, stock, size_stock, updated_at_ms'),
    admin
      .from('idempotency_keys')
      .select('key, route, order_id, buyer_uid, email, status, error_message, created_at_ms, updated_at_ms')
      .order('created_at_ms', { ascending: false }),
    admin
      .from('audit_logs')
      .select('id, action, actor_uid, actor_label, target_id, branch_id, summary, created_at_ms')
      .order('created_at_ms', { ascending: false })
      .limit(5000),
    admin
      .from('team_members')
      .select('email, name, role, status, branch_id, branch_name, updated_at_ms'),
    admin
      .from('team_invites')
      .select(
        'id, token_hash, email, name, role, branch_id, branch_name, created_by_uid, created_by_email, created_at_ms, expires_at_ms, consumed_at_ms, consumed_by_uid, revoked_at_ms, email_delivery_status, email_delivery_note'
      )
      .order('created_at_ms', { ascending: false }),
    admin
      .from('exclusive_waitlist')
      .select('payload')
      .order('created_at_ms', { ascending: false }),
    admin
      .from('lookbook_frames')
      .select(
        'id, number, title, location, image, alt, caption, featured_product_ids, created_by, created_at_ms, updated_at_ms'
      )
      .order('created_at_ms', { ascending: false }),
    admin.from('shop_locations').select('id, payload'),
    admin
      .from('store_settings')
      .select('active_shop_id, deleted_default_shop_ids, deleted_default_lookbook_ids')
      .eq('id', 'primary')
      .maybeSingle(),
  ]);

  assertSupabaseOk(ordersRes, 'LOAD_ORDERS');
  assertSupabaseOk(stockRes, 'LOAD_PRODUCT_STOCK');
  assertSupabaseOk(idempRes, 'LOAD_IDEMPOTENCY');
  assertSupabaseOk(auditRes, 'LOAD_AUDIT_LOGS');
  assertSupabaseOk(teamRes, 'LOAD_TEAM_MEMBERS');
  assertSupabaseOk(invitesRes, 'LOAD_TEAM_INVITES');
  assertSupabaseOk(waitlistRes, 'LOAD_WAITLIST');
  assertSupabaseOk(lookbookRes, 'LOAD_LOOKBOOK');
  assertSupabaseOk(shopsRes, 'LOAD_SHOPS');
  assertSupabaseOk(settingsRes, 'LOAD_STORE_SETTINGS');

  const orders: ServerOrderRecord[] = Array.isArray(ordersRes.data)
    ? ordersRes.data
        .map((row) => (row as { payload?: ServerOrderRecord }).payload)
        .filter((o): o is ServerOrderRecord => Boolean(o && typeof o === 'object'))
    : [];

  const productStock: Record<string, ProductStockEntry> = {};
  if (Array.isArray(stockRes.data)) {
    for (const row of stockRes.data as Array<Record<string, unknown>>) {
      const pid = typeof row.product_id === 'string' ? row.product_id : '';
      if (!pid) continue;
      productStock[pid] = {
        productId: pid,
        stock: Number(row.stock ?? 0),
        ...(row.size_stock && typeof row.size_stock === 'object'
          ? { sizeStock: row.size_stock as Record<string, number> }
          : {}),
        updatedAtMs: Number(row.updated_at_ms ?? 0),
      };
    }
  }

  const idempotencyRecords: IdempotencyRecord[] = Array.isArray(idempRes.data)
    ? (idempRes.data as Array<Record<string, unknown>>).map((row) => ({
        key: String(row.key ?? ''),
        route: String(row.route ?? 'cod'),
        orderId: String(row.order_id ?? ''),
        ...(typeof row.buyer_uid === 'string' && row.buyer_uid ? { buyerUid: row.buyer_uid } : {}),
        ...(typeof row.email === 'string' && row.email ? { email: row.email } : {}),
        status: (row.status as IdempotencyRecord['status']) ?? 'IN_PROGRESS',
        ...(typeof row.error_message === 'string' && row.error_message
          ? { errorMessage: row.error_message }
          : {}),
        createdAtMs: Number(row.created_at_ms ?? Date.now()),
        updatedAtMs: Number(row.updated_at_ms ?? Date.now()),
      }))
    : [];

  const auditLogs: ServerAuditEntry[] = Array.isArray(auditRes.data)
    ? (auditRes.data as Array<Record<string, unknown>>).map((row) => ({
        id: String(row.id ?? ''),
        action: row.action as ServerAuditEntry['action'],
        actorUid: String(row.actor_uid ?? ''),
        actorLabel: String(row.actor_label ?? ''),
        targetId: String(row.target_id ?? ''),
        ...(typeof row.branch_id === 'string' && row.branch_id ? { branchId: row.branch_id } : {}),
        summary: String(row.summary ?? ''),
        createdAtMs: Number(row.created_at_ms ?? Date.now()),
      }))
    : [];

  const teamAccess: ServerTeamAccessEntry[] = Array.isArray(teamRes.data)
    ? (teamRes.data as Array<Record<string, unknown>>).map((row) => ({
        email: String(row.email ?? '').toLowerCase(),
        ...(typeof row.name === 'string' && row.name ? { name: row.name } : {}),
        role: row.role === 'ADMIN' ? 'ADMIN' : 'TEAM',
        status: row.status === 'PAUSED' ? 'PAUSED' : 'ACTIVE',
        ...(typeof row.branch_id === 'string' && row.branch_id ? { branchId: row.branch_id } : {}),
        ...(typeof row.branch_name === 'string' && row.branch_name
          ? { branchName: row.branch_name }
          : {}),
        updatedAtMs: Number(row.updated_at_ms ?? Date.now()),
      }))
    : [];

  const teamInvites: ServerTeamInviteRecord[] = Array.isArray(invitesRes.data)
    ? (invitesRes.data as Array<Record<string, unknown>>).map((row) => ({
        id: String(row.id ?? ''),
        tokenHash: String(row.token_hash ?? ''),
        email: String(row.email ?? '').toLowerCase(),
        name: String(row.name ?? ''),
        role: row.role === 'ADMIN' ? 'ADMIN' : 'TEAM',
        ...(typeof row.branch_id === 'string' && row.branch_id ? { branchId: row.branch_id } : {}),
        ...(typeof row.branch_name === 'string' && row.branch_name
          ? { branchName: row.branch_name }
          : {}),
        createdByUid: String(row.created_by_uid ?? ''),
        createdByEmail: String(row.created_by_email ?? ''),
        createdAtMs: Number(row.created_at_ms ?? Date.now()),
        expiresAtMs: Number(row.expires_at_ms ?? Date.now()),
        ...(row.consumed_at_ms != null ? { consumedAtMs: Number(row.consumed_at_ms) } : {}),
        ...(typeof row.consumed_by_uid === 'string' && row.consumed_by_uid
          ? { consumedByUid: row.consumed_by_uid }
          : {}),
        ...(row.revoked_at_ms != null ? { revokedAtMs: Number(row.revoked_at_ms) } : {}),
        emailDeliveryStatus: row.email_delivery_status === 'SENT' ? 'SENT' : 'LINK_ONLY',
        ...(typeof row.email_delivery_note === 'string' && row.email_delivery_note
          ? { emailDeliveryNote: row.email_delivery_note }
          : {}),
      }))
    : [];

  const waitlist: ServerWaitlistEntry[] = Array.isArray(waitlistRes.data)
    ? waitlistRes.data
        .map((row) => (row as { payload?: ServerWaitlistEntry }).payload)
        .filter((w): w is ServerWaitlistEntry => Boolean(w && typeof w === 'object'))
    : [];

  const lookbook: ServerLookbookFrame[] = Array.isArray(lookbookRes.data)
    ? (lookbookRes.data as Array<Record<string, unknown>>).map((row) => ({
        id: String(row.id ?? ''),
        number: String(row.number ?? ''),
        title: String(row.title ?? ''),
        location: String(row.location ?? ''),
        image: String(row.image ?? ''),
        alt: String(row.alt ?? ''),
        caption: String(row.caption ?? ''),
        featuredProductIds: Array.isArray(row.featured_product_ids)
          ? row.featured_product_ids.filter((x): x is string => typeof x === 'string')
          : [],
        createdBy: String(row.created_by ?? ''),
        createdAtMs: Number(row.created_at_ms ?? Date.now()),
        updatedAtMs: Number(row.updated_at_ms ?? Date.now()),
      }))
    : [];

  const shops: ServerShopLocation[] = Array.isArray(shopsRes.data)
    ? shopsRes.data
        .map((row) => (row as { payload?: ServerShopLocation }).payload)
        .filter((s): s is ServerShopLocation => Boolean(s && typeof s === 'object'))
    : [];

  const settings = settingsRes.data as Record<string, unknown> | null;

  return {
    orders,
    productStock,
    idempotencyRecords,
    auditLogs,
    teamAccess,
    teamInvites,
    waitlist,
    lookbook,
    shops,
    activeShopId:
      settings && typeof settings.active_shop_id === 'string' && settings.active_shop_id.trim()
        ? settings.active_shop_id.trim()
        : DEFAULT_BACKEND_SHOP_ID,
    deletedDefaultShopIds:
      settings && Array.isArray(settings.deleted_default_shop_ids)
        ? settings.deleted_default_shop_ids.filter((x): x is string => typeof x === 'string')
        : [],
    deletedDefaultLookbookIds:
      settings && Array.isArray(settings.deleted_default_lookbook_ids)
        ? settings.deleted_default_lookbook_ids.filter((x): x is string => typeof x === 'string')
        : [],
  };
}

export async function syncRelationalTablesStrictlyToSupabase(
  state: BackendDatabaseState
): Promise<void> {
  const admin = getSupabaseAdminClient();
  if (!admin) return;

  // 1. Store settings
  assertSupabaseOk(
    await admin.from('store_settings').upsert(
      {
        id: 'primary',
        active_shop_id: state.activeShopId || DEFAULT_BACKEND_SHOP_ID,
        deleted_default_shop_ids: state.deletedDefaultShopIds,
        deleted_default_lookbook_ids: state.deletedDefaultLookbookIds,
        updated_at_ms: Date.now(),
      },
      { onConflict: 'id' }
    ),
    'UPSERT_STORE_SETTINGS'
  );

  // 2. Team members (upsert + prune deleted)
  const memberRows = state.teamAccess.map((m) => ({
    id: teamMemberRowId(m.email),
    email: m.email.toLowerCase(),
    name: m.name || m.email.split('@')[0] || 'Staff',
    role: m.role,
    status: m.status,
    branch_id: m.branchId || state.activeShopId || DEFAULT_BACKEND_SHOP_ID,
    branch_name: m.branchName || 'ADDIS BOLE',
    added_by: 'server',
    added_by_email: 'server',
    created_at_ms: m.updatedAtMs ?? Date.now(),
    updated_at_ms: m.updatedAtMs ?? Date.now(),
  }));
  if (memberRows.length > 0) {
    assertSupabaseOk(
      await admin.from('team_members').upsert(memberRows, { onConflict: 'id' }),
      'UPSERT_TEAM_MEMBERS'
    );
  }
  const activeEmails = new Set(memberRows.map((r) => r.email));
  const existingTeamRes = await admin.from('team_members').select('id,email');
  assertSupabaseOk(existingTeamRes, 'SELECT_TEAM_MEMBERS');
  if (Array.isArray(existingTeamRes.data)) {
    const staleIds = existingTeamRes.data
      .filter((r) => typeof r.email === 'string' && !activeEmails.has(r.email.toLowerCase()))
      .map((r) => r.id);
    if (staleIds.length > 0) {
      assertSupabaseOk(
        await admin.from('team_members').delete().in('id', staleIds),
        'DELETE_TEAM_MEMBERS'
      );
    }
  }

  // 3. Team invites
  if (state.teamInvites.length > 0) {
    const inviteRows = state.teamInvites.map((inv) => ({
      id: inv.id,
      token_hash: inv.tokenHash,
      email: inv.email.toLowerCase(),
      name: inv.name,
      role: inv.role,
      branch_id: inv.branchId || DEFAULT_BACKEND_SHOP_ID,
      branch_name: inv.branchName || 'ADDIS STUDIO',
      created_by_uid: inv.createdByUid,
      created_by_email: inv.createdByEmail,
      created_at_ms: inv.createdAtMs,
      expires_at_ms: inv.expiresAtMs,
      consumed_at_ms: inv.consumedAtMs ?? null,
      consumed_by_uid: inv.consumedByUid ?? null,
      revoked_at_ms: inv.revokedAtMs ?? null,
      email_delivery_status: inv.emailDeliveryStatus,
      email_delivery_note: inv.emailDeliveryNote ?? null,
    }));
    assertSupabaseOk(
      await admin.from('team_invites').upsert(inviteRows, { onConflict: 'id' }),
      'UPSERT_TEAM_INVITES'
    );
  }

  // 4. Product stock
  const stockRows = Object.values(state.productStock).map((entry) => ({
    product_id: entry.productId,
    stock: Math.max(0, Math.round(entry.stock)),
    size_stock: entry.sizeStock ?? null,
    updated_at_ms: entry.updatedAtMs ?? Date.now(),
  }));
  if (stockRows.length > 0) {
    assertSupabaseOk(
      await admin.from('product_stock').upsert(stockRows, { onConflict: 'product_id' }),
      'UPSERT_PRODUCT_STOCK'
    );
  }

  // 5. Orders (ALL orders, never sliced/capped at 500)
  if (state.orders.length > 0) {
    const orderRows = state.orders.map(mapOrderToRow);
    assertSupabaseOk(
      await admin.from('orders').upsert(orderRows, { onConflict: 'id' }),
      'UPSERT_ORDERS'
    );
  }

  // 6. Idempotency keys
  if (state.idempotencyRecords.length > 0) {
    const idempRows = state.idempotencyRecords.map((rec) => ({
      key: rec.key,
      route: rec.route,
      order_id: rec.orderId,
      buyer_uid: rec.buyerUid ?? '',
      email: rec.email ?? '',
      status: rec.status,
      error_message: rec.errorMessage ?? null,
      created_at_ms: rec.createdAtMs,
      updated_at_ms: rec.updatedAtMs ?? rec.createdAtMs,
    }));
    assertSupabaseOk(
      await admin.from('idempotency_keys').upsert(idempRows, { onConflict: 'key,route' }),
      'UPSERT_IDEMPOTENCY'
    );
  }

  // 7. Audit logs (latest 500 batch per flush; full archive persists in PostgreSQL)
  if (state.auditLogs.length > 0) {
    const auditRows = state.auditLogs.slice(0, 500).map(mapAuditToRow);
    assertSupabaseOk(
      await admin.from('audit_logs').upsert(auditRows, { onConflict: 'id' }),
      'UPSERT_AUDIT_LOGS'
    );
  }

  // 8. Exclusive waitlist (upsert + prune deleted)
  const waitlistRows = state.waitlist.map((entry) => ({
    id: entry.id,
    user_id: entry.userId,
    email: entry.email,
    status: entry.status,
    created_at_ms: entry.createdAtMs,
    updated_at_ms: entry.updatedAtMs,
    payload: entry,
  }));
  if (waitlistRows.length > 0) {
    assertSupabaseOk(
      await admin.from('exclusive_waitlist').upsert(waitlistRows, { onConflict: 'id' }),
      'UPSERT_WAITLIST'
    );
  }
  const activeWaitlistIds = new Set(waitlistRows.map((w) => w.id));
  const existingWaitlistRes = await admin.from('exclusive_waitlist').select('id');
  assertSupabaseOk(existingWaitlistRes, 'SELECT_WAITLIST');
  if (Array.isArray(existingWaitlistRes.data)) {
    const removedIds = existingWaitlistRes.data
      .filter((r) => typeof r.id === 'string' && !activeWaitlistIds.has(r.id))
      .map((r) => r.id);
    if (removedIds.length > 0) {
      assertSupabaseOk(
        await admin.from('exclusive_waitlist').delete().in('id', removedIds),
        'DELETE_WAITLIST'
      );
    }
  }

  // 9. Lookbook frames (upsert + prune deleted)
  const lookbookRows = state.lookbook.map((frame) => ({
    id: frame.id,
    number: frame.number,
    title: frame.title,
    location: frame.location,
    image: frame.image,
    alt: frame.alt,
    caption: frame.caption,
    featured_product_ids: frame.featuredProductIds,
    created_by: frame.createdBy,
    created_at_ms: frame.createdAtMs,
    updated_at_ms: frame.updatedAtMs,
  }));
  if (lookbookRows.length > 0) {
    assertSupabaseOk(
      await admin.from('lookbook_frames').upsert(lookbookRows, { onConflict: 'id' }),
      'UPSERT_LOOKBOOK'
    );
  }
  const activeLookbookIds = new Set(lookbookRows.map((l) => l.id));
  const existingLookbookRes = await admin.from('lookbook_frames').select('id');
  assertSupabaseOk(existingLookbookRes, 'SELECT_LOOKBOOK');
  if (Array.isArray(existingLookbookRes.data)) {
    const removedLookbookIds = existingLookbookRes.data
      .filter((r) => typeof r.id === 'string' && !activeLookbookIds.has(r.id))
      .map((r) => r.id);
    if (removedLookbookIds.length > 0) {
      assertSupabaseOk(
        await admin.from('lookbook_frames').delete().in('id', removedLookbookIds),
        'DELETE_LOOKBOOK'
      );
    }
  }

  // 10. Shop locations (upsert + prune deleted)
  const shopRows = state.shops.map((shop) => ({
    id: shop.id,
    payload: shop,
    updated_at_ms: shop.updatedAtMs ?? Date.now(),
  }));
  if (shopRows.length > 0) {
    assertSupabaseOk(
      await admin.from('shop_locations').upsert(shopRows, { onConflict: 'id' }),
      'UPSERT_SHOPS'
    );
  }
  const activeShopIds = new Set(shopRows.map((s) => s.id));
  const existingShopRes = await admin.from('shop_locations').select('id');
  assertSupabaseOk(existingShopRes, 'SELECT_SHOPS');
  if (Array.isArray(existingShopRes.data)) {
    const removedShopIds = existingShopRes.data
      .filter((r) => typeof r.id === 'string' && !activeShopIds.has(r.id))
      .map((r) => r.id);
    if (removedShopIds.length > 0) {
      assertSupabaseOk(
        await admin.from('shop_locations').delete().in('id', removedShopIds),
        'DELETE_SHOPS'
      );
    }
  }
}

export async function persistStateToSupabaseStrict(
  state: BackendDatabaseState
): Promise<void> {
  if (!isSupabaseBackendConfigured()) return;
  const snapshot = structuredClone(state);
  const run = persistQueue.then(() => syncRelationalTablesStrictlyToSupabase(snapshot));
  // Keep queue healthy for subsequent writes even when this caller handles a rejected write.
  persistQueue = run.catch(() => {});
  await run;
}

export function queuePersistBackendStateToSupabase(state: BackendDatabaseState): void {
  const admin = getSupabaseAdminClient();
  if (!admin) return;
  const snapshot = structuredClone(state);
  persistQueue = persistQueue
    .then(() => syncRelationalTablesStrictlyToSupabase(snapshot))
    .catch((err) => {
      console.error(
        '[supabase] Strict relational persistence failed:',
        err instanceof Error ? err.message : err
      );
    });
}

export async function flushSupabasePersistenceQueue(): Promise<void> {
  await persistQueue;
}

export type AtomicOrderRpcOutcome =
  | { ok: true; orderId: string }
  | {
      ok: false;
      code: 'INSUFFICIENT_STOCK' | 'DUPLICATE_ORDER_SUBMISSION' | 'TX_FAILED';
      productId?: string;
      available?: number;
      requested?: number;
      orderId?: string;
      error?: string;
    };

/**
 * Atomically reserves garment inventory and inserts the order + idempotency key + audit log
 * inside a single PostgreSQL ACID transaction (`reserve_stock_and_insert_order`).
 */
export async function commitOrderViaSupabaseRpc(params: {
  idempotencyKey: string;
  route: 'cod' | 'braintree';
  idempotencyStatus: 'IN_PROGRESS' | 'PENDING_GATEWAY' | 'COMPLETED';
  order: ServerOrderRecord;
  lines: StockReservationLine[];
  extraProducts?: ProductItem[];
  auditEntry?: ServerAuditEntry | null;
}): Promise<AtomicOrderRpcOutcome> {
  const admin = getSupabaseAdminClient();
  if (!admin) {
    return { ok: true, orderId: params.order.id };
  }

  const catalogById = new Map<string, ProductItem>();
  for (const item of [...ALL_CLOTHES, ...(params.extraProducts ?? [])]) {
    if (item?.id) catalogById.set(item.id, item);
  }

  const uniquePids = Array.from(new Set(params.lines.map((l) => l.productId)));
  const initialStock = uniquePids.map((pid) => {
    const product = catalogById.get(pid);
    const defaultStock =
      typeof product?.stock === 'number' && Number.isFinite(product.stock)
        ? Math.max(0, Math.round(product.stock))
        : product?.sizeStock
          ? Object.values(product.sizeStock).reduce((s, v) => s + Math.max(0, Math.round(v)), 0)
          : 0;
    return {
      product_id: pid,
      stock: defaultStock,
      size_stock: product?.sizeStock ?? null,
      updated_at_ms: 0,
    };
  });

  const { data, error } = await admin.rpc('reserve_stock_and_insert_order', {
    p_idempotency_key: params.idempotencyKey,
    p_route: params.route,
    p_idempotency_status: params.idempotencyStatus,
    p_order: params.order,
    p_lines: params.lines.map((l) => ({
      product_id: l.productId,
      size: l.size,
      quantity: l.quantity,
    })),
    p_initial_stock: initialStock,
    p_audit: params.auditEntry ?? null,
  });

  if (error) {
    throw new Error(`DATABASE_TX_UNAVAILABLE: ${error.message}`);
  }

  if (data && typeof data === 'object' && !Array.isArray(data)) {
    const result = data as Record<string, unknown>;
    if (result.ok === false) {
      const code = String(result.code ?? 'TX_FAILED');
      if (code === 'INSUFFICIENT_STOCK') {
        return {
          ok: false,
          code: 'INSUFFICIENT_STOCK',
          productId: String(result.productId ?? ''),
          available: Number(result.available ?? 0),
          requested: Number(result.requested ?? 0),
        };
      }
      if (code === 'DUPLICATE_ORDER_SUBMISSION') {
        return {
          ok: false,
          code: 'DUPLICATE_ORDER_SUBMISSION',
          orderId: typeof result.orderId === 'string' ? result.orderId : undefined,
        };
      }
      return {
        ok: false,
        code: 'TX_FAILED',
        error: typeof result.error === 'string' ? result.error : 'Database transaction failed.',
      };
    }
  }

  return { ok: true, orderId: params.order.id };
}

export async function cancelOrderViaSupabaseRpc(params: {
  orderIdOrNumber: string;
  nextPaymentStatus: string;
  cancelledBy: string;
  cancelReason: string;
  refundReferenceId?: string;
  refundedAtMs?: number;
  nowMs: number;
  auditEntry?: ServerAuditEntry | null;
}): Promise<{ ok: boolean; alreadyCancelled?: boolean; restoredUnits?: number }> {
  const admin = getSupabaseAdminClient();
  if (!admin) {
    return { ok: true };
  }

  const { data, error } = await admin.rpc('restore_stock_and_cancel_order', {
    p_order_id_or_number: params.orderIdOrNumber,
    p_next_payment_status: params.nextPaymentStatus,
    p_cancelled_by: params.cancelledBy,
    p_cancel_reason: params.cancelReason,
    p_refund_reference_id: params.refundReferenceId ?? null,
    p_refunded_at_ms: params.refundedAtMs ?? null,
    p_now_ms: params.nowMs,
    p_audit: params.auditEntry ?? null,
  });

  if (error) {
    throw new Error(`DATABASE_CANCEL_TX_FAILED: ${error.message}`);
  }

  if (data && typeof data === 'object' && !Array.isArray(data)) {
    const res = data as Record<string, unknown>;
    if (res.ok === false) {
      return { ok: false };
    }
    return {
      ok: true,
      alreadyCancelled: res.alreadyCancelled === true,
      restoredUnits:
        typeof res.restoredUnits === 'number' ? res.restoredUnits : undefined,
    };
  }
  return { ok: true };
}

export async function fetchExtraPublishedClothesFromSupabase(
  ids: string[]
): Promise<Map<string, ProductItem | null>> {
  const result = new Map<string, ProductItem | null>();
  const admin = getSupabaseAdminClient();
  if (!admin || ids.length === 0) {
    return result;
  }

  const { data, error } = await admin
    .from('clothes')
    .select('*')
    .in('id', ids)
    .eq('status', 'PUBLISHED');

  if (error) {
    throw new Error('CATALOG_UNAVAILABLE');
  }

  const foundById = new Map<string, ProductItem>();
  if (Array.isArray(data)) {
    for (const row of data) {
      const parsed = parseClothRowToProductItem(row as Record<string, unknown>);
      if (parsed) {
        foundById.set(parsed.id, parsed);
      }
    }
  }

  for (const id of ids) {
    result.set(id, foundById.get(id) ?? null);
  }
  return result;
}
