export const REVIEW_COMMENT_MIN = 3;
export const REVIEW_COMMENT_MAX = 300;
export const REVIEW_USERNAME_MAX = 60;

export interface ProductReviewRecord {
  id: string;
  productId: string;
  userId: string;
  userName: string;
  isStaff?: boolean;
  rating: number;
  comment: string;
  createdAtMs?: number;
  updatedAtMs?: number;
}

export interface ProductReviewFormInput {
  rating: number;
  comment: string;
}

export interface ProductReviewFormErrors {
  rating?: string;
  comment?: string;
}

export interface ProductReviewWritePayload {
  id: string;
  productId: string;
  userId: string;
  userName: string;
  rating: number;
  comment: string;
}

export interface ProductReviewSummary {
  count: number;
  averageRating: number;
  formattedAverage: string;
  breakdown: Record<1 | 2 | 3 | 4 | 5, number>;
}

const VALID_DOC_ID_PATTERN = /^[a-zA-Z0-9_-]{1,128}$/;

export function buildProductReviewId(productId: string, userId: string): string {
  const safeProduct = productId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 62);
  const safeUser = userId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 62);
  return `${safeProduct}__${safeUser}`.slice(0, 128);
}

function normalizeReviewerDisplayText(value: string): string {
  return value
    .normalize('NFKC')
    .replace(/[\u0000-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function sanitizeReviewerName(
  displayName?: string | null,
  email?: string | null
): string {
  const rawName = displayName ? normalizeReviewerDisplayText(displayName) : '';
  if (rawName && rawName.length >= 1) {
    return rawName.slice(0, REVIEW_USERNAME_MAX);
  }
  const emailLocalRaw = email?.split('@')[0];
  const emailLocal = emailLocalRaw ? normalizeReviewerDisplayText(emailLocalRaw) : '';
  if (emailLocal && emailLocal.length >= 1) {
    return emailLocal.slice(0, REVIEW_USERNAME_MAX);
  }
  return 'Bernos Member';
}

export function validateReviewInput(input: ProductReviewFormInput): {
  isValid: boolean;
  errors: ProductReviewFormErrors;
} {
  const errors: ProductReviewFormErrors = {};
  const rating = Number(input.rating);
  const comment = input.comment.trim();

  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    errors.rating = 'Select a star rating from 1 to 5.';
  }

  if (comment.length < REVIEW_COMMENT_MIN) {
    errors.comment = `Enter at least ${REVIEW_COMMENT_MIN} characters for your review.`;
  } else if (comment.length > REVIEW_COMMENT_MAX) {
    errors.comment = `Keep review comments under ${REVIEW_COMMENT_MAX} characters.`;
  }

  return {
    isValid: Object.keys(errors).length === 0,
    errors,
  };
}

export function buildProductReviewPayload(params: {
  productId: string;
  userId: string;
  displayName?: string | null;
  email?: string | null;
  rating: number;
  comment: string;
}): ProductReviewWritePayload {
  const safeRating = Math.min(5, Math.max(1, Math.round(params.rating)));
  const safeComment = params.comment.trim().slice(0, REVIEW_COMMENT_MAX);
  const userName = sanitizeReviewerName(params.displayName, params.email);
  const id = buildProductReviewId(params.productId, params.userId);

  return {
    id,
    productId: params.productId,
    userId: params.userId,
    userName,
    rating: safeRating,
    comment: safeComment,
  };
}

export function parseProductReviewDoc(
  docId: string,
  data: Record<string, unknown>
): ProductReviewRecord | null {
  const productId = typeof data.productId === 'string' ? data.productId : '';
  const userId = typeof data.userId === 'string' ? data.userId : '';
  const userName =
    typeof data.userName === 'string'
      ? normalizeReviewerDisplayText(data.userName)
      : '';
  const comment = typeof data.comment === 'string' ? data.comment.trim() : '';
  const rating =
    typeof data.rating === 'number' && Number.isInteger(data.rating)
      ? data.rating
      : 0;

  if (
    !VALID_DOC_ID_PATTERN.test(productId) ||
    !VALID_DOC_ID_PATTERN.test(userId) ||
    userName.length < 1 ||
    userName.length > REVIEW_USERNAME_MAX ||
    rating < 1 ||
    rating > 5 ||
    comment.length < REVIEW_COMMENT_MIN ||
    comment.length > REVIEW_COMMENT_MAX
  ) {
    return null;
  }

  const createdAtRaw = data.createdAt as { toMillis?: () => number } | undefined;
  const updatedAtRaw = data.updatedAt as { toMillis?: () => number } | undefined;
  const createdAtMs =
    typeof data.createdAtMs === 'number' && Number.isFinite(data.createdAtMs)
      ? data.createdAtMs
      : createdAtRaw && typeof createdAtRaw.toMillis === 'function'
        ? createdAtRaw.toMillis()
        : undefined;
  const updatedAtMs =
    typeof data.updatedAtMs === 'number' && Number.isFinite(data.updatedAtMs)
      ? data.updatedAtMs
      : updatedAtRaw && typeof updatedAtRaw.toMillis === 'function'
        ? updatedAtRaw.toMillis()
        : undefined;
  const isStaff =
    typeof data.isStaff === 'boolean'
      ? data.isStaff
      : typeof data.is_staff === 'boolean'
        ? data.is_staff
        : undefined;

  return {
    id: typeof data.id === 'string' && data.id ? data.id : docId,
    productId,
    userId,
    userName,
    ...(isStaff !== undefined ? { isStaff } : {}),
    rating,
    comment,
    createdAtMs,
    updatedAtMs,
  };
}

export function summarizeProductReviews(
  reviews: ProductReviewRecord[]
): ProductReviewSummary {
  const breakdown: Record<1 | 2 | 3 | 4 | 5, number> = {
    1: 0,
    2: 0,
    3: 0,
    4: 0,
    5: 0,
  };

  if (reviews.length === 0) {
    return {
      count: 0,
      averageRating: 0,
      formattedAverage: '0.0',
      breakdown,
    };
  }

  let total = 0;
  for (const review of reviews) {
    const clamped = Math.min(5, Math.max(1, Math.round(review.rating))) as
      | 1
      | 2
      | 3
      | 4
      | 5;
    breakdown[clamped] += 1;
    total += clamped;
  }

  const avg = total / reviews.length;
  return {
    count: reviews.length,
    averageRating: Math.round(avg * 10) / 10,
    formattedAverage: avg.toFixed(1),
    breakdown,
  };
}

export function sortReviewsForDisplay(
  reviews: ProductReviewRecord[],
  currentUserId?: string | null
): ProductReviewRecord[] {
  return [...reviews].sort((a, b) => {
    if (currentUserId) {
      if (a.userId === currentUserId && b.userId !== currentUserId) return -1;
      if (b.userId === currentUserId && a.userId !== currentUserId) return 1;
    }
    return (b.updatedAtMs ?? b.createdAtMs ?? 0) - (a.updatedAtMs ?? a.createdAtMs ?? 0);
  });
}

export function formatShortTimestamp(timestampMs?: number): string {
  if (!timestampMs || !Number.isFinite(timestampMs)) return 'JUST NOW';
  try {
    return new Date(timestampMs)
      .toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      })
      .toUpperCase();
  } catch {
    return 'RECENT';
  }
}
