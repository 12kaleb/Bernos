import { useEffect, useState, type FormEvent } from 'react';
import type { BernosAuthUser } from '../supabase';
import { Crown, Lock } from 'lucide-react';
import { motion } from 'motion/react';
import { FOOTER_CONTENT } from '../data/collection';
import {
  getUserSecondaryContact,
  isVerifiedAuthUser,
} from '../utils/authVerification';
import {
  CURRENT_EXCLUSIVE_DROP_ID,
  TOP_CUSTOMER_MIN_ORDERS,
  TOP_CUSTOMER_MIN_SPENT,
  TOP_CUSTOMER_MIN_UNITS,
  getRemainingDropUnits,
  hasActiveDropAllocation,
  type ExclusiveWaitlistEntry,
  type TopCustomerEvaluation,
  type WaitlistPreferredCategory,
} from '../utils/exclusiveWaitlist';
import { scrollToSection } from '../utils/navigation';
import { getStudioTriggerLabel } from '../utils/rolePermissions';

const EASE = [0.16, 1, 0.3, 1] as const;

const WAITLIST_CATEGORY_OPTIONS: {
  value: WaitlistPreferredCategory;
  label: string;
}[] = [
  { value: 'ALL', label: 'ALL EXCLUSIVE DROPS' },
  { value: 'OUTERWEAR', label: 'OUTERWEAR' },
  { value: 'TOPS', label: 'TOPS' },
  { value: 'BOTTOMS', label: 'BOTTOMS' },
];

const WAITLIST_SIZE_OPTIONS = ['S', 'M', 'L', 'XL', '28', '30', '32', '34'];

interface FooterProps {
  onExploreClothes: () => void;
  onOpenTrackOrder?: () => void;
  onOpenCart: () => void;
  onOpenAdmin: () => void;
  onOpenPrivacy?: () => void;
  isAdminManager?: boolean;
  isTeamAuthorized?: boolean;
  isRootAdmin?: boolean;
  bagCount: number;
  user: BernosAuthUser | null;
  topCustomerEval: TopCustomerEvaluation;
  waitlistEntry: ExclusiveWaitlistEntry | null;
  exclusiveClothesCount: number;
  onSignIn: () => void;
  onJoinWaitlist: (
    preferredCategory: WaitlistPreferredCategory,
    preferredSize: string
  ) => Promise<void>;
  onLeaveWaitlist: () => Promise<void>;
}

export function Footer({
  onExploreClothes,
  onOpenTrackOrder,
  onOpenCart,
  onOpenAdmin,
  onOpenPrivacy,
  isAdminManager = false,
  isTeamAuthorized = false,
  isRootAdmin = false,
  bagCount,
  user,
  topCustomerEval,
  waitlistEntry,
  exclusiveClothesCount,
  onSignIn,
  onJoinWaitlist,
  onLeaveWaitlist,
}: FooterProps) {
  const [preferredCategory, setPreferredCategory] =
    useState<WaitlistPreferredCategory>(
      waitlistEntry?.preferredCategory ?? 'ALL'
    );
  const [preferredSize, setPreferredSize] = useState<string>(
    waitlistEntry?.preferredSize ?? 'L'
  );
  const [isEditing, setIsEditing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (waitlistEntry) {
      setPreferredCategory(waitlistEntry.preferredCategory);
      setPreferredSize(waitlistEntry.preferredSize);
    }
  }, [waitlistEntry]);

  const isVerifiedMember = isVerifiedAuthUser(user);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting || !isVerifiedMember || !topCustomerEval.isEligible) {
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await onJoinWaitlist(preferredCategory, preferredSize);
      setIsEditing(false);
    } catch {
      setError('Could not save your VIP waitlist request. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleLeave = async () => {
    if (leaving) return;
    setLeaving(true);
    setError(null);
    try {
      await onLeaveWaitlist();
      setIsEditing(false);
    } catch {
      setError('Could not update your waitlist status right now.');
    } finally {
      setLeaving(false);
    }
  };

  return (
    <footer
      id="contact"
      className="w-full bg-[#C1FF00] text-[#101010] px-5 sm:px-8 pt-12 sm:pt-16 pb-8 flex flex-col gap-8 overflow-hidden"
    >
      <div className="max-w-[1320px] w-full mx-auto grid grid-cols-1 lg:grid-cols-12 gap-8 pb-8 border-b border-[#101010]/20">
        <div className="lg:col-span-6 flex flex-col gap-3">
          <p className="font-body text-[12px] tracking-[0.04em] text-[#101010]/75">
            {FOOTER_CONTENT.waitlistKicker}
          </p>
          <h3 className="font-display font-black text-[24px] sm:text-[30px] leading-[1.05] tracking-[-0.03em] text-[#101010] max-w-md">
            {FOOTER_CONTENT.waitlistHeading}
          </h3>

          {!isVerifiedMember ? (
            <div className="mt-2 bg-[#101010] text-[#F1F0EA] p-4 flex flex-col gap-3 max-w-md border border-[#101010]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 bg-[#C1FF00] text-[#101010] px-2 py-0.5 font-body text-[10px] font-semibold tracking-[0.04em]">
                  <Lock className="w-3 h-3" aria-hidden="true" />
                  <span>TOP CUSTOMERS ONLY</span>
                </span>
                {exclusiveClothesCount > 0 && (
                  <span className="font-body text-[10px] tracking-[0.04em] text-[#C1FF00] tabular-nums">
                    {exclusiveClothesCount} EXCLUSIVE PIECE
                    {exclusiveClothesCount === 1 ? '' : 'S'} ACTIVE
                  </span>
                )}
              </div>
              <p className="font-body text-[12px] leading-[1.45] text-[#F1F0EA]/80">
                Public sign-ups are closed. Qualify with{' '}
                <strong className="text-[#F1F0EA]">
                  {TOP_CUSTOMER_MIN_ORDERS}+ orders
                </strong>
                ,{' '}
                <strong className="text-[#F1F0EA]">
                  ${TOP_CUSTOMER_MIN_SPENT}+ spent
                </strong>
                , or{' '}
                <strong className="text-[#F1F0EA]">
                  {TOP_CUSTOMER_MIN_UNITS}+ pieces bought
                </strong>
                .
              </p>
              <button
                type="button"
                onClick={onSignIn}
                className="w-full sm:w-auto self-start bg-[#C1FF00] hover:bg-[#d2ff47] text-[#101010] px-4 py-2.5 font-body text-[11px] font-semibold tracking-[0.04em] transition-colors cursor-pointer"
              >
                SIGN IN TO CHECK ELIGIBILITY
              </button>
            </div>
          ) : !topCustomerEval.isEligible ? (
            <div className="mt-2 bg-[#101010] text-[#F1F0EA] p-4 flex flex-col gap-3 max-w-md border border-[#101010]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 bg-white/15 text-[#C1FF00] px-2 py-0.5 font-body text-[10px] tracking-[0.04em]">
                  <Lock className="w-3 h-3" aria-hidden="true" />
                  <span>NOT YET ELIGIBLE · TOP CUSTOMERS ONLY</span>
                </span>
                {exclusiveClothesCount > 0 && (
                  <span className="font-body text-[10px] tracking-[0.04em] text-[#F1F0EA]/70 tabular-nums">
                    {exclusiveClothesCount} VIP DROP
                    {exclusiveClothesCount === 1 ? '' : 'S'}
                  </span>
                )}
              </div>

              <div className="grid grid-cols-3 gap-2.5">
                <div className="flex flex-col gap-1">
                  <span className="font-body text-[10px] tracking-[0.03em] text-[#F1F0EA]/70 tabular-nums">
                    ORDERS {topCustomerEval.ordersCount}/
                    {TOP_CUSTOMER_MIN_ORDERS}
                  </span>
                  <div className="h-1.5 bg-white/15 overflow-hidden">
                    <div
                      className="h-full bg-[#C1FF00] transition-all"
                      style={{ width: `${topCustomerEval.ordersProgressPct}%` }}
                    />
                  </div>
                </div>
                <div className="flex flex-col gap-1">
                  <span className="font-body text-[10px] tracking-[0.03em] text-[#F1F0EA]/70 tabular-nums">
                    SPENT ${topCustomerEval.totalSpent}/$
                    {TOP_CUSTOMER_MIN_SPENT}
                  </span>
                  <div className="h-1.5 bg-white/15 overflow-hidden">
                    <div
                      className="h-full bg-[#C1FF00] transition-all"
                      style={{ width: `${topCustomerEval.spendProgressPct}%` }}
                    />
                  </div>
                </div>
                <div className="flex flex-col gap-1">
                  <span className="font-body text-[10px] tracking-[0.03em] text-[#F1F0EA]/70 tabular-nums">
                    PIECES {topCustomerEval.totalUnitsBought}/
                    {TOP_CUSTOMER_MIN_UNITS}
                  </span>
                  <div className="h-1.5 bg-white/15 overflow-hidden">
                    <div
                      className="h-full bg-[#C1FF00] transition-all"
                      style={{ width: `${topCustomerEval.unitsProgressPct}%` }}
                    />
                  </div>
                </div>
              </div>

              <p className="font-body text-[11.5px] leading-[1.45] text-[#F1F0EA]/75">
                Reach any one milestone above to qualify for the Top-N VIP Waitlist and receive time-limited exclusive drop invites.
              </p>

              <button
                type="button"
                onClick={onExploreClothes}
                className="w-full sm:w-auto self-start bg-[#C1FF00] hover:bg-[#d2ff47] text-[#101010] px-4 py-2.5 font-body text-[11px] font-semibold tracking-[0.04em] transition-colors cursor-pointer"
              >
                SHOP COLLECTION TO QUALIFY
              </button>
            </div>
          ) : waitlistEntry && !isEditing ? (() => {
            const hasActiveInvite = hasActiveDropAllocation(waitlistEntry);
            const remainingDropUnits = getRemainingDropUnits(waitlistEntry);
            const expiryText = waitlistEntry.expiresAtMs
              ? new Date(waitlistEntry.expiresAtMs).toLocaleDateString()
              : null;
            return (
            <div className="mt-2 bg-[#101010] text-[#F1F0EA] p-4 flex flex-col gap-3 max-w-md border border-[#101010]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 bg-[#C1FF00] text-[#101010] px-2 py-0.5 font-body text-[10px] font-semibold tracking-[0.04em]">
                  <Crown className="w-3 h-3" aria-hidden="true" />
                  <span>
                    {hasActiveInvite
                      ? 'INVITED FOR EXCLUSIVE DROP'
                      : waitlistEntry.status === 'INVITED'
                        ? 'INVITE EXPIRED OR CLAIMED'
                        : 'VIP WAITLIST CONFIRMED'}
                  </span>
                </span>
                <span className="font-body text-[10px] tracking-[0.03em] text-[#C1FF00]">
                  {waitlistEntry.dropId ?? CURRENT_EXCLUSIVE_DROP_ID} ·{' '}
                  {hasActiveInvite
                    ? `${remainingDropUnits}/${waitlistEntry.maxUnits ?? remainingDropUnits} LEFT`
                    : waitlistEntry.status}
                </span>
              </div>

              <p className="font-body text-[12px] text-[#F1F0EA]/90">
                {waitlistEntry.email} · PREFERRED:{' '}
                <strong className="text-[#C1FF00]">
                  {waitlistEntry.preferredCategory}
                </strong>{' '}
                · SIZE{' '}
                <strong className="text-[#C1FF00]">
                  {waitlistEntry.preferredSize}
                </strong>
              </p>

              {hasActiveInvite ? (
                <div className="bg-[#C1FF00] text-[#101010] p-2.5 flex flex-col gap-2">
                  <p className="font-body text-[11px] font-semibold leading-[1.4]">
                    {waitlistEntry.dropId ?? CURRENT_EXCLUSIVE_DROP_ID} INVITE ACTIVE —{' '}
                    {remainingDropUnits} of {waitlistEntry.maxUnits ?? remainingDropUnits}{' '}
                    exclusive piece{remainingDropUnits === 1 ? '' : 's'} remaining
                    {expiryText ? ` until ${expiryText}` : ''}.
                  </p>
                  <button
                    type="button"
                    onClick={onExploreClothes}
                    className="self-start bg-[#101010] hover:bg-[#262626] text-[#C1FF00] px-3 py-1.5 font-body text-[10px] font-semibold tracking-[0.04em] cursor-pointer"
                  >
                    EXPLORE EXCLUSIVE DROPS
                  </button>
                </div>
              ) : waitlistEntry.status === 'INVITED' ? (
                <p className="font-body text-[11px] leading-[1.4] text-[#F1F0EA]/75 bg-white/10 p-2.5">
                  Your {waitlistEntry.dropId ?? CURRENT_EXCLUSIVE_DROP_ID} allocation window has expired or reached its{' '}
                  {waitlistEntry.maxUnits ?? 0}-piece limit. Watch for the next studio drop invitation.
                </p>
              ) : null}

              <p className="font-body text-[11px] text-[#F1F0EA]/70 tabular-nums">
                {topCustomerEval.summaryLine}
              </p>

              {error && (
                <p role="alert" className="font-body text-[11px] text-[#fca5a5]">
                  {error}
                </p>
              )}

              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setIsEditing(true);
                  }}
                  className="border border-white/30 hover:border-[#C1FF00] text-[#F1F0EA] hover:text-[#C1FF00] px-3 py-1.5 font-body text-[11px] tracking-[0.03em] cursor-pointer"
                >
                  UPDATE PREFERENCES
                </button>
                <button
                  type="button"
                  disabled={leaving}
                  onClick={handleLeave}
                  className="font-body text-[11px] tracking-[0.03em] text-[#F1F0EA]/70 hover:text-[#C1FF00] underline underline-offset-4 cursor-pointer disabled:opacity-50"
                >
                  {leaving ? 'REMOVING...' : 'LEAVE WAITLIST'}
                </button>
              </div>
            </div>
            );
          })() : (
            <form
              onSubmit={handleSubmit}
              noValidate
              className="mt-2 bg-[#101010] text-[#F1F0EA] p-4 flex flex-col gap-3 max-w-md border border-[#101010]"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 bg-[#C1FF00] text-[#101010] px-2 py-0.5 font-body text-[10px] font-semibold tracking-[0.04em]">
                  <Crown className="w-3 h-3" aria-hidden="true" />
                  <span>TOP CUSTOMER ELIGIBLE</span>
                </span>
                <span className="font-body text-[10px] tracking-[0.03em] text-[#F1F0EA]/70 truncate">
                  {getUserSecondaryContact(user)}
                </span>
              </div>

              <p className="font-body text-[11px] tracking-[0.03em] text-[#C1FF00] tabular-nums">
                {topCustomerEval.summaryLine}
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div>
                  <label
                    htmlFor="vip-waitlist-category"
                    className="block font-body text-[10px] tracking-[0.04em] text-[#F1F0EA]/70 mb-1"
                  >
                    PREFERRED DROP
                  </label>
                  <select
                    id="vip-waitlist-category"
                    value={preferredCategory}
                    onChange={(e) =>
                      setPreferredCategory(
                        e.target.value as WaitlistPreferredCategory
                      )
                    }
                    className="w-full bg-[#1C1C1C] border border-white/25 focus:border-[#C1FF00] px-2.5 py-2 font-body text-[12px] text-[#F1F0EA] focus:outline-none cursor-pointer"
                  >
                    {WAITLIST_CATEGORY_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="vip-waitlist-size"
                    className="block font-body text-[10px] tracking-[0.04em] text-[#F1F0EA]/70 mb-1"
                  >
                    PREFERRED SIZE
                  </label>
                  <select
                    id="vip-waitlist-size"
                    value={preferredSize}
                    onChange={(e) => setPreferredSize(e.target.value)}
                    className="w-full bg-[#1C1C1C] border border-white/25 focus:border-[#C1FF00] px-2.5 py-2 font-body text-[12px] text-[#F1F0EA] focus:outline-none cursor-pointer"
                  >
                    {WAITLIST_SIZE_OPTIONS.map((size) => (
                      <option key={size} value={size}>
                        SIZE {size}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {error && (
                <p role="alert" className="font-body text-[11px] text-[#fca5a5]">
                  {error}
                </p>
              )}

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="submit"
                  disabled={submitting}
                  className="flex-1 bg-[#C1FF00] hover:bg-[#d2ff47] text-[#101010] px-4 py-2.5 font-body text-[11px] font-semibold tracking-[0.04em] transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                >
                  {submitting
                    ? 'SAVING...'
                    : waitlistEntry
                      ? 'SAVE PREFERENCES'
                      : 'JOIN EXCLUSIVE WAITLIST'}
                </button>
                {waitlistEntry && (
                  <button
                    type="button"
                    onClick={() => setIsEditing(false)}
                    className="border border-white/25 hover:border-[#C1FF00] text-[#F1F0EA] px-3 py-2.5 font-body text-[11px] tracking-[0.03em] cursor-pointer"
                  >
                    CANCEL
                  </button>
                )}
              </div>
            </form>
          )}
        </div>

        <div className="lg:col-span-6 grid grid-cols-2 sm:grid-cols-3 gap-6">
          <div className="flex flex-col gap-2.5">
            <span className="font-body text-[11px] tracking-[0.04em] text-[#101010]/70">
              NAVIGATE
            </span>
            <button
              type="button"
              onClick={() => scrollToSection('drop')}
              className="text-left font-body text-[13px] tracking-[0.03em] hover:underline underline-offset-4 cursor-pointer"
            >
              NEW DROP
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('best-sellers')}
              className="text-left font-body text-[13px] tracking-[0.03em] hover:underline underline-offset-4 cursor-pointer"
            >
              BEST SELLING
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('lookbook')}
              className="text-left font-body text-[13px] tracking-[0.03em] hover:underline underline-offset-4 cursor-pointer"
            >
              LOOKBOOK
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('story')}
              className="text-left font-body text-[13px] tracking-[0.03em] hover:underline underline-offset-4 cursor-pointer"
            >
              THE BRAND
            </button>
          </div>

          <div className="flex flex-col gap-2.5">
            <span className="font-body text-[11px] tracking-[0.04em] text-[#101010]/70">
              STOREFRONT
            </span>
            <button
              type="button"
              onClick={() => scrollToSection('fit-builder')}
              className="text-left font-body text-[13px] tracking-[0.03em] hover:underline underline-offset-4 cursor-pointer"
            >
              STYLED FITS
            </button>
            <button
              type="button"
              onClick={onExploreClothes}
              className="text-left font-body text-[13px] tracking-[0.03em] hover:underline underline-offset-4 cursor-pointer"
            >
              EXPLORE ARCHIVE
            </button>
            <button
              type="button"
              onClick={onOpenCart}
              className="text-left font-body text-[13px] tracking-[0.03em] hover:underline underline-offset-4 cursor-pointer tabular-nums"
            >
              YOUR BAG ({bagCount})
            </button>
            {onOpenTrackOrder && (
              <button
                type="button"
                onClick={onOpenTrackOrder}
                className="text-left font-body text-[13px] tracking-[0.03em] hover:underline underline-offset-4 cursor-pointer"
              >
                TRACK ORDER
              </button>
            )}
            <button
              type="button"
              onClick={onOpenAdmin}
              className="text-left font-body text-[13px] tracking-[0.03em] hover:underline underline-offset-4 cursor-pointer"
            >
              {getStudioTriggerLabel(isAdminManager, isTeamAuthorized, isRootAdmin)}
            </button>
          </div>

          <div className="col-span-2 sm:col-span-1 flex flex-col gap-2">
            <span className="font-body text-[11px] tracking-[0.04em] text-[#101010]/70">
              SHIPPING &amp; PRIVACY
            </span>
            <p className="font-body text-[12px] leading-[1.45] text-[#101010]/85">
              {FOOTER_CONTENT.shippingPolicy}
            </p>
            <div className="pt-1 flex flex-wrap items-center gap-3">
              {onOpenPrivacy && (
                <button
                  type="button"
                  onClick={onOpenPrivacy}
                  className="text-left font-body text-[11px] font-semibold tracking-[0.04em] underline underline-offset-4 cursor-pointer"
                >
                  PRIVACY POLICY &amp; DATA
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      <motion.div
        initial={{ opacity: 0, y: 18 }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: false, amount: 0.1 }}
        transition={{ duration: 0.6, delay: 0.14, ease: EASE }}
        className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2"
      >
        <p className="font-body text-[13px] sm:text-[14px] leading-[1.2] tracking-[0.03em] text-[#101010]">
          {FOOTER_CONTENT.tagline}
        </p>
        <p className="font-body text-[13px] sm:text-[14px] leading-[1.2] tracking-[0.03em] text-[#101010] whitespace-nowrap">
          {FOOTER_CONTENT.copyright}
        </p>
      </motion.div>

      <div
        className="w-full overflow-hidden"
        style={{ containerType: 'inline-size' }}
      >
        <motion.h2
          initial={{ opacity: 0, y: 44 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: false, amount: 0.15 }}
          transition={{ duration: 0.8, delay: 0.3, ease: EASE }}
          className="font-display font-black text-[#101010] leading-none tracking-[-0.06em] select-none m-0 p-0"
          style={{ fontSize: '20.7cqw' }}
        >
          {FOOTER_CONTENT.wordmark}
        </motion.h2>
      </div>
    </footer>
  );
}
