import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type DocumentReference,
  type Unsubscribe,
} from 'firebase/firestore';
import type { ProductItem } from '../data/collection';
import { db, handleFirestoreError, OperationType } from '../firebase';
import {
  isAdminEmail,
  sanitizeSizeStockMap,
  sumSizeStockMap,
} from './adminCatalog';
import {
  buildProductSaleDeltas,
  emailToMemberKey,
  generateVerificationCode,
  normalizeBranchId,
  normalizeVerificationCode,
  parseOrderRecordDoc,
  parseProductStatsDoc,
  parseTeamMemberDoc,
  type OrderLineItemPayload,
  type OrderRecordSummary,
  type OrderStatus,
  type ProductSaleDelta,
  type ProductStatsRecord,
  type TeamMemberRecord,
  type TeamMemberRole,
  type TeamMemberStatus,
  type TeamMemberWritePayload,
} from './adminOperations';
import type {
  DetailedBagItem,
  FulfillmentType,
  PaymentMethod,
  PaymentStatus,
} from './catalog';
import {
  parseCustomerStatsDoc,
  parseExclusiveWaitlistDoc,
  type CustomerStatsRecord,
  type ExclusiveWaitlistEntry,
  type TopCustomerEvaluation,
  type WaitlistPreferredCategory,
  type WaitlistStatus,
} from './exclusiveWaitlist';
import type { LngLatPoint } from './mapboxDelivery';

export async function checkOwnTeamMembership(
  email: string
): Promise<TeamMemberRecord | null> {
  const memberId = emailToMemberKey(email);
  const docPath = `teamMembers/${memberId}`;
  try {
    const snap = await getDoc(doc(db, 'teamMembers', memberId));
    if (!snap.exists()) return null;
    const parsed = parseTeamMemberDoc(snap.id, snap.data());
    if (!parsed) return null;
    if (parsed.email !== email.trim().toLowerCase()) return null;
    return parsed;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, docPath);
  }
}

export function subscribeToTeamRoster(
  params: { userEmail: string; userUid: string; branchId?: string; isRootAdmin?: boolean },
  onData: (members: TeamMemberRecord[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const isRoot =
    typeof params.isRootAdmin === 'boolean'
      ? params.isRootAdmin
      : isAdminEmail(params.userEmail);
  const effectiveBranchId = normalizeBranchId(params.branchId);
  const rosterQuery = isRoot
    ? collection(db, 'teamMembers')
    : query(
        collection(db, 'teamMembers'),
        where('branchId', '==', effectiveBranchId)
      );

  return onSnapshot(
    rosterQuery,
    (snapshot) => {
      const members: TeamMemberRecord[] = [];
      for (const docSnap of snapshot.docs) {
        const parsed = parseTeamMemberDoc(docSnap.id, docSnap.data());
        if (parsed) {
          members.push(parsed);
        }
      }
      members.sort((a, b) => (b.createdAtMs ?? 0) - (a.createdAtMs ?? 0));
      onData(members);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, 'teamMembers');
      } catch (wrapped) {
        onError?.(wrapped);
      }
    }
  );
}

export async function upsertTeamMemberRemote(
  payload: TeamMemberWritePayload
): Promise<void> {
  const docPath = `teamMembers/${payload.id}`;
  const docRef = doc(db, 'teamMembers', payload.id);
  try {
    const existingSnap = await getDoc(docRef);
    if (existingSnap.exists()) {
      await updateDoc(docRef, {
        name: payload.name,
        role: payload.role,
        status: payload.status,
        branchId: payload.branchId,
        ...(payload.branchName ? { branchName: payload.branchName } : {}),
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(docRef, {
        ...payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, docPath);
  }
}

export async function updateTeamMemberRemote(
  memberId: string,
  patch: {
    name?: string;
    role?: TeamMemberRole;
    status?: TeamMemberStatus;
    branchId?: string;
    branchName?: string;
  }
): Promise<void> {
  const docPath = `teamMembers/${memberId}`;
  try {
    await updateDoc(doc(db, 'teamMembers', memberId), {
      ...patch,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, docPath);
  }
}

export async function deleteTeamMemberRemote(memberId: string): Promise<void> {
  const docPath = `teamMembers/${memberId}`;
  try {
    await deleteDoc(doc(db, 'teamMembers', memberId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, docPath);
  }
}

export async function fetchProductStatsOnce(): Promise<
  Record<string, ProductStatsRecord>
> {
  const statsQuery = query(
    collection(db, 'productStats'),
    where('likesCount', '>=', 0),
    limit(200)
  );
  try {
    const snapshot = await getDocs(statsQuery);
    const next: Record<string, ProductStatsRecord> = {};
    for (const docSnap of snapshot.docs) {
      const parsed = parseProductStatsDoc(docSnap.id, docSnap.data());
      if (parsed) {
        next[parsed.productId] = parsed;
      }
    }
    return next;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'productStats');
  }
}

export function subscribeToProductStats(
  onData: (statsMap: Record<string, ProductStatsRecord>) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const statsQuery = query(
    collection(db, 'productStats'),
    where('likesCount', '>=', 0),
    limit(200)
  );

  return onSnapshot(
    statsQuery,
    (snapshot) => {
      const next: Record<string, ProductStatsRecord> = {};
      for (const docSnap of snapshot.docs) {
        const parsed = parseProductStatsDoc(docSnap.id, docSnap.data());
        if (parsed) {
          next[parsed.productId] = parsed;
        }
      }
      onData(next);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, 'productStats');
      } catch (wrapped) {
        onError?.(wrapped);
      }
    }
  );
}

export function subscribeToUserProductLikes(
  userId: string,
  onData: (likedProductIds: Set<string>) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const likesQuery = query(
    collection(db, 'productLikes'),
    where('userId', '==', userId)
  );

  return onSnapshot(
    likesQuery,
    (snapshot) => {
      const liked = new Set<string>();
      for (const docSnap of snapshot.docs) {
        const data = docSnap.data();
        if (typeof data.productId === 'string' && data.productId) {
          liked.add(data.productId);
        }
      }
      onData(liked);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, 'productLikes');
      } catch (wrapped) {
        onError?.(wrapped);
      }
    }
  );
}

export async function toggleProductLikeRemote(params: {
  productId: string;
  userId: string;
  shouldLike: boolean;
}): Promise<void> {
  const { productId, userId, shouldLike } = params;
  const likeId = `${productId}__${userId}`;
  const likeRef = doc(db, 'productLikes', likeId);
  const statsRef = doc(db, 'productStats', productId);

  try {
    const [likeSnap, statsSnap] = await Promise.all([
      getDoc(likeRef),
      getDoc(statsRef),
    ]);
    const currentLikes = statsSnap.exists()
      ? Math.max(0, Number(statsSnap.data().likesCount) || 0)
      : 0;

    if (shouldLike) {
      if (likeSnap.exists()) return;
      const batch = writeBatch(db);
      batch.set(likeRef, {
        id: likeId,
        productId,
        userId,
        createdAt: serverTimestamp(),
      });
      if (statsSnap.exists()) {
        batch.update(statsRef, {
          likesCount: currentLikes + 1,
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.set(statsRef, {
          productId,
          likesCount: 1,
          salesCount: 0,
          revenueTotal: 0,
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    } else {
      if (!likeSnap.exists()) return;
      const batch = writeBatch(db);
      batch.delete(likeRef);
      if (statsSnap.exists() && currentLikes >= 1) {
        batch.update(statsRef, {
          likesCount: currentLikes - 1,
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.WRITE,
      `productLikes/${likeId}`
    );
  }
}

export async function updateProductStockRemote(params: {
  product: ProductItem;
  nextStock: number;
  existingStats?: ProductStatsRecord;
}): Promise<void> {
  const { product, nextStock } = params;
  const boundedStock = Math.max(0, Math.min(100000, Math.round(nextStock)));
  const statsRef = doc(db, 'productStats', product.id);

  try {
    const statsSnap = await getDoc(statsRef);
    const batch = writeBatch(db);

    if (statsSnap.exists()) {
      batch.update(statsRef, {
        stockOverride: boundedStock,
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.set(statsRef, {
        productId: product.id,
        likesCount: 0,
        salesCount: 0,
        revenueTotal: 0,
        stockOverride: boundedStock,
        updatedAt: serverTimestamp(),
      });
    }

    if ('isRemote' in product && product.isRemote) {
      batch.update(doc(db, 'clothes', product.id), {
        stock: boundedStock,
        updatedAt: serverTimestamp(),
      });
    }

    await batch.commit();
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.UPDATE,
      `productStats/${product.id}`
    );
  }
}

export async function updateProductSizeStockRemote(params: {
  product: ProductItem;
  nextSizeStock: Record<string, number>;
}): Promise<void> {
  const { product, nextSizeStock } = params;
  const sanitized =
    sanitizeSizeStockMap(nextSizeStock, product.sizes) ??
    Object.fromEntries(product.sizes.map((size) => [size, 0]));
  const boundedTotal = sumSizeStockMap(sanitized);
  const statsRef = doc(db, 'productStats', product.id);

  try {
    const statsSnap = await getDoc(statsRef);
    const batch = writeBatch(db);

    if (statsSnap.exists()) {
      batch.update(statsRef, {
        stockOverride: boundedTotal,
        sizeStock: sanitized,
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.set(statsRef, {
        productId: product.id,
        likesCount: 0,
        salesCount: 0,
        revenueTotal: 0,
        stockOverride: boundedTotal,
        sizeStock: sanitized,
        updatedAt: serverTimestamp(),
      });
    }

    if ('isRemote' in product && product.isRemote) {
      batch.update(doc(db, 'clothes', product.id), {
        stock: boundedTotal,
        sizeStock: sanitized,
        updatedAt: serverTimestamp(),
      });
    }

    await batch.commit();
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.UPDATE,
      `productStats/${product.id}`
    );
  }
}

export async function recordCheckoutOrderRemote(params: {
  orderNumber: string;
  buyerUid: string;
  customerName: string;
  email: string;
  customerPhone?: string;
  shippingAddress: string;
  deliveryNote?: string;
  fulfillmentType: FulfillmentType;
  branchId?: string;
  branchName?: string;
  paymentMethod: PaymentMethod;
  paymentStatus?: PaymentStatus;
  braintreeTransactionId?: string;
  verificationCode: string;
  detailedItems: DetailedBagItem[];
  subtotal: number;
  bundleDiscount: number;
  shipping: number;
  deliveryDistanceKm: number;
  driverDeliveryFee: number;
  deliveryCoordinates?: LngLatPoint;
  total: number;
  products: ProductItem[];
  statsMap: Record<string, ProductStatsRecord>;
}): Promise<string> {
  const orderId = `ord-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const orderRef = doc(db, 'orders', orderId);
  const verificationCode =
    normalizeVerificationCode(params.verificationCode) ||
    generateVerificationCode();
  const orderCodeRef = doc(db, 'orderCodes', verificationCode);
  const productById = new Map(params.products.map((p) => [p.id, p]));

  const lineItems: OrderLineItemPayload[] = params.detailedItems
    .slice(0, 30)
    .map((item) => ({
      productId: item.product.id,
      name: item.product.name,
      sku: item.product.sku,
      size: item.entry.size,
      quantity: Math.max(1, Math.round(item.entry.quantity)),
      lineTotal: Math.max(0, Math.round(item.lineTotal)),
    }));

  const totalUnits = lineItems.reduce((sum, item) => sum + item.quantity, 0);
  const deltas = buildProductSaleDeltas(params.detailedItems);

  const safeCoords: LngLatPoint | undefined =
    params.fulfillmentType === 'DELIVERY' &&
    params.deliveryCoordinates &&
    Number.isFinite(params.deliveryCoordinates.lng) &&
    Number.isFinite(params.deliveryCoordinates.lat) &&
    params.deliveryCoordinates.lng >= -180 &&
    params.deliveryCoordinates.lng <= 180 &&
    params.deliveryCoordinates.lat >= -90 &&
    params.deliveryCoordinates.lat <= 90
      ? {
          lng: Math.round(params.deliveryCoordinates.lng * 1_000_000) / 1_000_000,
          lat: Math.round(params.deliveryCoordinates.lat * 1_000_000) / 1_000_000,
        }
      : undefined;

  try {
    await runTransaction(db, async (transaction) => {
      const customerStatsRef = doc(db, 'customerStats', params.buyerUid);
      const [reads, customerStatsSnap] = await Promise.all([
        Promise.all(
          deltas.map(async (delta) => {
            const statsRef = doc(db, 'productStats', delta.productId);
            const product = productById.get(delta.productId);
            const isRemoteProduct = Boolean(
              product && 'isRemote' in product && product.isRemote
            );
            const clothRef = isRemoteProduct
              ? doc(db, 'clothes', delta.productId)
              : null;

            const [statsSnap, clothSnap] = await Promise.all([
              transaction.get(statsRef),
              clothRef ? transaction.get(clothRef) : Promise.resolve(null),
            ]);

            return { delta, statsRef, statsSnap, product, clothSnap };
          })
        ),
        transaction.get(customerStatsRef),
      ]);

      const updates: Array<{
        delta: ProductSaleDelta;
        statsRef: DocumentReference;
        statsExists: boolean;
        currentLikes: number;
        currentSales: number;
        currentRevenue: number;
        nextStock: number;
        nextSizeStock?: Record<string, number>;
      }> = [];

      for (const { delta, statsRef, statsSnap, product, clothSnap } of reads) {
        const statsData = statsSnap.exists()
          ? parseProductStatsDoc(statsSnap.id, statsSnap.data())
          : null;
        const clothSizeStock =
          clothSnap && clothSnap.exists()
            ? sanitizeSizeStockMap(clothSnap.data().sizeStock, product?.sizes)
            : undefined;
        const activeSizeStock =
          statsData?.sizeStock ?? clothSizeStock ?? product?.sizeStock;

        let liveStock: number;
        if (statsData && typeof statsData.stockOverride === 'number') {
          liveStock = Math.max(0, statsData.stockOverride);
        } else if (activeSizeStock) {
          liveStock = sumSizeStockMap(activeSizeStock);
        } else if (
          clothSnap &&
          clothSnap.exists() &&
          typeof clothSnap.data().stock === 'number'
        ) {
          liveStock = Math.max(0, Math.round(clothSnap.data().stock));
        } else if (product && typeof product.stock === 'number') {
          liveStock = Math.max(0, product.stock);
        } else {
          const cachedStats = params.statsMap[delta.productId];
          liveStock =
            cachedStats && typeof cachedStats.stockOverride === 'number'
              ? Math.max(0, cachedStats.stockOverride)
              : 25;
        }

        const garmentName = product?.name ?? delta.productId;
        if (liveStock <= 0) {
          throw new Error(
            `SOLD_OUT:${garmentName} is already sold out and cannot be purchased.`
          );
        }
        if (delta.unitsSold > liveStock) {
          throw new Error(
            `INSUFFICIENT_STOCK:Only ${liveStock} unit${liveStock === 1 ? '' : 's'} of ${garmentName} left in stock.`
          );
        }

        let nextSizeStock: Record<string, number> | undefined;
        if (activeSizeStock) {
          nextSizeStock = { ...activeSizeStock };
          for (const [size, qty] of Object.entries(delta.sizeCounts)) {
            const avail = Math.max(0, nextSizeStock[size] ?? 0);
            if (avail <= 0) {
              throw new Error(
                `SOLD_OUT:${garmentName} (Size ${size}) is sold out and cannot be purchased.`
              );
            }
            if (qty > avail) {
              throw new Error(
                `INSUFFICIENT_STOCK:Only ${avail} unit${avail === 1 ? '' : 's'} left for ${garmentName} in Size ${size}.`
              );
            }
            nextSizeStock[size] = avail - qty;
          }
        }

        updates.push({
          delta,
          statsRef,
          statsExists: statsSnap.exists(),
          currentLikes: statsData?.likesCount ?? 0,
          currentSales: statsData?.salesCount ?? 0,
          currentRevenue: statsData?.revenueTotal ?? 0,
          nextStock: Math.max(0, liveStock - delta.unitsSold),
          nextSizeStock,
        });
      }

      const normalizedOrderNumber = params.orderNumber.slice(0, 32);
      const safePhone = params.customerPhone?.trim();
      const validPhone =
        safePhone && safePhone.length >= 6 ? safePhone.slice(0, 32) : undefined;
      const safeDeliveryNote = params.deliveryNote?.trim().slice(0, 240);
      const safeBranchId = normalizeBranchId(params.branchId);
      const safeBranchName = params.branchName?.trim().slice(0, 64);

      transaction.set(orderRef, {
        id: orderId,
        orderNumber: normalizedOrderNumber,
        buyerUid: params.buyerUid,
        customerName: params.customerName.trim().slice(0, 80),
        email: params.email.trim().toLowerCase().slice(0, 120),
        ...(validPhone ? { customerPhone: validPhone } : {}),
        shippingAddress: params.shippingAddress.trim().slice(0, 240),
        ...(safeDeliveryNote ? { deliveryNote: safeDeliveryNote } : {}),
        fulfillmentType: params.fulfillmentType,
        branchId: safeBranchId,
        ...(safeBranchName && safeBranchName.length >= 2
          ? { branchName: safeBranchName }
          : {}),
        paymentMethod: params.paymentMethod,
        paymentStatus:
          params.paymentMethod === 'PAYPAL_BRAINTREE'
            ? params.paymentStatus === 'PAID'
              ? 'PAID'
              : 'PENDING_BRAINTREE'
            : 'UNPAID_ON_ARRIVAL',
        ...(params.braintreeTransactionId &&
        /^[a-zA-Z0-9_-]{4,64}$/.test(params.braintreeTransactionId.trim())
          ? { braintreeTransactionId: params.braintreeTransactionId.trim() }
          : {}),
        verificationCode,
        itemCount: Math.max(1, Math.min(100, totalUnits)),
        subtotal: Math.max(0, Math.round(params.subtotal)),
        bundleDiscount: Math.max(0, Math.round(params.bundleDiscount)),
        shipping: Math.max(0, Math.round(params.shipping)),
        deliveryDistanceKm:
          params.fulfillmentType === 'DELIVERY'
            ? Math.max(
                0,
                Math.min(500, Math.round(params.deliveryDistanceKm * 100) / 100)
              )
            : 0,
        driverDeliveryFee:
          params.fulfillmentType === 'DELIVERY'
            ? Math.max(
                5,
                Math.min(1000, Math.round(params.driverDeliveryFee * 100) / 100)
              )
            : 0,
        ...(safeCoords ? { deliveryCoordinates: safeCoords } : {}),
        total: Math.max(0, Math.round(params.total)),
        items: lineItems,
        status: 'CONFIRMED',
        createdAt: serverTimestamp(),
      });

      transaction.set(orderCodeRef, {
        code: verificationCode,
        orderId,
        orderNumber: normalizedOrderNumber,
        buyerUid: params.buyerUid,
        createdAt: serverTimestamp(),
      });

      for (const item of updates) {
        if (item.statsExists) {
          transaction.update(item.statsRef, {
            salesCount: item.currentSales + item.delta.unitsSold,
            revenueTotal: item.currentRevenue + item.delta.revenueDelta,
            stockOverride: item.nextStock,
            ...(item.nextSizeStock ? { sizeStock: item.nextSizeStock } : {}),
            lastOrderId: orderId,
            updatedAt: serverTimestamp(),
          });
        } else {
          transaction.set(item.statsRef, {
            productId: item.delta.productId,
            likesCount: item.currentLikes,
            salesCount: item.delta.unitsSold,
            revenueTotal: item.delta.revenueDelta,
            stockOverride: item.nextStock,
            ...(item.nextSizeStock ? { sizeStock: item.nextSizeStock } : {}),
            lastOrderId: orderId,
            updatedAt: serverTimestamp(),
          });
        }
      }

      const prevCustomerStats = customerStatsSnap.exists()
        ? parseCustomerStatsDoc(customerStatsSnap.id, customerStatsSnap.data())
        : null;
      const boundedUnits = Math.max(1, Math.min(100, totalUnits));
      const boundedTotal = Math.max(0, Math.round(params.total));

      if (customerStatsSnap.exists()) {
        transaction.update(customerStatsRef, {
          ordersCount: (prevCustomerStats?.ordersCount ?? 0) + 1,
          totalUnitsBought:
            (prevCustomerStats?.totalUnitsBought ?? 0) + boundedUnits,
          totalSpent: (prevCustomerStats?.totalSpent ?? 0) + boundedTotal,
          lastOrderId: orderId,
          updatedAt: serverTimestamp(),
        });
      } else {
        transaction.set(customerStatsRef, {
          userId: params.buyerUid,
          ordersCount: 1,
          totalUnitsBought: boundedUnits,
          totalSpent: boundedTotal,
          lastOrderId: orderId,
          updatedAt: serverTimestamp(),
        });
      }
    });

    return orderId;
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.startsWith('SOLD_OUT:') ||
        error.message.startsWith('INSUFFICIENT_STOCK:'))
    ) {
      throw error;
    }
    handleFirestoreError(error, OperationType.CREATE, `orders/${orderId}`);
  }
}

export function subscribeToOrders(
  params: {
    userEmail: string;
    userUid: string;
    isRootAdmin?: boolean;
    isAdminManager?: boolean;
    branchId?: string;
  },
  onData: (orders: OrderRecordSummary[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const isRoot =
    typeof params.isRootAdmin === 'boolean'
      ? params.isRootAdmin
      : isAdminEmail(params.userEmail);
  const ordersQuery = isRoot
    ? collection(db, 'orders')
    : params.isAdminManager
      ? query(
          collection(db, 'orders'),
          where('branchId', '==', normalizeBranchId(params.branchId))
        )
      : query(
          collection(db, 'orders'),
          where('buyerUid', '==', params.userUid)
        );

  return onSnapshot(
    ordersQuery,
    (snapshot) => {
      const orders: OrderRecordSummary[] = [];
      for (const docSnap of snapshot.docs) {
        const parsed = parseOrderRecordDoc(docSnap.id, docSnap.data());
        if (parsed) {
          orders.push(parsed);
        }
      }
      orders.sort((a, b) => (b.createdAtMs ?? 0) - (a.createdAtMs ?? 0));
      onData(orders);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, 'orders');
      } catch (wrapped) {
        onError?.(wrapped);
      }
    }
  );
}

export function subscribeToUserOrders(
  userUid: string,
  onData: (orders: OrderRecordSummary[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const userOrdersQuery = query(
    collection(db, 'orders'),
    where('buyerUid', '==', userUid)
  );

  return onSnapshot(
    userOrdersQuery,
    (snapshot) => {
      const orders: OrderRecordSummary[] = [];
      for (const docSnap of snapshot.docs) {
        const parsed = parseOrderRecordDoc(docSnap.id, docSnap.data());
        if (parsed) {
          orders.push(parsed);
        }
      }
      orders.sort((a, b) => (b.createdAtMs ?? 0) - (a.createdAtMs ?? 0));
      onData(orders);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, 'orders');
      } catch (wrapped) {
        onError?.(wrapped);
      }
    }
  );
}

export async function updateOrderStatusRemote(
  orderId: string,
  status: OrderStatus
): Promise<void> {
  const docPath = `orders/${orderId}`;
  try {
    await updateDoc(doc(db, 'orders', orderId), { status });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, docPath);
  }
}

export async function cancelAndRestockOrderRemote(params: {
  orderId: string;
  order: OrderRecordSummary;
  products: ProductItem[];
}): Promise<void> {
  const { orderId, order, products } = params;
  const orderRef = doc(db, 'orders', orderId);
  const productById = new Map(products.map((p) => [p.id, p]));

  const deltaByProduct = new Map<
    string,
    { productId: string; units: number; revenue: number; sizeCounts: Record<string, number> }
  >();
  for (const item of order.items) {
    const prev = deltaByProduct.get(item.productId) ?? {
      productId: item.productId,
      units: 0,
      revenue: 0,
      sizeCounts: {},
    };
    prev.units += Math.max(1, item.quantity);
    prev.revenue += Math.max(0, Math.round(item.lineTotal));
    prev.sizeCounts[item.size] =
      (prev.sizeCounts[item.size] ?? 0) + Math.max(1, item.quantity);
    deltaByProduct.set(item.productId, prev);
  }

  try {
    await runTransaction(db, async (transaction) => {
      const orderSnap = await transaction.get(orderRef);
      if (!orderSnap.exists()) {
        throw new Error('Order record does not exist.');
      }
      if (orderSnap.data().status === 'CANCELLED') {
        return;
      }

      const statReads = await Promise.all(
        Array.from(deltaByProduct.values()).map(async (delta) => {
          const statsRef = doc(db, 'productStats', delta.productId);
          const statsSnap = await transaction.get(statsRef);
          return { delta, statsRef, statsSnap };
        })
      );

      transaction.update(orderRef, { status: 'CANCELLED' });

      for (const { delta, statsRef, statsSnap } of statReads) {
        if (!statsSnap.exists()) continue;
        const parsed = parseProductStatsDoc(statsSnap.id, statsSnap.data());
        if (!parsed) continue;

        const product = productById.get(delta.productId);
        const baseStock =
          typeof parsed.stockOverride === 'number'
            ? parsed.stockOverride
            : typeof product?.stock === 'number'
              ? product.stock
              : 25;
        const nextStock = Math.min(100000, Math.max(0, baseStock + delta.units));

        const nextSizeStock = parsed.sizeStock ? { ...parsed.sizeStock } : undefined;
        if (nextSizeStock) {
          for (const [size, qty] of Object.entries(delta.sizeCounts)) {
            nextSizeStock[size] = Math.min(
              100000,
              Math.max(0, (nextSizeStock[size] ?? 0) + qty)
            );
          }
        }

        transaction.update(statsRef, {
          stockOverride: nextStock,
          ...(nextSizeStock ? { sizeStock: nextSizeStock } : {}),
          salesCount: Math.max(0, parsed.salesCount - delta.units),
          revenueTotal: Math.max(0, parsed.revenueTotal - delta.revenue),
          updatedAt: serverTimestamp(),
        });
      }
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `orders/${orderId}`);
  }
}

export async function lookupOrderByVerificationCodeRemote(
  rawCode: string
): Promise<OrderRecordSummary | null> {
  const canonical = normalizeVerificationCode(rawCode);
  if (
    !canonical ||
    canonical.length < 6 ||
    canonical.length > 16 ||
    !/^[A-Z0-9-]+$/.test(canonical)
  ) {
    return null;
  }

  const codePath = `orderCodes/${canonical}`;
  try {
    const codeSnap = await getDoc(doc(db, 'orderCodes', canonical));
    if (!codeSnap.exists()) return null;

    const codeData = codeSnap.data();
    const orderId =
      typeof codeData.orderId === 'string' ? codeData.orderId.trim() : '';
    if (!orderId) return null;

    const orderSnap = await getDoc(doc(db, 'orders', orderId));
    if (!orderSnap.exists()) return null;

    return parseOrderRecordDoc(orderSnap.id, orderSnap.data());
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, codePath);
  }
}

export function subscribeToOwnCustomerStats(
  userUid: string,
  onData: (stats: CustomerStatsRecord | null) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const docPath = `customerStats/${userUid}`;
  return onSnapshot(
    doc(db, 'customerStats', userUid),
    (snapshot) => {
      if (!snapshot.exists()) {
        onData(null);
        return;
      }
      onData(parseCustomerStatsDoc(snapshot.id, snapshot.data()));
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.GET, docPath);
      } catch (wrapped) {
        onError?.(wrapped);
      }
    }
  );
}

export function subscribeToOwnWaitlistEntry(
  userUid: string,
  onData: (entry: ExclusiveWaitlistEntry | null) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const docPath = `exclusiveWaitlist/${userUid}`;
  return onSnapshot(
    doc(db, 'exclusiveWaitlist', userUid),
    (snapshot) => {
      if (!snapshot.exists()) {
        onData(null);
        return;
      }
      onData(parseExclusiveWaitlistDoc(snapshot.id, snapshot.data()));
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.GET, docPath);
      } catch (wrapped) {
        onError?.(wrapped);
      }
    }
  );
}

export function subscribeToExclusiveWaitlistAdmin(
  params: { userEmail: string; userUid: string; isRootAdmin?: boolean },
  onData: (entries: ExclusiveWaitlistEntry[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const isRoot =
    typeof params.isRootAdmin === 'boolean'
      ? params.isRootAdmin
      : isAdminEmail(params.userEmail);
  const waitlistQuery = isRoot
    ? collection(db, 'exclusiveWaitlist')
    : query(
        collection(db, 'exclusiveWaitlist'),
        where('userId', '==', params.userUid)
      );

  return onSnapshot(
    waitlistQuery,
    (snapshot) => {
      const entries: ExclusiveWaitlistEntry[] = [];
      for (const docSnap of snapshot.docs) {
        const parsed = parseExclusiveWaitlistDoc(docSnap.id, docSnap.data());
        if (parsed) {
          entries.push(parsed);
        }
      }
      entries.sort((a, b) => (b.createdAtMs ?? 0) - (a.createdAtMs ?? 0));
      onData(entries);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, 'exclusiveWaitlist');
      } catch (wrapped) {
        onError?.(wrapped);
      }
    }
  );
}

export async function joinExclusiveWaitlistRemote(params: {
  userId: string;
  customerName: string;
  email: string;
  preferredCategory: WaitlistPreferredCategory;
  preferredSize: string;
  evaluation: TopCustomerEvaluation;
}): Promise<void> {
  const docPath = `exclusiveWaitlist/${params.userId}`;
  const docRef = doc(db, 'exclusiveWaitlist', params.userId);
  const safeName = params.customerName.trim().slice(0, 80) || 'BERNOS VIP';
  const safeEmail = params.email.trim().toLowerCase().slice(0, 120);
  const proofOrderIds = params.evaluation.proofOrderIds.slice(0, 2);

  try {
    const existingSnap = await getDoc(docRef);
    if (existingSnap.exists()) {
      await updateDoc(docRef, {
        customerName: safeName,
        preferredCategory: params.preferredCategory,
        preferredSize: params.preferredSize,
        ordersCount: Math.max(0, Math.round(params.evaluation.ordersCount)),
        totalSpent: Math.max(0, Math.round(params.evaluation.totalSpent)),
        totalUnitsBought: Math.max(
          0,
          Math.round(params.evaluation.totalUnitsBought)
        ),
        proofOrderIds,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(docRef, {
        id: params.userId,
        userId: params.userId,
        customerName: safeName,
        email: safeEmail,
        preferredCategory: params.preferredCategory,
        preferredSize: params.preferredSize,
        ordersCount: Math.max(0, Math.round(params.evaluation.ordersCount)),
        totalSpent: Math.max(0, Math.round(params.evaluation.totalSpent)),
        totalUnitsBought: Math.max(
          0,
          Math.round(params.evaluation.totalUnitsBought)
        ),
        proofOrderIds,
        status: 'WAITING',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, docPath);
  }
}

export async function leaveExclusiveWaitlistRemote(
  userId: string
): Promise<void> {
  const docPath = `exclusiveWaitlist/${userId}`;
  try {
    await deleteDoc(doc(db, 'exclusiveWaitlist', userId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, docPath);
  }
}

export async function updateWaitlistMemberStatusRemote(
  userId: string,
  status: WaitlistStatus
): Promise<void> {
  const docPath = `exclusiveWaitlist/${userId}`;
  try {
    await updateDoc(doc(db, 'exclusiveWaitlist', userId), {
      status,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, docPath);
  }
}

export async function inviteAllWaitingTopCustomersRemote(
  entries: ExclusiveWaitlistEntry[]
): Promise<number> {
  const waiting = entries.filter((entry) => entry.status === 'WAITING');
  if (waiting.length === 0) return 0;

  try {
    const batch = writeBatch(db);
    for (const entry of waiting.slice(0, 450)) {
      batch.update(doc(db, 'exclusiveWaitlist', entry.userId), {
        status: 'INVITED',
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
    return Math.min(waiting.length, 450);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, 'exclusiveWaitlist');
  }
}

export async function deleteAllUserFirestoreData(userId: string): Promise<void> {
  if (!userId) return;
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, 'users', userId));
    batch.delete(doc(db, 'customerStats', userId));
    batch.delete(doc(db, 'exclusiveWaitlist', userId));

    const [savedFitsSnap, likesSnap] = await Promise.all([
      getDocs(collection(db, 'users', userId, 'savedFits')).catch(() => null),
      getDocs(
        query(collection(db, 'productLikes'), where('userId', '==', userId))
      ).catch(() => null),
    ]);

    savedFitsSnap?.forEach((d) => batch.delete(d.ref));
    likesSnap?.forEach((d) => batch.delete(d.ref));

    await batch.commit();
  } catch (error) {
    console.warn('Partial Firestore user erasure cleanup:', error);
  }
}
