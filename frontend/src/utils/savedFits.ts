import {
  FIT_PRESETS,
  FIT_SLOT_CATEGORIES,
  type FitSlotCategory,
  type ModelGender,
  type ProductItem,
} from '../data/collection';
import type { FitSelectionMap, FitSlotChoice } from './catalog';
import { findMatchingPresetId } from './fitPreview';

export const SAVED_FITS_STORAGE_KEY = 'bernos_saved_fits_v1';
export const MAX_SAVED_FITS = 20;

export interface SavedFitEntry {
  id: string;
  name: string;
  gender: ModelGender;
  selections: FitSelectionMap;
  savedAt: number;
}

export function sanitizeFitSelections(
  rawSelections: unknown,
  products: ProductItem[]
): FitSelectionMap {
  if (!rawSelections || typeof rawSelections !== 'object') {
    return {};
  }

  const productById = new Map(products.map((item) => [item.id, item]));
  const candidate = rawSelections as Record<string, unknown>;
  const cleaned: FitSelectionMap = {};

  for (const slot of FIT_SLOT_CATEGORIES) {
    const rawChoice = candidate[slot];
    if (!rawChoice || typeof rawChoice !== 'object') continue;
    const choice = rawChoice as Partial<FitSlotChoice>;
    if (typeof choice.productId !== 'string' || typeof choice.size !== 'string') {
      continue;
    }
    const product = productById.get(choice.productId);
    if (!product || product.category !== slot) continue;
    const resolvedSize = product.sizes.includes(choice.size)
      ? choice.size
      : (product.sizes[1] ?? product.sizes[0] ?? 'M');
    cleaned[slot] = {
      productId: product.id,
      size: resolvedSize,
    };
  }

  return cleaned;
}

export function getFitSelectionSignature(
  gender: ModelGender,
  selections: FitSelectionMap
): string {
  const slotTokens = FIT_SLOT_CATEGORIES.map((slot) => {
    const pick = selections[slot];
    return pick ? `${slot}:${pick.productId}:${pick.size}` : `${slot}:none`;
  });
  return `${gender}|${slotTokens.join('|')}`;
}

export function deriveSavedFitName(
  selections: FitSelectionMap,
  products: ProductItem[]
): string {
  const presetId = findMatchingPresetId(selections);
  if (presetId) {
    const preset = FIT_PRESETS.find((item) => item.id === presetId);
    if (preset) return preset.name;
  }

  const productById = new Map(products.map((item) => [item.id, item]));
  const pickedNames = FIT_SLOT_CATEGORIES.map((slot) => {
    const pick = selections[slot];
    return pick ? productById.get(pick.productId)?.name : undefined;
  }).filter((name): name is string => Boolean(name));

  if (pickedNames.length === 0) return 'EMPTY FIT';
  if (pickedNames.length <= 2) return pickedNames.join(' + ');
  return `${pickedNames[0]} + ${pickedNames.length - 1} PIECES`;
}

export function sanitizeSavedFits(
  raw: unknown,
  products: ProductItem[]
): SavedFitEntry[] {
  if (!Array.isArray(raw)) return [];

  const seenSignatures = new Set<string>();
  const valid: SavedFitEntry[] = [];

  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const candidate = item as Partial<SavedFitEntry>;
    if (
      typeof candidate.id !== 'string' ||
      !candidate.id.trim() ||
      (candidate.gender !== 'MEN' && candidate.gender !== 'WOMEN')
    ) {
      continue;
    }

    const cleanedSelections = sanitizeFitSelections(
      candidate.selections,
      products
    );
    const slotCount = FIT_SLOT_CATEGORIES.filter((slot) =>
      Boolean(cleanedSelections[slot])
    ).length;
    if (slotCount === 0) continue;

    const signature = getFitSelectionSignature(
      candidate.gender,
      cleanedSelections
    );
    if (seenSignatures.has(signature)) continue;
    seenSignatures.add(signature);

    const name =
      typeof candidate.name === 'string' && candidate.name.trim()
        ? candidate.name.trim().slice(0, 60)
        : deriveSavedFitName(cleanedSelections, products);

    const savedAt =
      typeof candidate.savedAt === 'number' && Number.isFinite(candidate.savedAt)
        ? candidate.savedAt
        : Date.now();

    valid.push({
      id: candidate.id,
      name,
      gender: candidate.gender,
      selections: cleanedSelections,
      savedAt,
    });
  }

  return valid.slice(0, MAX_SAVED_FITS);
}

export function isFitAlreadySaved(
  savedFits: SavedFitEntry[],
  gender: ModelGender,
  selections: FitSelectionMap
): boolean {
  const targetSig = getFitSelectionSignature(gender, selections);
  return savedFits.some(
    (entry) =>
      getFitSelectionSignature(entry.gender, entry.selections) === targetSig
  );
}

export function upsertSavedFit(
  savedFits: SavedFitEntry[],
  params: {
    gender: ModelGender;
    selections: FitSelectionMap;
    products: ProductItem[];
    customName?: string;
    id?: string;
    savedAt?: number;
  }
): {
  savedFits: SavedFitEntry[];
  entry: SavedFitEntry | null;
  alreadyExisted: boolean;
} {
  const cleanedSelections = sanitizeFitSelections(
    params.selections,
    params.products
  );
  const slotCount = FIT_SLOT_CATEGORIES.filter((slot) =>
    Boolean(cleanedSelections[slot])
  ).length;
  if (slotCount === 0) {
    return { savedFits, entry: null, alreadyExisted: false };
  }

  const signature = getFitSelectionSignature(params.gender, cleanedSelections);
  const existingIndex = savedFits.findIndex(
    (item) =>
      getFitSelectionSignature(item.gender, item.selections) === signature
  );

  const now = params.savedAt ?? Date.now();
  const resolvedName =
    params.customName && params.customName.trim()
      ? params.customName.trim().slice(0, 60)
      : deriveSavedFitName(cleanedSelections, params.products);

  if (existingIndex !== -1) {
    const existing = savedFits[existingIndex];
    if (existing) {
      const updated: SavedFitEntry = {
        ...existing,
        name:
          params.customName && params.customName.trim()
            ? resolvedName
            : existing.name,
        savedAt: now,
      };
      const nextList = [
        updated,
        ...savedFits.filter((_, idx) => idx !== existingIndex),
      ].slice(0, MAX_SAVED_FITS);
      return { savedFits: nextList, entry: updated, alreadyExisted: true };
    }
  }

  const newEntry: SavedFitEntry = {
    id: params.id ?? `saved-fit-${now}-${Math.random().toString(36).slice(2, 6)}`,
    name: resolvedName,
    gender: params.gender,
    selections: cleanedSelections,
    savedAt: now,
  };

  return {
    savedFits: [newEntry, ...savedFits].slice(0, MAX_SAVED_FITS),
    entry: newEntry,
    alreadyExisted: false,
  };
}

export function removeSavedFit(
  savedFits: SavedFitEntry[],
  id: string
): SavedFitEntry[] {
  return savedFits.filter((entry) => entry.id !== id);
}

export function loadSavedFitsFromStorage(
  storage: Pick<Storage, 'getItem'> | undefined,
  products: ProductItem[]
): SavedFitEntry[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(SAVED_FITS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return sanitizeSavedFits(parsed, products);
  } catch {
    return [];
  }
}

export function persistSavedFitsToStorage(
  storage: Pick<Storage, 'setItem'> | undefined,
  savedFits: SavedFitEntry[]
): void {
  if (!storage) return;
  try {
    storage.setItem(SAVED_FITS_STORAGE_KEY, JSON.stringify(savedFits));
  } catch {
    // Ignore storage quota or private browsing errors
  }
}

export function formatSavedFitTimestamp(timestamp: number): string {
  try {
    return new Intl.DateTimeFormat('en-US', {
      month: 'short',
      day: 'numeric',
    })
      .format(new Date(timestamp))
      .toUpperCase();
  } catch {
    return 'SAVED';
  }
}

export function getSavedFitSlotDetails(
  selections: FitSelectionMap,
  products: ProductItem[]
): Array<{
  slot: FitSlotCategory;
  product: ProductItem;
  size: string;
}> {
  const productById = new Map(products.map((item) => [item.id, item]));
  const rows: Array<{
    slot: FitSlotCategory;
    product: ProductItem;
    size: string;
  }> = [];

  for (const slot of FIT_SLOT_CATEGORIES) {
    const choice = selections[slot];
    if (!choice) continue;
    const product = productById.get(choice.productId);
    if (!product) continue;
    rows.push({
      slot,
      product,
      size: choice.size,
    });
  }

  return rows;
}

export function findUnsyncedLocalFits(
  localFits: SavedFitEntry[],
  remoteFits: SavedFitEntry[]
): SavedFitEntry[] {
  const remoteSignatures = new Set(
    remoteFits.map((entry) =>
      getFitSelectionSignature(entry.gender, entry.selections)
    )
  );
  return localFits.filter(
    (entry) =>
      !remoteSignatures.has(
        getFitSelectionSignature(entry.gender, entry.selections)
      )
  );
}

export function mergeSavedFits(
  primary: SavedFitEntry[],
  secondary: SavedFitEntry[]
): SavedFitEntry[] {
  const bySignature = new Map<string, SavedFitEntry>();
  for (const entry of [...primary, ...secondary]) {
    const sig = getFitSelectionSignature(entry.gender, entry.selections);
    const existing = bySignature.get(sig);
    if (!existing || entry.savedAt > existing.savedAt) {
      bySignature.set(sig, entry);
    }
  }
  return Array.from(bySignature.values())
    .sort((a, b) => b.savedAt - a.savedAt)
    .slice(0, MAX_SAVED_FITS);
}

