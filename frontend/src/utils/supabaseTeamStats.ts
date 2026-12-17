import { supabase } from '../supabase';
import {
  emailToMemberKey,
  parseProductStatsDoc,
  parseTeamMemberDoc,
  type ProductStatsRecord,
  type TeamMemberRecord,
} from './adminOperations';

export async function checkOwnTeamMembership(email: string): Promise<TeamMemberRecord | null> {
  if (!supabase) return null;
  const normalized = email.trim().toLowerCase();
  const memberId = emailToMemberKey(normalized);
  const { data, error } = await supabase
    .from('team_members')
    .select('*')
    .eq('id', memberId)
    .maybeSingle();

  if (error || !data) return null;
  const parsed = parseTeamMemberDoc(String(data.id), {
    email: data.email,
    name: data.name,
    role: data.role,
    status: data.status,
    branchId: data.branch_id,
    branchName: data.branch_name,
    addedBy: data.added_by,
    addedByEmail: data.added_by_email,
    createdAtMs: data.created_at_ms,
  });
  if (!parsed || parsed.email !== normalized) return null;
  return parsed;
}

export async function fetchProductStatsOnce(): Promise<Record<string, ProductStatsRecord>> {
  if (!supabase) return {};
  const { data, error } = await supabase
    .from('product_public_stats')
    .select('product_id, likes_count, updated_at')
    .limit(200);
  if (error) throw new Error(error.message);

  const next: Record<string, ProductStatsRecord> = {};
  for (const row of data ?? []) {
    const productId = typeof row.product_id === 'string' ? row.product_id : '';
    if (!productId) continue;
    const parsed = parseProductStatsDoc(productId, {
      productId,
      likesCount: row.likes_count,
      salesCount: 0,
      revenueTotal: 0,
      updatedAtMs:
        typeof row.updated_at === 'string' ? Date.parse(row.updated_at) : undefined,
    });
    if (parsed) {
      next[parsed.productId] = parsed;
    }
  }
  return next;
}

export async function fetchAdminProductStatsOnce(): Promise<Record<string, ProductStatsRecord>> {
  if (!supabase) return {};
  const { data, error } = await supabase
    .from('product_stats')
    .select('product_id, likes_count, sales_count, revenue_total, last_order_id, updated_at')
    .limit(200);
  if (error) throw new Error(error.message);

  const next: Record<string, ProductStatsRecord> = {};
  for (const row of data ?? []) {
    const productId = typeof row.product_id === 'string' ? row.product_id : '';
    if (!productId) continue;
    const parsed = parseProductStatsDoc(productId, {
      productId,
      likesCount: row.likes_count,
      salesCount: row.sales_count,
      revenueTotal: Number(row.revenue_total ?? 0),
      lastOrderId: row.last_order_id,
      updatedAtMs:
        typeof row.updated_at === 'string' ? Date.parse(row.updated_at) : undefined,
    });
    if (parsed) {
      next[parsed.productId] = parsed;
    }
  }
  return next;
}

export function subscribeToUserProductLikes(
  userId: string,
  onData: (likedProductIds: Set<string>) => void,
  onError?: (err: unknown) => void
): () => void {
  if (!supabase) {
    onData(new Set());
    return () => undefined;
  }

  let active = true;
  const load = async () => {
    if (!supabase) return;
    const { data, error } = await supabase
      .from('product_likes')
      .select('product_id')
      .eq('user_id', userId);
    if (error) {
      if (active) onError?.(new Error(error.message));
      return;
    }
    const liked = new Set<string>();
    for (const row of data ?? []) {
      if (typeof row.product_id === 'string' && row.product_id) {
        liked.add(row.product_id);
      }
    }
    if (active) onData(liked);
  };

  void load();

  const channel = supabase
    .channel(`bernos-product-likes-${userId}`)
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'product_likes', filter: `user_id=eq.${userId}` },
      () => void load()
    )
    .subscribe();

  return () => {
    active = false;
    void supabase?.removeChannel(channel);
  };
}

export async function toggleProductLikeRemote(params: {
  productId: string;
  userId: string;
  shouldLike: boolean;
}): Promise<void> {
  if (!supabase) return;
  const { productId, userId, shouldLike } = params;
  const likeId = `${productId}__${userId}`;

  if (shouldLike) {
    const { error } = await supabase.from('product_likes').upsert(
      {
        id: likeId,
        product_id: productId,
        user_id: userId,
      },
      { onConflict: 'id' }
    );
    if (error) throw new Error(error.message);
  } else {
    const { error } = await supabase
      .from('product_likes')
      .delete()
      .eq('id', likeId)
      .eq('user_id', userId);
    if (error) throw new Error(error.message);
  }
}

export async function deleteAllUserSupabaseData(userId: string): Promise<void> {
  if (!supabase || !userId) return;
  await Promise.allSettled([
    supabase.from('saved_fits').delete().eq('owner_id', userId),
    supabase.from('product_likes').delete().eq('user_id', userId),
    supabase.from('product_reviews').delete().eq('user_id', userId),
    supabase.from('profiles').delete().eq('id', userId),
  ]);
}
