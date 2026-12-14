import test from 'node:test';
import assert from 'node:assert/strict';
import { ALL_CLOTHES } from '../data/collection';
import {
  buildClothDocumentPayload,
  generateNextSku,
  getProductGalleryPhotos,
  isAdminEmail,
  isAuthorizedAdmin,
  isValidImageSource,
  MAX_CLOTH_EXTRA_GALLERY_IMAGES,
  MAX_CLOTH_TOTAL_IMAGES,
  mergeCatalogProducts,
  parseRemoteClothDoc,
  promoteGalleryImageToPrimary,
  slugifyClothId,
  validateNewClothInput,
  type NewClothFormInput,
  type RemoteProductItem,
} from './adminCatalog';

const VALID_INPUT: NewClothFormInput = {
  name: 'Obsidian Heavyweight Coach Jacket',
  priceAmount: '145',
  category: 'OUTERWEAR',
  sizes: ['S', 'M', 'L', 'XL'],
  colorway: 'Obsidian Black',
  fabric: '100% Waxed Nylon Twill (340 GSM)',
  fit: 'Dropped boxy shoulder with snap storm placket',
  fitProfile: 'BOXY',
  image: '/src/assets/images/product_field_overshirt_1795791185857.jpg',
  description:
    'Cut with generous chest volume and matte snap hardware for layered street transit.',
  craftDetailsText:
    'Water-repellent waxed nylon twill shell\nMatte black brass snap front\nConcealed interior chest pocket',
  modelNote: 'Model wears L for an effortless outer shell drape.',
  care: 'Spot clean with damp cloth, hang dry',
};

test('admin authorization requires verified email matching admin or admin record', () => {
  assert.equal(isAdminEmail('RootAdmin@Bernos.test', 'rootadmin@bernos.test'), true);
  assert.equal(isAdminEmail('other@example.com', 'rootadmin@bernos.test'), false);
  assert.equal(isAdminEmail('other@example.com', ''), false);
  assert.equal(
    isAuthorizedAdmin(
      { email: 'rootadmin@bernos.test', emailVerified: true },
      false,
      'rootadmin@bernos.test'
    ),
    true
  );
  assert.equal(
    isAuthorizedAdmin(
      { email: 'rootadmin@bernos.test', emailVerified: false },
      false,
      'rootadmin@bernos.test'
    ),
    false
  );
  assert.equal(
    isAuthorizedAdmin(
      { email: 'guest@example.com', emailVerified: true },
      false,
      'rootadmin@bernos.test'
    ),
    false
  );
  assert.equal(
    isAuthorizedAdmin(
      { email: 'delegated@example.com', emailVerified: true },
      true,
      'rootadmin@bernos.test'
    ),
    true
  );
});

test('image URL validator allows https/local paths and safe raster data URLs, blocking plain http and unsafe schemes', () => {
  assert.equal(isValidImageSource('/images/product-hoodie.png'), true);
  assert.equal(
    isValidImageSource('https://cdn.bernos.studio/drops/jacket.jpg'),
    true
  );
  assert.equal(
    isValidImageSource('http://insecure.example.com/drops/jacket.jpg'),
    false
  );
  assert.equal(
    isValidImageSource(
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
    ),
    true
  );
  assert.equal(isValidImageSource('data:image/svg+xml;base64,PHN2Zz4='), false);
  assert.equal(isValidImageSource(`data:image/png;base64,${'A'.repeat(500_005)}`), false);
  assert.equal(isValidImageSource('javascript:alert(1)'), false);
  assert.equal(isValidImageSource('//evil.example.com/a.png'), false);
});

test('generateNextSku increments from highest existing SKU', () => {
  assert.equal(generateNextSku(ALL_CLOTHES), '008');
  assert.equal(
    generateNextSku([
      ...ALL_CLOTHES,
      { ...ALL_CLOTHES[0]!, id: 'extra', sku: '014' },
    ]),
    '015'
  );
});

test('slugifyClothId avoids existing ID collisions and satisfies strict ID regex', () => {
  const existing = new Set(['signature-hoodie', 'signature-hoodie-2']);
  const unique = slugifyClothId('Signature Hoodie!!', existing);
  assert.equal(unique, 'signature-hoodie-3');
  assert.match(unique, /^[a-zA-Z0-9_\-]+$/);
});

test('validateNewClothInput accepts valid garment input and flags missing or oversized fields', () => {
  const valid = validateNewClothInput(VALID_INPUT);
  assert.equal(valid.isValid, true);
  assert.deepEqual(valid.errors, {});

  const invalid = validateNewClothInput({
    ...VALID_INPUT,
    name: 'X',
    priceAmount: '0',
    stockAmount: '-4',
    sizes: [],
    description: 'Too short',
    image: 'ftp://invalid.com/a.jpg',
    craftDetailsText: '',
  });
  assert.equal(invalid.isValid, false);
  assert.ok(invalid.errors.name);
  assert.ok(invalid.errors.priceAmount);
  assert.ok(invalid.errors.stockAmount);
  assert.ok(invalid.errors.sizes);
  assert.ok(invalid.errors.description);
  assert.ok(invalid.errors.image);
  assert.ok(invalid.errors.craftDetailsText);
});

test('buildClothDocumentPayload formats SKU, price, specs, stock, imported images, and defaults matching blueprint', () => {
  const payload = buildClothDocumentPayload(
    { ...VALID_INPUT, stockAmount: '42' },
    'admin-uid-123',
    ALL_CLOTHES
  );

  assert.equal(payload.id, 'obsidian-heavyweight-coach-jacket');
  assert.equal(payload.sku, '008');
  assert.equal(payload.name, 'OBSIDIAN HEAVYWEIGHT COACH JACKET');
  assert.equal(payload.price, '$145');
  assert.equal(payload.stock, 42);
  assert.equal(payload.isExclusive, false);
  assert.equal(payload.status, 'PUBLISHED');
  assert.equal(payload.createdBy, 'admin-uid-123');
  assert.equal(payload.craftDetails.length, 3);
  assert.equal(payload.silhouette, 'overshirt');
  assert.ok(payload.specs.includes('Obsidian Black'));

  const exclusivePayload = buildClothDocumentPayload(
    { ...VALID_INPUT, isExclusive: true },
    'admin-uid-123',
    ALL_CLOTHES
  );
  assert.equal(exclusivePayload.isExclusive, true);

  const importedDataUrl = `data:image/webp;base64,${'A'.repeat(1200)}`;
  const importedPayload = buildClothDocumentPayload(
    { ...VALID_INPUT, image: importedDataUrl },
    'admin-uid-123',
    ALL_CLOTHES
  );
  assert.equal(importedPayload.image, importedDataUrl);
});

test('parseRemoteClothDoc hydrates valid Firestore data and rejects invalid payloads', () => {
  const hydrated = parseRemoteClothDoc('coach-jacket', {
    id: 'coach-jacket',
    sku: '008',
    name: 'COACH JACKET',
    price: '$145',
    specs: 'Obsidian / 340 GSM',
    image: '/images/product-hoodie.png',
    alt: 'Bernos Coach Jacket',
    category: 'OUTERWEAR',
    sizes: ['M', 'L'],
    description: 'Cut with generous chest volume for street layering.',
    fabric: '100% Waxed Nylon Twill',
    fit: 'Boxy cut',
    fitProfile: 'BOXY',
    modelNote: 'True to size.',
    craftDetails: ['Snap front placket'],
    colorway: 'Obsidian',
    care: 'Spot clean',
    silhouette: 'overshirt',
    visualTone: { base: '#1B1C1E', shade: '#101011', accent: '#36383D' },
    isExclusive: true,
    createdBy: 'admin-uid',
  });

  assert.ok(hydrated);
  assert.equal(hydrated.isRemote, true);
  assert.equal(hydrated.name, 'COACH JACKET');
  assert.equal(hydrated.stock, 0);
  assert.equal(hydrated.isExclusive, true);

  const invalid = parseRemoteClothDoc('bad', {
    name: 'Broken',
    price: 'FREE',
    category: 'SHOES',
  });
  assert.equal(invalid, null);
});

test('mergeCatalogProducts appends new remote items without duplicating base catalog', () => {
  const remoteItem: RemoteProductItem = {
    ...ALL_CLOTHES[0]!,
    id: 'archive-knit-crew',
    sku: '008',
    name: 'ARCHIVE KNIT CREW',
    category: 'TOPS',
    isRemote: true,
  };

  const merged = mergeCatalogProducts(ALL_CLOTHES, [remoteItem]);
  assert.equal(merged.length, ALL_CLOTHES.length + 1);
  assert.equal(merged[merged.length - 1]?.id, 'archive-knit-crew');
});

test('galleryImages filters duplicates/data URIs, caps at 3 extra (4 total), and hydrates cleanly', () => {
  assert.equal(MAX_CLOTH_TOTAL_IMAGES, 4);
  assert.equal(MAX_CLOTH_EXTRA_GALLERY_IMAGES, 3);

  const payload = buildClothDocumentPayload(
    {
      ...VALID_INPUT,
      galleryImages: [
        VALID_INPUT.image, // duplicate of primary should be skipped
        'data:image/png;base64,AAA', // raw base64 blocked in gallery
        '/api/uploads/angle-1.png',
        '/api/uploads/angle-2.png',
        '/api/uploads/angle-2.png', // duplicate in gallery skipped
        '/api/uploads/angle-3.png',
        '/api/uploads/angle-4.png', // 4th extra exceeds cap of 3 extra (4 total)
      ],
    },
    'admin-uid-123',
    ALL_CLOTHES
  );
  assert.deepEqual(payload.galleryImages, [
    '/api/uploads/angle-1.png',
    '/api/uploads/angle-2.png',
    '/api/uploads/angle-3.png',
  ]);

  const hydrated = parseRemoteClothDoc('coach-jacket', {
    ...payload,
    createdBy: 'admin-uid-123',
  });
  assert.ok(hydrated);
  assert.deepEqual(hydrated.galleryImages, [
    '/api/uploads/angle-1.png',
    '/api/uploads/angle-2.png',
    '/api/uploads/angle-3.png',
  ]);

  const viewerPhotos = getProductGalleryPhotos({
    image: hydrated.image,
    galleryImages: [
      '/api/uploads/angle-1.png',
      '/api/uploads/angle-2.png',
      '/api/uploads/angle-3.png',
      '/api/uploads/angle-4.png',
    ],
  });
  assert.equal(viewerPhotos.length, 4);
  assert.deepEqual(viewerPhotos, [
    hydrated.image,
    '/api/uploads/angle-1.png',
    '/api/uploads/angle-2.png',
    '/api/uploads/angle-3.png',
  ]);
});

test('validateNewClothInput rejects more than 3 extra gallery images or invalid gallery URLs', () => {
  const tooMany = validateNewClothInput({
    ...VALID_INPUT,
    galleryImages: [
      '/api/uploads/1.png',
      '/api/uploads/2.png',
      '/api/uploads/3.png',
      '/api/uploads/4.png',
    ],
  });
  assert.equal(tooMany.isValid, false);
  assert.ok(tooMany.errors.galleryImages);

  const badUrl = validateNewClothInput({
    ...VALID_INPUT,
    galleryImages: ['http://insecure.example.com/1.png'],
  });
  assert.equal(badUrl.isValid, false);
  assert.ok(badUrl.errors.galleryImages);

  const threeExtra = validateNewClothInput({
    ...VALID_INPUT,
    galleryImages: [
      '/api/uploads/1.png',
      '/api/uploads/2.png',
      '/api/uploads/3.png',
    ],
  });
  assert.equal(threeExtra.isValid, true);
  assert.deepEqual(threeExtra.errors, {});
});

test('promoteGalleryImageToPrimary swaps selected angle into primary slot within max-4 limit', () => {
  const promoted = promoteGalleryImageToPrimary(
    '/images/main.png',
    ['/api/uploads/angle-1.png', '/api/uploads/angle-2.png', '/api/uploads/angle-3.png'],
    1
  );
  assert.equal(promoted.image, '/api/uploads/angle-2.png');
  assert.deepEqual(promoted.galleryImages, [
    '/images/main.png',
    '/api/uploads/angle-1.png',
    '/api/uploads/angle-3.png',
  ]);
});

