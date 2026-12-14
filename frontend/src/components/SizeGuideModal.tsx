import { useEffect } from 'react';
import { Ruler, X } from 'lucide-react';
import type { ModelGender } from '../data/collection';
import type { FitSelectionMap } from '../utils/catalog';
import { getSizeGuideCharts } from '../utils/fitPreview';

interface SizeGuideModalProps {
  isOpen: boolean;
  onClose: () => void;
  gender: ModelGender;
  onChangeGender: (gender: ModelGender) => void;
  selections: FitSelectionMap;
}

export function SizeGuideModal({
  isOpen,
  onClose,
  gender,
  onChangeGender,
  selections,
}: SizeGuideModalProps) {
  useEffect(() => {
    if (!isOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const charts = getSizeGuideCharts(gender);
  const activeUpperSizes = new Set(
    [selections.OUTERWEAR?.size, selections.TOPS?.size].filter(Boolean)
  );
  const activeBottomId = selections.BOTTOMS?.productId;
  const activeBottomSize = selections.BOTTOMS?.size;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="size-guide-modal-heading"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-[65] bg-[#101010]/70 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-6 overflow-y-auto"
    >
      <div className="w-full max-w-[920px] max-h-[90vh] bg-[#F1F0EA] text-[#101010] border border-[#101010] flex flex-col overflow-hidden my-auto">
        {/* Modal Header Bar */}
        <div className="bg-[#101010] text-[#F1F0EA] px-4 sm:px-6 py-3.5 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <Ruler className="w-4 h-4 text-[#C1FF00] shrink-0" aria-hidden="true" />
            <span className="font-display font-black text-[15px] sm:text-[20px] tracking-[-0.04em] whitespace-nowrap">
              BERNOS® / SIZE GUIDE
            </span>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close size guide"
            className="inline-flex items-center gap-1.5 bg-[#C1FF00] hover:bg-[#d2ff47] text-[#101010] px-3 sm:px-4 py-1.5 font-body text-[11px] sm:text-[12px] tracking-[0.03em] transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <span>CLOSE</span>
            <X className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="overflow-y-auto p-5 sm:p-7 flex flex-col gap-6">
          {/* Model Reference Toggle + Fit Recommendation Summary */}
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-[#101010]/15 pb-5">
            <div>
              <p className="font-body text-[11px] tracking-[0.04em] text-[#101010]/65">
                GARMENT MEASUREMENTS (INCHES) &amp; ON-MODEL FIT
              </p>
              <h2
                id="size-guide-modal-heading"
                className="mt-1 font-display font-black text-[26px] sm:text-[34px] leading-[1] tracking-[-0.03em] text-[#101010]"
              >
                FIND YOUR EXACT FIT
              </h2>
            </div>

            <div
              role="group"
              aria-label="Compare fit guide for Men or Women model"
              className="inline-flex border border-[#101010] self-start sm:self-auto shrink-0"
            >
              {(['MEN', 'WOMEN'] as ModelGender[]).map((g) => {
                const active = gender === g;
                return (
                  <button
                    key={g}
                    type="button"
                    aria-pressed={active}
                    onClick={() => onChangeGender(g)}
                    className={`px-3.5 py-2 font-body text-[11px] tracking-[0.03em] transition-colors cursor-pointer whitespace-nowrap ${
                      active
                        ? 'bg-[#101010] text-[#C1FF00]'
                        : 'bg-[#E8E7E0] text-[#101010] hover:bg-[#101010]/10'
                    }`}
                  >
                    {g} MODEL
                  </button>
                );
              })}
            </div>
          </div>

          <div className="bg-[#101010] text-[#F1F0EA] px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex flex-col gap-1">
              <span className="font-body text-[10px] tracking-[0.04em] text-[#C1FF00]">
                {charts.gender} FIT BENCHMARK · {charts.modelHeight} · CHEST{' '}
                {charts.modelChest} · WAIST {charts.modelWaist}
              </span>
              <p className="font-body text-[12.5px] leading-[1.45] text-[#F1F0EA]/90">
                {charts.recommendedSummary}
              </p>
            </div>
          </div>

          {/* 01 / OUTERWEAR & TOPS TABLE */}
          <section aria-labelledby="upper-chart-heading" className="flex flex-col gap-2.5">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h3
                id="upper-chart-heading"
                className="font-display font-black text-[16px] sm:text-[18px] tracking-[-0.02em] text-[#101010]"
              >
                01 / OUTERWEAR &amp; TOPS
              </h3>
              <span className="font-body text-[11px] tracking-[0.03em] text-[#101010]/65">
                HOODIES · OVERSHIRT · TEES · LONGSLEEVE
              </span>
            </div>

            <div className="overflow-x-auto border border-[#101010]/20 bg-[#F8F7F3]">
              <table className="w-full text-left border-collapse min-w-[540px]">
                <thead>
                  <tr className="border-b border-[#101010]/15 bg-[#E8E7E0] font-body text-[10px] tracking-[0.04em] text-[#101010]/75">
                    <th className="py-2.5 px-3">SIZE</th>
                    <th className="py-2.5 px-3">CHEST</th>
                    <th className="py-2.5 px-3">LENGTH</th>
                    <th className="py-2.5 px-3">SHOULDER</th>
                    <th className="py-2.5 px-3">SLEEVE</th>
                    <th className="py-2.5 px-3">RECOMMENDED FIT ({charts.gender})</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#101010]/10 font-body text-[12px]">
                  {charts.upperRows.map((row) => {
                    const isPicked = activeUpperSizes.has(row.size);
                    return (
                      <tr
                        key={row.size}
                        className={
                          isPicked
                            ? 'bg-[#C1FF00]/25 font-medium'
                            : row.isRecommendedForModel
                              ? 'bg-[#E8E7E0]/45'
                              : ''
                        }
                      >
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <span className="inline-flex items-center gap-2 font-semibold text-[#101010]">
                            <span>{row.size}</span>
                            {row.isRecommendedForModel && (
                              <span className="bg-[#101010] text-[#C1FF00] px-1.5 py-0.5 text-[9px] tracking-[0.04em]">
                                REC
                              </span>
                            )}
                            {isPicked && (
                              <span className="border border-[#101010] px-1.5 py-0.5 text-[9px] tracking-[0.04em]">
                                SELECTED
                              </span>
                            )}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 tabular-nums">{row.chestFlatIn.toFixed(1)}"</td>
                        <td className="py-2.5 px-3 tabular-nums">{row.lengthIn.toFixed(1)}"</td>
                        <td className="py-2.5 px-3 tabular-nums">{row.shoulderIn.toFixed(1)}"</td>
                        <td className="py-2.5 px-3 tabular-nums">{row.sleeveIn.toFixed(1)}"</td>
                        <td className="py-2.5 px-3 text-[#101010]/85">{row.fitRecommendation}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>

          {/* 02 / BOTTOMS — UTILITY CARGO TABLE */}
          <section aria-labelledby="cargo-chart-heading" className="flex flex-col gap-2.5">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h3
                id="cargo-chart-heading"
                className="font-display font-black text-[16px] sm:text-[18px] tracking-[-0.02em] text-[#101010]"
              >
                02 / UTILITY CARGO (NUMERIC WAIST)
              </h3>
              <span className="font-body text-[11px] tracking-[0.03em] text-[#101010]/65">
                310 GSM COTTON RIPSTOP · INTERIOR TABS
              </span>
            </div>

            <div className="overflow-x-auto border border-[#101010]/20 bg-[#F8F7F3]">
              <table className="w-full text-left border-collapse min-w-[540px]">
                <thead>
                  <tr className="border-b border-[#101010]/15 bg-[#E8E7E0] font-body text-[10px] tracking-[0.04em] text-[#101010]/75">
                    <th className="py-2.5 px-3">SIZE</th>
                    <th className="py-2.5 px-3">WAIST</th>
                    <th className="py-2.5 px-3">INSEAM</th>
                    <th className="py-2.5 px-3">LEG OPENING</th>
                    <th className="py-2.5 px-3">RECOMMENDED FIT ({charts.gender})</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#101010]/10 font-body text-[12px]">
                  {charts.cargoBottomRows.map((row) => {
                    const isPicked =
                      activeBottomId === 'utility-cargo' &&
                      activeBottomSize === row.size;
                    return (
                      <tr
                        key={row.size}
                        className={
                          isPicked
                            ? 'bg-[#C1FF00]/25 font-medium'
                            : row.isRecommendedForModel
                              ? 'bg-[#E8E7E0]/45'
                              : ''
                        }
                      >
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <span className="inline-flex items-center gap-2 font-semibold text-[#101010]">
                            <span>{row.size}</span>
                            {row.isRecommendedForModel && (
                              <span className="bg-[#101010] text-[#C1FF00] px-1.5 py-0.5 text-[9px] tracking-[0.04em]">
                                REC
                              </span>
                            )}
                            {isPicked && (
                              <span className="border border-[#101010] px-1.5 py-0.5 text-[9px] tracking-[0.04em]">
                                SELECTED
                              </span>
                            )}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 tabular-nums">{row.waistSpec}</td>
                        <td className="py-2.5 px-3 tabular-nums">{row.inseamIn.toFixed(1)}"</td>
                        <td className="py-2.5 px-3 tabular-nums">{row.legOpeningIn.toFixed(1)}"</td>
                        <td className="py-2.5 px-3 text-[#101010]/85">{row.fitRecommendation}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>

          {/* 03 / BOTTOMS — WIDE SWEATPANT TABLE */}
          <section aria-labelledby="sweatpant-chart-heading" className="flex flex-col gap-2.5">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h3
                id="sweatpant-chart-heading"
                className="font-display font-black text-[16px] sm:text-[18px] tracking-[-0.02em] text-[#101010]"
              >
                03 / WIDE SWEATPANT (ELASTIC WAIST)
              </h3>
              <span className="font-body text-[11px] tracking-[0.03em] text-[#101010]/65">
                460 GSM FLEECE · DRAWCORD WAISTBAND
              </span>
            </div>

            <div className="overflow-x-auto border border-[#101010]/20 bg-[#F8F7F3]">
              <table className="w-full text-left border-collapse min-w-[540px]">
                <thead>
                  <tr className="border-b border-[#101010]/15 bg-[#E8E7E0] font-body text-[10px] tracking-[0.04em] text-[#101010]/75">
                    <th className="py-2.5 px-3">SIZE</th>
                    <th className="py-2.5 px-3">WAIST RANGE</th>
                    <th className="py-2.5 px-3">INSEAM</th>
                    <th className="py-2.5 px-3">LEG OPENING</th>
                    <th className="py-2.5 px-3">RECOMMENDED FIT ({charts.gender})</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#101010]/10 font-body text-[12px]">
                  {charts.sweatpantBottomRows.map((row) => {
                    const isPicked =
                      activeBottomId === 'wide-sweatpant' &&
                      activeBottomSize === row.size;
                    return (
                      <tr
                        key={row.size}
                        className={
                          isPicked
                            ? 'bg-[#C1FF00]/25 font-medium'
                            : row.isRecommendedForModel
                              ? 'bg-[#E8E7E0]/45'
                              : ''
                        }
                      >
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <span className="inline-flex items-center gap-2 font-semibold text-[#101010]">
                            <span>{row.size}</span>
                            {row.isRecommendedForModel && (
                              <span className="bg-[#101010] text-[#C1FF00] px-1.5 py-0.5 text-[9px] tracking-[0.04em]">
                                REC
                              </span>
                            )}
                            {isPicked && (
                              <span className="border border-[#101010] px-1.5 py-0.5 text-[9px] tracking-[0.04em]">
                                SELECTED
                              </span>
                            )}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 tabular-nums">{row.waistSpec}</td>
                        <td className="py-2.5 px-3 tabular-nums">{row.inseamIn.toFixed(1)}"</td>
                        <td className="py-2.5 px-3 tabular-nums">{row.legOpeningIn.toFixed(1)}"</td>
                        <td className="py-2.5 px-3 text-[#101010]/85">{row.fitRecommendation}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>

          {/* How Bernos Measures */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 border-t border-[#101010]/15 pt-5">
            {charts.measuringTips.map((tip) => (
              <div
                key={tip.label}
                className="bg-[#E8E7E0] border border-[#101010]/15 p-3.5"
              >
                <p className="font-body text-[10px] tracking-[0.04em] text-[#101010] font-semibold">
                  {tip.label}
                </p>
                <p className="mt-1 font-body text-[11.5px] leading-[1.45] text-[#101010]/80">
                  {tip.detail}
                </p>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
