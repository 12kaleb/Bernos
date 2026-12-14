import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocs,
  limit,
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
  parseRemoteClothDoc,
  type ClothDocumentUpdatePayload,
  type ClothDocumentWritePayload,
  type RemoteProductItem,
} from './adminCatalog';
import {
  parseRemoteStyledFitDoc,
  type RemoteFitPreset,
  type StyledFitUpdatePayload,
  type StyledFitWritePayload,
} from './styledFits';

export async function fetchRemoteClothesOnce(): Promise<RemoteProductItem[]> {
  const clothesQuery = query(
    collection(db, 'clothes'),
    where('status', '==', 'PUBLISHED'),
    limit(200)
  );
  try {
    const snapshot = await getDocs(clothesQuery);
    const parsed: RemoteProductItem[] = [];
    for (const docSnap of snapshot.docs) {
      const item = parseRemoteClothDoc(docSnap.id, docSnap.data());
      if (item) {
        parsed.push(item);
      }
    }
    parsed.sort((a, b) => (a.createdAtMs ?? 0) - (b.createdAtMs ?? 0));
    return parsed;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'clothes');
  }
}

export function subscribeToRemoteClothes(
  onData: (items: RemoteProductItem[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const clothesQuery = query(
    collection(db, 'clothes'),
    where('status', '==', 'PUBLISHED'),
    limit(200)
  );

  return onSnapshot(
    clothesQuery,
    (snapshot) => {
      const parsed: RemoteProductItem[] = [];
      for (const docSnap of snapshot.docs) {
        const item = parseRemoteClothDoc(docSnap.id, docSnap.data());
        if (item) {
          parsed.push(item);
        }
      }
      parsed.sort((a, b) => (a.createdAtMs ?? 0) - (b.createdAtMs ?? 0));
      onData(parsed);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, 'clothes');
      } catch (wrapped) {
        onError?.(wrapped);
      }
    }
  );
}

export async function checkUserAdminRecord(userId: string): Promise<boolean> {
  const docPath = `admins/${userId}`;
  try {
    const snap = await getDoc(doc(db, 'admins', userId));
    return snap.exists();
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, docPath);
  }
}

export async function createRemoteCloth(
  payload: ClothDocumentWritePayload
): Promise<void> {
  const docPath = `clothes/${payload.id}`;
  try {
    await setDoc(doc(db, 'clothes', payload.id), {
      ...payload,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, docPath);
  }
}

export async function updateRemoteCloth(
  clothId: string,
  patch: ClothDocumentUpdatePayload,
  clearSizeStock = false
): Promise<void> {
  const docPath = `clothes/${clothId}`;
  try {
    await updateDoc(doc(db, 'clothes', clothId), {
      ...patch,
      ...(clearSizeStock ? { sizeStock: deleteField() } : {}),
      ...(patch.galleryImages === undefined ? { galleryImages: deleteField() } : {}),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, docPath);
  }
}

export async function deleteRemoteCloth(clothId: string): Promise<void> {
  const docPath = `clothes/${clothId}`;
  try {
    await deleteDoc(doc(db, 'clothes', clothId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, docPath);
  }
}

export async function fetchRemoteStyledFitsOnce(): Promise<RemoteFitPreset[]> {
  const fitsQuery = query(
    collection(db, 'styledFits'),
    where('status', '==', 'PUBLISHED'),
    limit(200)
  );
  try {
    const snapshot = await getDocs(fitsQuery);
    const parsed: RemoteFitPreset[] = [];
    for (const docSnap of snapshot.docs) {
      const fit = parseRemoteStyledFitDoc(docSnap.id, docSnap.data());
      if (fit) {
        parsed.push(fit);
      }
    }
    parsed.sort((a, b) => {
      const timeDiff = (a.createdAtMs ?? 0) - (b.createdAtMs ?? 0);
      if (timeDiff !== 0) return timeDiff;
      return a.code.localeCompare(b.code);
    });
    return parsed;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'styledFits');
  }
}

export function subscribeToRemoteStyledFits(
  onData: (fits: RemoteFitPreset[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const fitsQuery = query(
    collection(db, 'styledFits'),
    where('status', '==', 'PUBLISHED'),
    limit(200)
  );

  return onSnapshot(
    fitsQuery,
    (snapshot) => {
      const parsed: RemoteFitPreset[] = [];
      for (const docSnap of snapshot.docs) {
        const fit = parseRemoteStyledFitDoc(docSnap.id, docSnap.data());
        if (fit) {
          parsed.push(fit);
        }
      }
      parsed.sort((a, b) => {
        const timeDiff = (a.createdAtMs ?? 0) - (b.createdAtMs ?? 0);
        if (timeDiff !== 0) return timeDiff;
        return a.code.localeCompare(b.code);
      });
      onData(parsed);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, 'styledFits');
      } catch (wrapped) {
        onError?.(wrapped);
      }
    }
  );
}

export async function createRemoteStyledFit(
  payload: StyledFitWritePayload
): Promise<void> {
  const docPath = `styledFits/${payload.id}`;
  try {
    await setDoc(doc(db, 'styledFits', payload.id), {
      ...payload,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, docPath);
  }
}

export async function updateRemoteStyledFit(
  fitId: string,
  patch: StyledFitUpdatePayload,
  clearImage = false
): Promise<void> {
  const docPath = `styledFits/${fitId}`;
  try {
    await updateDoc(doc(db, 'styledFits', fitId), {
      ...patch,
      ...(clearImage ? { image: deleteField() } : {}),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, docPath);
  }
}

export async function deleteRemoteStyledFit(fitId: string): Promise<void> {
  const docPath = `styledFits/${fitId}`;
  try {
    await deleteDoc(doc(db, 'styledFits', fitId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, docPath);
  }
}
