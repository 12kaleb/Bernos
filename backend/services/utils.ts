import type { Request } from 'express';
import { getServerEnv } from '../config/env.ts';
import { ALL_CLOTHES, type ProductItem } from '../../shared/catalog.ts';
import { loadBackendState } from '../store.ts';
import { isSupabaseBackendConfigured } from './supabase.ts';
import {
  fetchExtraPublishedClothesFromSupabase,
  parseClothRowToProductItem,
} from './supabaseStore.ts';

const EXTRA_CATALOG_CACHE_TTL_MS = 60_000;
const extraCatalogCache = new Map<
  string,
  { expiresAtMs: number; product: ProductItem | null }
>();

export function resetExtraCatalogCacheForTests(): void {
  extraCatalogCache.clear();
}

export function sanitizeShortText(value: unknown, maxLen: number): string {
  return typeof value === 'string' ? value.trim().slice(0, maxLen) : '';
}

export function isValidSafeUrlOrAsset(value: string): boolean {
  if (value.length < 5 || value.length > 500) return false;
  if (
    value.startsWith('/api/uploads/') ||
    value.startsWith('/images/') ||
    value.startsWith('/src/assets/')
  ) {
    return !value.includes('..');
  }
  if (value.startsWith('https://')) {
    return value.length <= 500;
  }
  return false;
}

export function isValidSafeCatalogImageUrl(value: string): boolean {
  if (value.length < 5 || value.length > 500_000) return false;
  if (value.startsWith('data:')) {
    return /^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(value);
  }
  return isValidSafeUrlOrAsset(value);
}

export function resolvePublicOrigin(req: Request): string {
  const env = getServerEnv();
  if (env.APP_URL && /^https?:\/\/[a-zA-Z0-9.-]+(:\d+)?/.test(env.APP_URL)) {
    return env.APP_URL.replace(/\/+$/, '');
  }

  const configuredNonLocalOrigin = env.corsOrigins.find(
    (origin) => !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)
  );
  if (configuredNonLocalOrigin) {
    return configuredNonLocalOrigin;
  }

  const rawHost = sanitizeShortText(req.get('host'), 120);
  if (/^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(rawHost)) {
    return `http://${rawHost}`;
  }

  return `http://localhost:${env.PORT}`;
}

export async function resolveExtraCatalogProducts(
  rawItems: unknown[]
): Promise<ProductItem[]> {
  const requestedIds = new Set<string>();
  for (const item of rawItems) {
    if (!item || typeof item !== 'object') continue;
    const pid = (item as Record<string, unknown>).productId;
    if (typeof pid === 'string' && pid.trim()) {
      requestedIds.add(pid.trim());
    }
    if (requestedIds.size >= 20) break;
  }
  if (requestedIds.size === 0) return [];

  if (!isSupabaseBackendConfigured()) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error(
        'PRODUCTION_DATABASE_REQUIRED: Supabase catalog database is required in production.'
      );
    }
    const local = loadBackendState().localClothes ?? [];
    const out: ProductItem[] = [];
    for (const row of local) {
      if (typeof row.id === 'string' && requestedIds.has(row.id)) {
        const parsed = parseClothRowToProductItem(row);
        if (parsed) {
          const baseItem = ALL_CLOTHES.find((p) => p.id === parsed.id);
          out.push(
            !parsed.colorVariants && baseItem?.colorVariants
              ? { ...parsed, colorVariants: baseItem.colorVariants }
              : parsed
          );
        }
      }
    }
    return out;
  }

  const now = Date.now();
  const extra: ProductItem[] = [];
  const toFetch: string[] = [];

  for (const id of requestedIds) {
    if (!/^[a-zA-Z0-9_-]+$/.test(id)) continue;
    const cached = extraCatalogCache.get(id);
    if (cached && cached.expiresAtMs > now) {
      if (cached.product) extra.push(cached.product);
    } else {
      toFetch.push(id);
    }
  }

  if (toFetch.length === 0) return extra;

  const fetchedMap = await fetchExtraPublishedClothesFromSupabase(toFetch);
  for (const id of toFetch) {
    const rawProduct = fetchedMap.get(id) ?? null;
    const baseItem = rawProduct ? ALL_CLOTHES.find((p) => p.id === rawProduct.id) : undefined;
    const product =
      rawProduct && !rawProduct.colorVariants && baseItem?.colorVariants
        ? { ...rawProduct, colorVariants: baseItem.colorVariants }
        : rawProduct;
    extraCatalogCache.set(id, {
      expiresAtMs: Date.now() + EXTRA_CATALOG_CACHE_TTL_MS,
      product,
    });
    if (product) {
      extra.push(product);
    }
  }
  return extra;
}
