import { supabase } from '../supabase';
import {
  parseRemoteClothDoc,
  type ClothDocumentUpdatePayload,
  type ClothDocumentWritePayload,
  type RemoteProductItem,
} from './adminCatalog';
import {
  parseRemoteStyledFitDoc,
  type RemoteFitPreset,
  type StyledFitUpdatePayload,
  type StyledFitWritePayload,
} from './styledFits';

function formatPriceFromCents(centsRaw: unknown, legacyPriceRaw: unknown): unknown {
  if (typeof centsRaw === 'number' && Number.isInteger(centsRaw) && centsRaw > 0) {
    const dollars = centsRaw / 100;
    return Number.isInteger(dollars) ? `$${dollars}` : `$${dollars.toFixed(2)}`;
  }
  return legacyPriceRaw;
}

function parsePriceStringToCents(priceRaw: unknown): number {
  if (typeof priceRaw === 'number' && Number.isFinite(priceRaw) && priceRaw > 0) {
    return Math.round(priceRaw * 100);
  }
  if (typeof priceRaw !== 'string') {
    throw new Error('Garment price is invalid.');
  }
  const numeric = Number.parseFloat(priceRaw.replace(/[^0-9.]/g, ''));
  if (!Number.isFinite(numeric) || numeric <= 0) {
    throw new Error('Garment price must be greater than zero.');
  }
  return Math.round(numeric * 100);
}

function mapClothRowToDocData(row: Record<string, unknown>): Record<string, unknown> {
  return {
    sku: row.sku,
    name: row.name,
    price: formatPriceFromCents(row.price_cents ?? row.priceCents, row.price),
    specs: row.specs,
    image: row.image,
    galleryImages: row.gallery_images ?? row.galleryImages,
    alt: row.alt,
    category: row.category,
    sizes: row.sizes,
    description: row.description,
    fabric: row.fabric,
    fit: row.fit,
    fitProfile: row.fit_profile ?? row.fitProfile,
    modelNote: row.model_note ?? row.modelNote,
    craftDetails: row.craft_details ?? row.craftDetails,
    colorway: row.colorway,
    care: row.care,
    silhouette: row.silhouette,
    stock: row.stock,
    sizeStock: row.size_stock ?? row.sizeStock,
    isExclusive: row.is_exclusive ?? row.isExclusive,
    visualTone: row.visual_tone ?? row.visualTone,
    status: row.status,
    createdBy: row.created_by ?? row.createdBy,
    createdAtMs:
      typeof row.created_at === 'string' ? Date.parse(row.created_at) : undefined,
  };
}

function mapStyledFitRowToDocData(row: Record<string, unknown>): Record<string, unknown> {
  const createdAtMs =
    typeof row.created_at === 'string' ? Date.parse(row.created_at) : Number.NaN;
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    subtitle: row.subtitle,
    occasion: row.occasion,
    stylistNote: row.stylist_note ?? row.stylistNote,
    image: row.image,
    slots: row.slots,
    recommendedSizes: row.recommended_sizes ?? row.recommendedSizes,
    status: row.status,
    createdBy: row.created_by ?? row.createdBy,
    ...(Number.isFinite(createdAtMs)
      ? { createdAt: { toMillis: () => createdAtMs } }
      : {}),
  };
}

export async function fetchRemoteClothesOnce(): Promise<RemoteProductItem[]> {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('clothes')
    .select('*')
    .eq('status', 'PUBLISHED')
    .order('created_at', { ascending: true })
    .limit(200);
  if (error) {
    throw new Error(error.message);
  }
  const parsed: RemoteProductItem[] = [];
  for (const row of data ?? []) {
    const id = typeof row.id === 'string' ? row.id : '';
    const item = id ? parseRemoteClothDoc(id, mapClothRowToDocData(row as Record<string, unknown>)) : null;
    if (item) parsed.push(item);
  }
  parsed.sort((a, b) => (a.createdAtMs ?? 0) - (b.createdAtMs ?? 0));
  return parsed;
}

export function subscribeToRemoteClothes(
  onData: (items: RemoteProductItem[]) => void,
  onError?: (err: unknown) => void
): () => void {
  if (!supabase) {
    onData([]);
    return () => undefined;
  }

  let active = true;
  const reload = () => {
    void fetchRemoteClothesOnce()
      .then((items) => {
        if (active) onData(items);
      })
      .catch((err) => {
        if (active) onError?.(err);
      });
  };
  reload();

  const channel = supabase
    .channel('bernos-clothes-feed')
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'clothes' },
      () => reload()
    )
    .subscribe();

  return () => {
    active = false;
    void supabase?.removeChannel(channel);
  };
}

export async function createRemoteCloth(payload: ClothDocumentWritePayload): Promise<void> {
  if (!supabase) {
    throw new Error('Configure Supabase env vars to publish new garments.');
  }
  const { error } = await supabase.from('clothes').insert({
    id: payload.id,
    sku: payload.sku,
    name: payload.name,
    price_cents: parsePriceStringToCents(payload.price),
    specs: payload.specs,
    image: payload.image,
    gallery_images: payload.galleryImages ?? [],
    alt: payload.alt,
    category: payload.category,
    sizes: payload.sizes,
    description: payload.description,
    fabric: payload.fabric,
    fit: payload.fit,
    fit_profile: payload.fitProfile,
    model_note: payload.modelNote,
    craft_details: payload.craftDetails,
    colorway: payload.colorway,
    care: payload.care,
    silhouette: payload.silhouette,
    stock: payload.stock,
    size_stock: payload.sizeStock ?? null,
    is_exclusive: payload.isExclusive,
    visual_tone: payload.visualTone,
    status: payload.status,
    created_by: payload.createdBy,
  });
  if (error) throw new Error(error.message);
}

export async function updateRemoteCloth(
  clothId: string,
  patch: ClothDocumentUpdatePayload,
  clearSizeStock = false
): Promise<void> {
  if (!supabase) {
    throw new Error('Configure Supabase env vars to update garments.');
  }
  const updatePayload: Record<string, unknown> = {
    sku: patch.sku,
    name: patch.name,
    price_cents: parsePriceStringToCents(patch.price),
    specs: patch.specs,
    image: patch.image,
    gallery_images: patch.galleryImages ?? [],
    alt: patch.alt,
    category: patch.category,
    sizes: patch.sizes,
    description: patch.description,
    fabric: patch.fabric,
    fit: patch.fit,
    fit_profile: patch.fitProfile,
    model_note: patch.modelNote,
    craft_details: patch.craftDetails,
    colorway: patch.colorway,
    care: patch.care,
    silhouette: patch.silhouette,
    stock: patch.stock,
    is_exclusive: patch.isExclusive,
    visual_tone: patch.visualTone,
    status: patch.status,
    updated_at: new Date().toISOString(),
  };
  if (clearSizeStock) {
    updatePayload.size_stock = null;
  } else if (patch.sizeStock !== undefined) {
    updatePayload.size_stock = patch.sizeStock;
  }

  const { error } = await supabase.from('clothes').update(updatePayload).eq('id', clothId);
  if (error) throw new Error(error.message);
}

export async function deleteRemoteCloth(clothId: string): Promise<void> {
  if (!supabase) {
    throw new Error('Configure Supabase env vars to delete garments.');
  }
  const { error } = await supabase.from('clothes').delete().eq('id', clothId);
  if (error) throw new Error(error.message);
}

export async function fetchRemoteStyledFitsOnce(): Promise<RemoteFitPreset[]> {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('styled_fits')
    .select('*')
    .eq('status', 'PUBLISHED')
    .order('created_at', { ascending: true })
    .limit(200);
  if (error) {
    throw new Error(error.message);
  }
  const parsed: RemoteFitPreset[] = [];
  for (const row of data ?? []) {
    const id = typeof row.id === 'string' ? row.id : '';
    const fit = id
      ? parseRemoteStyledFitDoc(id, mapStyledFitRowToDocData(row as Record<string, unknown>))
      : null;
    if (fit) parsed.push(fit);
  }
  parsed.sort((a, b) => {
    const timeDiff = (a.createdAtMs ?? 0) - (b.createdAtMs ?? 0);
    if (timeDiff !== 0) return timeDiff;
    return a.code.localeCompare(b.code);
  });
  return parsed;
}

export function subscribeToRemoteStyledFits(
  onData: (fits: RemoteFitPreset[]) => void,
  onError?: (err: unknown) => void
): () => void {
  if (!supabase) {
    onData([]);
    return () => undefined;
  }

  let active = true;
  const reload = () => {
    void fetchRemoteStyledFitsOnce()
      .then((fits) => {
        if (active) onData(fits);
      })
      .catch((err) => {
        if (active) onError?.(err);
      });
  };
  reload();

  const channel = supabase
    .channel('bernos-styled-fits-feed')
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'styled_fits' },
      () => reload()
    )
    .subscribe();

  return () => {
    active = false;
    void supabase?.removeChannel(channel);
  };
}

export async function createRemoteStyledFit(payload: StyledFitWritePayload): Promise<void> {
  if (!supabase) {
    throw new Error('Configure Supabase env vars to save styled fits.');
  }
  const { error } = await supabase.from('styled_fits').insert({
    id: payload.id,
    code: payload.code,
    name: payload.name,
    subtitle: payload.subtitle,
    occasion: payload.occasion,
    stylist_note: payload.stylistNote,
    image: payload.image ?? null,
    slots: payload.slots,
    recommended_sizes: payload.recommendedSizes,
    status: payload.status,
    created_by: payload.createdBy,
  });
  if (error) throw new Error(error.message);
}

export async function updateRemoteStyledFit(
  fitId: string,
  patch: StyledFitUpdatePayload,
  clearImage = false
): Promise<void> {
  if (!supabase) {
    throw new Error('Configure Supabase env vars to update styled fits.');
  }
  const { error } = await supabase
    .from('styled_fits')
    .update({
      code: patch.code,
      name: patch.name,
      subtitle: patch.subtitle,
      occasion: patch.occasion,
      stylist_note: patch.stylistNote,
      slots: patch.slots,
      recommended_sizes: patch.recommendedSizes,
      status: patch.status,
      ...(clearImage ? { image: null } : patch.image !== undefined ? { image: patch.image } : {}),
      updated_at: new Date().toISOString(),
    })
    .eq('id', fitId);
  if (error) throw new Error(error.message);
}

export async function deleteRemoteStyledFit(fitId: string): Promise<void> {
  if (!supabase) {
    throw new Error('Configure Supabase env vars to delete styled fits.');
  }
  const { error } = await supabase.from('styled_fits').delete().eq('id', fitId);
  if (error) throw new Error(error.message);
}
