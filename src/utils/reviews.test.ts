import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildProductReviewId,
  buildProductReviewPayload,
  parseProductReviewDoc,
  sanitizeReviewerName,
  sortReviewsForDisplay,
  summarizeProductReviews,
  validateReviewInput,
  type ProductReviewRecord,
} from './reviews';

test('buildProductReviewId constructs deterministic valid Firestore IDs', () => {
  const id = buildProductReviewId('signature-hoodie', 'uid_123ABC');
  assert.equal(id, 'signature-hoodie__uid_123ABC');
  assert.match(id, /^[a-zA-Z0-9_-]{1,128}$/);
});

test('sanitizeReviewerName strips email domain and clamps length without leaking PII', () => {
  assert.equal(sanitizeReviewerName('Alex Mercer', 'alex@example.com'), 'Alex Mercer');
  assert.equal(sanitizeReviewerName('', 'kalebteshome94@gmail.com'), 'kalebteshome94');
  assert.equal(sanitizeReviewerName(null, null), 'Bernos Member');
});

test('validateReviewInput checks integer 1-5 rating and bounded comment length', () => {
  assert.equal(
    validateReviewInput({ rating: 5, comment: 'Heavyweight fleece holds structure.' }).isValid,
    true
  );

  const badRating = validateReviewInput({ rating: 6, comment: 'Great hoodie' });
  assert.equal(badRating.isValid, false);
  assert.ok(badRating.errors.rating);

  const shortComment = validateReviewInput({ rating: 4, comment: 'ok' });
  assert.equal(shortComment.isValid, false);
  assert.ok(shortComment.errors.comment);

  const longComment = validateReviewInput({ rating: 5, comment: 'x'.repeat(301) });
  assert.equal(longComment.isValid, false);
  assert.ok(longComment.errors.comment);
});

test('buildProductReviewPayload formats fields cleanly matching ProductReview schema', () => {
  const payload = buildProductReviewPayload({
    productId: 'signature-hoodie',
    userId: 'uid-99',
    displayName: 'Maya Lin',
    email: 'maya@example.com',
    rating: 4,
    comment: '  Boxy drape fits great over tees.  ',
  });

  assert.equal(payload.id, 'signature-hoodie__uid-99');
  assert.equal(payload.userName, 'Maya Lin');
  assert.equal(payload.rating, 4);
  assert.equal(payload.comment, 'Boxy drape fits great over tees.');
});

test('parseProductReviewDoc validates Firestore documents and rejects invalid ratings/comments', () => {
  const parsed = parseProductReviewDoc('signature-hoodie__u1', {
    id: 'signature-hoodie__u1',
    productId: 'signature-hoodie',
    userId: 'u1',
    userName: 'Sam',
    rating: 5,
    comment: 'Best 480 GSM hoodie in the rotation.',
  });
  assert.ok(parsed);
  assert.equal(parsed.rating, 5);

  assert.equal(
    parseProductReviewDoc('bad', {
      productId: 'signature-hoodie',
      userId: 'u1',
      userName: 'Sam',
      rating: 0,
      comment: 'Broken rating',
    }),
    null
  );
});

test('summarizeProductReviews and sortReviewsForDisplay compute average, breakdown, and pin own review first', () => {
  const reviews: ProductReviewRecord[] = [
    {
      id: 'p1__u2',
      productId: 'p1',
      userId: 'u2',
      userName: 'Jordan',
      rating: 4,
      comment: 'Solid weight.',
      createdAtMs: 2000,
    },
    {
      id: 'p1__u1',
      productId: 'p1',
      userId: 'u1',
      userName: 'Alex',
      rating: 5,
      comment: 'Perfect cropped hem.',
      createdAtMs: 1000,
    },
  ];

  const summary = summarizeProductReviews(reviews);
  assert.equal(summary.count, 2);
  assert.equal(summary.averageRating, 4.5);
  assert.equal(summary.formattedAverage, '4.5');
  assert.equal(summary.breakdown[5], 1);
  assert.equal(summary.breakdown[4], 1);

  const sorted = sortReviewsForDisplay(reviews, 'u1');
  assert.equal(sorted[0]?.userId, 'u1');
});
