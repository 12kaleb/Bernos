import { useMemo, useState } from 'react';
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { BarChart3 } from 'lucide-react';
import type { OrderRecordSummary } from '../utils/adminOperations';
import { formatCurrency } from '../utils/catalog';
import type { DisplayCurrency } from '../../../shared/types';
import { DEFAULT_USD_TO_ETB_RATE } from '../../../shared/money';
import {
  buildOrderTrendsData,
  type OrderTrendGranularity,
  type OrderTrendPoint,
} from '../utils/orderAnalytics';

interface PurchaseTrendsSectionProps {
  orders: OrderRecordSummary[];
  displayCurrency?: DisplayCurrency;
  usdToEtbRate?: number;
  onExploreClothes?: () => void;
}

interface CustomTooltipProps {
  active?: boolean;
  payload?: Array<{
    payload?: OrderTrendPoint;
  }>;
  label?: string;
  displayCurrency?: DisplayCurrency;
  usdToEtbRate?: number;
}

function TrendsChartTooltip({
  active,
  payload,
  displayCurrency = 'USD',
  usdToEtbRate = DEFAULT_USD_TO_ETB_RATE,
}: CustomTooltipProps) {
  const point = payload?.[0]?.payload;
  if (!active || !point) return null;

  return (
    <div className="bg-[#101010] text-[#F1F0EA] border border-[#C1FF00] px-3 py-2 shadow-lg">
      <p className="font-body text-[10px] tracking-[0.04em] text-[#C1FF00] uppercase">
        {point.label}
      </p>
      <div className="mt-1.5 flex flex-col gap-0.5 font-body text-[11.5px] tabular-nums">
        <p>
          SPENT:{' '}
          <strong className="text-white">
            {formatCurrency(point.totalSpent, displayCurrency, usdToEtbRate)}
          </strong>
        </p>
        <p>
          FREQUENCY:{' '}
          <strong className="text-[#C1FF00]">
            {point.orderCount} {point.orderCount === 1 ? 'ORDER' : 'ORDERS'}
          </strong>
        </p>
        <p className="text-[#F1F0EA]/75">
          PIECES: {point.itemCount} {point.itemCount === 1 ? 'ITEM' : 'ITEMS'}
        </p>
      </div>
    </div>
  );
}

export function PurchaseTrendsSection({
  orders,
  displayCurrency = 'USD',
  usdToEtbRate = DEFAULT_USD_TO_ETB_RATE,
  onExploreClothes,
}: PurchaseTrendsSectionProps) {
  const [granularity, setGranularity] =
    useState<OrderTrendGranularity>('MONTHLY');

  const { points, summary } = useMemo(
    () => buildOrderTrendsData(orders, granularity),
    [orders, granularity]
  );

  return (
    <section
      aria-labelledby="purchase-trends-heading"
      data-testid="purchase-trends-section"
      className="bg-[#F8F7F3] border border-[#101010]/20 p-4 flex flex-col gap-3.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="font-body text-[10.5px] tracking-[0.04em] text-[#101010]/60">
            PURCHASE ANALYTICS
          </p>
          <h3
            id="purchase-trends-heading"
            className="mt-0.5 font-display font-black text-[17px] tracking-[-0.02em] text-[#101010] flex items-center gap-2"
          >
            <BarChart3 className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>FREQUENCY &amp; SPENDING TRENDS</span>
          </h3>
        </div>

        <div
          role="group"
          aria-label="Chart time grouping"
          className="inline-flex border border-[#101010]/30 bg-[#E8E7E0]"
        >
          <button
            type="button"
            aria-pressed={granularity === 'MONTHLY'}
            onClick={() => setGranularity('MONTHLY')}
            className={`px-2.5 py-1 font-body text-[10px] tracking-[0.04em] transition-colors cursor-pointer ${
              granularity === 'MONTHLY'
                ? 'bg-[#101010] text-[#C1FF00] font-semibold'
                : 'text-[#101010] hover:bg-white/60'
            }`}
          >
            MONTHLY
          </button>
          <button
            type="button"
            aria-pressed={granularity === 'DAILY'}
            onClick={() => setGranularity('DAILY')}
            className={`px-2.5 py-1 border-l border-[#101010]/20 font-body text-[10px] tracking-[0.04em] transition-colors cursor-pointer ${
              granularity === 'DAILY'
                ? 'bg-[#101010] text-[#C1FF00] font-semibold'
                : 'text-[#101010] hover:bg-white/60'
            }`}
          >
            BY DAY
          </button>
        </div>
      </div>

      <div className="grid grid-cols-3 border border-[#101010]/15 bg-white divide-x divide-[#101010]/15">
        <div className="px-3 py-2.5">
          <p className="font-body text-[9.5px] tracking-[0.04em] text-[#101010]/60">
            ORDERS
          </p>
          <p className="mt-0.5 font-display font-black text-[16px] sm:text-[18px] text-[#101010] tabular-nums">
            {summary.activeOrderCount}
          </p>
        </div>
        <div className="px-3 py-2.5">
          <p className="font-body text-[9.5px] tracking-[0.04em] text-[#101010]/60">
            TOTAL SPENT
          </p>
          <p className="mt-0.5 font-display font-black text-[16px] sm:text-[18px] text-[#101010] tabular-nums">
            {formatCurrency(summary.totalSpent, displayCurrency, usdToEtbRate)}
          </p>
        </div>
        <div className="px-3 py-2.5">
          <p className="font-body text-[9.5px] tracking-[0.04em] text-[#101010]/60">
            AVG ORDER
          </p>
          <p className="mt-0.5 font-display font-black text-[16px] sm:text-[18px] text-[#101010] tabular-nums">
            {formatCurrency(summary.averageOrderValue, displayCurrency, usdToEtbRate)}
          </p>
        </div>
      </div>

      {points.length === 0 ? (
        <div className="bg-[#E8E7E0] border border-[#101010]/15 p-4 flex flex-col items-start gap-2.5">
          <p className="font-body text-[12px] leading-[1.45] text-[#101010]/80">
            {summary.cancelledOrderCount > 0
              ? 'Only cancelled orders are on file. Active purchases will chart your spending and frequency over time here.'
              : 'Place your first order while signed in to unlock your purchase frequency and spending trend chart.'}
          </p>
          {onExploreClothes && (
            <button
              type="button"
              onClick={onExploreClothes}
              className="bg-[#101010] hover:bg-[#2a2a2a] text-[#C1FF00] px-3.5 py-2 font-body text-[10.5px] tracking-[0.04em] transition-colors cursor-pointer"
            >
              EXPLORE CLOTHES
            </button>
          )}
        </div>
      ) : (
        <>
          <div
            data-testid="purchase-trends-chart"
            className="w-full min-w-0 h-[212px] bg-white border border-[#101010]/15 pt-3 pr-2 pb-1 pl-0"
          >
            <ResponsiveContainer width="100%" height={196}>
              <ComposedChart
                data={points}
                margin={{ top: 8, right: 6, left: -10, bottom: 0 }}
              >
                <CartesianGrid
                  stroke="#101010"
                  strokeOpacity={0.1}
                  vertical={false}
                  strokeDasharray="3 3"
                />
                <XAxis
                  dataKey="label"
                  tick={{ fill: '#101010', fontSize: 10 }}
                  axisLine={{ stroke: '#101010', strokeOpacity: 0.25 }}
                  tickLine={false}
                />
                <YAxis
                  yAxisId="spend"
                  tickFormatter={(value: number) => `$${value}`}
                  tick={{ fill: '#101010', fontSize: 10 }}
                  axisLine={false}
                  tickLine={false}
                  width={48}
                />
                <YAxis
                  yAxisId="freq"
                  orientation="right"
                  allowDecimals={false}
                  tick={{ fill: '#101010', fontSize: 10 }}
                  axisLine={false}
                  tickLine={false}
                  width={26}
                />
                <Tooltip
                  content={
                    <TrendsChartTooltip
                      displayCurrency={displayCurrency}
                      usdToEtbRate={usdToEtbRate}
                    />
                  }
                />
                <Bar
                  yAxisId="freq"
                  dataKey="orderCount"
                  name="Orders"
                  fill="#101010"
                  maxBarSize={28}
                />
                <Line
                  yAxisId="spend"
                  type="monotone"
                  dataKey="totalSpent"
                  name="Spent"
                  stroke="#658800"
                  strokeWidth={2.5}
                  dot={{
                    r: 4,
                    fill: '#C1FF00',
                    stroke: '#101010',
                    strokeWidth: 2,
                  }}
                  activeDot={{
                    r: 6,
                    fill: '#C1FF00',
                    stroke: '#101010',
                    strokeWidth: 2,
                  }}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 font-body text-[10px] tracking-[0.03em] text-[#101010]/75 tabular-nums">
            <div className="flex flex-wrap items-center gap-3">
              <span className="inline-flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className="inline-block w-2.5 h-2.5 bg-[#101010]"
                />
                <span>ORDERS (BAR)</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className="inline-block w-2.5 h-2.5 bg-[#C1FF00] border border-[#101010]"
                />
                <span>SPENDING $ (LINE)</span>
              </span>
            </div>
            {summary.peakPeriodLabel && (
              <span>
                PEAK: {summary.peakPeriodLabel.toUpperCase()} ·{' '}
                {formatCurrency(summary.peakPeriodSpend, displayCurrency, usdToEtbRate)}
              </span>
            )}
          </div>
        </>
      )}
    </section>
  );
}
