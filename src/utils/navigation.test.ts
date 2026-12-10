import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatStatementBanner,
  getActiveSectionId,
  getCardRevealDelay,
  getSequentialScrollRange,
  normalizeTargetId,
  scrollToSection,
  shouldCloseMenuOnScroll,
} from './navigation';
import {
  BEST_SELLERS_SECTION,
  DROP_SECTION,
  STATEMENT_BANNER_PARTS,
} from '../data/collection';

test('normalizeTargetId strips relative path and hash prefixes', () => {
  assert.equal(normalizeTargetId('./#drop'), 'drop');
  assert.equal(normalizeTargetId('#story'), 'story');
  assert.equal(normalizeTargetId('contact'), 'contact');
  assert.equal(normalizeTargetId(''), '');
});

test('formatStatementBanner joins phrases with slash separators', () => {
  const formatted = formatStatementBanner(STATEMENT_BANNER_PARTS);
  assert.equal(
    formatted,
    'OWN YOUR SPACE.     /     MAKE YOUR NOISE.     /     BERNOS WORLDWIDE.'
  );
});

test('collection drop includes exactly 3 products in Drop 001', () => {
  assert.equal(DROP_SECTION.products.length, 3);
  assert.deepEqual(
    DROP_SECTION.products.map((p) => p.name),
    ['SIGNATURE HOODIE', 'EVERYDAY TEE', 'UTILITY CARGO']
  );
});

test('best sellers section includes 5 unique products', () => {
  assert.equal(BEST_SELLERS_SECTION.products.length, 5);
  const uniqueIds = new Set(BEST_SELLERS_SECTION.products.map((p) => p.id));
  assert.equal(uniqueIds.size, 5);
});

test('getCardRevealDelay staggers one-by-one within rows and resets on single column', () => {
  // 5-column desktop row: sequential 0..4
  assert.deepEqual(
    [0, 1, 2, 3, 4].map((i) => getCardRevealDelay(i, 5, 0.14, 0.28)),
    [0.14, 0.42, 0.7, 0.98, 1.26]
  );

  // 2-column tablet row: alternates 0, 1
  assert.deepEqual(
    [0, 1, 2, 3, 4].map((i) => getCardRevealDelay(i, 2, 0.14, 0.28)),
    [0.14, 0.42, 0.14, 0.42, 0.14]
  );

  // 1-column mobile stack: immediate reveal per card on scroll
  assert.deepEqual(
    [0, 1, 2].map((i) => getCardRevealDelay(i, 1, 0.14, 0.28)),
    [0.14, 0.14, 0.14]
  );
});

test('getSequentialScrollRange produces progressive left-to-right windows', () => {
  assert.deepEqual(getSequentialScrollRange(0, 3), [0, 0.08]);
  const r1 = getSequentialScrollRange(1, 3);
  const r2 = getSequentialScrollRange(2, 3);
  assert.ok(r1[0] < r1[1]);
  assert.ok(r1[1] < r2[0]);
  assert.ok(r2[1] <= 0.96);

  const b4 = getSequentialScrollRange(4, 5);
  const b3 = getSequentialScrollRange(3, 5);
  assert.ok(b3[1] < b4[0]);
  assert.ok(b4[1] <= 0.96);
});

test('getActiveSectionId resolves active section based on scroll position', () => {
  const offsets = [
    { id: 'drop' as const, top: 804 },
    { id: 'fit-builder' as const, top: 1200 },
    { id: 'story' as const, top: 1541 },
  ];
  assert.equal(getActiveSectionId(0, offsets), 'top');
  assert.equal(getActiveSectionId(500, offsets), 'top');
  assert.equal(getActiveSectionId(620, offsets), 'drop');
  assert.equal(getActiveSectionId(1050, offsets), 'fit-builder');
  assert.equal(getActiveSectionId(1350, offsets), 'story');
});

test('scrollToSection resolves target element and scrolls smoothly', () => {
  let scrolledWith: ScrollIntoViewOptions | undefined;
  const mockDoc = {
    getElementById(id: string) {
      if (id === 'drop') {
        return {
          scrollIntoView(opts: ScrollIntoViewOptions) {
            scrolledWith = opts;
          },
        };
      }
      return null;
    },
  } as unknown as Document;

  assert.equal(scrollToSection('./#drop', mockDoc), true);
  assert.deepEqual(scrolledWith, { behavior: 'smooth', block: 'start' });
  assert.equal(scrollToSection('#missing', mockDoc), false);
});

test('shouldCloseMenuOnScroll closes once vertical scroll exceeds threshold', () => {
  assert.equal(shouldCloseMenuOnScroll(120, 120), false);
  assert.equal(shouldCloseMenuOnScroll(120, 125), false);
  assert.equal(shouldCloseMenuOnScroll(120, 130), true);
  assert.equal(shouldCloseMenuOnScroll(120, 110), true);
});

