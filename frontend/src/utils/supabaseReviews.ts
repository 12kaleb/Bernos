import { supabase } from '../supabase';
import {
  buildProductReviewId,
  buildProductReviewPayload,
  parseProductReviewDoc,
  type ProductReviewRecord,
} from './reviews';

function mapReviewRowToDocData(row: Record<string, unknown>): Record<string, unknown> {
  const isStaff =
    typeof row.is_staff === 'boolean'
      ? row.is_staff
      : typeof row.isStaff === 'boolean'
        ? row.isStaff
        : undefined;
  return {
    id: row.id,
    productId: row.product_id ?? row.productId,
    userId: row.user_id ?? row.userId,
    userName: row.user_name ?? row.userName,
    ...(isStaff !== undefined ? { isStaff } : {}),
    rating: row.rating,
    comment: row.comment,
    createdAtMs: typeof row.created_at === 'string' ? Date.parse(row.created_at) : undefined,
    updatedAtMs: typeof row.updated_at === 'string' ? Date.parse(row.updated_at) : undefined,
  };
}

export function subscribeToProductReviews(
  productId: string,
  onData: (reviews: ProductReviewRecord[]) => void,
  onError?: (err: unknown) => void
): () => void {
  if (!supabase) {
    onData([]);
    return () => undefined;
  }

  let active = true;
  const load = async () => {
    if (!supabase) return;
    const { data, error } = await supabase
      .from('product_reviews')
      .select('*')
      .eq('product_id', productId);
    if (error) {
      if (active) onError?.(new Error(error.message));
      return;
    }
    const next: ProductReviewRecord[] = [];
    for (const row of data ?? []) {
      const id = typeof row.id === 'string' ? row.id : '';
      const parsed = id
        ? parseProductReviewDoc(id, mapReviewRowToDocData(row as Record<string, unknown>))
        : null;
      if (parsed) next.push(parsed);
    }
    if (active) onData(next);
  };

  void load();

  const channel = supabase
    .channel(`bernos-reviews-${productId}`)
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'product_reviews', filter: `product_id=eq.${productId}` },
      () => void load()
    )
    .subscribe();

  return () => {
    active = false;
    void supabase?.removeChannel(channel);
  };
}

export async function upsertProductReviewRemote(params: {
  productId: string;
  userId: string;
  displayName?: string | null;
  email?: string | null;
  rating: number;
  comment: string;
}): Promise<void> {
  if (!supabase) {
    throw new Error('Configure Supabase env vars to submit reviews.');
  }
  const payload = buildProductReviewPayload(params);
  const reviewId = buildProductReviewId(params.productId, params.userId);
  const { error } = await supabase.from('product_reviews').upsert(
    {
      id: reviewId,
      product_id: payload.productId,
      user_id: payload.userId,
      user_name: payload.userName,
      rating: payload.rating,
      comment: payload.comment,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'id' }
  );
  if (error) throw new Error(error.message);
}

export async function deleteProductReviewRemote(reviewId: string): Promise<void> {
  if (!supabase) {
    throw new Error('Configure Supabase env vars to delete reviews.');
  }
  const { error } = await supabase.from('product_reviews').delete().eq('id', reviewId);
  if (error) throw new Error(error.message);
}
