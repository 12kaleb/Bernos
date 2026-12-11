import { useId, useState } from 'react';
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

function renderArticulatedHand(
  wristX: number,
  wristY: number,
  side: 'left' | 'right',
  skinFill: string,
  skinShadow: string,
  outlineColor: string
) {
  const dir = side === 'left' ? -1 : 1;
  const palmInnerX = wristX - dir * 4.5;
  const palmOuterX = wristX + dir * 5.8;

  return (
    <g id={`human-hand-${side}`}>
      <path
        d={`
          M ${palmOuterX} ${wristY - 2}
          C ${palmOuterX + dir * 2.2} ${wristY + 7}, ${palmOuterX + dir * 1.4} ${wristY + 17}, ${palmOuterX - dir * 0.4} ${wristY + 25}
          C ${palmOuterX - dir * 1.6} ${wristY + 28}, ${palmOuterX - dir * 3.1} ${wristY + 26}, ${palmOuterX - dir * 3} ${wristY + 19}
          L ${palmOuterX - dir * 4} ${wristY + 29}
          C ${palmOuterX - dir * 5.3} ${wristY + 32}, ${palmOuterX - dir * 7.1} ${wristY + 30}, ${palmOuterX - dir * 6.8} ${wristY + 20}
          L ${palmOuterX - dir * 7.7} ${wristY + 30.5}
          C ${palmOuterX - dir * 9} ${wristY + 33.5}, ${palmOuterX - dir * 10.8} ${wristY + 31.5}, ${palmOuterX - dir * 10} ${wristY + 20}
          L ${palmInnerX + dir * 0.8} ${wristY + 27.5}
          C ${palmInnerX - dir * 1} ${wristY + 29.5}, ${palmInnerX - dir * 2.2} ${wristY + 27.5}, ${palmInnerX - dir * 1.8} ${wristY + 16}
          L ${palmInnerX - dir * 4.2} ${wristY + 19.5}
          C ${palmInnerX - dir * 6} ${wristY + 19.5}, ${palmInnerX - dir * 6} ${wristY + 14.5}, ${palmInnerX - dir * 2.6} ${wristY + 7.5}
          L ${palmInnerX} ${wristY}
          Z
        `}
        fill={skinFill}
        stroke={outlineColor}
        strokeWidth="0.85"
        strokeLinejoin="round"
      />
      <path
        d={`M ${wristX - dir * 1.2} ${wristY + 10.5} Q ${wristX} ${wristY + 12.2} ${wristX + dir * 2.6} ${wristY + 10.5}`}
        fill="none"
        stroke={skinShadow}
        strokeWidth="0.7"
        strokeOpacity="0.55"
        strokeLinecap="round"
      />
    </g>
  );
}

function renderSneaker(
  cx: number,
  topY: number,
  side: 'left' | 'right',
  isMen: boolean
) {
  const dir = side === 'left' ? -1 : 1;
  const w = isMen ? 19.5 : 17.5;

  return (
    <g id={`human-sneaker-${side}`}>
      <path
        d={`
          M ${cx - w * 0.52} ${topY}
          L ${cx + w * 0.52} ${topY}
          C ${cx + w * 0.7} ${topY + 10}, ${cx + w * 0.9 + (dir > 0 ? 5 : 0)} ${topY + 18}, ${cx + w * 0.94 + (dir > 0 ? 6 : 0)} ${topY + 23.5}
          L ${cx - w * 0.94 - (dir < 0 ? 6 : 0)} ${topY + 23.5}
          C ${cx - w * 0.9 - (dir < 0 ? 5 : 0)} ${topY + 18}, ${cx - w * 0.7} ${topY + 10}, ${cx - w * 0.52} ${topY}
          Z
        `}
        fill="#242528"
        stroke="#141517"
        strokeWidth="1"
      />
      <path
        d={`
          M ${cx - w * 0.65} ${topY + 15}
          Q ${cx} ${topY + 11.8} ${cx + w * 0.65} ${topY + 15}
          L ${cx + w * 0.85} ${topY + 22.5}
          L ${cx - w * 0.85} ${topY + 22.5}
          Z
        `}
        fill="#323438"
      />
      <g stroke="#E9E6DC" strokeWidth="1.2" strokeLinecap="round">
        <line x1={cx - 4.5} y1={topY + 5} x2={cx + 4.5} y2={topY + 5} />
        <line x1={cx - 5.2} y1={topY + 8.5} x2={cx + 5.2} y2={topY + 8.5} />
        <line x1={cx - 5.8} y1={topY + 12} x2={cx + 5.8} y2={topY + 12} />
      </g>
      <rect
        x={cx - w * 0.96 - (dir < 0 ? 6 : 0)}
        y={topY + 22.8}
        width={w * 1.92 + 6}
        height="5.2"
        rx="2"
        fill="#E6E3D8"
        stroke="#141517"
        strokeWidth="0.8"
      />
      <rect
        x={cx - w * 0.96 - (dir < 0 ? 6 : 0)}
        y={topY + 27.8}
        width={w * 1.92 + 6}
        height="2.4"
        rx="1"
        fill="#141517"
      />
    </g>
  );
}

function renderSideSneaker(topY: number, isMen: boolean) {
  const toeX = isMen ? 140 : 144;
  const heelX = isMen ? 197 : 194;
  return (
    <g id="human-sneaker-side">
      <path
        d={`
          M ${toeX + 26} ${topY + 2}
          L ${heelX - 4} ${topY}
          L ${heelX} ${topY + 22}
          L ${toeX} ${topY + 22}
          C ${toeX} ${topY + 14}, ${toeX + 10} ${topY + 11}, ${toeX + 20} ${topY + 10}
          Z
        `}
        fill="#242528"
        stroke="#141517"
        strokeWidth="1"
      />
      <path
        d={`M ${toeX + 1} ${topY + 21} L ${toeX + 19} ${topY + 21} L ${toeX + 17} ${topY + 12} Q ${toeX + 5} ${topY + 13} ${toeX + 1} ${topY + 21} Z`}
        fill="#323438"
      />
      <g stroke="#E9E6DC" strokeWidth="1.2" strokeLinecap="round">
        <line x1={toeX + 19} y1={topY + 11} x2={toeX + 24} y2={topY + 9} />
        <line x1={toeX + 23} y1={topY + 8} x2={toeX + 28} y2={topY + 6} />
      </g>
      <rect
        x={toeX - 1}
        y={topY + 21.8}
        width={heelX - toeX + 2}
        height="5.5"
        rx="2"
        fill="#E6E3D8"
        stroke="#141517"
        strokeWidth="0.8"
      />
      <rect
        x={toeX - 1}
        y={topY + 27.2}
        width={heelX - toeX + 2}
        height="2.5"
        rx="1"
        fill="#141517"
      />
    </g>
  );
}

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

  const uid = useId().replace(/:/g, '');
  const isMen = gender === 'MEN';
  const cx = 180;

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
  const photoResolution = resolveStudioModelPhoto(selectionsMap, gender);
  const customWholeImage = wholeImage?.trim() || null;
  const usingWholeImage = Boolean(
    customWholeImage && failedPhotoSrc !== customWholeImage
  );
  const effectivePhotoSrc = usingWholeImage
    ? customWholeImage!
    : photoResolution.photoSrc;
  const effectivePhotoAlt = usingWholeImage
    ? wholeImageAlt || 'Bernos full styled fit photograph'
    : photoResolution.photoAlt;
  const hasAnySelection = Boolean(outerwear || top || bottoms);
  const showRealModelPhoto =
    viewAngle === 'PHOTO' &&
    (hasAnySelection || usingWholeImage) &&
    failedPhotoSrc !== effectivePhotoSrc;

  // Body geometry for anatomical diagram (SIDE, LAYERS, or empty base)
  const shoulderHalf = isMen ? 66 : 55;
  const waistHalf = isMen ? 45 : 37;
  const hipHalf = isMen ? 50 : 54;
  const neckHalf = isMen ? 12.5 : 10.5;
  const jawHalf = isMen ? 19.5 : 17.5;

  const shoulderLeft = cx - shoulderHalf;
  const shoulderRight = cx + shoulderHalf;
  const waistLeft = cx - waistHalf;
  const waistRight = cx + waistHalf;
  const hipLeft = cx - hipHalf;
  const hipRight = cx + hipHalf;

  const elbowLeftX = isMen ? 94 : 102;
  const elbowRightX = isMen ? 266 : 258;
  const wristLeftX = isMen ? 87 : 96;
  const wristRightX = isMen ? 273 : 264;

  const thighOuterLeft = isMen ? 130 : 126;
  const thighOuterRight = isMen ? 230 : 234;
  const ankleLeftCx = isMen ? 156 : 158;
  const ankleRightCx = isMen ? 204 : 202;

  const topW = topSpec?.widthDeltaPx ?? 0;
  const topH = topSpec?.hemDeltaPx ?? 0;
  const topS = topSpec?.sleeveDeltaPx ?? 0;

  const outerW = outerSpec?.widthDeltaPx ?? 0;
  const outerH = outerSpec?.hemDeltaPx ?? 0;
  const outerS = outerSpec?.sleeveDeltaPx ?? 0;

  const legW = bottomSpec?.legWidthDeltaPx ?? 0;
  const legStack = bottomSpec?.ankleStackPx ?? 0;

  const isLayersView = viewAngle === 'LAYERS';
  const outerOpacity = isLayersView ? 0.48 : 1;

  const skinHighlight = isMen ? '#CF9772' : '#DDA988';
  const skinMid = isMen ? '#B77D57' : '#C68F6D';
  const skinShadow = isMen ? '#8F5A3B' : '#9D6749';
  const skinOutline = isMen ? '#74452B' : '#7E4E34';
  const hairBase = isMen ? '#161517' : '#1A1516';
  const hairHighlight = isMen ? '#2F2B2E' : '#362B28';
  const lipColor = isMen ? '#905446' : '#A85C54';

  const activeUnderTopTone = top?.visualTone ?? {
    base: '#2D2E31',
    shade: '#1E1F22',
    accent: '#46484D',
  };

  const skinGradId = `skin-${uid}`;
  const skinShadowGradId = `skin-shadow-${uid}`;
  const hairGradId = `hair-${uid}`;
  const topGradId = `top-grad-${uid}`;
  const outerGradId = `outer-grad-${uid}`;
  const bottomGradId = `bottom-grad-${uid}`;
  const shadowFilterId = `garment-shadow-${uid}`;

  const activeUpperSpec = outerSpec ?? topSpec;
  const activeUpperHemY = outerSpec
    ? 266 + outerH
    : topSpec
      ? 262 + topH
      : 254;
  const upperHemLabel = outerSpec
    ? outerSpec.hemPositionLabel
    : topSpec
      ? topSpec.hemPositionLabel
      : 'WAISTLINE';

  const outerShoulderY = 116 + Math.max(0, outerW * 0.25);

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
          <span>
            {showRealModelPhoto
              ? usingWholeImage
                ? 'WHOLE FIT PHOTO'
                : photoResolution.isExactMatch
                  ? 'STUDIO LOOKBOOK MODEL'
                  : 'STUDIO LAYER PREVIEW'
              : viewAngle === 'SIDE'
                ? 'PROFILE DRAPE'
                : viewAngle === 'LAYERS'
                  ? 'LAYERING X-RAY'
                  : 'BASE STUDIO FORM'}
          </span>
        </div>

        {showRealModelPhoto ? (
          <div className="relative w-full h-full">
            <ResponsiveImage
              src={effectivePhotoSrc}
              alt={effectivePhotoAlt}
              sizes="(max-width: 767px) 92vw, 445px"
              onError={() => setFailedPhotoSrc(effectivePhotoSrc)}
              className="w-full h-full object-cover object-center"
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
                      x1="205"
                      y1="88"
                      x2="223"
                      y2="88"
                      stroke="#101010"
                      strokeOpacity="0.68"
                      strokeWidth="0.95"
                      strokeDasharray="2 2"
                    />
                    <circle cx="205" cy="88" r="2.2" fill="#101010" />
                    <rect
                      x="224"
                      y="77"
                      width="90"
                      height="22"
                      fill="#E3E2DA"
                      fillOpacity="0.88"
                    />
                    <text
                      x="227"
                      y="86"
                      fill="#101010"
                      fontSize="7.4"
                      fontFamily="inherit"
                      letterSpacing="0.4"
                    >
                      {(outerwear ? outerSize : topSize) ?? ''} DROP
                    </text>
                    <text
                      x="227"
                      y="95"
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
                      x1="201"
                      y1="196"
                      x2="223"
                      y2="196"
                      stroke="#101010"
                      strokeOpacity="0.68"
                      strokeWidth="0.95"
                      strokeDasharray="2 2"
                    />
                    <circle cx="201" cy="196" r="2.2" fill="#101010" />
                    <rect
                      x="224"
                      y="185"
                      width="90"
                      height="22"
                      fill="#E3E2DA"
                      fillOpacity="0.88"
                    />
                    <text
                      x="227"
                      y="194"
                      fill="#101010"
                      fontSize="7.4"
                      fontFamily="inherit"
                      letterSpacing="0.35"
                    >
                      HEM LEVEL
                    </text>
                    <text
                      x="227"
                      y="203"
                      fill="#101010"
                      fillOpacity="0.72"
                      fontSize="6.2"
                      fontFamily="inherit"
                    >
                      {upperHemLabel}
                    </text>
                  </g>
                )}

                {bottomSpec && (
                  <g>
                    <line
                      x1="195"
                      y1="362"
                      x2="223"
                      y2="362"
                      stroke="#101010"
                      strokeOpacity="0.68"
                      strokeWidth="0.95"
                      strokeDasharray="2 2"
                    />
                    <circle cx="195" cy="362" r="2.2" fill="#101010" />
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
          <svg
            viewBox="0 0 415 560"
            role="img"
            aria-label={`${gender === 'MEN' ? 'Men' : 'Women'} human fit model ${viewAngle.toLowerCase()} view wearing ${
              [outerwear?.name, top?.name, bottoms?.name].filter(Boolean).join(', ') ||
              'studio base layers'
            }`}
            className="w-full h-full object-contain pt-5 pb-2 bg-[#E3E2DA]"
          >
            <defs>
              <linearGradient id={skinGradId} x1="0.2" y1="0" x2="0.85" y2="1">
                <stop offset="0%" stopColor={skinHighlight} />
                <stop offset="55%" stopColor={skinMid} />
                <stop offset="100%" stopColor={skinShadow} />
              </linearGradient>

              <linearGradient id={skinShadowGradId} x1="0" y1="0" x2="1" y2="0.6">
                <stop offset="0%" stopColor={skinMid} />
                <stop offset="100%" stopColor={skinShadow} />
              </linearGradient>

              <linearGradient id={hairGradId} x1="0.2" y1="0" x2="0.8" y2="1">
                <stop offset="0%" stopColor={hairHighlight} />
                <stop offset="55%" stopColor={hairBase} />
                <stop offset="100%" stopColor="#0D0C0E" />
              </linearGradient>

              {top && (
                <linearGradient id={topGradId} x1="0.15" y1="0" x2="0.85" y2="0.9">
                  <stop offset="0%" stopColor={top.visualTone.base} />
                  <stop offset="70%" stopColor={top.visualTone.base} />
                  <stop offset="100%" stopColor={top.visualTone.shade} />
                </linearGradient>
              )}

              {outerwear && (
                <linearGradient id={outerGradId} x1="0.15" y1="0" x2="0.85" y2="0.95">
                  <stop offset="0%" stopColor={outerwear.visualTone.base} />
                  <stop offset="68%" stopColor={outerwear.visualTone.base} />
                  <stop offset="100%" stopColor={outerwear.visualTone.shade} />
                </linearGradient>
              )}

              {bottoms && (
                <linearGradient id={bottomGradId} x1="0.15" y1="0" x2="0.85" y2="0.9">
                  <stop offset="0%" stopColor={bottoms.visualTone.base} />
                  <stop offset="72%" stopColor={bottoms.visualTone.base} />
                  <stop offset="100%" stopColor={bottoms.visualTone.shade} />
                </linearGradient>
              )}

              <filter
                id={shadowFilterId}
                x="-10%"
                y="-10%"
                width="120%"
                height="125%"
              >
                <feDropShadow
                  dx="0"
                  dy="3"
                  stdDeviation="2.5"
                  floodColor="#101010"
                  floodOpacity="0.16"
                />
              </filter>
            </defs>

            <ellipse
              cx={cx}
              cy="514"
              rx={viewAngle === 'SIDE' ? 48 : isMen ? 66 : 58}
              ry="9"
              fill="#101010"
              fillOpacity="0.14"
            />

            {viewAngle === 'SIDE' ? (
              <g id="side-profile-stage">
                <g id="human-side-body">
                  {!isMen && (
                    <path
                      d="M 184 34 C 204 36, 211 64, 206 106 C 203 115, 193 116, 187 108 Z"
                      fill={`url(#${hairGradId})`}
                    />
                  )}

                  {outerwear &&
                    (outerwear.silhouette === 'pullover-hoodie' ||
                      outerwear.silhouette === 'zip-hoodie') && (
                      <path
                        d="M 186 96 C 208 94, 218 112, 212 132 L 194 126 Z"
                        fill={outerwear.visualTone.shade}
                        stroke={outerwear.visualTone.accent}
                        strokeWidth="1"
                      />
                    )}

                  <path
                    d="M 171 84 L 191 84 L 195 118 L 169 118 Z"
                    fill={`url(#${skinGradId})`}
                    stroke={skinOutline}
                    strokeWidth="0.85"
                  />

                  <path
                    d={`
                      M 169 118
                      C ${isMen ? 150 : 153} 142, ${isMen ? 152 : 151} 166, 161 196
                      C 164 214, 162 238, 159 266
                      L 204 266
                      C 208 242, 198 220, 196 196
                      C 199 168, 203 142, 194 118
                      Z
                    `}
                    fill={`url(#${skinGradId})`}
                    stroke={skinOutline}
                    strokeWidth="0.85"
                  />

                  <path
                    d="M 159 266 C 156 308, 160 350, 164 384 C 166 418, 169 452, 171 486 L 191 486 C 194 452, 198 416, 193 382 C 196 346, 205 304, 204 266 Z"
                    fill={`url(#${skinGradId})`}
                    stroke={skinOutline}
                    strokeWidth="0.85"
                  />

                  <path
                    d="M 167 118 L 193 118 C 201 144, 198 184, 198 252 L 160 252 C 161 214, 158 172, 167 118 Z"
                    fill="#28292C"
                    stroke="#161719"
                    strokeWidth="0.9"
                  />
                  <path
                    d="M 159 248 L 204 248 C 206 286, 203 316, 199 336 L 160 336 C 157 310, 157 282, 159 248 Z"
                    fill="#1D1E20"
                    stroke="#101010"
                    strokeWidth="1"
                  />

                  {renderSideSneaker(482, isMen)}

                  <g id="human-side-head">
                    <path
                      d="M 176 34 C 192 34, 200 46, 198 63 C 196 76, 190 86, 178 88 L 166 88 C 162 86, 162 81, 162 78 L 160 75 L 157 73 L 161 63 C 160 47, 165 34, 176 34 Z"
                      fill={`url(#${skinGradId})`}
                      stroke={skinOutline}
                      strokeWidth="0.9"
                    />
                    <path
                      d="M 162 56.5 Q 166 55 170 57"
                      fill="none"
                      stroke="#1E1815"
                      strokeWidth={isMen ? 1.7 : 1.3}
                      strokeLinecap="round"
                    />
                    <ellipse cx="166.5" cy="62.5" rx="2.6" ry="1.6" fill="#F6F4EF" />
                    <circle cx="165.5" cy="62.5" r="1.2" fill="#2F211B" />
                    <path
                      d="M 160.5 78.5 Q 164 79.5 165.5 78.8"
                      fill="none"
                      stroke={lipColor}
                      strokeWidth="1.6"
                      strokeLinecap="round"
                    />
                    <path
                      d="M 183 61 C 187 60, 188 73, 183 74"
                      fill={skinMid}
                      stroke={skinOutline}
                      strokeWidth="0.85"
                    />
                    {isMen ? (
                      <path
                        d="M 162 49 Q 168 44 176 47 L 182 58 L 194 64 C 201 52, 198 31, 179 29 C 166 29, 160 39, 162 49 Z"
                        fill={`url(#${hairGradId})`}
                      />
                    ) : (
                      <path
                        d="M 161 52 Q 168 43 177 48 L 179 74 C 186 78, 198 76, 200 54 C 200 35, 187 30, 175 31 C 164 32, 160 41, 161 52 Z"
                        fill={`url(#${hairGradId})`}
                      />
                    )}
                  </g>

                  <path
                    d="M 176 126 C 184 128, 187 166, 186 202 C 185 232, 181 258, 179 280 L 169 280 C 170 256, 173 226, 172 200 C 169 166, 168 134, 176 126 Z"
                    fill={`url(#${skinGradId})`}
                    stroke={skinOutline}
                    strokeWidth="0.85"
                  />
                  {renderArticulatedHand(
                    174,
                    279,
                    'left',
                    skinMid,
                    skinShadow,
                    skinOutline
                  )}
                </g>

                {bottoms && (
                  <g id="side-garment-bottoms">
                    <path
                      d={`
                        M ${156 - legW * 0.5} 248
                        L ${207 + legW * 0.5} 248
                        C ${212 + legW * 0.8} 310, ${209 + legW * 0.8} 395, ${200 + legW * 0.5} ${486 + legStack * 0.5}
                        Q 180 ${493 + legStack * 0.6} ${157 - legW * 0.6} ${488 + legStack * 0.5}
                        C ${152 - legW * 0.6} 395, ${153 - legW * 0.5} 310, ${156 - legW * 0.5} 248
                        Z
                      `}
                      fill={`url(#${bottomGradId})`}
                      stroke={bottoms.visualTone.shade}
                      strokeWidth="1.3"
                    />
                    <rect
                      x={156 - legW * 0.5}
                      y="246"
                      width={51 + legW}
                      height="14"
                      rx="2"
                      fill={bottoms.visualTone.shade}
                    />
                    {bottoms.silhouette === 'cargo' && (
                      <>
                        <rect
                          x="167"
                          y="316"
                          width="25"
                          height="46"
                          rx="2"
                          fill={bottoms.visualTone.accent}
                          stroke={bottoms.visualTone.shade}
                          strokeWidth="1.2"
                        />
                        <rect
                          x="167"
                          y="316"
                          width="25"
                          height="11"
                          rx="1"
                          fill={bottoms.visualTone.shade}
                        />
                      </>
                    )}
                  </g>
                )}

                {top && (
                  <g id="side-garment-top">
                    <path
                      d={`
                        M 164 114
                        Q 178 124 196 116
                        C ${209 + topW * 0.55} 152, ${210 + topW * 0.6} 214, ${208 + topW * 0.55} ${262 + topH}
                        Q 180 ${267 + topH} ${152 - topW * 0.45} ${262 + topH}
                        C ${150 - topW * 0.45} 212, ${151 - topW * 0.3} 152, 164 114
                        Z
                      `}
                      fill={`url(#${topGradId})`}
                      stroke={top.visualTone.shade}
                      strokeWidth="1.25"
                    />
                    {top.silhouette === 'tee' ? (
                      <path
                        d={`M 176 122 C 188 125, 191 160, 190 ${186 + topS * 0.5} L 166 ${186 + topS * 0.5} C 166 158, 167 128, 176 122 Z`}
                        fill={`url(#${topGradId})`}
                        stroke={top.visualTone.shade}
                        strokeWidth="1.2"
                      />
                    ) : (
                      <>
                        <path
                          d={`M 176 122 C 189 126, 191 170, 190 202 C 189 234, 185 260, 183 ${274 + topS * 0.6} L 164 ${274 + topS * 0.6} C 165 254, 168 224, 167 198 C 166 164, 167 132, 176 122 Z`}
                          fill={`url(#${topGradId})`}
                          stroke={top.visualTone.shade}
                          strokeWidth="1.2"
                        />
                        <rect
                          x="164"
                          y={266 + topS * 0.6}
                          width="19"
                          height="8"
                          rx="1"
                          fill={top.visualTone.shade}
                        />
                      </>
                    )}
                  </g>
                )}

                {outerwear && (
                  <g id="side-garment-outerwear" filter={`url(#${shadowFilterId})`}>
                    <path
                      d={`
                        M 162 114
                        Q 178 122 198 115
                        C ${213 + outerW * 0.6} 150, ${215 + outerW * 0.65} 214, ${212 + outerW * 0.6} ${266 + outerH}
                        Q 180 ${271 + outerH} ${149 - outerW * 0.5} ${266 + outerH}
                        C ${146 - outerW * 0.5} 210, ${147 - outerW * 0.4} 152, 162 114
                        Z
                      `}
                      fill={`url(#${outerGradId})`}
                      stroke={outerwear.visualTone.shade}
                      strokeWidth="1.35"
                    />
                    <path
                      d={`M 176 121 C 192 126, 194 170, 193 202 C 192 234, 188 260, 186 ${272 + outerS * 0.65} L 162 ${272 + outerS * 0.65} C 163 252, 166 222, 165 196 C 164 162, 165 130, 176 121 Z`}
                      fill={`url(#${outerGradId})`}
                      stroke={outerwear.visualTone.shade}
                      strokeWidth="1.3"
                    />
                    <rect
                      x="162"
                      y={263 + outerS * 0.65}
                      width="24"
                      height="9"
                      rx="1.5"
                      fill={outerwear.visualTone.shade}
                    />
                    {outerwear.silhouette !== 'overshirt' ? (
                      <rect
                        x={149 - outerW * 0.5}
                        y={253 + outerH}
                        width={63 + outerW * 1.1}
                        height="13"
                        rx="1.5"
                        fill={outerwear.visualTone.shade}
                      />
                    ) : (
                      <polygon
                        points="161,114 176,128 168,136 158,120"
                        fill={outerwear.visualTone.accent}
                      />
                    )}
                  </g>
                )}
              </g>
            ) : (
              <g id="front-layers-stage">
                <line
                  x1={cx}
                  y1="26"
                  x2={cx}
                  y2="512"
                  stroke="#101010"
                  strokeOpacity="0.06"
                  strokeDasharray="3 5"
                />

                {!isMen && (
                  <g id="women-hair-back">
                    <path
                      d={`
                        M ${cx - 22} 48
                        C ${cx - 28} 64, ${cx - 29} 90, ${cx - 25} 112
                        C ${cx - 23} 118, ${cx - 14} 119, ${cx - 9} 114
                        L ${cx + 9} 114
                        C ${cx + 14} 119, ${cx + 23} 118, ${cx + 25} 112
                        C ${cx + 29} 90, ${cx + 28} 64, ${cx + 22} 48
                        C ${cx + 17} 29, ${cx - 17} 29, ${cx - 22} 48
                        Z
                      `}
                      fill={`url(#${hairGradId})`}
                    />
                  </g>
                )}

                {outerwear &&
                  (outerwear.silhouette === 'pullover-hoodie' ||
                    outerwear.silhouette === 'zip-hoodie') && (
                    <path
                      id="outerwear-hood-back"
                      opacity={outerOpacity}
                      d={`M ${cx - neckHalf - 16} 118 C ${cx - neckHalf - 19} 95, ${cx - 14} 90, ${cx} 91 C ${cx + 14} 90, ${cx + neckHalf + 19} 95, ${cx + neckHalf + 16} 118 Z`}
                      fill={outerwear.visualTone.shade}
                      stroke={outerwear.visualTone.accent}
                      strokeWidth="0.9"
                    />
                  )}
                {outerwear && outerwear.silhouette === 'overshirt' && (
                  <path
                    id="outerwear-collar-back"
                    opacity={outerOpacity}
                    d={`M ${cx - neckHalf - 10} 112 Q ${cx} 102 ${cx + neckHalf + 10} 112 L ${cx + neckHalf + 6} 120 L ${cx - neckHalf - 6} 120 Z`}
                    fill={outerwear.visualTone.shade}
                  />
                )}

                <g id="human-model-base">
                  <path
                    d={`
                      M ${cx - neckHalf} 84
                      L ${cx + neckHalf} 84
                      L ${cx + neckHalf + 2} 104
                      Q ${cx + neckHalf + 11} 114 ${shoulderRight - 18} 119
                      L ${cx} 132
                      L ${shoulderLeft + 18} 119
                      Q ${cx - neckHalf - 11} 114 ${cx - neckHalf - 2} 104
                      Z
                    `}
                    fill={`url(#${skinGradId})`}
                    stroke={skinOutline}
                    strokeWidth="0.8"
                  />
                  <path
                    d={`M ${cx - neckHalf + 1} 88 Q ${cx} 97 ${cx + neckHalf - 1} 88 L ${cx + neckHalf} 94 Q ${cx} 101 ${cx - neckHalf} 94 Z`}
                    fill={skinShadow}
                    fillOpacity="0.42"
                  />

                  <path
                    id="human-upper-body-skin"
                    d={`
                      M ${cx} 122
                      L ${shoulderRight - 18} 119
                      C ${shoulderRight + 3} 121, ${shoulderRight + 7} 136, ${elbowRightX + 7} 200
                      C ${elbowRightX + 9} 230, ${wristRightX + 6} 258, ${wristRightX + 5} 280
                      L ${wristRightX - 7} 280
                      C ${elbowRightX - 10} 252, ${elbowRightX - 9} 224, ${elbowRightX - 9} 200
                      C ${shoulderRight - 11} 170, ${shoulderRight - 15} 154, ${shoulderRight - 17} 164
                      C ${waistRight + 4} 192, ${waistRight} 214, ${waistRight + 1} 224
                      C ${waistRight + 3} 240, ${hipRight} 254, ${hipRight} 268
                      L ${hipLeft} 268
                      C ${hipLeft} 254, ${waistLeft - 3} 240, ${waistLeft - 1} 224
                      C ${waistLeft} 214, ${waistLeft - 4} 192, ${shoulderLeft + 17} 164
                      C ${shoulderLeft + 15} 154, ${shoulderLeft + 11} 170, ${elbowLeftX + 9} 200
                      C ${elbowLeftX + 9} 224, ${elbowLeftX + 10} 252, ${wristLeftX + 7} 280
                      L ${wristLeftX - 5} 280
                      C ${wristLeftX - 6} 258, ${elbowLeftX - 9} 230, ${elbowLeftX - 7} 200
                      C ${shoulderLeft - 7} 136, ${shoulderLeft - 3} 121, ${shoulderLeft + 18} 119
                      Z
                    `}
                    fill={`url(#${skinGradId})`}
                    stroke={skinOutline}
                    strokeWidth="0.85"
                    strokeLinejoin="round"
                  />

                  {renderArticulatedHand(
                    wristLeftX,
                    279,
                    'left',
                    skinMid,
                    skinShadow,
                    skinOutline
                  )}
                  {renderArticulatedHand(
                    wristRightX,
                    279,
                    'right',
                    skinMid,
                    skinShadow,
                    skinOutline
                  )}

                  <path
                    d={`M ${cx - 4} 119 Q ${cx - 21} 123 ${shoulderLeft + 24} 121 M ${cx + 4} 119 Q ${cx + 21} 123 ${shoulderRight - 24} 121`}
                    fill="none"
                    stroke={skinShadow}
                    strokeWidth="0.9"
                    strokeOpacity="0.55"
                    strokeLinecap="round"
                  />

                  <path
                    id="human-leg-left"
                    d={`
                      M ${hipLeft} 266
                      C ${thighOuterLeft - 3} 302, ${thighOuterLeft + 3} 348, ${ankleLeftCx - 13} 386
                      C ${ankleLeftCx - 16} 416, ${ankleLeftCx - 13} 448, ${ankleLeftCx - 8} 486
                      L ${ankleLeftCx + 8} 486
                      C ${ankleLeftCx + 12} 448, ${ankleLeftCx + 14} 416, ${ankleLeftCx + 11} 386
                      C ${cx - 9} 350, ${cx - 4} 314, ${cx - 1} 288
                      L ${cx} 266
                      Z
                    `}
                    fill={`url(#${skinGradId})`}
                    stroke={skinOutline}
                    strokeWidth="0.85"
                  />
                  <path
                    id="human-leg-right"
                    d={`
                      M ${hipRight} 266
                      C ${thighOuterRight + 3} 302, ${thighOuterRight - 3} 348, ${ankleRightCx + 13} 386
                      C ${ankleRightCx + 16} 416, ${ankleRightCx + 13} 448, ${ankleRightCx + 8} 486
                      L ${ankleRightCx - 8} 486
                      C ${ankleRightCx - 12} 448, ${ankleRightCx - 14} 416, ${ankleRightCx - 11} 386
                      C ${cx + 9} 350, ${cx + 4} 314, ${cx + 1} 288
                      L ${cx} 266
                      Z
                    `}
                    fill={`url(#${skinShadowGradId})`}
                    stroke={skinOutline}
                    strokeWidth="0.85"
                  />

                  <path
                    id="studio-base-tank"
                    d={`
                      M ${cx - neckHalf - 9} 118
                      L ${cx - neckHalf - 2} 116
                      Q ${cx} 142 ${cx + neckHalf + 2} 116
                      L ${cx + neckHalf + 9} 118
                      Q ${cx + neckHalf + 11} 144 ${shoulderRight - 16} 158
                      C ${waistRight + 2} 190, ${waistRight} 214, ${waistRight + 1} 226
                      C ${waistRight + 3} 238, ${hipRight - 1} 248, ${hipRight - 1} 254
                      L ${hipLeft + 1} 254
                      C ${hipLeft + 1} 248, ${waistLeft - 3} 238, ${waistLeft - 1} 226
                      C ${waistLeft} 214, ${waistLeft - 2} 190, ${shoulderLeft + 16} 158
                      Q ${cx - neckHalf - 11} 144 ${cx - neckHalf - 9} 118
                      Z
                    `}
                    fill="#28292C"
                    stroke="#161719"
                    strokeWidth="0.9"
                  />

                  <path
                    id="studio-base-shorts"
                    d={`
                      M ${hipLeft - 1} 248
                      L ${hipRight + 1} 248
                      C ${thighOuterRight + 3} 282, ${thighOuterRight + 1} 312, ${thighOuterRight - 2} 336
                      L ${cx + 5} 338
                      L ${cx} 290
                      L ${cx - 5} 338
                      L ${thighOuterLeft + 2} 336
                      C ${thighOuterLeft - 1} 312, ${thighOuterLeft - 3} 282, ${hipLeft - 1} 248
                      Z
                    `}
                    fill="#1D1E20"
                    stroke="#101010"
                    strokeWidth="1"
                  />
                  <rect
                    x={hipLeft - 1}
                    y="246"
                    width={hipRight - hipLeft + 2}
                    height="10"
                    rx="1"
                    fill="#141517"
                  />

                  {renderSneaker(ankleLeftCx, 482, 'left', isMen)}
                  {renderSneaker(ankleRightCx, 482, 'right', isMen)}

                  <g id="human-head-face">
                    <path
                      d={`M ${cx - jawHalf + 1} 61 C ${cx - jawHalf - 4.2} 61, ${cx - jawHalf - 3.8} 75, ${cx - jawHalf + 1} 76`}
                      fill={skinMid}
                      stroke={skinOutline}
                      strokeWidth="0.85"
                    />
                    <path
                      d={`M ${cx + jawHalf - 1} 61 C ${cx + jawHalf + 4.2} 61, ${cx + jawHalf + 3.8} 75, ${cx + jawHalf - 1} 76`}
                      fill={skinShadow}
                      stroke={skinOutline}
                      strokeWidth="0.85"
                    />
                    <path
                      d={`
                        M ${cx - jawHalf} 57
                        C ${cx - jawHalf} 35, ${cx + jawHalf} 35, ${cx + jawHalf} 57
                        C ${cx + jawHalf} 73, ${cx + jawHalf * 0.72} 85, ${cx + 6} 91.5
                        Q ${cx} 94.5 ${cx - 6} 91.5
                        C ${cx - jawHalf * 0.72} 85, ${cx - jawHalf} 73, ${cx - jawHalf} 57
                        Z
                      `}
                      fill={`url(#${skinGradId})`}
                      stroke={skinOutline}
                      strokeWidth="0.9"
                    />
                    {isMen && (
                      <path
                        d={`M ${cx - jawHalf + 2} 71 C ${cx - jawHalf + 4.5} 83, ${cx - 5.5} 89, ${cx} 90.5 C ${cx + 5.5} 89, ${cx + jawHalf - 4.5} 83, ${cx + jawHalf - 2} 71`}
                        fill="none"
                        stroke="#2C221D"
                        strokeWidth="1.5"
                        strokeOpacity="0.16"
                        strokeLinecap="round"
                      />
                    )}
                    <path
                      d={
                        isMen
                          ? `M ${cx - 13.5} 57.5 Q ${cx - 8.5} 55 ${cx - 3.8} 57`
                          : `M ${cx - 13} 57 Q ${cx - 8.2} 54 ${cx - 3.8} 56.5`
                      }
                      fill="none"
                      stroke="#1E1815"
                      strokeWidth={isMen ? 1.8 : 1.35}
                      strokeLinecap="round"
                    />
                    <path
                      d={
                        isMen
                          ? `M ${cx + 3.8} 57 Q ${cx + 8.5} 55 ${cx + 13.5} 57.5`
                          : `M ${cx + 3.8} 56.5 Q ${cx + 8.2} 54 ${cx + 13} 57`
                      }
                      fill="none"
                      stroke="#1E1815"
                      strokeWidth={isMen ? 1.8 : 1.35}
                      strokeLinecap="round"
                    />
                    {[cx - 8.2, cx + 8.2].map((eyeX, idx) => (
                      <g key={eyeX} id={`human-eye-${idx}`}>
                        <path
                          d={`M ${eyeX - 3.8} 63.5 Q ${eyeX} 60.8 ${eyeX + 3.8} 63.5 Q ${eyeX} 66 ${eyeX - 3.8} 63.5 Z`}
                          fill="#F6F4EF"
                        />
                        <circle cx={eyeX} cy="63.5" r="1.9" fill="#2F211B" />
                        <circle cx={eyeX} cy="63.5" r="0.95" fill="#0F0D0C" />
                        <circle cx={eyeX - 0.6} cy="62.9" r="0.5" fill="#FFFFFF" />
                        <path
                          d={`M ${eyeX - 4} 63.5 Q ${eyeX} 60.6 ${eyeX + 4} 63.5`}
                          fill="none"
                          stroke="#181311"
                          strokeWidth={isMen ? 1.05 : 1.3}
                          strokeLinecap="round"
                        />
                      </g>
                    ))}
                    <path
                      d={`M ${cx - 1.2} 62 L ${cx - 1.8} 72.5 Q ${cx} 74.8 ${cx + 2} 72.8`}
                      fill="none"
                      stroke={skinShadow}
                      strokeWidth="0.95"
                      strokeLinecap="round"
                    />
                    <path
                      d={`M ${cx - 5.6} 81 Q ${cx - 2} 79.3 ${cx} 80.4 Q ${cx + 2} 79.3 ${cx + 5.6} 81 Q ${cx} 82.2 ${cx - 5.6} 81 Z`}
                      fill={lipColor}
                      fillOpacity="0.9"
                    />
                    <path
                      d={`M ${cx - 5} 81.2 Q ${cx} 85.2 ${cx + 5} 81.2 Q ${cx} 82.3 ${cx - 5} 81.2 Z`}
                      fill={lipColor}
                      fillOpacity="0.72"
                    />
                    {isMen ? (
                      <path
                        d={`
                          M ${cx - jawHalf} 58
                          L ${cx - jawHalf + 1} 47
                          Q ${cx - 9} 43 ${cx} 44.5
                          Q ${cx + 9} 43 ${cx + jawHalf - 1} 47
                          L ${cx + jawHalf} 58
                          C ${cx + jawHalf + 2} 43, ${cx + 17} 29, ${cx} 28.5
                          C ${cx - 17} 29, ${cx - jawHalf - 2} 43, ${cx - jawHalf} 58
                          Z
                        `}
                        fill={`url(#${hairGradId})`}
                      />
                    ) : (
                      <path
                        d={`
                          M ${cx - jawHalf - 2} 66
                          C ${cx - jawHalf - 3} 44, ${cx - 12} 31, ${cx} 31
                          C ${cx + 12} 31, ${cx + jawHalf + 3} 44, ${cx + jawHalf + 2} 66
                          C ${cx + jawHalf} 55, ${cx + 10} 45, ${cx} 42
                          C ${cx - 10} 45, ${cx - jawHalf} 55, ${cx - jawHalf - 2} 66
                          Z
                        `}
                        fill={`url(#${hairGradId})`}
                      />
                    )}
                  </g>
                </g>

                {bottoms && (
                  <g id="garment-bottoms">
                    {bottoms.silhouette === 'cargo' ? (
                      <>
                        <path
                          d={`
                            M ${hipLeft - 3 - legW * 0.25} 248
                            C ${thighOuterLeft - 8 - legW * 0.7} 298, ${thighOuterLeft - 8 - legW * 0.8} 358, ${ankleLeftCx - 20 - legW * 0.6} ${488 + legStack}
                            Q ${ankleLeftCx} ${493 + legStack} ${ankleLeftCx + 17 + legW * 0.3} ${488 + legStack}
                            C ${cx - 9} 392, ${cx - 5} 330, ${cx} 296
                            C ${cx + 5} 330, ${cx + 9} 392, ${ankleRightCx - 17 - legW * 0.3} ${488 + legStack}
                            Q ${ankleRightCx} ${493 + legStack} ${ankleRightCx + 20 + legW * 0.6} ${488 + legStack}
                            C ${thighOuterRight + 8 + legW * 0.8} 358, ${thighOuterRight + 8 + legW * 0.7} 298, ${hipRight + 3 + legW * 0.25} 248
                            Z
                          `}
                          fill={`url(#${bottomGradId})`}
                          stroke={bottoms.visualTone.shade}
                          strokeWidth="1.3"
                        />
                        <rect
                          x={hipLeft - 3 - legW * 0.25}
                          y="246"
                          width={hipRight - hipLeft + 6 + legW * 0.5}
                          height="14"
                          rx="2"
                          fill={bottoms.visualTone.shade}
                        />
                        <rect
                          x={thighOuterLeft - 12 - legW * 0.7}
                          y="318"
                          width="17"
                          height="44"
                          rx="2"
                          fill={bottoms.visualTone.accent}
                          stroke={bottoms.visualTone.shade}
                          strokeWidth="1.1"
                        />
                        <rect
                          x={thighOuterRight - 5 + legW * 0.7}
                          y="318"
                          width="17"
                          height="44"
                          rx="2"
                          fill={bottoms.visualTone.accent}
                          stroke={bottoms.visualTone.shade}
                          strokeWidth="1.1"
                        />
                      </>
                    ) : (
                      <>
                        <path
                          d={`
                            M ${hipLeft - 4 - legW * 0.25} 246
                            C ${thighOuterLeft - 11 - legW * 0.8} 302, ${thighOuterLeft - 10 - legW * 0.8} 372, ${ankleLeftCx - 21 - legW * 0.7} ${490 + legStack}
                            Q ${ankleLeftCx} ${495 + legStack} ${ankleLeftCx + 18 + legW * 0.3} ${490 + legStack}
                            C ${cx - 8} 396, ${cx - 5} 330, ${cx} 296
                            C ${cx + 5} 330, ${cx + 8} 396, ${ankleRightCx - 18 - legW * 0.3} ${490 + legStack}
                            Q ${ankleRightCx} ${495 + legStack} ${ankleRightCx + 21 + legW * 0.7} ${490 + legStack}
                            C ${thighOuterRight + 10 + legW * 0.8} 372, ${thighOuterRight + 11 + legW * 0.8} 302, ${hipRight + 4 + legW * 0.25} 246
                            Z
                          `}
                          fill={`url(#${bottomGradId})`}
                          stroke={bottoms.visualTone.shade}
                          strokeWidth="1.3"
                        />
                        <rect
                          x={hipLeft - 4 - legW * 0.25}
                          y="246"
                          width={hipRight - hipLeft + 8 + legW * 0.5}
                          height="15"
                          rx="2"
                          fill={bottoms.visualTone.shade}
                        />
                        <path
                          d={`M ${cx - 4} 254 Q ${cx - 7} 269 ${cx - 6} 282 M ${cx + 4} 254 Q ${cx + 7} 269 ${cx + 6} 282`}
                          fill="none"
                          stroke="#F1F0EA"
                          strokeWidth="1.8"
                          strokeLinecap="round"
                        />
                      </>
                    )}
                  </g>
                )}

                {top && (
                  <g id="garment-top">
                    {top.silhouette === 'tee' ? (
                      <>
                        <path
                          d={`M ${shoulderLeft + 14 - topW * 0.6} 118 C ${shoulderLeft - 4 - topW * 0.7} 122, ${shoulderLeft - 10 - topW * 0.8} 148, ${elbowLeftX - 9 - topW * 0.5} ${188 + topS * 0.6} L ${elbowLeftX + 12} ${192 + topS * 0.6} C ${shoulderLeft + 14} 170, ${shoulderLeft + 20} 152, ${shoulderLeft + 22} 140 Z`}
                          fill={`url(#${topGradId})`}
                          stroke={top.visualTone.shade}
                          strokeWidth="1.2"
                        />
                        <path
                          d={`M ${shoulderRight - 14 + topW * 0.6} 118 C ${shoulderRight + 4 + topW * 0.7} 122, ${shoulderRight + 10 + topW * 0.8} 148, ${elbowRightX + 9 + topW * 0.5} ${188 + topS * 0.6} L ${elbowRightX - 12} ${192 + topS * 0.6} C ${shoulderRight - 14} 170, ${shoulderRight - 20} 152, ${shoulderRight - 22} 140 Z`}
                          fill={`url(#${topGradId})`}
                          stroke={top.visualTone.shade}
                          strokeWidth="1.2"
                        />
                        <path
                          d={`
                            M ${cx - neckHalf - 5} 113
                            Q ${cx} 131 ${cx + neckHalf + 5} 113
                            L ${shoulderRight - 14 + topW * 0.6} 118
                            C ${shoulderRight - 12 + topW * 0.7} 148, ${waistRight + 7 + topW} 198, ${waistRight + 7 + topW} ${262 + topH}
                            Q ${cx} ${266 + topH} ${waistLeft - 7 - topW} ${262 + topH}
                            C ${waistLeft - 7 - topW} 198, ${shoulderLeft + 12 - topW * 0.7} 148, ${shoulderLeft + 14 - topW * 0.6} 118
                            Z
                          `}
                          fill={`url(#${topGradId})`}
                          stroke={top.visualTone.shade}
                          strokeWidth="1.2"
                        />
                        <path
                          d={`M ${cx - neckHalf - 5} 113 Q ${cx} 133 ${cx + neckHalf + 5} 113`}
                          fill="none"
                          stroke={top.visualTone.shade}
                          strokeWidth="3.8"
                          strokeLinecap="round"
                        />
                      </>
                    ) : (
                      <>
                        <path
                          d={`M ${shoulderLeft + 14 - topW * 0.6} 118 C ${shoulderLeft - 5 - topW * 0.8} 123, ${shoulderLeft - 11 - topW * 0.8} 148, ${elbowLeftX - 10 - topW * 0.6} 202 C ${elbowLeftX - 11 - topW * 0.5} 234, ${wristLeftX - 9} 260, ${wristLeftX - 8} ${274 + topS} L ${wristLeftX + 10} ${275 + topS} C ${elbowLeftX + 12} 246, ${elbowLeftX + 11} 220, ${elbowLeftX + 12} 200 C ${shoulderLeft + 14} 170, ${shoulderLeft + 21} 152, ${shoulderLeft + 22} 140 Z`}
                          fill={`url(#${topGradId})`}
                          stroke={top.visualTone.shade}
                          strokeWidth="1.2"
                        />
                        <path
                          d={`M ${shoulderRight - 14 + topW * 0.6} 118 C ${shoulderRight + 5 + topW * 0.8} 123, ${shoulderRight + 11 + topW * 0.8} 148, ${elbowRightX + 10 + topW * 0.6} 202 C ${elbowRightX + 11 + topW * 0.5} 234, ${wristRightX + 9} 260, ${wristRightX + 8} ${274 + topS} L ${wristRightX - 10} ${275 + topS} C ${elbowRightX - 12} 246, ${elbowRightX - 11} 220, ${elbowRightX - 12} 200 C ${shoulderRight - 14} 170, ${shoulderRight - 21} 152, ${shoulderRight - 22} 140 Z`}
                          fill={`url(#${topGradId})`}
                          stroke={top.visualTone.shade}
                          strokeWidth="1.2"
                        />
                        <path
                          d={`
                            M ${cx - neckHalf - 5} 113
                            Q ${cx} 130 ${cx + neckHalf + 5} 113
                            L ${shoulderRight - 14 + topW * 0.6} 118
                            C ${shoulderRight - 12 + topW * 0.7} 148, ${waistRight + 7 + topW} 198, ${waistRight + 7 + topW} ${262 + topH}
                            Q ${cx} ${266 + topH} ${waistLeft - 7 - topW} ${262 + topH}
                            C ${waistLeft - 7 - topW} 198, ${shoulderLeft + 12 - topW * 0.7} 148, ${shoulderLeft + 14 - topW * 0.6} 118
                            Z
                          `}
                          fill={`url(#${topGradId})`}
                          stroke={top.visualTone.shade}
                          strokeWidth="1.2"
                        />
                        <path
                          d={`M ${cx - neckHalf - 5} 113 Q ${cx} 131 ${cx + neckHalf + 5} 113`}
                          fill="none"
                          stroke={top.visualTone.shade}
                          strokeWidth="4.2"
                          strokeLinecap="round"
                        />
                      </>
                    )}
                  </g>
                )}

                {outerwear && (
                  <g
                    id="garment-outerwear"
                    opacity={outerOpacity}
                    filter={isLayersView ? undefined : `url(#${shadowFilterId})`}
                  >
                    <path
                      d={`
                        M ${shoulderLeft + 12 - outerW * 0.7} ${outerShoulderY}
                        C ${shoulderLeft - 8 - outerW * 0.9} 122, ${shoulderLeft - 14 - outerW * 0.9} 148, ${elbowLeftX - 12 - outerW * 0.7} 202
                        C ${elbowLeftX - 13 - outerW * 0.5} 234, ${wristLeftX - 11} 258, ${wristLeftX - 10} ${272 + outerS}
                        L ${wristLeftX + 12} ${273 + outerS}
                        C ${elbowLeftX + 14} 246, ${elbowLeftX + 14} 220, ${elbowLeftX + 14} 200
                        C ${shoulderLeft + 15} 172, ${shoulderLeft + 22} 152, ${shoulderLeft + 24} 142
                        Z
                      `}
                      fill={`url(#${outerGradId})`}
                      stroke={outerwear.visualTone.shade}
                      strokeWidth="1.35"
                      strokeDasharray={isLayersView ? '4 2' : undefined}
                    />
                    <path
                      d={`
                        M ${shoulderRight - 12 + outerW * 0.7} ${outerShoulderY}
                        C ${shoulderRight + 8 + outerW * 0.9} 122, ${shoulderRight + 14 + outerW * 0.9} 148, ${elbowRightX + 12 + outerW * 0.7} 202
                        C ${elbowRightX + 13 + outerW * 0.5} 234, ${wristRightX + 11} 258, ${wristRightX + 10} ${272 + outerS}
                        L ${wristRightX - 12} ${273 + outerS}
                        C ${elbowRightX - 14} 246, ${elbowRightX - 14} 220, ${elbowRightX - 14} 200
                        C ${shoulderRight - 15} 172, ${shoulderRight - 22} 152, ${shoulderRight - 24} 142
                        Z
                      `}
                      fill={`url(#${outerGradId})`}
                      stroke={outerwear.visualTone.shade}
                      strokeWidth="1.35"
                      strokeDasharray={isLayersView ? '4 2' : undefined}
                    />

                    <rect
                      x={wristLeftX - 10}
                      y={264 + outerS}
                      width="22"
                      height="9"
                      rx="1.5"
                      fill={outerwear.visualTone.shade}
                    />
                    <rect
                      x={wristRightX - 12}
                      y={264 + outerS}
                      width="22"
                      height="9"
                      rx="1.5"
                      fill={outerwear.visualTone.shade}
                    />

                    {outerwear.silhouette === 'pullover-hoodie' && (
                      <>
                        <path
                          d={`
                            M ${cx - neckHalf - 8} 113
                            Q ${cx} 126 ${cx + neckHalf + 8} 113
                            L ${shoulderRight - 12 + outerW * 0.7} ${outerShoulderY}
                            C ${shoulderRight - 10 + outerW} 148, ${waistRight + 10 + outerW} 198, ${waistRight + 10 + outerW} ${266 + outerH}
                            Q ${cx} ${270 + outerH} ${waistLeft - 10 - outerW} ${266 + outerH}
                            C ${waistLeft - 10 - outerW} 198, ${shoulderLeft + 10 - outerW} 148, ${shoulderLeft + 12 - outerW * 0.7} ${outerShoulderY}
                            Z
                          `}
                          fill={`url(#${outerGradId})`}
                          stroke={outerwear.visualTone.shade}
                          strokeWidth="1.35"
                          strokeDasharray={isLayersView ? '4 2' : undefined}
                        />
                        <path
                          d={`M ${cx - neckHalf - 11} 115 C ${cx - 10} 131, ${cx + 6} 131, ${cx + neckHalf + 11} 115 C ${cx + 8} 123, ${cx - 8} 123, ${cx - neckHalf - 11} 115 Z`}
                          fill={outerwear.visualTone.shade}
                          stroke={outerwear.visualTone.accent}
                          strokeWidth="0.85"
                        />
                        <path
                          d={`M ${cx - 28} ${208 + outerH * 0.7} L ${cx + 28} ${208 + outerH * 0.7} L ${cx + 38} ${251 + outerH} L ${cx - 38} ${251 + outerH} Z`}
                          fill={outerwear.visualTone.accent}
                          fillOpacity="0.45"
                          stroke={outerwear.visualTone.shade}
                          strokeWidth="1.15"
                        />
                        <rect
                          x={waistLeft - 10 - outerW}
                          y={253 + outerH}
                          width={waistRight - waistLeft + 20 + outerW * 2}
                          height="13"
                          rx="1.5"
                          fill={outerwear.visualTone.shade}
                        />
                      </>
                    )}

                    {outerwear.silhouette === 'zip-hoodie' && (
                      <>
                        <polygon
                          points={`${cx - neckHalf - 5},113 ${cx + neckHalf + 5},113 ${cx},152`}
                          fill={activeUnderTopTone.base}
                        />
                        <path
                          d={`M ${cx - neckHalf - 8} 113 L ${shoulderLeft + 12 - outerW * 0.7} ${outerShoulderY} C ${shoulderLeft + 10 - outerW} 148, ${waistLeft - 10 - outerW} 198, ${waistLeft - 10 - outerW} ${266 + outerH} L ${cx - 1.5} ${266 + outerH} L ${cx - 1.5} 150 Z`}
                          fill={`url(#${outerGradId})`}
                          stroke={outerwear.visualTone.shade}
                          strokeWidth="1.35"
                        />
                        <path
                          d={`M ${cx + neckHalf + 8} 113 L ${shoulderRight - 12 + outerW * 0.7} ${outerShoulderY} C ${shoulderRight - 10 + outerW} 148, ${waistRight + 10 + outerW} 198, ${waistRight + 10 + outerW} ${266 + outerH} L ${cx + 1.5} ${266 + outerH} L ${cx + 1.5} 150 Z`}
                          fill={`url(#${outerGradId})`}
                          stroke={outerwear.visualTone.shade}
                          strokeWidth="1.35"
                        />
                        <line
                          x1={cx}
                          y1="150"
                          x2={cx}
                          y2={266 + outerH}
                          stroke={outerwear.visualTone.accent}
                          strokeWidth="2.4"
                          strokeDasharray="3 1.5"
                        />
                        <rect
                          x={waistLeft - 10 - outerW}
                          y={253 + outerH}
                          width={waistRight - waistLeft + 20 + outerW * 2}
                          height="13"
                          rx="1.5"
                          fill={outerwear.visualTone.shade}
                        />
                      </>
                    )}

                    {outerwear.silhouette === 'overshirt' && (
                      <>
                        <rect
                          x={cx - 10}
                          y="114"
                          width="20"
                          height={154 + outerH}
                          fill={activeUnderTopTone.base}
                        />
                        <path
                          d={`M ${cx - neckHalf - 5} 114 L ${shoulderLeft + 12 - outerW * 0.7} ${outerShoulderY} C ${shoulderLeft + 10 - outerW} 148, ${waistLeft - 9 - outerW} 198, ${waistLeft - 9 - outerW} ${268 + outerH} L ${cx - 9} ${268 + outerH} L ${cx - 9} 116 Z`}
                          fill={`url(#${outerGradId})`}
                          stroke={outerwear.visualTone.shade}
                          strokeWidth="1.35"
                        />
                        <path
                          d={`M ${cx + neckHalf + 5} 114 L ${shoulderRight - 12 + outerW * 0.7} ${outerShoulderY} C ${shoulderRight - 10 + outerW} 148, ${waistRight + 9 + outerW} 198, ${waistRight + 9 + outerW} ${268 + outerH} L ${cx + 9} ${268 + outerH} L ${cx + 9} 116 Z`}
                          fill={`url(#${outerGradId})`}
                          stroke={outerwear.visualTone.shade}
                          strokeWidth="1.35"
                        />
                        <polygon
                          points={`${cx - neckHalf - 6},112 ${cx - 28},128 ${cx - 9},134 ${cx - 8},116`}
                          fill={outerwear.visualTone.accent}
                        />
                        <polygon
                          points={`${cx + neckHalf + 6},112 ${cx + 28},128 ${cx + 9},134 ${cx + 8},116`}
                          fill={outerwear.visualTone.accent}
                        />
                        <rect
                          x={cx - 37}
                          y="150"
                          width="22"
                          height="26"
                          rx="1"
                          fill={outerwear.visualTone.accent}
                          fillOpacity="0.65"
                          stroke={outerwear.visualTone.shade}
                          strokeWidth="1"
                        />
                        <rect
                          x={cx + 15}
                          y="150"
                          width="22"
                          height="26"
                          rx="1"
                          fill={outerwear.visualTone.accent}
                          fillOpacity="0.65"
                          stroke={outerwear.visualTone.shade}
                          strokeWidth="1"
                        />
                      </>
                    )}
                  </g>
                )}
              </g>
            )}

            {showFitLines && (
              <g id="fit-proportion-guides" aria-hidden="true">
                {activeUpperSpec && (
                  <>
                    <line
                      x1={
                        viewAngle === 'SIDE'
                          ? 196
                          : shoulderRight - 4 + Math.max(outerW, topW)
                      }
                      y1="126"
                      x2="296"
                      y2="126"
                      stroke="#101010"
                      strokeOpacity="0.55"
                      strokeWidth="0.9"
                      strokeDasharray="2 2"
                    />
                    <circle
                      cx={
                        viewAngle === 'SIDE'
                          ? 196
                          : shoulderRight - 4 + Math.max(outerW, topW)
                      }
                      cy="126"
                      r="2.2"
                      fill="#101010"
                    />
                    <text
                      x="301"
                      y="123"
                      fill="#101010"
                      fontSize="8.5"
                      fontFamily="inherit"
                      letterSpacing="0.5"
                    >
                      {(outerwear ? outerSize : topSize) ?? ''} DROP
                    </text>
                    <text
                      x="301"
                      y="134"
                      fill="#101010"
                      fillOpacity="0.68"
                      fontSize="7.6"
                      fontFamily="inherit"
                    >
                      {activeUpperSpec.fitTag}
                    </text>
                  </>
                )}

                <line
                  x1={
                    viewAngle === 'SIDE'
                      ? 208
                      : waistRight + 8 + Math.max(outerW, topW)
                  }
                  y1={activeUpperHemY}
                  x2="296"
                  y2={activeUpperHemY}
                  stroke="#101010"
                  strokeOpacity="0.55"
                  strokeWidth="0.9"
                  strokeDasharray="2 2"
                />
                <circle
                  cx={
                    viewAngle === 'SIDE'
                      ? 208
                      : waistRight + 8 + Math.max(outerW, topW)
                  }
                  cy={activeUpperHemY}
                  r="2.2"
                  fill="#101010"
                />
                <text
                  x="301"
                  y={activeUpperHemY - 2}
                  fill="#101010"
                  fontSize="8.5"
                  fontFamily="inherit"
                  letterSpacing="0.4"
                >
                  HEM LEVEL
                </text>
                <text
                  x="301"
                  y={activeUpperHemY + 9}
                  fill="#101010"
                  fillOpacity="0.68"
                  fontSize="7.5"
                  fontFamily="inherit"
                >
                  {upperHemLabel}
                </text>

                {bottomSpec && (
                  <>
                    <line
                      x1={viewAngle === 'SIDE' ? 200 : ankleRightCx + 18}
                      y1={486 + legStack * 0.5}
                      x2="296"
                      y2={486 + legStack * 0.5}
                      stroke="#101010"
                      strokeOpacity="0.55"
                      strokeWidth="0.9"
                      strokeDasharray="2 2"
                    />
                    <circle
                      cx={viewAngle === 'SIDE' ? 200 : ankleRightCx + 18}
                      cy={486 + legStack * 0.5}
                      r="2.2"
                      fill="#101010"
                    />
                    <text
                      x="301"
                      y={483 + legStack * 0.5}
                      fill="#101010"
                      fontSize="8.5"
                      fontFamily="inherit"
                      letterSpacing="0.4"
                    >
                      SHOE BREAK ({bottomSize})
                    </text>
                    <text
                      x="301"
                      y={494 + legStack * 0.5}
                      fill="#101010"
                      fillOpacity="0.68"
                      fontSize="7.5"
                      fontFamily="inherit"
                    >
                      {bottomSpec.hemPositionLabel}
                    </text>
                  </>
                )}
              </g>
            )}
          </svg>
        )}
      </div>

      {/* Custom Mix Garment Swatches Strip (only shown on PHOTO when selected mix differs from studio lookbook photo) */}
      {showRealModelPhoto && !usingWholeImage && !photoResolution.isExactMatch && (
        <div
          data-testid="custom-mix-strip"
          className="bg-[#DDDCD3] border-t border-[#101010]/12 px-3 sm:px-4 py-2.5 flex flex-wrap items-center justify-between gap-2"
        >
          <div className="flex flex-wrap items-center gap-2">
            {selectedSlotItems.map(({ slot, product, size, isSwapped }) => (
              <div
                key={slot}
                className={`flex items-center gap-1.5 pr-2 border ${
                  isSwapped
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

          <button
            type="button"
            onClick={() => setViewAngle('LAYERS')}
            className="font-body text-[10px] tracking-[0.04em] text-[#101010] underline underline-offset-4 hover:text-[#101010]/70 cursor-pointer whitespace-nowrap"
          >
            SEE LAYER FIT →
          </button>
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
