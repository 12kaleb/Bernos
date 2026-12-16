import test from 'node:test';
import assert from 'node:assert/strict';
import { ALL_CLOTHES } from '../data/collection';
import {
  findMatchingPresetId,
  getGarmentDrapeSpec,
  getOverallFitSummary,
  getSizeGuideCharts,
  resolveStudioModelPhoto,
} from './fitPreview';

test('getGarmentDrapeSpec scales width, hem drop, and sleeve length as size increases', () => {
  const hoodie = ALL_CLOTHES.find((p) => p.id === 'signature-hoodie')!;
  const sMen = getGarmentDrapeSpec(hoodie, 'S', 'MEN');
  const xlMen = getGarmentDrapeSpec(hoodie, 'XL', 'MEN');

  assert.ok(xlMen.widthDeltaPx > sMen.widthDeltaPx);
  assert.ok(xlMen.hemDeltaPx > sMen.hemDeltaPx);
  assert.ok(xlMen.sleeveDeltaPx > sMen.sleeveDeltaPx);
  assert.equal(sMen.fitTag, 'CLEAN BOXY');
  assert.equal(xlMen.fitTag, 'OVERSIZED DRAPE');
});

test('getGarmentDrapeSpec reflects higher chest ease and longer drop on Women model vs Men model', () => {
  const tee = ALL_CLOTHES.find((p) => p.id === 'everyday-tee')!;
  const mMen = getGarmentDrapeSpec(tee, 'M', 'MEN');
  const mWomen = getGarmentDrapeSpec(tee, 'M', 'WOMEN');

  assert.ok(mWomen.hemDeltaPx > mMen.hemDeltaPx);
  assert.equal(mMen.fitTag, 'RELAXED BOXY');
  assert.equal(mWomen.fitTag, 'OVERSIZED DRAPE');
});

test('getGarmentDrapeSpec computes waist ease and ankle stack for Bottoms', () => {
  const cargo = ALL_CLOTHES.find((p) => p.id === 'utility-cargo')!;
  const size28Men = getGarmentDrapeSpec(cargo, '28', 'MEN');
  const size34Men = getGarmentDrapeSpec(cargo, '34', 'MEN');

  assert.equal(size28Men.fitTag, 'SNUG WAIST · SIZE UP');
  assert.equal(size34Men.fitTag, 'RELAXED · USE TABS');
  assert.ok(size34Men.ankleStackPx > size28Men.ankleStackPx);
  assert.ok(size34Men.legWidthDeltaPx > size28Men.legWidthDeltaPx);
});

test('getOverallFitSummary detects layering hem difference between top and outerwear', () => {
  const summary = getOverallFitSummary(
    {
      OUTERWEAR: { productId: 'signature-hoodie', size: 'S' },
      TOPS: { productId: 'everyday-tee', size: 'XL' },
      BOTTOMS: { productId: 'utility-cargo', size: '32' },
    },
    ALL_CLOTHES,
    'MEN'
  );

  assert.match(summary.proportionNote, /peeks slightly below/i);
  assert.match(summary.headline, /CLEAN BOXY TOP/i);
});

test('resolveStudioModelPhoto matches all 3 preset looks for both Men and Women models', () => {
  const concreteMen = resolveStudioModelPhoto(
    {
      OUTERWEAR: { productId: 'signature-hoodie', size: 'L' },
      TOPS: { productId: 'everyday-tee', size: 'L' },
      BOTTOMS: { productId: 'utility-cargo', size: '32' },
    },
    'MEN'
  );
  assert.equal(concreteMen.lookKey, 'concrete-uniform');
  assert.equal(concreteMen.isExactMatch, true);
  assert.match(concreteMen.photoSrc, /model_men_concrete/);

  const nightWomen = resolveStudioModelPhoto(
    {
      OUTERWEAR: { productId: 'field-overshirt', size: 'M' },
      TOPS: { productId: 'everyday-tee', size: 'M' },
      BOTTOMS: { productId: 'wide-sweatpant', size: 'M' },
    },
    'WOMEN'
  );
  assert.equal(nightWomen.lookKey, 'night-transit');
  assert.equal(nightWomen.isExactMatch, true);
  assert.match(nightWomen.photoSrc, /model_women_night_transit/);

  const duoMen = resolveStudioModelPhoto(
    {
      OUTERWEAR: { productId: 'heavyweight-zip-hoodie', size: 'M' },
      BOTTOMS: { productId: 'wide-sweatpant', size: 'M' },
    },
    'MEN'
  );
  assert.equal(duoMen.lookKey, 'studio-duo');
  assert.equal(duoMen.isExactMatch, true);
  assert.match(duoMen.photoSrc, /model_men_studio_duo/);
});

test('resolveStudioModelPhoto resolves real photography for PHOTO, SIDE, and LAYERS views on Men and Women models', () => {
  const selection = {
    OUTERWEAR: { productId: 'signature-hoodie', size: 'L' },
    TOPS: { productId: 'everyday-tee', size: 'L' },
    BOTTOMS: { productId: 'utility-cargo', size: '32' },
  };

  const menFront = resolveStudioModelPhoto(selection, 'MEN', 'PHOTO');
  const menSide = resolveStudioModelPhoto(selection, 'MEN', 'SIDE');
  const menLayers = resolveStudioModelPhoto(selection, 'MEN', 'LAYERS');

  assert.match(menFront.photoSrc, /model_men_concrete/);
  assert.match(menSide.photoSrc, /model_men_side_concrete/);
  assert.match(menLayers.photoSrc, /model_men_layers_studio/);
  assert.notEqual(menFront.photoSrc, menSide.photoSrc);
  assert.notEqual(menSide.photoSrc, menLayers.photoSrc);

  const womenSide = resolveStudioModelPhoto(
    {
      OUTERWEAR: { productId: 'field-overshirt', size: 'M' },
      TOPS: { productId: 'everyday-tee', size: 'M' },
      BOTTOMS: { productId: 'wide-sweatpant', size: 'M' },
    },
    'WOMEN',
    'SIDE'
  );
  const womenLayers = resolveStudioModelPhoto(
    {
      OUTERWEAR: { productId: 'heavyweight-zip-hoodie', size: 'M' },
      BOTTOMS: { productId: 'wide-sweatpant', size: 'M' },
    },
    'WOMEN',
    'LAYERS'
  );

  assert.match(womenSide.photoSrc, /model_women_side_transit/);
  assert.match(womenLayers.photoSrc, /model_women_layers_studio/);
});

test('resolveStudioModelPhoto flags swapped slots on custom mixes', () => {
  const customMix = resolveStudioModelPhoto(
    {
      OUTERWEAR: { productId: 'field-overshirt', size: 'M' },
      TOPS: { productId: 'box-fit-longsleeve', size: 'M' },
      BOTTOMS: { productId: 'utility-cargo', size: '32' },
    },
    'WOMEN'
  );

  assert.equal(customMix.lookKey, 'night-transit');
  assert.equal(customMix.isExactMatch, false);
  assert.deepEqual(customMix.swappedSlots, ['TOPS', 'BOTTOMS']);
});

test('findMatchingPresetId identifies company-suggested fits regardless of size and returns null for custom mixes', () => {
  assert.equal(
    findMatchingPresetId({
      OUTERWEAR: { productId: 'signature-hoodie', size: 'S' },
      TOPS: { productId: 'everyday-tee', size: 'XL' },
      BOTTOMS: { productId: 'utility-cargo', size: '34' },
    }),
    'concrete-uniform'
  );

  assert.equal(
    findMatchingPresetId({
      OUTERWEAR: { productId: 'heavyweight-zip-hoodie', size: 'L' },
      BOTTOMS: { productId: 'wide-sweatpant', size: 'L' },
    }),
    'studio-duo'
  );

  assert.equal(
    findMatchingPresetId({
      OUTERWEAR: { productId: 'field-overshirt', size: 'M' },
      TOPS: { productId: 'box-fit-longsleeve', size: 'M' },
      BOTTOMS: { productId: 'wide-sweatpant', size: 'M' },
    }),
    null
  );
});

test('getSizeGuideCharts returns complete garment tables and gender-specific recommendations', () => {
  const menGuide = getSizeGuideCharts('MEN');
  const womenGuide = getSizeGuideCharts('WOMEN');

  assert.equal(menGuide.upperRows.length, 4);
  assert.equal(menGuide.cargoBottomRows.length, 4);
  assert.equal(menGuide.sweatpantBottomRows.length, 4);

  const menRecommendedTop = menGuide.upperRows.find((r) => r.isRecommendedForModel);
  const womenRecommendedTop = womenGuide.upperRows.find((r) => r.isRecommendedForModel);
  assert.equal(menRecommendedTop?.size, 'L');
  assert.equal(womenRecommendedTop?.size, 'S');

  const menRecommendedCargo = menGuide.cargoBottomRows.find((r) => r.isRecommendedForModel);
  const womenRecommendedCargo = womenGuide.cargoBottomRows.find((r) => r.isRecommendedForModel);
  assert.equal(menRecommendedCargo?.size, '32');
  assert.equal(womenRecommendedCargo?.size, '28');
  assert.match(menGuide.recommendedSummary, /6'1"/);
  assert.match(womenGuide.recommendedSummary, /5'8"/);
});



