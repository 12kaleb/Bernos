import { MAX_DELIVERY_DISTANCE_KM } from './catalog';
import {
  DEFAULT_SHOP_LOCATION,
  DEFAULT_SHOP_LOCATIONS,
  type ShopLocation,
} from '../data/shops';

export interface LngLatPoint {
  lng: number;
  lat: number;
}

export function buildGoogleMapsPinUrl(point: LngLatPoint): string {
  const lat = Number.isFinite(point.lat) ? point.lat.toFixed(6) : '0';
  const lng = Number.isFinite(point.lng) ? point.lng.toFixed(6) : '0';
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${lat},${lng}`)}`;
}

export function formatCoordinatesShort(point: LngLatPoint): string {
  return `${point.lat.toFixed(4)}°, ${point.lng.toFixed(4)}°`;
}

export interface MapboxTokenStatus {
  valid: boolean;
  token: string | null;
  reason?:
    | 'MISSING'
    | 'PLACEHOLDER'
    | 'SECRET_TOKEN_NOT_ALLOWED'
    | 'INVALID_FORMAT';
}

export interface MapboxAddressSuggestion {
  id: string;
  placeName: string;
  streetAddress: string;
  city: string;
  postalCode: string;
  coordinates: LngLatPoint;
}

export interface MapboxRouteEstimate {
  distanceKm: number;
  durationMin: number;
  routeCoordinates: [number, number][];
}

export interface MapBounds {
  minLng: number;
  maxLng: number;
  minLat: number;
  maxLat: number;
}

export interface StudioMapLandmark {
  id: string;
  label: string;
  area: string;
  postalCode: string;
  coordinates: LngLatPoint;
}

export const DEFAULT_STUDIO_ORIGIN = {
  id: DEFAULT_SHOP_LOCATION.id,
  label: DEFAULT_SHOP_LOCATION.name,
  shortLabel: DEFAULT_SHOP_LOCATION.shortLabel,
  address: DEFAULT_SHOP_LOCATION.address,
  city: DEFAULT_SHOP_LOCATION.city,
  postalCode: DEFAULT_SHOP_LOCATION.postalCode,
  coordinates: DEFAULT_SHOP_LOCATION.coordinates,
} as const;

// Backwards-compatible alias referencing the default active studio origin (Addis Ababa)
export const BERNOS_STUDIO_ORIGIN = DEFAULT_STUDIO_ORIGIN;

export function buildFallbackCompassLandmarks(
  origin: LngLatPoint,
  city: string,
  postalCode = '00000'
): StudioMapLandmark[] {
  const safeLat = Math.max(-75, Math.min(75, origin.lat));
  const latStep = 0.038; // ~4.2 km N/S
  const lngCos = Math.max(0.25, Math.cos((safeLat * Math.PI) / 180));
  const lngStep = latStep / lngCos;
  const cityPrefix = city.trim() || 'Studio';

  return [
    {
      id: 'north-sector',
      label: 'NORTH',
      area: `North ${cityPrefix}`,
      postalCode,
      coordinates: {
        lng: Math.round(origin.lng * 10000) / 10000,
        lat: Math.round((origin.lat + latStep) * 10000) / 10000,
      },
    },
    {
      id: 'east-sector',
      label: 'EAST',
      area: `East ${cityPrefix}`,
      postalCode,
      coordinates: {
        lng: Math.round((origin.lng + lngStep) * 10000) / 10000,
        lat: Math.round(origin.lat * 10000) / 10000,
      },
    },
    {
      id: 'south-sector',
      label: 'SOUTH',
      area: `South ${cityPrefix}`,
      postalCode,
      coordinates: {
        lng: Math.round(origin.lng * 10000) / 10000,
        lat: Math.round((origin.lat - latStep) * 10000) / 10000,
      },
    },
    {
      id: 'west-sector',
      label: 'WEST',
      area: `West ${cityPrefix}`,
      postalCode,
      coordinates: {
        lng: Math.round((origin.lng - lngStep) * 10000) / 10000,
        lat: Math.round(origin.lat * 10000) / 10000,
      },
    },
  ];
}

export function getShopMapLandmarks(shop: ShopLocation): StudioMapLandmark[] {
  if (Array.isArray(shop.landmarks) && shop.landmarks.length > 0) {
    return shop.landmarks;
  }
  return buildFallbackCompassLandmarks(
    shop.coordinates,
    shop.city,
    shop.postalCode
  );
}

export function computeMapBoundsForShop(
  origin: LngLatPoint,
  landmarks: StudioMapLandmark[] = [],
  baseRadiusKm = 9.5
): MapBounds {
  const safeLat = Math.max(-75, Math.min(75, origin.lat));
  const kmPerDegLat = 111.0;
  const kmPerDegLng = 111.0 * Math.max(0.25, Math.cos((safeLat * Math.PI) / 180));

  let halfLatSpan = baseRadiusKm / kmPerDegLat;
  let halfLngSpan = baseRadiusKm / kmPerDegLng;

  for (const lm of landmarks) {
    const dLat = Math.abs(lm.coordinates.lat - origin.lat);
    const dLng = Math.abs(lm.coordinates.lng - origin.lng);
    if (dLat * 1.25 > halfLatSpan) {
      halfLatSpan = dLat * 1.25;
    }
    if (dLng * 1.25 > halfLngSpan) {
      halfLngSpan = dLng * 1.25;
    }
  }

  return {
    minLng: Math.round((origin.lng - halfLngSpan) * 10000) / 10000,
    maxLng: Math.round((origin.lng + halfLngSpan) * 10000) / 10000,
    minLat: Math.round((origin.lat - halfLatSpan) * 10000) / 10000,
    maxLat: Math.round((origin.lat + halfLatSpan) * 10000) / 10000,
  };
}

export const STUDIO_MAP_LANDMARKS: StudioMapLandmark[] = getShopMapLandmarks(
  DEFAULT_SHOP_LOCATION
);

export const STUDIO_MAP_BOUNDS: MapBounds = computeMapBoundsForShop(
  DEFAULT_SHOP_LOCATION.coordinates,
  STUDIO_MAP_LANDMARKS
);

export function getLondonShopForLegacyBounds(): ShopLocation {
  return (
    DEFAULT_SHOP_LOCATIONS.find((s) => s.id === 'london-shoreditch') ??
    DEFAULT_SHOP_LOCATION
  );
}

export function projectPointToMapPercent(
  point: LngLatPoint,
  bounds: MapBounds = STUDIO_MAP_BOUNDS
): { xPct: number; yPct: number } {
  const lngSpan = Math.max(0.0001, bounds.maxLng - bounds.minLng);
  const latSpan = Math.max(0.0001, bounds.maxLat - bounds.minLat);
  const xRatio = (point.lng - bounds.minLng) / lngSpan;
  const yRatio = (bounds.maxLat - point.lat) / latSpan;
  const xPct = Math.round(Math.min(97, Math.max(3, xRatio * 100)) * 10) / 10;
  const yPct = Math.round(Math.min(97, Math.max(3, yRatio * 100)) * 10) / 10;
  return { xPct, yPct };
}

export function unprojectMapPercentToPoint(
  xPct: number,
  yPct: number,
  bounds: MapBounds = STUDIO_MAP_BOUNDS
): LngLatPoint {
  const clampedX = Math.min(100, Math.max(0, xPct)) / 100;
  const clampedY = Math.min(100, Math.max(0, yPct)) / 100;
  const lng = bounds.minLng + clampedX * (bounds.maxLng - bounds.minLng);
  const lat = bounds.maxLat - clampedY * (bounds.maxLat - bounds.minLat);
  return {
    lng: Math.round(lng * 10000) / 10000,
    lat: Math.round(lat * 10000) / 10000,
  };
}

export function findNearestLandmarkForShop(
  point: LngLatPoint,
  shop: ShopLocation = DEFAULT_SHOP_LOCATION
): StudioMapLandmark {
  const landmarks = getShopMapLandmarks(shop);
  let best = landmarks[0]!;
  let bestDist = Infinity;
  for (const landmark of landmarks) {
    const d = calculateHaversineKm(point, landmark.coordinates);
    if (d < bestDist) {
      bestDist = d;
      best = landmark;
    }
  }
  return best;
}

export function findNearestStudioLandmark(
  point: LngLatPoint,
  landmarks: StudioMapLandmark[] = STUDIO_MAP_LANDMARKS
): StudioMapLandmark {
  let best = landmarks[0]!;
  let bestDist = Infinity;
  for (const landmark of landmarks) {
    const d = calculateHaversineKm(point, landmark.coordinates);
    if (d < bestDist) {
      bestDist = d;
      best = landmark;
    }
  }
  return best;
}

export function classifyMapboxToken(
  rawToken?: string | null
): MapboxTokenStatus {
  const trimmed = typeof rawToken === 'string' ? rawToken.trim() : '';
  if (!trimmed) {
    return { valid: false, token: null, reason: 'MISSING' };
  }
  const upper = trimmed.toUpperCase();
  if (
    upper.includes('MY_MAPBOX') ||
    upper.includes('YOUR_MAPBOX') ||
    upper === 'MAPBOX_TOKEN'
  ) {
    return { valid: false, token: null, reason: 'PLACEHOLDER' };
  }
  if (trimmed.startsWith('sk.')) {
    return {
      valid: false,
      token: null,
      reason: 'SECRET_TOKEN_NOT_ALLOWED',
    };
  }
  if (!trimmed.startsWith('pk.') || trimmed.length < 20) {
    return { valid: false, token: null, reason: 'INVALID_FORMAT' };
  }
  return { valid: true, token: trimmed };
}

export function getConfiguredMapboxToken(): MapboxTokenStatus {
  const env = (import.meta as unknown as { env?: Record<string, unknown> }).env;
  const raw =
    typeof env?.VITE_MAPBOX_ACCESS_TOKEN === 'string'
      ? env.VITE_MAPBOX_ACCESS_TOKEN
      : '';
  return classifyMapboxToken(raw);
}

function toRadians(deg: number): number {
  return (deg * Math.PI) / 180;
}

export function calculateHaversineKm(a: LngLatPoint, b: LngLatPoint): number {
  const earthRadiusKm = 6371;
  const dLat = toRadians(b.lat - a.lat);
  const dLng = toRadians(b.lng - a.lng);
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);

  const h =
    sinLat * sinLat +
    Math.cos(toRadians(a.lat)) * Math.cos(toRadians(b.lat)) * sinLng * sinLng;
  const km = 2 * earthRadiusKm * Math.asin(Math.min(1, Math.sqrt(h)));
  return Math.round(km * 10) / 10;
}

export function estimateRoadDistanceKm(
  origin: LngLatPoint,
  destination: LngLatPoint
): number {
  const straightKm = calculateHaversineKm(origin, destination);
  if (straightKm < 0.05) return 0.5;
  const estimated = Math.round(straightKm * 1.28 * 10) / 10;
  return Math.min(MAX_DELIVERY_DISTANCE_KM, Math.max(0.5, estimated));
}

export function buildMapboxForwardGeocodeUrl(
  query: string,
  token: string,
  proximity: LngLatPoint = DEFAULT_SHOP_LOCATION.coordinates
): string {
  const params = new URLSearchParams({
    access_token: token,
    types: 'address,poi,place,postcode,neighborhood',
    limit: '5',
    autocomplete: 'true',
    proximity: `${proximity.lng},${proximity.lat}`,
  });
  return `https://api.mapbox.com/geocoding/v5/mapbox.places/${encodeURIComponent(
    query.trim()
  )}.json?${params.toString()}`;
}

export function buildMapboxReverseGeocodeUrl(
  point: LngLatPoint,
  token: string
): string {
  const params = new URLSearchParams({
    access_token: token,
    types: 'address,postcode,place,locality',
    limit: '1',
  });
  return `https://api.mapbox.com/geocoding/v5/mapbox.places/${point.lng},${point.lat}.json?${params.toString()}`;
}

export function buildMapboxDirectionsUrl(
  origin: LngLatPoint,
  destination: LngLatPoint,
  token: string
): string {
  const params = new URLSearchParams({
    geometries: 'geojson',
    overview: 'full',
    access_token: token,
  });
  return `https://api.mapbox.com/directions/v5/mapbox/driving/${origin.lng},${origin.lat};${destination.lng},${destination.lat}?${params.toString()}`;
}

export function parseMapboxGeocodeFeatures(
  payload: unknown
): MapboxAddressSuggestion[] {
  if (!payload || typeof payload !== 'object') return [];
  const rawFeatures = (payload as { features?: unknown }).features;
  if (!Array.isArray(rawFeatures)) return [];

  const results: MapboxAddressSuggestion[] = [];

  for (const feature of rawFeatures) {
    if (!feature || typeof feature !== 'object') continue;
    const item = feature as Record<string, unknown>;
    const id = typeof item.id === 'string' ? item.id : '';
    const placeName =
      typeof item.place_name === 'string' ? item.place_name.trim() : '';
    const center = Array.isArray(item.center) ? item.center : [];
    const lng = typeof center[0] === 'number' ? center[0] : NaN;
    const lat = typeof center[1] === 'number' ? center[1] : NaN;

    if (!placeName || !Number.isFinite(lng) || !Number.isFinite(lat)) {
      continue;
    }

    const streetNumber =
      typeof item.address === 'string' ? item.address.trim() : '';
    const text = typeof item.text === 'string' ? item.text.trim() : '';
    const context = Array.isArray(item.context)
      ? (item.context as Array<Record<string, unknown>>)
      : [];

    let city = '';
    let postalCode = '';

    for (const ctx of context) {
      const ctxId = typeof ctx?.id === 'string' ? ctx.id : '';
      const ctxText = typeof ctx?.text === 'string' ? ctx.text.trim() : '';
      if (!ctxText) continue;

      if (!postalCode && ctxId.startsWith('postcode')) {
        postalCode = ctxText;
      } else if (
        !city &&
        (ctxId.startsWith('place') ||
          ctxId.startsWith('locality') ||
          ctxId.startsWith('district'))
      ) {
        city = ctxText;
      }
    }

    const streetAddress = [streetNumber, text].filter(Boolean).join(' ').trim();
    const resolvedStreet =
      streetAddress || placeName.split(',')[0]?.trim() || placeName;

    if (!city) {
      const parts = placeName.split(',').map((p) => p.trim());
      if (parts.length >= 2) {
        city = parts[1] ?? '';
      }
    }

    results.push({
      id: id || `${lng},${lat}`,
      placeName,
      streetAddress: resolvedStreet,
      city,
      postalCode,
      coordinates: { lng, lat },
    });
  }

  return results;
}

export function parseMapboxDirectionsResult(
  payload: unknown
): MapboxRouteEstimate | null {
  if (!payload || typeof payload !== 'object') return null;
  const routes = (payload as { routes?: unknown }).routes;
  if (!Array.isArray(routes) || routes.length === 0) return null;

  const primary = routes[0] as Record<string, unknown>;
  const distanceMeters =
    typeof primary.distance === 'number' ? primary.distance : NaN;
  const durationSeconds =
    typeof primary.duration === 'number' ? primary.duration : 0;

  if (!Number.isFinite(distanceMeters) || distanceMeters < 0) {
    return null;
  }

  const rawKm = Math.round((distanceMeters / 1000) * 10) / 10;
  const distanceKm = Math.min(
    MAX_DELIVERY_DISTANCE_KM,
    Math.max(0.1, rawKm)
  );
  const durationMin = Math.max(1, Math.round(durationSeconds / 60));

  const geometry =
    primary.geometry && typeof primary.geometry === 'object'
      ? (primary.geometry as Record<string, unknown>)
      : null;
  const rawCoords = Array.isArray(geometry?.coordinates)
    ? geometry.coordinates
    : [];
  const routeCoordinates: [number, number][] = [];

  for (const pt of rawCoords) {
    if (
      Array.isArray(pt) &&
      pt.length >= 2 &&
      typeof pt[0] === 'number' &&
      typeof pt[1] === 'number' &&
      Number.isFinite(pt[0]) &&
      Number.isFinite(pt[1])
    ) {
      routeCoordinates.push([pt[0], pt[1]]);
    }
  }

  return {
    distanceKm,
    durationMin,
    routeCoordinates,
  };
}
