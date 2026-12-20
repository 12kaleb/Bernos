import { ALL_CLOTHES, type ProductColorVariant, type ProductItem } from '../../shared/catalog.ts';
import type {
  ExclusiveOrderClaim,
  ProductStockEntry,
  PromoCodeRecord,
  PromoDiscountType,
  RestockAlertRecord,
  ReturnRequestKind,
  ReturnRequestRecord,
  ReturnRequestStatus,
  StockReservationLine,
} from '../../shared/types.ts';
import {
  DEFAULT_BACKEND_SHOP_ID,
  type IdempotencyRecord,
  type ServerAuditEntry,
  type ServerLookbookFrame,
  type ServerOrderRecord,
  type ServerShopLocation,
  type ServerTeamAccessEntry,
  type ServerTeamInviteRecord,
  type ServerWaitlistEntry,
} from '../store.ts';
import { getSupabaseAdminClient } from './supabase.ts';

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

  let colorVariants: ProductColorVariant[] | undefined;
  const rawColorVariants = row.color_variants ?? row.colorVariants;
  if (Array.isArray(rawColorVariants)) {
    const parsedVariants: ProductColorVariant[] = [];
    for (const rawVar of rawColorVariants.slice(0, 8)) {
      if (!rawVar || typeof rawVar !== 'object') continue;
      const v = rawVar as Record<string, unknown>;
      const vid = typeof v.id === 'string' ? v.id.trim() : '';
      const vname = typeof v.name === 'string' ? v.name.trim() : '';
      const vhex = typeof v.hex === 'string' ? v.hex.trim() : '';
      if (!vid || !vname || !/^#[0-9a-fA-F]{6}$/.test(vhex)) continue;
      let vSizeStock: Record<string, number> | undefined;
      if (v.sizeStock && typeof v.sizeStock === 'object' && !Array.isArray(v.sizeStock)) {
        const cleanedVarSizes: Record<string, number> = {};
        for (const [sk, sv] of Object.entries(v.sizeStock as Record<string, unknown>)) {
          const sn = Number(sv);
          if (Number.isFinite(sn)) cleanedVarSizes[sk.slice(0, 12)] = Math.max(0, Math.round(sn));
        }
        if (Object.keys(cleanedVarSizes).length > 0) vSizeStock = cleanedVarSizes;
      }
      const vStock =
        typeof v.stock === 'number' && Number.isFinite(v.stock)
          ? Math.max(0, Math.round(v.stock))
          : vSizeStock
            ? Object.values(vSizeStock).reduce((sum, n) => sum + n, 0)
            : undefined;
      const vImage =
        typeof v.image === 'string' && v.image.trim().length > 0 ? v.image.trim() : undefined;
      parsedVariants.push({
        id: vid.slice(0, 64),
        name: vname.slice(0, 60),
        hex: vhex.toUpperCase(),
        ...(vImage ? { image: vImage } : {}),
        ...(typeof vStock === 'number' ? { stock: vStock } : {}),
        ...(vSizeStock ? { sizeStock: vSizeStock } : {}),
      });
    }
    if (parsedVariants.length > 0) colorVariants = parsedVariants;
  }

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
    ...(colorVariants ? { colorVariants } : {}),
    ...(row.is_exclusive === true ? { isExclusive: true } : {}),
  };
}

export function teamMemberRowId(email: string): string {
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

function mapIdempotencyRow(row: Record<string, unknown>): IdempotencyRecord {
  return {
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
  };
}

function mapWaitlistRow(row: Record<string, unknown>): ServerWaitlistEntry | null {
  const payload =
    row.payload && typeof row.payload === 'object'
      ? (row.payload as Partial<ServerWaitlistEntry>)
      : {};
  const id = typeof row.id === 'string' ? row.id : payload.id ?? '';
  const userId = typeof row.user_id === 'string' ? row.user_id : payload.userId ?? '';
  if (!id || !userId) return null;

  return {
    id,
    userId,
    customerName: payload.customerName ?? 'BERNOS MEMBER',
    email: typeof row.email === 'string' ? row.email : payload.email ?? '',
    preferredCategory: payload.preferredCategory ?? 'ALL',
    preferredSize: payload.preferredSize ?? 'L',
    ordersCount: Number(payload.ordersCount ?? 0),
    totalSpent: Number(payload.totalSpent ?? 0),
    totalUnitsBought: Number(payload.totalUnitsBought ?? 0),
    proofOrderIds: Array.isArray(payload.proofOrderIds) ? payload.proofOrderIds : [],
    status: row.status === 'INVITED' ? 'INVITED' : 'WAITING',
    dropId:
      typeof row.drop_id === 'string' && row.drop_id
        ? row.drop_id
        : payload.dropId ?? 'DROP-002',
    ...(row.invited_at_ms != null
      ? { invitedAtMs: Number(row.invited_at_ms) }
      : payload.invitedAtMs != null
        ? { invitedAtMs: Number(payload.invitedAtMs) }
        : {}),
    ...(row.expires_at_ms != null
      ? { expiresAtMs: Number(row.expires_at_ms) }
      : payload.expiresAtMs != null
        ? { expiresAtMs: Number(payload.expiresAtMs) }
        : {}),
    maxUnits:
      row.max_units != null
        ? Number(row.max_units)
        : payload.maxUnits != null
          ? Number(payload.maxUnits)
          : 0,
    unitsClaimed:
      row.units_claimed != null
        ? Number(row.units_claimed)
        : payload.unitsClaimed != null
          ? Number(payload.unitsClaimed)
          : 0,
    createdAtMs: Number(row.created_at_ms ?? payload.createdAtMs ?? Date.now()),
    updatedAtMs: Number(row.updated_at_ms ?? payload.updatedAtMs ?? Date.now()),
  };
}

function mapWaitlistToRow(entry: ServerWaitlistEntry) {
  return {
    id: entry.id,
    user_id: entry.userId,
    email: entry.email,
    status: entry.status,
    drop_id: entry.dropId || 'DROP-002',
    invited_at_ms: entry.invitedAtMs ?? null,
    expires_at_ms: entry.expiresAtMs ?? null,
    max_units: Math.max(0, Math.round(entry.maxUnits ?? 0)),
    units_claimed: Math.max(0, Math.round(entry.unitsClaimed ?? 0)),
    created_at_ms: entry.createdAtMs,
    updated_at_ms: entry.updatedAtMs,
    payload: entry,
  };
}

function mapTeamMemberRow(row: Record<string, unknown>): ServerTeamAccessEntry {
  return {
    email: String(row.email ?? '').toLowerCase(),
    ...(typeof row.name === 'string' && row.name ? { name: row.name } : {}),
    role: row.role === 'ADMIN' ? 'ADMIN' : 'TEAM',
    status: row.status === 'PAUSED' ? 'PAUSED' : 'ACTIVE',
    ...(typeof row.branch_id === 'string' && row.branch_id ? { branchId: row.branch_id } : {}),
    ...(typeof row.branch_name === 'string' && row.branch_name
      ? { branchName: row.branch_name }
      : {}),
    updatedAtMs: Number(row.updated_at_ms ?? Date.now()),
  };
}

function mapInviteRow(row: Record<string, unknown>): ServerTeamInviteRecord {
  return {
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
  };
}

function mapLookbookRow(row: Record<string, unknown>): ServerLookbookFrame {
  return {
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
  };
}

// ---------------------------------------------------------------------------
// Targeted Orders Queries & Mutations
// ---------------------------------------------------------------------------

export async function listOrdersFromSupabase(filter?: {
  buyerUid?: string;
  branchId?: string;
  fulfillmentType?: 'DELIVERY' | 'PICKUP';
  excludeCancelled?: boolean;
  paymentStatuses?: string[];
}): Promise<ServerOrderRecord[]> {
  const admin = getSupabaseAdminClient();
  if (!admin) return [];

  let query = admin
    .from('orders')
    .select('payload')
    .order('created_at_ms', { ascending: false });

  if (filter?.buyerUid) {
    query = query.eq('buyer_uid', filter.buyerUid);
  }
  if (filter?.branchId) {
    query = query.eq('branch_id', filter.branchId);
  }
  if (filter?.paymentStatuses && filter.paymentStatuses.length > 0) {
    query = query.in('payment_status', filter.paymentStatuses);
  }
  if (filter?.excludeCancelled) {
    query = query.neq('status', 'CANCELLED');
  }

  const res = await query;
  assertSupabaseOk(res, 'LIST_ORDERS');
  const rows = Array.isArray(res.data)
    ? res.data
        .map((r) => (r as { payload?: ServerOrderRecord }).payload)
        .filter((o): o is ServerOrderRecord => Boolean(o && typeof o === 'object'))
    : [];

  if (filter?.fulfillmentType) {
    return rows.filter((o) => o.fulfillmentType === filter.fulfillmentType);
  }
  return rows;
}

export async function listOpenCodOrdersFromSupabase(): Promise<ServerOrderRecord[]> {
  const admin = getSupabaseAdminClient();
  if (!admin) return [];

  const res = await admin
    .from('orders')
    .select('payload')
    .eq('payment_method', 'PAY_CARRIER_AT_ARRIVAL')
    .not('status', 'in', '("COMPLETED","CANCELLED")')
    .order('created_at_ms', { ascending: false });

  assertSupabaseOk(res, 'LIST_OPEN_COD_ORDERS');
  return Array.isArray(res.data)
    ? res.data
        .map((r) => (r as { payload?: ServerOrderRecord }).payload)
        .filter((o): o is ServerOrderRecord => Boolean(o && typeof o === 'object'))
    : [];
}

export async function findOrderByIdOrNumberFromSupabase(
  idOrNumber: string
): Promise<ServerOrderRecord | null> {
  const admin = getSupabaseAdminClient();
  if (!admin) return null;

  const byId = await admin
    .from('orders')
    .select('payload')
    .eq('id', idOrNumber)
    .maybeSingle();
  assertSupabaseOk(byId, 'FIND_ORDER_BY_ID');
  if (byId.data && typeof (byId.data as { payload?: ServerOrderRecord }).payload === 'object') {
    return (byId.data as { payload: ServerOrderRecord }).payload;
  }

  const byNumber = await admin
    .from('orders')
    .select('payload')
    .eq('order_number', idOrNumber)
    .maybeSingle();
  assertSupabaseOk(byNumber, 'FIND_ORDER_BY_NUMBER');
  if (byNumber.data && typeof (byNumber.data as { payload?: ServerOrderRecord }).payload === 'object') {
    return (byNumber.data as { payload: ServerOrderRecord }).payload;
  }
  return null;
}

export async function findOrderByNumberCaseInsensitiveFromSupabase(
  orderNumber: string
): Promise<ServerOrderRecord | null> {
  const admin = getSupabaseAdminClient();
  if (!admin) return null;

  const res = await admin
    .from('orders')
    .select('payload')
    .ilike('order_number', orderNumber)
    .maybeSingle();
  assertSupabaseOk(res, 'FIND_ORDER_BY_NUMBER_ILIKE');
  if (res.data && typeof (res.data as { payload?: ServerOrderRecord }).payload === 'object') {
    return (res.data as { payload: ServerOrderRecord }).payload;
  }
  return null;
}

export async function findOrderByVerificationOrNumberFromSupabase(
  rawCode: string,
  prefixed: string
): Promise<ServerOrderRecord | null> {
  const admin = getSupabaseAdminClient();
  if (!admin) return null;

  // Query by order_number OR payload->>verificationCode using exact matches via separate targeted lookups
  const byOrderNo = await admin
    .from('orders')
    .select('payload')
    .in('order_number', Array.from(new Set([rawCode, prefixed])))
    .limit(1)
    .maybeSingle();
  assertSupabaseOk(byOrderNo, 'LOOKUP_ORDER_BY_NUMBER');
  if (byOrderNo.data && (byOrderNo.data as { payload?: ServerOrderRecord }).payload) {
    return (byOrderNo.data as { payload: ServerOrderRecord }).payload;
  }

  const byCodeRaw = await admin
    .from('orders')
    .select('payload')
    .in('payload->>verificationCode', Array.from(new Set([rawCode, prefixed])))
    .limit(1)
    .maybeSingle();
  assertSupabaseOk(byCodeRaw, 'LOOKUP_ORDER_BY_CODE');
  if (byCodeRaw.data && (byCodeRaw.data as { payload?: ServerOrderRecord }).payload) {
    return (byCodeRaw.data as { payload: ServerOrderRecord }).payload;
  }

  return null;
}

export async function findOrderByBraintreeRefFromSupabase(
  txId?: string,
  orderNumber?: string
): Promise<ServerOrderRecord | null> {
  const admin = getSupabaseAdminClient();
  if (!admin) return null;

  if (txId) {
    const byTx = await admin
      .from('orders')
      .select('payload')
      .eq('payload->>braintreeTransactionId', txId)
      .limit(1)
      .maybeSingle();
    assertSupabaseOk(byTx, 'FIND_ORDER_BY_BT_TX');
    if (byTx.data && (byTx.data as { payload?: ServerOrderRecord }).payload) {
      return (byTx.data as { payload: ServerOrderRecord }).payload;
    }
  }

  if (orderNumber) {
    const byNo = await admin
      .from('orders')
      .select('payload')
      .eq('order_number', orderNumber)
      .maybeSingle();
    assertSupabaseOk(byNo, 'FIND_ORDER_BY_BT_ORDER_NO');
    if (byNo.data && (byNo.data as { payload?: ServerOrderRecord }).payload) {
      return (byNo.data as { payload: ServerOrderRecord }).payload;
    }
  }
  return null;
}

export async function findOrderByIdempotencyKeyFromSupabase(
  key: string,
  paymentMethod?: string
): Promise<ServerOrderRecord | null> {
  const admin = getSupabaseAdminClient();
  if (!admin) return null;

  let query = admin
    .from('orders')
    .select('payload')
    .eq('payload->>idempotencyKey', key);
  if (paymentMethod) {
    query = query.eq('payment_method', paymentMethod);
  }
  const res = await query.limit(1).maybeSingle();
  assertSupabaseOk(res, 'FIND_ORDER_BY_IDEMPOTENCY');
  if (res.data && (res.data as { payload?: ServerOrderRecord }).payload) {
    return (res.data as { payload: ServerOrderRecord }).payload;
  }
  return null;
}

export async function upsertOrderToSupabase(order: ServerOrderRecord): Promise<void> {
  const admin = getSupabaseAdminClient();
  if (!admin) return;
  const res = await admin.from('orders').upsert(mapOrderToRow(order), { onConflict: 'id' });
  assertSupabaseOk(res, 'UPSERT_ORDER');
}

export async function listActiveOrdersForUserFromSupabase(
  buyerUid: string
): Promise<ServerOrderRecord[]> {
  const admin = getSupabaseAdminClient();
  if (!admin) return [];

  const res = await admin
    .from('orders')
    .select('payload')
    .eq('buyer_uid', buyerUid)
    .not('status', 'in', '("COMPLETED","CANCELLED")');
  assertSupabaseOk(res, 'LIST_ACTIVE_USER_ORDERS');
  return Array.isArray(res.data)
    ? res.data
        .map((r) => (r as { payload?: ServerOrderRecord }).payload)
        .filter((o): o is ServerOrderRecord => Boolean(o && typeof o === 'object'))
    : [];
}

export async function anonymizeFinalizedOrdersForUserInSupabase(
  buyerUid: string,
  nowMs: number
): Promise<number> {
  const admin = getSupabaseAdminClient();
  if (!admin) return 0;

  const res = await admin
    .from('orders')
    .select('payload')
    .eq('buyer_uid', buyerUid)
    .in('status', ['COMPLETED', 'CANCELLED']);
  assertSupabaseOk(res, 'SELECT_FINALIZED_USER_ORDERS');

  const rows = Array.isArray(res.data)
    ? res.data
        .map((r) => (r as { payload?: ServerOrderRecord }).payload)
        .filter((o): o is ServerOrderRecord => Boolean(o && typeof o === 'object'))
    : [];

  let count = 0;
  for (const order of rows) {
    count += 1;
    const next: ServerOrderRecord = { ...order };
    next.buyerUid = 'deleted-user';
    next.customerName = 'Deleted Customer';
    next.email = 'deleted@redacted.local';
    delete next.customerPhone;
    next.shippingAddress = 'Redacted upon account deletion';
    delete next.deliveryNote;
    delete next.deliveryCoordinates;
    next.updatedAtMs = nowMs;
    await upsertOrderToSupabase(next);
  }
  return count;
}

export async function countOrdersFromSupabase(): Promise<number> {
  const admin = getSupabaseAdminClient();
  if (!admin) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('PRODUCTION_DATABASE_REQUIRED: Supabase admin client missing.');
    }
    return 0;
  }
  const res = await admin.from('orders').select('id', { count: 'exact', head: true });
  assertSupabaseOk(res, 'COUNT_ORDERS_HEALTH');
  return typeof res.count === 'number'
    ? res.count
    : Array.isArray(res.data)
      ? res.data.length
      : 0;
}

// ---------------------------------------------------------------------------
// Targeted Idempotency Keys
// ---------------------------------------------------------------------------

export async function findIdempotencyFromSupabase(
  key: string,
  route: string
): Promise<IdempotencyRecord | null> {
  const admin = getSupabaseAdminClient();
  if (!admin) return null;

  const res = await admin
    .from('idempotency_keys')
    .select('key, route, order_id, buyer_uid, email, status, error_message, created_at_ms, updated_at_ms')
    .eq('key', key)
    .eq('route', route)
    .maybeSingle();
  assertSupabaseOk(res, 'FIND_IDEMPOTENCY');
  return res.data ? mapIdempotencyRow(res.data as Record<string, unknown>) : null;
}

export async function upsertIdempotencyToSupabase(rec: IdempotencyRecord): Promise<void> {
  const admin = getSupabaseAdminClient();
  if (!admin) return;
  const res = await admin.from('idempotency_keys').upsert(
    {
      key: rec.key,
      route: rec.route,
      order_id: rec.orderId,
      buyer_uid: rec.buyerUid ?? '',
      email: rec.email ?? '',
      status: rec.status,
      error_message: rec.errorMessage ?? null,
      created_at_ms: rec.createdAtMs,
      updated_at_ms: rec.updatedAtMs ?? rec.createdAtMs,
    },
    { onConflict: 'key,route' }
  );
  assertSupabaseOk(res, 'UPSERT_IDEMPOTENCY');
}

export async function updateIdempotencyStatusByOrderIdInSupabase(
  orderId: string,
  status: IdempotencyRecord['status'],
  nowMs: number
): Promise<void> {
  const admin = getSupabaseAdminClient();
  if (!admin) return;
  const res = await admin
    .from('idempotency_keys')
    .update({ status, updated_at_ms: nowMs })
    .eq('order_id', orderId);
  assertSupabaseOk(res, 'UPDATE_IDEMPOTENCY_BY_ORDER');
}

export async function deleteInProgressIdempotencyInSupabase(
  key: string,
  route: string,
  orderId: string
): Promise<void> {
  const admin = getSupabaseAdminClient();
  if (!admin) return;
  await admin
    .from('idempotency_keys')
    .delete()
    .eq('key', key)
    .eq('route', route)
    .eq('order_id', orderId)
    .eq('status', 'IN_PROGRESS');
}

// ---------------------------------------------------------------------------
// Targeted Product Stock
// ---------------------------------------------------------------------------

export async function listProductStockFromSupabase(): Promise<Record<string, ProductStockEntry>> {
  const admin = getSupabaseAdminClient();
  if (!admin) return {};

  const res = await admin
    .from('product_stock')
    .select('product_id, stock, size_stock, variant_stock, updated_at_ms');
  assertSupabaseOk(res, 'LIST_PRODUCT_STOCK');

  const out: Record<string, ProductStockEntry> = {};
  if (Array.isArray(res.data)) {
    for (const row of res.data as Array<Record<string, unknown>>) {
      const pid = typeof row.product_id === 'string' ? row.product_id : '';
      if (!pid) continue;
      out[pid] = {
        productId: pid,
        stock: Number(row.stock ?? 0),
        ...(row.size_stock && typeof row.size_stock === 'object'
          ? { sizeStock: row.size_stock as Record<string, number> }
          : {}),
        ...(row.variant_stock && typeof row.variant_stock === 'object' && !Array.isArray(row.variant_stock)
          ? { variantStock: row.variant_stock as Record<string, Record<string, number>> }
          : {}),
        updatedAtMs: Number(row.updated_at_ms ?? 0),
      };
    }
  }
  return out;
}

export async function findProductStockFromSupabase(
  productId: string
): Promise<ProductStockEntry | null> {
  const admin = getSupabaseAdminClient();
  if (!admin) return null;

  const res = await admin
    .from('product_stock')
    .select('product_id, stock, size_stock, variant_stock, updated_at_ms')
    .eq('product_id', productId)
    .maybeSingle();
  assertSupabaseOk(res, 'FIND_PRODUCT_STOCK');
  if (!res.data) return null;
  const row = res.data as Record<string, unknown>;
  return {
    productId,
    stock: Number(row.stock ?? 0),
    ...(row.size_stock && typeof row.size_stock === 'object'
      ? { sizeStock: row.size_stock as Record<string, number> }
      : {}),
    ...(row.variant_stock && typeof row.variant_stock === 'object' && !Array.isArray(row.variant_stock)
      ? { variantStock: row.variant_stock as Record<string, Record<string, number>> }
      : {}),
    updatedAtMs: Number(row.updated_at_ms ?? 0),
  };
}

export async function upsertProductStockToSupabase(entry: ProductStockEntry): Promise<void> {
  const admin = getSupabaseAdminClient();
  if (!admin) return;
  const res = await admin.from('product_stock').upsert(
    {
      product_id: entry.productId,
      stock: Math.max(0, Math.round(entry.stock)),
      size_stock: entry.sizeStock ?? null,
      variant_stock: entry.variantStock ?? null,
      updated_at_ms: entry.updatedAtMs ?? Date.now(),
    },
    { onConflict: 'product_id' }
  );
  assertSupabaseOk(res, 'UPSERT_PRODUCT_STOCK');
}

// ---------------------------------------------------------------------------
// Targeted Audit Logs
// ---------------------------------------------------------------------------

export async function insertAuditLogToSupabase(entry: ServerAuditEntry): Promise<void> {
  const admin = getSupabaseAdminClient();
  if (!admin) return;
  const res = await admin.from('audit_logs').insert(mapAuditToRow(entry));
  assertSupabaseOk(res, 'INSERT_AUDIT_LOG');
}

export async function listAuditLogsFromSupabase(
  branchId?: string,
  limit = 150
): Promise<ServerAuditEntry[]> {
  const admin = getSupabaseAdminClient();
  if (!admin) return [];

  let query = admin
    .from('audit_logs')
    .select('id, action, actor_uid, actor_label, target_id, branch_id, summary, created_at_ms')
    .order('created_at_ms', { ascending: false })
    .limit(limit);

  if (branchId) {
    query = query.eq('branch_id', branchId);
  }

  const res = await query;
  assertSupabaseOk(res, 'LIST_AUDIT_LOGS');
  return Array.isArray(res.data)
    ? (res.data as Array<Record<string, unknown>>).map((row) => ({
        id: String(row.id ?? ''),
        action: row.action as ServerAuditEntry['action'],
        actorUid: String(row.actor_uid ?? ''),
        actorLabel: String(row.actor_label ?? ''),
        targetId: String(row.target_id ?? ''),
        ...(typeof row.branch_id === 'string' && row.branch_id
          ? { branchId: row.branch_id }
          : {}),
        summary: String(row.summary ?? ''),
        createdAtMs: Number(row.created_at_ms ?? Date.now()),
      }))
    : [];
}

// ---------------------------------------------------------------------------
// Targeted Team Members & Invites
// ---------------------------------------------------------------------------

export async function listTeamMembersFromSupabase(): Promise<ServerTeamAccessEntry[]> {
  const admin = getSupabaseAdminClient();
  if (!admin) return [];

  const res = await admin
    .from('team_members')
    .select('email, name, role, status, branch_id, branch_name, updated_at_ms');
  assertSupabaseOk(res, 'LIST_TEAM_MEMBERS');
  return Array.isArray(res.data)
    ? (res.data as Array<Record<string, unknown>>).map(mapTeamMemberRow)
    : [];
}

export async function findTeamMemberByEmailFromSupabase(
  email: string
): Promise<ServerTeamAccessEntry | null> {
  const admin = getSupabaseAdminClient();
  if (!admin) return null;

  const res = await admin
    .from('team_members')
    .select('email, name, role, status, branch_id, branch_name, updated_at_ms')
    .eq('email', email.toLowerCase())
    .maybeSingle();
  assertSupabaseOk(res, 'FIND_TEAM_MEMBER');
  return res.data ? mapTeamMemberRow(res.data as Record<string, unknown>) : null;
}

export async function upsertTeamMemberToSupabase(
  member: ServerTeamAccessEntry,
  activeShopId = DEFAULT_BACKEND_SHOP_ID
): Promise<void> {
  const admin = getSupabaseAdminClient();
  if (!admin) return;
  const now = member.updatedAtMs ?? Date.now();
  const res = await admin.from('team_members').upsert(
    {
      id: teamMemberRowId(member.email),
      email: member.email.toLowerCase(),
      name: member.name || member.email.split('@')[0] || 'Staff',
      role: member.role,
      status: member.status,
      branch_id: member.branchId || activeShopId || DEFAULT_BACKEND_SHOP_ID,
      branch_name: member.branchName || 'ADDIS BOLE',
      added_by: 'server',
      added_by_email: 'server',
      created_at_ms: now,
      updated_at_ms: now,
    },
    { onConflict: 'id' }
  );
  assertSupabaseOk(res, 'UPSERT_TEAM_MEMBER');
}

export async function deleteTeamMemberByEmailFromSupabase(email: string): Promise<void> {
  const admin = getSupabaseAdminClient();
  if (!admin) return;
  const res = await admin.from('team_members').delete().eq('email', email.toLowerCase());
  assertSupabaseOk(res, 'DELETE_TEAM_MEMBER');
}

export async function listTeamInvitesFromSupabase(limit = 500): Promise<ServerTeamInviteRecord[]> {
  const admin = getSupabaseAdminClient();
  if (!admin) return [];

  const res = await admin
    .from('team_invites')
    .select(
      'id, token_hash, email, name, role, branch_id, branch_name, created_by_uid, created_by_email, created_at_ms, expires_at_ms, consumed_at_ms, consumed_by_uid, revoked_at_ms, email_delivery_status, email_delivery_note'
    )
    .order('created_at_ms', { ascending: false })
    .limit(limit);
  assertSupabaseOk(res, 'LIST_TEAM_INVITES');
  return Array.isArray(res.data)
    ? (res.data as Array<Record<string, unknown>>).map(mapInviteRow)
    : [];
}

export async function findTeamInviteByTokenHashFromSupabase(
  tokenHash: string
): Promise<ServerTeamInviteRecord | null> {
  const admin = getSupabaseAdminClient();
  if (!admin) return null;

  const res = await admin
    .from('team_invites')
    .select(
      'id, token_hash, email, name, role, branch_id, branch_name, created_by_uid, created_by_email, created_at_ms, expires_at_ms, consumed_at_ms, consumed_by_uid, revoked_at_ms, email_delivery_status, email_delivery_note'
    )
    .eq('token_hash', tokenHash)
    .maybeSingle();
  assertSupabaseOk(res, 'FIND_TEAM_INVITE');
  return res.data ? mapInviteRow(res.data as Record<string, unknown>) : null;
}

export async function listPendingTeamInvitesByEmailFromSupabase(
  email: string
): Promise<ServerTeamInviteRecord[]> {
  const admin = getSupabaseAdminClient();
  if (!admin) return [];

  const res = await admin
    .from('team_invites')
    .select(
      'id, token_hash, email, name, role, branch_id, branch_name, created_by_uid, created_by_email, created_at_ms, expires_at_ms, consumed_at_ms, consumed_by_uid, revoked_at_ms, email_delivery_status, email_delivery_note'
    )
    .eq('email', email.toLowerCase())
    .is('consumed_at_ms', null)
    .is('revoked_at_ms', null);
  assertSupabaseOk(res, 'LIST_PENDING_INVITES_BY_EMAIL');
  return Array.isArray(res.data)
    ? (res.data as Array<Record<string, unknown>>).map(mapInviteRow)
    : [];
}

export async function upsertTeamInviteToSupabase(invite: ServerTeamInviteRecord): Promise<void> {
  const admin = getSupabaseAdminClient();
  if (!admin) return;
  const res = await admin.from('team_invites').upsert(
    {
      id: invite.id,
      token_hash: invite.tokenHash,
      email: invite.email.toLowerCase(),
      name: invite.name,
      role: invite.role,
      branch_id: invite.branchId || DEFAULT_BACKEND_SHOP_ID,
      branch_name: invite.branchName || 'ADDIS STUDIO',
      created_by_uid: invite.createdByUid,
      created_by_email: invite.createdByEmail,
      created_at_ms: invite.createdAtMs,
      expires_at_ms: invite.expiresAtMs,
      consumed_at_ms: invite.consumedAtMs ?? null,
      consumed_by_uid: invite.consumedByUid ?? null,
      revoked_at_ms: invite.revokedAtMs ?? null,
      email_delivery_status: invite.emailDeliveryStatus,
      email_delivery_note: invite.emailDeliveryNote ?? null,
    },
    { onConflict: 'id' }
  );
  assertSupabaseOk(res, 'UPSERT_TEAM_INVITE');
}

export async function revokePendingTeamInvitesForEmailInSupabase(
  email: string,
  nowMs: number
): Promise<number> {
  const admin = getSupabaseAdminClient();
  if (!admin) return 0;

  const res = await admin
    .from('team_invites')
    .update({ revoked_at_ms: nowMs })
    .eq('email', email.toLowerCase())
    .is('consumed_at_ms', null)
    .is('revoked_at_ms', null)
    .select('id');
  assertSupabaseOk(res, 'REVOKE_TEAM_INVITES');
  return Array.isArray(res.data) ? res.data.length : 0;
}

// ---------------------------------------------------------------------------
// Targeted Exclusive Waitlist
// ---------------------------------------------------------------------------

export async function findWaitlistEntryByUserIdFromSupabase(
  userId: string
): Promise<ServerWaitlistEntry | null> {
  const admin = getSupabaseAdminClient();
  if (!admin) return null;

  const res = await admin
    .from('exclusive_waitlist')
    .select(
      'id, user_id, email, status, drop_id, invited_at_ms, expires_at_ms, max_units, units_claimed, created_at_ms, updated_at_ms, payload'
    )
    .eq('user_id', userId)
    .maybeSingle();
  assertSupabaseOk(res, 'FIND_WAITLIST_ENTRY');
  return res.data ? mapWaitlistRow(res.data as Record<string, unknown>) : null;
}

export async function listWaitlistFromSupabase(): Promise<ServerWaitlistEntry[]> {
  const admin = getSupabaseAdminClient();
  if (!admin) return [];

  const res = await admin
    .from('exclusive_waitlist')
    .select(
      'id, user_id, email, status, drop_id, invited_at_ms, expires_at_ms, max_units, units_claimed, created_at_ms, updated_at_ms, payload'
    )
    .order('created_at_ms', { ascending: false });
  assertSupabaseOk(res, 'LIST_WAITLIST');
  return Array.isArray(res.data)
    ? (res.data as Array<Record<string, unknown>>)
        .map(mapWaitlistRow)
        .filter((e): e is ServerWaitlistEntry => e !== null)
    : [];
}

export async function upsertWaitlistEntryToSupabase(entry: ServerWaitlistEntry): Promise<void> {
  const admin = getSupabaseAdminClient();
  if (!admin) return;
  const res = await admin
    .from('exclusive_waitlist')
    .upsert(mapWaitlistToRow(entry), { onConflict: 'id' });
  assertSupabaseOk(res, 'UPSERT_WAITLIST_ENTRY');
}

export async function deleteWaitlistByUserIdFromSupabase(userId: string): Promise<boolean> {
  const admin = getSupabaseAdminClient();
  if (!admin) return false;
  const res = await admin
    .from('exclusive_waitlist')
    .delete()
    .eq('user_id', userId)
    .select('id');
  assertSupabaseOk(res, 'DELETE_WAITLIST_ENTRY');
  return Array.isArray(res.data) && res.data.length > 0;
}

// ---------------------------------------------------------------------------
// Targeted Shops & Store Settings
// ---------------------------------------------------------------------------

export async function loadShopsAndSettingsFromSupabase(): Promise<{
  shops: ServerShopLocation[];
  activeShopId: string;
  deletedDefaultShopIds: string[];
  deletedDefaultLookbookIds: string[];
}> {
  const admin = getSupabaseAdminClient();
  if (!admin) {
    return {
      shops: [],
      activeShopId: DEFAULT_BACKEND_SHOP_ID,
      deletedDefaultShopIds: [],
      deletedDefaultLookbookIds: [],
    };
  }

  const [shopsRes, settingsRes] = await Promise.all([
    admin.from('shop_locations').select('id, payload'),
    admin
      .from('store_settings')
      .select('active_shop_id, deleted_default_shop_ids, deleted_default_lookbook_ids')
      .eq('id', 'primary')
      .maybeSingle(),
  ]);
  assertSupabaseOk(shopsRes, 'LOAD_SHOPS');
  assertSupabaseOk(settingsRes, 'LOAD_STORE_SETTINGS');

  const shops: ServerShopLocation[] = Array.isArray(shopsRes.data)
    ? shopsRes.data
        .map((r) => (r as { payload?: ServerShopLocation }).payload)
        .filter((s): s is ServerShopLocation => Boolean(s && typeof s === 'object'))
    : [];

  const settings = settingsRes.data as Record<string, unknown> | null;
  return {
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

export async function saveStoreSettingsToSupabase(settings: {
  activeShopId: string;
  deletedDefaultShopIds: string[];
  deletedDefaultLookbookIds: string[];
}): Promise<void> {
  const admin = getSupabaseAdminClient();
  if (!admin) return;
  const res = await admin.from('store_settings').upsert(
    {
      id: 'primary',
      active_shop_id: settings.activeShopId || DEFAULT_BACKEND_SHOP_ID,
      deleted_default_shop_ids: settings.deletedDefaultShopIds,
      deleted_default_lookbook_ids: settings.deletedDefaultLookbookIds,
      updated_at_ms: Date.now(),
    },
    { onConflict: 'id' }
  );
  assertSupabaseOk(res, 'UPSERT_STORE_SETTINGS');
}

export async function upsertShopLocationToSupabase(shop: ServerShopLocation): Promise<void> {
  const admin = getSupabaseAdminClient();
  if (!admin) return;
  const res = await admin.from('shop_locations').upsert(
    {
      id: shop.id,
      payload: shop,
      updated_at_ms: shop.updatedAtMs ?? Date.now(),
    },
    { onConflict: 'id' }
  );
  assertSupabaseOk(res, 'UPSERT_SHOP_LOCATION');
}

export async function deleteShopLocationFromSupabase(id: string): Promise<void> {
  const admin = getSupabaseAdminClient();
  if (!admin) return;
  const res = await admin.from('shop_locations').delete().eq('id', id);
  assertSupabaseOk(res, 'DELETE_SHOP_LOCATION');
}

// ---------------------------------------------------------------------------
// Targeted Lookbook Frames
// ---------------------------------------------------------------------------

export async function listLookbookFromSupabase(): Promise<ServerLookbookFrame[]> {
  const admin = getSupabaseAdminClient();
  if (!admin) return [];

  const res = await admin
    .from('lookbook_frames')
    .select(
      'id, number, title, location, image, alt, caption, featured_product_ids, created_by, created_at_ms, updated_at_ms'
    )
    .order('created_at_ms', { ascending: false });
  assertSupabaseOk(res, 'LIST_LOOKBOOK');
  return Array.isArray(res.data)
    ? (res.data as Array<Record<string, unknown>>).map(mapLookbookRow)
    : [];
}

export async function findLookbookFrameByIdFromSupabase(
  id: string
): Promise<ServerLookbookFrame | null> {
  const admin = getSupabaseAdminClient();
  if (!admin) return null;

  const res = await admin
    .from('lookbook_frames')
    .select(
      'id, number, title, location, image, alt, caption, featured_product_ids, created_by, created_at_ms, updated_at_ms'
    )
    .eq('id', id)
    .maybeSingle();
  assertSupabaseOk(res, 'FIND_LOOKBOOK');
  return res.data ? mapLookbookRow(res.data as Record<string, unknown>) : null;
}

export async function upsertLookbookFrameToSupabase(frame: ServerLookbookFrame): Promise<void> {
  const admin = getSupabaseAdminClient();
  if (!admin) return;
  const res = await admin.from('lookbook_frames').upsert(
    {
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
    },
    { onConflict: 'id' }
  );
  assertSupabaseOk(res, 'UPSERT_LOOKBOOK_FRAME');
}

export async function deleteLookbookFrameFromSupabase(id: string): Promise<boolean> {
  const admin = getSupabaseAdminClient();
  if (!admin) return false;
  const res = await admin.from('lookbook_frames').delete().eq('id', id).select('id');
  assertSupabaseOk(res, 'DELETE_LOOKBOOK_FRAME');
  return Array.isArray(res.data) && res.data.length > 0;
}

// ---------------------------------------------------------------------------
// Catalog (Clothes & Styled Fits) - Server-Managed Root Admin Writes
// ---------------------------------------------------------------------------

export async function listClothesFromSupabase(): Promise<Array<Record<string, unknown>>> {
  const admin = getSupabaseAdminClient();
  if (!admin) return [];

  const res = await admin.from('clothes').select('*').order('sku', { ascending: true });
  assertSupabaseOk(res, 'LIST_CLOTHES');
  return Array.isArray(res.data) ? (res.data as Array<Record<string, unknown>>) : [];
}

export async function findClothByIdFromSupabase(
  id: string
): Promise<Record<string, unknown> | null> {
  const admin = getSupabaseAdminClient();
  if (!admin) return null;

  const res = await admin.from('clothes').select('*').eq('id', id).maybeSingle();
  assertSupabaseOk(res, 'FIND_CLOTH');
  return res.data ? (res.data as Record<string, unknown>) : null;
}

export async function upsertClothToSupabase(
  row: Record<string, unknown>,
  isNew: boolean
): Promise<Record<string, unknown>> {
  const admin = getSupabaseAdminClient();
  if (!admin) return row;

  if (isNew) {
    const res = await admin.from('clothes').insert(row).select('*').single();
    assertSupabaseOk(res, 'INSERT_CLOTH');
    return (res.data as Record<string, unknown>) ?? row;
  }
  const id = String(row.id);
  const res = await admin.from('clothes').update(row).eq('id', id).select('*').single();
  assertSupabaseOk(res, 'UPDATE_CLOTH');
  return (res.data as Record<string, unknown>) ?? row;
}

export async function deleteClothFromSupabase(id: string): Promise<boolean> {
  const admin = getSupabaseAdminClient();
  if (!admin) return false;
  const res = await admin.from('clothes').delete().eq('id', id).select('id');
  assertSupabaseOk(res, 'DELETE_CLOTH');
  return Array.isArray(res.data) && res.data.length > 0;
}

export async function listStyledFitsFromSupabase(): Promise<Array<Record<string, unknown>>> {
  const admin = getSupabaseAdminClient();
  if (!admin) return [];

  const res = await admin.from('styled_fits').select('*').order('code', { ascending: true });
  assertSupabaseOk(res, 'LIST_STYLED_FITS');
  return Array.isArray(res.data) ? (res.data as Array<Record<string, unknown>>) : [];
}

export async function findStyledFitByIdFromSupabase(
  id: string
): Promise<Record<string, unknown> | null> {
  const admin = getSupabaseAdminClient();
  if (!admin) return null;

  const res = await admin.from('styled_fits').select('*').eq('id', id).maybeSingle();
  assertSupabaseOk(res, 'FIND_STYLED_FIT');
  return res.data ? (res.data as Record<string, unknown>) : null;
}

export async function upsertStyledFitToSupabase(
  row: Record<string, unknown>,
  isNew: boolean
): Promise<Record<string, unknown>> {
  const admin = getSupabaseAdminClient();
  if (!admin) return row;

  if (isNew) {
    const res = await admin.from('styled_fits').insert(row).select('*').single();
    assertSupabaseOk(res, 'INSERT_STYLED_FIT');
    return (res.data as Record<string, unknown>) ?? row;
  }
  const id = String(row.id);
  const res = await admin.from('styled_fits').update(row).eq('id', id).select('*').single();
  assertSupabaseOk(res, 'UPDATE_STYLED_FIT');
  return (res.data as Record<string, unknown>) ?? row;
}

export async function deleteStyledFitFromSupabase(id: string): Promise<boolean> {
  const admin = getSupabaseAdminClient();
  if (!admin) return false;
  const res = await admin.from('styled_fits').delete().eq('id', id).select('id');
  assertSupabaseOk(res, 'DELETE_STYLED_FIT');
  return Array.isArray(res.data) && res.data.length > 0;
}

// ---------------------------------------------------------------------------
// Atomic Order Commit & Cancel RPCs
// ---------------------------------------------------------------------------

export type AtomicOrderRpcOutcome =
  | { ok: true; orderId: string }
  | {
      ok: false;
      code:
        | 'INSUFFICIENT_STOCK'
        | 'DUPLICATE_ORDER_SUBMISSION'
        | 'EXCLUSIVE_ACCESS_REQUIRED'
        | 'EXCLUSIVE_INVITE_EXPIRED'
        | 'EXCLUSIVE_ALLOCATION_EXHAUSTED'
        | 'TX_FAILED';
      productId?: string;
      available?: number;
      requested?: number;
      orderId?: string;
      error?: string;
      maxUnits?: number;
      unitsClaimed?: number;
      requestedUnits?: number;
    };

/**
 * Atomically validates drop waitlist allocation, reserves garment inventory, and inserts
 * the order + idempotency key + audit log inside a single PostgreSQL ACID transaction.
 */
export async function commitOrderViaSupabaseRpc(params: {
  idempotencyKey: string;
  route: 'cod' | 'braintree';
  idempotencyStatus: 'IN_PROGRESS' | 'PENDING_GATEWAY' | 'COMPLETED';
  order: ServerOrderRecord;
  lines: StockReservationLine[];
  extraProducts?: ProductItem[];
  auditEntry?: ServerAuditEntry | null;
  exclusiveClaim?: ExclusiveOrderClaim | null;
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
    p_exclusive_claim: params.exclusiveClaim ?? null,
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
      if (
        code === 'EXCLUSIVE_ACCESS_REQUIRED' ||
        code === 'EXCLUSIVE_INVITE_EXPIRED' ||
        code === 'EXCLUSIVE_ALLOCATION_EXHAUSTED'
      ) {
        return {
          ok: false,
          code,
          ...(typeof result.maxUnits === 'number' ? { maxUnits: result.maxUnits } : {}),
          ...(typeof result.unitsClaimed === 'number'
            ? { unitsClaimed: result.unitsClaimed }
            : {}),
          ...(typeof result.requestedUnits === 'number'
            ? { requestedUnits: result.requestedUnits }
            : {}),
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

// ---------------------------------------------------------------------------
// Promo codes (public.promo_codes)
// ---------------------------------------------------------------------------

function mapRowToPromoCode(row: Record<string, unknown>): PromoCodeRecord {
  return {
    code: String(row.code),
    label: String(row.label),
    type: (row.type === 'FIXED_CENTS' ? 'FIXED_CENTS' : 'PERCENT') as PromoDiscountType,
    value: Number(row.value) || 0,
    minSubtotalCents: Number(row.min_subtotal_cents) || 0,
    ...(row.max_uses !== null && row.max_uses !== undefined
      ? { maxUses: Number(row.max_uses) }
      : {}),
    usedCount: Number(row.used_count) || 0,
    ...(row.expires_at_ms !== null && row.expires_at_ms !== undefined
      ? { expiresAtMs: Number(row.expires_at_ms) }
      : {}),
    active: row.active !== false,
    createdBy: typeof row.created_by === 'string' ? row.created_by : 'system',
    createdAtMs: Number(row.created_at_ms) || Date.now(),
    updatedAtMs: Number(row.updated_at_ms) || Date.now(),
  };
}

export async function listPromoCodesFromSupabase(): Promise<PromoCodeRecord[]> {
  const admin = getSupabaseAdminClient();
  if (!admin) return [];
  const res = await admin
    .from('promo_codes')
    .select('*')
    .order('updated_at_ms', { ascending: false });
  assertSupabaseOk(res, 'PROMO_CODES_LIST');
  return (Array.isArray(res.data) ? res.data : []).map((row) =>
    mapRowToPromoCode(row as Record<string, unknown>)
  );
}

export async function findPromoCodeFromSupabase(
  code: string
): Promise<PromoCodeRecord | undefined> {
  const admin = getSupabaseAdminClient();
  if (!admin) return undefined;
  const res = await admin
    .from('promo_codes')
    .select('*')
    .eq('code', code)
    .maybeSingle();
  assertSupabaseOk(res, 'PROMO_CODE_FIND');
  return res.data ? mapRowToPromoCode(res.data as Record<string, unknown>) : undefined;
}

export async function upsertPromoCodeToSupabase(
  record: PromoCodeRecord
): Promise<PromoCodeRecord> {
  const admin = getSupabaseAdminClient();
  if (!admin) {
    throw new Error('SUPABASE_CLIENT_UNAVAILABLE');
  }
  const row = {
    code: record.code,
    label: record.label,
    type: record.type,
    value: record.value,
    min_subtotal_cents: record.minSubtotalCents,
    max_uses: typeof record.maxUses === 'number' ? record.maxUses : null,
    used_count: record.usedCount,
    expires_at_ms: typeof record.expiresAtMs === 'number' ? record.expiresAtMs : null,
    active: record.active,
    created_by: record.createdBy,
    created_at_ms: record.createdAtMs,
    updated_at_ms: record.updatedAtMs,
  };
  const res = await admin
    .from('promo_codes')
    .upsert(row, { onConflict: 'code' })
    .select('*')
    .single();
  assertSupabaseOk(res, 'PROMO_CODE_UPSERT');
  return mapRowToPromoCode(res.data as Record<string, unknown>);
}

export async function incrementPromoUsageInSupabase(
  code: string,
  nowMs = Date.now()
): Promise<boolean> {
  const admin = getSupabaseAdminClient();
  if (!admin) return false;
  const res = await admin.rpc('increment_promo_usage', {
    p_code: code,
    p_now_ms: nowMs,
  });
  assertSupabaseOk(res, 'PROMO_CODE_INCREMENT');
  const data = res.data as { ok?: boolean } | null;
  return data?.ok === true;
}

export async function deletePromoCodeFromSupabase(code: string): Promise<boolean> {
  const admin = getSupabaseAdminClient();
  if (!admin) return false;
  const res = await admin
    .from('promo_codes')
    .delete()
    .eq('code', code)
    .select('code');
  assertSupabaseOk(res, 'PROMO_CODE_DELETE');
  return Array.isArray(res.data) && res.data.length > 0;
}

// ---------------------------------------------------------------------------
// Restock alerts (public.restock_alerts)
// ---------------------------------------------------------------------------

function mapRowToRestockAlert(row: Record<string, unknown>): RestockAlertRecord {
  return {
    id: String(row.id),
    productId: String(row.product_id),
    productName: String(row.product_name),
    size: String(row.size),
    email: String(row.email),
    ...(typeof row.user_id === 'string' && row.user_id ? { userId: row.user_id } : {}),
    createdAtMs: Number(row.created_at_ms) || Date.now(),
    ...(row.notified_at_ms !== null && row.notified_at_ms !== undefined
      ? { notifiedAtMs: Number(row.notified_at_ms) }
      : {}),
  };
}

export async function listRestockAlertsFromSupabase(): Promise<RestockAlertRecord[]> {
  const admin = getSupabaseAdminClient();
  if (!admin) return [];
  const res = await admin
    .from('restock_alerts')
    .select('*')
    .order('created_at_ms', { ascending: false })
    .limit(1000);
  assertSupabaseOk(res, 'RESTOCK_ALERTS_LIST');
  return (Array.isArray(res.data) ? res.data : []).map((row) =>
    mapRowToRestockAlert(row as Record<string, unknown>)
  );
}

export async function upsertRestockAlertInSupabase(
  record: RestockAlertRecord
): Promise<{ record: RestockAlertRecord; alreadySubscribed: boolean }> {
  const admin = getSupabaseAdminClient();
  if (!admin) {
    throw new Error('SUPABASE_CLIENT_UNAVAILABLE');
  }
  const existingRes = await admin
    .from('restock_alerts')
    .select('*')
    .eq('product_id', record.productId)
    .ilike('size', record.size)
    .ilike('email', record.email)
    .maybeSingle();
  assertSupabaseOk(existingRes, 'RESTOCK_ALERT_LOOKUP');
  if (existingRes.data) {
    const existing = mapRowToRestockAlert(existingRes.data as Record<string, unknown>);
    if (existing.notifiedAtMs) {
      // Allow re-subscribing cleanly if a previous alert was already dispatched.
      const reopenRes = await admin
        .from('restock_alerts')
        .update({ notified_at_ms: null, created_at_ms: record.createdAtMs })
        .eq('id', existing.id)
        .select('*')
        .single();
      assertSupabaseOk(reopenRes, 'RESTOCK_ALERT_REOPEN');
      return {
        record: mapRowToRestockAlert(reopenRes.data as Record<string, unknown>),
        alreadySubscribed: false,
      };
    }
    return { record: existing, alreadySubscribed: true };
  }

  const insertRes = await admin
    .from('restock_alerts')
    .insert({
      id: record.id,
      product_id: record.productId,
      product_name: record.productName,
      size: record.size,
      email: record.email,
      user_id: record.userId ?? null,
      created_at_ms: record.createdAtMs,
      notified_at_ms: null,
    })
    .select('*')
    .single();
  assertSupabaseOk(insertRes, 'RESTOCK_ALERT_INSERT');
  return {
    record: mapRowToRestockAlert(insertRes.data as Record<string, unknown>),
    alreadySubscribed: false,
  };
}

export async function claimRestockAlertsInSupabase(
  productId: string,
  sizes?: string[],
  nowMs = Date.now()
): Promise<RestockAlertRecord[]> {
  const admin = getSupabaseAdminClient();
  if (!admin) return [];
  const res = await admin.rpc('claim_restock_alerts_for_notify', {
    p_product_id: productId,
    p_sizes: sizes && sizes.length > 0 ? sizes : null,
    p_now_ms: nowMs,
  });
  assertSupabaseOk(res, 'RESTOCK_ALERTS_CLAIM');
  return (Array.isArray(res.data) ? res.data : []).map((row) =>
    mapRowToRestockAlert(row as Record<string, unknown>)
  );
}

export async function deleteRestockAlertFromSupabase(id: string): Promise<boolean> {
  const admin = getSupabaseAdminClient();
  if (!admin) return false;
  const res = await admin
    .from('restock_alerts')
    .delete()
    .eq('id', id)
    .select('id');
  assertSupabaseOk(res, 'RESTOCK_ALERT_DELETE');
  return Array.isArray(res.data) && res.data.length > 0;
}

// ---------------------------------------------------------------------------
// Return & Exchange Requests (public.return_requests)
// ---------------------------------------------------------------------------

function mapRowToReturnRequest(row: Record<string, unknown>): ReturnRequestRecord {
  return {
    id: String(row.id),
    orderNumber: String(row.order_number),
    branchId: String(row.branch_id),
    customerEmail: String(row.customer_email),
    customerName: String(row.customer_name),
    kind: (row.kind === 'EXCHANGE' ? 'EXCHANGE' : 'RETURN') as ReturnRequestKind,
    productId: String(row.product_id),
    productName: String(row.product_name),
    size: String(row.size),
    ...(typeof row.color_variant_id === 'string' && row.color_variant_id
      ? { colorVariantId: row.color_variant_id }
      : {}),
    ...(typeof row.color_name === 'string' && row.color_name
      ? { colorName: row.color_name }
      : {}),
    ...(typeof row.requested_size === 'string' && row.requested_size
      ? { requestedSize: row.requested_size }
      : {}),
    reason: String(row.reason),
    status: (
      row.status === 'APPROVED' || row.status === 'DECLINED' || row.status === 'COMPLETED'
        ? row.status
        : 'PENDING'
    ) as ReturnRequestStatus,
    ...(typeof row.staff_note === 'string' ? { staffNote: row.staff_note } : {}),
    ...(row.stock_adjusted_at_ms !== null && row.stock_adjusted_at_ms !== undefined
      ? { stockAdjustedAtMs: Number(row.stock_adjusted_at_ms) }
      : {}),
    createdAtMs: Number(row.created_at_ms) || Date.now(),
    updatedAtMs: Number(row.updated_at_ms) || Date.now(),
  };
}

export async function listReturnRequestsFromSupabase(
  branchFilter?: string
): Promise<ReturnRequestRecord[]> {
  const admin = getSupabaseAdminClient();
  if (!admin) return [];
  let query = admin
    .from('return_requests')
    .select('*')
    .order('created_at_ms', { ascending: false })
    .limit(1000);
  if (branchFilter) {
    query = query.eq('branch_id', branchFilter);
  }
  const res = await query;
  assertSupabaseOk(res, 'RETURN_REQUESTS_LIST');
  return (Array.isArray(res.data) ? res.data : []).map((row) =>
    mapRowToReturnRequest(row as Record<string, unknown>)
  );
}

export async function findReturnRequestByIdFromSupabase(
  id: string
): Promise<ReturnRequestRecord | null> {
  const admin = getSupabaseAdminClient();
  if (!admin) return null;
  const res = await admin
    .from('return_requests')
    .select('*')
    .eq('id', id)
    .maybeSingle();
  assertSupabaseOk(res, 'RETURN_REQUEST_FIND');
  return res.data ? mapRowToReturnRequest(res.data as Record<string, unknown>) : null;
}

export async function insertReturnRequestToSupabase(
  record: ReturnRequestRecord
): Promise<{ ok: true; record: ReturnRequestRecord } | { ok: false; error: string }> {
  const admin = getSupabaseAdminClient();
  if (!admin) {
    throw new Error('SUPABASE_CLIENT_UNAVAILABLE');
  }
  const res = await admin
    .from('return_requests')
    .insert({
      id: record.id,
      order_number: record.orderNumber,
      branch_id: record.branchId,
      customer_email: record.customerEmail,
      customer_name: record.customerName,
      kind: record.kind,
      product_id: record.productId,
      product_name: record.productName,
      size: record.size,
      color_variant_id: record.colorVariantId ?? null,
      color_name: record.colorName ?? null,
      requested_size: record.requestedSize ?? null,
      reason: record.reason,
      status: record.status,
      staff_note: record.staffNote ?? null,
      stock_adjusted_at_ms: null,
      created_at_ms: record.createdAtMs,
      updated_at_ms: record.updatedAtMs,
    })
    .select('*')
    .single();
  if (res.error) {
    if ((res.error as { code?: string }).code === '23505') {
      return {
        ok: false,
        error: `An active ${record.kind.toLowerCase()} request already exists for ${record.productName} (${record.size}).`,
      };
    }
    throw new Error(`SUPABASE_RETURN_REQUEST_INSERT_FAILED: ${res.error.message}`);
  }
  return { ok: true, record: mapRowToReturnRequest(res.data as Record<string, unknown>) };
}

export async function updateReturnRequestInSupabase(params: {
  id: string;
  status: ReturnRequestStatus;
  staffNote?: string;
  updatedAtMs: number;
}): Promise<ReturnRequestRecord> {
  const admin = getSupabaseAdminClient();
  if (!admin) {
    throw new Error('SUPABASE_CLIENT_UNAVAILABLE');
  }
  const patch: Record<string, unknown> = {
    status: params.status,
    updated_at_ms: params.updatedAtMs,
  };
  if (params.staffNote !== undefined) {
    patch.staff_note = params.staffNote;
  }
  const res = await admin
    .from('return_requests')
    .update(patch)
    .eq('id', params.id)
    .select('*')
    .single();
  assertSupabaseOk(res, 'RETURN_REQUEST_UPDATE');
  return mapRowToReturnRequest(res.data as Record<string, unknown>);
}

export async function completeReturnWithStockAdjustInSupabase(params: {
  id: string;
  staffNote?: string;
  allowedBranchId?: string;
  nowMs?: number;
}): Promise<
  | {
      ok: true;
      record: ReturnRequestRecord;
      previousStock: ProductStockEntry | null;
      nextStock: ProductStockEntry | null;
      restoredSize?: string;
    }
  | { ok: false; status: number; code: string; error: string }
> {
  const admin = getSupabaseAdminClient();
  if (!admin) {
    throw new Error('SUPABASE_CLIENT_UNAVAILABLE');
  }
  const before = await findReturnRequestByIdFromSupabase(params.id);
  const previousStock = before
    ? await findProductStockFromSupabase(before.productId)
    : null;

  const res = await admin.rpc('complete_return_request_with_stock_adjust', {
    p_return_id: params.id,
    p_staff_note: params.staffNote ?? null,
    p_allowed_branch_id: params.allowedBranchId ?? null,
    p_now_ms: params.nowMs ?? Date.now(),
  });
  assertSupabaseOk(res, 'RETURN_REQUEST_COMPLETE_RPC');
  const payload = (res.data ?? {}) as Record<string, unknown>;
  if (payload.ok !== true) {
    const code = typeof payload.code === 'string' ? payload.code : 'COMPLETE_FAILED';
    const message =
      typeof payload.message === 'string'
        ? payload.message
        : 'Unable to complete return request.';
    const status =
      code === 'NOT_FOUND'
        ? 404
        : code === 'FORBIDDEN_BRANCH'
          ? 403
          : code === 'INSUFFICIENT_STOCK' ||
              code === 'INVALID_TRANSITION' ||
              code === 'ALREADY_COMPLETED'
            ? 409
            : 400;
    return { ok: false, status, code, error: message };
  }

  const record = await findReturnRequestByIdFromSupabase(params.id);
  if (!record) {
    return { ok: false, status: 404, code: 'NOT_FOUND', error: 'Return request not found.' };
  }
  const nextStock = await findProductStockFromSupabase(record.productId);
  return {
    ok: true,
    record,
    previousStock,
    nextStock,
    restoredSize: record.size,
  };
}


