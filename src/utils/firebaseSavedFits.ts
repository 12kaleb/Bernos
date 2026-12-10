import type { User } from 'firebase/auth';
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
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import type { ModelGender, ProductItem } from '../data/collection';
import { db, handleFirestoreError, OperationType } from '../firebase';
import type { FitSelectionMap } from './catalog';
import {
  deriveSavedFitName,
  getFitSelectionSignature,
  MAX_SAVED_FITS,
  sanitizeFitSelections,
  type SavedFitEntry,
} from './savedFits';

function buildSafeDisplayName(user: User): string {
  const raw =
    user.displayName?.trim() ||
    user.email?.split('@')[0]?.trim() ||
    user.phoneNumber?.trim() ||
    'Bernos Member';
  return raw.slice(0, 80);
}

function buildSafeEmail(user: User): string {
  const raw =
    user.email?.trim() ||
    (user.phoneNumber ? `${user.uid.slice(0, 10)}@phone.bernos.studio` : 'member@bernos.studio');
  return raw.slice(0, 120);
}

function sanitizeFitDocId(rawId: string): string {
  const cleaned = rawId.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 128);
  return cleaned || `saved-fit-${Date.now()}`;
}

export async function ensureUserProfile(user: User): Promise<void> {
  const profilePath = `users/${user.uid}`;
  const profileRef = doc(db, 'users', user.uid);
  const displayName = buildSafeDisplayName(user);
  const email = buildSafeEmail(user);
  const photoURL = user.photoURL?.trim()
    ? user.photoURL.trim().slice(0, 500)
    : undefined;

  try {
    const snap = await getDoc(profileRef);
    if (!snap.exists()) {
      await setDoc(profileRef, {
        uid: user.uid,
        displayName,
        email,
        ...(photoURL ? { photoURL } : {}),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return;
    }

    const existingData = snap.data();
    const needsUpdate =
      existingData.displayName !== displayName ||
      existingData.email !== email ||
      (photoURL ? existingData.photoURL !== photoURL : false);

    if (needsUpdate) {
      await updateDoc(profileRef, {
        displayName,
        email,
        ...(photoURL ? { photoURL } : {}),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, profilePath);
  }
}

export function subscribeToRemoteSavedFits(
  userId: string,
  products: ProductItem[],
  onData: (fits: SavedFitEntry[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const colPath = `users/${userId}/savedFits`;
  const fitsQuery = query(
    collection(db, 'users', userId, 'savedFits'),
    where('ownerId', '==', userId)
  );

  return onSnapshot(
    fitsQuery,
    (snapshot) => {
      const parsed: SavedFitEntry[] = [];
      for (const docSnap of snapshot.docs) {
        const data = docSnap.data();
        const gender =
          data.gender === 'MEN' || data.gender === 'WOMEN' ? data.gender : null;
        if (!gender) continue;

        const cleanedSelections = sanitizeFitSelections(
          data.selections,
          products
        );
        if (Object.keys(cleanedSelections).length === 0) continue;

        const name =
          typeof data.name === 'string' && data.name.trim()
            ? data.name.trim().slice(0, 60)
            : deriveSavedFitName(cleanedSelections, products);

        const savedAt =
          typeof data.savedAt === 'number' && Number.isFinite(data.savedAt)
            ? data.savedAt
            : Date.now();

        parsed.push({
          id: docSnap.id,
          name,
          gender,
          selections: cleanedSelections,
          savedAt,
        });
      }

      parsed.sort((a, b) => b.savedAt - a.savedAt);
      onData(parsed.slice(0, MAX_SAVED_FITS));
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, colPath);
      } catch (wrapped) {
        onError?.(wrapped);
      }
    }
  );
}

export async function upsertRemoteSavedFit(
  userId: string,
  params: {
    gender: ModelGender;
    selections: FitSelectionMap;
    products: ProductItem[];
    existingFits: SavedFitEntry[];
    customName?: string;
  }
): Promise<void> {
  const cleanedSelections = sanitizeFitSelections(
    params.selections,
    params.products
  );
  if (Object.keys(cleanedSelections).length === 0) return;

  const signature = getFitSelectionSignature(params.gender, cleanedSelections).slice(
    0,
    160
  );
  const existingMatch = params.existingFits.find(
    (entry) =>
      getFitSelectionSignature(entry.gender, entry.selections) === signature
  );

  const now = Date.now();
  const resolvedName =
    params.customName && params.customName.trim()
      ? params.customName.trim().slice(0, 60)
      : deriveSavedFitName(cleanedSelections, params.products).slice(0, 60);

  if (existingMatch) {
    const docId = sanitizeFitDocId(existingMatch.id);
    const docPath = `users/${userId}/savedFits/${docId}`;
    try {
      await updateDoc(doc(db, 'users', userId, 'savedFits', docId), {
        name:
          params.customName && params.customName.trim()
            ? resolvedName
            : existingMatch.name,
        gender: params.gender,
        signature,
        selections: cleanedSelections,
        savedAt: now,
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, docPath);
    }
    return;
  }

  const docId = sanitizeFitDocId(
    `saved-fit-${now}-${Math.random().toString(36).slice(2, 6)}`
  );
  const docPath = `users/${userId}/savedFits/${docId}`;
  try {
    await setDoc(doc(db, 'users', userId, 'savedFits', docId), {
      id: docId,
      ownerId: userId,
      name: resolvedName,
      gender: params.gender,
      signature,
      selections: cleanedSelections,
      savedAt: now,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, docPath);
  }
}

export async function syncLocalFitsToRemote(
  userId: string,
  localFits: SavedFitEntry[],
  products: ProductItem[]
): Promise<void> {
  if (localFits.length === 0) return;
  const colPath = `users/${userId}/savedFits`;
  const batch = writeBatch(db);
  let writeCount = 0;

  for (const entry of localFits.slice(0, MAX_SAVED_FITS)) {
    const cleanedSelections = sanitizeFitSelections(entry.selections, products);
    if (Object.keys(cleanedSelections).length === 0) continue;

    const docId = sanitizeFitDocId(entry.id);
    const signature = getFitSelectionSignature(
      entry.gender,
      cleanedSelections
    ).slice(0, 160);
    const name =
      entry.name.trim().slice(0, 60) ||
      deriveSavedFitName(cleanedSelections, products).slice(0, 60);

    batch.set(doc(db, 'users', userId, 'savedFits', docId), {
      id: docId,
      ownerId: userId,
      name,
      gender: entry.gender,
      signature,
      selections: cleanedSelections,
      savedAt: entry.savedAt,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    writeCount += 1;
  }

  if (writeCount === 0) return;

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, colPath);
  }
}

export async function deleteRemoteSavedFit(
  userId: string,
  fitId: string
): Promise<void> {
  const safeId = sanitizeFitDocId(fitId);
  const docPath = `users/${userId}/savedFits/${safeId}`;
  try {
    await deleteDoc(doc(db, 'users', userId, 'savedFits', safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, docPath);
  }
}

export async function clearRemoteSavedFits(
  userId: string,
  fits: SavedFitEntry[]
): Promise<void> {
  if (fits.length === 0) return;
  const colPath = `users/${userId}/savedFits`;
  const batch = writeBatch(db);
  for (const entry of fits) {
    const safeId = sanitizeFitDocId(entry.id);
    batch.delete(doc(db, 'users', userId, 'savedFits', safeId));
  }
  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, colPath);
  }
}
