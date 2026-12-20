import { type FormEvent } from 'react';
import {
  ArrowRight,
  Check,
  CheckSquare,
  Download,
  ExternalLink,
  Heart,
  MapPin,
  Minus,
  Plus,
  QrCode,
  RefreshCw,
  RotateCcw,
  Search,
  Square,
  Store,
  Truck,
  X,
} from 'lucide-react';
import type { ProductItem } from '../../data/collection';
import type { ShopLocation } from '../../data/shops';
import {
  formatOrderStatusLabel,
  getEffectiveSizeStockMap,
  ORDER_STATUS_OPTIONS,
  resolveBranchShortLabel,
  type OrderRecordSummary,
  type OrderStatus,
  type ProductStatsRecord,
  type StorefrontSummary,
} from '../../utils/adminOperations';
import type { BackendAuditEntry } from '../../utils/backendApi';
import { formatCurrency } from '../../utils/catalog';
import {
  buildGoogleMapsPinUrl,
  formatCoordinatesShort,
} from '../../utils/mapboxDelivery';
import {
  filterAdminOrders,
  getNextOrderStatusAction,
  getOrderWorkflowStepIndex,
  getOrderWorkflowSteps,
  summarizeOrderPipelineCounts,
  type AdminOrderFulfillmentFilter,
  type AdminOrderStatusFilter,
} from '../../utils/orderManagement';
import { formatShortTimestamp } from '../../utils/reviews';
import type { StudioRoleCapabilities } from '../../utils/rolePermissions';
import { ResponsiveImage } from '../ResponsiveImage';

export interface AdminRecordsTabProps {
  roleCaps: StudioRoleCapabilities;
  shops: ShopLocation[];
  statsMap: Record<string, ProductStatsRecord>;
  summary: StorefrontSummary;
  branchScopedOrders: OrderRecordSummary[];
  activeBranchFilter: string;
  codeInput: string;
  onChangeCodeInput: (val: string) => void;
  lookupLoading: boolean;
  lookupError: string | null;
  lookupAttemptedCode: string | null;
  matchedLookupOrder: OrderRecordSummary | null;
  onSubmitLookup: (event: FormEvent<HTMLFormElement>) => void;
  onClearLookup: () => void;
  onOpenQrScanner: (target: OrderRecordSummary | null) => void;
  updatingStockId: string | null;
  onAdjustStock: (product: ProductItem, nextStock: number) => void;
  onAdjustSizeStock: (
    product: ProductItem,
    size: string,
    nextSizeQty: number
  ) => void;
  onSplitStockBySize: (product: ProductItem, totalStock: number) => void;
  canUpdateSizeStock: boolean;
  onSelectProduct: (product: ProductItem) => void;
  updatingOrderId: string | null;
  cancellingOrderId: string | null;
  onOrderStatusChange: (
    orderId: string,
    status: OrderStatus,
    isLocalGuestPreview?: boolean
  ) => void;
  onCancelAndRestockOrder?: (order: OrderRecordSummary) => void;
  canCancelOrderHandler: boolean;
  exportingCsv: boolean;
  onExportCsv: () => void;
  recordsNotice: string | null;
  recordsError: string | null;
  orderStatusFilter: AdminOrderStatusFilter;
  onChangeOrderStatusFilter: (val: AdminOrderStatusFilter) => void;
  orderFulfillmentFilter: AdminOrderFulfillmentFilter;
  onChangeOrderFulfillmentFilter: (val: AdminOrderFulfillmentFilter) => void;
  orderSearchQuery: string;
  onChangeOrderSearchQuery: (val: string) => void;
  selectedOrderIds: string[];
  onChangeSelectedOrderIds: (
    updater: string[] | ((prev: string[]) => string[])
  ) => void;
  onToggleSelectOrder: (orderId: string) => void;
  bulkUpdatingOrders: boolean;
  onBulkOrderStatusChange: (
    nextStatus: OrderStatus,
    targetOrders: OrderRecordSummary[]
  ) => void;
  onSwitchToDispatch: () => void;
  auditLogs: BackendAuditEntry[];
  auditLoading: boolean;
  onRefreshAuditLogs: () => void;
}

export function AdminRecordsTab({
  roleCaps,
  shops,
  statsMap,
  summary,
  branchScopedOrders,
  activeBranchFilter,
  codeInput,
  onChangeCodeInput,
  lookupLoading,
  lookupError,
  lookupAttemptedCode,
  matchedLookupOrder,
  onSubmitLookup,
  onClearLookup,
  onOpenQrScanner,
  updatingStockId,
  onAdjustStock,
  onAdjustSizeStock,
  onSplitStockBySize,
  canUpdateSizeStock,
  onSelectProduct,
  updatingOrderId,
  cancellingOrderId,
  onOrderStatusChange,
  onCancelAndRestockOrder,
  canCancelOrderHandler,
  exportingCsv,
  onExportCsv,
  recordsNotice,
  recordsError,
  orderStatusFilter,
  onChangeOrderStatusFilter,
  orderFulfillmentFilter,
  onChangeOrderFulfillmentFilter,
  orderSearchQuery,
  onChangeOrderSearchQuery,
  selectedOrderIds,
  onChangeSelectedOrderIds,
  onToggleSelectOrder,
  bulkUpdatingOrders,
  onBulkOrderStatusChange,
  onSwitchToDispatch,
  auditLogs,
  auditLoading,
  onRefreshAuditLogs,
}: AdminRecordsTabProps) {
  const pipelineCounts = summarizeOrderPipelineCounts(branchScopedOrders);
  const filteredOrders = filterAdminOrders(branchScopedOrders, {
    statusFilter: orderStatusFilter,
    fulfillmentFilter: orderFulfillmentFilter,
    searchQuery: orderSearchQuery,
    branchFilter: activeBranchFilter,
  });
  const visibleIds = new Set(filteredOrders.map((o) => o.id));
  const selectedVisibleOrders = filteredOrders.filter((o) =>
    selectedOrderIds.includes(o.id)
  );
  const allVisibleSelected =
    filteredOrders.length > 0 &&
    filteredOrders.every((o) => selectedOrderIds.includes(o.id));

  const statusFilterOptions: Array<{
    key: AdminOrderStatusFilter;
    label: string;
    count: number;
  }> = [
    { key: 'ALL', label: 'ALL', count: pipelineCounts.ALL },
    { key: 'ACTIVE', label: 'ACTIVE QUEUE', count: pipelineCounts.ACTIVE },
    { key: 'CONFIRMED', label: 'CONFIRMED', count: pipelineCounts.CONFIRMED },
    { key: 'PROCESSING', label: 'PREPARING', count: pipelineCounts.PROCESSING },
    {
      key: 'READY_FOR_PICKUP',
      label: 'READY PICK UP',
      count: pipelineCounts.READY_FOR_PICKUP,
    },
    {
      key: 'OUT_FOR_DELIVERY',
      label: 'OUT DELIVERY',
      count: pipelineCounts.OUT_FOR_DELIVERY,
    },
    { key: 'COMPLETED', label: 'COMPLETED', count: pipelineCounts.COMPLETED },
    { key: 'CANCELLED', label: 'CANCELLED', count: pipelineCounts.CANCELLED },
  ];

  const fulfillmentFilterOptions: Array<{
    key: AdminOrderFulfillmentFilter;
    label: string;
    count: number;
  }> = [
    { key: 'ALL', label: 'ALL FULFILLMENT', count: pipelineCounts.ALL },
    { key: 'PICKUP', label: 'STUDIO PICK UP', count: pipelineCounts.PICKUP },
    {
      key: 'DELIVERY',
      label: 'COURIER DELIVERY',
      count: pipelineCounts.DELIVERY,
    },
  ];

  return (
    <div className="flex flex-col gap-8">
      {/* Team Purchase Verification Code Cross-Check */}
      <section
        aria-labelledby="records-verify-code-heading"
        className="bg-[#101010] text-[#F1F0EA] border border-[#101010] p-5 sm:p-6 flex flex-col gap-5"
      >
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 border-b border-white/15 pb-4">
          <div>
            <p className="inline-flex items-center gap-1.5 font-body text-[11px] tracking-[0.04em] text-[#C1FF00]">
              <QrCode className="w-3.5 h-3.5" aria-hidden="true" />
              <span>PICK UP &amp; CARRIER ARRIVAL CROSS-CHECK</span>
            </p>
            <h3
              id="records-verify-code-heading"
              className="mt-1 font-display font-black text-[22px] sm:text-[26px] tracking-[-0.03em] text-[#F1F0EA]"
            >
              VERIFY CUSTOMER PURCHASE CODE
            </h3>
          </div>
          <button
            type="button"
            data-testid="open-global-qr-scanner-btn"
            onClick={() => onOpenQrScanner(null)}
            className="inline-flex items-center justify-center gap-2 bg-[#C1FF00] hover:bg-[#d2ff47] text-[#101010] px-4 py-2.5 font-body text-[11.5px] font-semibold tracking-[0.04em] transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <QrCode className="w-4 h-4" aria-hidden="true" />
            <span>SCAN ACCOUNT QR CODE</span>
          </button>
        </div>

        <p className="font-body text-[12px] text-[#F1F0EA]/70">
          Scan the QR pass from a customer&apos;s Account or Receipt (works for both Studio Pick Up &amp; Courier Delivery), or enter their code manually below.
        </p>

        <form
          onSubmit={onSubmitLookup}
          noValidate
          className="flex flex-col sm:flex-row gap-2.5"
        >
          <label htmlFor="team-verify-code-input" className="sr-only">
            Customer verification code
          </label>
          <input
            id="team-verify-code-input"
            type="text"
            maxLength={24}
            value={codeInput}
            onChange={(e) => onChangeCodeInput(e.target.value.toUpperCase())}
            placeholder="ENTER CODE (E.G. BRN-7K4M9P OR 7K4M9P)"
            className="flex-1 bg-[#1B1B1B] border border-white/25 focus:border-[#C1FF00] px-4 py-3 font-body text-[13px] tracking-[0.05em] text-[#F1F0EA] placeholder:text-[#F1F0EA]/40 focus:outline-none uppercase"
          />
          <button
            type="submit"
            disabled={lookupLoading}
            className="inline-flex items-center justify-center gap-2 bg-[#C1FF00] hover:bg-[#d2ff47] text-[#101010] px-5 py-3 font-body text-[12px] font-semibold tracking-[0.04em] transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
          >
            <Search className="w-4 h-4" aria-hidden="true" />
            <span>{lookupLoading ? 'CHECKING...' : 'LOOKUP CODE'}</span>
          </button>
          {(codeInput || matchedLookupOrder || lookupAttemptedCode) && (
            <button
              type="button"
              onClick={onClearLookup}
              className="border border-white/25 hover:border-[#C1FF00] hover:text-[#C1FF00] text-[#F1F0EA] px-4 py-3 font-body text-[12px] tracking-[0.04em] transition-colors cursor-pointer whitespace-nowrap"
            >
              CLEAR
            </button>
          )}
        </form>

        {lookupError && (
          <p
            role="alert"
            className="font-body text-[12px] text-[#fca5a5] bg-[#7f1d1d]/40 border border-[#f87171]/40 px-3.5 py-2.5"
          >
            {lookupError}
          </p>
        )}

        {!lookupLoading &&
          lookupAttemptedCode &&
          !matchedLookupOrder &&
          !lookupError && (
            <div
              role="status"
              className="bg-[#1B1B1B] border border-white/20 p-4 font-body text-[13px] text-[#F1F0EA]/80"
            >
              No recorded order matches code{' '}
              <span className="text-[#C1FF00] font-semibold">
                {lookupAttemptedCode}
              </span>
              . Ask the customer to double-check their confirmation receipt.
            </div>
          )}

        {matchedLookupOrder && (
          <div
            data-testid="verified-order-result"
            className="bg-[#F8F7F3] text-[#101010] border-2 border-[#C1FF00] p-4 sm:p-5 flex flex-col gap-4"
          >
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#101010]/15 pb-3">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="bg-[#101010] text-[#C1FF00] px-2.5 py-1 font-body text-[11px] font-semibold tracking-[0.04em] tabular-nums">
                    CODE {matchedLookupOrder.verificationCode}
                  </span>
                  <span className="border border-[#101010] bg-white text-[#101010] px-2 py-0.5 font-body text-[10px] font-semibold tracking-[0.04em]">
                    BRANCH:{' '}
                    {matchedLookupOrder.branchName ||
                      resolveBranchShortLabel(matchedLookupOrder.branchId, shops)}
                  </span>
                  <span className="bg-[#C1FF00] text-[#101010] px-2.5 py-1 font-body text-[10px] font-semibold tracking-[0.04em]">
                    {matchedLookupOrder.fulfillmentType === 'PICKUP'
                      ? 'STUDIO PICK UP · PAY AT COUNTER'
                      : typeof matchedLookupOrder.driverDeliveryFee === 'number' &&
                          matchedLookupOrder.driverDeliveryFee > 0
                        ? `DELIVERY (${matchedLookupOrder.deliveryDistanceKm ?? 0} KM) · ${formatCurrency(matchedLookupOrder.driverDeliveryFee)} TO DRIVER`
                        : 'DELIVERY · DRIVER FEE PAID TO DRIVER'}
                  </span>
                  {matchedLookupOrder.isLocalGuestPreview && (
                    <span className="bg-[#E8E7E0] border border-[#101010] text-[#101010] px-2 py-0.5 font-body text-[10px] font-semibold tracking-[0.04em]">
                      LOCAL GUEST PREVIEW (THIS BROWSER)
                    </span>
                  )}
                  <span className="font-body text-[11px] text-[#101010]/65 tabular-nums">
                    ORDER #{matchedLookupOrder.orderNumber}
                  </span>
                </div>
                <p className="mt-2 font-display font-black text-[18px] tracking-[-0.02em] text-[#101010]">
                  {matchedLookupOrder.customerName.toUpperCase()}
                </p>
                <p className="font-body text-[12px] text-[#101010]/75">
                  {matchedLookupOrder.email} · {matchedLookupOrder.shippingAddress}
                </p>
                {matchedLookupOrder.deliveryCoordinates && (
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1 bg-white border border-[#101010]/20 px-2 py-0.5 font-body text-[10.5px] text-[#101010] tabular-nums">
                      <MapPin className="w-3 h-3" aria-hidden="true" />
                      <span>
                        {formatCoordinatesShort(
                          matchedLookupOrder.deliveryCoordinates
                        )}
                      </span>
                    </span>
                    <a
                      href={buildGoogleMapsPinUrl(
                        matchedLookupOrder.deliveryCoordinates
                      )}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 bg-[#101010] hover:bg-[#262626] text-[#C1FF00] px-2.5 py-1 font-body text-[10px] font-semibold tracking-[0.04em]"
                    >
                      <span>OPEN DROP-OFF PIN IN MAPS</span>
                      <ExternalLink className="w-3 h-3" aria-hidden="true" />
                    </a>
                  </div>
                )}
              </div>

              <div className="flex flex-col items-end gap-2 shrink-0">
                <div className="text-right">
                  <span className="block font-body text-[10px] tracking-[0.04em] text-[#101010]/65">
                    {matchedLookupOrder.fulfillmentType === 'PICKUP'
                      ? 'COLLECT AT PICK UP'
                      : 'GOODS TOTAL (TO BERNOS)'}
                  </span>
                  <span className="font-display font-black text-[22px] text-[#101010] tabular-nums">
                    {formatCurrency(matchedLookupOrder.total)}
                  </span>
                  {matchedLookupOrder.fulfillmentType === 'DELIVERY' &&
                    typeof matchedLookupOrder.driverDeliveryFee === 'number' &&
                    matchedLookupOrder.driverDeliveryFee > 0 && (
                      <span className="block font-body text-[11px] text-[#101010]/75 tabular-nums">
                        + {formatCurrency(matchedLookupOrder.driverDeliveryFee)}{' '}
                        driver fee ({matchedLookupOrder.deliveryDistanceKm ?? 0} km)
                      </span>
                    )}
                </div>
                <div className="flex flex-wrap items-center justify-end gap-2">
                  <select
                    aria-label={`Fulfillment status for verified order ${matchedLookupOrder.orderNumber}`}
                    disabled={
                      updatingOrderId === matchedLookupOrder.id ||
                      (!roleCaps.canModifyFinalizedOrders &&
                        (matchedLookupOrder.status === 'COMPLETED' ||
                          matchedLookupOrder.status === 'CANCELLED'))
                    }
                    value={matchedLookupOrder.status}
                    onChange={(e) =>
                      onOrderStatusChange(
                        matchedLookupOrder.id,
                        e.target.value as OrderStatus,
                        Boolean(matchedLookupOrder.isLocalGuestPreview)
                      )
                    }
                    className="bg-white border border-[#101010] px-2.5 py-1.5 font-body text-[11px] tracking-[0.03em] text-[#101010] cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {ORDER_STATUS_OPTIONS.filter(
                      (statusOpt) =>
                        roleCaps.canCancelAndRestockOrders ||
                        statusOpt !== 'CANCELLED'
                    ).map((statusOpt) => (
                      <option key={statusOpt} value={statusOpt}>
                        {formatOrderStatusLabel(statusOpt)}
                      </option>
                    ))}
                  </select>

                  <button
                    type="button"
                    disabled={
                      updatingOrderId === matchedLookupOrder.id ||
                      matchedLookupOrder.status === 'COMPLETED' ||
                      matchedLookupOrder.status === 'CANCELLED'
                    }
                    onClick={() =>
                      onOrderStatusChange(
                        matchedLookupOrder.id,
                        'COMPLETED',
                        Boolean(matchedLookupOrder.isLocalGuestPreview)
                      )
                    }
                    className="inline-flex items-center gap-1.5 bg-[#101010] hover:bg-[#262626] disabled:bg-[#C1FF00] disabled:text-[#101010] text-[#C1FF00] px-3 py-1.5 font-body text-[10.5px] font-semibold tracking-[0.04em] cursor-pointer disabled:cursor-default whitespace-nowrap"
                  >
                    <Check className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>
                      {matchedLookupOrder.status === 'COMPLETED'
                        ? 'HANDED OFF · COMPLETED'
                        : matchedLookupOrder.status === 'CANCELLED'
                          ? 'ORDER CANCELLED'
                          : 'MARK HANDED OFF & SETTLED'}
                    </span>
                  </button>

                  {roleCaps.canCancelAndRestockOrders &&
                    canCancelOrderHandler &&
                    onCancelAndRestockOrder &&
                    !matchedLookupOrder.isLocalGuestPreview &&
                    matchedLookupOrder.status !== 'CANCELLED' &&
                    matchedLookupOrder.status !== 'COMPLETED' && (
                      <button
                        type="button"
                        disabled={cancellingOrderId === matchedLookupOrder.id}
                        onClick={() =>
                          onCancelAndRestockOrder(matchedLookupOrder)
                        }
                        className="inline-flex items-center gap-1.5 border border-[#991b1b]/50 hover:bg-[#991b1b] hover:text-white text-[#991b1b] px-3 py-1.5 font-body text-[10.5px] font-semibold tracking-[0.04em] cursor-pointer disabled:opacity-50 whitespace-nowrap"
                      >
                        <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>
                          {cancellingOrderId === matchedLookupOrder.id
                            ? 'RESTOCKING...'
                            : 'CANCEL & RESTOCK'}
                        </span>
                      </button>
                    )}
                </div>
              </div>
            </div>

            <div>
              <p className="font-body text-[11px] font-semibold tracking-[0.04em] text-[#101010]/70 mb-2">
                PURCHASED GOODS TO HAND OFF ({matchedLookupOrder.itemCount} PIECE
                {matchedLookupOrder.itemCount === 1 ? '' : 'S'})
              </p>
              <ul className="divide-y divide-[#101010]/15 bg-white border border-[#101010]/15">
                {matchedLookupOrder.items.map((item, idx) => (
                  <li
                    key={`${matchedLookupOrder.id}-${item.productId}-${item.size}-${idx}`}
                    className="px-3.5 py-2.5 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <p className="font-body text-[13px] font-medium text-[#101010]">
                        {item.name}
                      </p>
                      <p className="font-body text-[11px] text-[#101010]/65 tabular-nums">
                        SKU {item.sku} · SIZE {item.size}
                        {item.colorName ? ` · ${item.colorName.toUpperCase()}` : ''} · QTY{' '}
                        {item.quantity}
                      </p>
                    </div>
                    <span className="font-body text-[13px] font-semibold text-[#101010] tabular-nums shrink-0">
                      {formatCurrency(item.lineTotal)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        )}
      </section>

      {/* Per-SKU Inventory, Sales & Likes Table */}
      <section
        aria-labelledby="records-inventory-heading"
        className="bg-[#F8F7F3] border border-[#101010]/20 p-5 sm:p-6 flex flex-col gap-4"
      >
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2 border-b border-[#101010]/15 pb-4">
          <div>
            <p className="font-body text-[11px] tracking-[0.04em] text-[#101010]/65">
              LIVE SKU BREAKDOWN
            </p>
            <h3
              id="records-inventory-heading"
              className="mt-0.5 font-display font-black text-[22px] sm:text-[26px] tracking-[-0.03em] text-[#101010]"
            >
              {roleCaps.canViewFinancialMetrics
                ? 'INVENTORY, SALES & LIKES LEDGER'
                : 'INVENTORY STOCK & LIKES LEDGER'}
            </h3>
          </div>
          <p className="font-body text-[12px] text-[#101010]/70 tabular-nums">
            TOTAL INVENTORY: {summary.totalInventoryUnits} UNITS ·{' '}
            {summary.totalLikesCount} LIKES
          </p>
        </div>

        <div className="divide-y divide-[#101010]/15">
          {summary.perProductMetrics.map(
            ({ product, stock, salesCount, revenueTotal, likesCount }) => {
              const activeSizeStock = getEffectiveSizeStockMap(product, statsMap);

              return (
                <div key={product.id} className="py-4 flex flex-col gap-3">
                  <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                    <div className="flex items-center gap-3.5 min-w-0">
                      <ResponsiveImage
                        src={product.image}
                        alt={product.alt}
                        sizes="48px"
                        className="w-12 h-14 object-cover bg-[#D8D7D2] shrink-0"
                      />
                      <div className="min-w-0">
                        <button
                          type="button"
                          onClick={() => onSelectProduct(product)}
                          className="font-body text-[14px] font-medium text-[#101010] hover:underline underline-offset-4 text-left cursor-pointer truncate block"
                        >
                          {product.name}
                        </button>
                        <p className="font-body text-[11px] text-[#101010]/65 tabular-nums">
                          SKU {product.sku} · {product.category} · {product.price}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-4 sm:gap-6">
                      <div className="flex items-center gap-2">
                        <span className="font-body text-[10px] tracking-[0.04em] text-[#101010]/65">
                          INVENTORY
                        </span>
                        {activeSizeStock ? (
                          <span className="bg-[#101010] text-[#C1FF00] px-2.5 py-1 font-body text-[11px] font-semibold tabular-nums">
                            {stock} TOTAL (BY SIZE)
                          </span>
                        ) : (
                          <>
                            <div className="inline-flex items-center border border-[#101010]/25 bg-white">
                              <button
                                type="button"
                                disabled={
                                  updatingStockId === product.id || stock <= 0
                                }
                                onClick={() => onAdjustStock(product, stock - 1)}
                                aria-label={`Decrease inventory for ${product.name}`}
                                className="w-8 h-8 flex items-center justify-center hover:bg-[#101010] hover:text-[#C1FF00] transition-colors cursor-pointer disabled:opacity-40"
                              >
                                <Minus className="w-3.5 h-3.5" />
                              </button>
                              <span className="min-w-[42px] text-center font-body text-[13px] tabular-nums px-1.5">
                                {stock}
                              </span>
                              <button
                                type="button"
                                disabled={updatingStockId === product.id}
                                onClick={() => onAdjustStock(product, stock + 1)}
                                aria-label={`Increase inventory for ${product.name}`}
                                className="w-8 h-8 flex items-center justify-center hover:bg-[#101010] hover:text-[#C1FF00] transition-colors cursor-pointer disabled:opacity-40"
                              >
                                <Plus className="w-3.5 h-3.5" />
                              </button>
                            </div>
                            {canUpdateSizeStock && (
                              <button
                                type="button"
                                disabled={updatingStockId === product.id}
                                onClick={() => onSplitStockBySize(product, stock)}
                                className="border border-[#101010]/25 hover:border-[#101010] bg-white px-2 py-1.5 font-body text-[9.5px] tracking-[0.03em] text-[#101010] cursor-pointer whitespace-nowrap disabled:opacity-40"
                              >
                                SPLIT BY SIZE
                              </button>
                            )}
                          </>
                        )}
                      </div>

                      <div className="min-w-[84px]">
                        <span className="block font-body text-[10px] tracking-[0.04em] text-[#101010]/60">
                          {roleCaps.canViewFinancialMetrics ? 'SALES' : 'UNITS SOLD'}
                        </span>
                        <span className="font-body text-[13px] text-[#101010] tabular-nums">
                          {roleCaps.canViewFinancialMetrics
                            ? `${formatCurrency(revenueTotal)} (${salesCount})`
                            : `${salesCount} PCS`}
                        </span>
                      </div>

                      <div className="min-w-[56px]">
                        <span className="block font-body text-[10px] tracking-[0.04em] text-[#101010]/60">
                          LIKES
                        </span>
                        <span className="inline-flex items-center gap-1 font-body text-[13px] text-[#101010] tabular-nums">
                          <Heart
                            className="w-3.5 h-3.5 text-[#101010]"
                            aria-hidden="true"
                          />
                          <span>{likesCount}</span>
                        </span>
                      </div>
                    </div>
                  </div>

                  {activeSizeStock && canUpdateSizeStock && (
                    <div className="pl-0 md:pl-[62px] flex flex-wrap items-center gap-2">
                      {product.sizes.map((size) => {
                        const sizeQty = activeSizeStock[size] ?? 0;
                        return (
                          <div
                            key={size}
                            className="inline-flex items-center border border-[#101010]/20 bg-white"
                          >
                            <span className="px-2 py-1 bg-[#E8E7E0] font-body text-[10px] font-semibold tracking-[0.03em] text-[#101010]">
                              {size}
                            </span>
                            <button
                              type="button"
                              disabled={
                                updatingStockId === product.id || sizeQty <= 0
                              }
                              onClick={() =>
                                onAdjustSizeStock(product, size, sizeQty - 1)
                              }
                              aria-label={`Decrease ${product.name} size ${size} stock`}
                              className="w-6 h-7 flex items-center justify-center hover:bg-[#101010] hover:text-[#C1FF00] transition-colors cursor-pointer disabled:opacity-35"
                            >
                              <Minus className="w-3 h-3" />
                            </button>
                            <span className="min-w-[26px] text-center font-body text-[11px] tabular-nums px-1">
                              {sizeQty}
                            </span>
                            <button
                              type="button"
                              disabled={updatingStockId === product.id}
                              onClick={() =>
                                onAdjustSizeStock(product, size, sizeQty + 1)
                              }
                              aria-label={`Increase ${product.name} size ${size} stock`}
                              className="w-6 h-7 flex items-center justify-center hover:bg-[#101010] hover:text-[#C1FF00] transition-colors cursor-pointer disabled:opacity-35"
                            >
                              <Plus className="w-3 h-3" />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            }
          )}
        </div>
      </section>

      {/* Customer Orders Pipeline Management */}
      {roleCaps.canViewFullOrdersDirectory ? (
        <section
          aria-labelledby="records-orders-heading"
          data-testid="admin-customer-orders-section"
          className="bg-[#F8F7F3] border border-[#101010]/20 p-5 sm:p-6 flex flex-col gap-4"
        >
          <div className="border-b border-[#101010]/15 pb-3 flex flex-wrap items-end justify-between gap-3">
            <div>
              <p className="font-body text-[11px] tracking-[0.04em] text-[#101010]/65">
                STAGE PIPELINE &amp; PICK UP VERIFICATION
              </p>
              <h3
                id="records-orders-heading"
                className="mt-0.5 font-display font-black text-[22px] tracking-[-0.03em] text-[#101010]"
              >
                CUSTOMER ORDERS ({branchScopedOrders.length})
              </h3>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => onOpenQrScanner(null)}
                className="inline-flex items-center gap-1.5 bg-[#C1FF00] hover:bg-[#d2ff47] border border-[#101010] text-[#101010] px-3.5 py-2 font-body text-[11px] font-semibold tracking-[0.04em] cursor-pointer whitespace-nowrap"
              >
                <QrCode className="w-3.5 h-3.5" aria-hidden="true" />
                <span>SCAN QR TO MATCH</span>
              </button>

              {roleCaps.canExportOrdersCsv && (
                <button
                  type="button"
                  disabled={exportingCsv}
                  onClick={onExportCsv}
                  className="inline-flex items-center gap-1.5 bg-[#101010] hover:bg-[#262626] text-[#C1FF00] px-3.5 py-2 font-body text-[11px] font-semibold tracking-[0.04em] cursor-pointer disabled:opacity-50 whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>
                    {exportingCsv ? 'EXPORTING CSV...' : 'EXPORT ORDERS CSV'}
                  </span>
                </button>
              )}
            </div>
          </div>

          {recordsNotice && (
            <p
              role="status"
              className="bg-[#C1FF00]/40 border border-[#101010] px-3.5 py-2 font-body text-[12px] text-[#101010]"
            >
              {recordsNotice}
            </p>
          )}

          {recordsError && (
            <p
              role="alert"
              className="bg-[#fee2e2] border border-[#991b1b]/30 px-3.5 py-2 font-body text-[12px] text-[#991b1b]"
            >
              {recordsError}
            </p>
          )}

          {branchScopedOrders.length === 0 ? (
            <p className="font-body text-[13px] leading-[1.5] text-[#101010]/70 py-2">
              No signed-in customer orders recorded for this branch scope yet. Verified checkout orders will appear here automatically with live stage filters and QR verification.
            </p>
          ) : (
            <div className="flex flex-col gap-3.5">
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
                <div className="flex flex-wrap gap-1.5">
                  {fulfillmentFilterOptions.map((opt) => {
                    const active = orderFulfillmentFilter === opt.key;
                    return (
                      <button
                        key={opt.key}
                        type="button"
                        aria-pressed={active}
                        onClick={() => onChangeOrderFulfillmentFilter(opt.key)}
                        className={`px-3 py-1.5 font-body text-[10.5px] font-semibold tracking-[0.04em] border transition-colors cursor-pointer tabular-nums ${
                          active
                            ? 'bg-[#101010] text-[#C1FF00] border-[#101010]'
                            : 'bg-white text-[#101010] border-[#101010]/25 hover:border-[#101010]'
                        }`}
                      >
                        {opt.label} ({opt.count})
                      </button>
                    );
                  })}
                </div>

                <div className="relative flex-1 lg:max-w-[360px]">
                  <label htmlFor="admin-orders-search-input" className="sr-only">
                    Search customer orders
                  </label>
                  <Search
                    className="w-3.5 h-3.5 text-[#101010]/55 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                    aria-hidden="true"
                  />
                  <input
                    id="admin-orders-search-input"
                    type="text"
                    value={orderSearchQuery}
                    onChange={(e) => onChangeOrderSearchQuery(e.target.value)}
                    placeholder="SEARCH ORDER #, CODE, NAME, ITEM..."
                    className="w-full bg-white border border-[#101010]/25 focus:border-[#101010] pl-8 pr-8 py-2 font-body text-[11.5px] tracking-[0.03em] text-[#101010] outline-none"
                  />
                  {orderSearchQuery && (
                    <button
                      type="button"
                      aria-label="Clear order search"
                      onClick={() => onChangeOrderSearchQuery('')}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#101010]/55 hover:text-[#101010] cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              <div
                role="tablist"
                aria-label="Filter orders by fulfillment stage"
                className="flex flex-wrap gap-1.5 pb-1 border-b border-[#101010]/15"
              >
                {statusFilterOptions.map((tab) => {
                  const active = orderStatusFilter === tab.key;
                  return (
                    <button
                      key={tab.key}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => onChangeOrderStatusFilter(tab.key)}
                      className={`px-2.5 py-1.5 font-body text-[10px] font-semibold tracking-[0.04em] border transition-colors cursor-pointer tabular-nums ${
                        active
                          ? 'bg-[#C1FF00] text-[#101010] border-[#101010]'
                          : 'bg-[#E8E7E0] text-[#101010]/80 border-transparent hover:border-[#101010]/30'
                      }`}
                    >
                      {tab.label} ({tab.count})
                    </button>
                  );
                })}
              </div>

              {filteredOrders.length > 0 && (
                <div className="bg-[#E8E7E0] border border-[#101010]/20 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
                  <div className="flex items-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => {
                        if (allVisibleSelected) {
                          onChangeSelectedOrderIds((prev) =>
                            prev.filter((id) => !visibleIds.has(id))
                          );
                        } else {
                          onChangeSelectedOrderIds((prev) =>
                            Array.from(
                              new Set([
                                ...prev,
                                ...filteredOrders.map((o) => o.id),
                              ])
                            )
                          );
                        }
                      }}
                      className="inline-flex items-center gap-1.5 font-body text-[10.5px] font-semibold tracking-[0.04em] text-[#101010] cursor-pointer"
                    >
                      {allVisibleSelected ? (
                        <CheckSquare
                          className="w-4 h-4 text-[#101010]"
                          aria-hidden="true"
                        />
                      ) : (
                        <Square
                          className="w-4 h-4 text-[#101010]/70"
                          aria-hidden="true"
                        />
                      )}
                      <span>
                        {allVisibleSelected
                          ? 'DESELECT VISIBLE'
                          : `SELECT ALL (${filteredOrders.length})`}
                      </span>
                    </button>
                    <span className="font-body text-[10.5px] text-[#101010]/65 tabular-nums">
                      SHOWING {filteredOrders.length} OF {branchScopedOrders.length}
                    </span>
                  </div>

                  {selectedVisibleOrders.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="bg-[#101010] text-[#C1FF00] px-2 py-1 font-body text-[10px] font-semibold tracking-[0.04em] tabular-nums">
                        {selectedVisibleOrders.length} SELECTED
                      </span>
                      <button
                        type="button"
                        disabled={bulkUpdatingOrders}
                        onClick={() =>
                          onBulkOrderStatusChange(
                            'PROCESSING',
                            selectedVisibleOrders
                          )
                        }
                        className="bg-white border border-[#101010] hover:bg-[#101010] hover:text-[#C1FF00] px-2.5 py-1 font-body text-[10px] font-semibold tracking-[0.03em] cursor-pointer disabled:opacity-45"
                      >
                        SET PREPARING
                      </button>
                      <button
                        type="button"
                        disabled={bulkUpdatingOrders}
                        onClick={() =>
                          onBulkOrderStatusChange(
                            'READY_FOR_PICKUP',
                            selectedVisibleOrders
                          )
                        }
                        className="bg-white border border-[#101010] hover:bg-[#101010] hover:text-[#C1FF00] px-2.5 py-1 font-body text-[10px] font-semibold tracking-[0.03em] cursor-pointer disabled:opacity-45"
                      >
                        READY PICK UP
                      </button>
                      <button
                        type="button"
                        disabled={bulkUpdatingOrders}
                        onClick={() =>
                          onBulkOrderStatusChange(
                            'OUT_FOR_DELIVERY',
                            selectedVisibleOrders
                          )
                        }
                        className="bg-white border border-[#101010] hover:bg-[#101010] hover:text-[#C1FF00] px-2.5 py-1 font-body text-[10px] font-semibold tracking-[0.03em] cursor-pointer disabled:opacity-45"
                      >
                        OUT DELIVERY
                      </button>
                      <button
                        type="button"
                        disabled={bulkUpdatingOrders}
                        onClick={() =>
                          onBulkOrderStatusChange(
                            'COMPLETED',
                            selectedVisibleOrders
                          )
                        }
                        className="bg-[#C1FF00] border border-[#101010] hover:bg-[#d2ff47] text-[#101010] px-2.5 py-1 font-body text-[10px] font-semibold tracking-[0.03em] cursor-pointer disabled:opacity-45"
                      >
                        MARK HANDED OFF
                      </button>
                      <button
                        type="button"
                        onClick={() => onChangeSelectedOrderIds([])}
                        className="px-2 py-1 font-body text-[10px] text-[#101010]/70 hover:text-[#101010] cursor-pointer"
                      >
                        CLEAR
                      </button>
                    </div>
                  )}
                </div>
              )}

              {filteredOrders.length === 0 ? (
                <div className="bg-white border border-[#101010]/15 p-5 flex flex-col items-start gap-2.5">
                  <p className="font-body text-[12.5px] text-[#101010]/80">
                    No customer orders match the selected stage or search filter.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      onChangeOrderStatusFilter('ALL');
                      onChangeOrderFulfillmentFilter('ALL');
                      onChangeOrderSearchQuery('');
                    }}
                    className="bg-[#101010] text-[#C1FF00] px-3 py-1.5 font-body text-[10.5px] font-semibold tracking-[0.04em] cursor-pointer"
                  >
                    RESET ORDER FILTERS
                  </button>
                </div>
              ) : (
                <ul className="flex flex-col gap-3">
                  {filteredOrders.map((order) => {
                    const isSelected = selectedOrderIds.includes(order.id);
                    const nextAction = getNextOrderStatusAction(
                      order.status,
                      order.fulfillmentType
                    );
                    const workflowSteps = getOrderWorkflowSteps(
                      order.fulfillmentType
                    );
                    const activeStepIdx = getOrderWorkflowStepIndex(
                      order.status,
                      order.fulfillmentType
                    );

                    return (
                      <li
                        key={order.id}
                        className={`bg-white border p-4 flex flex-col gap-3 transition-colors ${
                          isSelected
                            ? 'border-[#101010] ring-1 ring-[#101010]'
                            : 'border-[#101010]/20'
                        }`}
                      >
                        <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-3">
                          <div className="flex items-start gap-3 min-w-0 flex-1">
                            <button
                              type="button"
                              aria-label={`Select order ${order.orderNumber}`}
                              aria-pressed={isSelected}
                              onClick={() => onToggleSelectOrder(order.id)}
                              className="mt-0.5 text-[#101010] cursor-pointer shrink-0"
                            >
                              {isSelected ? (
                                <CheckSquare className="w-4 h-4" />
                              ) : (
                                <Square className="w-4 h-4 text-[#101010]/50 hover:text-[#101010]" />
                              )}
                            </button>

                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <p className="font-display font-black text-[15px] tracking-[-0.02em] text-[#101010] tabular-nums">
                                  #{order.orderNumber} ·{' '}
                                  {order.customerName.toUpperCase()}
                                </p>
                                <span className="bg-[#E8E7E0] border border-[#101010]/25 text-[#101010] px-2 py-0.5 font-body text-[10px] font-semibold tracking-[0.04em]">
                                  {order.branchName ||
                                    resolveBranchShortLabel(order.branchId, shops)}
                                </span>
                                {order.verificationCode && (
                                  <span className="bg-[#101010] text-[#C1FF00] px-2 py-0.5 font-body text-[10px] tracking-[0.04em] tabular-nums">
                                    {order.verificationCode}
                                  </span>
                                )}
                                <span className="inline-flex items-center gap-1 border border-[#101010]/25 px-2 py-0.5 font-body text-[10px] tracking-[0.03em] text-[#101010] tabular-nums">
                                  {order.fulfillmentType === 'PICKUP' ? (
                                    <Store className="w-3 h-3" aria-hidden="true" />
                                  ) : (
                                    <Truck className="w-3 h-3" aria-hidden="true" />
                                  )}
                                  <span>
                                    {order.fulfillmentType === 'PICKUP'
                                      ? 'PICK UP'
                                      : typeof order.driverDeliveryFee === 'number' &&
                                          order.driverDeliveryFee > 0
                                        ? `DELIVERY · ${order.deliveryDistanceKm ?? 0}KM (${formatCurrency(order.driverDeliveryFee)} DRIVER)`
                                        : 'DELIVERY (DRIVER FEE)'}
                                  </span>
                                </span>
                                <span
                                  className={`px-2 py-0.5 font-body text-[10px] tracking-[0.03em] ${
                                    order.paymentStatus === 'PAID'
                                      ? 'bg-[#C1FF00] text-[#101010] border border-[#101010] font-semibold'
                                      : order.paymentMethod === 'PAYPAL_BRAINTREE'
                                        ? 'bg-[#101010] text-[#F1F0EA]'
                                        : 'bg-[#E8E7E0] text-[#101010]'
                                  }`}
                                >
                                  {order.paymentMethod === 'PAYPAL_BRAINTREE'
                                    ? order.paymentStatus === 'PAID'
                                      ? 'BRAINTREE PAID'
                                      : 'BRAINTREE PENDING'
                                    : 'PAY ON ARRIVAL'}
                                </span>
                                {order.deliveryCoordinates && (
                                  <a
                                    href={buildGoogleMapsPinUrl(
                                      order.deliveryCoordinates
                                    )}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="font-body text-[10px] font-semibold tracking-[0.03em] text-[#101010] underline underline-offset-4 hover:text-[#101010]/70"
                                  >
                                    DROP PIN
                                  </a>
                                )}
                              </div>
                              <p className="mt-1 font-body text-[11px] text-[#101010]/70 truncate">
                                {order.email}
                                {order.customerPhone
                                  ? ` · ${order.customerPhone}`
                                  : ''}{' '}
                                · {order.itemCount} PIECE
                                {order.itemCount === 1 ? '' : 'S'} ·{' '}
                                {order.items
                                  .map((i) => `${i.name} (${i.size}×${i.quantity})`)
                                  .join(', ')}
                              </p>
                              {order.deliveryNote && (
                                <p className="mt-0.5 font-body text-[11px] text-[#101010]/80 truncate">
                                  NOTE: {order.deliveryNote}
                                </p>
                              )}
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-2 shrink-0">
                            <span className="font-display font-black text-[16px] text-[#101010] tabular-nums mr-1">
                              {formatCurrency(order.total)}
                            </span>

                            {nextAction && (
                              <button
                                type="button"
                                disabled={updatingOrderId === order.id}
                                onClick={() =>
                                  onOrderStatusChange(
                                    order.id,
                                    nextAction.nextStatus,
                                    Boolean(order.isLocalGuestPreview)
                                  )
                                }
                                className="inline-flex items-center gap-1 bg-[#101010] hover:bg-[#262626] text-[#C1FF00] px-2.5 py-1.5 font-body text-[10px] font-semibold tracking-[0.04em] cursor-pointer disabled:opacity-45 whitespace-nowrap"
                              >
                                <span>{nextAction.buttonLabel}</span>
                                <ArrowRight
                                  className="w-3 h-3"
                                  aria-hidden="true"
                                />
                              </button>
                            )}

                            {order.status !== 'CANCELLED' &&
                              order.status !== 'COMPLETED' && (
                                <button
                                  type="button"
                                  onClick={() => onOpenQrScanner(order)}
                                  className="inline-flex items-center gap-1 border border-[#101010] bg-[#C1FF00] hover:bg-[#d2ff47] text-[#101010] px-2.5 py-1.5 font-body text-[10px] font-semibold tracking-[0.04em] cursor-pointer whitespace-nowrap"
                                >
                                  <QrCode className="w-3 h-3" aria-hidden="true" />
                                  <span>SCAN QR</span>
                                </button>
                              )}

                            <select
                              aria-label={`Fulfillment status for order ${order.orderNumber}`}
                              disabled={updatingOrderId === order.id}
                              value={order.status}
                              onChange={(e) =>
                                onOrderStatusChange(
                                  order.id,
                                  e.target.value as OrderStatus,
                                  Boolean(order.isLocalGuestPreview)
                                )
                              }
                              className="bg-[#F8F7F3] border border-[#101010]/25 px-2.5 py-1.5 font-body text-[10.5px] tracking-[0.03em] text-[#101010] cursor-pointer"
                            >
                              {ORDER_STATUS_OPTIONS.map((statusOpt) => (
                                <option key={statusOpt} value={statusOpt}>
                                  {formatOrderStatusLabel(statusOpt)}
                                </option>
                              ))}
                            </select>

                            {canCancelOrderHandler &&
                              onCancelAndRestockOrder &&
                              order.status !== 'CANCELLED' &&
                              order.status !== 'COMPLETED' && (
                                <button
                                  type="button"
                                  disabled={cancellingOrderId === order.id}
                                  onClick={() => onCancelAndRestockOrder(order)}
                                  className="inline-flex items-center gap-1 border border-[#991b1b]/40 hover:bg-[#991b1b] hover:text-white text-[#991b1b] px-2.5 py-1.5 font-body text-[10px] font-semibold tracking-[0.03em] cursor-pointer disabled:opacity-45 whitespace-nowrap"
                                >
                                  <RotateCcw
                                    className="w-3 h-3"
                                    aria-hidden="true"
                                  />
                                  <span>
                                    {cancellingOrderId === order.id
                                      ? 'RESTOCKING...'
                                      : 'CANCEL & RESTOCK'}
                                  </span>
                                </button>
                              )}
                          </div>
                        </div>

                        {order.status === 'CANCELLED' ? (
                          <div className="bg-[#fee2e2] border border-[#991b1b]/30 px-3 py-1.5 font-body text-[10px] font-semibold tracking-[0.04em] text-[#991b1b]">
                            ORDER CANCELLED &amp; STOCK RETURNED
                          </div>
                        ) : (
                          <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 pt-1">
                            {workflowSteps.map((step, sIdx) => {
                              const reached = sIdx <= activeStepIdx;
                              const isCurrent = sIdx === activeStepIdx;
                              return (
                                <button
                                  key={step.status}
                                  type="button"
                                  disabled={updatingOrderId === order.id}
                                  onClick={() =>
                                    onOrderStatusChange(
                                      order.id,
                                      step.status,
                                      Boolean(order.isLocalGuestPreview)
                                    )
                                  }
                                  className={`px-2.5 py-1.5 border text-left font-body text-[9.5px] font-semibold tracking-[0.04em] flex items-center justify-between gap-1 cursor-pointer transition-colors disabled:opacity-50 ${
                                    isCurrent
                                      ? 'bg-[#101010] text-[#C1FF00] border-[#101010]'
                                      : reached
                                        ? 'bg-[#C1FF00]/45 text-[#101010] border-[#101010]/40'
                                        : 'bg-[#F8F7F3] text-[#101010]/50 border-[#101010]/15 hover:border-[#101010]'
                                  }`}
                                >
                                  <span className="truncate">
                                    0{sIdx + 1} · {step.label}
                                  </span>
                                  {reached && (
                                    <Check
                                      className="w-3 h-3 shrink-0"
                                      aria-hidden="true"
                                    />
                                  )}
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          )}
        </section>
      ) : (
        <section
          aria-labelledby="team-operations-guide-heading"
          data-testid="team-orders-scope-card"
          className="bg-[#F8F7F3] border border-[#101010]/20 p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
        >
          <div className="min-w-0">
            <p className="font-body text-[11px] tracking-[0.04em] text-[#101010]/65">
              TEAM PORTAL · SCOPED ORDER ACCESS
            </p>
            <h3
              id="team-operations-guide-heading"
              className="mt-0.5 font-display font-black text-[20px] tracking-[-0.03em] text-[#101010]"
            >
              STOREWIDE ORDER DIRECTORY RESTRICTED TO ADMIN
            </h3>
            <p className="mt-1 font-body text-[12px] leading-[1.5] text-[#101010]/75">
              Use <strong>Verify Customer Purchase Code</strong> or{' '}
              <strong>Scan Account QR Code</strong> above to match and advance any Studio Pick Up order, or switch to <strong>Courier Dispatch</strong> for active deliveries.
            </p>
          </div>
          <button
            type="button"
            onClick={onSwitchToDispatch}
            className="inline-flex items-center gap-1.5 bg-[#101010] hover:bg-[#262626] text-[#C1FF00] px-4 py-2.5 font-body text-[11px] font-semibold tracking-[0.04em] cursor-pointer whitespace-nowrap shrink-0"
          >
            <Truck className="w-3.5 h-3.5" aria-hidden="true" />
            <span>OPEN COURIER DISPATCH</span>
          </button>
        </section>
      )}

      {/* Backend Audit Log (Admin Only) */}
      {roleCaps.canViewAuditLogs && (
        <section
          aria-labelledby="records-audit-log-heading"
          className="bg-[#E8E7E0] border border-[#101010]/20 p-5 sm:p-6 flex flex-col gap-4"
        >
          <div className="border-b border-[#101010]/15 pb-3 flex items-center justify-between gap-2">
            <div>
              <p className="font-body text-[11px] tracking-[0.04em] text-[#101010]/65">
                EXPRESS SERVER ACTIVITY TRAIL
              </p>
              <h3
                id="records-audit-log-heading"
                className="mt-0.5 font-display font-black text-[20px] tracking-[-0.03em] text-[#101010]"
              >
                BACKEND AUDIT LOG ({auditLogs.length})
              </h3>
            </div>
            <button
              type="button"
              disabled={auditLoading}
              onClick={onRefreshAuditLogs}
              className="inline-flex items-center gap-1.5 border border-[#101010]/30 hover:border-[#101010] bg-white px-3 py-1.5 font-body text-[10.5px] font-semibold tracking-[0.04em] text-[#101010] cursor-pointer disabled:opacity-50"
            >
              <RefreshCw
                className={`w-3 h-3 ${auditLoading ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>REFRESH</span>
            </button>
          </div>

          {auditLogs.length === 0 ? (
            <p className="font-body text-[12.5px] text-[#101010]/70">
              {auditLoading
                ? 'Loading server audit trail...'
                : 'No backend events logged yet in this server instance.'}
            </p>
          ) : (
            <ul className="divide-y divide-[#101010]/10 max-h-[280px] overflow-y-auto bg-white border border-[#101010]/15">
              {auditLogs.slice(0, 30).map((entry) => (
                <li
                  key={entry.id}
                  className="px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5"
                >
                  <div className="min-w-0">
                    <span className="inline-block bg-[#101010] text-[#C1FF00] px-1.5 py-0.5 font-body text-[9px] font-semibold tracking-[0.04em] mr-2">
                      {entry.action}
                    </span>
                    <span className="font-body text-[12px] text-[#101010]">
                      {entry.summary}
                    </span>
                  </div>
                  <span className="font-body text-[10.5px] text-[#101010]/60 tabular-nums shrink-0">
                    {entry.actorLabel} · {formatShortTimestamp(entry.createdAtMs)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
