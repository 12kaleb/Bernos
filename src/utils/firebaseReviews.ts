import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import {
  buildProductReviewId,
  buildProductReviewPayload,
  parseProductReviewDoc,
  type ProductReviewRecord,
} from './reviews';

export function subscribeToProductReviews(
  productId: string,
  onData: (reviews: ProductReviewRecord[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const reviewsQuery = query(
    collection(db, 'productReviews'),
    where('productId', '==', productId)
  );

  return onSnapshot(
    reviewsQuery,
    (snapshot) => {
      const next: ProductReviewRecord[] = [];
      for (const docSnap of snapshot.docs) {
        const parsed = parseProductReviewDoc(docSnap.id, docSnap.data());
        if (parsed) {
          next.push(parsed);
        }
      }
      onData(next);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, 'productReviews');
      } catch (wrapped) {
        onError?.(wrapped);
      }
    }
  );
}

export async function upsertProductReviewRemote(params: {
  productId: string;
  userId: string;
  displayName?: string | null;
  email?: string | null;
  rating: number;
  comment: string;
}): Promise<void> {
  const payload = buildProductReviewPayload(params);
  const reviewId = buildProductReviewId(params.productId, params.userId);
  const reviewRef = doc(db, 'productReviews', reviewId);
  const docPath = `productReviews/${reviewId}`;

  try {
    const existingSnap = await getDoc(reviewRef);
    if (existingSnap.exists()) {
      await updateDoc(reviewRef, {
        userName: payload.userName,
        rating: payload.rating,
        comment: payload.comment,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(reviewRef, {
        ...payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, docPath);
  }
}

export async function deleteProductReviewRemote(
  reviewId: string
): Promise<void> {
  const docPath = `productReviews/${reviewId}`;
  try {
    await deleteDoc(doc(db, 'productReviews', reviewId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, docPath);
  }
}
