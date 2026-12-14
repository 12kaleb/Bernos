export const DROP_PRIMARY_IMAGE_STORAGE_KEY = 'bernos_drop_card_0_image_v1';
export const MAX_IMPORT_IMAGE_BYTES = 10 * 1024 * 1024; // 10 MB raw file cap
export const MAX_STORED_IMAGE_DIMENSION = 1200;

export const ALLOWED_IMAGE_MIME_TYPES = [
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
  'image/avif',
] as const;

const SAFE_DATA_IMAGE_URL_PATTERN =
  /^data:image\/(?:png|jpeg|jpg|webp|gif|avif);base64,[A-Za-z0-9+/=]+$/i;

export interface ImageFileValidationResult {
  valid: boolean;
  error?: string;
}

export function validateImportedImageFile(file: {
  type: string;
  size: number;
}): ImageFileValidationResult {
  const normalizedType = file.type.trim().toLowerCase();
  if (
    !ALLOWED_IMAGE_MIME_TYPES.includes(
      normalizedType as (typeof ALLOWED_IMAGE_MIME_TYPES)[number]
    )
  ) {
    return {
      valid: false,
      error: 'Select a PNG, JPG, WEBP, GIF, or AVIF image file.',
    };
  }

  if (!Number.isFinite(file.size) || file.size <= 0) {
    return {
      valid: false,
      error: 'Selected image file is empty.',
    };
  }

  if (file.size > MAX_IMPORT_IMAGE_BYTES) {
    return {
      valid: false,
      error: 'Image must be 10 MB or smaller.',
    };
  }

  return { valid: true };
}

export const MAX_CATALOG_IMAGE_DIMENSION = 900;
export const MAX_CATALOG_IMAGE_DATA_LENGTH = 480_000;

export function isSafeImportedImageUrl(
  value: unknown,
  maxLength: number = 4_000_000
): value is string {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > maxLength) return false;
  return SAFE_DATA_IMAGE_URL_PATTERN.test(trimmed);
}

export function loadImportedImageFromStorage(
  storage: Pick<Storage, 'getItem'> | undefined,
  key: string = DROP_PRIMARY_IMAGE_STORAGE_KEY
): string | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(key);
    return isSafeImportedImageUrl(raw) ? raw.trim() : null;
  } catch {
    return null;
  }
}

export function saveImportedImageToStorage(
  storage: Pick<Storage, 'setItem'> | undefined,
  dataUrl: string,
  key: string = DROP_PRIMARY_IMAGE_STORAGE_KEY
): boolean {
  if (!storage || !isSafeImportedImageUrl(dataUrl)) return false;
  try {
    storage.setItem(key, dataUrl);
    return true;
  } catch {
    return false;
  }
}

export function clearImportedImageFromStorage(
  storage: Pick<Storage, 'removeItem'> | undefined,
  key: string = DROP_PRIMARY_IMAGE_STORAGE_KEY
): void {
  if (!storage) return;
  try {
    storage.removeItem(key);
  } catch {
    // Ignore storage removal errors
  }
}

export async function readImportedImageFileAsDataUrl(
  file: File,
  options: { maxDimension?: number; maxLength?: number } = {}
): Promise<string> {
  const maxDimension = options.maxDimension ?? MAX_STORED_IMAGE_DIMENSION;
  const maxLength = options.maxLength ?? 4_000_000;

  const validation = validateImportedImageFile({
    type: file.type,
    size: file.size,
  });
  if (!validation.valid) {
    throw new Error(validation.error ?? 'Invalid image file.');
  }

  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Could not read selected image file.'));
      }
    };
    reader.onerror = () => {
      reject(new Error('Could not read selected image file.'));
    };
    reader.readAsDataURL(file);
  });

  // Preserve animated GIFs directly when within length cap
  if (file.type.toLowerCase() === 'image/gif') {
    if (!isSafeImportedImageUrl(rawDataUrl, maxLength)) {
      throw new Error(
        'GIF exceeds maximum upload size. Select a smaller GIF or a static photo.'
      );
    }
    return rawDataUrl;
  }

  // Downscale very large photos in the browser so storage/Firestore persists reliably
  if (typeof Image === 'undefined' || typeof document === 'undefined') {
    if (!isSafeImportedImageUrl(rawDataUrl, maxLength)) {
      throw new Error('Image exceeds maximum upload size.');
    }
    return rawDataUrl;
  }

  try {
    const optimized = await downscaleImageDataUrl(
      rawDataUrl,
      maxDimension,
      maxLength
    );
    if (isSafeImportedImageUrl(optimized, maxLength)) {
      return optimized;
    }
  } catch {
    // Fall through to raw size check below
  }

  if (!isSafeImportedImageUrl(rawDataUrl, maxLength)) {
    throw new Error(
      'Image could not be compressed under the upload limit. Try a smaller photo.'
    );
  }
  return rawDataUrl;
}

async function downscaleImageDataUrl(
  dataUrl: string,
  maxDimension: number,
  maxLength: number
): Promise<string> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('Image decode failed.'));
    image.src = dataUrl;
  });

  const largestSide = Math.max(img.naturalWidth, img.naturalHeight);
  if (
    largestSide <= maxDimension &&
    dataUrl.length <= Math.min(maxLength, 320_000)
  ) {
    return dataUrl;
  }

  const attempts: Array<{ side: number; quality: number }> = [
    { side: maxDimension, quality: 0.86 },
    { side: Math.min(maxDimension, 680), quality: 0.76 },
    { side: Math.min(maxDimension, 520), quality: 0.68 },
  ];

  for (const attempt of attempts) {
    const scale = largestSide > attempt.side ? attempt.side / largestSide : 1;
    const targetWidth = Math.max(1, Math.round(img.naturalWidth * scale));
    const targetHeight = Math.max(1, Math.round(img.naturalHeight * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetWidth;
    canvas.height = targetHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return dataUrl;

    ctx.drawImage(img, 0, 0, targetWidth, targetHeight);
    const webp = canvas.toDataURL('image/webp', attempt.quality);
    if (isSafeImportedImageUrl(webp, maxLength)) {
      return webp;
    }
    const jpeg = canvas.toDataURL('image/jpeg', attempt.quality);
    if (isSafeImportedImageUrl(jpeg, maxLength)) {
      return jpeg;
    }
  }

  return dataUrl;
}
