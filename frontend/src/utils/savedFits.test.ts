import test from 'node:test';
import assert from 'node:assert/strict';
import { ALL_CLOTHES } from '../data/collection';
import {
  deriveSavedFitName,
  findUnsyncedLocalFits,
  getFitSelectionSignature,
  getSavedFitSlotDetails,
  isFitAlreadySaved,
  loadSavedFitsFromStorage,
  mergeSavedFits,
  persistSavedFitsToStorage,
  removeSavedFit,
  sanitizeSavedFits,
  SAVED_FITS_STORAGE_KEY,
  upsertSavedFit,
} from './savedFits';

test('deriveSavedFitName uses curated preset name when matching and concise garment names for custom mixes', () => {
  const presetName = deriveSavedFitName(
    {
      OUTERWEAR: { productId: 'signature-hoodie', size: 'L' },
      TOPS: { productId: 'everyday-tee', size: 'M' },
      BOTTOMS: { productId: 'utility-cargo', size: '32' },
    },
    ALL_CLOTHES
  );
  assert.equal(presetName, 'CONCRETE UNIFORM');

  const twoPieceCustom = deriveSavedFitName(
    {
      OUTERWEAR: { productId: 'field-overshirt', size: 'M' },
      BOTTOMS: { productId: 'utility-cargo', size: '30' },
    },
    ALL_CLOTHES
  );
  assert.equal(twoPieceCustom, 'FIELD OVERSHIRT + UTILITY CARGO');

  const threePieceCustom = deriveSavedFitName(
    {
      OUTERWEAR: { productId: 'field-overshirt', size: 'M' },
      TOPS: { productId: 'box-fit-longsleeve', size: 'M' },
      BOTTOMS: { productId: 'utility-cargo', size: '32' },
    },
    ALL_CLOTHES
  );
  assert.equal(threePieceCustom, 'FIELD OVERSHIRT + 2 PIECES');
});

test('upsertSavedFit adds unique configurations, prevents exact duplicates, and differentiates sizes or genders', () => {
  const first = upsertSavedFit([], {
    gender: 'MEN',
    selections: {
      OUTERWEAR: { productId: 'signature-hoodie', size: 'L' },
      BOTTOMS: { productId: 'utility-cargo', size: '32' },
    },
    products: ALL_CLOTHES,
    id: 'fit-1',
    savedAt: 1000,
  });

  assert.equal(first.alreadyExisted, false);
  assert.equal(first.savedFits.length, 1);
  assert.equal(first.entry?.name, 'SIGNATURE HOODIE + UTILITY CARGO');

  // Exact same gender + products + sizes deduplicates
  const dup = upsertSavedFit(first.savedFits, {
    gender: 'MEN',
    selections: {
      OUTERWEAR: { productId: 'signature-hoodie', size: 'L' },
      BOTTOMS: { productId: 'utility-cargo', size: '32' },
    },
    products: ALL_CLOTHES,
    id: 'fit-dup',
    savedAt: 2000,
  });

  assert.equal(dup.alreadyExisted, true);
  assert.equal(dup.savedFits.length, 1);
  assert.equal(dup.savedFits[0]?.id, 'fit-1');
  assert.equal(dup.savedFits[0]?.savedAt, 2000);

  // Changing model gender or size saves a new entry
  const womenVariant = upsertSavedFit(dup.savedFits, {
    gender: 'WOMEN',
    selections: {
      OUTERWEAR: { productId: 'signature-hoodie', size: 'S' },
      BOTTOMS: { productId: 'utility-cargo', size: '28' },
    },
    products: ALL_CLOTHES,
    id: 'fit-2',
    savedAt: 3000,
  });

  assert.equal(womenVariant.alreadyExisted, false);
  assert.equal(womenVariant.savedFits.length, 2);
  assert.equal(womenVariant.savedFits[0]?.id, 'fit-2');

  assert.equal(
    isFitAlreadySaved(womenVariant.savedFits, 'WOMEN', {
      OUTERWEAR: { productId: 'signature-hoodie', size: 'S' },
      BOTTOMS: { productId: 'utility-cargo', size: '28' },
    }),
    true
  );
  assert.equal(
    isFitAlreadySaved(womenVariant.savedFits, 'WOMEN', {
      OUTERWEAR: { productId: 'signature-hoodie', size: 'M' },
      BOTTOMS: { productId: 'utility-cargo', size: '28' },
    }),
    false
  );
});

test('upsertSavedFit ignores empty selections and removeSavedFit deletes by id', () => {
  const emptyResult = upsertSavedFit([], {
    gender: 'MEN',
    selections: {},
    products: ALL_CLOTHES,
  });
  assert.equal(emptyResult.entry, null);
  assert.equal(emptyResult.savedFits.length, 0);

  const added = upsertSavedFit([], {
    gender: 'MEN',
    selections: {
      OUTERWEAR: { productId: 'field-overshirt', size: 'M' },
      TOPS: { productId: 'everyday-tee', size: 'M' },
      BOTTOMS: { productId: 'wide-sweatpant', size: 'M' },
    },
    products: ALL_CLOTHES,
    id: 'night-1',
    savedAt: 5000,
  });

  assert.equal(added.savedFits.length, 1);
  const afterRemove = removeSavedFit(added.savedFits, 'night-1');
  assert.equal(afterRemove.length, 0);
});

test('sanitizeSavedFits and storage helpers reject invalid payloads and round-trip valid entries', () => {
  const malformed = sanitizeSavedFits(
    [
      null,
      { id: '', gender: 'MEN', selections: {} },
      {
        id: 'bad-product',
        gender: 'MEN',
        selections: { OUTERWEAR: { productId: 'does-not-exist', size: 'M' } },
      },
      {
        id: 'wrong-slot',
        gender: 'WOMEN',
        selections: { TOPS: { productId: 'utility-cargo', size: '30' } },
      },
      {
        id: 'valid-one',
        name: 'STUDIO DUO',
        gender: 'WOMEN',
        selections: {
          OUTERWEAR: { productId: 'heavyweight-zip-hoodie', size: 'S' },
          BOTTOMS: { productId: 'wide-sweatpant', size: 'S' },
        },
        savedAt: 1700000000000,
      },
    ],
    ALL_CLOTHES
  );

  assert.equal(malformed.length, 1);
  assert.equal(malformed[0]?.id, 'valid-one');
  assert.equal(malformed[0]?.gender, 'WOMEN');

  const backing = new Map<string, string>();
  const mockStorage = {
    getItem: (key: string) => backing.get(key) ?? null,
    setItem: (key: string, val: string) => {
      backing.set(key, val);
    },
  };

  persistSavedFitsToStorage(mockStorage, malformed);
  assert.ok(backing.has(SAVED_FITS_STORAGE_KEY));

  const reloaded = loadSavedFitsFromStorage(mockStorage, ALL_CLOTHES);
  assert.equal(reloaded.length, 1);
  assert.equal(
    getFitSelectionSignature(reloaded[0]!.gender, reloaded[0]!.selections),
    getFitSelectionSignature('WOMEN', malformed[0]!.selections)
  );

  const slotDetails = getSavedFitSlotDetails(
    reloaded[0]!.selections,
    ALL_CLOTHES
  );
  assert.equal(slotDetails.length, 2);
  assert.equal(slotDetails[0]?.product.id, 'heavyweight-zip-hoodie');
  assert.equal(slotDetails[1]?.product.id, 'wide-sweatpant');
});

test('findUnsyncedLocalFits and mergeSavedFits deduplicate by signature and keep latest timestamp', () => {
  const fitA = upsertSavedFit([], {
    gender: 'MEN',
    selections: {
      OUTERWEAR: { productId: 'signature-hoodie', size: 'L' },
      BOTTOMS: { productId: 'utility-cargo', size: '32' },
    },
    products: ALL_CLOTHES,
    id: 'local-a',
    savedAt: 1000,
  }).entry!;

  const fitB = upsertSavedFit([], {
    gender: 'WOMEN',
    selections: {
      OUTERWEAR: { productId: 'field-overshirt', size: 'S' },
      BOTTOMS: { productId: 'wide-sweatpant', size: 'S' },
    },
    products: ALL_CLOTHES,
    id: 'local-b',
    savedAt: 2500,
  }).entry!;

  const remoteA = { ...fitA, id: 'remote-a', savedAt: 3000 };

  const unsynced = findUnsyncedLocalFits([fitA, fitB], [remoteA]);
  assert.equal(unsynced.length, 1);
  assert.equal(unsynced[0]?.id, 'local-b');

  const merged = mergeSavedFits([remoteA], [fitA, fitB]);
  assert.equal(merged.length, 2);
  assert.equal(merged[0]?.id, 'remote-a');
  assert.equal(merged[1]?.id, 'local-b');
});
