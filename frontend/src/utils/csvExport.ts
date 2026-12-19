import type { ProductItem } from '../data/collection';
import type { ProductStatsRecord } from './adminOperations';
import {
  getEffectiveProductStock,
  getEffectiveSizeStockMap,
} from './adminOperations';
import type { ExclusiveWaitlistEntry } from './exclusiveWaitlist';

/**
 * Neutralizes spreadsheet formula injection (CWE-1236) and escapes RFC 4180 quotes/commas/newlines.
 */
export function escapeCsvCell(value: unknown): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function buildCsvDocument(headers: string[], rows: unknown[][]): string {
  const headerLine = headers.map(escapeCsvCell).join(',');
  const bodyLines = rows.map((row) => row.map(escapeCsvCell).join(','));
  return [headerLine, ...bodyLines].join('\r\n');
}

export function triggerCsvDownload(filename: string, csvContent: string): void {
  if (typeof document === 'undefined' || typeof URL === 'undefined') return;
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function formatStockInventoryCsv(
  products: ProductItem[],
  statsMap: Record<string, ProductStatsRecord>
): string {
  const headers = [
    'SKU',
    'Product ID',
    'Name',
    'Category',
    'Price',
    'Total Stock',
    'Size Breakdown',
    'Color Variants',
    'Exclusive',
  ];
  const rows = products.map((product) => {
    const total = getEffectiveProductStock(product, statsMap);
    const sizeMap = getEffectiveSizeStockMap(product, statsMap);
    const sizeSummary = sizeMap
      ? Object.entries(sizeMap)
          .map(([size, count]) => `${size}:${count}`)
          .join(' | ')
      : '';
    const variantSummary = product.colorVariants?.length
      ? product.colorVariants.map((v) => `${v.name} (${v.stock ?? 0})`).join(' | ')
      : '';
    return [
      product.sku,
      product.id,
      product.name,
      product.category,
      product.price,
      total,
      sizeSummary,
      variantSummary,
      product.isExclusive ? 'YES' : 'NO',
    ];
  });
  return buildCsvDocument(headers, rows);
}

export function formatWaitlistRosterCsv(entries: ExclusiveWaitlistEntry[]): string {
  const headers = [
    'User ID',
    'Customer Name',
    'Email',
    'Status',
    'Drop ID',
    'Orders',
    'Total Spent USD',
    'Units Bought',
    'Preferred Category',
    'Preferred Size',
    'Units Claimed',
    'Max Units',
    'Expires',
  ];
  const rows = entries.map((entry) => [
    entry.userId,
    entry.customerName,
    entry.email,
    entry.status,
    entry.dropId ?? '',
    entry.ordersCount,
    entry.totalSpent,
    entry.totalUnitsBought,
    entry.preferredCategory,
    entry.preferredSize,
    entry.unitsClaimed ?? 0,
    entry.maxUnits ?? '',
    entry.expiresAtMs ? new Date(entry.expiresAtMs).toISOString() : '',
  ]);
  return buildCsvDocument(headers, rows);
}
