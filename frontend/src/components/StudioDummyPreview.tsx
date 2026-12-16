import { useState } from 'react';
import {
  ALL_CLOTHES,
  FIT_SLOT_CATEGORIES,
  type FitSlotCategory,
  type ModelGender,
  type ProductItem,
} from '../data/collection';
import type { FitSelectionMap } from '../utils/catalog';
import {
  getGarmentDrapeSpec,
  getOverallFitSummary,
  resolveStudioModelPhoto,
  type GarmentDrapeSpec,
  type ModelViewAngle,
} from '../utils/fitPreview';
import { ResponsiveImage } from './ResponsiveImage';

interface StudioDummyPreviewProps {
  gender: ModelGender;
  outerwear: ProductItem | null;
  top: ProductItem | null;
  bottoms: ProductItem | null;
  selectedSizes: Partial<Record<FitSlotCategory, string>>;
  wholeImage?: string | null;
  wholeImageAlt?: string;
  compact?: boolean;
}

const SHORT_SLOT_LABELS: Record<FitSlotCategory, string> = {
  OUTERWEAR: 'OUTER',
  TOPS: 'TOP',
  BOTTOMS: 'BOTTOM',
};

const ANGLE_STAGE_LABELS: Record<ModelViewAngle, string> = {
  PHOTO: 'STUDIO LOOKBOOK MODEL',
  SIDE: 'SIDE PROFILE PHOTO',
  LAYERS: 'LAYERING DETAIL PHOTO',
};

export function StudioDummyPreview({
  gender,
  outerwear,
  top,
  bottoms,
  selectedSizes,
  wholeImage,
  wholeImageAlt,
  compact = false,
}: StudioDummyPreviewProps) {
  const [viewAngle, setViewAngle] = useState<ModelViewAngle>('PHOTO');
  const [showFitLines, setShowFitLines] = useState(true);
  const [failedPhotoSrc, setFailedPhotoSrc] = useState<string | null>(null);

  const isMen = gender === 'MEN';

  const selectionsMap: FitSelectionMap = {
    ...(outerwear
      ? {
          OUTERWEAR: {
            productId: outerwear.id,
            size: selectedSizes.OUTERWEAR ?? outerwear.sizes[0] ?? 'L',
          },
        }
      : {}),
    ...(top
      ? {
          TOPS: {
            productId: top.id,
            size: selectedSizes.TOPS ?? top.sizes[0] ?? 'M',
          },
        }
      : {}),
    ...(bottoms
      ? {
          BOTTOMS: {
            productId: bottoms.id,
            size: selectedSizes.BOTTOMS ?? bottoms.sizes[0] ?? '32',
          },
        }
      : {}),
  };

  const outerSize = outerwear
    ? (selectedSizes.OUTERWEAR ?? outerwear.sizes[0])
    : null;
  const topSize = top ? (selectedSizes.TOPS ?? top.sizes[0]) : null;
  const bottomSize = bottoms
    ? (selectedSizes.BOTTOMS ?? bottoms.sizes[0])
    : null;

  const outerSpec: GarmentDrapeSpec | null =
    outerwear && outerSize
      ? getGarmentDrapeSpec(outerwear, outerSize, gender)
      : null;
  const topSpec: GarmentDrapeSpec | null =
    top && topSize ? getGarmentDrapeSpec(top, topSize, gender) : null;
  const bottomSpec: GarmentDrapeSpec | null =
    bottoms && bottomSize
      ? getGarmentDrapeSpec(bottoms, bottomSize, gender)
      : null;

  const activeGarments = [outerwear, top, bottoms].filter(
    (item): item is ProductItem => Boolean(item)
  );
  const fitSummary = getOverallFitSummary(
    selectionsMap,
    activeGarments.length > 0 ? activeGarments : ALL_CLOTHES,
    gender
  );
  const photoResolution = resolveStudioModelPhoto(
    selectionsMap,
    gender,
    viewAngle
  );
  const customWholeImage = wholeImage?.trim() || null;
  const usingWholeImage = Boolean(
    viewAngle === 'PHOTO' &&
      customWholeImage &&
      failedPhotoSrc !== customWholeImage
  );
  const effectivePhotoSrc = usingWholeImage
    ? customWholeImage!
    : photoResolution.photoSrc;
  const effectivePhotoAlt = usingWholeImage
    ? wholeImageAlt || 'Bernos full styled fit photograph'
    : photoResolution.photoAlt;
  const hasPhotoError = failedPhotoSrc === effectivePhotoSrc;

  const activeUpperSpec = outerSpec ?? topSpec;
  const upperHemLabel = outerSpec
    ? outerSpec.hemPositionLabel
    : topSpec
      ? topSpec.hemPositionLabel
      : 'WAISTLINE';

  const selectedSlotItems: Array<{
    slot: FitSlotCategory;
    product: ProductItem;
    size: string;
    isSwapped: boolean;
  }> = [];

  for (const slot of FIT_SLOT_CATEGORIES) {
    const product =
      slot === 'OUTERWEAR' ? outerwear : slot === 'TOPS' ? top : bottoms;
    const size = selectedSizes[slot];
    if (product && size) {
      selectedSlotItems.push({
        slot,
        product,
        size,
        isSwapped: photoResolution.swappedSlots.includes(slot),
      });
    }
  }

  const upperAnchorX =
    viewAngle === 'SIDE' ? 182 : viewAngle === 'LAYERS' ? 196 : 205;
  const upperAnchorY = viewAngle === 'LAYERS' ? 104 : 88;
  const hemAnchorX =
    viewAngle === 'SIDE' ? 176 : viewAngle === 'LAYERS' ? 190 : 201;
  const hemAnchorY = viewAngle === 'LAYERS' ? 242 : 196;
  const shoeAnchorX = viewAngle === 'SIDE' ? 168 : 195;

  const stageLabel = usingWholeImage
    ? 'WHOLE FIT PHOTO'
    : viewAngle === 'PHOTO' && !photoResolution.isExactMatch
      ? 'STUDIO LAYER PREVIEW'
      : ANGLE_STAGE_LABELS[viewAngle];

  const showPieceStrip =
    selectedSlotItems.length > 0 &&
    (viewAngle === 'LAYERS' ||
      (!usingWholeImage && !photoResolution.isExactMatch));

  return (
    <div
      data-testid="studio-dummy-stage"
      data-gender={gender}
      data-view={viewAngle}
      data-photo-match={
        usingWholeImage
          ? 'whole-fit'
          : photoResolution.isExactMatch
            ? 'exact'
            : 'custom'
      }
      className="flex flex-col border border-[#101010]/15 bg-[#D4D2CA] select-none"
    >
      {/* Top interactive View Mode & Fit Lines toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 sm:px-4 py-2.5 border-b border-[#101010]/12 bg-[#DDDCD3]">
        <div
          role="group"
          aria-label="Model preview mode"
          className="inline-flex border border-[#101010]/25 bg-[#F1F0EA]"
        >
          {(['PHOTO', 'SIDE', 'LAYERS'] as ModelViewAngle[]).map((mode) => {
            const active = viewAngle === mode;
            return (
              <button
                key={mode}
                type="button"
                onClick={() => setViewAngle(mode)}
                aria-pressed={active}
                className={`px-2.5 sm:px-3 py-1.5 font-body text-[10px] sm:text-[11px] tracking-[0.04em] transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-[#101010] text-[#C1FF00]'
                    : 'text-[#101010] hover:bg-[#101010]/10'
                }`}
              >
                {mode}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={() => setShowFitLines((prev) => !prev)}
          aria-pressed={showFitLines}
          className={`px-2.5 py-1.5 font-body text-[10px] sm:text-[11px] tracking-[0.04em] border transition-colors cursor-pointer whitespace-nowrap ${
            showFitLines
              ? 'border-[#101010] bg-[#101010]/10 text-[#101010]'
              : 'border-[#101010]/25 bg-transparent text-[#101010]/65 hover:text-[#101010]'
          }`}
        >
          {showFitLines ? 'FIT LINES: ON' : 'FIT LINES: OFF'}
        </button>
      </div>

      {/* Main Model Stage */}
      <div
        className={`relative w-full overflow-hidden bg-[#D4D2CA] flex items-center justify-center ${
          compact ? 'aspect-[4/5]' : 'aspect-[4/5]'
        }`}
      >
        <div
          aria-hidden="true"
          className="absolute inset-x-0 top-0 pointer-events-none flex items-center justify-between px-4 pt-3 text-[10px] font-body tracking-[0.04em] text-[#101010]/70 z-10"
        >
          <span>
            {gender} · {isMen ? '6\'1" / 39" CHEST' : '5\'8" / 33" CHEST'}
          </span>
          <span>{stageLabel}</span>
        </div>

        {!hasPhotoError ? (
          <div className="relative w-full h-full">
            <ResponsiveImage
              key={`${gender}-${viewAngle}-${effectivePhotoSrc}`}
              src={effectivePhotoSrc}
              alt={effectivePhotoAlt}
              sizes="(max-width: 767px) 92vw, 445px"
              onError={() => setFailedPhotoSrc(effectivePhotoSrc)}
              className={`w-full h-full object-cover ${
                viewAngle === 'LAYERS' ? 'object-top' : 'object-center'
              }`}
            />

            {showFitLines && (
              <svg
                viewBox="0 0 320 400"
                aria-hidden="true"
                className="absolute inset-0 w-full h-full pointer-events-none"
              >
                {activeUpperSpec && (
                  <g>
                    <line
                      x1={upperAnchorX}
                      y1={upperAnchorY}
                      x2="223"
                      y2={upperAnchorY}
                      stroke="#101010"
                      strokeOpacity="0.68"
                      strokeWidth="0.95"
                      strokeDasharray="2 2"
                    />
                    <circle
                      cx={upperAnchorX}
                      cy={upperAnchorY}
                      r="2.2"
                      fill="#101010"
                    />
                    <rect
                      x="224"
                      y={upperAnchorY - 11}
                      width="90"
                      height="22"
                      fill="#E3E2DA"
                      fillOpacity="0.88"
                    />
                    <text
                      x="227"
                      y={upperAnchorY - 2}
                      fill="#101010"
                      fontSize="7.4"
                      fontFamily="inherit"
                      letterSpacing="0.4"
                    >
                      {(outerwear ? outerSize : topSize) ?? ''} DROP
                    </text>
                    <text
                      x="227"
                      y={upperAnchorY + 7}
                      fill="#101010"
                      fillOpacity="0.72"
                      fontSize="6.4"
                      fontFamily="inherit"
                    >
                      {activeUpperSpec.fitTag}
                    </text>
                  </g>
                )}

                {activeUpperSpec && (
                  <g>
                    <line
                      x1={hemAnchorX}
                      y1={hemAnchorY}
                      x2="223"
                      y2={hemAnchorY}
                      stroke="#101010"
                      strokeOpacity="0.68"
                      strokeWidth="0.95"
                      strokeDasharray="2 2"
                    />
                    <circle
                      cx={hemAnchorX}
                      cy={hemAnchorY}
                      r="2.2"
                      fill="#101010"
                    />
                    <rect
                      x="224"
                      y={hemAnchorY - 11}
                      width="90"
                      height="22"
                      fill="#E3E2DA"
                      fillOpacity="0.88"
                    />
                    <text
                      x="227"
                      y={hemAnchorY - 2}
                      fill="#101010"
                      fontSize="7.4"
                      fontFamily="inherit"
                      letterSpacing="0.35"
                    >
                      HEM LEVEL
                    </text>
                    <text
                      x="227"
                      y={hemAnchorY + 7}
                      fill="#101010"
                      fillOpacity="0.72"
                      fontSize="6.2"
                      fontFamily="inherit"
                    >
                      {upperHemLabel}
                    </text>
                  </g>
                )}

                {bottomSpec && viewAngle !== 'LAYERS' && (
                  <g>
                    <line
                      x1={shoeAnchorX}
                      y1="362"
                      x2="223"
                      y2="362"
                      stroke="#101010"
                      strokeOpacity="0.68"
                      strokeWidth="0.95"
                      strokeDasharray="2 2"
                    />
                    <circle cx={shoeAnchorX} cy="362" r="2.2" fill="#101010" />
                    <rect
                      x="224"
                      y="351"
                      width="90"
                      height="22"
                      fill="#E3E2DA"
                      fillOpacity="0.88"
                    />
                    <text
                      x="227"
                      y="360"
                      fill="#101010"
                      fontSize="7.4"
                      fontFamily="inherit"
                      letterSpacing="0.35"
                    >
                      SHOE BREAK ({bottomSize})
                    </text>
                    <text
                      x="227"
                      y="369"
                      fill="#101010"
                      fillOpacity="0.72"
                      fontSize="6.0"
                      fontFamily="inherit"
                    >
                      {bottomSpec.hemPositionLabel}
                    </text>
                  </g>
                )}
              </svg>
            )}
          </div>
        ) : (
          <div
            role="region"
            aria-label={`${gender} studio fit look unavailable`}
            className="w-full h-full flex flex-col items-center justify-center gap-4 px-6 py-10 bg-[#D4D2CA] text-center"
          >
            <p className="font-body text-[11px] tracking-[0.06em] text-[#101010]/70">
              {photoResolution.matchedLookLabel} · {viewAngle} VIEW
            </p>
            {selectedSlotItems.length > 0 && (
              <div className="grid grid-cols-3 gap-2.5 max-w-[300px] w-full">
                {selectedSlotItems.map(({ slot, product, size }) => (
                  <div
                    key={slot}
                    className="border border-[#101010]/15 bg-[#EAE9E1] p-1.5 text-left"
                  >
                    <img
                      src={product.image}
                      alt={product.alt}
                      referrerPolicy="no-referrer"
                      className="w-full aspect-[3/4] object-cover bg-[#D8D7D2]"
                    />
                    <p className="mt-1 font-body text-[9px] tracking-[0.04em] text-[#101010]/65">
                      {SHORT_SLOT_LABELS[slot]} · {size}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Garment Layer Breakdown Strip */}
      {showPieceStrip && (
        <div
          data-testid="custom-mix-strip"
          className="bg-[#DDDCD3] border-t border-[#101010]/12 px-3 sm:px-4 py-2.5 flex flex-wrap items-center justify-between gap-2"
        >
          <div className="flex flex-wrap items-center gap-2">
            {selectedSlotItems.map(({ slot, product, size, isSwapped }) => (
              <div
                key={slot}
                className={`flex items-center gap-1.5 pr-2 border ${
                  isSwapped || viewAngle === 'LAYERS'
                    ? 'border-[#101010] bg-[#F1F0EA]'
                    : 'border-[#101010]/15 bg-[#EAE9E1]'
                }`}
              >
                <img
                  src={product.image}
                  alt={product.alt}
                  referrerPolicy="no-referrer"
                  className="w-8 h-8 object-cover shrink-0 bg-[#D8D7D2]"
                />
                <div className="leading-none">
                  <p className="font-body text-[9px] tracking-[0.04em] text-[#101010]/60">
                    {SHORT_SLOT_LABELS[slot]} · {size}
                  </p>
                  <p className="mt-0.5 font-body text-[10px] text-[#101010] truncate max-w-[92px]">
                    {product.name}
                  </p>
                </div>
              </div>
            ))}
          </div>

          {viewAngle !== 'LAYERS' && (
            <button
              type="button"
              onClick={() => setViewAngle('LAYERS')}
              className="font-body text-[10px] tracking-[0.04em] text-[#101010] underline underline-offset-4 hover:text-[#101010]/70 cursor-pointer whitespace-nowrap"
            >
              SEE LAYER FIT →
            </button>
          )}
        </div>
      )}

      {/* Live Fit Verdict & Proportion Readout Bar */}
      <div className="bg-[#ECEBE4] border-t border-[#101010]/15 px-4 py-3 flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-2">
          <span className="font-body text-[11px] tracking-[0.04em] text-[#101010] font-semibold">
            {fitSummary.headline}
          </span>
        </div>
        <p className="font-body text-[11.5px] leading-[1.45] text-[#101010]/80">
          {fitSummary.proportionNote}
        </p>
        <p className="font-body text-[11px] leading-[1.4] text-[#101010]/60">
          {fitSummary.recommendedHint}
        </p>
      </div>
    </div>
  );
}
