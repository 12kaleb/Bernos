import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Bell,
  Download,
  PackagePlus,
  RotateCcw,
  Tag,
  Trash2,
} from 'lucide-react';
import type {
  PromoCodeRecord,
  PromoDiscountType,
  RestockAlertRecord,
  ReturnRequestRecord,
  ReturnRequestStatus,
} from '../../../../shared/types';
import type { ProductItem } from '../../data/collection';
import {
  getEffectiveProductStock,
  getEffectiveSizeStockMap,
  type ProductStatsRecord,
} from '../../utils/adminOperations';
import {
  bulkEditCatalogOnBackend,
  bulkUpdateCatalogStockOnBackend,
  deleteAdminPromoOnBackend,
  deleteRestockAlertOnBackend,
  fetchAdminPromosFromBackend,
  fetchAdminReturnRequestsOnBackend,
  fetchRestockAlertsFromBackend,
  saveAdminPromoOnBackend,
  updateAdminPromoOnBackend,
  updateAdminReturnRequestOnBackend,
} from '../../utils/backendApi';
import { formatCurrency, parsePrice } from '../../utils/catalog';
import {
  formatStockInventoryCsv,
  formatWaitlistRosterCsv,
  triggerCsvDownload,
} from '../../utils/csvExport';
import type { ExclusiveWaitlistEntry } from '../../utils/exclusiveWaitlist';

export interface AdminOpsToolsTabProps {
  products: ProductItem[];
  statsMap: Record<string, ProductStatsRecord>;
  waitlistEntries: ExclusiveWaitlistEntry[];
  isAdminManager: boolean;
  isRootAdmin: boolean;
  onUpdateStock: (productId: string, nextStock: number) => Promise<void> | void;
  onRefreshStats?: () => Promise<void> | void;
  onCatalogUpdated?: () => Promise<void> | void;
}

const LOW_STOCK_THRESHOLD = 5;

export function AdminOpsToolsTab({
  products,
  statsMap,
  waitlistEntries,
  isAdminManager,
  isRootAdmin,
  onUpdateStock,
  onRefreshStats,
  onCatalogUpdated,
}: AdminOpsToolsTabProps) {
  const [bulkDrafts, setBulkDrafts] = useState<Record<string, string>>({});
  const [bulkPriceDrafts, setBulkPriceDrafts] = useState<Record<string, string>>({});
  const [bulkSizeDrafts, setBulkSizeDrafts] = useState<
    Record<string, Record<string, string>>
  >({});
  const [savingBulk, setSavingBulk] = useState(false);
  const [quickRestockingId, setQuickRestockingId] = useState<string | null>(null);
  const [opsNotice, setOpsNotice] = useState<string | null>(null);
  const [opsError, setOpsError] = useState<string | null>(null);

  const [alerts, setAlerts] = useState<RestockAlertRecord[]>([]);
  const [returnRequests, setReturnRequests] = useState<ReturnRequestRecord[]>([]);
  const [updatingReturnId, setUpdatingReturnId] = useState<string | null>(null);
  const [demand, setDemand] = useState<
    Array<{ productId: string; productName: string; size: string; count: number }>
  >([]);
  const [promos, setPromos] = useState<PromoCodeRecord[]>([]);
  const [promoCode, setPromoCode] = useState('');
  const [promoLabel, setPromoLabel] = useState('');
  const [promoType, setPromoType] = useState<PromoDiscountType>('PERCENT');
  const [promoValue, setPromoValue] = useState('10');
  const [promoMinSpend, setPromoMinSpend] = useState('0');
  const [promoMaxUses, setPromoMaxUses] = useState('');
  const [savingPromo, setSavingPromo] = useState(false);

  const loadRemoteOps = useCallback(async () => {
    try {
      const alertRes = await fetchRestockAlertsFromBackend();
      setAlerts(alertRes.alerts);
      setDemand(alertRes.demand);
    } catch {
      // Keep UI usable if offline
    }
    try {
      const list = await fetchAdminReturnRequestsOnBackend();
      setReturnRequests(list);
    } catch {
      // Keep UI usable if offline
    }
    if (isAdminManager) {
      try {
        const promoList = await fetchAdminPromosFromBackend();
        setPromos(promoList);
      } catch {
        // Branch/non-root or offline
      }
    }
  }, [isAdminManager]);

  useEffect(() => {
    void loadRemoteOps();
  }, [loadRemoteOps]);

  const lowStockProducts = products.filter(
    (p) => getEffectiveProductStock(p, statsMap) <= LOW_STOCK_THRESHOLD
  );

  const handleQuickRestock = async (product: ProductItem, addUnits: number) => {
    const current = getEffectiveProductStock(product, statsMap);
    setQuickRestockingId(product.id);
    setOpsError(null);
    setOpsNotice(null);
    try {
      await onUpdateStock(product.id, current + addUnits);
      setOpsNotice(`Restocked ${product.name} (+${addUnits} → ${current + addUnits} units).`);
    } catch (err) {
      setOpsError(err instanceof Error ? err.message : 'Quick restock failed.');
    } finally {
      setQuickRestockingId(null);
    }
  };

  const handleApplyBulkStock = async () => {
    const productIds = new Set<string>([
      ...Object.keys(bulkDrafts),
      ...Object.keys(bulkPriceDrafts),
      ...Object.keys(bulkSizeDrafts),
    ]);

    const updates: Array<{
      productId: string;
      price?: number;
      stock?: number;
      sizeStock?: Record<string, number>;
    }> = [];

    for (const productId of productIds) {
      const product = products.find((p) => p.id === productId);
      if (!product) continue;

      const entry: {
        productId: string;
        price?: number;
        stock?: number;
        sizeStock?: Record<string, number>;
      } = { productId };

      const sizeDraft = bulkSizeDrafts[productId];
      if (sizeDraft && Object.values(sizeDraft).some((v) => v.trim() !== '')) {
        const baseMap = getEffectiveSizeStockMap(product, statsMap) ?? {};
        const nextSizeMap: Record<string, number> = {};
        for (const size of product.sizes) {
          const rawVal = sizeDraft[size];
          if (rawVal !== undefined && rawVal.trim() !== '') {
            const parsed = Number(rawVal);
            nextSizeMap[size] =
              Number.isFinite(parsed) && parsed >= 0 ? Math.round(parsed) : 0;
          } else {
            nextSizeMap[size] = Math.max(0, Math.round(baseMap[size] ?? 0));
          }
        }
        entry.sizeStock = nextSizeMap;
      } else {
        const rawTotal = bulkDrafts[productId];
        if (rawTotal !== undefined && rawTotal.trim() !== '') {
          const num = Number(rawTotal);
          if (Number.isFinite(num) && num >= 0) {
            entry.stock = Math.round(num);
          }
        }
      }

      if (isRootAdmin) {
        const rawPrice = bulkPriceDrafts[productId];
        if (rawPrice !== undefined && rawPrice.trim() !== '') {
          const numPrice = Number(rawPrice);
          if (Number.isFinite(numPrice) && numPrice >= 1) {
            entry.price = numPrice;
          }
        }
      }

      if (
        entry.price !== undefined ||
        entry.stock !== undefined ||
        entry.sizeStock !== undefined
      ) {
        updates.push(entry);
      }
    }

    if (updates.length === 0) {
      setOpsError(
        isRootAdmin
          ? 'Enter at least one new price, total stock, or per-size count before applying.'
          : 'Enter at least one new total stock or per-size count before applying.'
      );
      return;
    }

    setSavingBulk(true);
    setOpsError(null);
    setOpsNotice(null);
    try {
      const hasPriceEdits = updates.some((u) => u.price !== undefined);
      let summaryMsg = '';
      if (isRootAdmin && hasPriceEdits) {
        const res = await bulkEditCatalogOnBackend(updates);
        const alertsNote =
          res.restockAlertsTriggered && res.restockAlertsTriggered > 0
            ? ` · ${res.restockAlertsTriggered} restock alert(s) notified`
            : '';
        summaryMsg = `Saved ${res.count} garment(s) (${res.priceUpdatedCount} price update(s))${alertsNote}.`;
      } else {
        const stockOnly = updates
          .filter((u) => u.stock !== undefined || u.sizeStock !== undefined)
          .map((u) => ({
            productId: u.productId,
            ...(u.stock !== undefined ? { stock: u.stock } : {}),
            ...(u.sizeStock ? { sizeStock: u.sizeStock } : {}),
          }));
        const res = await bulkUpdateCatalogStockOnBackend(stockOnly);
        const alertsNote =
          res.restockAlertsTriggered && res.restockAlertsTriggered > 0
            ? ` · ${res.restockAlertsTriggered} restock alert(s) notified`
            : '';
        summaryMsg = `Updated stock counts for ${res.count} garment(s)${alertsNote}.`;
      }

      setBulkDrafts({});
      setBulkPriceDrafts({});
      setBulkSizeDrafts({});
      setOpsNotice(summaryMsg);
      await loadRemoteOps();
      if (onRefreshStats) {
        await onRefreshStats();
      }
      if (hasPriceEdits && onCatalogUpdated) {
        await onCatalogUpdated();
      }
    } catch (err) {
      setOpsError(err instanceof Error ? err.message : 'Bulk catalog update failed.');
    } finally {
      setSavingBulk(false);
    }
  };

  const handleExportStockCsv = () => {
    const csv = formatStockInventoryCsv(products, statsMap);
    triggerCsvDownload(`bernos-stock-${new Date().toISOString().slice(0, 10)}.csv`, csv);
    setOpsNotice(`Exported ${products.length} catalog item(s) to CSV.`);
  };

  const handleExportWaitlistCsv = () => {
    const csv = formatWaitlistRosterCsv(waitlistEntries);
    triggerCsvDownload(`bernos-waitlist-${new Date().toISOString().slice(0, 10)}.csv`, csv);
    setOpsNotice(`Exported ${waitlistEntries.length} waitlist member(s) to CSV.`);
  };

  const handleCreatePromo = async (e: FormEvent) => {
    e.preventDefault();
    const numericValue = Number(promoValue);
    if (!promoCode.trim() || !Number.isFinite(numericValue) || numericValue <= 0) {
      setOpsError('Enter a valid promo code and positive discount value.');
      return;
    }
    setSavingPromo(true);
    setOpsError(null);
    setOpsNotice(null);
    try {
      const saved = await saveAdminPromoOnBackend({
        code: promoCode.trim().toUpperCase(),
        label: promoLabel.trim() || `${promoCode.trim().toUpperCase()} PROMO`,
        type: promoType,
        value:
          promoType === 'PERCENT'
            ? Math.round(numericValue)
            : Math.round(numericValue * 100),
        minSubtotalCents: Math.max(0, Math.round((Number(promoMinSpend) || 0) * 100)),
        ...(promoMaxUses.trim() ? { maxUses: Math.max(1, Math.round(Number(promoMaxUses))) } : {}),
        active: true,
      });
      setPromos((prev) => [saved, ...prev.filter((p) => p.code !== saved.code)]);
      setPromoCode('');
      setPromoLabel('');
      setOpsNotice(`Promo code ${saved.code} saved.`);
    } catch (err) {
      setOpsError(err instanceof Error ? err.message : 'Could not save promo code.');
    } finally {
      setSavingPromo(false);
    }
  };

  const handleTogglePromo = async (promo: PromoCodeRecord) => {
    try {
      const updated = await updateAdminPromoOnBackend(promo.code, {
        active: !promo.active,
      });
      setPromos((prev) => prev.map((p) => (p.code === updated.code ? updated : p)));
    } catch (err) {
      setOpsError(err instanceof Error ? err.message : 'Could not update promo code.');
    }
  };

  const handleDeletePromo = async (code: string) => {
    try {
      await deleteAdminPromoOnBackend(code);
      setPromos((prev) => prev.filter((p) => p.code !== code));
      setOpsNotice(`Deleted promo code ${code}.`);
    } catch (err) {
      setOpsError(err instanceof Error ? err.message : 'Could not delete promo code.');
    }
  };

  const handleRemoveAlert = async (alertId: string) => {
    try {
      await deleteRestockAlertOnBackend(alertId);
      setAlerts((prev) => prev.filter((a) => a.id !== alertId));
    } catch (err) {
      setOpsError(err instanceof Error ? err.message : 'Could not remove alert.');
    }
  };

  const handleUpdateReturnStatus = async (
    requestId: string,
    status: ReturnRequestStatus
  ) => {
    setUpdatingReturnId(requestId);
    setOpsError(null);
    setOpsNotice(null);
    try {
      const updated = await updateAdminReturnRequestOnBackend(requestId, { status });
      setReturnRequests((prev) =>
        prev.map((req) => (req.id === updated.id ? updated : req))
      );
      if (status === 'COMPLETED' && onRefreshStats) {
        await onRefreshStats();
      }
      setOpsNotice(
        `Updated ${updated.kind.toLowerCase()} request for #${updated.orderNumber} → ${updated.status}${status === 'COMPLETED' ? ' (inventory updated)' : ''}.`
      );
    } catch (err) {
      setOpsError(
        err instanceof Error ? err.message : 'Could not update return request.'
      );
    } finally {
      setUpdatingReturnId(null);
    }
  };

  return (
    <div className="flex flex-col gap-8">
      {(opsNotice || opsError) && (
        <div
          role={opsError ? 'alert' : 'status'}
          className={`px-4 py-3 font-body text-[12px] ${
            opsError
              ? 'bg-[#fee2e2] border border-[#991b1b]/30 text-[#991b1b]'
              : 'bg-[#C1FF00] text-[#101010] font-semibold'
          }`}
        >
          {opsError || opsNotice}
        </div>
      )}

      {/* Exports & Low Stock Alert Bar */}
      <section className="bg-[#101010] text-[#F1F0EA] p-5 sm:p-6 flex flex-col gap-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-white/15 pb-4">
          <div>
            <p className="font-body text-[11px] tracking-[0.04em] text-[#C1FF00]">
              OPS &amp; EXPORTS
            </p>
            <h3 className="mt-1 font-display font-black text-[22px] sm:text-[26px] tracking-[-0.03em]">
              INVENTORY HEALTH &amp; CSV REPORTS
            </h3>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleExportStockCsv}
              className="inline-flex items-center gap-1.5 bg-[#C1FF00] hover:bg-[#d2ff47] text-[#101010] px-3.5 py-2 font-body text-[11px] font-semibold tracking-[0.04em] cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              <span>EXPORT STOCK CSV</span>
            </button>
            <button
              type="button"
              onClick={handleExportWaitlistCsv}
              className="inline-flex items-center gap-1.5 border border-white/30 hover:border-[#C1FF00] text-[#F1F0EA] hover:text-[#C1FF00] px-3.5 py-2 font-body text-[11px] tracking-[0.04em] cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              <span>EXPORT WAITLIST CSV</span>
            </button>
          </div>
        </div>

        <div className="flex flex-col gap-3">
          <div className="flex items-center gap-2 font-body text-[11px] tracking-[0.04em] text-[#C1FF00]">
            <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
            <span>
              LOW-STOCK ALERTS ({lowStockProducts.length} AT ≤ {LOW_STOCK_THRESHOLD} UNITS)
            </span>
          </div>

          {lowStockProducts.length === 0 ? (
            <p className="font-body text-[12px] text-[#F1F0EA]/70">
              All catalog pieces are healthy above {LOW_STOCK_THRESHOLD} units.
            </p>
          ) : (
            <ul className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              {lowStockProducts.map((product) => {
                const count = getEffectiveProductStock(product, statsMap);
                const busy = quickRestockingId === product.id;
                return (
                  <li
                    key={product.id}
                    className="bg-[#1B1B1B] border border-white/15 p-3 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <p className="font-body text-[12px] font-semibold truncate">
                        {product.sku} · {product.name}
                      </p>
                      <p className="font-body text-[11px] text-[#fca5a5] tabular-nums">
                        {count === 0 ? 'OUT OF STOCK' : `${count} LEFT`}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleQuickRestock(product, 5)}
                        className="border border-white/25 hover:border-[#C1FF00] text-[#F1F0EA] hover:text-[#C1FF00] px-2.5 py-1 font-body text-[10px] tracking-[0.03em] cursor-pointer disabled:opacity-40"
                      >
                        +5
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleQuickRestock(product, 10)}
                        className="bg-[#C1FF00] hover:bg-[#d2ff47] text-[#101010] px-2.5 py-1 font-body text-[10px] font-semibold tracking-[0.03em] cursor-pointer disabled:opacity-40"
                      >
                        +10
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </section>

      {/* Bulk Catalog Editor (Prices + Per-Size Stock) */}
      <section className="bg-[#F8F7F3] border border-[#101010]/20 p-5 sm:p-6 flex flex-col gap-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[#101010]/15 pb-3">
          <div>
            <p className="font-body text-[11px] tracking-[0.04em] text-[#101010]/65">
              BATCH CATALOG &amp; INVENTORY
            </p>
            <h3 className="font-display font-black text-[22px] tracking-[-0.03em] text-[#101010]">
              {isRootAdmin ? 'BULK PRICE & PER-SIZE STOCK EDITOR' : 'BULK PER-SIZE STOCK EDITOR'}
            </h3>
          </div>
          <button
            type="button"
            disabled={savingBulk}
            onClick={() => void handleApplyBulkStock()}
            className="inline-flex items-center gap-1.5 bg-[#101010] hover:bg-[#262626] disabled:bg-[#101010]/40 text-[#C1FF00] px-4 py-2 font-body text-[11px] font-semibold tracking-[0.04em] cursor-pointer"
          >
            <PackagePlus className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{savingBulk ? 'SAVING...' : 'APPLY BULK UPDATES'}</span>
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse min-w-[680px]">
            <thead>
              <tr className="border-b border-[#101010]/20 font-body text-[10.5px] tracking-[0.04em] text-[#101010]/65">
                <th className="py-2 pr-3">GARMENT</th>
                <th className="py-2 pr-3 text-right">PRICE ($)</th>
                <th className="py-2 pr-3">PER-SIZE STOCK</th>
                <th className="py-2 text-right">TOTAL</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#101010]/10">
              {products.map((product) => {
                const currentTotal = getEffectiveProductStock(product, statsMap);
                const sizeMap = getEffectiveSizeStockMap(product, statsMap);
                const numericPrice = parsePrice(product.price);
                return (
                  <tr key={product.id} className="font-body text-[12px] text-[#101010] align-middle">
                    <td className="py-3 pr-3">
                      <p className="font-medium leading-tight">{product.name}</p>
                      <p className="text-[10.5px] text-[#101010]/60 tabular-nums mt-0.5">
                        {product.sku} · {product.category}
                      </p>
                    </td>
                    <td className="py-3 pr-3 text-right">
                      {isRootAdmin ? (
                        <input
                          type="number"
                          min={1}
                          step="0.01"
                          placeholder={String(numericPrice)}
                          aria-label={`New price in USD for ${product.name}`}
                          value={bulkPriceDrafts[product.id] ?? ''}
                          onChange={(e) =>
                            setBulkPriceDrafts((prev) => ({
                              ...prev,
                              [product.id]: e.target.value,
                            }))
                          }
                          className="w-20 bg-white border border-[#101010]/25 focus:border-[#101010] px-2 py-1 text-right tabular-nums text-[12px] focus:outline-none"
                        />
                      ) : (
                        <span className="tabular-nums text-[#101010]/75">{product.price}</span>
                      )}
                    </td>
                    <td className="py-3 pr-3">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {product.sizes.map((size) => {
                          const currentSizeQty = sizeMap?.[size] ?? '';
                          return (
                            <label
                              key={size}
                              className="inline-flex items-center gap-1 bg-white border border-[#101010]/20 px-1.5 py-0.5"
                            >
                              <span className="text-[10px] font-semibold text-[#101010]/70">
                                {size}
                              </span>
                              <input
                                type="number"
                                min={0}
                                max={100000}
                                placeholder={String(currentSizeQty)}
                                aria-label={`Stock for ${product.name} size ${size}`}
                                value={bulkSizeDrafts[product.id]?.[size] ?? ''}
                                onChange={(e) => {
                                  const nextVal = e.target.value;
                                  setBulkSizeDrafts((prev) => ({
                                    ...prev,
                                    [product.id]: {
                                      ...(prev[product.id] ?? {}),
                                      [size]: nextVal,
                                    },
                                  }));
                                }}
                                className="w-12 text-right tabular-nums text-[11px] bg-transparent focus:outline-none"
                              />
                            </label>
                          );
                        })}
                      </div>
                    </td>
                    <td className="py-3 text-right">
                      <input
                        type="number"
                        min={0}
                        max={100000}
                        placeholder={String(currentTotal)}
                        aria-label={`New total stock count for ${product.name}`}
                        value={bulkDrafts[product.id] ?? ''}
                        onChange={(e) =>
                          setBulkDrafts((prev) => ({
                            ...prev,
                            [product.id]: e.target.value,
                          }))
                        }
                        className="w-20 bg-white border border-[#101010]/25 focus:border-[#101010] px-2 py-1 text-right tabular-nums text-[12px] focus:outline-none"
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Promo Codes + Restock Demand */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        <section className="lg:col-span-7 bg-[#F8F7F3] border border-[#101010]/20 p-5 sm:p-6 flex flex-col gap-4">
          <div className="border-b border-[#101010]/15 pb-3 flex items-center gap-2">
            <Tag className="w-4 h-4 text-[#101010]" aria-hidden="true" />
            <h3 className="font-display font-black text-[22px] tracking-[-0.03em] text-[#101010]">
              PROMO CODES ({promos.length})
            </h3>
          </div>

          {isRootAdmin && (
            <form onSubmit={(e) => void handleCreatePromo(e)} className="grid grid-cols-2 sm:grid-cols-6 gap-2.5">
              <input
                type="text"
                placeholder="CODE (DROP10)"
                value={promoCode}
                onChange={(e) => setPromoCode(e.target.value.toUpperCase())}
                className="col-span-2 bg-white border border-[#101010]/25 px-3 py-2 font-body text-[11.5px] uppercase focus:outline-none focus:border-[#101010]"
              />
              <input
                type="text"
                placeholder="Label"
                value={promoLabel}
                onChange={(e) => setPromoLabel(e.target.value)}
                className="col-span-2 bg-white border border-[#101010]/25 px-3 py-2 font-body text-[11.5px] focus:outline-none focus:border-[#101010]"
              />
              <select
                value={promoType}
                onChange={(e) => setPromoType(e.target.value as PromoDiscountType)}
                className="col-span-1 bg-white border border-[#101010]/25 px-2 py-2 font-body text-[11px] focus:outline-none"
              >
                <option value="PERCENT">%</option>
                <option value="FIXED_CENTS">$</option>
              </select>
              <input
                type="number"
                min={1}
                placeholder="Val"
                value={promoValue}
                onChange={(e) => setPromoValue(e.target.value)}
                className="col-span-1 bg-white border border-[#101010]/25 px-2.5 py-2 font-body text-[11.5px] tabular-nums focus:outline-none"
              />
              <input
                type="number"
                min={0}
                placeholder="Min $"
                value={promoMinSpend}
                onChange={(e) => setPromoMinSpend(e.target.value)}
                className="col-span-1 sm:col-span-2 bg-white border border-[#101010]/25 px-2.5 py-2 font-body text-[11.5px] tabular-nums focus:outline-none"
              />
              <input
                type="number"
                min={1}
                placeholder="Max uses"
                value={promoMaxUses}
                onChange={(e) => setPromoMaxUses(e.target.value)}
                className="col-span-1 sm:col-span-2 bg-white border border-[#101010]/25 px-2.5 py-2 font-body text-[11.5px] tabular-nums focus:outline-none"
              />
              <button
                type="submit"
                disabled={savingPromo}
                className="col-span-2 bg-[#101010] hover:bg-[#262626] text-[#C1FF00] px-4 py-2 font-body text-[11px] font-semibold tracking-[0.04em] cursor-pointer"
              >
                {savingPromo ? 'SAVING...' : 'CREATE PROMO'}
              </button>
            </form>
          )}

          {promos.length === 0 ? (
            <p className="font-body text-[12.5px] text-[#101010]/65">
              No active promo codes yet. Create one above to run server-verified discounts.
            </p>
          ) : (
            <ul className="divide-y divide-[#101010]/15">
              {promos.map((promo) => (
                <li key={promo.code} className="py-3 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-body text-[12.5px] font-semibold text-[#101010]">
                      {promo.code}{' '}
                      <span className="font-normal text-[#101010]/70">
                        · {promo.type === 'PERCENT' ? `${promo.value}% OFF` : `${formatCurrency(promo.value / 100)} OFF`}
                      </span>
                    </p>
                    <p className="font-body text-[11px] text-[#101010]/65 tabular-nums">
                      Used {promo.usedCount}{promo.maxUses ? `/${promo.maxUses}` : ''}
                      {promo.minSubtotalCents > 0 ? ` · Min ${formatCurrency(promo.minSubtotalCents / 100)}` : ''}
                    </p>
                  </div>
                  {isRootAdmin && (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void handleTogglePromo(promo)}
                        className={`px-2.5 py-1 font-body text-[10px] tracking-[0.03em] border cursor-pointer ${
                          promo.active
                            ? 'bg-[#C1FF00] border-[#101010] text-[#101010] font-semibold'
                            : 'bg-white border-[#101010]/25 text-[#101010]/70'
                        }`}
                      >
                        {promo.active ? 'ACTIVE' : 'PAUSED'}
                      </button>
                      <button
                        type="button"
                        aria-label={`Delete promo ${promo.code}`}
                        onClick={() => void handleDeletePromo(promo.code)}
                        className="p-1.5 border border-[#101010]/20 hover:border-[#991b1b] text-[#101010]/70 hover:text-[#991b1b] cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="lg:col-span-5 bg-[#F8F7F3] border border-[#101010]/20 p-5 sm:p-6 flex flex-col gap-4">
          <div className="border-b border-[#101010]/15 pb-3 flex items-center gap-2">
            <Bell className="w-4 h-4 text-[#101010]" aria-hidden="true" />
            <h3 className="font-display font-black text-[22px] tracking-[-0.03em] text-[#101010]">
              RESTOCK ALERTS ({alerts.length})
            </h3>
          </div>

          {demand.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {demand.slice(0, 6).map((d) => (
                <span
                  key={`${d.productId}-${d.size}`}
                  className="bg-[#101010] text-[#C1FF00] px-2.5 py-1 font-body text-[10px] tracking-[0.03em] tabular-nums"
                >
                  {d.productName} ({d.size}) · {d.count}
                </span>
              ))}
            </div>
          )}

          {alerts.length === 0 ? (
            <p className="font-body text-[12.5px] text-[#101010]/65">
              No shopper restock alert requests yet.
            </p>
          ) : (
            <ul className="divide-y divide-[#101010]/15 max-h-[300px] overflow-y-auto">
              {alerts.map((alert) => (
                <li key={alert.id} className="py-2.5 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-body text-[12px] font-medium text-[#101010] truncate">
                      {alert.productName} · SIZE {alert.size}
                    </p>
                    <p className="font-body text-[11px] text-[#101010]/65 truncate">
                      {alert.email}{' '}
                      <span
                        className={`ml-1 font-semibold text-[9.5px] tracking-[0.04em] ${
                          alert.notifiedAtMs ? 'text-[#15803d]' : 'text-[#b45309]'
                        }`}
                      >
                        {alert.notifiedAtMs ? '· NOTIFIED' : '· WAITING'}
                      </span>
                    </p>
                  </div>
                  {isAdminManager && (
                    <button
                      type="button"
                      aria-label={`Remove restock alert for ${alert.email}`}
                      onClick={() => void handleRemoveAlert(alert.id)}
                      className="p-1.5 text-[#101010]/55 hover:text-[#991b1b] cursor-pointer shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {/* Return & Size Exchange Queue */}
      <section className="bg-[#F8F7F3] border border-[#101010]/20 p-5 sm:p-6 flex flex-col gap-4">
        <div className="border-b border-[#101010]/15 pb-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <RotateCcw className="w-4 h-4 text-[#101010]" aria-hidden="true" />
            <h3 className="font-display font-black text-[22px] tracking-[-0.03em] text-[#101010]">
              RETURN &amp; EXCHANGE QUEUE ({returnRequests.length})
            </h3>
          </div>
          <span className="font-body text-[10.5px] tracking-[0.04em] text-[#101010]/65 tabular-nums">
            {returnRequests.filter((r) => r.status === 'PENDING').length} PENDING
          </span>
        </div>

        {returnRequests.length === 0 ? (
          <p className="font-body text-[12.5px] text-[#101010]/65">
            No customer return or size exchange requests yet.
          </p>
        ) : (
          <ul className="divide-y divide-[#101010]/15">
            {returnRequests.map((req) => {
              const busy = updatingReturnId === req.id;
              return (
                <li
                  key={req.id}
                  className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-body text-[12px] font-semibold text-[#101010] tabular-nums">
                        #{req.orderNumber}
                      </span>
                      <span className="bg-[#101010] text-[#C1FF00] px-2 py-0.5 font-body text-[9.5px] tracking-[0.04em]">
                        {req.kind}
                      </span>
                      <span
                        className={`px-2 py-0.5 font-body text-[9.5px] tracking-[0.04em] border ${
                          req.status === 'APPROVED' || req.status === 'COMPLETED'
                            ? 'bg-[#C1FF00] border-[#101010] text-[#101010] font-semibold'
                            : req.status === 'DECLINED'
                              ? 'bg-[#fee2e2] border-[#991b1b]/40 text-[#991b1b]'
                              : 'bg-white border-[#101010]/25 text-[#101010]'
                        }`}
                      >
                        {req.status}
                      </span>
                      {req.stockAdjustedAtMs ? (
                        <span className="px-2 py-0.5 font-body text-[9.5px] tracking-[0.04em] bg-[#101010]/8 text-[#101010]/75 border border-[#101010]/20">
                          STOCK ADJUSTED
                        </span>
                      ) : null}
                    </div>
                    <p className="mt-1 font-body text-[12px] text-[#101010]">
                      {req.productName} · SIZE {req.size}
                      {req.colorName ? ` · ${req.colorName.toUpperCase()}` : ''}
                      {req.requestedSize ? ` → ${req.requestedSize}` : ''}
                    </p>
                    <p className="font-body text-[11px] text-[#101010]/65">
                      {req.customerName} ({req.customerEmail}) · “{req.reason}”
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    {req.status === 'PENDING' && (
                      <>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleUpdateReturnStatus(req.id, 'APPROVED')}
                          className="bg-[#C1FF00] hover:bg-[#d2ff47] border border-[#101010] text-[#101010] px-2.5 py-1 font-body text-[10px] font-semibold tracking-[0.04em] cursor-pointer disabled:opacity-40"
                        >
                          APPROVE
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleUpdateReturnStatus(req.id, 'DECLINED')}
                          className="border border-[#991b1b]/40 hover:bg-[#fee2e2] text-[#991b1b] px-2.5 py-1 font-body text-[10px] tracking-[0.04em] cursor-pointer disabled:opacity-40"
                        >
                          DECLINE
                        </button>
                      </>
                    )}
                    {req.status === 'APPROVED' && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleUpdateReturnStatus(req.id, 'COMPLETED')}
                        className="bg-[#101010] hover:bg-[#262626] text-[#C1FF00] px-2.5 py-1 font-body text-[10px] font-semibold tracking-[0.04em] cursor-pointer disabled:opacity-40"
                      >
                        COMPLETE
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
