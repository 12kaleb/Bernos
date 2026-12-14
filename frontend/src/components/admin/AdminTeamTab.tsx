import { type FormEvent } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  Lock,
  Mail,
  PauseCircle,
  PlayCircle,
  Send,
  Trash2,
} from 'lucide-react';
import type { ShopLocation } from '../../data/shops';
import { ADMIN_EMAIL } from '../../utils/adminCatalog';
import {
  normalizeBranchId,
  resolveBranchShortLabel,
  type NewTeamMemberInput,
  type TeamMemberFormErrors,
  type TeamMemberRecord,
  type TeamMemberRole,
} from '../../utils/adminOperations';
import type {
  BackendCreateInviteResponse,
  BackendTeamInviteSummary,
} from '../../utils/backendApi';
import type { StudioRoleCapabilities } from '../../utils/rolePermissions';

export type IssuedTeamInvite = BackendCreateInviteResponse & {
  name: string;
  email: string;
  role: TeamMemberRole;
  branchId?: string;
  branchName?: string;
};

export interface AdminTeamTabProps {
  roleCaps: StudioRoleCapabilities;
  isAdminManager: boolean;
  shops: ShopLocation[];
  activeBranchFilter: string;
  activeTeamCount: number;
  branchScopedTeam: TeamMemberRecord[];
  defaultInviteBranchId: string;
  teamForm: NewTeamMemberInput;
  onChangeTeamForm: (
    updater:
      | NewTeamMemberInput
      | ((prev: NewTeamMemberInput) => NewTeamMemberInput)
  ) => void;
  teamErrors: TeamMemberFormErrors;
  onClearTeamError: (field: keyof TeamMemberFormErrors) => void;
  teamSubmitting: boolean;
  teamActionId: string | null;
  teamSuccessMsg: string | null;
  teamActionError: string | null;
  teamInvites: BackendTeamInviteSummary[];
  issuedInvite: IssuedTeamInvite | null;
  inviteCopiedType: 'LINK' | 'MESSAGE' | null;
  onSubmitTeam: (event: FormEvent<HTMLFormElement>) => void;
  onCopyIssuedInvite: (mode: 'LINK' | 'MESSAGE') => void;
  onResendTeamInvite: (member: TeamMemberRecord) => void;
  onToggleTeamStatus: (member: TeamMemberRecord) => void;
  onChangeTeamRole: (member: TeamMemberRecord, nextRole: TeamMemberRole) => void;
  onChangeTeamBranch: (member: TeamMemberRecord, nextBranchId: string) => void;
  onRemoveMember: (member: TeamMemberRecord) => void;
  canManageMemberRow: (member: TeamMemberRecord) => boolean;
}

export function AdminTeamTab({
  roleCaps,
  isAdminManager,
  shops,
  activeBranchFilter,
  activeTeamCount,
  branchScopedTeam,
  defaultInviteBranchId,
  teamForm,
  onChangeTeamForm,
  teamErrors,
  onClearTeamError,
  teamSubmitting,
  teamActionId,
  teamSuccessMsg,
  teamActionError,
  teamInvites,
  issuedInvite,
  inviteCopiedType,
  onSubmitTeam,
  onCopyIssuedInvite,
  onResendTeamInvite,
  onToggleTeamStatus,
  onChangeTeamRole,
  onChangeTeamBranch,
  onRemoveMember,
  canManageMemberRow,
}: AdminTeamTabProps) {
  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
      {/* Left: Add Team Member Form */}
      <div className="lg:col-span-5 bg-[#F8F7F3] border border-[#101010]/20 p-5 sm:p-6 flex flex-col gap-5">
        <div className="border-b border-[#101010]/15 pb-3">
          <p className="font-body text-[11px] tracking-[0.04em] text-[#101010]/65">
            {roleCaps.canManageBranchAdmins
              ? 'ROOT ADMIN · BRANCH ADMIN & TEAM INVITATIONS'
              : `BRANCH ADMIN (${roleCaps.branchName}) · TEAM INVITATIONS`}
          </p>
          <h3 className="mt-0.5 font-display font-black text-[22px] tracking-[-0.03em] text-[#101010]">
            {roleCaps.canManageBranchAdmins
              ? 'INVITE BRANCH ADMIN OR TEAM'
              : 'INVITE BRANCH TEAM'}
          </h3>
        </div>

        {isAdminManager ? (
          <form onSubmit={onSubmitTeam} noValidate className="flex flex-col gap-4">
            <div>
              <label
                htmlFor="team-member-name"
                className="block font-body text-[11px] tracking-[0.04em] text-[#101010] mb-1.5"
              >
                TEAM MEMBER NAME *
              </label>
              <input
                id="team-member-name"
                type="text"
                maxLength={80}
                value={teamForm.name}
                onChange={(e) => {
                  onChangeTeamForm((prev) => ({ ...prev, name: e.target.value }));
                  if (teamErrors.name) onClearTeamError('name');
                }}
                placeholder="Maya Lin"
                className="w-full bg-white border border-[#101010]/25 focus:border-[#101010] px-3.5 py-2.5 font-body text-[13px] text-[#101010] focus:outline-none"
              />
              {teamErrors.name && (
                <p className="mt-1 font-body text-[11px] text-[#B91C1C]">
                  {teamErrors.name}
                </p>
              )}
            </div>

            <div>
              <label
                htmlFor="team-member-email"
                className="block font-body text-[11px] tracking-[0.04em] text-[#101010] mb-1.5"
              >
                MEMBER ACCOUNT EMAIL *
              </label>
              <input
                id="team-member-email"
                type="email"
                maxLength={120}
                value={teamForm.email}
                onChange={(e) => {
                  onChangeTeamForm((prev) => ({ ...prev, email: e.target.value }));
                  if (teamErrors.email) onClearTeamError('email');
                }}
                placeholder="teammate@bernos.studio"
                className="w-full bg-white border border-[#101010]/25 focus:border-[#101010] px-3.5 py-2.5 font-body text-[13px] text-[#101010] focus:outline-none"
              />
              {teamErrors.email && (
                <p className="mt-1 font-body text-[11px] text-[#B91C1C]">
                  {teamErrors.email}
                </p>
              )}
            </div>

            <div>
              <label
                htmlFor="team-member-branch"
                className="block font-body text-[11px] tracking-[0.04em] text-[#101010] mb-1.5"
              >
                ASSIGNED BRANCH *
              </label>
              {roleCaps.canManageBranchAdmins ? (
                <select
                  id="team-member-branch"
                  value={teamForm.branchId || defaultInviteBranchId}
                  onChange={(e) => {
                    const nextId = normalizeBranchId(e.target.value);
                    const shopMatch = shops.find((s) => s.id === nextId);
                    onChangeTeamForm((prev) => ({
                      ...prev,
                      branchId: nextId,
                      branchName:
                        shopMatch?.name || resolveBranchShortLabel(nextId, shops),
                    }));
                  }}
                  className="w-full bg-white border border-[#101010]/25 focus:border-[#101010] px-3.5 py-2.5 font-body text-[13px] text-[#101010] focus:outline-none cursor-pointer"
                >
                  {shops.map((shop) => (
                    <option key={shop.id} value={shop.id}>
                      {shop.shortLabel} — {shop.city.toUpperCase()} (
                      {shop.country.toUpperCase()})
                    </option>
                  ))}
                </select>
              ) : (
                <div
                  id="team-member-branch"
                  className="w-full bg-[#E8E7E0] border border-[#101010]/25 px-3.5 py-2.5 font-body text-[12px] font-semibold tracking-[0.03em] text-[#101010] flex items-center justify-between"
                >
                  <span>{roleCaps.branchName}</span>
                  <Lock className="w-3.5 h-3.5 text-[#101010]/60" aria-hidden="true" />
                </div>
              )}
            </div>

            <div>
              <span className="block font-body text-[11px] tracking-[0.04em] text-[#101010] mb-1.5">
                ACCESS ROLE
              </span>
              {roleCaps.canManageBranchAdmins ? (
                <div className="grid grid-cols-2 gap-2">
                  {(['TEAM', 'ADMIN'] as TeamMemberRole[]).map((role) => {
                    const active = teamForm.role === role;
                    return (
                      <button
                        key={role}
                        type="button"
                        aria-pressed={active}
                        onClick={() =>
                          onChangeTeamForm((prev) => ({ ...prev, role }))
                        }
                        className={`border py-2.5 px-3 font-body text-[11px] tracking-[0.03em] transition-colors cursor-pointer text-left ${
                          active
                            ? 'border-[#101010] bg-[#101010] text-[#C1FF00]'
                            : 'border-[#101010]/25 bg-white text-[#101010] hover:border-[#101010]'
                        }`}
                      >
                        <span className="block font-semibold">
                          {role === 'ADMIN' ? 'BRANCH ADMIN' : 'BRANCH TEAM'}
                        </span>
                        <span className="block text-[10px] opacity-75 mt-0.5">
                          {role === 'ADMIN'
                            ? 'Runs assigned branch · Staff, Orders, Catalog, Dispatch'
                            : 'Operations Only · Branch Orders, QR Verify, Stock'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="border border-[#101010] bg-[#101010] text-[#C1FF00] py-2.5 px-3 font-body text-[11px] tracking-[0.03em]">
                  <span className="block font-semibold">
                    BRANCH TEAM ({roleCaps.branchName})
                  </span>
                  <span className="block text-[10px] text-[#F1F0EA]/75 mt-0.5">
                    Branch Admins are appointed exclusively by Root Admin (
                    {ADMIN_EMAIL || 'Root Admin'}).
                  </span>
                </div>
              )}
            </div>

            <div className="bg-[#E8E7E0] border border-[#101010]/15 px-3.5 py-2.5 font-body text-[11px] leading-[1.45] text-[#101010]/80">
              Colleagues receive a single-use setup link scoped to their assigned branch (valid 72h) and must set a strong password (10+ chars, uppercase, lowercase, number, special character, no spaces).
            </div>

            {teamSuccessMsg && (
              <p
                role="status"
                className="font-body text-[12px] text-[#101010] bg-[#C1FF00]/40 border border-[#101010] px-3.5 py-2.5"
              >
                {teamSuccessMsg}
              </p>
            )}

            {issuedInvite && (
              <div className="bg-[#101010] text-[#F1F0EA] border-2 border-[#C1FF00] p-4 flex flex-col gap-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-body text-[10px] font-semibold tracking-[0.05em] text-[#C1FF00]">
                    {issuedInvite.emailSent
                      ? 'INVITE EMAIL SENT + SETUP LINK READY'
                      : 'SINGLE-USE SETUP LINK READY'}
                  </span>
                  <span className="font-body text-[10px] text-white/75">
                    {issuedInvite.role === 'ADMIN' ? 'BRANCH ADMIN' : 'TEAM'} ·{' '}
                    {issuedInvite.branchName ||
                      resolveBranchShortLabel(issuedInvite.branchId, shops)}
                  </span>
                </div>
                <input
                  type="text"
                  readOnly
                  aria-label="Generated team invitation link"
                  value={issuedInvite.inviteUrl}
                  onFocus={(e) => e.currentTarget.select()}
                  className="w-full bg-black/50 border border-white/25 px-3 py-2 font-body text-[11px] text-[#C1FF00] select-all outline-none"
                />
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => onCopyIssuedInvite('LINK')}
                    className="inline-flex items-center gap-1.5 bg-[#C1FF00] hover:bg-[#d2ff47] text-[#101010] px-3 py-1.5 font-body text-[10px] font-semibold tracking-[0.04em] cursor-pointer"
                  >
                    {inviteCopiedType === 'LINK' ? (
                      <Check className="w-3.5 h-3.5" aria-hidden="true" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                    )}
                    <span>
                      {inviteCopiedType === 'LINK'
                        ? 'LINK COPIED'
                        : 'COPY INVITE LINK'}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onCopyIssuedInvite('MESSAGE')}
                    className="inline-flex items-center gap-1.5 border border-white/30 hover:border-[#C1FF00] text-[#F1F0EA] hover:text-[#C1FF00] px-3 py-1.5 font-body text-[10px] tracking-[0.04em] cursor-pointer"
                  >
                    <Mail className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>
                      {inviteCopiedType === 'MESSAGE'
                        ? 'MESSAGE COPIED'
                        : 'COPY INVITE NOTE'}
                    </span>
                  </button>
                  <a
                    href={issuedInvite.inviteUrl}
                    className="inline-flex items-center gap-1 border border-white/20 hover:border-white text-white/80 hover:text-white px-2.5 py-1.5 font-body text-[10px] tracking-[0.04em]"
                  >
                    <ExternalLink className="w-3 h-3" aria-hidden="true" />
                    <span>OPEN</span>
                  </a>
                </div>
              </div>
            )}

            {teamActionError && (
              <p
                role="alert"
                className="font-body text-[12px] text-[#991b1b] bg-[#fee2e2] border border-[#991b1b]/30 px-3.5 py-2.5"
              >
                {teamActionError}
              </p>
            )}

            <button
              type="submit"
              disabled={teamSubmitting}
              className="w-full inline-flex items-center justify-center gap-2 bg-[#101010] hover:bg-[#262626] text-[#C1FF00] py-3.5 px-5 font-body text-[12px] tracking-[0.04em] transition-colors cursor-pointer disabled:opacity-50"
            >
              <Send className="w-4 h-4" aria-hidden="true" />
              <span>
                {teamSubmitting ? 'SENDING INVITATION...' : 'SEND INVITATION LINK'}
              </span>
            </button>
          </form>
        ) : (
          <div className="bg-[#E8E7E0] border border-[#101010]/20 p-4 font-body text-[13px] leading-[1.5] text-[#101010]/80">
            You have <strong>TEAM</strong> access to verify customer QR codes, advance active order fulfillment, settle courier handoffs, and update SKU inventory counts. Only the Root Admin or Branch Admin can manage branch staff.
          </div>
        )}
      </div>

      {/* Right: Active Team Directory */}
      <div className="lg:col-span-7 bg-[#F8F7F3] border border-[#101010]/20 p-5 sm:p-6 flex flex-col gap-4">
        <div className="border-b border-[#101010]/15 pb-3 flex items-center justify-between gap-2">
          <div>
            <p className="font-body text-[11px] tracking-[0.04em] text-[#101010]/65">
              {roleCaps.canViewAllBranches
                ? activeBranchFilter === 'ALL'
                  ? 'ALL BRANCHES · ROOT ADMIN HIERARCHY'
                  : `FILTERED BRANCH: ${resolveBranchShortLabel(activeBranchFilter, shops)}`
                : `SCOPED BRANCH ROSTER: ${roleCaps.branchName}`}
            </p>
            <h3 className="mt-0.5 font-display font-black text-[22px] tracking-[-0.03em] text-[#101010]">
              TEAM DIRECTORY ({activeTeamCount} ACTIVE)
            </h3>
          </div>
        </div>

        <ul className="divide-y divide-[#101010]/15">
          <li className="py-3.5 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <p className="font-body text-[13px] font-semibold text-[#101010]">
                  PRIMARY ROOT OWNER
                </p>
                <span className="border border-[#101010] bg-white px-2 py-0.5 font-body text-[9.5px] font-semibold tracking-[0.04em] text-[#101010]">
                  ALL BRANCHES
                </span>
              </div>
              <p className="font-body text-[12px] text-[#101010]/70 truncate">
                {ADMIN_EMAIL || 'Configured server-side via ROOT_ADMIN_EMAIL'}
              </p>
            </div>
            <span className="bg-[#101010] text-[#C1FF00] px-2.5 py-1 font-body text-[10px] tracking-[0.04em] shrink-0">
              ROOT ADMIN
            </span>
          </li>

          {branchScopedTeam.length === 0 ? (
            <li className="py-6 font-body text-[13px] text-[#101010]/70">
              No branch staff assigned in this view yet. Invite a colleague on the left so they can set their password and activate access for their branch.
            </li>
          ) : (
            branchScopedTeam.map((member) => {
              const memberBranchId = normalizeBranchId(member.branchId);
              const memberBranchLabel =
                member.branchName || resolveBranchShortLabel(memberBranchId, shops);
              const memberManageable = canManageMemberRow(member);
              const latestInvite = teamInvites.find(
                (inv) => inv.email.toLowerCase() === member.email.toLowerCase()
              );
              const inviteBadge =
                latestInvite?.status === 'CONSUMED'
                  ? { label: 'PASSWORD SET', cls: 'bg-[#101010] text-[#C1FF00]' }
                  : latestInvite?.status === 'PENDING'
                    ? {
                        label: 'INVITE PENDING',
                        cls: 'border border-[#101010] bg-white text-[#101010]',
                      }
                    : latestInvite?.status === 'EXPIRED'
                      ? {
                          label: 'INVITE EXPIRED',
                          cls: 'bg-[#fee2e2] text-[#991b1b]',
                        }
                      : null;

              return (
                <li
                  key={member.id}
                  className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <p className="font-body text-[13px] font-semibold text-[#101010]">
                        {member.name.toUpperCase()}
                      </p>
                      <span className="border border-[#101010]/30 bg-white px-2 py-0.5 font-body text-[10px] font-semibold tracking-[0.03em] text-[#101010]">
                        {memberBranchLabel}
                      </span>
                      <span
                        className={`px-2 py-0.5 font-body text-[10px] tracking-[0.03em] ${
                          member.role === 'ADMIN'
                            ? 'bg-[#101010] text-[#C1FF00]'
                            : 'bg-[#E8E7E0] text-[#101010]'
                        }`}
                      >
                        {member.role === 'ADMIN' ? 'BRANCH ADMIN' : 'TEAM'}
                      </span>
                      <span
                        className={`px-2 py-0.5 font-body text-[10px] tracking-[0.03em] ${
                          member.status === 'ACTIVE'
                            ? 'bg-[#C1FF00] text-[#101010]'
                            : 'bg-[#101010]/15 text-[#101010]/70'
                        }`}
                      >
                        {member.status}
                      </span>
                      {inviteBadge && (
                        <span
                          className={`px-2 py-0.5 font-body text-[10px] tracking-[0.03em] ${inviteBadge.cls}`}
                        >
                          {inviteBadge.label}
                        </span>
                      )}
                    </div>
                    <p className="font-body text-[12px] text-[#101010]/70 truncate">
                      {member.email}
                    </p>
                  </div>

                  {memberManageable ? (
                    <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
                      <button
                        type="button"
                        disabled={teamActionId === member.id}
                        onClick={() => onResendTeamInvite(member)}
                        aria-label={`Send or resend invitation link for ${member.name}`}
                        title="Send or regenerate single-use password setup link"
                        className="inline-flex items-center gap-1 border border-[#101010]/30 hover:border-[#101010] hover:bg-[#101010] hover:text-[#C1FF00] bg-white px-2.5 py-1.5 font-body text-[10px] tracking-[0.03em] text-[#101010] transition-colors cursor-pointer disabled:opacity-40"
                      >
                        <Send className="w-3 h-3" aria-hidden="true" />
                        <span>{latestInvite ? 'RESEND' : 'SEND INVITE'}</span>
                      </button>
                      {roleCaps.canManageBranchAdmins && (
                        <>
                          <select
                            aria-label={`Branch for ${member.name}`}
                            disabled={teamActionId === member.id}
                            value={memberBranchId}
                            onChange={(e) =>
                              onChangeTeamBranch(member, e.target.value)
                            }
                            className="bg-white border border-[#101010]/25 px-2 py-1.5 font-body text-[10.5px] tracking-[0.03em] text-[#101010] cursor-pointer max-w-[160px]"
                          >
                            {!shops.some((s) => s.id === memberBranchId) && (
                              <option value={memberBranchId}>
                                {memberBranchLabel}
                              </option>
                            )}
                            {shops.map((shop) => (
                              <option key={shop.id} value={shop.id}>
                                {shop.shortLabel}
                              </option>
                            ))}
                          </select>
                          <select
                            aria-label={`Role for ${member.name}`}
                            disabled={teamActionId === member.id}
                            value={member.role}
                            onChange={(e) =>
                              onChangeTeamRole(
                                member,
                                e.target.value as TeamMemberRole
                              )
                            }
                            className="bg-white border border-[#101010]/25 px-2.5 py-1.5 font-body text-[11px] tracking-[0.03em] text-[#101010] cursor-pointer"
                          >
                            <option value="TEAM">TEAM</option>
                            <option value="ADMIN">BRANCH ADMIN</option>
                          </select>
                        </>
                      )}
                      <button
                        type="button"
                        disabled={teamActionId === member.id}
                        onClick={() => onToggleTeamStatus(member)}
                        aria-label={
                          member.status === 'ACTIVE'
                            ? `Pause access for ${member.name}`
                            : `Activate access for ${member.name}`
                        }
                        title={
                          member.status === 'ACTIVE'
                            ? 'Pause access'
                            : 'Reactivate access'
                        }
                        className="p-1.5 border border-[#101010]/25 hover:border-[#101010] text-[#101010] cursor-pointer disabled:opacity-40"
                      >
                        {member.status === 'ACTIVE' ? (
                          <PauseCircle className="w-4 h-4" />
                        ) : (
                          <PlayCircle className="w-4 h-4" />
                        )}
                      </button>
                      <button
                        type="button"
                        disabled={teamActionId === member.id}
                        onClick={() => onRemoveMember(member)}
                        aria-label={`Remove ${member.name} from team`}
                        className="p-1.5 border border-[#101010]/25 hover:border-[#991b1b] hover:text-[#991b1b] text-[#101010]/75 cursor-pointer disabled:opacity-40"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  ) : (
                    <span className="border border-[#101010]/25 bg-white px-2.5 py-1 font-body text-[10px] tracking-[0.03em] text-[#101010]/75 shrink-0">
                      {member.role === 'ADMIN'
                        ? 'BRANCH ADMIN · ROOT ONLY'
                        : member.role}
                    </span>
                  )}
                </li>
              );
            })
          )}
        </ul>
      </div>
    </div>
  );
}
