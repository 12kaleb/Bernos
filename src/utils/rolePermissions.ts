import { DEFAULT_BRANCH_ID, DEFAULT_BRANCH_NAME } from './adminOperations';

export type StudioWorkspaceTab =
  | 'CATALOG'
  | 'STYLED_FITS'
  | 'DISPATCH'
  | 'SHOPS'
  | 'RECORDS'
  | 'WAITLIST'
  | 'TEAM';

export type StudioRoleTier =
  | 'ROOT_ADMIN'
  | 'BRANCH_ADMIN'
  | 'TEAM'
  | 'UNAUTHORIZED';

export interface StudioRoleOptions {
  isRootAdmin?: boolean;
  branchId?: string;
  branchName?: string;
}

export interface StudioRoleCapabilities {
  tier: StudioRoleTier;
  isRootAdmin: boolean;
  branchId: string;
  branchName: string;
  workspaceTitle: string;
  navButtonLabel: string;
  headerBadgeLabel: string;
  roleSummaryText: string;
  canManageCatalog: boolean;
  canManageStyledFits: boolean;
  canManageLookbook: boolean;
  canManageShops: boolean;
  canManageBranchAdmins: boolean;
  canViewAllBranches: boolean;
  canViewWaitlist: boolean;
  canManageTeam: boolean;
  canViewFinancialMetrics: boolean;
  canViewFullOrdersDirectory: boolean;
  canExportOrdersCsv: boolean;
  canViewAuditLogs: boolean;
  canCancelAndRestockOrders: boolean;
  canModifyFinalizedOrders: boolean;
  canVerifyOrderCodes: boolean;
  canManageActiveOrderFulfillment: boolean;
  canAdjustInventoryStock: boolean;
  canSettleCourierDispatch: boolean;
  allowedTabs: StudioWorkspaceTab[];
  defaultTab: StudioWorkspaceTab;
}

const ROOT_ADMIN_TABS: StudioWorkspaceTab[] = [
  'CATALOG',
  'STYLED_FITS',
  'DISPATCH',
  'SHOPS',
  'RECORDS',
  'WAITLIST',
  'TEAM',
];

const BRANCH_ADMIN_TABS: StudioWorkspaceTab[] = [
  'CATALOG',
  'STYLED_FITS',
  'DISPATCH',
  'RECORDS',
  'WAITLIST',
  'TEAM',
];

const TEAM_TABS: StudioWorkspaceTab[] = ['RECORDS', 'DISPATCH'];

export function resolveStudioRoleTier(
  isAdminManager: boolean,
  isTeamAuthorized: boolean,
  isRootAdmin = false
): StudioRoleTier {
  if (isRootAdmin && isAdminManager) return 'ROOT_ADMIN';
  if (isAdminManager) return 'BRANCH_ADMIN';
  if (isTeamAuthorized) return 'TEAM';
  return 'UNAUTHORIZED';
}

export function getStudioRoleCapabilities(
  isAdminManager: boolean,
  isTeamAuthorized: boolean,
  options?: StudioRoleOptions
): StudioRoleCapabilities {
  const isRootAdmin = Boolean(options?.isRootAdmin && isAdminManager);
  const tier = resolveStudioRoleTier(
    isAdminManager,
    isTeamAuthorized,
    isRootAdmin
  );
  const branchId = options?.branchId?.trim() || DEFAULT_BRANCH_ID;
  const branchLabel = (
    options?.branchName?.trim() || DEFAULT_BRANCH_NAME
  ).toUpperCase();

  if (tier === 'ROOT_ADMIN') {
    return {
      tier: 'ROOT_ADMIN',
      isRootAdmin: true,
      branchId: 'ALL',
      branchName: 'ALL BRANCHES',
      workspaceTitle: 'ROOT ADMIN STUDIO',
      navButtonLabel: 'ROOT ADMIN',
      headerBadgeLabel: 'ROOT ADMIN · ALL BRANCHES',
      roleSummaryText:
        'Root Admin Authority (Above All Branches): exclusive global control over shop locations, branch admins & staff across every branch, storefront catalog, styled fits, lookbook CMS, revenue & audit logs, and all-branch dispatch.',
      canManageCatalog: true,
      canManageStyledFits: true,
      canManageLookbook: true,
      canManageShops: true,
      canManageBranchAdmins: true,
      canViewAllBranches: true,
      canViewWaitlist: true,
      canManageTeam: true,
      canViewFinancialMetrics: true,
      canViewFullOrdersDirectory: true,
      canExportOrdersCsv: true,
      canViewAuditLogs: true,
      canCancelAndRestockOrders: true,
      canModifyFinalizedOrders: true,
      canVerifyOrderCodes: true,
      canManageActiveOrderFulfillment: true,
      canAdjustInventoryStock: true,
      canSettleCourierDispatch: true,
      allowedTabs: [...ROOT_ADMIN_TABS],
      defaultTab: 'CATALOG',
    };
  }

  if (tier === 'BRANCH_ADMIN') {
    return {
      tier: 'BRANCH_ADMIN',
      isRootAdmin: false,
      branchId,
      branchName: branchLabel,
      workspaceTitle: 'BRANCH ADMIN STUDIO',
      navButtonLabel: 'BRANCH ADMIN',
      headerBadgeLabel: `BRANCH ADMIN · ${branchLabel}`,
      roleSummaryText: `Branch Admin (${branchLabel}): manages ${branchLabel} team staff, branch orders & courier dispatch, catalog, styled fits, and waitlist. Global Shop Locations, Editorial Lookbook CMS, and Branch Admin assignments remain exclusive to the Root Admin.`,
      canManageCatalog: true,
      canManageStyledFits: true,
      canManageLookbook: false,
      canManageShops: false,
      canManageBranchAdmins: false,
      canViewAllBranches: false,
      canViewWaitlist: true,
      canManageTeam: true,
      canViewFinancialMetrics: true,
      canViewFullOrdersDirectory: true,
      canExportOrdersCsv: true,
      canViewAuditLogs: true,
      canCancelAndRestockOrders: true,
      canModifyFinalizedOrders: true,
      canVerifyOrderCodes: true,
      canManageActiveOrderFulfillment: true,
      canAdjustInventoryStock: true,
      canSettleCourierDispatch: true,
      allowedTabs: [...BRANCH_ADMIN_TABS],
      defaultTab: 'CATALOG',
    };
  }

  if (tier === 'TEAM') {
    return {
      tier: 'TEAM',
      isRootAdmin: false,
      branchId,
      branchName: branchLabel,
      workspaceTitle: 'TEAM PORTAL',
      navButtonLabel: 'TEAM',
      headerBadgeLabel: `TEAM · ${branchLabel}`,
      roleSummaryText: `Branch Team Operations (${branchLabel}): scan Account QR & verification codes, update active ${branchLabel} orders, settle courier handoffs, and adjust SKU stock counts.`,
      canManageCatalog: false,
      canManageStyledFits: false,
      canManageLookbook: false,
      canManageShops: false,
      canManageBranchAdmins: false,
      canViewAllBranches: false,
      canViewWaitlist: false,
      canManageTeam: false,
      canViewFinancialMetrics: false,
      canViewFullOrdersDirectory: false,
      canExportOrdersCsv: false,
      canViewAuditLogs: false,
      canCancelAndRestockOrders: false,
      canModifyFinalizedOrders: false,
      canVerifyOrderCodes: true,
      canManageActiveOrderFulfillment: true,
      canAdjustInventoryStock: true,
      canSettleCourierDispatch: true,
      allowedTabs: [...TEAM_TABS],
      defaultTab: 'RECORDS',
    };
  }

  return {
    tier: 'UNAUTHORIZED',
    isRootAdmin: false,
    branchId: '',
    branchName: '',
    workspaceTitle: 'ADMIN STUDIO',
    navButtonLabel: 'ADMIN',
    headerBadgeLabel: 'RESTRICTED',
    roleSummaryText:
      'Sign in with an authorized Bernos Root Admin, Branch Admin, or Branch Team account.',
    canManageCatalog: false,
    canManageStyledFits: false,
    canManageLookbook: false,
    canManageShops: false,
    canManageBranchAdmins: false,
    canViewAllBranches: false,
    canViewWaitlist: false,
    canManageTeam: false,
    canViewFinancialMetrics: false,
    canViewFullOrdersDirectory: false,
    canExportOrdersCsv: false,
    canViewAuditLogs: false,
    canCancelAndRestockOrders: false,
    canModifyFinalizedOrders: false,
    canVerifyOrderCodes: false,
    canManageActiveOrderFulfillment: false,
    canAdjustInventoryStock: false,
    canSettleCourierDispatch: false,
    allowedTabs: [],
    defaultTab: 'RECORDS',
  };
}

export function getAccessibleStudioTabs(
  isAdminManager: boolean,
  isTeamAuthorized: boolean,
  options?: StudioRoleOptions
): StudioWorkspaceTab[] {
  return getStudioRoleCapabilities(isAdminManager, isTeamAuthorized, options)
    .allowedTabs;
}

export function resolveStudioActiveTab(
  requestedTab: StudioWorkspaceTab,
  isAdminManager: boolean,
  isTeamAuthorized: boolean,
  options?: StudioRoleOptions
): StudioWorkspaceTab {
  const caps = getStudioRoleCapabilities(
    isAdminManager,
    isTeamAuthorized,
    options
  );
  if (caps.allowedTabs.includes(requestedTab)) {
    return requestedTab;
  }
  return caps.defaultTab;
}

export function getStudioTriggerLabel(
  isAdminManager: boolean,
  isTeamAuthorized: boolean,
  isRootAdmin = false
): string {
  if (isRootAdmin && isAdminManager) return 'ROOT ADMIN';
  if (isAdminManager) return 'BRANCH ADMIN';
  if (isTeamAuthorized) return 'TEAM PORTAL';
  return 'ADMIN STUDIO';
}
