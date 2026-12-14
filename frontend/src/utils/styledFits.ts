import {
  FIT_SLOT_CATEGORIES,
  type FitPreset,
  type FitSlotCategory,
  type ProductItem,
} from '../data/collection';
import { isValidImageSource } from './adminCatalog';
import type { FitSelectionMap } from './catalog';

export interface RemoteFitPreset extends FitPreset {
  status: 'PUBLISHED';
  createdBy: string;
  createdAtMs?: number;
}

export interface NewStyledFitInput {
  name: string;
  code: string;
  occasion: string;
  stylistNote: string;
  image?: string;
  selections: FitSelectionMap;
}

export interface NewStyledFitErrors {
  name?: string;
  code?: string;
  occasion?: string;
  stylistNote?: string;
  image?: string;
  slots?: string;
}

export interface StyledFitWritePayload {
  id: string;
  code: string;
  name: string;
  subtitle: string;
  occasion: string;
  stylistNote: string;
  image?: string;
  slots: Partial<Record<FitSlotCategory, string>>;
  recommendedSizes: Partial<Record<FitSlotCategory, string>>;
  status: 'PUBLISHED';
  createdBy: string;
}

export function generateNextFitCode(presets: FitPreset[]): string {
  let maxCode = 0;
  for (const preset of presets) {
    const num = Number.parseInt(preset.code.replace(/[^0-9]/g, ''), 10);
    if (Number.isFinite(num) && num > maxCode) {
      maxCode = num;
    }
  }
  return String(maxCode + 1).padStart(2, '0');
}

export function slugifyStyledFitId(
  name: string,
  existingIds: Iterable<string>
): string {
  const existing = new Set(existingIds);
  const rawSlug = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);

  const base = rawSlug ? `fit-${rawSlug}` : 'fit-studio';
  if (!existing.has(base)) return base;

  let index = 2;
  while (existing.has(`${base}-${index}`)) {
    index += 1;
  }
  return `${base}-${index}`;
}

export function deriveFitSubtitle(
  slots: Partial<Record<FitSlotCategory, string>>
): string {
  const count = FIT_SLOT_CATEGORIES.filter((slot) => Boolean(slots[slot])).length;
  if (count >= 3) {
    return '3 PIECES · 15% OFF';
  }
  return '2 PIECES · 10% OFF';
}

export function fitPresetToSelectionMap(
  preset: FitPreset,
  products: ProductItem[]
): FitSelectionMap {
  const productById = new Map(products.map((p) => [p.id, p]));
  const next: FitSelectionMap = {};

  for (const slot of FIT_SLOT_CATEGORIES) {
    const id = preset.slots[slot];
    if (!id) continue;
    const item = productById.get(id);
    if (!item) continue;
    const preferredSize = preset.recommendedSizes[slot];
    next[slot] = {
      productId: item.id,
      size:
        preferredSize && item.sizes.includes(preferredSize)
          ? preferredSize
          : (item.sizes[1] ?? item.sizes[0] ?? 'M'),
    };
  }

  return next;
}

export function validateNewStyledFitInput(
  input: NewStyledFitInput,
  products: ProductItem[]
): NewStyledFitErrors {
  const errors: NewStyledFitErrors = {};
  const productById = new Map(products.map((p) => [p.id, p]));

  const name = input.name.trim();
  if (name.length < 2 || name.length > 80) {
    errors.name = 'Enter a fit name between 2 and 80 characters.';
  }

  const code = input.code.trim();
  if (code.length > 16) {
    errors.code = 'Fit code must be 16 characters or fewer.';
  }

  const occasion = input.occasion.trim();
  if (occasion.length < 2 || occasion.length > 40) {
    errors.occasion = 'Enter an occasion tag (2–40 characters).';
  }

  const stylistNote = input.stylistNote.trim();
  if (stylistNote.length < 10 || stylistNote.length > 260) {
    errors.stylistNote =
      'Write a stylist note between 10 and 260 characters explaining proportions.';
  }

  const wholeImage = input.image?.trim() ?? '';
  if (wholeImage.length > 0 && !isValidImageSource(wholeImage)) {
    errors.image =
      'Import a valid PNG/JPG/WEBP/GIF/AVIF file or paste a valid HTTPS/asset image URL (max 500 chars).';
  }

  const selectedSlots = FIT_SLOT_CATEGORIES.filter((slot) =>
    Boolean(input.selections[slot]?.productId)
  );
  if (selectedSlots.length < 2) {
    errors.slots =
      'Select garments for at least 2 slots (Outerwear, Tops, or Bottoms).';
  } else {
    for (const slot of selectedSlots) {
      const choice = input.selections[slot];
      if (!choice) continue;
      const product = productById.get(choice.productId);
      if (!product) {
        errors.slots = `Selected ${slot.toLowerCase()} garment is no longer in the catalog.`;
        break;
      }
      if (product.category !== slot) {
        errors.slots = `${product.name} belongs to ${product.category}, not ${slot}.`;
        break;
      }
      if (!product.sizes.includes(choice.size)) {
        errors.slots = `Choose a valid size for ${product.name}.`;
        break;
      }
    }
  }

  return errors;
}

export function buildStyledFitDocumentPayload(
  input: NewStyledFitInput,
  createdByUid: string,
  existingPresets: FitPreset[],
  products: ProductItem[]
): StyledFitWritePayload {
  const productById = new Map(products.map((p) => [p.id, p]));
  const slots: Partial<Record<FitSlotCategory, string>> = {};
  const recommendedSizes: Partial<Record<FitSlotCategory, string>> = {};

  for (const slot of FIT_SLOT_CATEGORIES) {
    const choice = input.selections[slot];
    if (!choice?.productId) continue;
    const item = productById.get(choice.productId);
    if (!item || item.category !== slot) continue;
    const resolvedSize = item.sizes.includes(choice.size)
      ? choice.size
      : (item.sizes[1] ?? item.sizes[0] ?? 'M');
    slots[slot] = item.id;
    recommendedSizes[slot] = resolvedSize;
  }

  const normalizedName = input.name.trim().toUpperCase().slice(0, 80);
  const resolvedCode =
    input.code.trim().toUpperCase().slice(0, 16) ||
    generateNextFitCode(existingPresets);
  const trimmedImage = input.image?.trim() ?? '';

  return {
    id: slugifyStyledFitId(
      normalizedName,
      existingPresets.map((preset) => preset.id)
    ),
    code: resolvedCode,
    name: normalizedName,
    subtitle: deriveFitSubtitle(slots),
    occasion: input.occasion.trim().toUpperCase().slice(0, 40),
    stylistNote: input.stylistNote.trim().slice(0, 260),
    ...(trimmedImage && isValidImageSource(trimmedImage)
      ? { image: trimmedImage }
      : {}),
    slots,
    recommendedSizes,
    status: 'PUBLISHED',
    createdBy: createdByUid,
  };
}

export type StyledFitUpdatePayload = Omit<
  StyledFitWritePayload,
  'id' | 'createdBy'
>;

export function buildStyledFitUpdatePayload(
  existing: FitPreset,
  input: NewStyledFitInput,
  products: ProductItem[]
): { payload: StyledFitUpdatePayload; clearImage: boolean } {
  const built = buildStyledFitDocumentPayload(input, 'editor', [], products);
  const trimmedImage = input.image?.trim() ?? '';
  const hasValidImage = Boolean(trimmedImage && isValidImageSource(trimmedImage));
  return {
    payload: {
      code: input.code.trim().toUpperCase().slice(0, 16) || existing.code,
      name: built.name,
      subtitle: built.subtitle,
      occasion: built.occasion,
      stylistNote: built.stylistNote,
      ...(hasValidImage ? { image: trimmedImage } : {}),
      slots: built.slots,
      recommendedSizes: built.recommendedSizes,
      status: 'PUBLISHED',
    },
    clearImage: Boolean(existing.image && !hasValidImage),
  };
}

export function styledFitToFormInput(
  preset: FitPreset,
  products: ProductItem[]
): NewStyledFitInput {
  return {
    name: preset.name,
    code: preset.code,
    occasion: preset.occasion,
    stylistNote: preset.stylistNote,
    image: preset.image ?? '',
    selections: fitPresetToSelectionMap(preset, products),
  };
}

function readTimestampMillis(val: unknown): number | undefined {
  if (
    val &&
    typeof val === 'object' &&
    'toMillis' in val &&
    typeof (val as { toMillis: unknown }).toMillis === 'function'
  ) {
    return (val as { toMillis: () => number }).toMillis();
  }
  return undefined;
}

export function parseRemoteStyledFitDoc(
  docId: string,
  raw: unknown
): RemoteFitPreset | null {
  if (!raw || typeof raw !== 'object') return null;
  const data = raw as Record<string, unknown>;

  if (data.status !== 'PUBLISHED') return null;
  if (typeof data.name !== 'string' || !data.name.trim()) return null;
  if (typeof data.code !== 'string' || !data.code.trim()) return null;
  if (typeof data.occasion !== 'string' || !data.occasion.trim()) return null;
  if (typeof data.stylistNote !== 'string' || !data.stylistNote.trim()) {
    return null;
  }
  if (typeof data.createdBy !== 'string' || !data.createdBy.trim()) return null;
  if (!data.slots || typeof data.slots !== 'object') return null;
  if (!data.recommendedSizes || typeof data.recommendedSizes !== 'object') {
    return null;
  }

  const rawSlots = data.slots as Record<string, unknown>;
  const rawSizes = data.recommendedSizes as Record<string, unknown>;
  const slots: Partial<Record<FitSlotCategory, string>> = {};
  const recommendedSizes: Partial<Record<FitSlotCategory, string>> = {};

  for (const slot of FIT_SLOT_CATEGORIES) {
    const productId = rawSlots[slot];
    const size = rawSizes[slot];
    if (typeof productId === 'string' && productId.trim()) {
      slots[slot] = productId.trim();
      if (typeof size === 'string' && size.trim()) {
        recommendedSizes[slot] = size.trim();
      }
    }
  }

  const slotCount = Object.keys(slots).length;
  if (slotCount < 2) return null;

  const subtitle =
    typeof data.subtitle === 'string' && data.subtitle.trim()
      ? data.subtitle.trim()
      : deriveFitSubtitle(slots);

  const parsedImage =
    typeof data.image === 'string' && isValidImageSource(data.image)
      ? data.image.trim()
      : undefined;

  return {
    id: typeof data.id === 'string' && data.id.trim() ? data.id : docId,
    code: data.code.trim(),
    name: data.name.trim(),
    subtitle,
    occasion: data.occasion.trim(),
    stylistNote: data.stylistNote.trim(),
    ...(parsedImage ? { image: parsedImage } : {}),
    slots,
    recommendedSizes,
    status: 'PUBLISHED',
    createdBy: data.createdBy,
    createdAtMs: readTimestampMillis(data.createdAt),
  };
}

export function mergeStyledFits(
  basePresets: FitPreset[],
  remoteFits: RemoteFitPreset[]
): FitPreset[] {
  const byId = new Map<string, FitPreset>();
  for (const base of basePresets) {
    byId.set(base.id, base);
  }
  for (const remote of remoteFits) {
    byId.set(remote.id, remote);
  }
  return Array.from(byId.values());
}
