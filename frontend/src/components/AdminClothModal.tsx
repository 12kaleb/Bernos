import { useEffect, useState, type FormEvent } from 'react';
import {
  BarChart3,
  Check,
  Crown,
  ExternalLink,
  Heart,
  Layers,
  Lock,
  MapPin,
  Package,
  Plus,
  ShieldAlert,
  ShieldCheck,
  ShoppingBag,
  Store,
  Truck,
  Users,
  X,
} from 'lucide-react';
import { AdminAnalyticsTab } from './admin/AdminAnalyticsTab';
import type { FitPreset, LookbookEntry, ProductItem } from '../data/collection';
import {
  DEFAULT_SHOP_LOCATION,
  DEFAULT_SHOP_LOCATIONS,
  type ShopLocation,
} from '../data/shops';
import {
  signInWithGoogleSupabase,
  signOutSupabase,
  type BernosAuthUser,
} from '../supabase';
import {
  ADMIN_EMAIL,
  isAdminEmail,
  type ClothDocumentUpdatePayload,
  type ClothDocumentWritePayload,
  type RemoteProductItem,
} from '../utils/adminCatalog';
import {
  buildTeamMemberPayload,
  clearLocalGuestOrders,
  clearPersistedDeliverySelection,
  computeStorefrontSummary,
  DEFAULT_BRANCH_ID,
  DEFAULT_BRANCH_NAME,
  findLocalGuestOrderByCode,
  findOrderByVerificationCode,
  formatOrderStatusLabel,
  getEffectiveSizeStockMap,
  normalizeBranchId,
  normalizeVerificationCode,
  orderMatchesBranch,
  resolveBranchShortLabel,
  updateLocalGuestOrderStatus,
  validateTeamMemberInput,
  type NewTeamMemberInput,
  type OrderRecordSummary,
  type OrderStatus,
  type ProductStatsRecord,
  type TeamMemberFormErrors,
  type TeamMemberRecord,
  type TeamMemberRole,
  type TeamMemberStatus,
  type TeamMemberWritePayload,
} from '../utils/adminOperations';
import {
  downloadOrdersCsvFromBackend,
  createTeamInviteOnBackend,
  fetchBackendAuditLogs,
  fetchTeamInvitesFromBackend,
  revokeTeamInvitesOnBackend,
  type BackendAuditEntry,
  type BackendTeamInviteSummary,
} from '../utils/backendApi';
import { formatCurrency } from '../utils/catalog';
import {
  buildTopCustomerLeaderboard,
  type ExclusiveWaitlistEntry,
  type WaitlistStatus,
} from '../utils/exclusiveWaitlist';
import {
  type AdminOrderFulfillmentFilter,
  type AdminOrderStatusFilter,
} from '../utils/orderManagement';
import { formatTeamInviteMessage } from '../utils/passwordPolicy';
import {
  getStudioRoleCapabilities,
  resolveStudioActiveTab,
  type StudioWorkspaceTab,
} from '../utils/rolePermissions';
import type {
  RemoteFitPreset,
  StyledFitUpdatePayload,
  StyledFitWritePayload,
} from '../utils/styledFits';
import { AdminCatalogTab } from './AdminCatalogTab';
import { AdminDispatchTab } from './AdminDispatchTab';
import { AdminShopLocationsTab } from './AdminShopLocationsTab';
import { AdminStyledFitsTab } from './AdminStyledFitsTab';
import { OrderQrScannerModal } from './OrderQrScannerModal';
import { AdminOpsToolsTab } from './admin/AdminOpsToolsTab';
import { AdminRecordsTab } from './admin/AdminRecordsTab';
import { AdminTeamTab, type IssuedTeamInvite } from './admin/AdminTeamTab';
import { AdminWaitlistTab } from './admin/AdminWaitlistTab';

export type AdminStudioTab = StudioWorkspaceTab;

interface AdminClothModalProps {
  isOpen: boolean;
  onClose: () => void;
  user: BernosAuthUser | null;
  isTeamAuthorized: boolean;
  isAdminManager: boolean;
  isRootAdmin?: boolean;
  teamMembership: TeamMemberRecord | null;
  allProducts: ProductItem[];
  remoteProducts: RemoteProductItem[];
  styledFits: FitPreset[];
  remoteStyledFits: RemoteFitPreset[];
  lookbookFrames?: LookbookEntry[];
  deletedDefaultLookbookIds?: string[];
  statsMap: Record<string, ProductStatsRecord>;
  unsyncedLikedIds: Set<string>;
  teamMembers: TeamMemberRecord[];
  orders: OrderRecordSummary[];
  waitlistEntries: ExclusiveWaitlistEntry[];
  onCreateCloth: (payload: ClothDocumentWritePayload) => Promise<void>;
  onUpdateCloth?: (
    clothId: string,
    payload: ClothDocumentUpdatePayload,
    clearSizeStock?: boolean
  ) => Promise<void>;
  onDeleteCloth: (clothId: string) => Promise<void>;
  onCreateStyledFit: (payload: StyledFitWritePayload) => Promise<void>;
  onUpdateStyledFit?: (
    fitId: string,
    payload: StyledFitUpdatePayload,
    clearImage?: boolean
  ) => Promise<void>;
  onDeleteStyledFit: (fitId: string) => Promise<void>;
  onPreviewStyledFit: (preset: FitPreset) => void;
  onUpdateStock: (product: ProductItem, nextStock: number) => Promise<void>;
  onUpdateSizeStock?: (
    product: ProductItem,
    nextSizeStock: Record<string, number>
  ) => Promise<void>;
  onAddTeamMember: (payload: TeamMemberWritePayload) => Promise<void>;
  onUpdateTeamMember: (
    memberId: string,
    patch: {
      role?: TeamMemberRole;
      status?: TeamMemberStatus;
      branchId?: string;
      branchName?: string;
    }
  ) => Promise<void>;
  onRemoveTeamMember: (memberId: string) => Promise<void>;
  onUpdateOrderStatus: (orderId: string, status: OrderStatus) => Promise<void>;
  onCancelOrder?: (order: OrderRecordSummary) => Promise<void>;
  onRefreshLookbook?: () => Promise<void>;
  onRefreshStats?: () => Promise<void>;
  onCatalogUpdated?: () => Promise<void>;
  onUpdateWaitlistStatus: (
    userId: string,
    status: WaitlistStatus,
    options?: { dropId?: string; expiresInHours?: number; maxUnits?: number }
  ) => Promise<void>;
  onInviteAllWaiting: (options?: {
    dropId?: string;
    expiresInHours?: number;
    maxUnits?: number;
    limit?: number;
  }) => Promise<number>;
  onLookupOrderByCode?: (code: string) => Promise<OrderRecordSummary | null>;
  shops?: ShopLocation[];
  activeShop?: ShopLocation;
  onSelectActiveShop?: (shopId: string) => Promise<void>;
  onSaveCustomShop?: (input: {
    id?: string;
    name: string;
    shortLabel?: string;
    address: string;
    city: string;
    country: string;
    postalCode?: string;
    phoneHint?: string;
    coordinates: { lng: number; lat: number };
    setActive?: boolean;
  }) => Promise<void>;
  onDeleteCustomShop?: (shopId: string) => Promise<void>;
  deletedDefaultShopIds?: string[];
  onRestoreDefaultShops?: () => Promise<void>;
  onSelectProduct: (product: ProductItem) => void;
  onOpenArchive: () => void;
  disableEscape?: boolean;
}

function getFriendlyAuthError(error: unknown): string {
  if (error instanceof Error && error.message.toLowerCase().includes('not configured')) {
    return error.message;
  }
  return 'Could not authenticate with Google right now. Please try again.';
}

export function AdminClothModal({
  isOpen,
  onClose,
  user,
  isTeamAuthorized,
  isAdminManager,
  isRootAdmin,
  teamMembership,
  allProducts,
  remoteProducts,
  styledFits,
  remoteStyledFits,
  lookbookFrames = [],
  statsMap,
  unsyncedLikedIds,
  teamMembers,
  orders,
  waitlistEntries,
  onCreateCloth,
  onUpdateCloth,
  onDeleteCloth,
  onCreateStyledFit,
  onUpdateStyledFit,
  onDeleteStyledFit,
  onPreviewStyledFit,
  onUpdateStock,
  onUpdateSizeStock,
  onAddTeamMember,
  onUpdateTeamMember,
  onRemoveTeamMember,
  onUpdateOrderStatus,
  onCancelOrder,
  onRefreshLookbook,
  onRefreshStats,
  onCatalogUpdated,
  onUpdateWaitlistStatus,
  onInviteAllWaiting,
  onLookupOrderByCode,
  shops = DEFAULT_SHOP_LOCATIONS,
  activeShop = DEFAULT_SHOP_LOCATION,
  onSelectActiveShop,
  onSaveCustomShop,
  onDeleteCustomShop,
  deletedDefaultShopIds = [],
  onRestoreDefaultShops,
  onSelectProduct,
  onOpenArchive,
  disableEscape = false,
}: AdminClothModalProps) {
  const resolvedIsRootAdmin = isRootAdmin ?? isAdminEmail(user?.email);
  const callerBranchId = resolvedIsRootAdmin
    ? 'ALL'
    : normalizeBranchId(teamMembership?.branchId);
  const callerBranchName = resolvedIsRootAdmin
    ? 'ALL BRANCHES'
    : teamMembership?.branchName ||
      resolveBranchShortLabel(callerBranchId, shops);
  const roleCaps = getStudioRoleCapabilities(isAdminManager, isTeamAuthorized, {
    isRootAdmin: resolvedIsRootAdmin,
    branchId: callerBranchId,
    branchName: callerBranchName,
  });
  const [selectedBranchFilter, setSelectedBranchFilter] =
    useState<string>('ALL');
  const activeBranchFilter = roleCaps.canViewAllBranches
    ? selectedBranchFilter
    : roleCaps.branchId;
  const [activeTab, setActiveTab] = useState<AdminStudioTab>(roleCaps.defaultTab);
  const [authSubmitting, setAuthSubmitting] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [publishError, setPublishError] = useState<string | null>(null);
  const [lastPublishedName, setLastPublishedName] = useState<string | null>(null);

  // Inventory & orders state
  const [updatingStockId, setUpdatingStockId] = useState<string | null>(null);
  const [updatingOrderId, setUpdatingOrderId] = useState<string | null>(null);
  const [cancellingOrderId, setCancellingOrderId] = useState<string | null>(null);
  const [exportingCsv, setExportingCsv] = useState(false);
  const [recordsNotice, setRecordsNotice] = useState<string | null>(null);
  const [recordsError, setRecordsError] = useState<string | null>(null);
  const [auditLogs, setAuditLogs] = useState<BackendAuditEntry[]>([]);
  const [auditLoading, setAuditLoading] = useState(false);
  const [recordsViewMode, setRecordsViewMode] = useState<'RECORDS' | 'ANALYTICS' | 'OPS'>('RECORDS');

  // Verification lookup & QR scanner state
  const [codeInput, setCodeInput] = useState('');
  const [lookupLoading, setLookupLoading] = useState(false);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [lookupAttemptedCode, setLookupAttemptedCode] = useState<string | null>(
    null
  );
  const [matchedLookupOrder, setMatchedLookupOrder] =
    useState<OrderRecordSummary | null>(null);
  const [orderStatusFilter, setOrderStatusFilter] =
    useState<AdminOrderStatusFilter>('ALL');
  const [orderFulfillmentFilter, setOrderFulfillmentFilter] =
    useState<AdminOrderFulfillmentFilter>('ALL');
  const [orderSearchQuery, setOrderSearchQuery] = useState('');
  const [selectedOrderIds, setSelectedOrderIds] = useState<string[]>([]);
  const [bulkUpdatingOrders, setBulkUpdatingOrders] = useState(false);
  const [qrScannerOpen, setQrScannerOpen] = useState(false);
  const [qrScannerTargetOrder, setQrScannerTargetOrder] =
    useState<OrderRecordSummary | null>(null);

  // Team invite form state
  const defaultInviteBranchId = resolvedIsRootAdmin
    ? activeShop?.id || shops[0]?.id || DEFAULT_BRANCH_ID
    : callerBranchId;
  const defaultInviteBranchName = resolvedIsRootAdmin
    ? resolveBranchShortLabel(defaultInviteBranchId, shops)
    : callerBranchName;
  const [teamForm, setTeamForm] = useState<NewTeamMemberInput>({
    name: '',
    email: '',
    role: 'TEAM',
    branchId: defaultInviteBranchId,
    branchName: defaultInviteBranchName,
  });
  const [teamErrors, setTeamErrors] = useState<TeamMemberFormErrors>({});
  const [teamSubmitting, setTeamSubmitting] = useState(false);
  const [teamActionId, setTeamActionId] = useState<string | null>(null);
  const [teamSuccessMsg, setTeamSuccessMsg] = useState<string | null>(null);
  const [teamActionError, setTeamActionError] = useState<string | null>(null);
  const [teamInvites, setTeamInvites] = useState<BackendTeamInviteSummary[]>([]);
  const [issuedInvite, setIssuedInvite] = useState<IssuedTeamInvite | null>(null);
  const [inviteCopiedType, setInviteCopiedType] = useState<
    'LINK' | 'MESSAGE' | null
  >(null);

  // Exclusive waitlist state
  const [updatingWaitlistUid, setUpdatingWaitlistUid] = useState<string | null>(
    null
  );
  const [copiedWaitlistUid, setCopiedWaitlistUid] = useState<string | null>(null);
  const [invitingAllWaitlist, setInvitingAllWaitlist] = useState(false);
  const [waitlistNotice, setWaitlistNotice] = useState<string | null>(null);
  const [waitlistError, setWaitlistError] = useState<string | null>(null);

  const loadAuditLogs = async (branchOverride?: string) => {
    setAuditLoading(true);
    try {
      const targetBranch = branchOverride ?? activeBranchFilter;
      const logs = await fetchBackendAuditLogs(targetBranch);
      setAuditLogs(logs);
    } catch {
      // Optional backend audit log
    } finally {
      setAuditLoading(false);
    }
  };

  const loadTeamInvites = async () => {
    if (!isAdminManager) return;
    try {
      const invites = await fetchTeamInvitesFromBackend();
      setTeamInvites(invites);
    } catch {
      // Optional invite status lookup
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    setActiveTab((prev) =>
      resolveStudioActiveTab(prev, isAdminManager, isTeamAuthorized, {
        isRootAdmin: resolvedIsRootAdmin,
        branchId: callerBranchId,
        branchName: callerBranchName,
      })
    );
  }, [
    isOpen,
    isAdminManager,
    isTeamAuthorized,
    resolvedIsRootAdmin,
    callerBranchId,
    callerBranchName,
  ]);

  useEffect(() => {
    if (roleCaps.canManageBranchAdmins) return;
    setTeamForm((prev) => {
      if (
        prev.role === 'TEAM' &&
        prev.branchId === callerBranchId &&
        prev.branchName === callerBranchName
      ) {
        return prev;
      }
      return {
        ...prev,
        role: 'TEAM',
        branchId: callerBranchId,
        branchName: callerBranchName,
      };
    });
  }, [roleCaps.canManageBranchAdmins, callerBranchId, callerBranchName]);

  useEffect(() => {
    if (isOpen && roleCaps.canViewAuditLogs && activeTab === 'RECORDS') {
      void loadAuditLogs(activeBranchFilter);
    }
    if (isOpen && isAdminManager && activeTab === 'TEAM') {
      void loadTeamInvites();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, roleCaps.canViewAuditLogs, isAdminManager, activeTab, activeBranchFilter]);

  useEffect(() => {
    if (!isOpen) {
      setAuthError(null);
      setPublishError(null);
      setTeamActionError(null);
      setTeamSuccessMsg(null);
      setIssuedInvite(null);
      setInviteCopiedType(null);
      setWaitlistNotice(null);
      setWaitlistError(null);
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !disableEscape && !qrScannerOpen) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, onClose, disableEscape, qrScannerOpen]);

  if (!isOpen) return null;

  const branchScopedOrders =
    activeBranchFilter === 'ALL'
      ? orders
      : orders.filter((order) =>
          orderMatchesBranch(order.branchId, activeBranchFilter)
        );
  const branchScopedTeam =
    activeBranchFilter === 'ALL'
      ? teamMembers
      : teamMembers.filter((member) =>
          orderMatchesBranch(member.branchId, activeBranchFilter)
        );

  const summary = computeStorefrontSummary({
    products: allProducts,
    statsMap,
    orders: branchScopedOrders,
    teamMembers: branchScopedTeam,
    unsyncedLikedIds,
  });

  const handleGoogleSignIn = async () => {
    setAuthSubmitting(true);
    setAuthError(null);
    try {
      await signInWithGoogleSupabase();
    } catch (error) {
      setAuthError(getFriendlyAuthError(error));
    } finally {
      setAuthSubmitting(false);
    }
  };

  const handleSignOut = async () => {
    setAuthSubmitting(true);
    setAuthError(null);
    try {
      clearLocalGuestOrders();
      clearPersistedDeliverySelection();
      await signOutSupabase();
    } catch (err) {
      console.warn('Sign out failed:', err instanceof Error ? err.message : err);
      setAuthError('Could not sign out right now.');
    } finally {
      setAuthSubmitting(false);
    }
  };

  const handleAdjustStock = async (product: ProductItem, nextStock: number) => {
    setUpdatingStockId(product.id);
    setPublishError(null);
    try {
      await onUpdateStock(product, Math.max(0, Math.min(100000, nextStock)));
    } catch {
      setPublishError(`Could not update stock for ${product.name}.`);
    } finally {
      setUpdatingStockId(null);
    }
  };

  const handleAdjustSizeStock = async (
    product: ProductItem,
    size: string,
    nextSizeQty: number
  ) => {
    if (!onUpdateSizeStock) return;
    const currentMap = getEffectiveSizeStockMap(product, statsMap) ?? {};
    const nextMap: Record<string, number> = {};
    for (const s of product.sizes) {
      nextMap[s] = currentMap[s] ?? 0;
    }
    nextMap[size] = Math.max(0, Math.min(100000, nextSizeQty));
    setUpdatingStockId(product.id);
    setPublishError(null);
    try {
      await onUpdateSizeStock(product, nextMap);
    } catch {
      setPublishError(`Could not update size ${size} stock for ${product.name}.`);
    } finally {
      setUpdatingStockId(null);
    }
  };

  const handleSplitStockBySize = async (
    product: ProductItem,
    totalStock: number
  ) => {
    if (!onUpdateSizeStock || product.sizes.length === 0) return;
    const base = Math.floor(totalStock / product.sizes.length);
    let rem = totalStock - base * product.sizes.length;
    const splitMap: Record<string, number> = {};
    for (const sz of product.sizes) {
      splitMap[sz] = base + (rem > 0 ? 1 : 0);
      if (rem > 0) rem -= 1;
    }
    setUpdatingStockId(product.id);
    setPublishError(null);
    try {
      await onUpdateSizeStock(product, splitMap);
    } catch {
      setPublishError(`Could not split per-size stock for ${product.name}.`);
    } finally {
      setUpdatingStockId(null);
    }
  };

  const canManageMemberRow = (member: TeamMemberRecord): boolean => {
    if (!isAdminManager) return false;
    if (roleCaps.canManageBranchAdmins) return true;
    return (
      member.role === 'TEAM' &&
      orderMatchesBranch(member.branchId, callerBranchId)
    );
  };

  const handleCopyIssuedInvite = async (mode: 'LINK' | 'MESSAGE') => {
    if (!issuedInvite) return;
    const inviteBranchLabel =
      issuedInvite.branchName ||
      resolveBranchShortLabel(issuedInvite.branchId, shops);
    const textToCopy =
      mode === 'LINK'
        ? issuedInvite.inviteUrl
        : formatTeamInviteMessage({
            name: issuedInvite.name,
            email: issuedInvite.email,
            role: issuedInvite.role,
            branchName: inviteBranchLabel,
            inviteUrl: issuedInvite.inviteUrl,
          });
    try {
      await navigator.clipboard.writeText(textToCopy);
      setInviteCopiedType(mode);
      window.setTimeout(() => {
        setInviteCopiedType((prev) => (prev === mode ? null : prev));
      }, 2200);
    } catch {
      setTeamActionError(
        'Could not copy to clipboard. Copy the link directly from the field.'
      );
    }
  };

  const handleTeamSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!user || !isAdminManager) return;

    const effectiveRole: TeamMemberRole = roleCaps.canManageBranchAdmins
      ? teamForm.role === 'ADMIN'
        ? 'ADMIN'
        : 'TEAM'
      : 'TEAM';
    const effectiveBranchId = roleCaps.canManageBranchAdmins
      ? normalizeBranchId(teamForm.branchId || defaultInviteBranchId)
      : callerBranchId;
    const matchedShop = shops.find((s) => s.id === effectiveBranchId);
    const effectiveBranchName =
      matchedShop?.name ||
      resolveBranchShortLabel(effectiveBranchId, shops) ||
      DEFAULT_BRANCH_NAME;

    const submissionInput: NewTeamMemberInput = {
      name: teamForm.name,
      email: teamForm.email,
      role: effectiveRole,
      branchId: effectiveBranchId,
      branchName: effectiveBranchName,
    };

    const validation = validateTeamMemberInput(submissionInput);
    if (!validation.isValid) {
      setTeamErrors(validation.errors);
      return;
    }

    setTeamSubmitting(true);
    setTeamActionError(null);
    setTeamSuccessMsg(null);
    setIssuedInvite(null);
    try {
      const payload = buildTeamMemberPayload(
        submissionInput,
        user.uid,
        user.email || ADMIN_EMAIL
      );
      await onAddTeamMember(payload);
      const inviteResponse = await createTeamInviteOnBackend({
        email: payload.email,
        name: payload.name,
        role: payload.role,
        branchId: payload.branchId,
        branchName: payload.branchName,
      });
      setIssuedInvite({
        ...inviteResponse,
        name: payload.name,
        email: payload.email,
        role: payload.role,
        branchId: payload.branchId,
        branchName: payload.branchName,
      });
      const roleLabel =
        payload.role === 'ADMIN' ? 'BRANCH ADMIN' : 'BRANCH TEAM';
      setTeamSuccessMsg(
        `${payload.name.toUpperCase()} (${payload.email}) assigned as ${roleLabel} at ${effectiveBranchName.toUpperCase()}. ${inviteResponse.emailStatusMessage}`
      );
      setTeamForm({
        name: '',
        email: '',
        role: 'TEAM',
        branchId: defaultInviteBranchId,
        branchName: defaultInviteBranchName,
      });
      setTeamErrors({});
      void loadTeamInvites();
    } catch (err) {
      setTeamActionError(
        err instanceof Error && err.message
          ? err.message
          : 'Could not save team member or generate invitation link. Confirm admin permissions and try again.'
      );
    } finally {
      setTeamSubmitting(false);
    }
  };

  const handleResendTeamInvite = async (member: TeamMemberRecord) => {
    if (!canManageMemberRow(member)) {
      setTeamActionError(
        'Branch Admins can only manage TEAM staff in their assigned branch.'
      );
      return;
    }
    const memberBranchId = normalizeBranchId(member.branchId);
    const memberBranchName =
      member.branchName || resolveBranchShortLabel(memberBranchId, shops);
    setTeamActionId(member.id);
    setTeamActionError(null);
    setTeamSuccessMsg(null);
    try {
      const inviteResponse = await createTeamInviteOnBackend({
        email: member.email,
        name: member.name,
        role: member.role,
        branchId: memberBranchId,
        branchName: memberBranchName,
      });
      setIssuedInvite({
        ...inviteResponse,
        name: member.name,
        email: member.email,
        role: member.role,
        branchId: memberBranchId,
        branchName: memberBranchName,
      });
      setTeamSuccessMsg(
        `Fresh invitation link issued for ${member.name.toUpperCase()} (${member.email}) · ${memberBranchName.toUpperCase()}. ${inviteResponse.emailStatusMessage}`
      );
      void loadTeamInvites();
    } catch (err) {
      setTeamActionError(
        err instanceof Error
          ? err.message
          : `Could not resend invitation link for ${member.name}.`
      );
    } finally {
      setTeamActionId(null);
    }
  };

  const handleToggleTeamStatus = async (member: TeamMemberRecord) => {
    if (!canManageMemberRow(member)) {
      setTeamActionError(
        'Only the Root Admin can pause or activate Branch Admins or staff in other branches.'
      );
      return;
    }
    setTeamActionId(member.id);
    setTeamActionError(null);
    try {
      const nextStatus: TeamMemberStatus =
        member.status === 'ACTIVE' ? 'PAUSED' : 'ACTIVE';
      await onUpdateTeamMember(member.id, { status: nextStatus });
    } catch {
      setTeamActionError(`Could not update status for ${member.name}.`);
    } finally {
      setTeamActionId(null);
    }
  };

  const handleChangeTeamRole = async (
    member: TeamMemberRecord,
    nextRole: TeamMemberRole
  ) => {
    if (!roleCaps.canManageBranchAdmins) {
      setTeamActionError(
        'Only the Root Admin can assign or change Branch Admin roles.'
      );
      return;
    }
    if (member.role === nextRole) return;
    setTeamActionId(member.id);
    setTeamActionError(null);
    try {
      await onUpdateTeamMember(member.id, { role: nextRole });
    } catch {
      setTeamActionError(`Could not change role for ${member.name}.`);
    } finally {
      setTeamActionId(null);
    }
  };

  const handleChangeTeamBranch = async (
    member: TeamMemberRecord,
    nextBranchIdRaw: string
  ) => {
    if (!roleCaps.canManageBranchAdmins) {
      setTeamActionError(
        'Only the Root Admin can reassign branch locations.'
      );
      return;
    }
    const nextBranchId = normalizeBranchId(nextBranchIdRaw);
    if (normalizeBranchId(member.branchId) === nextBranchId) return;
    const matchedShop = shops.find((s) => s.id === nextBranchId);
    const nextBranchName =
      matchedShop?.name || resolveBranchShortLabel(nextBranchId, shops);
    setTeamActionId(member.id);
    setTeamActionError(null);
    try {
      await onUpdateTeamMember(member.id, {
        branchId: nextBranchId,
        branchName: nextBranchName,
      });
    } catch {
      setTeamActionError(`Could not change branch for ${member.name}.`);
    } finally {
      setTeamActionId(null);
    }
  };

  const handleRemoveMember = async (member: TeamMemberRecord) => {
    if (!canManageMemberRow(member)) {
      setTeamActionError(
        'Only the Root Admin can remove Branch Admins or staff from other branches.'
      );
      return;
    }
    setTeamActionId(member.id);
    setTeamActionError(null);
    try {
      await onRemoveTeamMember(member.id);
      await revokeTeamInvitesOnBackend(member.email).catch(() => undefined);
      setIssuedInvite((prev) =>
        prev && prev.email.toLowerCase() === member.email.toLowerCase()
          ? null
          : prev
      );
      void loadTeamInvites();
    } catch {
      setTeamActionError(`Could not remove ${member.name}.`);
    } finally {
      setTeamActionId(null);
    }
  };

  const handleOrderStatusChange = async (
    orderId: string,
    status: OrderStatus,
    isLocalGuestPreview = false
  ) => {
    if (!roleCaps.canManageActiveOrderFulfillment) return;
    if (status === 'CANCELLED' && !roleCaps.canCancelAndRestockOrders) {
      setRecordsError(
        'Cancelling and restocking orders is restricted to Admin accounts.'
      );
      return;
    }
    setUpdatingOrderId(orderId);
    setRecordsError(null);
    try {
      if (isLocalGuestPreview) {
        updateLocalGuestOrderStatus(orderId, status);
      } else {
        await onUpdateOrderStatus(orderId, status);
      }
      setMatchedLookupOrder((prev) =>
        prev && prev.id === orderId ? { ...prev, status } : prev
      );
      if (roleCaps.canViewAuditLogs) {
        void loadAuditLogs();
      }
    } catch {
      setRecordsError('Could not update order status.');
    } finally {
      setUpdatingOrderId(null);
    }
  };

  const handleCancelAndRestockOrder = async (order: OrderRecordSummary) => {
    if (!onCancelOrder || !roleCaps.canCancelAndRestockOrders) return;
    setCancellingOrderId(order.id);
    setRecordsError(null);
    setRecordsNotice(null);
    try {
      await onCancelOrder(order);
      setMatchedLookupOrder((prev) =>
        prev && prev.id === order.id ? { ...prev, status: 'CANCELLED' } : prev
      );
      setRecordsNotice(
        `ORDER #${order.orderNumber} CANCELLED & INVENTORY RESTOCKED (${order.itemCount} PCS).`
      );
      if (roleCaps.canViewAuditLogs) {
        void loadAuditLogs();
      }
    } catch (err) {
      setRecordsError(
        err instanceof Error
          ? err.message
          : `Could not cancel & restock #${order.orderNumber}.`
      );
    } finally {
      setCancellingOrderId(null);
    }
  };

  const handleExportOrdersCsv = async () => {
    if (!roleCaps.canExportOrdersCsv) return;
    setExportingCsv(true);
    setRecordsError(null);
    try {
      await downloadOrdersCsvFromBackend(activeBranchFilter);
      setRecordsNotice('EXPORTED ORDERS CSV FROM BACKEND.');
    } catch (err) {
      setRecordsError(
        err instanceof Error ? err.message : 'Could not export CSV right now.'
      );
    } finally {
      setExportingCsv(false);
    }
  };

  const handleLookupVerificationCode = async (
    event: FormEvent<HTMLFormElement>
  ) => {
    event.preventDefault();
    const canonical = normalizeVerificationCode(codeInput);
    if (!canonical) {
      setLookupError('Enter a customer verification code (e.g. BRN-7K4M9P).');
      setMatchedLookupOrder(null);
      setLookupAttemptedCode(null);
      return;
    }

    setLookupError(null);
    setLookupAttemptedCode(canonical);

    const localMatch = findOrderByVerificationCode(branchScopedOrders, canonical);
    if (localMatch) {
      setMatchedLookupOrder(localMatch);
      return;
    }

    if (onLookupOrderByCode) {
      setLookupLoading(true);
      try {
        const remoteMatch = await onLookupOrderByCode(canonical);
        if (remoteMatch) {
          if (
            !roleCaps.canViewAllBranches &&
            !orderMatchesBranch(remoteMatch.branchId, callerBranchId)
          ) {
            setMatchedLookupOrder(null);
            setLookupError(
              `Order #${remoteMatch.orderNumber} belongs to ${remoteMatch.branchName || resolveBranchShortLabel(remoteMatch.branchId, shops)}. Only that branch or Root Admin can process it.`
            );
            return;
          }
          setMatchedLookupOrder(remoteMatch);
          return;
        }
      } catch {
        const fallbackGuest = findLocalGuestOrderByCode(canonical);
        if (
          fallbackGuest &&
          (roleCaps.canViewAllBranches ||
            orderMatchesBranch(fallbackGuest.branchId, callerBranchId))
        ) {
          setMatchedLookupOrder(fallbackGuest);
          return;
        }
        setMatchedLookupOrder(null);
        setLookupError(
          'Could not verify that code right now. Confirm active team permissions and try again.'
        );
        return;
      } finally {
        setLookupLoading(false);
      }
    }

    const guestPreviewMatch = findLocalGuestOrderByCode(canonical);
    if (
      guestPreviewMatch &&
      !roleCaps.canViewAllBranches &&
      !orderMatchesBranch(guestPreviewMatch.branchId, callerBranchId)
    ) {
      setMatchedLookupOrder(null);
      setLookupError(
        `Order #${guestPreviewMatch.orderNumber} belongs to ${guestPreviewMatch.branchName || resolveBranchShortLabel(guestPreviewMatch.branchId, shops)}.`
      );
      return;
    }
    setMatchedLookupOrder(guestPreviewMatch);
  };

  const handleClearVerificationLookup = () => {
    setCodeInput('');
    setMatchedLookupOrder(null);
    setLookupAttemptedCode(null);
    setLookupError(null);
  };

  const openQrScannerForOrder = (target?: OrderRecordSummary | null) => {
    setQrScannerTargetOrder(target ?? null);
    setQrScannerOpen(true);
  };

  const handleToggleSelectOrder = (orderId: string) => {
    setSelectedOrderIds((prev) =>
      prev.includes(orderId)
        ? prev.filter((id) => id !== orderId)
        : [...prev, orderId]
    );
  };

  const handleBulkOrderStatusChange = async (
    nextStatus: OrderStatus,
    targetOrders: OrderRecordSummary[]
  ) => {
    if (targetOrders.length === 0) return;
    setBulkUpdatingOrders(true);
    setRecordsError(null);
    setRecordsNotice(null);
    let updatedCount = 0;
    try {
      for (const order of targetOrders) {
        if (order.status === nextStatus) continue;
        if (order.isLocalGuestPreview) {
          updateLocalGuestOrderStatus(order.id, nextStatus);
        } else {
          await onUpdateOrderStatus(order.id, nextStatus);
        }
        updatedCount += 1;
      }
      setSelectedOrderIds([]);
      if (updatedCount > 0) {
        setRecordsNotice(
          `UPDATED ${updatedCount} ORDER${updatedCount === 1 ? '' : 'S'} TO ${formatOrderStatusLabel(nextStatus)}.`
        );
        if (roleCaps.canViewAuditLogs) {
          void loadAuditLogs();
        }
      }
    } catch {
      setRecordsError('Could not update all selected orders.');
    } finally {
      setBulkUpdatingOrders(false);
    }
  };

  const handleToggleWaitlistStatus = async (
    entry: ExclusiveWaitlistEntry,
    options?: { dropId?: string; expiresInHours?: number; maxUnits?: number }
  ) => {
    const nextStatus: WaitlistStatus =
      entry.status === 'INVITED' ? 'WAITING' : 'INVITED';
    setUpdatingWaitlistUid(entry.userId);
    setWaitlistError(null);
    setWaitlistNotice(null);
    try {
      await onUpdateWaitlistStatus(entry.userId, nextStatus, options);
      setWaitlistNotice(
        `${entry.customerName.toUpperCase()} marked ${nextStatus}.`
      );
    } catch {
      setWaitlistError(
        `Could not update waitlist status for ${entry.customerName}.`
      );
    } finally {
      setUpdatingWaitlistUid(null);
    }
  };

  const handleInviteAllWaiting = async (options?: {
    dropId?: string;
    expiresInHours?: number;
    maxUnits?: number;
    limit?: number;
  }) => {
    if (invitingAllWaitlist) return;
    setInvitingAllWaitlist(true);
    setWaitlistError(null);
    setWaitlistNotice(null);
    try {
      const invitedCount = await onInviteAllWaiting(options);
      setWaitlistNotice(
        invitedCount > 0
          ? `NOTIFIED ${invitedCount} TOP CUSTOMER${invitedCount === 1 ? '' : 'S'} ON THE EXCLUSIVE WAITLIST.`
          : 'ALL TOP CUSTOMERS ON THE WAITLIST ARE ALREADY INVITED.'
      );
    } catch {
      setWaitlistError(
        'Could not batch-invite waitlist members. Confirm admin permissions and retry.'
      );
    } finally {
      setInvitingAllWaitlist(false);
    }
  };

  const buildWaitlistInviteMessage = (entry: ExclusiveWaitlistEntry) =>
    `Hi ${entry.customerName}, you are invited to Bernos Studio Exclusive Access (${entry.preferredCategory}, preferred size ${entry.preferredSize}). Sign in with your verified Google account at Bernos to unlock exclusive VIP pieces before general release.`;

  const buildWaitlistMailtoHref = (entry: ExclusiveWaitlistEntry) => {
    const subject = 'BERNOS VIP EXCLUSIVE DROP INVITE';
    const body = buildWaitlistInviteMessage(entry);
    return `mailto:${encodeURIComponent(entry.email)}?subject=${encodeURIComponent(
      subject
    )}&body=${encodeURIComponent(body)}`;
  };

  const handleCopyInviteNote = async (entry: ExclusiveWaitlistEntry) => {
    try {
      await navigator.clipboard.writeText(buildWaitlistInviteMessage(entry));
      setCopiedWaitlistUid(entry.userId);
      setWaitlistNotice(
        `COPIED VIP INVITE NOTE FOR ${entry.customerName.toUpperCase()}.`
      );
      window.setTimeout(() => {
        setCopiedWaitlistUid((prev) => (prev === entry.userId ? null : prev));
      }, 2000);
    } catch {
      setWaitlistError('Could not copy invite note to clipboard.');
    }
  };

  const exclusiveProducts = allProducts.filter((item) => item.isExclusive);
  const waitingVipCount = waitlistEntries.filter(
    (entry) => entry.status === 'WAITING'
  ).length;
  const topCustomerLeaderboard = buildTopCustomerLeaderboard(
    branchScopedOrders,
    waitlistEntries
  );

  const roleBadgeLabel = roleCaps.headerBadgeLabel;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="admin-studio-heading"
      className="fixed inset-0 z-[65] bg-[#F1F0EA] text-[#101010] overflow-y-auto"
    >
      <div className="min-h-full w-full bg-[#F1F0EA] text-[#101010] flex flex-col">
        <div className="sticky top-0 z-20 bg-[#101010] text-[#F1F0EA] px-4 sm:px-8 py-3.5 sm:py-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <span className="font-display font-black text-[16px] sm:text-[22px] tracking-[-0.04em] text-[#F1F0EA] whitespace-nowrap">
              BERNOS®
              <span className="hidden sm:inline"> / {roleCaps.workspaceTitle}</span>
            </span>
            {user && isTeamAuthorized && (
              <span className="hidden md:inline-flex items-center gap-1 bg-[#C1FF00] text-[#101010] px-2 py-0.5 font-body text-[10px] tracking-[0.04em] font-semibold">
                <ShieldCheck className="w-3 h-3" aria-hidden="true" />
                <span>{roleBadgeLabel}</span>
              </span>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenArchive();
              }}
              className="border border-white/25 hover:border-[#C1FF00] text-[#F1F0EA] hover:text-[#C1FF00] px-2.5 sm:px-3.5 py-1.5 sm:py-2 font-body text-[11px] sm:text-[12px] tracking-[0.03em] transition-colors cursor-pointer whitespace-nowrap"
            >
              VIEW ARCHIVE ({allProducts.length})
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label={`Close ${roleCaps.workspaceTitle.toLowerCase()}`}
              className="inline-flex items-center gap-1.5 bg-[#C1FF00] hover:bg-[#d2ff47] text-[#101010] px-3 sm:px-4 py-1.5 sm:py-2 font-body text-[11px] sm:text-[12px] tracking-[0.03em] transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <span>CLOSE</span>
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {!user ? (
          <div className="flex-1 flex items-center justify-center p-5 sm:p-8">
            <div className="w-full max-w-[540px] bg-[#E8E7E0] border border-[#101010] p-6 sm:p-8 flex flex-col gap-5">
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 bg-[#101010] text-[#C1FF00] flex items-center justify-center shrink-0">
                  <Lock className="w-5 h-5" aria-hidden="true" />
                </div>
                <div>
                  <p className="font-body text-[11px] tracking-[0.04em] text-[#101010]/65">
                    ADMIN STUDIO &amp; TEAM PORTAL GATE
                  </p>
                  <h2
                    id="admin-studio-heading"
                    className="font-display font-black text-[24px] sm:text-[28px] tracking-[-0.03em] leading-[1.05] text-[#101010]"
                  >
                    ADMIN / TEAM SIGN-IN REQUIRED
                  </h2>
                </div>
              </div>

              <p className="font-body text-[13px] leading-[1.55] text-[#101010]/85">
                Sign in with an administrator account for full catalog, pricing, financial analytics, and team management — or with an authorized Bernos team email for customer QR verification, fulfillment dispatch, and SKU stock counts.
              </p>

              {ADMIN_EMAIL && (
                <div className="bg-[#F1F0EA] border border-[#101010]/20 px-4 py-3 font-body text-[12px] text-[#101010]/75">
                  PRIMARY ADMIN EMAIL:{' '}
                  <strong className="text-[#101010]">{ADMIN_EMAIL}</strong>
                </div>
              )}

              {authError && (
                <p
                  role="alert"
                  className="font-body text-[12px] text-[#991b1b] bg-[#fee2e2] border border-[#991b1b]/30 px-3.5 py-2.5"
                >
                  {authError}
                </p>
              )}

              <button
                type="button"
                disabled={authSubmitting}
                onClick={handleGoogleSignIn}
                className="w-full bg-[#101010] hover:bg-[#262626] text-[#C1FF00] py-3.5 px-5 font-body text-[12px] tracking-[0.04em] transition-colors cursor-pointer disabled:opacity-50"
              >
                {authSubmitting
                  ? 'VERIFYING GOOGLE...'
                  : 'SIGN IN AS ADMIN / TEAM WITH GOOGLE'}
              </button>
            </div>
          </div>
        ) : !isTeamAuthorized ? (
          <div className="flex-1 flex items-center justify-center p-5 sm:p-8">
            <div className="w-full max-w-[540px] bg-[#E8E7E0] border border-[#101010] p-6 sm:p-8 flex flex-col gap-5">
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 bg-[#101010] text-[#C1FF00] flex items-center justify-center shrink-0">
                  <ShieldAlert className="w-5 h-5" aria-hidden="true" />
                </div>
                <div>
                  <p className="font-body text-[11px] tracking-[0.04em] text-[#991b1b]">
                    RESTRICTED ACCESS
                  </p>
                  <h2
                    id="admin-studio-heading"
                    className="font-display font-black text-[24px] sm:text-[28px] tracking-[-0.03em] leading-[1.05] text-[#101010]"
                  >
                    NOT AUTHORIZED FOR TEAM STUDIO
                  </h2>
                </div>
              </div>

              <p className="font-body text-[13px] leading-[1.55] text-[#101010]/85">
                You are signed in as{' '}
                <strong className="text-[#101010]">
                  {user.email || 'an unverified account'}
                </strong>
                . Ask an administrator{ADMIN_EMAIL ? ` (${ADMIN_EMAIL})` : ''} to add your email under{' '}
                <strong>Team Access</strong> with Active status, or switch to an authorized account.
              </p>

              {authError && (
                <p
                  role="alert"
                  className="font-body text-[12px] text-[#991b1b] bg-[#fee2e2] border border-[#991b1b]/30 px-3.5 py-2.5"
                >
                  {authError}
                </p>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <button
                  type="button"
                  disabled={authSubmitting}
                  onClick={handleGoogleSignIn}
                  className="bg-[#101010] hover:bg-[#262626] text-[#C1FF00] py-3.5 px-4 font-body text-[12px] tracking-[0.03em] transition-colors cursor-pointer disabled:opacity-50"
                >
                  {authSubmitting ? 'SWITCHING...' : 'SWITCH GOOGLE ACCOUNT'}
                </button>
                <button
                  type="button"
                  disabled={authSubmitting}
                  onClick={handleSignOut}
                  className="border border-[#101010] hover:bg-[#101010] hover:text-[#F1F0EA] py-3.5 px-4 font-body text-[12px] tracking-[0.03em] transition-colors cursor-pointer disabled:opacity-50"
                >
                  SIGN OUT
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div className="max-w-[1320px] w-full mx-auto px-5 sm:px-8 py-7 sm:py-9 flex-1 flex flex-col gap-7">
            {/* Header + Role Context */}
            <div className="border-b border-[#101010]/15 pb-5 flex flex-col gap-4">
              <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
                <div>
                  <p className="font-body text-[12px] tracking-[0.04em] text-[#101010]/70">
                    {roleCaps.workspaceTitle} / SIGNED IN AS {user.email?.toUpperCase()}
                  </p>
                  <h2
                    id="admin-studio-heading"
                    className="mt-1.5 font-display font-black text-[28px] sm:text-[40px] leading-[1] tracking-[-0.04em] text-[#101010]"
                  >
                    BERNOS {roleCaps.workspaceTitle}
                  </h2>
                  {roleCaps.canManageShops ? (
                    <button
                      type="button"
                      onClick={() => setActiveTab('SHOPS')}
                      className="mt-2.5 inline-flex items-center gap-1.5 bg-[#101010] hover:bg-[#262626] text-[#C1FF00] px-2.5 py-1 font-body text-[10.5px] font-semibold tracking-[0.04em] cursor-pointer"
                    >
                      <MapPin className="w-3 h-3" aria-hidden="true" />
                      <span>
                        ACTIVE SHOP: {activeShop.shortLabel} ({activeShop.city.toUpperCase()})
                      </span>
                    </button>
                  ) : (
                    <span className="mt-2.5 inline-flex items-center gap-1.5 bg-[#101010] text-[#C1FF00] px-2.5 py-1 font-body text-[10.5px] font-semibold tracking-[0.04em]">
                      <MapPin className="w-3 h-3" aria-hidden="true" />
                      <span>
                        ACTIVE SHOP: {activeShop.shortLabel} ({activeShop.city.toUpperCase()})
                      </span>
                    </span>
                  )}
                </div>

                {/* Navigation Tabs (Role-Gated) */}
                <div
                  role="tablist"
                  aria-label={`${roleCaps.workspaceTitle} workspace tabs`}
                  className="flex flex-wrap gap-2"
                >
                  {roleCaps.canManageCatalog && (
                    <button
                      type="button"
                      role="tab"
                      aria-selected={activeTab === 'CATALOG'}
                      onClick={() => setActiveTab('CATALOG')}
                      className={`inline-flex items-center gap-1.5 border px-3.5 py-2.5 font-body text-[11px] sm:text-[12px] tracking-[0.03em] transition-colors cursor-pointer whitespace-nowrap ${
                        activeTab === 'CATALOG'
                          ? 'border-[#101010] bg-[#101010] text-[#C1FF00]'
                          : 'border-[#101010]/25 bg-white text-[#101010] hover:border-[#101010]'
                      }`}
                    >
                      <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>ADD CLOTH ({allProducts.length})</span>
                    </button>
                  )}
                  {roleCaps.canManageStyledFits && (
                    <button
                      type="button"
                      role="tab"
                      aria-selected={activeTab === 'STYLED_FITS'}
                      onClick={() => setActiveTab('STYLED_FITS')}
                      className={`inline-flex items-center gap-1.5 border px-3.5 py-2.5 font-body text-[11px] sm:text-[12px] tracking-[0.03em] transition-colors cursor-pointer whitespace-nowrap tabular-nums ${
                        activeTab === 'STYLED_FITS'
                          ? 'border-[#101010] bg-[#101010] text-[#C1FF00]'
                          : 'border-[#101010]/25 bg-white text-[#101010] hover:border-[#101010]'
                      }`}
                    >
                      <Layers className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>STYLED FITS ({styledFits.length})</span>
                    </button>
                  )}
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeTab === 'DISPATCH'}
                    onClick={() => setActiveTab('DISPATCH')}
                    className={`inline-flex items-center gap-1.5 border px-3.5 py-2.5 font-body text-[11px] sm:text-[12px] tracking-[0.03em] transition-colors cursor-pointer whitespace-nowrap tabular-nums ${
                      activeTab === 'DISPATCH'
                        ? 'border-[#101010] bg-[#101010] text-[#C1FF00]'
                        : 'border-[#101010]/25 bg-white text-[#101010] hover:border-[#101010]'
                    }`}
                  >
                    <Truck className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>
                      {roleCaps.canManageLookbook
                        ? 'DISPATCH & LOOKBOOK'
                        : 'COURIER DISPATCH'}
                    </span>
                  </button>
                  {roleCaps.canManageShops && (
                    <button
                      type="button"
                      role="tab"
                      aria-selected={activeTab === 'SHOPS'}
                      onClick={() => setActiveTab('SHOPS')}
                      className={`inline-flex items-center gap-1.5 border px-3.5 py-2.5 font-body text-[11px] sm:text-[12px] tracking-[0.03em] transition-colors cursor-pointer whitespace-nowrap tabular-nums ${
                        activeTab === 'SHOPS'
                          ? 'border-[#101010] bg-[#101010] text-[#C1FF00]'
                          : 'border-[#101010]/25 bg-white text-[#101010] hover:border-[#101010]'
                      }`}
                    >
                      <MapPin className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>SHOP LOCATIONS ({shops.length})</span>
                    </button>
                  )}
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeTab === 'RECORDS'}
                    onClick={() => setActiveTab('RECORDS')}
                    className={`inline-flex items-center gap-1.5 border px-3.5 py-2.5 font-body text-[11px] sm:text-[12px] tracking-[0.03em] transition-colors cursor-pointer whitespace-nowrap ${
                      activeTab === 'RECORDS'
                        ? 'border-[#101010] bg-[#101010] text-[#C1FF00]'
                        : 'border-[#101010]/25 bg-white text-[#101010] hover:border-[#101010]'
                    }`}
                  >
                    <BarChart3 className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>
                      {roleCaps.canViewFullOrdersDirectory
                        ? 'RECORDS & INVENTORY'
                        : 'ORDER VERIFY & STOCK'}
                    </span>
                  </button>
                  {roleCaps.canViewWaitlist && (
                    <button
                      type="button"
                      role="tab"
                      aria-selected={activeTab === 'WAITLIST'}
                      onClick={() => setActiveTab('WAITLIST')}
                      className={`inline-flex items-center gap-1.5 border px-3.5 py-2.5 font-body text-[11px] sm:text-[12px] tracking-[0.03em] transition-colors cursor-pointer whitespace-nowrap tabular-nums ${
                        activeTab === 'WAITLIST'
                          ? 'border-[#101010] bg-[#101010] text-[#C1FF00]'
                          : 'border-[#101010]/25 bg-white text-[#101010] hover:border-[#101010]'
                      }`}
                    >
                      <Crown className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>VIP WAITLIST ({waitlistEntries.length})</span>
                    </button>
                  )}
                  {roleCaps.canManageTeam && (
                    <button
                      type="button"
                      role="tab"
                      aria-selected={activeTab === 'TEAM'}
                      onClick={() => setActiveTab('TEAM')}
                      className={`inline-flex items-center gap-1.5 border px-3.5 py-2.5 font-body text-[11px] sm:text-[12px] tracking-[0.03em] transition-colors cursor-pointer whitespace-nowrap ${
                        activeTab === 'TEAM'
                          ? 'border-[#101010] bg-[#101010] text-[#C1FF00]'
                          : 'border-[#101010]/25 bg-white text-[#101010] hover:border-[#101010]'
                      }`}
                    >
                      <Users className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>TEAM ({summary.activeTeamCount})</span>
                    </button>
                  )}
                </div>
              </div>

              <div
                data-testid="studio-role-scope-banner"
                className={`px-3.5 py-2.5 border font-body text-[11.5px] leading-[1.45] flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 ${
                  isAdminManager
                    ? 'bg-[#101010]/5 border-[#101010]/20 text-[#101010]/85'
                    : 'bg-[#E8E7E0] border-[#101010]/30 text-[#101010]'
                }`}
              >
                <div className="flex flex-wrap items-center gap-2 min-w-0">
                  <span className="bg-[#101010] text-[#C1FF00] px-2 py-0.5 text-[10px] font-semibold tracking-[0.04em] shrink-0">
                    {roleCaps.headerBadgeLabel}
                  </span>
                  <span>{roleCaps.roleSummaryText}</span>
                </div>

                {roleCaps.canViewAllBranches ? (
                  <div className="flex items-center gap-2 shrink-0">
                    <label
                      htmlFor="root-admin-branch-filter"
                      className="font-body text-[10px] font-semibold tracking-[0.04em] text-[#101010]/70 whitespace-nowrap"
                    >
                      BRANCH VIEW:
                    </label>
                    <select
                      id="root-admin-branch-filter"
                      aria-label="Filter studio workspace by branch"
                      value={selectedBranchFilter}
                      onChange={(e) => {
                        setSelectedBranchFilter(e.target.value);
                        setSelectedOrderIds([]);
                      }}
                      className="bg-white border border-[#101010] px-2.5 py-1.5 font-body text-[11px] font-semibold tracking-[0.03em] text-[#101010] cursor-pointer"
                    >
                      <option value="ALL">ALL BRANCHES (GLOBAL)</option>
                      {shops.map((shop) => (
                        <option key={shop.id} value={shop.id}>
                          {shop.shortLabel} — {shop.city.toUpperCase()}
                        </option>
                      ))}
                    </select>
                  </div>
                ) : (
                  <span className="inline-flex items-center gap-1.5 bg-white border border-[#101010]/25 px-2.5 py-1 font-body text-[10px] font-semibold tracking-[0.04em] text-[#101010] shrink-0 self-start lg:self-auto">
                    <Lock className="w-3 h-3" aria-hidden="true" />
                    <span>BRANCH LOCKED: {roleCaps.branchName}</span>
                  </span>
                )}
              </div>
            </div>

            {/* Total Records KPI Summary Strip */}
            <section
              aria-label={
                isAdminManager
                  ? 'Storefront total records'
                  : 'Team operations summary'
              }
              className={`grid gap-3 sm:gap-4 ${
                roleCaps.canViewFinancialMetrics && roleCaps.canManageTeam
                  ? 'grid-cols-2 lg:grid-cols-4'
                  : 'grid-cols-1 sm:grid-cols-3'
              }`}
            >
              <div className="bg-[#101010] text-[#F1F0EA] p-4 sm:p-5 flex flex-col justify-between gap-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-body text-[11px] tracking-[0.04em] text-[#C1FF00]">
                    ITEMS IN INVENTORY
                  </span>
                  <Package className="w-4 h-4 text-[#C1FF00]" aria-hidden="true" />
                </div>
                <p className="font-display font-black text-[28px] sm:text-[34px] leading-[1] tracking-[-0.03em] tabular-nums">
                  {summary.totalInventoryUnits}
                </p>
                <p className="font-body text-[11px] text-[#F1F0EA]/70 tabular-nums">
                  {summary.activeSkuCount} ACTIVE SKUS
                  {summary.lowStockCount > 0
                    ? ` · ${summary.lowStockCount} LOW STOCK`
                    : ''}
                  {summary.outOfStockCount > 0
                    ? ` · ${summary.outOfStockCount} OUT`
                    : ''}
                </p>
              </div>

              {roleCaps.canViewFinancialMetrics && (
                <div className="bg-[#E8E7E0] border border-[#101010]/20 p-4 sm:p-5 flex flex-col justify-between gap-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-body text-[11px] tracking-[0.04em] text-[#101010]/70">
                      TOTAL SALES
                    </span>
                    <ShoppingBag
                      className="w-4 h-4 text-[#101010]"
                      aria-hidden="true"
                    />
                  </div>
                  <p className="font-display font-black text-[28px] sm:text-[34px] leading-[1] tracking-[-0.03em] text-[#101010] tabular-nums">
                    {formatCurrency(summary.totalSalesRevenue)}
                  </p>
                  <p className="font-body text-[11px] text-[#101010]/70 tabular-nums">
                    {summary.totalUnitsSold} UNITS SOLD · {summary.totalOrdersCount}{' '}
                    ORDER{summary.totalOrdersCount === 1 ? '' : 'S'}
                  </p>
                </div>
              )}

              <div className="bg-[#E8E7E0] border border-[#101010]/20 p-4 sm:p-5 flex flex-col justify-between gap-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-body text-[11px] tracking-[0.04em] text-[#101010]/70">
                    TOTAL LIKES
                  </span>
                  <Heart className="w-4 h-4 text-[#101010]" aria-hidden="true" />
                </div>
                <p className="font-display font-black text-[28px] sm:text-[34px] leading-[1] tracking-[-0.03em] text-[#101010] tabular-nums">
                  {summary.totalLikesCount}
                </p>
                <p className="font-body text-[11px] text-[#101010]/70 truncate">
                  {summary.topLikedProduct
                    ? `TOP: ${summary.topLikedProduct.product.name} (${summary.topLikedProduct.likesCount})`
                    : 'NO GARMENT LIKES YET'}
                </p>
              </div>

              {roleCaps.canManageTeam ? (
                <div className="bg-[#E8E7E0] border border-[#101010]/20 p-4 sm:p-5 flex flex-col justify-between gap-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-body text-[11px] tracking-[0.04em] text-[#101010]/70">
                      TEAM ROSTER
                    </span>
                    <Users className="w-4 h-4 text-[#101010]" aria-hidden="true" />
                  </div>
                  <p className="font-display font-black text-[28px] sm:text-[34px] leading-[1] tracking-[-0.03em] text-[#101010] tabular-nums">
                    {summary.activeTeamCount}
                  </p>
                  <p className="font-body text-[11px] text-[#101010]/70">
                    {roleCaps.canViewAllBranches
                      ? `1 ROOT OWNER + ${branchScopedTeam.filter((m) => m.status === 'ACTIVE').length} ACTIVE STAFF`
                      : `${branchScopedTeam.filter((m) => m.status === 'ACTIVE').length} ACTIVE IN ${roleCaps.branchName}`}
                  </p>
                </div>
              ) : (
                <div className="bg-[#E8E7E0] border border-[#101010]/20 p-4 sm:p-5 flex flex-col justify-between gap-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-body text-[11px] tracking-[0.04em] text-[#101010]/70">
                      ACTIVE PICKUP SHOP
                    </span>
                    <Store className="w-4 h-4 text-[#101010]" aria-hidden="true" />
                  </div>
                  <p className="font-display font-black text-[20px] sm:text-[22px] leading-[1.1] tracking-[-0.03em] text-[#101010] truncate">
                    {activeShop.shortLabel}
                  </p>
                  <p className="font-body text-[11px] text-[#101010]/70 truncate">
                    {activeShop.city.toUpperCase()} · COUNTER PICK UP READY
                  </p>
                </div>
              )}
            </section>

            {lastPublishedName && (
              <div
                role="status"
                className="bg-[#101010] text-[#F1F0EA] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border border-[#101010]"
              >
                <div className="flex items-center gap-2.5">
                  <span className="w-6 h-6 bg-[#C1FF00] text-[#101010] flex items-center justify-center shrink-0">
                    <Check className="w-4 h-4" aria-hidden="true" />
                  </span>
                  <p className="font-body text-[13px] tracking-[0.02em]">
                    <strong className="text-[#C1FF00]">{lastPublishedName}</strong> is now live in the Bernos Archive, Fit Studio, and Shopping Bag.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenArchive();
                  }}
                  className="inline-flex items-center gap-1.5 bg-[#C1FF00] hover:bg-[#d2ff47] text-[#101010] px-4 py-2 font-body text-[11px] tracking-[0.03em] transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  <span>VIEW IN ARCHIVE</span>
                  <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
            )}

            {publishError && (
              <p
                role="alert"
                className="font-body text-[13px] text-[#991b1b] bg-[#fee2e2] border border-[#991b1b]/30 px-4 py-3"
              >
                {publishError}
              </p>
            )}

            {activeTab === 'CATALOG' && roleCaps.canManageCatalog && (
              <AdminCatalogTab
                isOpen={isOpen}
                userUid={user.uid}
                allProducts={allProducts}
                remoteProducts={remoteProducts}
                statsMap={statsMap}
                onCreateCloth={onCreateCloth}
                onUpdateCloth={onUpdateCloth}
                onDeleteCloth={onDeleteCloth}
                onSelectProduct={onSelectProduct}
                onPublished={(name) => setLastPublishedName(name)}
                onError={(msg) => setPublishError(msg)}
              />
            )}

            {activeTab === 'STYLED_FITS' && roleCaps.canManageStyledFits && (
              <AdminStyledFitsTab
                userUid={user.uid}
                allProducts={allProducts}
                styledFits={styledFits}
                remoteStyledFits={remoteStyledFits}
                onCreateStyledFit={onCreateStyledFit}
                onUpdateStyledFit={onUpdateStyledFit}
                onDeleteStyledFit={onDeleteStyledFit}
                onPreviewFit={onPreviewStyledFit}
              />
            )}

            {activeTab === 'DISPATCH' && (
              <AdminDispatchTab
                allProducts={allProducts}
                lookbookFrames={lookbookFrames}
                canManageLookbook={roleCaps.canManageLookbook}
                branchFilter={activeBranchFilter}
                onRefreshLookbook={onRefreshLookbook}
                onUpdateOrderStatus={(orderId, status) =>
                  handleOrderStatusChange(orderId, status, false)
                }
              />
            )}

            {activeTab === 'RECORDS' && (
              <div className="flex flex-col gap-6">
                <div
                  role="group"
                  aria-label="Records and operations view"
                  className="flex flex-wrap items-center gap-2 border-b border-[#101010]/15 pb-4"
                >
                  <button
                    type="button"
                    aria-pressed={recordsViewMode === 'RECORDS'}
                    onClick={() => setRecordsViewMode('RECORDS')}
                    className={`border px-3.5 py-2 font-body text-[11px] tracking-[0.04em] cursor-pointer transition-colors ${
                      recordsViewMode === 'RECORDS'
                        ? 'border-[#101010] bg-[#101010] text-[#C1FF00]'
                        : 'border-[#101010]/25 bg-white text-[#101010] hover:border-[#101010]'
                    }`}
                  >
                    ORDERS &amp; AUDIT
                  </button>
                  <button
                    type="button"
                    aria-pressed={recordsViewMode === 'OPS'}
                    onClick={() => setRecordsViewMode('OPS')}
                    className={`border px-3.5 py-2 font-body text-[11px] tracking-[0.04em] cursor-pointer transition-colors ${
                      recordsViewMode === 'OPS'
                        ? 'border-[#101010] bg-[#101010] text-[#C1FF00]'
                        : 'border-[#101010]/25 bg-white text-[#101010] hover:border-[#101010]'
                    }`}
                  >
                    LOW STOCK, BULK &amp; PROMOS
                  </button>
                  {roleCaps.canViewFinancialMetrics && (
                    <button
                      type="button"
                      aria-pressed={recordsViewMode === 'ANALYTICS'}
                      onClick={() => setRecordsViewMode('ANALYTICS')}
                      className={`border px-3.5 py-2 font-body text-[11px] tracking-[0.04em] cursor-pointer transition-colors ${
                        recordsViewMode === 'ANALYTICS'
                          ? 'border-[#101010] bg-[#101010] text-[#C1FF00]'
                          : 'border-[#101010]/25 bg-white text-[#101010] hover:border-[#101010]'
                      }`}
                    >
                      ANALYTICS
                    </button>
                  )}
                </div>

                {recordsViewMode === 'ANALYTICS' && roleCaps.canViewFinancialMetrics ? (
                  <AdminAnalyticsTab branchFilter={activeBranchFilter} />
                ) : recordsViewMode === 'OPS' ? (
                  <AdminOpsToolsTab
                    products={allProducts}
                    statsMap={statsMap}
                    waitlistEntries={waitlistEntries}
                    isAdminManager={isAdminManager}
                    isRootAdmin={resolvedIsRootAdmin}
                    onUpdateStock={async (productId, nextStock) => {
                      const target = allProducts.find((p) => p.id === productId);
                      if (!target) return;
                      await onUpdateStock(target, nextStock);
                    }}
                    onRefreshStats={onRefreshStats}
                    onCatalogUpdated={onCatalogUpdated}
                  />
                ) : (
              <AdminRecordsTab
                roleCaps={roleCaps}
                shops={shops}
                statsMap={statsMap}
                summary={summary}
                branchScopedOrders={branchScopedOrders}
                activeBranchFilter={activeBranchFilter}
                codeInput={codeInput}
                onChangeCodeInput={(val) => {
                  setCodeInput(val);
                  if (lookupError) setLookupError(null);
                }}
                lookupLoading={lookupLoading}
                lookupError={lookupError}
                lookupAttemptedCode={lookupAttemptedCode}
                matchedLookupOrder={matchedLookupOrder}
                onSubmitLookup={handleLookupVerificationCode}
                onClearLookup={handleClearVerificationLookup}
                onOpenQrScanner={openQrScannerForOrder}
                updatingStockId={updatingStockId}
                onAdjustStock={handleAdjustStock}
                onAdjustSizeStock={handleAdjustSizeStock}
                onSplitStockBySize={handleSplitStockBySize}
                canUpdateSizeStock={Boolean(onUpdateSizeStock)}
                onSelectProduct={onSelectProduct}
                updatingOrderId={updatingOrderId}
                cancellingOrderId={cancellingOrderId}
                onOrderStatusChange={handleOrderStatusChange}
                onCancelAndRestockOrder={handleCancelAndRestockOrder}
                canCancelOrderHandler={Boolean(onCancelOrder)}
                exportingCsv={exportingCsv}
                onExportCsv={handleExportOrdersCsv}
                recordsNotice={recordsNotice}
                recordsError={recordsError}
                orderStatusFilter={orderStatusFilter}
                onChangeOrderStatusFilter={setOrderStatusFilter}
                orderFulfillmentFilter={orderFulfillmentFilter}
                onChangeOrderFulfillmentFilter={setOrderFulfillmentFilter}
                orderSearchQuery={orderSearchQuery}
                onChangeOrderSearchQuery={setOrderSearchQuery}
                selectedOrderIds={selectedOrderIds}
                onChangeSelectedOrderIds={setSelectedOrderIds}
                onToggleSelectOrder={handleToggleSelectOrder}
                bulkUpdatingOrders={bulkUpdatingOrders}
                onBulkOrderStatusChange={handleBulkOrderStatusChange}
                onSwitchToDispatch={() => setActiveTab('DISPATCH')}
                auditLogs={auditLogs}
                auditLoading={auditLoading}
                onRefreshAuditLogs={() => void loadAuditLogs()}
              />
                )}
              </div>
            )}

            {activeTab === 'WAITLIST' && roleCaps.canViewWaitlist && (
              <AdminWaitlistTab
                isAdminManager={isAdminManager}
                exclusiveProducts={exclusiveProducts}
                waitlistEntries={waitlistEntries}
                waitingVipCount={waitingVipCount}
                topCustomerLeaderboard={topCustomerLeaderboard}
                statsMap={statsMap}
                invitingAllWaitlist={invitingAllWaitlist}
                updatingWaitlistUid={updatingWaitlistUid}
                copiedWaitlistUid={copiedWaitlistUid}
                waitlistNotice={waitlistNotice}
                waitlistError={waitlistError}
                onInviteAllWaiting={handleInviteAllWaiting}
                onToggleWaitlistStatus={handleToggleWaitlistStatus}
                onCopyInviteNote={handleCopyInviteNote}
                onSelectProduct={onSelectProduct}
                buildWaitlistMailtoHref={buildWaitlistMailtoHref}
              />
            )}

            {activeTab === 'TEAM' && roleCaps.canManageTeam && (
              <AdminTeamTab
                roleCaps={roleCaps}
                isAdminManager={isAdminManager}
                shops={shops}
                activeBranchFilter={activeBranchFilter}
                activeTeamCount={summary.activeTeamCount}
                branchScopedTeam={branchScopedTeam}
                defaultInviteBranchId={defaultInviteBranchId}
                teamForm={teamForm}
                onChangeTeamForm={setTeamForm}
                teamErrors={teamErrors}
                onClearTeamError={(field) =>
                  setTeamErrors((prev) => ({ ...prev, [field]: undefined }))
                }
                teamSubmitting={teamSubmitting}
                teamActionId={teamActionId}
                teamSuccessMsg={teamSuccessMsg}
                teamActionError={teamActionError}
                teamInvites={teamInvites}
                issuedInvite={issuedInvite}
                inviteCopiedType={inviteCopiedType}
                onSubmitTeam={handleTeamSubmit}
                onCopyIssuedInvite={handleCopyIssuedInvite}
                onResendTeamInvite={handleResendTeamInvite}
                onToggleTeamStatus={handleToggleTeamStatus}
                onChangeTeamRole={handleChangeTeamRole}
                onChangeTeamBranch={handleChangeTeamBranch}
                onRemoveMember={handleRemoveMember}
                canManageMemberRow={canManageMemberRow}
              />
            )}

            {activeTab === 'SHOPS' && roleCaps.canManageShops && (
              <AdminShopLocationsTab
                shops={shops}
                activeShop={activeShop}
                deletedDefaultShopIds={deletedDefaultShopIds}
                isAdminManager={isAdminManager}
                onSelectActiveShop={
                  onSelectActiveShop ?? (async () => Promise.resolve())
                }
                onSaveCustomShop={
                  onSaveCustomShop ?? (async () => Promise.resolve())
                }
                onDeleteCustomShop={
                  onDeleteCustomShop ?? (async () => Promise.resolve())
                }
                onRestoreDefaultShops={onRestoreDefaultShops}
              />
            )}
          </div>
        )}
      </div>

      <OrderQrScannerModal
        isOpen={qrScannerOpen}
        onClose={() => {
          setQrScannerOpen(false);
          setQrScannerTargetOrder(null);
        }}
        orders={branchScopedOrders}
        targetOrder={qrScannerTargetOrder}
        onLookupRemoteByCode={onLookupOrderByCode}
        onOrderMatched={(matchedOrder) => {
          setMatchedLookupOrder(matchedOrder);
          setCodeInput(matchedOrder.verificationCode);
          setLookupAttemptedCode(matchedOrder.verificationCode);
          setLookupError(null);
        }}
        onAdvanceOrderStatus={async (matchedOrder, nextStatus) => {
          await handleOrderStatusChange(
            matchedOrder.id,
            nextStatus,
            Boolean(matchedOrder.isLocalGuestPreview)
          );
          setRecordsNotice(
            `QR VERIFIED & UPDATED ORDER #${matchedOrder.orderNumber} TO ${formatOrderStatusLabel(nextStatus)}.`
          );
        }}
      />
    </div>
  );
}
