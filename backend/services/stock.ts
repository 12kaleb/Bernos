import { ALL_CLOTHES, type ProductItem } from '../../shared/catalog.ts';
import type { ProductStockEntry, StockReservationLine } from '../../shared/types.ts';
import type { BackendDatabaseState } from '../store.ts';

function getCatalogProductMap(extraProducts: ProductItem[] = []): Map<string, ProductItem> {
  const map = new Map<string, ProductItem>();
  for (const item of ALL_CLOTHES) {
    map.set(item.id, item);
  }
  for (const extra of extraProducts) {
    if (extra?.id) map.set(extra.id, extra);
  }
  return map;
}

function resolveCatalogDefaultStock(catalog?: ProductItem): number {
  if (!catalog) return 0;
  if (typeof catalog.stock === 'number' && Number.isFinite(catalog.stock)) {
    return Math.max(0, Math.round(catalog.stock));
  }
  if (catalog.sizeStock && Object.keys(catalog.sizeStock).length > 0) {
    return Object.values(catalog.sizeStock).reduce(
      (sum, val) => sum + (Number.isFinite(val) ? Math.max(0, Math.round(val)) : 0),
      0
    );
  }
  return 0;
}

export function getOrInitProductStockEntry(
  state: BackendDatabaseState,
  productId: string,
  extraProducts: ProductItem[] = []
): ProductStockEntry {
  const existing = state.productStock[productId];
  if (existing) {
    return existing;
  }
  const catalog = getCatalogProductMap(extraProducts).get(productId);
  const initialStock = resolveCatalogDefaultStock(catalog);
  const entry: ProductStockEntry = {
    productId,
    stock: initialStock,
    ...(catalog?.sizeStock ? { sizeStock: { ...catalog.sizeStock } } : {}),
    updatedAtMs: Date.now(),
  };
  state.productStock[productId] = entry;
  return entry;
}

export function getAllProductStockSnapshot(
  state: BackendDatabaseState,
  extraProducts: ProductItem[] = []
): Record<string, ProductStockEntry> {
  const snapshot: Record<string, ProductStockEntry> = {};
  for (const item of [...ALL_CLOTHES, ...extraProducts]) {
    const existing = state.productStock[item.id];
    snapshot[item.id] = existing
      ? {
          ...existing,
          ...(existing.sizeStock ? { sizeStock: { ...existing.sizeStock } } : {}),
        }
      : {
          productId: item.id,
          stock: resolveCatalogDefaultStock(item),
          ...(item.sizeStock ? { sizeStock: { ...item.sizeStock } } : {}),
          updatedAtMs: 0,
        };
  }
  for (const [id, entry] of Object.entries(state.productStock)) {
    if (!snapshot[id]) {
      snapshot[id] = {
        ...entry,
        ...(entry.sizeStock ? { sizeStock: { ...entry.sizeStock } } : {}),
      };
    }
  }
  return snapshot;
}

export function reserveAndDecrementStock(
  state: BackendDatabaseState,
  lines: StockReservationLine[],
  extraProducts: ProductItem[] = []
): { ok: true } | { ok: false; productId: string; available: number; requested: number } {
  const aggregatedByProduct = new Map<string, { totalQty: number; bySize: Map<string, number> }>();
  for (const line of lines) {
    const qty = Math.max(0, Math.round(line.quantity));
    if (qty <= 0) continue;
    const prev = aggregatedByProduct.get(line.productId) ?? {
      totalQty: 0,
      bySize: new Map<string, number>(),
    };
    prev.totalQty += qty;
    prev.bySize.set(line.size, (prev.bySize.get(line.size) ?? 0) + qty);
    aggregatedByProduct.set(line.productId, prev);
  }

  for (const [productId, req] of aggregatedByProduct.entries()) {
    const stockEntry = getOrInitProductStockEntry(state, productId, extraProducts);
    if (stockEntry.sizeStock && Object.keys(stockEntry.sizeStock).length > 0) {
      for (const [size, sizeQty] of req.bySize.entries()) {
        const availableSize = Math.max(0, stockEntry.sizeStock[size] ?? 0);
        if (sizeQty > availableSize) {
          return {
            ok: false,
            productId: `${productId} (${size})`,
            available: availableSize,
            requested: sizeQty,
          };
        }
      }
    }
    if (req.totalQty > stockEntry.stock) {
      return {
        ok: false,
        productId,
        available: stockEntry.stock,
        requested: req.totalQty,
      };
    }
  }

  const now = Date.now();
  for (const [productId, req] of aggregatedByProduct.entries()) {
    const stockEntry = getOrInitProductStockEntry(state, productId, extraProducts);
    if (stockEntry.sizeStock && Object.keys(stockEntry.sizeStock).length > 0) {
      let sum = 0;
      const nextSizeStock: Record<string, number> = { ...stockEntry.sizeStock };
      for (const [size, sizeQty] of req.bySize.entries()) {
        nextSizeStock[size] = Math.max(0, (nextSizeStock[size] ?? 0) - sizeQty);
      }
      for (const val of Object.values(nextSizeStock)) {
        sum += Math.max(0, val);
      }
      stockEntry.sizeStock = nextSizeStock;
      stockEntry.stock = sum;
    } else {
      stockEntry.stock = Math.max(0, stockEntry.stock - req.totalQty);
    }
    stockEntry.updatedAtMs = now;
    state.productStock[productId] = stockEntry;
  }

  return { ok: true };
}

export function restoreStockForLines(
  state: BackendDatabaseState,
  lines: StockReservationLine[],
  extraProducts: ProductItem[] = []
): number {
  let restoredUnits = 0;
  const now = Date.now();
  for (const line of lines) {
    const qty = Math.max(0, Math.round(line.quantity));
    if (qty <= 0) continue;
    const stockEntry = getOrInitProductStockEntry(state, line.productId, extraProducts);
    if (stockEntry.sizeStock && Object.keys(stockEntry.sizeStock).length > 0) {
      const nextSizeStock: Record<string, number> = { ...stockEntry.sizeStock };
      nextSizeStock[line.size] = Math.max(0, (nextSizeStock[line.size] ?? 0) + qty);
      stockEntry.sizeStock = nextSizeStock;
      stockEntry.stock = Object.values(nextSizeStock).reduce((s, v) => s + Math.max(0, v), 0);
    } else {
      stockEntry.stock = Math.min(100000, stockEntry.stock + qty);
    }
    stockEntry.updatedAtMs = now;
    state.productStock[line.productId] = stockEntry;
    restoredUnits += qty;
  }
  return restoredUnits;
}

export function updateProductStockLevel(
  state: BackendDatabaseState,
  productId: string,
  input: { stock?: number; sizeStock?: Record<string, number> }
): ProductStockEntry {
  const entry = getOrInitProductStockEntry(state, productId);
  const now = Date.now();
  if (input.sizeStock && Object.keys(input.sizeStock).length > 0) {
    const cleaned: Record<string, number> = {};
    let total = 0;
    for (const [k, v] of Object.entries(input.sizeStock)) {
      const safe = Math.max(0, Math.min(100000, Math.round(Number(v) || 0)));
      cleaned[k] = safe;
      total += safe;
    }
    entry.sizeStock = cleaned;
    entry.stock = total;
  } else if (typeof input.stock === 'number' && Number.isFinite(input.stock)) {
    entry.stock = Math.max(0, Math.min(100000, Math.round(input.stock)));
    delete entry.sizeStock;
  }
  entry.updatedAtMs = now;
  state.productStock[productId] = entry;
  return {
    ...entry,
    ...(entry.sizeStock ? { sizeStock: { ...entry.sizeStock } } : {}),
  };
}
