import { useState } from 'react';
import { Check, Copy, Crown, Download, Mail, Send } from 'lucide-react';
import {
  formatWaitlistRosterCsv,
  triggerCsvDownload,
} from '../../utils/csvExport';
import type { ProductItem } from '../../data/collection';
import { ADMIN_EMAIL } from '../../utils/adminCatalog';
import type { ProductStatsRecord } from '../../utils/adminOperations';
import { formatCurrency } from '../../utils/catalog';
import {
  CURRENT_EXCLUSIVE_DROP_ID,
  DEFAULT_DROP_INVITE_TTL_HOURS,
  DEFAULT_DROP_MAX_UNITS,
  MAX_DROP_MAX_UNITS,
  TOP_CUSTOMER_MIN_ORDERS,
  TOP_CUSTOMER_MIN_SPENT,
  TOP_CUSTOMER_MIN_UNITS,
  getRemainingDropUnits,
  hasActiveDropAllocation,
  type ExclusiveWaitlistEntry,
  type TopCustomerLeaderboardRow,
} from '../../utils/exclusiveWaitlist';

export interface WaitlistInviteActionOptions {
  dropId?: string;
  expiresInHours?: number;
  maxUnits?: number;
  limit?: number;
}

export interface AdminWaitlistTabProps {
  isAdminManager: boolean;
  exclusiveProducts: ProductItem[];
  waitlistEntries: ExclusiveWaitlistEntry[];
  waitingVipCount: number;
  topCustomerLeaderboard: TopCustomerLeaderboardRow[];
  statsMap: Record<string, ProductStatsRecord>;
  invitingAllWaitlist: boolean;
  updatingWaitlistUid: string | null;
  copiedWaitlistUid: string | null;
  waitlistNotice: string | null;
  waitlistError: string | null;
  onInviteAllWaiting: (options?: WaitlistInviteActionOptions) => void;
  onToggleWaitlistStatus: (
    entry: ExclusiveWaitlistEntry,
    options?: Omit<WaitlistInviteActionOptions, 'limit'>
  ) => void;
  onCopyInviteNote: (entry: ExclusiveWaitlistEntry) => void;
  onSelectProduct: (product: ProductItem) => void;
  buildWaitlistMailtoHref: (entry: ExclusiveWaitlistEntry) => string;
}

export function AdminWaitlistTab({
  isAdminManager,
  exclusiveProducts,
  waitlistEntries,
  waitingVipCount,
  topCustomerLeaderboard,
  statsMap,
  invitingAllWaitlist,
  updatingWaitlistUid,
  copiedWaitlistUid,
  waitlistNotice,
  waitlistError,
  onInviteAllWaiting,
  onToggleWaitlistStatus,
  onCopyInviteNote,
  onSelectProduct,
  buildWaitlistMailtoHref,
}: AdminWaitlistTabProps) {
  const [dropId] = useState(CURRENT_EXCLUSIVE_DROP_ID);
  const [expiresInHours, setExpiresInHours] = useState<number>(
    DEFAULT_DROP_INVITE_TTL_HOURS
  );
  const [maxUnits, setMaxUnits] = useState<number>(DEFAULT_DROP_MAX_UNITS);
  const [topNLimit, setTopNLimit] = useState<string>('');

  const parsedLimit = Number(topNLimit);
  const activeInviteOptions: WaitlistInviteActionOptions = {
    dropId,
    expiresInHours: Math.max(1, Math.min(720, Math.round(expiresInHours) || DEFAULT_DROP_INVITE_TTL_HOURS)),
    maxUnits: Math.max(1, Math.min(MAX_DROP_MAX_UNITS, Math.round(maxUnits) || DEFAULT_DROP_MAX_UNITS)),
    ...(topNLimit.trim() !== '' && Number.isFinite(parsedLimit) && parsedLimit >= 1
      ? { limit: Math.round(parsedLimit) }
      : {}),
  };

  return (
    <div className="flex flex-col gap-8">
      <section
        aria-labelledby="vip-waitlist-dispatch-heading"
        className="bg-[#101010] text-[#F1F0EA] border border-[#101010] p-5 sm:p-6 flex flex-col gap-5"
      >
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-white/15 pb-4">
          <div>
            <p className="inline-flex items-center gap-1.5 font-body text-[11px] tracking-[0.04em] text-[#C1FF00]">
              <Crown className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{dropId} ALLOCATION &amp; TOP-N VIP QUEUE</span>
            </p>
            <h3
              id="vip-waitlist-dispatch-heading"
              className="mt-1 font-display font-black text-[22px] sm:text-[26px] tracking-[-0.03em] text-[#F1F0EA]"
            >
              TOP-CUSTOMER WAITLIST DISPATCH
            </h3>
            <p className="mt-1 font-body text-[12px] text-[#F1F0EA]/75">
              Waitlist qualification: {TOP_CUSTOMER_MIN_ORDERS}+ orders, $
              {TOP_CUSTOMER_MIN_SPENT}+ spent, or {TOP_CUSTOMER_MIN_UNITS}+ pieces bought. Exclusive checkout requires an active invite.
            </p>
          </div>

          {isAdminManager && (
            <div className="flex flex-wrap items-end gap-2.5 shrink-0">
              <label className="flex flex-col gap-1 font-body text-[10px] tracking-[0.04em] text-[#F1F0EA]/70">
                <span>TOP N LIMIT</span>
                <input
                  type="number"
                  min={1}
                  max={500}
                  placeholder="ALL"
                  value={topNLimit}
                  onChange={(e) => setTopNLimit(e.target.value)}
                  className="w-20 bg-[#1B1B1B] border border-white/25 focus:border-[#C1FF00] px-2.5 py-2 font-body text-[11px] text-[#F1F0EA] focus:outline-none tabular-nums"
                />
              </label>
              <label className="flex flex-col gap-1 font-body text-[10px] tracking-[0.04em] text-[#F1F0EA]/70">
                <span>MAX UNITS</span>
                <input
                  type="number"
                  min={1}
                  max={MAX_DROP_MAX_UNITS}
                  value={maxUnits}
                  onChange={(e) =>
                    setMaxUnits(
                      Math.max(
                        1,
                        Math.min(MAX_DROP_MAX_UNITS, Number(e.target.value) || 1)
                      )
                    )
                  }
                  className="w-20 bg-[#1B1B1B] border border-white/25 focus:border-[#C1FF00] px-2.5 py-2 font-body text-[11px] text-[#F1F0EA] focus:outline-none tabular-nums"
                />
              </label>
              <label className="flex flex-col gap-1 font-body text-[10px] tracking-[0.04em] text-[#F1F0EA]/70">
                <span>TTL (HRS)</span>
                <input
                  type="number"
                  min={1}
                  max={720}
                  value={expiresInHours}
                  onChange={(e) =>
                    setExpiresInHours(
                      Math.max(1, Math.min(720, Number(e.target.value) || 1))
                    )
                  }
                  className="w-20 bg-[#1B1B1B] border border-white/25 focus:border-[#C1FF00] px-2.5 py-2 font-body text-[11px] text-[#F1F0EA] focus:outline-none tabular-nums"
                />
              </label>
              <button
                type="button"
                disabled={invitingAllWaitlist || waitingVipCount === 0}
                onClick={() => onInviteAllWaiting(activeInviteOptions)}
                className="inline-flex items-center justify-center gap-2 bg-[#C1FF00] hover:bg-[#d2ff47] disabled:bg-white/15 disabled:text-white/40 text-[#101010] px-4 py-2.5 font-body text-[11px] font-semibold tracking-[0.04em] transition-colors cursor-pointer disabled:cursor-not-allowed whitespace-nowrap shrink-0"
              >
                <Send className="w-3.5 h-3.5" aria-hidden="true" />
                <span>
                  {invitingAllWaitlist
                    ? 'INVITING...'
                    : activeInviteOptions.limit
                      ? `INVITE TOP ${activeInviteOptions.limit} (${Math.min(activeInviteOptions.limit, waitingVipCount)})`
                      : `INVITE ALL WAITING (${waitingVipCount})`}
                </span>
              </button>
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="bg-[#1B1B1B] border border-white/15 p-3.5">
            <span className="font-body text-[10px] tracking-[0.04em] text-[#F1F0EA]/65">
              EXCLUSIVE PIECES PRODUCED
            </span>
            <p className="mt-1 font-display font-black text-[26px] text-[#C1FF00] tabular-nums">
              {exclusiveProducts.length}
            </p>
          </div>
          <div className="bg-[#1B1B1B] border border-white/15 p-3.5">
            <span className="font-body text-[10px] tracking-[0.04em] text-[#F1F0EA]/65">
              VIP WAITLIST MEMBERS
            </span>
            <p className="mt-1 font-display font-black text-[26px] text-[#F1F0EA] tabular-nums">
              {waitlistEntries.length}
            </p>
          </div>
          <div className="bg-[#1B1B1B] border border-white/15 p-3.5">
            <span className="font-body text-[10px] tracking-[0.04em] text-[#F1F0EA]/65">
              WAITING FOR INVITE
            </span>
            <p className="mt-1 font-display font-black text-[26px] text-[#F1F0EA] tabular-nums">
              {waitingVipCount}
            </p>
          </div>
        </div>

        {exclusiveProducts.length > 0 ? (
          <div className="flex flex-wrap gap-2">
            {exclusiveProducts.map((piece) => (
              <button
                key={piece.id}
                type="button"
                onClick={() => onSelectProduct(piece)}
                className="inline-flex items-center gap-2 border border-[#C1FF00]/50 bg-[#1B1B1B] hover:border-[#C1FF00] px-3 py-1.5 font-body text-[11px] text-[#F1F0EA] cursor-pointer"
              >
                <span className="text-[#C1FF00] font-semibold">{piece.sku}</span>
                <span>{piece.name}</span>
                <span className="text-[#F1F0EA]/60 tabular-nums">
                  ({statsMap[piece.id]?.stockOverride ?? piece.stock ?? 0} LEFT)
                </span>
              </button>
            ))}
          </div>
        ) : (
          <p className="font-body text-[12px] text-[#F1F0EA]/70">
            No exclusive garments published yet. Enable &ldquo;EXCLUSIVE RELEASE (TOP CUSTOMERS ONLY)&rdquo; in the Add Cloth tab when producing VIP drops.
          </p>
        )}

        {!isAdminManager && (
          <div className="bg-[#1B1B1B] border border-white/15 px-3.5 py-2.5 font-body text-[11.5px] text-[#F1F0EA]/80">
            Storewide VIP waitlist directories and one-click invitations are managed by the primary/root admin ({ADMIN_EMAIL || 'Root Admin'}).
          </div>
        )}

        {waitlistNotice && (
          <p
            role="status"
            className="font-body text-[12px] bg-[#C1FF00] text-[#101010] px-3.5 py-2.5 font-semibold"
          >
            {waitlistNotice}
          </p>
        )}

        {waitlistError && (
          <p
            role="alert"
            className="font-body text-[12px] text-[#fca5a5] bg-[#7f1d1d]/40 border border-[#f87171]/40 px-3.5 py-2.5"
          >
            {waitlistError}
          </p>
        )}
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        <section
          aria-labelledby="vip-waitlist-roster-heading"
          className="lg:col-span-6 bg-[#F8F7F3] border border-[#101010]/20 p-5 sm:p-6 flex flex-col gap-4"
        >
          <div className="border-b border-[#101010]/15 pb-3 flex items-end justify-between gap-3">
            <div>
              <p className="font-body text-[11px] tracking-[0.04em] text-[#101010]/65">
                VERIFIED SIGN-UPS
              </p>
              <h3
                id="vip-waitlist-roster-heading"
                className="mt-0.5 font-display font-black text-[22px] tracking-[-0.03em] text-[#101010]"
              >
                WAITLIST QUEUE ({waitlistEntries.length})
              </h3>
            </div>
            <button
              type="button"
              onClick={() =>
                triggerCsvDownload(
                  `bernos-waitlist-${new Date().toISOString().slice(0, 10)}.csv`,
                  formatWaitlistRosterCsv(waitlistEntries)
                )
              }
              className="inline-flex items-center gap-1.5 border border-[#101010]/25 hover:border-[#101010] bg-white px-3 py-1.5 font-body text-[10px] tracking-[0.04em] text-[#101010] cursor-pointer shrink-0"
            >
              <Download className="w-3 h-3" aria-hidden="true" />
              <span>CSV</span>
            </button>
          </div>

          {waitlistEntries.length === 0 ? (
            <p className="font-body text-[13px] leading-[1.5] text-[#101010]/70 py-3">
              No verified Top Customers have joined the exclusive waitlist yet.
            </p>
          ) : (
            <ul className="divide-y divide-[#101010]/15">
              {waitlistEntries.map((entry) => {
                const isInviteActive = hasActiveDropAllocation(entry);
                const remainingUnits = getRemainingDropUnits(entry);
                const expiresLabel = entry.expiresAtMs
                  ? new Date(entry.expiresAtMs).toLocaleDateString()
                  : null;
                return (
                <li key={entry.userId} className="py-3.5 flex flex-col gap-3">
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="font-body text-[13px] font-semibold text-[#101010]">
                          {entry.customerName.toUpperCase()}
                        </p>
                        <span
                          className={`px-2 py-0.5 font-body text-[10px] tracking-[0.03em] ${
                            isInviteActive
                              ? 'bg-[#C1FF00] text-[#101010] font-semibold'
                              : 'bg-[#101010] text-[#F1F0EA]'
                          }`}
                        >
                          {entry.status === 'INVITED' && !isInviteActive
                            ? 'INVITED (EXPIRED/USED)'
                            : entry.status}
                        </span>
                        {entry.dropId && (
                          <span className="border border-[#101010]/25 bg-white px-2 py-0.5 font-body text-[10px] tracking-[0.03em] text-[#101010] tabular-nums">
                            {entry.dropId} · {entry.unitsClaimed ?? 0}/{entry.maxUnits ?? 0} CLAIMED
                          </span>
                        )}
                      </div>
                      <p className="font-body text-[12px] text-[#101010]/70 truncate">
                        {entry.email}
                      </p>
                      <p className="mt-0.5 font-body text-[11px] text-[#101010]/75 tabular-nums">
                        {entry.ordersCount} ORDERS · ${entry.totalSpent} ·{' '}
                        {entry.totalUnitsBought} PCS · PREF {entry.preferredCategory} (
                        {entry.preferredSize})
                        {entry.status === 'INVITED'
                          ? ` · ${remainingUnits} LEFT${expiresLabel ? ` · EXP ${expiresLabel}` : ''}`
                          : ''}
                      </p>
                    </div>

                    {isAdminManager && (
                      <button
                        type="button"
                        disabled={updatingWaitlistUid === entry.userId}
                        onClick={() =>
                          onToggleWaitlistStatus(entry, {
                            dropId: activeInviteOptions.dropId,
                            expiresInHours: activeInviteOptions.expiresInHours,
                            maxUnits: activeInviteOptions.maxUnits,
                          })
                        }
                        className="border border-[#101010] bg-white hover:bg-[#101010] hover:text-[#C1FF00] text-[#101010] px-3 py-1.5 font-body text-[10px] tracking-[0.04em] transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0 self-start"
                      >
                        {updatingWaitlistUid === entry.userId
                          ? 'SAVING...'
                          : entry.status === 'INVITED'
                            ? 'SET WAITING'
                            : 'MARK INVITED'}
                      </button>
                    )}
                  </div>

                  {isAdminManager && (
                    <div className="flex flex-wrap items-center gap-2">
                      <a
                        href={buildWaitlistMailtoHref(entry)}
                        className="inline-flex items-center gap-1.5 bg-[#101010] hover:bg-[#262626] text-[#C1FF00] px-2.5 py-1.5 font-body text-[10px] tracking-[0.04em]"
                      >
                        <Mail className="w-3 h-3" aria-hidden="true" />
                        <span>EMAIL VIP INVITE</span>
                      </a>
                      <button
                        type="button"
                        onClick={() => onCopyInviteNote(entry)}
                        className="inline-flex items-center gap-1.5 border border-[#101010]/25 hover:border-[#101010] bg-white px-2.5 py-1.5 font-body text-[10px] tracking-[0.04em] text-[#101010] cursor-pointer"
                      >
                        {copiedWaitlistUid === entry.userId ? (
                          <Check className="w-3 h-3" aria-hidden="true" />
                        ) : (
                          <Copy className="w-3 h-3" aria-hidden="true" />
                        )}
                        <span>
                          {copiedWaitlistUid === entry.userId
                            ? 'COPIED NOTE'
                            : 'COPY INVITE NOTE'}
                        </span>
                      </button>
                    </div>
                  )}
                </li>
                );
              })}
            </ul>
          )}
        </section>

        <section
          aria-labelledby="top-buyers-leaderboard-heading"
          className="lg:col-span-6 bg-[#F8F7F3] border border-[#101010]/20 p-5 sm:p-6 flex flex-col gap-4"
        >
          <div className="border-b border-[#101010]/15 pb-3">
            <p className="font-body text-[11px] tracking-[0.04em] text-[#101010]/65">
              ORDER HISTORY STANDINGS
            </p>
            <h3
              id="top-buyers-leaderboard-heading"
              className="mt-0.5 font-display font-black text-[22px] tracking-[-0.03em] text-[#101010]"
            >
              TOP BUYERS LEADERBOARD ({topCustomerLeaderboard.length})
            </h3>
          </div>

          {topCustomerLeaderboard.length === 0 ? (
            <p className="font-body text-[13px] leading-[1.5] text-[#101010]/70 py-3">
              Customer purchase standings appear automatically as orders are recorded.
            </p>
          ) : (
            <ul className="divide-y divide-[#101010]/15">
              {topCustomerLeaderboard.map((buyer, idx) => (
                <li
                  key={buyer.buyerUid}
                  className="py-3.5 flex flex-wrap items-center justify-between gap-3"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-body text-[11px] font-semibold text-[#101010]/55 tabular-nums">
                        #{idx + 1}
                      </span>
                      <p className="font-body text-[13px] font-semibold text-[#101010] truncate">
                        {buyer.customerName.toUpperCase()}
                      </p>
                      <span
                        className={`px-2 py-0.5 font-body text-[9px] tracking-[0.04em] ${
                          buyer.isEligible
                            ? 'bg-[#C1FF00] text-[#101010] font-semibold'
                            : 'bg-[#E8E7E0] text-[#101010]/65'
                        }`}
                      >
                        {buyer.isEligible ? 'VIP QUALIFIED' : 'BELOW THRESHOLD'}
                      </span>
                      {buyer.onWaitlist && (
                        <span className="bg-[#101010] text-[#C1FF00] px-2 py-0.5 font-body text-[9px] tracking-[0.04em]">
                          WAITLIST: {buyer.waitlistStatus}
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 font-body text-[11px] text-[#101010]/70 truncate">
                      {buyer.email}
                    </p>
                  </div>

                  <div className="text-right tabular-nums shrink-0">
                    <p className="font-display font-black text-[16px] text-[#101010]">
                      {formatCurrency(buyer.totalSpent)}
                    </p>
                    <p className="font-body text-[10px] text-[#101010]/65">
                      {buyer.ordersCount} ORDERS · {buyer.totalUnitsBought} PCS
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
