import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeFlyArcKeyframes,
  isRectMostlyInViewport,
  resolveVisibleOriginRect,
  toFlyRect,
  type FlyRect,
} from './flyToBag';

test('toFlyRect extracts numeric coordinates from DOMRect-like input', () => {
  const rect = toFlyRect({ left: 10, top: 20, width: 120, height: 150 });
  assert.deepEqual(rect, { left: 10, top: 20, width: 120, height: 150 });
});

test('isRectMostlyInViewport returns false for scrolled-off or zero-sized rects', () => {
  assert.equal(
    isRectMostlyInViewport(
      { left: 20, top: -420, width: 320, height: 400 },
      390,
      844
    ),
    false
  );
  assert.equal(
    isRectMostlyInViewport({ left: 20, top: 100, width: 0, height: 100 }, 390, 844),
    false
  );
  assert.equal(
    isRectMostlyInViewport(
      { left: 24, top: 120, width: 320, height: 400 },
      390,
      844
    ),
    true
  );
});

test('resolveVisibleOriginRect falls back to CTA button when card image is scrolled above viewport', () => {
  const offscreenImage: FlyRect = {
    left: 20,
    top: -500,
    width: 340,
    height: 440,
  };
  const buttonRect: FlyRect = {
    left: 20,
    top: 720,
    width: 350,
    height: 52,
  };

  const resolved = resolveVisibleOriginRect(offscreenImage, buttonRect, 390, 844);
  assert.deepEqual(resolved, buttonRect);

  const visibleImage: FlyRect = {
    left: 20,
    top: 90,
    width: 340,
    height: 440,
  };
  const resolvedVisible = resolveVisibleOriginRect(
    visibleImage,
    buttonRect,
    390,
    844
  );
  assert.deepEqual(resolvedVisible, visibleImage);
});

test('computeFlyArcKeyframes produces smooth parabolic keyframes ending centered on target bag button', () => {
  const sourceRect: FlyRect = { left: 100, top: 380, width: 280, height: 320 };
  const targetRect: FlyRect = { left: 1280, top: 18, width: 92, height: 36 };

  const arc = computeFlyArcKeyframes(sourceRect, targetRect);

  const halfW = arc.startWidth / 2;
  const halfH = arc.startHeight / 2;

  // Start center equals sourceRect center
  assert.equal(arc.x[0] + halfW, 240);
  assert.equal(arc.y[0] + halfH, 540);

  // End center equals targetRect center
  assert.equal(arc.x[2] + halfW, 1326);
  assert.equal(arc.y[2] + halfH, 36);

  // Midpoint arches upward relative to straight line between start & end
  const linearMidY = (540 + 36) / 2;
  assert.ok(arc.y[1] + halfH < linearMidY);

  // Scale shrinks into the target counter and ends at 0 opacity
  assert.ok(arc.scale[1] > arc.scale[0]);
  assert.ok(arc.scale[2] < 0.35);
  assert.equal(arc.opacity[3], 0);
  assert.ok(arc.durationSec >= 0.56 && arc.durationSec <= 0.76);
});

test('computeFlyArcKeyframes introduces gentle horizontal bow when flight is nearly vertical', () => {
  const sourceRect: FlyRect = { left: 260, top: 680, width: 100, height: 44 };
  const targetRect: FlyRect = { left: 270, top: 18, width: 84, height: 36 };

  const arc = computeFlyArcKeyframes(sourceRect, targetRect);
  const halfW = arc.startWidth / 2;
  const linearMidX = (310 + 312) / 2;

  assert.notEqual(arc.x[1] + halfW, linearMidX);
});
