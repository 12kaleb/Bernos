import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clearImportedImageFromStorage,
  DROP_PRIMARY_IMAGE_STORAGE_KEY,
  isSafeImportedImageUrl,
  loadImportedImageFromStorage,
  MAX_IMPORT_IMAGE_BYTES,
  saveImportedImageToStorage,
  validateImportedImageFile,
} from './imageImport';

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, value);
    },
  };
}

test('validateImportedImageFile accepts valid raster image formats within size bounds', () => {
  assert.deepEqual(
    validateImportedImageFile({ type: 'image/png', size: 1024 }),
    { valid: true }
  );
  assert.deepEqual(
    validateImportedImageFile({ type: 'image/jpeg', size: 512_000 }),
    { valid: true }
  );
  assert.deepEqual(
    validateImportedImageFile({ type: 'image/webp', size: 2048 }),
    { valid: true }
  );
});

test('validateImportedImageFile rejects SVG, non-image files, empty files, and oversized files', () => {
  const svgResult = validateImportedImageFile({
    type: 'image/svg+xml',
    size: 500,
  });
  assert.equal(svgResult.valid, false);

  const pdfResult = validateImportedImageFile({
    type: 'application/pdf',
    size: 500,
  });
  assert.equal(pdfResult.valid, false);

  const emptyResult = validateImportedImageFile({
    type: 'image/png',
    size: 0,
  });
  assert.equal(emptyResult.valid, false);

  const tooLargeResult = validateImportedImageFile({
    type: 'image/jpeg',
    size: MAX_IMPORT_IMAGE_BYTES + 1,
  });
  assert.equal(tooLargeResult.valid, false);
});

test('isSafeImportedImageUrl allows base64 raster data URLs and rejects script/svg/http strings', () => {
  const validPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  assert.equal(isSafeImportedImageUrl(validPng), true);
  assert.equal(isSafeImportedImageUrl('data:image/svg+xml;base64,PHN2Zz4='), false);
  assert.equal(isSafeImportedImageUrl('javascript:alert(1)'), false);
  assert.equal(isSafeImportedImageUrl('https://example.com/test.png'), false);
  assert.equal(isSafeImportedImageUrl(''), false);
});

test('storage helpers round-trip and clear valid imported image data URLs', () => {
  const storage = createMemoryStorage();
  const sampleDataUrl =
    'data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=';

  assert.equal(
    loadImportedImageFromStorage(storage, DROP_PRIMARY_IMAGE_STORAGE_KEY),
    null
  );

  assert.equal(
    saveImportedImageToStorage(
      storage,
      sampleDataUrl,
      DROP_PRIMARY_IMAGE_STORAGE_KEY
    ),
    true
  );
  assert.equal(
    loadImportedImageFromStorage(storage, DROP_PRIMARY_IMAGE_STORAGE_KEY),
    sampleDataUrl
  );

  clearImportedImageFromStorage(storage, DROP_PRIMARY_IMAGE_STORAGE_KEY);
  assert.equal(
    loadImportedImageFromStorage(storage, DROP_PRIMARY_IMAGE_STORAGE_KEY),
    null
  );
});
