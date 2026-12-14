export type FlyTargetScope = 'navbar' | 'explore' | 'product';

export interface FlyRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface FlyOriginPayload {
  imageSrc: string;
  alt: string;
  badgeText?: string;
  sourceRect: FlyRect;
  preferredTarget?: FlyTargetScope;
}

export interface FlyArcKeyframes {
  startWidth: number;
  startHeight: number;
  x: [number, number, number];
  y: [number, number, number];
  scale: [number, number, number];
  rotate: [number, number, number];
  opacity: [number, number, number, number];
  times: [number, number, number];
  opacityTimes: [number, number, number, number];
  durationSec: number;
}

export function toFlyRect(
  rect: Pick<DOMRectReadOnly, 'left' | 'top' | 'width' | 'height'>
): FlyRect {
  return {
    left: rect.left,
    top: rect.top,
    width: rect.width,
    height: rect.height,
  };
}

export function isValidFlyRect(rect: FlyRect | null | undefined): rect is FlyRect {
  return Boolean(
    rect &&
      Number.isFinite(rect.left) &&
      Number.isFinite(rect.top) &&
      Number.isFinite(rect.width) &&
      Number.isFinite(rect.height) &&
      rect.width > 0 &&
      rect.height > 0
  );
}

export function isRectMostlyInViewport(
  rect: FlyRect | null | undefined,
  viewportWidth: number,
  viewportHeight: number
): boolean {
  if (!isValidFlyRect(rect)) return false;
  if (viewportWidth <= 0 || viewportHeight <= 0) return false;

  const overlapX = Math.max(
    0,
    Math.min(rect.left + rect.width, viewportWidth) - Math.max(rect.left, 0)
  );
  const overlapY = Math.max(
    0,
    Math.min(rect.top + rect.height, viewportHeight) - Math.max(rect.top, 0)
  );

  const visibleRatioX = overlapX / rect.width;
  const visibleRatioY = overlapY / rect.height;

  return visibleRatioX >= 0.35 && visibleRatioY >= 0.3 && overlapY >= 48;
}

export function resolveVisibleOriginRect(
  preferredRect: FlyRect | null | undefined,
  fallbackRect: FlyRect | null | undefined,
  viewportWidth: number,
  viewportHeight: number
): FlyRect | null {
  if (
    preferredRect &&
    isRectMostlyInViewport(preferredRect, viewportWidth, viewportHeight)
  ) {
    return preferredRect;
  }
  if (isValidFlyRect(fallbackRect)) {
    return fallbackRect;
  }
  if (isValidFlyRect(preferredRect)) {
    return preferredRect;
  }
  return null;
}

export function computeFlyArcKeyframes(
  sourceRect: FlyRect,
  targetRect: FlyRect,
  options?: { startWidth?: number; startHeight?: number }
): FlyArcKeyframes {
  const startWidth = options?.startWidth ?? 64;
  const startHeight = options?.startHeight ?? 76;

  const sx = sourceRect.left + sourceRect.width / 2;
  const sy = sourceRect.top + sourceRect.height / 2;
  const tx = targetRect.left + targetRect.width / 2;
  const ty = targetRect.top + targetRect.height / 2;

  const dx = tx - sx;
  const dy = ty - sy;
  const distance = Math.hypot(dx, dy);

  const lift = Math.min(112, Math.max(36, distance * 0.22));
  const horizontalBow =
    Math.abs(dx) < 90
      ? (dx >= 0 ? -1 : 1) * Math.min(48, Math.max(20, distance * 0.12))
      : 0;

  const midX = (sx + tx) / 2 + horizontalBow;
  const rawMidY = (sy + ty) / 2 - lift;
  const minSafeMidCenterY = startHeight * 0.35 + 10;
  const midY = Math.max(minSafeMidCenterY, rawMidY);

  const halfW = startWidth / 2;
  const halfH = startHeight / 2;
  const durationSec = Number(
    Math.max(0.56, Math.min(0.76, 0.46 + distance / 2400)).toFixed(3)
  );

  const tiltDeg = dx >= 0 ? 5 : -5;

  return {
    startWidth,
    startHeight,
    x: [sx - halfW, midX - halfW, tx - halfW],
    y: [sy - halfH, midY - halfH, ty - halfH],
    scale: [0.92, 1.06, 0.24],
    rotate: [0, tiltDeg, 0],
    opacity: [0.98, 1, 1, 0],
    times: [0, 0.46, 1],
    opacityTimes: [0, 0.12, 0.88, 1],
    durationSec,
  };
}

export function findVisibleBagTargetElement(
  preferredTarget?: FlyTargetScope,
  doc: Document | null = typeof document !== 'undefined' ? document : null
): HTMLElement | null {
  if (!doc) return null;

  const orderedScopes: FlyTargetScope[] =
    preferredTarget === 'explore'
      ? ['explore', 'navbar']
      : preferredTarget === 'product'
        ? ['product', 'explore', 'navbar']
        : ['product', 'explore', 'navbar'];

  for (const scope of orderedScopes) {
    const candidates = doc.querySelectorAll<HTMLElement>(
      `[data-bag-target="${scope}"]`
    );
    for (const el of candidates) {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        return el;
      }
    }
  }
  return null;
}
