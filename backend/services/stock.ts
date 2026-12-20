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

function cloneStockEntry(entry: ProductStockEntry): ProductStockEntry {
  const clonedVariantStock: Record<string, Record<string, number>> | undefined = entry.variantStock
    ? Object.fromEntries(
        Object.entries(entry.variantStock).map(([vid, sizeMap]) => [vid, { ...sizeMap }])
      )
    : undefined;
  return {
    ...entry,
    ...(entry.sizeStock ? { sizeStock: { ...entry.sizeStock } } : {}),
    ...(clonedVariantStock ? { variantStock: clonedVariantStock } : {}),
  };
}

function resolveCatalogVariantStockMap(
  catalog?: ProductItem
): Record<string, Record<string, number>> | undefined {
  if (!catalog?.colorVariants || catalog.colorVariants.length === 0) return undefined;
  const out: Record<string, Record<string, number>> = {};
  for (const variant of catalog.colorVariants) {
    if (variant.sizeStock && Object.keys(variant.sizeStock).length > 0) {
      out[variant.id] = { ...variant.sizeStock };
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export function getAllProductStockSnapshot(
  state: BackendDatabaseState,
  extraProducts: ProductItem[] = []
): Record<string, ProductStockEntry> {
  const snapshot: Record<string, ProductStockEntry> = {};
  for (const item of [...ALL_CLOTHES, ...extraProducts]) {
    const existing = state.productStock[item.id];
    const defaultVariantStock = resolveCatalogVariantStockMap(item);
    snapshot[item.id] = existing
      ? cloneStockEntry(existing)
      : {
          productId: item.id,
          stock: resolveCatalogDefaultStock(item),
          ...(item.sizeStock ? { sizeStock: { ...item.sizeStock } } : {}),
          ...(defaultVariantStock ? { variantStock: defaultVariantStock } : {}),
          updatedAtMs: 0,
        };
  }
  for (const [id, entry] of Object.entries(state.productStock)) {
    if (!snapshot[id]) {
      snapshot[id] = cloneStockEntry(entry);
    }
  }
  return snapshot;
}

export function reserveAndDecrementStock(
  state: BackendDatabaseState,
  lines: StockReservationLine[],
  extraProducts: ProductItem[] = []
): { ok: true } | { ok: false; productId: string; available: number; requested: number } {
  const catalogMap = getCatalogProductMap(extraProducts);
  const aggregatedByProduct = new Map<
    string,
    {
      totalQty: number;
      bySize: Map<string, number>;
      byVariantSize: Map<string, number>;
    }
  >();
  for (const line of lines) {
    const qty = Math.max(0, Math.round(line.quantity));
    if (qty <= 0) continue;
    const prev = aggregatedByProduct.get(line.productId) ?? {
      totalQty: 0,
      bySize: new Map<string, number>(),
      byVariantSize: new Map<string, number>(),
    };
    prev.totalQty += qty;
    prev.bySize.set(line.size, (prev.bySize.get(line.size) ?? 0) + qty);
    if (line.colorVariantId) {
      const vk = `${line.colorVariantId}::${line.size}`;
      prev.byVariantSize.set(vk, (prev.byVariantSize.get(vk) ?? 0) + qty);
    }
    aggregatedByProduct.set(line.productId, prev);
  }

  // Phase 1: Validate every product, size, and color variant before mutating any stock.
  for (const [productId, req] of aggregatedByProduct.entries()) {
    const stockEntry = getOrInitProductStockEntry(state, productId, extraProducts);
    const catalogItem = catalogMap.get(productId);
    const activeVariantStock =
      stockEntry.variantStock ?? resolveCatalogVariantStockMap(catalogItem);

    if (activeVariantStock && req.byVariantSize.size > 0) {
      for (const [vk, variantQty] of req.byVariantSize.entries()) {
        const [variantId, size] = vk.split('::');
        const variantMap = variantId ? activeVariantStock[variantId] : undefined;
        if (variantMap && size) {
          const availableVariant = Math.max(0, Math.round(variantMap[size] ?? 0));
          if (variantQty > availableVariant) {
            return {
              ok: false,
              productId: `${productId} (${variantId}/${size})`,
              available: availableVariant,
              requested: variantQty,
            };
          }
        }
      }
    }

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

  // Phase 2: All validations passed — apply stock & variant deductions together.
  const now = Date.now();
  for (const [productId, req] of aggregatedByProduct.entries()) {
    const stockEntry = getOrInitProductStockEntry(state, productId, extraProducts);
    const catalogItem = catalogMap.get(productId);
    const baseVariantStock =
      stockEntry.variantStock ?? resolveCatalogVariantStockMap(catalogItem);

    if (baseVariantStock && req.byVariantSize.size > 0) {
      const nextVariantStock: Record<string, Record<string, number>> = Object.fromEntries(
        Object.entries(baseVariantStock).map(([vid, sizeMap]) => [vid, { ...sizeMap }])
      );
      for (const [vk, variantQty] of req.byVariantSize.entries()) {
        const [variantId, size] = vk.split('::');
        if (variantId && size && nextVariantStock[variantId]) {
          nextVariantStock[variantId][size] = Math.max(
            0,
            Math.round((nextVariantStock[variantId][size] ?? 0) - variantQty)
          );
        }
      }
      stockEntry.variantStock = nextVariantStock;
    }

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
  const catalogMap = getCatalogProductMap(extraProducts);
  let restoredUnits = 0;
  const now = Date.now();
  for (const line of lines) {
    const qty = Math.max(0, Math.round(line.quantity));
    if (qty <= 0) continue;
    const stockEntry = getOrInitProductStockEntry(state, line.productId, extraProducts);
    if (line.colorVariantId) {
      const baseVariantStock =
        stockEntry.variantStock ?? resolveCatalogVariantStockMap(catalogMap.get(line.productId));
      if (baseVariantStock && baseVariantStock[line.colorVariantId]) {
        const nextVariantStock: Record<string, Record<string, number>> = Object.fromEntries(
          Object.entries(baseVariantStock).map(([vid, sizeMap]) => [vid, { ...sizeMap }])
        );
        nextVariantStock[line.colorVariantId]![line.size] = Math.min(
          100000,
          Math.max(0, Math.round((nextVariantStock[line.colorVariantId]![line.size] ?? 0) + qty))
        );
        stockEntry.variantStock = nextVariantStock;
      }
    }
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

function cloneVariantStock(
  variantStock: Record<string, Record<string, number>>
): Record<string, Record<string, number>> {
  return Object.fromEntries(
    Object.entries(variantStock).map(([vid, sizeMap]) => [vid, { ...sizeMap }])
  );
}

export function applyReturnStockAdjustmentLocal(
  state: BackendDatabaseState,
  request: {
    kind: 'RETURN' | 'EXCHANGE';
    productId: string;
    size: string;
    colorVariantId?: string;
    requestedSize?: string;
  },
  extraProducts: ProductItem[] = [],
  nowMs = Date.now()
):
  | {
      ok: true;
      previousStock: ProductStockEntry;
      nextStock: ProductStockEntry;
      restoredSize: string;
    }
  | { ok: false; code: 'INSUFFICIENT_STOCK' | 'INVALID_EXCHANGE_SIZE'; error: string } {
  const catalogMap = getCatalogProductMap(extraProducts);
  const fromSize = request.size.trim().toUpperCase();
  const requestedSize = request.requestedSize ? request.requestedSize.trim().toUpperCase() : '';
  const stockEntry = getOrInitProductStockEntry(state, request.productId, extraProducts);
  const previousStock = cloneStockEntry(stockEntry);
  const catalogItem = catalogMap.get(request.productId);
  const baseVariantStock =
    stockEntry.variantStock ?? resolveCatalogVariantStockMap(catalogItem);

  if (request.kind === 'EXCHANGE') {
    if (!requestedSize) {
      return {
        ok: false,
        code: 'INVALID_EXCHANGE_SIZE',
        error: 'Exchange request is missing a target replacement size.',
      };
    }
    if (requestedSize !== fromSize) {
      if (baseVariantStock && request.colorVariantId && baseVariantStock[request.colorVariantId]) {
        const availableVariant = Math.max(
          0,
          Math.round(baseVariantStock[request.colorVariantId]![requestedSize] ?? 0)
        );
        if (availableVariant < 1) {
          return {
            ok: false,
            code: 'INSUFFICIENT_STOCK',
            error: `Replacement color/size (${request.colorVariantId}/${requestedSize}) is out of stock.`,
          };
        }
      }
      if (stockEntry.sizeStock && Object.keys(stockEntry.sizeStock).length > 0) {
        const availableSize = Math.max(0, Math.round(stockEntry.sizeStock[requestedSize] ?? 0));
        if (availableSize < 1) {
          return {
            ok: false,
            code: 'INSUFFICIENT_STOCK',
            error: `Replacement size ${requestedSize} is out of stock.`,
          };
        }
      } else if (stockEntry.stock < 1) {
        return {
          ok: false,
          code: 'INSUFFICIENT_STOCK',
          error: `Replacement size ${requestedSize} is out of stock.`,
        };
      }
    }
  }

  // Apply stock adjustment atomically after all checks pass.
  if (request.kind === 'RETURN') {
    if (baseVariantStock && request.colorVariantId && baseVariantStock[request.colorVariantId]) {
      const nextVar = cloneVariantStock(baseVariantStock);
      nextVar[request.colorVariantId]![fromSize] = Math.min(
        100000,
        Math.max(0, Math.round((nextVar[request.colorVariantId]![fromSize] ?? 0) + 1))
      );
      stockEntry.variantStock = nextVar;
    }
    if (stockEntry.sizeStock && Object.keys(stockEntry.sizeStock).length > 0) {
      const nextSizeStock: Record<string, number> = { ...stockEntry.sizeStock };
      nextSizeStock[fromSize] = Math.min(100000, Math.max(0, (nextSizeStock[fromSize] ?? 0) + 1));
      stockEntry.sizeStock = nextSizeStock;
      stockEntry.stock = Object.values(nextSizeStock).reduce((s, v) => s + Math.max(0, v), 0);
    } else {
      stockEntry.stock = Math.min(100000, Math.max(0, stockEntry.stock + 1));
    }
  } else if (requestedSize !== fromSize) {
    if (baseVariantStock && request.colorVariantId && baseVariantStock[request.colorVariantId]) {
      const nextVar = cloneVariantStock(baseVariantStock);
      nextVar[request.colorVariantId]![fromSize] = Math.min(
        100000,
        Math.max(0, Math.round((nextVar[request.colorVariantId]![fromSize] ?? 0) + 1))
      );
      nextVar[request.colorVariantId]![requestedSize] = Math.max(
        0,
        Math.round((nextVar[request.colorVariantId]![requestedSize] ?? 0) - 1)
      );
      stockEntry.variantStock = nextVar;
    }
    if (stockEntry.sizeStock && Object.keys(stockEntry.sizeStock).length > 0) {
      const nextSizeStock: Record<string, number> = { ...stockEntry.sizeStock };
      nextSizeStock[fromSize] = Math.min(100000, Math.max(0, (nextSizeStock[fromSize] ?? 0) + 1));
      nextSizeStock[requestedSize] = Math.max(0, (nextSizeStock[requestedSize] ?? 0) - 1);
      stockEntry.sizeStock = nextSizeStock;
      stockEntry.stock = Object.values(nextSizeStock).reduce((s, v) => s + Math.max(0, v), 0);
    }
  }

  stockEntry.updatedAtMs = nowMs;
  state.productStock[request.productId] = stockEntry;
  return {
    ok: true,
    previousStock,
    nextStock: cloneStockEntry(stockEntry),
    restoredSize: fromSize,
  };
}

export function updateProductStockLevel(
  state: BackendDatabaseState,
  productId: string,
  input: {
    stock?: number;
    sizeStock?: Record<string, number>;
    variantStock?: Record<string, Record<string, number>>;
  }
): ProductStockEntry {
  const entry = getOrInitProductStockEntry(state, productId);
  const now = Date.now();
  if (input.variantStock) {
    const cleanedVariants: Record<string, Record<string, number>> = {};
    for (const [vid, sizeMap] of Object.entries(input.variantStock)) {
      if (!vid || !sizeMap || typeof sizeMap !== 'object') continue;
      const cleanedSizes: Record<string, number> = {};
      for (const [sk, sv] of Object.entries(sizeMap)) {
        cleanedSizes[sk] = Math.max(0, Math.min(100000, Math.round(Number(sv) || 0)));
      }
      if (Object.keys(cleanedSizes).length > 0) {
        cleanedVariants[vid] = cleanedSizes;
      }
    }
    if (Object.keys(cleanedVariants).length > 0) {
      entry.variantStock = cleanedVariants;
    } else {
      delete entry.variantStock;
    }
  }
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
  return cloneStockEntry(entry);
}
