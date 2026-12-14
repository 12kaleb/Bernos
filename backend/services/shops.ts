import {
  DEFAULT_SHOP_LOCATIONS,
  mergeShopLocations,
  resolveActiveShop,
  type ShopLocation,
} from '../../frontend/src/data/shops.ts';
import { DEFAULT_BACKEND_SHOP_ID, type BackendDatabaseState, type ServerOrderRecord } from '../store.ts';

export function sanitizeBranchId(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
}

export function getResolvedShopsState(state: BackendDatabaseState): {
  shops: ShopLocation[];
  activeShopId: string;
  activeShop: ShopLocation;
  deletedDefaultIds: string[];
} {
  const shops = mergeShopLocations(
    DEFAULT_SHOP_LOCATIONS,
    state.shops,
    state.deletedDefaultShopIds
  );
  const activeShop = resolveActiveShop(shops, state.activeShopId);
  return {
    shops,
    activeShopId: activeShop.id,
    activeShop,
    deletedDefaultIds: state.deletedDefaultShopIds,
  };
}

export function resolveBranchInfo(
  state: BackendDatabaseState,
  requestedBranchId?: unknown,
  fallbackToActiveShop = false
): {
  branchId: string;
  branchName: string;
  country: string;
  coordinates: { lng: number; lat: number };
} {
  const resolved = getResolvedShopsState(state);
  const candidate = sanitizeBranchId(requestedBranchId);
  if (candidate) {
    const matched = resolved.shops.find((s) => s.id === candidate);
    if (matched) {
      return {
        branchId: matched.id,
        branchName: (matched.shortLabel || matched.name || matched.id).toUpperCase(),
        country: matched.country,
        coordinates: matched.coordinates,
      };
    }
  }
  if (fallbackToActiveShop) {
    return {
      branchId: resolved.activeShop.id,
      branchName: (
        resolved.activeShop.shortLabel ||
        resolved.activeShop.name ||
        resolved.activeShop.id
      ).toUpperCase(),
      country: resolved.activeShop.country,
      coordinates: resolved.activeShop.coordinates,
    };
  }
  const defaultShop =
    resolved.shops.find((s) => s.id === DEFAULT_BACKEND_SHOP_ID) ||
    resolved.activeShop;
  return {
    branchId: candidate || defaultShop.id,
    branchName: (
      defaultShop.shortLabel ||
      defaultShop.name ||
      defaultShop.id
    ).toUpperCase(),
    country: defaultShop.country,
    coordinates: defaultShop.coordinates,
  };
}

export function orderBelongsToBranch(
  order: Pick<ServerOrderRecord, 'branchId'>,
  targetBranchId: string
): boolean {
  const effectiveOrderBranch =
    sanitizeBranchId(order.branchId) || DEFAULT_BACKEND_SHOP_ID;
  const effectiveTarget = sanitizeBranchId(targetBranchId) || DEFAULT_BACKEND_SHOP_ID;
  return effectiveOrderBranch === effectiveTarget;
}

export function getCallerBranchId(caller?: { branchId?: string } | null): string {
  return sanitizeBranchId(caller?.branchId) || DEFAULT_BACKEND_SHOP_ID;
}

// Braintree merchant entities are restricted to ~46 countries (US, UK, EEA, CA, SG, HK, MY, AU, NZ).
// Ethiopia (Addis Ababa) and UAE/Japan branches require local gateways (e.g. Chapa / Telebirr in Ethiopia).
const BRAINTREE_SUPPORTED_COUNTRIES = new Set([
  'united states',
  'united kingdom',
  'canada',
  'france',
  'germany',
  'italy',
  'spain',
  'netherlands',
  'belgium',
  'ireland',
  'australia',
  'new zealand',
  'singapore',
  'hong kong',
  'malaysia',
  'sweden',
  'norway',
  'denmark',
  'finland',
  'switzerland',
  'austria',
  'portugal',
]);

export function resolveBranchOnlineGateway(
  country: string | undefined,
  branchId?: string
): {
  gateway: 'CHAPA' | 'PAYPAL_BRAINTREE';
  braintreeSupportedCountry: boolean;
  countryNote: string;
} {
  const normCountry = (country ?? '').trim().toLowerCase();
  const normBranch = sanitizeBranchId(branchId);
  if (normCountry === 'ethiopia' || normBranch.startsWith('addis')) {
    return {
      gateway: 'CHAPA',
      braintreeSupportedCountry: false,
      countryNote:
        'Ethiopia branches route online payments via Chapa (Telebirr, CBE Birr & ETB/USD cards); Braintree merchant onboarding excludes Ethiopia.',
    };
  }
  const braintreeSupportedCountry =
    normCountry.length > 0 && BRAINTREE_SUPPORTED_COUNTRIES.has(normCountry);
  return {
    gateway: 'PAYPAL_BRAINTREE',
    braintreeSupportedCountry,
    countryNote: braintreeSupportedCountry
      ? 'PayPal Braintree online checkout is supported for this studio country.'
      : 'Braintree requires a merchant domicile in a supported country (~46 supported markets); use Pay on Arrival or local gateway.',
  };
}
