import test from 'node:test';
import assert from 'node:assert/strict';
import { ALL_CLOTHES, FIT_PRESETS } from '../data/collection';
import { findMatchingPresetId } from './fitPreview';
import {
  buildStyledFitDocumentPayload,
  deriveFitSubtitle,
  fitPresetToSelectionMap,
  generateNextFitCode,
  mergeStyledFits,
  parseRemoteStyledFitDoc,
  slugifyStyledFitId,
  validateNewStyledFitInput,
} from './styledFits';

test('generateNextFitCode increments past highest numeric preset code', () => {
  assert.equal(generateNextFitCode(FIT_PRESETS), '04');
  assert.equal(
    generateNextFitCode([
      ...FIT_PRESETS,
      {
        ...FIT_PRESETS[0]!,
        id: 'fit-late-night',
        code: '09',
      },
    ]),
    '10'
  );
  assert.equal(generateNextFitCode([]), '01');
});

test('slugifyStyledFitId generates valid unique Firestore document IDs', () => {
  const first = slugifyStyledFitId('After Hours Slate', ['concrete-uniform']);
  assert.equal(first, 'fit-after-hours-slate');
  assert.match(first, /^[a-zA-Z0-9_-]+$/);

  const duplicate = slugifyStyledFitId('After Hours Slate', [first]);
  assert.equal(duplicate, 'fit-after-hours-slate-2');
});

test('deriveFitSubtitle reflects 2-piece 10% and 3-piece 15% tiers', () => {
  assert.equal(
    deriveFitSubtitle({
      OUTERWEAR: 'signature-hoodie',
      BOTTOMS: 'utility-cargo',
    }),
    '2 PIECES · 10% OFF'
  );
  assert.equal(
    deriveFitSubtitle({
      OUTERWEAR: 'signature-hoodie',
      TOPS: 'everyday-tee',
      BOTTOMS: 'utility-cargo',
    }),
    '3 PIECES · 15% OFF'
  );
});

test('validateNewStyledFitInput requires metadata and at least 2 matching garments', () => {
  const invalid = validateNewStyledFitInput(
    {
      name: 'X',
      code: '',
      occasion: '',
      stylistNote: 'Too short',
      selections: {
        OUTERWEAR: { productId: 'signature-hoodie', size: 'L' },
      },
    },
    ALL_CLOTHES
  );

  assert.ok(invalid.name);
  assert.ok(invalid.occasion);
  assert.ok(invalid.stylistNote);
  assert.ok(invalid.slots);

  const mismatchedCategory = validateNewStyledFitInput(
    {
      name: 'MONOCHROME SHELL',
      code: '04',
      occasion: 'RAINY TRANSIT',
      stylistNote: 'Pair heavy outerwear cleanly with wide pants for an everyday cut.',
      selections: {
        OUTERWEAR: { productId: 'everyday-tee', size: 'M' },
        BOTTOMS: { productId: 'utility-cargo', size: '32' },
      },
    },
    ALL_CLOTHES
  );
  assert.match(mismatchedCategory.slots ?? '', /belongs to TOPS/i);

  const valid = validateNewStyledFitInput(
    {
      name: 'AFTER HOURS SLATE',
      code: '',
      occasion: 'NIGHT LAYERED',
      stylistNote: 'Heavyweight slate jersey layered beneath matte black bull-twill with pintuck sweatpants.',
      selections: {
        OUTERWEAR: { productId: 'field-overshirt', size: 'L' },
        TOPS: { productId: 'box-fit-longsleeve', size: 'L' },
        BOTTOMS: { productId: 'wide-sweatpant', size: 'L' },
      },
    },
    ALL_CLOTHES
  );
  assert.deepEqual(valid, {});
});

test('buildStyledFitDocumentPayload + parseRemoteStyledFitDoc + mergeStyledFits round-trip cleanly', () => {
  const payload = buildStyledFitDocumentPayload(
    {
      name: 'After Hours Slate',
      code: '',
      occasion: 'Night Layered',
      stylistNote:
        'Matte black bull-twill overshirt over slate heavyweight longsleeve and wide ash sweatpants.',
      selections: {
        OUTERWEAR: { productId: 'field-overshirt', size: 'L' },
        TOPS: { productId: 'box-fit-longsleeve', size: 'M' },
        BOTTOMS: { productId: 'wide-sweatpant', size: 'L' },
      },
    },
    'admin-uid-1',
    FIT_PRESETS,
    ALL_CLOTHES
  );

  assert.equal(payload.id, 'fit-after-hours-slate');
  assert.equal(payload.code, '04');
  assert.equal(payload.name, 'AFTER HOURS SLATE');
  assert.equal(payload.subtitle, '3 PIECES · 15% OFF');
  assert.equal(payload.occasion, 'NIGHT LAYERED');
  assert.equal(payload.status, 'PUBLISHED');

  const parsed = parseRemoteStyledFitDoc(payload.id, {
    ...payload,
    createdAt: { toMillis: () => 1710000000000 },
  });
  assert.ok(parsed);
  assert.equal(parsed.id, 'fit-after-hours-slate');
  assert.equal(parsed.recommendedSizes.TOPS, 'M');

  const merged = mergeStyledFits(FIT_PRESETS, [parsed]);
  assert.equal(merged.length, FIT_PRESETS.length + 1);

  const selectionMap = fitPresetToSelectionMap(parsed, ALL_CLOTHES);
  assert.equal(
    findMatchingPresetId(selectionMap, merged),
    'fit-after-hours-slate'
  );
  assert.equal('image' in payload, false);
  assert.equal(parsed.image, undefined);
});

test('optional whole-fit image validates safe URLs/data URIs and persists cleanly', () => {
  const unsafe = validateNewStyledFitInput(
    {
      name: 'STUDIO LOOK',
      code: '05',
      occasion: 'EVERYDAY',
      stylistNote: 'Complete three piece matte black studio uniform look.',
      image: 'javascript:alert(1)',
      selections: {
        OUTERWEAR: { productId: 'signature-hoodie', size: 'L' },
        BOTTOMS: { productId: 'utility-cargo', size: '32' },
      },
    },
    ALL_CLOTHES
  );
  assert.ok(unsafe.image);

  const validDataUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB';
  const validInput = {
    name: 'STUDIO LOOK',
    code: '05',
    occasion: 'EVERYDAY',
    stylistNote: 'Complete three piece matte black studio uniform look.',
    image: validDataUrl,
    selections: {
      OUTERWEAR: { productId: 'signature-hoodie', size: 'L' },
      BOTTOMS: { productId: 'utility-cargo', size: '32' },
    },
  };
  assert.deepEqual(validateNewStyledFitInput(validInput, ALL_CLOTHES), {});

  const payload = buildStyledFitDocumentPayload(
    validInput,
    'admin-uid-2',
    FIT_PRESETS,
    ALL_CLOTHES
  );
  assert.equal(payload.image, validDataUrl);

  const parsed = parseRemoteStyledFitDoc(payload.id, payload);
  assert.ok(parsed);
  assert.equal(parsed.image, validDataUrl);

  const ignoredUnsafeRemote = parseRemoteStyledFitDoc('fit-bad-img', {
    ...payload,
    id: 'fit-bad-img',
    image: 'javascript:alert(1)',
  });
  assert.ok(ignoredUnsafeRemote);
  assert.equal(ignoredUnsafeRemote.image, undefined);
});
