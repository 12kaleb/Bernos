import {
  FIT_PRESETS,
  FIT_SLOT_CATEGORIES,
  STUDIO_MODEL_PHOTOS,
  type FitPhotoLookKey,
  type FitPreset,
  type FitSlotCategory,
  type ModelGender,
  type ProductItem,
} from '../data/collection';
import type { FitSelectionMap } from './catalog';

export type ModelViewAngle = 'PHOTO' | 'SIDE' | 'LAYERS';

export interface StudioModelPhotoResolution {
  lookKey: FitPhotoLookKey;
  photoSrc: string;
  photoAlt: string;
  isExactMatch: boolean;
  matchedLookLabel: string;
  swappedSlots: FitSlotCategory[];
}

export interface GarmentDrapeSpec {
  widthDeltaPx: number;
  hemDeltaPx: number;
  sleeveDeltaPx: number;
  legWidthDeltaPx: number;
  ankleStackPx: number;
  fitTag: string;
  hemPositionLabel: string;
  specText: string;
  detailLine: string;
  isOversizedOnModel: boolean;
}

export interface OverallFitSummary {
  headline: string;
  proportionNote: string;
  recommendedHint: string;
}

const MODEL_BODY = {
  MEN: {
    chestCirc: 39,
    waist: 31,
    heightInches: 73,
    heightDropOffset: 0,
    recommendedTopSize: 'L',
    recommendedBottomWaist: '32',
  },
  WOMEN: {
    chestCirc: 33,
    waist: 26,
    heightInches: 68,
    heightDropOffset: 6,
    recommendedTopSize: 'S',
    recommendedBottomWaist: '28',
  },
} as const;

const TOP_DIMENSIONS: Record<
  string,
  { chestFlat: number; length: number; shoulder: number; step: number }
> = {
  S: { chestFlat: 23.0, length: 26.5, shoulder: 21.5, step: -1 },
  M: { chestFlat: 24.5, length: 27.5, shoulder: 22.5, step: 0 },
  L: { chestFlat: 26.0, length: 28.5, shoulder: 23.5, step: 1 },
  XL: { chestFlat: 27.5, length: 29.5, shoulder: 24.5, step: 2 },
};

const BOTTOM_DIMENSIONS: Record<
  string,
  { waist: number; inseam: number; opening: number; step: number }
> = {
  '28': { waist: 29, inseam: 30.5, opening: 9.5, step: -1 },
  '30': { waist: 31, inseam: 31.0, opening: 9.8, step: 0 },
  '32': { waist: 33, inseam: 31.5, opening: 10.0, step: 1 },
  '34': { waist: 35, inseam: 32.0, opening: 10.3, step: 2 },
  S: { waist: 30, inseam: 30.5, opening: 10.2, step: -1 },
  M: { waist: 32, inseam: 31.0, opening: 10.5, step: 0 },
  L: { waist: 34, inseam: 31.5, opening: 10.8, step: 1 },
  XL: { waist: 36, inseam: 32.0, opening: 11.2, step: 2 },
};

export function getGarmentDrapeSpec(
  product: ProductItem,
  size: string,
  gender: ModelGender
): GarmentDrapeSpec {
  const body = MODEL_BODY[gender];

  if (product.category === 'BOTTOMS') {
    const dim = BOTTOM_DIMENSIONS[size] ?? BOTTOM_DIMENSIONS['32']!;
    const waistEase = dim.waist - body.waist;
    const step = dim.step;
    const heightExtra = gender === 'WOMEN' ? 2 : 0;

    let fitTag = 'RELAXED WAIST';
    if (waistEase < 0) {
      fitTag = 'SNUG WAIST · SIZE UP';
    } else if (waistEase <= 2) {
      fitTag = 'TRUE TO WAIST';
    } else if (waistEase <= 5) {
      fitTag = 'RELAXED · USE TABS';
    } else {
      fitTag = 'LOOSE WAIST · CINCH';
    }

    const totalStep = step + (gender === 'WOMEN' ? 0.5 : 0);
    let hemPositionLabel = 'SLIGHT STACK OVER SHOE';
    if (totalStep <= -0.8) {
      hemPositionLabel = 'CLEAN ANKLE BREAK';
    } else if (totalStep >= 1.5) {
      hemPositionLabel = 'HEAVY POOLING OVER SNEAKER';
    } else if (totalStep >= 0.8) {
      hemPositionLabel = 'FULL RELAXED SHOE STACK';
    }

    return {
      widthDeltaPx: 0,
      hemDeltaPx: 0,
      sleeveDeltaPx: 0,
      legWidthDeltaPx: step * 3.5 + (product.silhouette === 'sweatpant' ? 2 : 0),
      ankleStackPx: step * 3.5 + heightExtra,
      fitTag,
      hemPositionLabel,
      specText: `WAIST ${dim.waist}" · INSEAM ${dim.inseam}" · LEG ${dim.opening}"`,
      detailLine: `${fitTag} · ${hemPositionLabel}`,
      isOversizedOnModel: waistEase >= 5,
    };
  }

  const dim = TOP_DIMENSIONS[size] ?? TOP_DIMENSIONS.M!;
  const chestEase = dim.chestFlat * 2 - body.chestCirc;
  const step = dim.step;
  const profileBonus = product.fitProfile === 'OVERSIZED' ? 1 : 0;

  let fitTag = 'RELAXED BOXY';
  if (chestEase <= 8) {
    fitTag = 'CLEAN BOXY';
  } else if (chestEase <= 13) {
    fitTag = 'RELAXED BOXY';
  } else if (chestEase <= 18) {
    fitTag = 'OVERSIZED DRAPE';
  } else {
    fitTag = 'EXTRA OVERSIZED';
  }

  const dropScore = step + (gender === 'WOMEN' ? 1 : 0) + profileBonus;
  let hemPositionLabel = 'HITS AT MID HIP';
  if (dropScore <= -1) {
    hemPositionLabel = 'CROPPED AT HIGH HIP';
  } else if (dropScore === 0) {
    hemPositionLabel = 'HITS AT MID HIP';
  } else if (dropScore === 1) {
    hemPositionLabel = 'DROPS TO LOWER HIP';
  } else {
    hemPositionLabel = 'DROPS BELOW SEAT';
  }

  return {
    widthDeltaPx: (step + profileBonus * 0.6) * 4.5,
    hemDeltaPx: step * 7 + body.heightDropOffset + profileBonus * 3,
    sleeveDeltaPx: step * 5 + (gender === 'WOMEN' ? 3 : 0),
    legWidthDeltaPx: 0,
    ankleStackPx: 0,
    fitTag,
    hemPositionLabel,
    specText: `CHEST ${dim.chestFlat}" · LENGTH ${dim.length}" · SHOULDER ${dim.shoulder}"`,
    detailLine: `${fitTag} · ${hemPositionLabel}`,
    isOversizedOnModel: chestEase >= 14,
  };
}

export function getOverallFitSummary(
  selections: FitSelectionMap,
  products: ProductItem[],
  gender: ModelGender
): OverallFitSummary {
  const byId = new Map(products.map((p) => [p.id, p]));
  const outerPick = selections.OUTERWEAR;
  const topPick = selections.TOPS;
  const bottomPick = selections.BOTTOMS;

  const outer = outerPick ? byId.get(outerPick.productId) : undefined;
  const top = topPick ? byId.get(topPick.productId) : undefined;
  const bottom = bottomPick ? byId.get(bottomPick.productId) : undefined;

  const outerSpec =
    outer && outerPick
      ? getGarmentDrapeSpec(outer, outerPick.size, gender)
      : null;
  const topSpec =
    top && topPick ? getGarmentDrapeSpec(top, topPick.size, gender) : null;
  const bottomSpec =
    bottom && bottomPick
      ? getGarmentDrapeSpec(bottom, bottomPick.size, gender)
      : null;

  const primaryUpper = outerSpec ?? topSpec;
  let headline = 'BASE STUDIO LAYERS';
  if (primaryUpper && bottomSpec) {
    headline = `${primaryUpper.fitTag} TOP · ${bottomSpec.hemPositionLabel}`;
  } else if (primaryUpper) {
    headline = `${primaryUpper.fitTag} · ${primaryUpper.hemPositionLabel}`;
  } else if (bottomSpec) {
    headline = `${bottomSpec.fitTag} · ${bottomSpec.hemPositionLabel}`;
  }

  let proportionNote =
    'Select Outerwear, Tops, or Bottoms to preview garment drape, layering overlap, and trouser stack.';

  if (outerSpec && topSpec) {
    const hemDiff = topSpec.hemDeltaPx - outerSpec.hemDeltaPx;
    if (hemDiff >= 3) {
      proportionNote = `Base ${top?.name} (${topPick?.size}) peeks slightly below ${outer?.name} (${outerPick?.size}) for layered depth.`;
    } else if (hemDiff <= -4) {
      proportionNote = `${outer?.name} (${outerPick?.size}) cleanly covers ${top?.name} (${topPick?.size}) with a boxy outer drop.`;
    } else {
      proportionNote = `${outer?.name} (${outerPick?.size}) and ${top?.name} (${topPick?.size}) finish nearly flush at the hip.`;
    }
  } else if (outerSpec) {
    proportionNote = `${outer?.name} (${outerPick?.size}): ${outerSpec.specText}.`;
  } else if (topSpec) {
    proportionNote = `${top?.name} (${topPick?.size}): ${topSpec.specText}.`;
  } else if (bottomSpec) {
    proportionNote = `${bottom?.name} (${bottomPick?.size}): ${bottomSpec.specText}.`;
  }

  const body = MODEL_BODY[gender];
  const recommendedHint =
    gender === 'MEN'
      ? `On 6'1" / 39" chest Men model: ${body.recommendedTopSize} tops & ${body.recommendedBottomWaist} bottoms give intended boxy drape.`
      : `On 5'8" / 33" chest Women model: ${body.recommendedTopSize} gives relaxed boxy drape; M/L wears oversized.`;

  return {
    headline,
    proportionNote,
    recommendedHint,
  };
}

export function getActiveSlotDrapeSpecs(
  selections: FitSelectionMap,
  products: ProductItem[],
  gender: ModelGender
): Partial<Record<FitSlotCategory, GarmentDrapeSpec>> {
  const byId = new Map(products.map((p) => [p.id, p]));
  const result: Partial<Record<FitSlotCategory, GarmentDrapeSpec>> = {};

  (['OUTERWEAR', 'TOPS', 'BOTTOMS'] as FitSlotCategory[]).forEach((slot) => {
    const pick = selections[slot];
    if (!pick) return;
    const item = byId.get(pick.productId);
    if (!item) return;
    result[slot] = getGarmentDrapeSpec(item, pick.size, gender);
  });

  return result;
}

const STUDIO_PHOTO_LOOK_SPECS: Array<{
  lookKey: FitPhotoLookKey;
  label: string;
  outerwearId: string;
  topId: string;
  topOptional: boolean;
  bottomsId: string;
}> = [
  {
    lookKey: 'concrete-uniform',
    label: 'CONCRETE UNIFORM',
    outerwearId: 'signature-hoodie',
    topId: 'everyday-tee',
    topOptional: false,
    bottomsId: 'utility-cargo',
  },
  {
    lookKey: 'night-transit',
    label: 'NIGHT TRANSIT',
    outerwearId: 'field-overshirt',
    topId: 'everyday-tee',
    topOptional: false,
    bottomsId: 'wide-sweatpant',
  },
  {
    lookKey: 'studio-duo',
    label: 'STUDIO DUO',
    outerwearId: 'heavyweight-zip-hoodie',
    topId: 'everyday-tee',
    topOptional: true,
    bottomsId: 'wide-sweatpant',
  },
];

export function resolveStudioModelPhoto(
  selections: FitSelectionMap,
  gender: ModelGender,
  viewAngle: ModelViewAngle = 'PHOTO'
): StudioModelPhotoResolution {
  const outerId = selections.OUTERWEAR?.productId;
  const topId = selections.TOPS?.productId;
  const bottomId = selections.BOTTOMS?.productId;

  let bestSpec = STUDIO_PHOTO_LOOK_SPECS[0]!;
  let bestScore = -1;

  for (const spec of STUDIO_PHOTO_LOOK_SPECS) {
    let score = 0;
    if (outerId === spec.outerwearId) score += 4;
    if (bottomId === spec.bottomsId) score += 3;
    if (topId === spec.topId) score += 2;
    else if (!topId && spec.topOptional) score += 1;

    if (score > bestScore) {
      bestScore = score;
      bestSpec = spec;
    }
  }

  const swappedSlots: FitSlotCategory[] = [];
  if (outerId !== bestSpec.outerwearId) {
    swappedSlots.push('OUTERWEAR');
  }
  if (bestSpec.topOptional) {
    if (topId && topId !== bestSpec.topId) {
      swappedSlots.push('TOPS');
    }
  } else if (topId !== bestSpec.topId) {
    swappedSlots.push('TOPS');
  }
  if (bottomId !== bestSpec.bottomsId) {
    swappedSlots.push('BOTTOMS');
  }

  const asset = STUDIO_MODEL_PHOTOS[gender][bestSpec.lookKey];
  const photoSrc =
    viewAngle === 'SIDE'
      ? asset.sideSrc
      : viewAngle === 'LAYERS'
        ? asset.layersSrc
        : asset.src;
  const photoAlt =
    viewAngle === 'SIDE'
      ? asset.sideAlt
      : viewAngle === 'LAYERS'
        ? asset.layersAlt
        : asset.alt;

  return {
    lookKey: bestSpec.lookKey,
    photoSrc,
    photoAlt,
    isExactMatch: swappedSlots.length === 0,
    matchedLookLabel: bestSpec.label,
    swappedSlots,
  };
}

export function findMatchingPresetId(
  selections: FitSelectionMap,
  presets: FitPreset[] = FIT_PRESETS
): string | null {
  for (const preset of presets) {
    const matches = FIT_SLOT_CATEGORIES.every(
      (slot) =>
        (selections[slot]?.productId ?? undefined) ===
        (preset.slots[slot] ?? undefined)
    );
    if (matches) {
      return preset.id;
    }
  }
  return null;
}

export interface SizeGuideUpperRow {
  size: string;
  chestFlatIn: number;
  lengthIn: number;
  shoulderIn: number;
  sleeveIn: number;
  fitRecommendation: string;
  isRecommendedForModel: boolean;
}

export interface SizeGuideBottomRow {
  size: string;
  waistSpec: string;
  inseamIn: number;
  legOpeningIn: number;
  fitRecommendation: string;
  isRecommendedForModel: boolean;
}

export interface SizeGuideCharts {
  gender: ModelGender;
  modelHeight: string;
  modelChest: string;
  modelWaist: string;
  recommendedSummary: string;
  upperRows: SizeGuideUpperRow[];
  cargoBottomRows: SizeGuideBottomRow[];
  sweatpantBottomRows: SizeGuideBottomRow[];
  measuringTips: Array<{ label: string; detail: string }>;
}

const UPPER_SLEEVE_LENGTHS: Record<string, number> = {
  S: 23.5,
  M: 24.2,
  L: 25.0,
  XL: 25.8,
};

export function getSizeGuideCharts(gender: ModelGender): SizeGuideCharts {
  const body = MODEL_BODY[gender];

  const upperRows: SizeGuideUpperRow[] = (['S', 'M', 'L', 'XL'] as const).map(
    (size) => {
      const dim = TOP_DIMENSIONS[size]!;
      const chestEase = dim.chestFlat * 2 - body.chestCirc;
      let fitRecommendation = 'Relaxed boxy everyday cut';
      if (chestEase <= 8) {
        fitRecommendation = 'Clean boxy fit, sits at mid hip';
      } else if (chestEase <= 13) {
        fitRecommendation = 'Relaxed boxy drape, drops to lower hip';
      } else if (chestEase <= 18) {
        fitRecommendation = 'Oversized street drape with dropped shoulder';
      } else {
        fitRecommendation = 'Extra oversized volume below seat';
      }

      return {
        size,
        chestFlatIn: dim.chestFlat,
        lengthIn: dim.length,
        shoulderIn: dim.shoulder,
        sleeveIn: UPPER_SLEEVE_LENGTHS[size] ?? 24.2,
        fitRecommendation,
        isRecommendedForModel: size === body.recommendedTopSize,
      };
    }
  );

  const cargoBottomRows: SizeGuideBottomRow[] = (
    ['28', '30', '32', '34'] as const
  ).map((size) => {
    const dim = BOTTOM_DIMENSIONS[size]!;
    const waistEase = dim.waist - body.waist;
    let fitRecommendation = 'Relaxed leg drape';
    if (waistEase < 0) {
      fitRecommendation = 'Snug waist on model — size up unless wearing high';
    } else if (waistEase <= 2) {
      fitRecommendation = 'True to waist with full sneaker stack';
    } else if (waistEase <= 5) {
      fitRecommendation = 'Relaxed waist (use interior tabs) with wide stack';
    } else {
      fitRecommendation = 'Loose waist — cinch tabs for heavy pooling drape';
    }

    return {
      size,
      waistSpec: `${dim.waist}"`,
      inseamIn: dim.inseam,
      legOpeningIn: dim.opening,
      fitRecommendation,
      isRecommendedForModel: size === body.recommendedBottomWaist,
    };
  });

  const sweatpantRecommendedSize = gender === 'MEN' ? 'L' : 'S';
  const sweatpantWaistLabels: Record<string, string> = {
    S: '29–31"',
    M: '31–33"',
    L: '33–35"',
    XL: '35–37"',
  };

  const sweatpantBottomRows: SizeGuideBottomRow[] = (
    ['S', 'M', 'L', 'XL'] as const
  ).map((size) => {
    const dim = BOTTOM_DIMENSIONS[size]!;
    const waistEase = dim.waist - body.waist;
    let fitRecommendation = 'Wide straight leg';
    if (waistEase <= 2) {
      fitRecommendation = 'Clean elastic waist with slight shoe stack';
    } else if (waistEase <= 5) {
      fitRecommendation = 'Relaxed waist & full wide-leg pintuck drape';
    } else {
      fitRecommendation = 'Extra roomy waist (drawcord) & heavy pooling hem';
    }

    return {
      size,
      waistSpec: sweatpantWaistLabels[size] ?? `${dim.waist}"`,
      inseamIn: dim.inseam,
      legOpeningIn: dim.opening,
      fitRecommendation,
      isRecommendedForModel: size === sweatpantRecommendedSize,
    };
  });

  return {
    gender,
    modelHeight: gender === 'MEN' ? '6\'1" (185 cm)' : '5\'8" (173 cm)',
    modelChest: `${body.chestCirc}"`,
    modelWaist: `${body.waist}"`,
    recommendedSummary:
      gender === 'MEN'
        ? 'Men model (6\'1", 39" chest, 31" waist) wears L Outerwear/Tops and 32 Cargo / L Sweatpant for intended boxy drape.'
        : 'Women model (5\'8", 33" chest, 26" waist) wears S Outerwear/Tops for clean boxy proportions, or M/L for an oversized drape.',
    upperRows,
    cargoBottomRows,
    sweatpantBottomRows,
    measuringTips: [
      {
        label: 'CHEST & SHOULDER',
        detail:
          'Measured flat across 1" below the armhole and straight across shoulder seams. Double the chest number to compare against body chest circumference.',
      },
      {
        label: 'BODY LENGTH',
        detail:
          'Measured from highest point of the shoulder collar seam straight down to the ribbed or twin-needle bottom hem.',
      },
      {
        label: 'WAIST & INSEAM',
        detail:
          'Utility Cargo features interior waist cinch tabs (+/- 1.5"); Wide Sweatpant has a triple-stitched stretch waistband with drawcord.',
      },
    ],
  };
}



