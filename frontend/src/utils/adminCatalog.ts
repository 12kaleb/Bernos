import type {
  FitProfile,
  FitSlotCategory,
  GarmentSilhouette,
  GarmentVisualTone,
  ProductColorVariant,
  ProductItem,
} from '../data/collection';
import {
  isSafeImportedImageUrl,
  MAX_CATALOG_IMAGE_DATA_LENGTH,
} from './imageImport';

function readConfiguredRootAdminEmail(): string {
  const metaEnv =
    typeof import.meta !== 'undefined' && (import.meta as unknown as { env?: Record<string, string> }).env
      ? (import.meta as unknown as { env: Record<string, string> }).env.VITE_ROOT_ADMIN_EMAIL
      : undefined;
  const procEnv = typeof process !== 'undefined' ? process.env?.VITE_ROOT_ADMIN_EMAIL || process.env?.ROOT_ADMIN_EMAIL : undefined;
  const raw = (metaEnv ?? procEnv ?? '').trim().toLowerCase();
  if (!raw || raw.startsWith('my_') || !raw.includes('@')) return '';
  return raw;
}

export const ADMIN_EMAIL = readConfiguredRootAdminEmail();
export const MAX_CLOTH_IMAGE_URL_LENGTH = 500;
export const MAX_CLOTH_DATA_IMAGE_LENGTH = 500_000;
export const MAX_CLOTH_TOTAL_IMAGES = 4;
export const MAX_CLOTH_EXTRA_GALLERY_IMAGES = MAX_CLOTH_TOTAL_IMAGES - 1;

export const ALLOWED_CLOTH_SIZES = [
  'S',
  'M',
  'L',
  'XL',
  '28',
  '30',
  '32',
  '34',
] as const;

export const CLOTH_SILHOUETTES_BY_CATEGORY: Record<
  FitSlotCategory,
  GarmentSilhouette[]
> = {
  OUTERWEAR: ['pullover-hoodie', 'zip-hoodie', 'overshirt'],
  TOPS: ['tee', 'longsleeve'],
  BOTTOMS: ['cargo', 'sweatpant'],
};

export interface ClothImagePreset {
  id: string;
  label: string;
  category: FitSlotCategory;
  src: string;
  silhouette: GarmentSilhouette;
  visualTone: GarmentVisualTone;
}

export const CLOTH_IMAGE_PRESETS: ClothImagePreset[] = [
  {
    id: 'preset-hoodie',
    label: 'Washed Pullover Hoodie',
    category: 'OUTERWEAR',
    src: '/images/product-hoodie.png',
    silhouette: 'pullover-hoodie',
    visualTone: { base: '#252628', shade: '#17181A', accent: '#3B3D42' },
  },
  {
    id: 'preset-zip-hoodie',
    label: 'Charcoal Zip Hoodie',
    category: 'OUTERWEAR',
    src: '/src/assets/images/product_zip_hoodie_1795791185661.jpg',
    silhouette: 'zip-hoodie',
    visualTone: { base: '#3A3C40', shade: '#27292C', accent: '#A6ABB4' },
  },
  {
    id: 'preset-overshirt',
    label: 'Matte Field Overshirt',
    category: 'OUTERWEAR',
    src: '/src/assets/images/product_field_overshirt_1795791185857.jpg',
    silhouette: 'overshirt',
    visualTone: { base: '#1B1C1E', shade: '#101011', accent: '#36383D' },
  },
  {
    id: 'preset-tee',
    label: 'Heavyweight Boxy Tee',
    category: 'TOPS',
    src: '/images/product-tee.png',
    silhouette: 'tee',
    visualTone: { base: '#ECEAE2', shade: '#D4D0C4', accent: '#101010' },
  },
  {
    id: 'preset-longsleeve',
    label: 'Slate Box Longsleeve',
    category: 'TOPS',
    src: '/src/assets/images/product_longsleeve_tee_1795791186037.jpg',
    silhouette: 'longsleeve',
    visualTone: { base: '#4C525C', shade: '#383D45', accent: '#6B727E' },
  },
  {
    id: 'preset-cargo',
    label: 'Ripstop Utility Cargo',
    category: 'BOTTOMS',
    src: '/images/product-cargo.png',
    silhouette: 'cargo',
    visualTone: { base: '#555E47', shade: '#3F4734', accent: '#6B755A' },
  },
  {
    id: 'preset-sweatpant',
    label: 'Wide Pintuck Sweatpant',
    category: 'BOTTOMS',
    src: '/src/assets/images/product_wide_sweatpant_1795791188588.jpg',
    silhouette: 'sweatpant',
    visualTone: { base: '#C7C9CB', shade: '#AAADB0', accent: '#101010' },
  },
];

export interface NewClothFormInput {
  name: string;
  sku?: string;
  priceAmount: string;
  category: FitSlotCategory;
  sizes: string[];
  colorway: string;
  specs?: string;
  fabric: string;
  fit: string;
  fitProfile: FitProfile;
  image: string;
  galleryImages?: string[];
  description: string;
  craftDetailsText: string;
  modelNote?: string;
  care?: string;
  silhouette?: GarmentSilhouette;
  stockAmount?: string;
  sizeStock?: Record<string, number>;
  colorVariants?: ProductColorVariant[];
  isExclusive?: boolean;
}

export type NewClothFormErrors = Partial<
  Record<
    | 'name'
    | 'sku'
    | 'priceAmount'
    | 'stockAmount'
    | 'sizeStock'
    | 'sizes'
    | 'colorway'
    | 'specs'
    | 'fabric'
    | 'fit'
    | 'image'
    | 'galleryImages'
    | 'description'
    | 'craftDetailsText'
    | 'modelNote'
    | 'care',
    string
  >
>;

export interface RemoteProductItem extends ProductItem {
  isRemote: true;
  createdBy?: string;
  createdAtMs?: number;
}

export interface ClothDocumentWritePayload {
  id: string;
  sku: string;
  name: string;
  price: string;
  specs: string;
  image: string;
  galleryImages?: string[];
  alt: string;
  category: FitSlotCategory;
  sizes: string[];
  description: string;
  fabric: string;
  fit: string;
  fitProfile: FitProfile;
  modelNote: string;
  craftDetails: string[];
  colorway: string;
  care: string;
  silhouette: GarmentSilhouette;
  stock: number;
  sizeStock?: Record<string, number>;
  colorVariants?: ProductColorVariant[];
  isExclusive: boolean;
  visualTone: GarmentVisualTone;
  status: 'PUBLISHED';
  createdBy: string;
}

export type ClothDocumentUpdatePayload = Omit<
  ClothDocumentWritePayload,
  'id' | 'createdBy'
>;

export function isAdminEmail(
  email?: string | null,
  configuredRootEmail: string = ADMIN_EMAIL || readConfiguredRootAdminEmail()
): boolean {
  if (!email || !configuredRootEmail) return false;
  return email.trim().toLowerCase() === configuredRootEmail.trim().toLowerCase();
}

export function isAuthorizedAdmin(
  user: { email?: string | null; emailVerified?: boolean | null } | null,
  hasAdminRecord = false,
  configuredRootEmail?: string
): boolean {
  if (!user || user.emailVerified !== true) return false;
  return hasAdminRecord || isAdminEmail(user.email, configuredRootEmail);
}

export function generateNextSku(products: ProductItem[]): string {
  let maxNum = 0;
  for (const item of products) {
    const parsed = Number.parseInt(item.sku.replace(/\D/g, ''), 10);
    if (Number.isFinite(parsed) && parsed > maxNum) {
      maxNum = parsed;
    }
  }
  return String(maxNum + 1).padStart(3, '0');
}

export function slugifyClothId(name: string, existingIds: Set<string>): string {
  const base = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 96);

  const root = base || `bernos-piece-${Date.now()}`;
  if (!existingIds.has(root)) {
    return root;
  }

  let suffix = 2;
  while (suffix < 1000) {
    const candidate = `${root.slice(0, 118)}-${suffix}`;
    if (!existingIds.has(candidate)) {
      return candidate;
    }
    suffix += 1;
  }
  return `${root.slice(0, 110)}-${Date.now()}`;
}

export function isValidImageSource(url: string): boolean {
  const trimmed = url.trim();
  if (trimmed.length < 5) return false;
  if (trimmed.startsWith('data:')) {
    return isSafeImportedImageUrl(trimmed, MAX_CLOTH_DATA_IMAGE_LENGTH);
  }
  if (trimmed.length > MAX_CLOTH_IMAGE_URL_LENGTH) return false;
  if (trimmed.startsWith('/')) {
    return !trimmed.startsWith('//');
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function sanitizeGalleryImages(
  rawGallery: unknown,
  primaryImage?: string
): string[] | undefined {
  if (!Array.isArray(rawGallery)) return undefined;
  const primaryTrimmed = primaryImage?.trim() ?? '';
  const cleaned: string[] = [];
  const seen = new Set<string>();
  for (const item of rawGallery) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (
      !trimmed ||
      trimmed === primaryTrimmed ||
      trimmed.startsWith('data:') ||
      trimmed.length > MAX_CLOTH_IMAGE_URL_LENGTH ||
      !isValidImageSource(trimmed) ||
      seen.has(trimmed)
    ) {
      continue;
    }
    seen.add(trimmed);
    cleaned.push(trimmed);
    if (cleaned.length >= MAX_CLOTH_EXTRA_GALLERY_IMAGES) break;
  }
  return cleaned.length > 0 ? cleaned : undefined;
}

export function getProductGalleryPhotos(
  product: Pick<ProductItem, 'image' | 'galleryImages'>,
  max: number = MAX_CLOTH_TOTAL_IMAGES
): string[] {
  const limitCount = Math.max(1, max);
  const combined = [product.image, ...(product.galleryImages ?? [])];
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const raw of combined) {
    if (typeof raw !== 'string') continue;
    const trimmed = raw.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    unique.push(trimmed);
    if (unique.length >= limitCount) break;
  }
  return unique;
}

export function promoteGalleryImageToPrimary(
  currentPrimary: string,
  currentGallery: string[] | undefined,
  galleryIndex: number
): { image: string; galleryImages: string[] } {
  const gallery = currentGallery ?? [];
  const nextPrimary = gallery[galleryIndex]?.trim() ?? '';
  if (!nextPrimary) {
    return {
      image: currentPrimary,
      galleryImages: sanitizeGalleryImages(gallery, currentPrimary) ?? [],
    };
  }
  const previousPrimary = currentPrimary.trim();
  const remaining = gallery.filter((_, idx) => idx !== galleryIndex);
  const reordered =
    previousPrimary &&
    !previousPrimary.startsWith('data:') &&
    previousPrimary.length <= MAX_CLOTH_IMAGE_URL_LENGTH &&
    isValidImageSource(previousPrimary)
      ? [previousPrimary, ...remaining]
      : remaining;
  return {
    image: nextPrimary,
    galleryImages: sanitizeGalleryImages(reordered, nextPrimary) ?? [],
  };
}

export function sanitizeSizeStockMap(
  raw: unknown,
  allowedSizes: readonly string[] = ALLOWED_CLOTH_SIZES
): Record<string, number> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return undefined;
  }
  const allowedSet = new Set<string>(allowedSizes);
  const record = raw as Record<string, unknown>;
  const cleaned: Record<string, number> = {};
  let hasAny = false;

  for (const key of Object.keys(record)) {
    if (!allowedSet.has(key)) continue;
    const val = record[key];
    if (typeof val === 'number' && Number.isFinite(val)) {
      cleaned[key] = Math.max(0, Math.min(100000, Math.round(val)));
      hasAny = true;
    }
  }

  return hasAny ? cleaned : undefined;
}

export function sumSizeStockMap(sizeStock: Record<string, number>): number {
  let sum = 0;
  for (const val of Object.values(sizeStock)) {
    if (typeof val === 'number' && Number.isFinite(val)) {
      sum += Math.max(0, Math.round(val));
    }
  }
  return Math.max(0, Math.min(100000, sum));
}

export function parseCraftDetailsLines(text: string): string[] {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .slice(0, 6)
    .map((line) => line.slice(0, 160));
}

export function validateNewClothInput(
  input: NewClothFormInput
): { isValid: boolean; errors: NewClothFormErrors } {
  const errors: NewClothFormErrors = {};

  const name = input.name.trim();
  if (name.length < 2 || name.length > 80) {
    errors.name = 'Enter a garment name (2–80 characters).';
  }

  if (input.sku && input.sku.trim().length > 16) {
    errors.sku = 'SKU must be 16 characters or fewer.';
  }

  const priceNum = Number(input.priceAmount.trim());
  if (
    !input.priceAmount.trim() ||
    !Number.isFinite(priceNum) ||
    !Number.isInteger(priceNum) ||
    priceNum < 1 ||
    priceNum > 99999
  ) {
    errors.priceAmount = 'Enter a whole USD price between $1 and $99,999.';
  }

  if (input.stockAmount !== undefined && input.stockAmount.trim() !== '') {
    const stockNum = Number(input.stockAmount.trim());
    if (
      !Number.isFinite(stockNum) ||
      !Number.isInteger(stockNum) ||
      stockNum < 0 ||
      stockNum > 100000
    ) {
      errors.stockAmount = 'Enter whole inventory units between 0 and 100,000.';
    }
  }

  const allowedSet = new Set<string>(ALLOWED_CLOTH_SIZES);
  const validSizes = input.sizes.filter((s) => allowedSet.has(s));
  if (validSizes.length < 1 || validSizes.length > 6) {
    errors.sizes = 'Select between 1 and 6 available sizes.';
  }

  if (input.sizeStock) {
    for (const size of validSizes) {
      const count = input.sizeStock[size];
      if (
        count !== undefined &&
        (!Number.isFinite(count) ||
          !Number.isInteger(count) ||
          count < 0 ||
          count > 100000)
      ) {
        errors.sizeStock = `Enter whole inventory units (0–100,000) for size ${size}.`;
        break;
      }
    }
  }

  const colorway = input.colorway.trim();
  if (colorway.length < 2 || colorway.length > 60) {
    errors.colorway = 'Enter a colorway (2–60 characters).';
  }

  if (input.specs && input.specs.trim().length > 100) {
    errors.specs = 'Specs line must be 100 characters or fewer.';
  }

  const fabric = input.fabric.trim();
  if (fabric.length < 3 || fabric.length > 120) {
    errors.fabric = 'Enter fabric details (3–120 characters).';
  }

  const fit = input.fit.trim();
  if (fit.length < 3 || fit.length > 120) {
    errors.fit = 'Enter fit description (3–120 characters).';
  }

  if (!isValidImageSource(input.image)) {
    errors.image =
      'Import an image file or provide a valid https:// or /images/... path.';
  }

  if (input.galleryImages && input.galleryImages.length > 0) {
    if (input.galleryImages.length > MAX_CLOTH_EXTRA_GALLERY_IMAGES) {
      errors.galleryImages = `Select at most ${MAX_CLOTH_TOTAL_IMAGES} photos total (1 primary + ${MAX_CLOTH_EXTRA_GALLERY_IMAGES} extra angles).`;
    } else {
      const hasInvalidGalleryItem = input.galleryImages.some((item) => {
        const trimmed = typeof item === 'string' ? item.trim() : '';
        return (
          !trimmed ||
          trimmed.startsWith('data:') ||
          trimmed.length > MAX_CLOTH_IMAGE_URL_LENGTH ||
          !isValidImageSource(trimmed)
        );
      });
      if (hasInvalidGalleryItem) {
        errors.galleryImages =
          'Each extra angle photo must use an uploaded path or valid https:// or /images/... URL (500 chars max).';
      }
    }
  }

  const description = input.description.trim();
  if (description.length < 10 || description.length > 500) {
    errors.description = 'Enter a garment description (10–500 characters).';
  }

  const craftLines = input.craftDetailsText
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  if (craftLines.length < 1 || craftLines.length > 6) {
    errors.craftDetailsText = 'Add 1 to 6 craft details (one per line).';
  } else if (craftLines.some((line) => line.length > 160)) {
    errors.craftDetailsText = 'Each craft detail must be 160 characters or fewer.';
  }

  if (input.modelNote && input.modelNote.trim().length > 0) {
    const trimmedNote = input.modelNote.trim();
    if (trimmedNote.length < 5 || trimmedNote.length > 200) {
      errors.modelNote = 'Model note must be 5–200 characters.';
    }
  }

  if (input.care && input.care.trim().length > 0) {
    const trimmedCare = input.care.trim();
    if (trimmedCare.length < 3 || trimmedCare.length > 120) {
      errors.care = 'Care note must be 3–120 characters.';
    }
  }

  return {
    isValid: Object.keys(errors).length === 0,
    errors,
  };
}

function defaultVisualToneForCategory(
  category: FitSlotCategory
): GarmentVisualTone {
  if (category === 'TOPS') {
    return { base: '#ECEAE2', shade: '#D4D0C4', accent: '#101010' };
  }
  if (category === 'BOTTOMS') {
    return { base: '#555E47', shade: '#3F4734', accent: '#6B755A' };
  }
  return { base: '#252628', shade: '#17181A', accent: '#3B3D42' };
}

function defaultSilhouetteForCategory(
  category: FitSlotCategory
): GarmentSilhouette {
  if (category === 'TOPS') return 'tee';
  if (category === 'BOTTOMS') return 'cargo';
  return 'pullover-hoodie';
}

export function buildClothDocumentPayload(
  input: NewClothFormInput,
  adminUid: string,
  existingProducts: ProductItem[]
): ClothDocumentWritePayload {
  const existingIds = new Set(existingProducts.map((p) => p.id));
  const name = input.name.trim().toUpperCase().slice(0, 80);
  const id = slugifyClothId(name, existingIds);
  const sku = (input.sku?.trim() || generateNextSku(existingProducts)).slice(
    0,
    16
  );
  const priceNumber = Math.max(
    1,
    Math.min(99999, Math.round(Number(input.priceAmount.trim())))
  );
  const price = `$${priceNumber}`;
  const colorway = input.colorway.trim().slice(0, 60);
  const fabric = input.fabric.trim().slice(0, 120);
  const fit = input.fit.trim().slice(0, 120);

  const rawSpecs = input.specs?.trim();
  const specs = (rawSpecs || `${colorway} / ${fabric}`).slice(0, 100);

  const rawImage = input.image.trim();
  const image = rawImage.startsWith('data:')
    ? rawImage.slice(
        0,
        Math.max(MAX_CLOTH_DATA_IMAGE_LENGTH, MAX_CATALOG_IMAGE_DATA_LENGTH)
      )
    : rawImage.slice(0, MAX_CLOTH_IMAGE_URL_LENGTH);
  const preset = CLOTH_IMAGE_PRESETS.find((p) => p.src === image);
  const silhouette =
    input.silhouette ??
    preset?.silhouette ??
    defaultSilhouetteForCategory(input.category);
  const visualTone =
    preset?.visualTone ?? defaultVisualToneForCategory(input.category);

  const allowedSet = new Set<string>(ALLOWED_CLOTH_SIZES);
  const sizes = input.sizes.filter((s) => allowedSet.has(s)).slice(0, 6);

  const description = input.description.trim().slice(0, 500);
  const craftDetails = parseCraftDetailsLines(input.craftDetailsText);

  const modelNote = (
    input.modelNote?.trim() ||
    `Cut in a ${input.fitProfile.toLowerCase()} Bernos block — take your usual size.`
  ).slice(0, 200);

  const care = (
    input.care?.trim() || 'Machine wash cold inside out, hang dry'
  ).slice(0, 120);

  const alt = `Bernos ${name} in ${colorway.toLowerCase()} — ${fabric}`.slice(
    0,
    180
  );

  const sanitizedVariants = sanitizeColorVariants(input.colorVariants, sizes);
  let normalizedSizeStock: Record<string, number> | undefined;
  if (sanitizedVariants && sanitizedVariants.length > 0) {
    const agg: Record<string, number> = {};
    let hasVariantSizes = false;
    for (const variant of sanitizedVariants) {
      if (variant.sizeStock) {
        for (const [sz, count] of Object.entries(variant.sizeStock)) {
          agg[sz] = (agg[sz] ?? 0) + Math.max(0, Math.round(Number(count) || 0));
          hasVariantSizes = true;
        }
      }
    }
    if (hasVariantSizes) {
      normalizedSizeStock = {};
      for (const s of sizes) {
        normalizedSizeStock[s] = agg[s] ?? 0;
      }
    }
  }

  if (!normalizedSizeStock) {
    const sanitizedSizeStock = sanitizeSizeStockMap(input.sizeStock, sizes);
    if (sanitizedSizeStock) {
      normalizedSizeStock = {};
      for (const s of sizes) {
        normalizedSizeStock[s] = sanitizedSizeStock[s] ?? 0;
      }
    }
  }

  const parsedStock =
    input.stockAmount && input.stockAmount.trim() !== ''
      ? Number(input.stockAmount.trim())
      : 0;
  const stock = normalizedSizeStock
    ? sumSizeStockMap(normalizedSizeStock)
    : sanitizedVariants && sanitizedVariants.length > 0
      ? sanitizedVariants.reduce((sum, v) => sum + (v.stock ?? 0), 0)
      : Number.isInteger(parsedStock)
        ? Math.max(0, Math.min(100000, parsedStock))
        : 0;

  const galleryImages = sanitizeGalleryImages(input.galleryImages, image);

  return {
    id,
    sku,
    name,
    price,
    specs,
    image,
    ...(galleryImages ? { galleryImages } : {}),
    alt,
    category: input.category,
    sizes,
    description,
    fabric,
    fit,
    fitProfile: input.fitProfile,
    modelNote,
    craftDetails,
    colorway,
    care,
    silhouette,
    stock,
    ...(normalizedSizeStock ? { sizeStock: normalizedSizeStock } : {}),
    ...(sanitizedVariants ? { colorVariants: sanitizedVariants } : {}),
    isExclusive: Boolean(input.isExclusive),
    visualTone,
    status: 'PUBLISHED',
    createdBy: adminUid,
  };
}

export function buildClothUpdatePayload(
  existing: ProductItem,
  input: NewClothFormInput
): ClothDocumentUpdatePayload {
  const created = buildClothDocumentPayload(input, 'editor', []);
  return {
    sku: (input.sku?.trim() || existing.sku).slice(0, 16),
    name: created.name,
    price: created.price,
    specs: created.specs,
    image: created.image,
    ...(created.galleryImages ? { galleryImages: created.galleryImages } : {}),
    alt: created.alt,
    category: created.category,
    sizes: created.sizes,
    description: created.description,
    fabric: created.fabric,
    fit: created.fit,
    fitProfile: created.fitProfile,
    modelNote: created.modelNote,
    craftDetails: created.craftDetails,
    colorway: created.colorway,
    care: created.care,
    silhouette: created.silhouette,
    stock: created.stock,
    ...(created.sizeStock ? { sizeStock: created.sizeStock } : {}),
    ...(created.colorVariants ? { colorVariants: created.colorVariants } : {}),
    isExclusive: created.isExclusive,
    visualTone: created.visualTone,
    status: 'PUBLISHED',
  };
}

export function productToClothFormInput(
  product: ProductItem,
  overrideSizeStock?: Record<string, number>,
  overrideStock?: number
): NewClothFormInput {
  const numericPrice = product.price.replace(/[^0-9]/g, '') || '95';
  const effectiveStock =
    typeof overrideStock === 'number'
      ? overrideStock
      : typeof product.stock === 'number'
        ? product.stock
        : 0;
  const activeSizeStock = overrideSizeStock ?? product.sizeStock;
  let shouldCopyVariants = Boolean(product.colorVariants && product.colorVariants.length > 0);
  if (shouldCopyVariants && overrideSizeStock && product.colorVariants) {
    const overrideTotal = sumSizeStockMap(overrideSizeStock);
    const variantTotal = product.colorVariants.reduce(
      (sum, v) =>
        sum + (v.sizeStock ? sumSizeStockMap(v.sizeStock) : Math.max(0, v.stock ?? 0)),
      0
    );
    if (overrideTotal !== variantTotal) {
      shouldCopyVariants = false;
    }
  }
  return {
    name: product.name,
    sku: product.sku,
    priceAmount: numericPrice,
    category: product.category,
    sizes: [...product.sizes],
    colorway: product.colorway,
    specs: product.specs,
    fabric: product.fabric,
    fit: product.fit,
    fitProfile: product.fitProfile,
    image: product.image,
    galleryImages:
      sanitizeGalleryImages(product.galleryImages, product.image) ?? [],
    description: product.description,
    craftDetailsText: product.craftDetails.join('\n'),
    modelNote: product.modelNote,
    care: product.care,
    silhouette: product.silhouette,
    stockAmount: String(effectiveStock),
    sizeStock: activeSizeStock ? { ...activeSizeStock } : undefined,
    ...(shouldCopyVariants && product.colorVariants
      ? {
          colorVariants: product.colorVariants.map((v) => ({
            ...v,
            ...(v.sizeStock ? { sizeStock: { ...v.sizeStock } } : {}),
          })),
        }
      : {}),
    isExclusive: Boolean(product.isExclusive),
  };
}

const VALID_CATEGORIES = new Set<FitSlotCategory>([
  'OUTERWEAR',
  'TOPS',
  'BOTTOMS',
]);
const VALID_FIT_PROFILES = new Set<FitProfile>([
  'REGULAR',
  'RELAXED',
  'BOXY',
  'OVERSIZED',
]);
const VALID_SILHOUETTES = new Set<GarmentSilhouette>([
  'pullover-hoodie',
  'zip-hoodie',
  'overshirt',
  'tee',
  'longsleeve',
  'cargo',
  'sweatpant',
]);

export function parseRemoteClothDoc(
  docId: string,
  data: Record<string, unknown>
): RemoteProductItem | null {
  if (typeof data.name !== 'string' || !data.name.trim()) return null;
  if (typeof data.price !== 'string' || !/^\$[0-9]{1,5}$/.test(data.price)) {
    return null;
  }
  if (
    typeof data.category !== 'string' ||
    !VALID_CATEGORIES.has(data.category as FitSlotCategory)
  ) {
    return null;
  }
  if (typeof data.image !== 'string' || !isValidImageSource(data.image)) {
    return null;
  }

  const category = data.category as FitSlotCategory;
  const allowedSet = new Set<string>(ALLOWED_CLOTH_SIZES);
  const sizes = Array.isArray(data.sizes)
    ? data.sizes.filter(
        (s): s is string => typeof s === 'string' && allowedSet.has(s)
      )
    : [];
  if (sizes.length === 0) return null;

  const fitProfile =
    typeof data.fitProfile === 'string' &&
    VALID_FIT_PROFILES.has(data.fitProfile as FitProfile)
      ? (data.fitProfile as FitProfile)
      : 'BOXY';

  const silhouette =
    typeof data.silhouette === 'string' &&
    VALID_SILHOUETTES.has(data.silhouette as GarmentSilhouette)
      ? (data.silhouette as GarmentSilhouette)
      : defaultSilhouetteForCategory(category);

  const rawTone =
    data.visualTone && typeof data.visualTone === 'object'
      ? (data.visualTone as Record<string, unknown>)
      : null;
  const visualTone: GarmentVisualTone =
    rawTone &&
    typeof rawTone.base === 'string' &&
    typeof rawTone.shade === 'string' &&
    typeof rawTone.accent === 'string'
      ? {
          base: rawTone.base,
          shade: rawTone.shade,
          accent: rawTone.accent,
        }
      : defaultVisualToneForCategory(category);

  const craftDetails = Array.isArray(data.craftDetails)
    ? data.craftDetails
        .filter((d): d is string => typeof d === 'string' && d.trim().length > 0)
        .slice(0, 6)
    : ['Heavyweight custom Bernos construction'];

  const createdAtRaw = data.createdAt as { toMillis?: () => number } | undefined;
  const createdAtMs =
    createdAtRaw && typeof createdAtRaw.toMillis === 'function'
      ? createdAtRaw.toMillis()
      : undefined;

  const sizeStock = sanitizeSizeStockMap(data.sizeStock, sizes);
  const resolvedStock =
    typeof data.stock === 'number' &&
    Number.isInteger(data.stock) &&
    data.stock >= 0 &&
    data.stock <= 100000
      ? data.stock
      : sizeStock
        ? sumSizeStockMap(sizeStock)
        : 0;

  const galleryImages = sanitizeGalleryImages(data.galleryImages, data.image.trim());
  const colorVariants = sanitizeColorVariants(data.colorVariants, sizes);

  return {
    id: typeof data.id === 'string' && data.id ? data.id : docId,
    sku: typeof data.sku === 'string' && data.sku ? data.sku : '008',
    name: data.name.trim(),
    price: data.price,
    specs:
      typeof data.specs === 'string' && data.specs.trim()
        ? data.specs.trim()
        : 'Limited release',
    image: data.image.trim(),
    ...(galleryImages ? { galleryImages } : {}),
    alt:
      typeof data.alt === 'string' && data.alt.trim()
        ? data.alt.trim()
        : `Bernos ${data.name.trim()}`,
    category,
    sizes,
    description:
      typeof data.description === 'string' && data.description.trim()
        ? data.description.trim()
        : 'Heavyweight Bernos studio piece.',
    fabric:
      typeof data.fabric === 'string' && data.fabric.trim()
        ? data.fabric.trim()
        : '100% Heavyweight Cotton',
    fit:
      typeof data.fit === 'string' && data.fit.trim()
        ? data.fit.trim()
        : 'Relaxed boxy fit',
    fitProfile,
    modelNote:
      typeof data.modelNote === 'string' && data.modelNote.trim()
        ? data.modelNote.trim()
        : 'True to size for relaxed Bernos drape.',
    craftDetails:
      craftDetails.length > 0
        ? craftDetails
        : ['Heavyweight custom Bernos construction'],
    colorway:
      typeof data.colorway === 'string' && data.colorway.trim()
        ? data.colorway.trim()
        : 'Studio Black',
    care:
      typeof data.care === 'string' && data.care.trim()
        ? data.care.trim()
        : 'Machine wash cold, hang dry',
    silhouette,
    stock: resolvedStock,
    ...(sizeStock ? { sizeStock } : {}),
    ...(colorVariants && colorVariants.length > 0 ? { colorVariants } : {}),
    isExclusive: data.isExclusive === true,
    visualTone,
    isRemote: true,
    createdBy: typeof data.createdBy === 'string' ? data.createdBy : undefined,
    createdAtMs,
  };
}

export function mergeCatalogProducts(
  baseProducts: ProductItem[],
  remoteProducts: RemoteProductItem[]
): ProductItem[] {
  const remoteById = new Map(remoteProducts.map((item) => [item.id, item]));
  const merged: ProductItem[] = [];
  const seen = new Set<string>();

  for (const base of baseProducts) {
    const override = remoteById.get(base.id);
    if (override) {
      merged.push(
        !override.colorVariants && base.colorVariants
          ? { ...override, colorVariants: base.colorVariants }
          : override
      );
    } else {
      merged.push(base);
    }
    seen.add(base.id);
  }

  for (const remote of remoteProducts) {
    if (!seen.has(remote.id)) {
      merged.push(remote);
      seen.add(remote.id);
    }
  }

  return merged;
}

export function sanitizeColorVariants(
  raw: unknown,
  sizes: string[]
): ProductColorVariant[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const cleaned: ProductColorVariant[] = [];
  const seen = new Set<string>();
  for (const entry of raw.slice(0, 8)) {
    if (!entry || typeof entry !== 'object') continue;
    const v = entry as Record<string, unknown>;
    const name = typeof v.name === 'string' ? v.name.trim().slice(0, 60) : '';
    if (!name) continue;
    const rawId = typeof v.id === 'string' ? v.id.trim().toLowerCase() : '';
    const id =
      rawId.replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64) ||
      name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48);
    if (!id || seen.has(id)) continue;
    seen.add(id);

    const rawHex = typeof v.hex === 'string' ? v.hex.trim() : '';
    const hex = /^#[0-9a-fA-F]{6}$/.test(rawHex) ? rawHex.toUpperCase() : '#101010';
    const rawImg = typeof v.image === 'string' ? v.image.trim() : '';
    const image = rawImg && isValidImageSource(rawImg) ? rawImg : undefined;

    let sizeStock: Record<string, number> | undefined;
    if (v.sizeStock && typeof v.sizeStock === 'object' && !Array.isArray(v.sizeStock)) {
      const map: Record<string, number> = {};
      for (const s of sizes) {
        const num = Number((v.sizeStock as Record<string, unknown>)[s]);
        map[s] = Number.isFinite(num) ? Math.max(0, Math.min(100000, Math.round(num))) : 0;
      }
      if (Object.keys(map).length > 0) sizeStock = map;
    }

    const stock = sizeStock
      ? Object.values(sizeStock).reduce((sum, n) => sum + n, 0)
      : Number.isFinite(Number(v.stock))
        ? Math.max(0, Math.min(100000, Math.round(Number(v.stock))))
        : 0;

    cleaned.push({
      id,
      name,
      hex,
      ...(image ? { image } : {}),
      stock,
      ...(sizeStock ? { sizeStock } : {}),
    });
  }
  return cleaned;
}

