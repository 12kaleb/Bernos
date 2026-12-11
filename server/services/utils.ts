import type { Request } from 'express';
import { getServerEnv } from '../config/env.ts';
import { ALL_CLOTHES, type ProductItem } from '../../src/data/collection.ts';
import { getFirebaseProjectConfig } from '../middleware/auth.ts';

export function sanitizeShortText(value: unknown, maxLen: number): string {
  return typeof value === 'string' ? value.trim().slice(0, maxLen) : '';
}

export function isValidSafeUrlOrAsset(value: string): boolean {
  if (value.length < 5 || value.length > 500000) return false;
  if (
    value.startsWith('/api/uploads/') ||
    value.startsWith('/images/') ||
    value.startsWith('/src/assets/')
  ) {
    return !value.includes('..');
  }
  if (value.startsWith('https://') || value.startsWith('http://')) {
    return value.length <= 500;
  }
  if (/^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(value)) {
    return true;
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

function readFirestoreStringField(
  fields: Record<string, Record<string, unknown>> | undefined,
  key: string
): string {
  const raw = fields?.[key]?.stringValue;
  return typeof raw === 'string' ? raw : '';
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
  }
  if (unknownIds.size === 0) return [];

  const firebaseConfig = getFirebaseProjectConfig();
  const dbId = firebaseConfig.firestoreDatabaseId || '(default)';
  try {
    const docs = await Promise.all(
      Array.from(unknownIds).map(async (id) => {
        if (!/^[a-zA-Z0-9_-]+$/.test(id)) return null;
        const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(firebaseConfig.projectId)}/databases/${encodeURIComponent(dbId)}/documents/clothes/${encodeURIComponent(id)}`;
        const resp = await fetch(url).catch(() => null);
        if (!resp || !resp.ok) return null;
        return (await resp.json().catch(() => null)) as {
          fields?: Record<string, Record<string, unknown>>;
        } | null;
      })
    );

    const extra: ProductItem[] = [];
    Array.from(unknownIds).forEach((id, idx) => {
      const docJson = docs[idx];
      const fields = docJson?.fields;
      if (!fields) return;
      const status = readFirestoreStringField(fields, 'status');
      const price = readFirestoreStringField(fields, 'price');
      const name = readFirestoreStringField(fields, 'name');
      if (status !== 'PUBLISHED' || !price || !name) return;
      const cat = readFirestoreStringField(fields, 'category');
      extra.push({
        id,
        sku: readFirestoreStringField(fields, 'sku') || '000',
        name,
        price,
        specs: readFirestoreStringField(fields, 'specs'),
        image: readFirestoreStringField(fields, 'image'),
        alt: readFirestoreStringField(fields, 'alt') || name,
        category:
          cat === 'OUTERWEAR' || cat === 'TOPS' || cat === 'BOTTOMS' ? cat : 'TOPS',
        sizes: ['S', 'M', 'L', 'XL'],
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
      });
    });
    return extra;
  } catch {
    return [];
  }
}
