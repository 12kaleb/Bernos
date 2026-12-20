import { useCallback, useEffect, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { AlertTriangle, RefreshCw, TrendingUp } from 'lucide-react';
import type { AdminAnalyticsSummary, StockUrgencyLevel } from '../../../../shared/types';
import { fetchAdminAnalyticsFromBackend } from '../../utils/backendApi';

interface AdminAnalyticsTabProps {
  branchFilter: string;
}

const WINDOW_OPTIONS = [7, 30, 90] as const;

function formatUsdFromCents(cents: number): string {
  const dollars = cents / 100;
  return Number.isInteger(dollars)
    ? `$${dollars.toLocaleString('en-US')}`
    : `$${dollars.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

const URGENCY_STYLES: Record<StockUrgencyLevel, string> = {
  OUT: 'bg-[#991b1b] text-white border-[#991b1b]',
  CRITICAL: 'bg-[#fee2e2] text-[#991b1b] border-[#991b1b]/50',
  LOW: 'bg-[#C1FF00] text-[#101010] border-[#101010]',
  HEALTHY: 'bg-white text-[#101010]/75 border-[#101010]/20',
};

export function AdminAnalyticsTab({ branchFilter }: AdminAnalyticsTabProps) {
  const [days, setDays] = useState<(typeof WINDOW_OPTIONS)[number]>(30);
  const [analytics, setAnalytics] = useState<AdminAnalyticsSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadAnalytics = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchAdminAnalyticsFromBackend(branchFilter, days);
      setAnalytics(data);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to load store analytics.'
      );
    } finally {
      setLoading(false);
    }
  }, [branchFilter, days]);

  useEffect(() => {
    void loadAnalytics();
  }, [loadAnalytics]);

  const dailyChartData = (analytics?.dailyTrend ?? []).map((pt) => ({
    label: pt.label,
    revenue: Math.round((pt.revenueCents / 100) * 100) / 100,
    orders: pt.orders,
    units: pt.units,
  }));

  const urgentRows = (analytics?.lowStockVelocity ?? []).slice(0, 12);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#101010]/15 pb-4">
        <div className="flex items-center gap-2">
          <TrendingUp className="w-4 h-4 text-[#101010]" aria-hidden="true" />
          <h3 className="font-display font-black text-[22px] tracking-[-0.03em] text-[#101010]">
            REVENUE &amp; INVENTORY ANALYTICS
          </h3>
        </div>

        <div className="flex items-center gap-2">
          <div
            role="group"
            aria-label="Analytics time window"
            className="flex border border-[#101010]/25 bg-white"
          >
            {WINDOW_OPTIONS.map((option) => {
              const active = days === option;
              return (
                <button
                  key={option}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setDays(option)}
                  className={`px-3 py-1.5 font-body text-[11px] font-semibold tracking-[0.04em] cursor-pointer transition-colors ${
                    active
                      ? 'bg-[#101010] text-[#C1FF00]'
                      : 'text-[#101010] hover:bg-[#E8E7E0]'
                  }`}
                >
                  {option}D
                </button>
              );
            })}
          </div>
          <button
            type="button"
            onClick={() => void loadAnalytics()}
            disabled={loading}
            aria-label="Refresh analytics"
            className="inline-flex items-center gap-1.5 border border-[#101010]/25 bg-white hover:border-[#101010] px-3 py-1.5 font-body text-[11px] tracking-[0.04em] text-[#101010] cursor-pointer disabled:opacity-45"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>REFRESH</span>
          </button>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="px-4 py-3 bg-[#fee2e2] border border-[#991b1b]/30 font-body text-[12px] text-[#991b1b]"
        >
          {error}
        </div>
      )}

      {loading && !analytics ? (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {[1, 2, 3, 4].map((idx) => (
            <div
              key={idx}
              className="h-24 bg-[#E8E7E0]/70 border border-[#101010]/10 animate-pulse"
            />
          ))}
        </div>
      ) : analytics ? (
        <>
          {/* KPI Cards */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-[#101010] text-[#F1F0EA] p-4 border border-[#101010]">
              <p className="font-body text-[10px] tracking-[0.06em] text-[#C1FF00]">
                REVENUE ({analytics.windowDays}D)
              </p>
              <p className="mt-2 font-display font-black text-[28px] leading-none tabular-nums">
                {formatUsdFromCents(analytics.totals.revenueCents)}
              </p>
              <p className="mt-1.5 font-body text-[11px] text-[#F1F0EA]/70 tabular-nums">
                {analytics.totals.unitsSold} units sold
              </p>
            </div>

            <div className="bg-[#F8F7F3] p-4 border border-[#101010]/20">
              <p className="font-body text-[10px] tracking-[0.06em] text-[#101010]/65">
                AVG ORDER VALUE
              </p>
              <p className="mt-2 font-display font-black text-[28px] leading-none text-[#101010] tabular-nums">
                {formatUsdFromCents(analytics.totals.aovCents)}
              </p>
              <p className="mt-1.5 font-body text-[11px] text-[#101010]/65 tabular-nums">
                Across {analytics.totals.orderCount} active orders
              </p>
            </div>

            <div className="bg-[#F8F7F3] p-4 border border-[#101010]/20">
              <p className="font-body text-[10px] tracking-[0.06em] text-[#101010]/65">
                ACTIVE ORDERS
              </p>
              <p className="mt-2 font-display font-black text-[28px] leading-none text-[#101010] tabular-nums">
                {analytics.totals.orderCount}
              </p>
              <p className="mt-1.5 font-body text-[11px] text-[#101010]/65 tabular-nums">
                {analytics.totals.cancelledCount} cancelled excluded
              </p>
            </div>

            <div className="bg-[#F8F7F3] p-4 border border-[#101010]/20">
              <p className="font-body text-[10px] tracking-[0.06em] text-[#101010]/65">
                RETURNS &amp; EXCHANGES
              </p>
              <p className="mt-2 font-display font-black text-[28px] leading-none text-[#101010] tabular-nums">
                {analytics.totals.returnedCount}
              </p>
              <p className="mt-1.5 font-body text-[11px] text-[#101010]/65 tabular-nums">
                Total requests logged
              </p>
            </div>
          </div>

          {/* Daily Revenue Trend */}
          <section className="bg-[#F8F7F3] border border-[#101010]/20 p-5">
            <div className="flex items-center justify-between gap-2 mb-4">
              <div>
                <p className="font-body text-[10px] tracking-[0.06em] text-[#101010]/65">
                  DAILY REVENUE TREND
                </p>
                <h4 className="font-display font-black text-[18px] tracking-[-0.02em] text-[#101010]">
                  LAST {analytics.windowDays} DAYS
                </h4>
              </div>
              <span className="font-body text-[11px] text-[#101010]/65 tabular-nums">
                {branchFilter && branchFilter !== 'ALL' ? branchFilter.toUpperCase() : 'ALL BRANCHES'}
              </span>
            </div>

            <div className="h-64 w-full min-w-0">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={dailyChartData} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
                  <CartesianGrid stroke="#E8E7E0" strokeDasharray="3 3" vertical={false} />
                  <XAxis
                    dataKey="label"
                    tick={{ fontSize: 10, fill: '#101010' }}
                    tickLine={false}
                    axisLine={{ stroke: '#101010', strokeOpacity: 0.2 }}
                    interval={days === 90 ? 9 : days === 30 ? 3 : 0}
                  />
                  <YAxis
                    tick={{ fontSize: 10, fill: '#101010' }}
                    tickLine={false}
                    axisLine={false}
                    tickFormatter={(val: number) => `$${val}`}
                  />
                  <Tooltip
                    formatter={(value: unknown) => [`$${Number(value ?? 0).toFixed(2)}`, 'Revenue']}
                    contentStyle={{
                      backgroundColor: '#101010',
                      border: '1px solid #101010',
                      color: '#F1F0EA',
                      fontSize: '12px',
                    }}
                    labelStyle={{ color: '#C1FF00', fontWeight: 700 }}
                    cursor={{ fill: '#C1FF00', fillOpacity: 0.22 }}
                  />
                  <Bar dataKey="revenue" fill="#101010" radius={[0, 0, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </section>

          {/* Branch Breakdown + Top Sizes/Colors */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <section className="bg-[#F8F7F3] border border-[#101010]/20 p-5 flex flex-col gap-3">
              <div className="border-b border-[#101010]/15 pb-2.5">
                <p className="font-body text-[10px] tracking-[0.06em] text-[#101010]/65">
                  BRANCH PERFORMANCE
                </p>
                <h4 className="font-display font-black text-[18px] tracking-[-0.02em] text-[#101010]">
                  REVENUE BY STUDIO
                </h4>
              </div>

              {analytics.branchBreakdown.length === 0 ? (
                <p className="font-body text-[12px] text-[#101010]/65 py-4">
                  No active orders recorded in this window.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse font-body text-[12px]">
                    <thead>
                      <tr className="border-b border-[#101010]/20 text-[10px] tracking-[0.04em] text-[#101010]/65">
                        <th className="py-2 pr-2 font-semibold">BRANCH</th>
                        <th className="py-2 px-2 font-semibold text-right">ORDERS</th>
                        <th className="py-2 px-2 font-semibold text-right">AOV</th>
                        <th className="py-2 pl-2 font-semibold text-right">REVENUE</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#101010]/10">
                      {analytics.branchBreakdown.map((branch) => (
                        <tr key={branch.branchId}>
                          <td className="py-2.5 pr-2 font-medium text-[#101010]">
                            {branch.branchName}
                          </td>
                          <td className="py-2.5 px-2 text-right tabular-nums text-[#101010]/80">
                            {branch.orderCount}
                          </td>
                          <td className="py-2.5 px-2 text-right tabular-nums text-[#101010]/80">
                            {formatUsdFromCents(branch.aovCents)}
                          </td>
                          <td className="py-2.5 pl-2 text-right tabular-nums font-semibold text-[#101010]">
                            {formatUsdFromCents(branch.revenueCents)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            <section className="bg-[#F8F7F3] border border-[#101010]/20 p-5 flex flex-col gap-3">
              <div className="border-b border-[#101010]/15 pb-2.5">
                <p className="font-body text-[10px] tracking-[0.06em] text-[#101010]/65">
                  MERCHANDISING DEMAND
                </p>
                <h4 className="font-display font-black text-[18px] tracking-[-0.02em] text-[#101010]">
                  TOP SIZES &amp; COLORS
                </h4>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <p className="font-body text-[10px] font-semibold tracking-[0.05em] text-[#101010]/70 mb-2">
                    BY SIZE (UNITS)
                  </p>
                  {analytics.topSizes.length === 0 ? (
                    <p className="font-body text-[12px] text-[#101010]/60">No data yet.</p>
                  ) : (
                    <div className="h-44 w-full min-w-0">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart
                          data={analytics.topSizes.slice(0, 6)}
                          layout="vertical"
                          margin={{ top: 0, right: 12, left: 0, bottom: 0 }}
                        >
                          <XAxis type="number" hide />
                          <YAxis
                            type="category"
                            dataKey="label"
                            width={34}
                            tick={{ fontSize: 10, fill: '#101010' }}
                            tickLine={false}
                            axisLine={false}
                          />
                          <Tooltip
                            formatter={(val: unknown) => [`${Number(val ?? 0)} pcs`, 'Units']}
                            contentStyle={{
                              backgroundColor: '#101010',
                              border: 'none',
                              color: '#F1F0EA',
                              fontSize: '11px',
                            }}
                          />
                          <Bar dataKey="units" fill="#101010" />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  )}
                </div>

                <div>
                  <p className="font-body text-[10px] font-semibold tracking-[0.05em] text-[#101010]/70 mb-2">
                    BY COLORWAY (UNITS)
                  </p>
                  {analytics.topColors.length === 0 ? (
                    <p className="font-body text-[12px] text-[#101010]/60">No data yet.</p>
                  ) : (
                    <ul className="divide-y divide-[#101010]/10">
                      {analytics.topColors.slice(0, 6).map((color) => (
                        <li
                          key={color.label}
                          className="py-1.5 flex items-center justify-between gap-2 font-body text-[11.5px]"
                        >
                          <span className="truncate text-[#101010]">{color.label}</span>
                          <span className="tabular-nums font-semibold text-[#101010] shrink-0">
                            {color.units} pcs
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            </section>
          </div>

          {/* Low-Stock Velocity Table */}
          <section className="bg-[#F8F7F3] border border-[#101010]/20 p-5 flex flex-col gap-3">
            <div className="border-b border-[#101010]/15 pb-2.5 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-[#101010]" aria-hidden="true" />
                <div>
                  <p className="font-body text-[10px] tracking-[0.06em] text-[#101010]/65">
                    STOCK RUNWAY &amp; SELL-THROUGH
                  </p>
                  <h4 className="font-display font-black text-[18px] tracking-[-0.02em] text-[#101010]">
                    LOW-STOCK VELOCITY
                  </h4>
                </div>
              </div>
              <span className="font-body text-[10.5px] text-[#101010]/65 tabular-nums">
                {
                  analytics.lowStockVelocity.filter(
                    (row) => row.urgency === 'OUT' || row.urgency === 'CRITICAL'
                  ).length
                }{' '}
                URGENT
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse font-body text-[12px]">
                <thead>
                  <tr className="border-b border-[#101010]/20 text-[10px] tracking-[0.04em] text-[#101010]/65">
                    <th className="py-2 pr-2 font-semibold">SKU</th>
                    <th className="py-2 px-2 font-semibold">GARMENT</th>
                    <th className="py-2 px-2 font-semibold text-right">STOCK</th>
                    <th className="py-2 px-2 font-semibold text-right">SOLD ({analytics.windowDays}D)</th>
                    <th className="py-2 px-2 font-semibold text-right">PACE / DAY</th>
                    <th className="py-2 px-2 font-semibold text-right">COVER</th>
                    <th className="py-2 pl-2 font-semibold text-right">STATUS</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#101010]/10">
                  {urgentRows.map((row) => (
                    <tr key={row.productId}>
                      <td className="py-2.5 pr-2 text-[#101010]/65 tabular-nums">{row.sku}</td>
                      <td className="py-2.5 px-2 font-medium text-[#101010]">{row.name}</td>
                      <td className="py-2.5 px-2 text-right tabular-nums text-[#101010]">
                        {row.currentStock}
                      </td>
                      <td className="py-2.5 px-2 text-right tabular-nums text-[#101010]/80">
                        {row.soldInWindow}
                      </td>
                      <td className="py-2.5 px-2 text-right tabular-nums text-[#101010]/80">
                        {row.dailyVelocity.toFixed(2)}
                      </td>
                      <td className="py-2.5 px-2 text-right tabular-nums text-[#101010]">
                        {row.daysOfCover === null ? '—' : `${row.daysOfCover.toFixed(1)}d`}
                      </td>
                      <td className="py-2.5 pl-2 text-right">
                        <span
                          className={`inline-block border px-2 py-0.5 text-[9.5px] font-semibold tracking-[0.04em] ${URGENCY_STYLES[row.urgency]}`}
                        >
                          {row.urgency}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      ) : null}
    </div>
  );
}
