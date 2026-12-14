import type { Request } from 'express';
import { getServerEnv } from '../config/env.ts';
import { ALL_CLOTHES, type ProductItem } from '../../frontend/src/data/collection.ts';
import { getFirebaseProjectConfig } from '../middleware/auth.ts';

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

export function resolvePublicOrigin(req: Request): string {
  const envOrigin = getServerEnv().APP_URL;
  if (envOrigin && /^https?:\/\/[a-zA-Z0-9.-]+(:\d+)?/.test(envOrigin)) {
    return envOrigin.replace(/\/+$/, '');
  }
  const forwardedProto = sanitizeShortText(req.headers['x-forwarded-proto'], 16)
    .split(',')[0]
    ?.trim();
  const proto =
    forwardedProto === 'https' || req.protocol === 'https' ? 'https' : 'http';
  const rawHost = sanitizeShortText(
    req.headers['x-forwarded-host'] || req.get('host'),
    120
  )
    .split(',')[0]
    ?.trim();
  if (rawHost && /^[a-zA-Z0-9.-]+(:\d+)?$/.test(rawHost)) {
    return `${proto}://${rawHost}`;
  }
  return 'http://localhost:3000';
}

type FirestoreFieldsMap = Record<string, Record<string, unknown>>;

function readFirestoreStringField(
  fields: FirestoreFieldsMap | undefined,
  key: string
): string {
  const raw = fields?.[key]?.stringValue;
  return typeof raw === 'string' ? raw : '';
}

function readFirestoreBooleanField(
  fields: FirestoreFieldsMap | undefined,
  key: string
): boolean | undefined {
  const raw = fields?.[key]?.booleanValue;
  return typeof raw === 'boolean' ? raw : undefined;
}

function readFirestoreNumberValue(val: unknown): number | undefined {
  if (!val || typeof val !== 'object') return undefined;
  const rec = val as Record<string, unknown>;
  if (typeof rec.integerValue === 'string' || typeof rec.integerValue === 'number') {
    const parsed = Number(rec.integerValue);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  if (typeof rec.doubleValue === 'number' || typeof rec.doubleValue === 'string') {
    const parsed = Number(rec.doubleValue);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

function readFirestoreSizesField(fields: FirestoreFieldsMap | undefined): string[] {
  const arr = (fields?.sizes?.arrayValue as { values?: unknown[] } | undefined)?.values;
  if (!Array.isArray(arr)) return ['S', 'M', 'L', 'XL'];
  const sizes = arr
    .map((entry) =>
      entry && typeof entry === 'object'
        ? (entry as Record<string, unknown>).stringValue
        : undefined
    )
    .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
    .map((s) => s.trim().slice(0, 12));
  return sizes.length > 0 ? sizes : ['S', 'M', 'L', 'XL'];
}

function readFirestoreSizeStockField(
  fields: FirestoreFieldsMap | undefined
): Record<string, number> | undefined {
  const rawMap = (
    fields?.sizeStock?.mapValue as { fields?: Record<string, unknown> } | undefined
  )?.fields;
  if (!rawMap || typeof rawMap !== 'object') return undefined;
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(rawMap)) {
    const num = readFirestoreNumberValue(v);
    if (num !== undefined) {
      out[k.slice(0, 12)] = Math.max(0, Math.round(num));
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function parseFirestoreClothDoc(id: string, fields: FirestoreFieldsMap): ProductItem | null {
  const status = readFirestoreStringField(fields, 'status');
  const price = readFirestoreStringField(fields, 'price');
  const name = readFirestoreStringField(fields, 'name');
  if (status !== 'PUBLISHED' || !price || !name) return null;
  const cat = readFirestoreStringField(fields, 'category');
  const sizeStock = readFirestoreSizeStockField(fields);
  const rawStock = readFirestoreNumberValue(fields.stock);
  const stock =
    rawStock !== undefined
      ? Math.max(0, Math.round(rawStock))
      : sizeStock
        ? Object.values(sizeStock).reduce((sum, v) => sum + v, 0)
        : 0;
  const isExclusive = readFirestoreBooleanField(fields, 'isExclusive');

  return {
    id,
    sku: readFirestoreStringField(fields, 'sku') || '000',
    name,
    price,
    specs: readFirestoreStringField(fields, 'specs'),
    image: readFirestoreStringField(fields, 'image'),
    alt: readFirestoreStringField(fields, 'alt') || name,
    category:
      cat === 'OUTERWEAR' || cat === 'TOPS' || cat === 'BOTTOMS' ? cat : 'TOPS',
    sizes: readFirestoreSizesField(fields),
    description: readFirestoreStringField(fields, 'description'),
    fabric: readFirestoreStringField(fields, 'fabric'),
    fit: readFirestoreStringField(fields, 'fit'),
    fitProfile: 'BOXY',
    modelNote: '',
    craftDetails: [],
    colorway: readFirestoreStringField(fields, 'colorway'),
    care: readFirestoreStringField(fields, 'care'),
    silhouette: 'tee',
    visualTone: { base: '#101010', shade: '#1F1F1F', accent: '#C1FF00' },
    stock,
    ...(sizeStock ? { sizeStock } : {}),
    ...(isExclusive ? { isExclusive: true } : {}),
  };
}

export async function resolveExtraCatalogProducts(
  rawItems: unknown[]
): Promise<ProductItem[]> {
  const knownIds = new Set(ALL_CLOTHES.map((item) => item.id));
  const unknownIds = new Set<string>();
  for (const item of rawItems) {
    if (!item || typeof item !== 'object') continue;
    const pid = (item as Record<string, unknown>).productId;
    if (typeof pid === 'string' && pid.trim() && !knownIds.has(pid.trim())) {
      unknownIds.add(pid.trim());
    }
    if (unknownIds.size >= 20) break;
  }
  if (unknownIds.size === 0) return [];

  const now = Date.now();
  const extra: ProductItem[] = [];
  const toFetch: string[] = [];

  for (const id of unknownIds) {
    if (!/^[a-zA-Z0-9_-]+$/.test(id)) continue;
    const cached = extraCatalogCache.get(id);
    if (cached && cached.expiresAtMs > now) {
      if (cached.product) extra.push(cached.product);
    } else {
      toFetch.push(id);
    }
  }

  if (toFetch.length === 0) return extra;

  const firebaseConfig = getFirebaseProjectConfig();
  const dbId = firebaseConfig.firestoreDatabaseId || '(default)';

  const fetched = await Promise.all(
    toFetch.map(async (id) => {
      const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(firebaseConfig.projectId)}/databases/${encodeURIComponent(dbId)}/documents/clothes/${encodeURIComponent(id)}`;
      let resp: Response;
      try {
        resp = await fetch(url);
      } catch {
        throw new Error('CATALOG_UNAVAILABLE');
      }
      if (resp.status === 404) {
        extraCatalogCache.set(id, {
          expiresAtMs: Date.now() + EXTRA_CATALOG_CACHE_TTL_MS,
          product: null,
        });
        return null;
      }
      if (!resp.ok) {
        throw new Error('CATALOG_UNAVAILABLE');
      }
      let docJson: { fields?: FirestoreFieldsMap } | null = null;
      try {
        docJson = (await resp.json()) as { fields?: FirestoreFieldsMap };
      } catch {
        throw new Error('CATALOG_UNAVAILABLE');
      }
      const product = docJson?.fields ? parseFirestoreClothDoc(id, docJson.fields) : null;
      extraCatalogCache.set(id, {
        expiresAtMs: Date.now() + EXTRA_CATALOG_CACHE_TTL_MS,
        product,
      });
      return product;
    })
  );

  for (const product of fetched) {
    if (product) extra.push(product);
  }
  return extra;
}
