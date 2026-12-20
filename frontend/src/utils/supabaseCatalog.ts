import { supabase } from '../supabase';
import {
  createClothOnBackend,
  createStyledFitOnBackend,
  deleteClothOnBackend,
  deleteStyledFitOnBackend,
  resolveApiUrl,
  updateClothOnBackend,
  updateStyledFitOnBackend,
} from './backendApi';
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

function resolveUploadAssetUrl(value: unknown): unknown {
  return typeof value === 'string' && value.startsWith('/api/uploads/')
    ? resolveApiUrl(value)
    : value;
}

function mapClothRowToDocData(row: Record<string, unknown>): Record<string, unknown> {
  const rawGallery = row.gallery_images ?? row.galleryImages;
  const galleryImages = Array.isArray(rawGallery)
    ? rawGallery.map((entry) => resolveUploadAssetUrl(entry))
    : rawGallery;
  const rawVariants = row.color_variants ?? row.colorVariants;
  const colorVariants = Array.isArray(rawVariants)
    ? rawVariants.map((variant) =>
        variant && typeof variant === 'object'
          ? {
              ...(variant as Record<string, unknown>),
              image: resolveUploadAssetUrl((variant as Record<string, unknown>).image),
            }
          : variant
      )
    : rawVariants;

  return {
    sku: row.sku,
    name: row.name,
    price: formatPriceFromCents(row.price_cents ?? row.priceCents, row.price),
    specs: row.specs,
    image: resolveUploadAssetUrl(row.image),
    galleryImages,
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
    colorVariants,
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
    image: resolveUploadAssetUrl(row.image),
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
  let rawRows: Record<string, unknown>[] = [];
  if (!supabase) {
    try {
      const res = await fetch(resolveApiUrl('/api/catalog/clothes'));
      if (!res.ok) return [];
      const json = (await res.json()) as { items?: unknown };
      if (Array.isArray(json.items)) {
        rawRows = json.items.filter(
          (r): r is Record<string, unknown> => Boolean(r && typeof r === 'object')
        );
      }
    } catch {
      return [];
    }
  } else {
    const { data, error } = await supabase
      .from('clothes')
      .select('*')
      .eq('status', 'PUBLISHED')
      .order('created_at', { ascending: true })
      .limit(200);
    if (error) {
      throw new Error(error.message);
    }
    rawRows = (data ?? []) as Record<string, unknown>[];
  }
  const parsed: RemoteProductItem[] = [];
  for (const row of rawRows) {
    const id = typeof row.id === 'string' ? row.id : '';
    const item = id ? parseRemoteClothDoc(id, mapClothRowToDocData(row)) : null;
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
    let active = true;
    void fetchRemoteClothesOnce()
      .then((items) => {
        if (active) onData(items);
      })
      .catch(() => {
        if (active) onData([]);
      });
    return () => {
      active = false;
    };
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
  await createClothOnBackend({
    id: payload.id,
    sku: payload.sku,
    name: payload.name,
    priceCents: parsePriceStringToCents(payload.price),
    specs: payload.specs,
    image: payload.image,
    galleryImages: payload.galleryImages ?? [],
    alt: payload.alt,
    category: payload.category,
    sizes: payload.sizes,
    description: payload.description,
    fabric: payload.fabric,
    fit: payload.fit,
    fitProfile: payload.fitProfile,
    modelNote: payload.modelNote,
    craftDetails: payload.craftDetails,
    colorway: payload.colorway,
    care: payload.care,
    silhouette: payload.silhouette,
    stock: payload.stock,
    sizeStock: payload.sizeStock ?? null,
    ...(payload.colorVariants !== undefined
      ? { colorVariants: payload.colorVariants }
      : {}),
    isExclusive: payload.isExclusive,
    visualTone: payload.visualTone,
    status: payload.status,
  });
}

export async function updateRemoteCloth(
  clothId: string,
  patch: ClothDocumentUpdatePayload,
  clearSizeStock = false
): Promise<void> {
  await updateClothOnBackend(clothId, {
    sku: patch.sku,
    name: patch.name,
    priceCents: parsePriceStringToCents(patch.price),
    specs: patch.specs,
    image: patch.image,
    galleryImages: patch.galleryImages ?? [],
    alt: patch.alt,
    category: patch.category,
    sizes: patch.sizes,
    description: patch.description,
    fabric: patch.fabric,
    fit: patch.fit,
    fitProfile: patch.fitProfile,
    modelNote: patch.modelNote,
    craftDetails: patch.craftDetails,
    colorway: patch.colorway,
    care: patch.care,
    silhouette: patch.silhouette,
    stock: patch.stock,
    ...(clearSizeStock
      ? { clearSizeStock: true }
      : patch.sizeStock !== undefined
        ? { sizeStock: patch.sizeStock }
        : {}),
    ...(patch.colorVariants !== undefined
      ? { colorVariants: patch.colorVariants }
      : {}),
    isExclusive: patch.isExclusive,
    visualTone: patch.visualTone,
    status: patch.status,
  });
}

export async function deleteRemoteCloth(clothId: string): Promise<void> {
  await deleteClothOnBackend(clothId);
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
  await createStyledFitOnBackend({
    id: payload.id,
    code: payload.code,
    name: payload.name,
    subtitle: payload.subtitle,
    occasion: payload.occasion,
    stylistNote: payload.stylistNote,
    ...(payload.image ? { image: payload.image } : {}),
    slots: payload.slots,
    recommendedSizes: payload.recommendedSizes,
    status: payload.status,
  });
}

export async function updateRemoteStyledFit(
  fitId: string,
  patch: StyledFitUpdatePayload,
  clearImage = false
): Promise<void> {
  await updateStyledFitOnBackend(fitId, {
    code: patch.code,
    name: patch.name,
    subtitle: patch.subtitle,
    occasion: patch.occasion,
    stylistNote: patch.stylistNote,
    slots: patch.slots,
    recommendedSizes: patch.recommendedSizes,
    status: patch.status,
    ...(clearImage
      ? { clearImage: true }
      : patch.image !== undefined
        ? { image: patch.image }
        : {}),
  });
}

export async function deleteRemoteStyledFit(fitId: string): Promise<void> {
  await deleteStyledFitOnBackend(fitId);
}
