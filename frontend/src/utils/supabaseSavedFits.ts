import type { ModelGender, ProductItem } from '../data/collection';
import { supabase, type BernosAuthUser } from '../supabase';
import type { FitSelectionMap } from './catalog';
import {
  deriveSavedFitName,
  getFitSelectionSignature,
  MAX_SAVED_FITS,
  sanitizeFitSelections,
  type SavedFitEntry,
} from './savedFits';

function buildSafeDisplayName(user: BernosAuthUser): string {
  const raw =
    user.displayName?.trim() ||
    user.email?.split('@')[0]?.trim() ||
    user.phoneNumber?.trim() ||
    'Bernos Member';
  return raw.slice(0, 80);
}

function buildSafeEmail(user: BernosAuthUser): string {
  const raw =
    user.email?.trim() ||
    (user.phoneNumber ? `${user.uid.slice(0, 10)}@phone.bernos.studio` : 'member@bernos.studio');
  return raw.slice(0, 120);
}

function sanitizeFitDocId(rawId: string): string {
  const cleaned = rawId.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 128);
  return cleaned || `saved-fit-${Date.now()}`;
}

export async function ensureUserProfile(user: BernosAuthUser): Promise<void> {
  if (!supabase) return;
  const displayName = buildSafeDisplayName(user);
  const email = buildSafeEmail(user);
  const photoURL = user.photoURL?.trim() ? user.photoURL.trim().slice(0, 500) : null;

  await supabase.from('profiles').upsert(
    {
      id: user.uid,
      email,
      display_name: displayName,
      photo_url: photoURL,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'id' }
  );
}

export function subscribeToRemoteSavedFits(
  userId: string,
  products: ProductItem[],
  onData: (fits: SavedFitEntry[]) => void,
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
      .from('saved_fits')
      .select('*')
      .eq('owner_id', userId);
    if (error) {
      if (active) onError?.(new Error(error.message));
      return;
    }

    const parsed: SavedFitEntry[] = [];
    for (const row of data ?? []) {
      const gender = row.gender === 'MEN' || row.gender === 'WOMEN' ? row.gender : null;
      if (!gender) continue;
      const cleanedSelections = sanitizeFitSelections(row.selections, products);
      if (Object.keys(cleanedSelections).length === 0) continue;
      const name =
        typeof row.name === 'string' && row.name.trim()
          ? row.name.trim().slice(0, 60)
          : deriveSavedFitName(cleanedSelections, products);
      const savedAt =
        typeof row.saved_at === 'number' && Number.isFinite(row.saved_at)
          ? row.saved_at
          : Date.now();
      parsed.push({
        id: String(row.id),
        name,
        gender,
        selections: cleanedSelections,
        savedAt,
      });
    }
    parsed.sort((a, b) => b.savedAt - a.savedAt);
    if (active) onData(parsed.slice(0, MAX_SAVED_FITS));
  };

  void load();

  const channel = supabase
    .channel(`bernos-saved-fits-${userId}`)
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'saved_fits', filter: `owner_id=eq.${userId}` },
      () => void load()
    )
    .subscribe();

  return () => {
    active = false;
    void supabase?.removeChannel(channel);
  };
}

export async function upsertRemoteSavedFit(
  userId: string,
  params: {
    gender: ModelGender;
    selections: FitSelectionMap;
    products: ProductItem[];
    existingFits: SavedFitEntry[];
    customName?: string;
  }
): Promise<void> {
  if (!supabase) return;
  const cleanedSelections = sanitizeFitSelections(params.selections, params.products);
  if (Object.keys(cleanedSelections).length === 0) return;

  const signature = getFitSelectionSignature(params.gender, cleanedSelections).slice(0, 160);
  const existingMatch = params.existingFits.find(
    (entry) => getFitSelectionSignature(entry.gender, entry.selections) === signature
  );

  const now = Date.now();
  const resolvedName =
    params.customName && params.customName.trim()
      ? params.customName.trim().slice(0, 60)
      : deriveSavedFitName(cleanedSelections, params.products).slice(0, 60);

  const docId = existingMatch
    ? sanitizeFitDocId(existingMatch.id)
    : sanitizeFitDocId(`saved-fit-${now}-${Math.random().toString(36).slice(2, 6)}`);

  const { error } = await supabase.from('saved_fits').upsert(
    {
      id: docId,
      owner_id: userId,
      name:
        existingMatch && !(params.customName && params.customName.trim())
          ? existingMatch.name
          : resolvedName,
      gender: params.gender,
      signature,
      selections: cleanedSelections,
      saved_at: now,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'id' }
  );
  if (error) throw new Error(error.message);
}

export async function syncLocalFitsToRemote(
  userId: string,
  localFits: SavedFitEntry[],
  products: ProductItem[]
): Promise<void> {
  if (!supabase || localFits.length === 0) return;
  const rows = [];
  for (const entry of localFits.slice(0, MAX_SAVED_FITS)) {
    const cleanedSelections = sanitizeFitSelections(entry.selections, products);
    if (Object.keys(cleanedSelections).length === 0) continue;
    const docId = sanitizeFitDocId(entry.id);
    const signature = getFitSelectionSignature(entry.gender, cleanedSelections).slice(0, 160);
    const name =
      entry.name.trim().slice(0, 60) ||
      deriveSavedFitName(cleanedSelections, products).slice(0, 60);
    rows.push({
      id: docId,
      owner_id: userId,
      name,
      gender: entry.gender,
      signature,
      selections: cleanedSelections,
      saved_at: entry.savedAt,
      updated_at: new Date().toISOString(),
    });
  }
  if (rows.length === 0) return;
  const { error } = await supabase.from('saved_fits').upsert(rows, { onConflict: 'id' });
  if (error) throw new Error(error.message);
}

export async function deleteRemoteSavedFit(userId: string, fitId: string): Promise<void> {
  if (!supabase) return;
  const safeId = sanitizeFitDocId(fitId);
  const { error } = await supabase
    .from('saved_fits')
    .delete()
    .eq('id', safeId)
    .eq('owner_id', userId);
  if (error) throw new Error(error.message);
}

export async function clearRemoteSavedFits(userId: string, fits: SavedFitEntry[]): Promise<void> {
  if (!supabase || fits.length === 0) return;
  const ids = fits.map((entry) => sanitizeFitDocId(entry.id));
  const { error } = await supabase
    .from('saved_fits')
    .delete()
    .eq('owner_id', userId)
    .in('id', ids);
  if (error) throw new Error(error.message);
}
