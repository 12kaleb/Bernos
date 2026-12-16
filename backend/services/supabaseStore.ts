import type { ProductItem } from '../../shared/catalog.ts';
import type { BackendDatabaseState } from '../store.ts';
import { getSupabaseAdminClient } from './supabase.ts';

const APP_STATE_ROW_ID = 'primary';

let persistQueue: Promise<void> = Promise.resolve();

function parseClothRowToProductItem(row: Record<string, unknown>): ProductItem | null {
  const status = typeof row.status === 'string' ? row.status : '';
  const price = typeof row.price === 'string' ? row.price : '';
  const name = typeof row.name === 'string' ? row.name : '';
  const id = typeof row.id === 'string' ? row.id : '';
  if (!id || status !== 'PUBLISHED' || !price || !name) return null;

  const cat = row.category === 'OUTERWEAR' || row.category === 'TOPS' || row.category === 'BOTTOMS'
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

  const rawStock = typeof row.stock === 'number' && Number.isFinite(row.stock)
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

export async function loadBackendStateFromSupabase(): Promise<Partial<BackendDatabaseState> | null> {
  const admin = getSupabaseAdminClient();
  if (!admin) return null;

  try {
    const { data, error } = await admin
      .from('app_state')
      .select('state')
      .eq('id', APP_STATE_ROW_ID)
      .maybeSingle();

    if (error) {
      console.warn('[supabase] Could not load app_state:', error.message);
      return null;
    }
    if (!data?.state || typeof data.state !== 'object') {
      return null;
    }
    return data.state as Partial<BackendDatabaseState>;
  } catch (err) {
    console.warn(
      '[supabase] Failed loading app_state:',
      err instanceof Error ? err.message : err
    );
    return null;
  }
}

async function syncRelationalTablesToSupabase(state: BackendDatabaseState): Promise<void> {
  const admin = getSupabaseAdminClient();
  if (!admin) return;

  const { error: appStateError } = await admin
    .from('app_state')
    .upsert(
      {
        id: APP_STATE_ROW_ID,
        state,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'id' }
    );

  if (appStateError) {
    console.warn('[supabase] Failed upserting app_state:', appStateError.message);
  }

  // Mirror team_members table from authoritative server teamAccess list
  const memberRows = state.teamAccess.map((m) => ({
    id: m.email.toLowerCase().replace(/[^a-z0-9_-]/g, '_'),
    email: m.email.toLowerCase(),
    name: m.name || m.email.split('@')[0] || 'Staff',
    role: m.role,
    status: m.status,
    branch_id: m.branchId || state.activeShopId || 'addis-bole',
    branch_name: m.branchName || 'ADDIS BOLE',
    added_by: 'server',
    added_by_email: 'server',
    created_at_ms: m.updatedAtMs ?? Date.now(),
    updated_at_ms: m.updatedAtMs ?? Date.now(),
  }));

  if (memberRows.length > 0) {
    await admin.from('team_members').upsert(memberRows, { onConflict: 'id' });
  }
  const activeEmails = new Set(memberRows.map((r) => r.email));
  const { data: existingTeamRows } = await admin.from('team_members').select('id,email');
  if (Array.isArray(existingTeamRows)) {
    const staleIds = existingTeamRows
      .filter((r) => typeof r.email === 'string' && !activeEmails.has(r.email.toLowerCase()))
      .map((r) => r.id);
    if (staleIds.length > 0) {
      await admin.from('team_members').delete().in('id', staleIds);
    }
  }

  // Mirror recent orders into orders table for SQL/RLS querying
  if (state.orders.length > 0) {
    const orderRows = state.orders.slice(0, 500).map((order) => ({
      id: order.id,
      order_number: order.orderNumber,
      buyer_uid: order.buyerUid,
      email: order.email,
      branch_id: order.branchId || 'addis-bole',
      status: order.status,
      payment_method: order.paymentMethod,
      payment_status: order.paymentStatus || 'UNPAID_ON_ARRIVAL',
      total_cents: Math.max(0, Math.round(order.totalCents ?? Math.round((order.total || 0) * 100))),
      created_at_ms: order.createdAtMs,
      updated_at_ms: order.updatedAtMs ?? order.createdAtMs,
      payload: order,
    }));
    await admin.from('orders').upsert(orderRows, { onConflict: 'id' });
  }

  // Mirror exclusive waitlist rows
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
    await admin.from('exclusive_waitlist').upsert(waitlistRows, { onConflict: 'id' });
  }
  const activeWaitlistIds = new Set(waitlistRows.map((w) => w.id));
  const { data: existingWaitlistRows } = await admin.from('exclusive_waitlist').select('id');
  if (Array.isArray(existingWaitlistRows)) {
    const removedIds = existingWaitlistRows
      .filter((r) => typeof r.id === 'string' && !activeWaitlistIds.has(r.id))
      .map((r) => r.id);
    if (removedIds.length > 0) {
      await admin.from('exclusive_waitlist').delete().in('id', removedIds);
    }
  }
}

export function queuePersistBackendStateToSupabase(state: BackendDatabaseState): void {
  const admin = getSupabaseAdminClient();
  if (!admin) return;
  const snapshot = structuredClone(state);
  persistQueue = persistQueue
    .then(() => syncRelationalTablesToSupabase(snapshot))
    .catch((err) => {
      console.warn(
        '[supabase] Async state persistence error:',
        err instanceof Error ? err.message : err
      );
    });
}

export async function flushSupabasePersistenceQueue(): Promise<void> {
  await persistQueue;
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
