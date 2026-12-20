export interface SavedDeliveryAddress {
  id: string;
  label: string;
  address: string;
  city: string;
  postalCode: string;
  phone?: string;
  deliveryNote?: string;
  distanceKm?: number;
  coordinates?: { lng: number; lat: number };
  updatedAtMs: number;
}

const ADDRESS_PREFIX = 'bernos_saved_addresses_v1_';
const PREFERRED_BRANCH_PREFIX = 'bernos_preferred_branch_v1_';

function storageKey(prefix: string, userScope?: string | null): string {
  const clean = (userScope ?? 'guest').trim().toLowerCase().replace(/[^a-z0-9@._-]/g, '_');
  return `${prefix}${clean || 'guest'}`;
}

export function loadSavedAddresses(userScope?: string | null): SavedDeliveryAddress[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(storageKey(ADDRESS_PREFIX, userScope));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (entry): entry is SavedDeliveryAddress =>
          Boolean(entry) &&
          typeof entry.id === 'string' &&
          typeof entry.label === 'string' &&
          typeof entry.address === 'string' &&
          typeof entry.city === 'string' &&
          typeof entry.postalCode === 'string'
      )
      .slice(0, 5);
  } catch {
    return [];
  }
}

export function saveDeliveryAddress(
  userScope: string | null | undefined,
  input: Omit<SavedDeliveryAddress, 'id' | 'updatedAtMs'>
): SavedDeliveryAddress[] {
  const existing = loadSavedAddresses(userScope);
  const label = input.label.trim().slice(0, 32) || 'Saved Address';
  const address = input.address.trim().slice(0, 180);
  const city = input.city.trim().slice(0, 80);
  const postalCode = input.postalCode.trim().slice(0, 24);
  if (address.length < 5 || !city || postalCode.length < 3) {
    return existing;
  }
  const now = Date.now();
  const normalizedAddr = `${address.toLowerCase()}|${city.toLowerCase()}`;
  const deduped = existing.filter(
    (item) => `${item.address.toLowerCase()}|${item.city.toLowerCase()}` !== normalizedAddr
  );
  const next: SavedDeliveryAddress[] = [
    {
      id: `addr_${now.toString(36)}`,
      label,
      address,
      city,
      postalCode,
      ...(input.phone?.trim() ? { phone: input.phone.trim().slice(0, 32) } : {}),
      ...(input.deliveryNote?.trim()
        ? { deliveryNote: input.deliveryNote.trim().slice(0, 240) }
        : {}),
      ...(typeof input.distanceKm === 'number' && Number.isFinite(input.distanceKm)
        ? { distanceKm: input.distanceKm }
        : {}),
      ...(input.coordinates ? { coordinates: input.coordinates } : {}),
      updatedAtMs: now,
    },
    ...deduped,
  ].slice(0, 5);

  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(storageKey(ADDRESS_PREFIX, userScope), JSON.stringify(next));
    } catch {
      // Ignore storage quota errors
    }
  }
  return next;
}

export function removeSavedAddress(
  userScope: string | null | undefined,
  addressId: string
): SavedDeliveryAddress[] {
  const next = loadSavedAddresses(userScope).filter((item) => item.id !== addressId);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(storageKey(ADDRESS_PREFIX, userScope), JSON.stringify(next));
    } catch {
      // Ignore storage quota errors
    }
  }
  return next;
}

export function loadPreferredBranchId(userScope?: string | null): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const val = window.localStorage.getItem(storageKey(PREFERRED_BRANCH_PREFIX, userScope));
    return val && val.trim() ? val.trim() : null;
  } catch {
    return null;
  }
}

export function savePreferredBranchId(
  userScope: string | null | undefined,
  branchId: string
): void {
  if (typeof window === 'undefined' || !branchId.trim()) return;
  try {
    window.localStorage.setItem(
      storageKey(PREFERRED_BRANCH_PREFIX, userScope),
      branchId.trim()
    );
  } catch {
    // Ignore storage quota errors
  }
}
