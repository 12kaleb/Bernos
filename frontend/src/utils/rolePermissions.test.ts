import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  getAccessibleStudioTabs,
  getStudioRoleCapabilities,
  getStudioTriggerLabel,
  resolveStudioActiveTab,
  resolveStudioRoleTier,
} from './rolePermissions.ts';

describe('Root Admin > Branch Admin > Team RBAC hierarchy', () => {
  it('resolves exact role tier precedence', () => {
    assert.equal(resolveStudioRoleTier(true, true, true), 'ROOT_ADMIN');
    assert.equal(resolveStudioRoleTier(true, true, false), 'BRANCH_ADMIN');
    assert.equal(resolveStudioRoleTier(true, false, false), 'BRANCH_ADMIN');
    assert.equal(resolveStudioRoleTier(false, true, false), 'TEAM');
    assert.equal(resolveStudioRoleTier(false, false, false), 'UNAUTHORIZED');
    // Cannot escalate to ROOT_ADMIN without isAdminManager
    assert.equal(resolveStudioRoleTier(false, true, true), 'TEAM');
  });

  it('grants global multi-branch, shops, and branch-admin powers exclusively to ROOT_ADMIN', () => {
    const root = getStudioRoleCapabilities(true, true, { isRootAdmin: true });
    assert.equal(root.tier, 'ROOT_ADMIN');
    assert.equal(root.isRootAdmin, true);
    assert.equal(root.branchId, 'ALL');
    assert.equal(root.headerBadgeLabel, 'ROOT ADMIN · ALL BRANCHES');
    assert.equal(root.canManageShops, true);
    assert.equal(root.canManageBranchAdmins, true);
    assert.equal(root.canViewAllBranches, true);
    assert.equal(root.canManageCatalog, true);
    assert.equal(root.canManageLookbook, true);
    assert.equal(root.canManageTeam, true);
    assert.deepEqual(root.allowedTabs, [
      'CATALOG',
      'STYLED_FITS',
      'DISPATCH',
      'SHOPS',
      'RECORDS',
      'WAITLIST',
      'TEAM',
    ]);
  });

  it('scopes BRANCH_ADMIN to their assigned branch and excludes SHOPS & cross-branch Admin authority', () => {
    const branchAdmin = getStudioRoleCapabilities(true, true, {
      isRootAdmin: false,
      branchId: 'london-shoreditch',
      branchName: 'LONDON STUDIO',
    });
    assert.equal(branchAdmin.tier, 'BRANCH_ADMIN');
    assert.equal(branchAdmin.isRootAdmin, false);
    assert.equal(branchAdmin.branchId, 'london-shoreditch');
    assert.equal(branchAdmin.branchName, 'LONDON STUDIO');
    assert.equal(
      branchAdmin.headerBadgeLabel,
      'BRANCH ADMIN · LONDON STUDIO'
    );

    // Allowed branch capabilities
    assert.equal(branchAdmin.canViewWaitlist, true);
    assert.equal(branchAdmin.canManageTeam, true);
    assert.equal(branchAdmin.canViewFinancialMetrics, true);
    assert.equal(branchAdmin.canViewFullOrdersDirectory, true);
    assert.equal(branchAdmin.canExportOrdersCsv, true);
    assert.equal(branchAdmin.canViewAuditLogs, true);
    assert.equal(branchAdmin.canCancelAndRestockOrders, true);
    assert.equal(branchAdmin.canModifyFinalizedOrders, true);

    // Strictly Root-Admin-only capabilities denied to Branch Admins
    assert.equal(branchAdmin.canManageCatalog, false);
    assert.equal(branchAdmin.canManageStyledFits, false);
    assert.equal(branchAdmin.canManageLookbook, false);
    assert.equal(branchAdmin.canManageShops, false);
    assert.equal(branchAdmin.canManageBranchAdmins, false);
    assert.equal(branchAdmin.canViewAllBranches, false);

    assert.deepEqual(branchAdmin.allowedTabs, [
      'DISPATCH',
      'RECORDS',
      'WAITLIST',
      'TEAM',
    ]);
    assert.equal(
      resolveStudioActiveTab('SHOPS', true, true, {
        isRootAdmin: false,
        branchId: 'london-shoreditch',
      }),
      'DISPATCH'
    );
    assert.equal(
      resolveStudioActiveTab('CATALOG', true, true, {
        isRootAdmin: false,
        branchId: 'london-shoreditch',
      }),
      'DISPATCH'
    );
  });

  it('restricts TEAM accounts to branch-scoped fulfillment QR verification, dispatch, and stock counts', () => {
    const team = getStudioRoleCapabilities(false, true, {
      branchId: 'nyc-soho',
      branchName: 'NYC STUDIO',
    });
    assert.equal(team.tier, 'TEAM');
    assert.equal(team.isRootAdmin, false);
    assert.equal(team.branchId, 'nyc-soho');
    assert.equal(team.headerBadgeLabel, 'TEAM · NYC STUDIO');

    assert.equal(team.canVerifyOrderCodes, true);
    assert.equal(team.canManageActiveOrderFulfillment, true);
    assert.equal(team.canAdjustInventoryStock, true);
    assert.equal(team.canSettleCourierDispatch, true);

    assert.equal(team.canManageCatalog, false);
    assert.equal(team.canManageStyledFits, false);
    assert.equal(team.canManageLookbook, false);
    assert.equal(team.canManageShops, false);
    assert.equal(team.canManageBranchAdmins, false);
    assert.equal(team.canViewAllBranches, false);
    assert.equal(team.canViewWaitlist, false);
    assert.equal(team.canManageTeam, false);
    assert.equal(team.canViewFinancialMetrics, false);
    assert.equal(team.canViewFullOrdersDirectory, false);
    assert.equal(team.canExportOrdersCsv, false);
    assert.equal(team.canViewAuditLogs, false);
    assert.equal(team.canCancelAndRestockOrders, false);
    assert.equal(team.canModifyFinalizedOrders, false);

    assert.deepEqual(
      getAccessibleStudioTabs(false, true, { branchId: 'nyc-soho' }),
      ['RECORDS', 'DISPATCH']
    );
  });

  it('prevents TEAM from landing on Admin-only tabs and prevents Branch Admin from landing on SHOPS', () => {
    assert.equal(resolveStudioActiveTab('CATALOG', false, true), 'RECORDS');
    assert.equal(resolveStudioActiveTab('STYLED_FITS', false, true), 'RECORDS');
    assert.equal(resolveStudioActiveTab('SHOPS', false, true), 'RECORDS');
    assert.equal(resolveStudioActiveTab('WAITLIST', false, true), 'RECORDS');
    assert.equal(resolveStudioActiveTab('TEAM', false, true), 'RECORDS');
    assert.equal(resolveStudioActiveTab('DISPATCH', false, true), 'DISPATCH');
    assert.equal(resolveStudioActiveTab('RECORDS', false, true), 'RECORDS');

    assert.equal(
      resolveStudioActiveTab('SHOPS', true, true, { isRootAdmin: true }),
      'SHOPS'
    );
    assert.equal(
      resolveStudioActiveTab('SHOPS', true, true, { isRootAdmin: false }),
      'DISPATCH'
    );
    assert.equal(
      resolveStudioActiveTab('TEAM', true, true, { isRootAdmin: false }),
      'TEAM'
    );
  });

  it('formats distinct trigger labels for Root Admin, Branch Admin, Team, and guests', () => {
    assert.equal(getStudioTriggerLabel(true, true, true), 'ROOT ADMIN');
    assert.equal(getStudioTriggerLabel(true, true, false), 'BRANCH ADMIN');
    assert.equal(getStudioTriggerLabel(false, true, false), 'TEAM PORTAL');
    assert.equal(getStudioTriggerLabel(false, false, false), 'ADMIN STUDIO');
  });
});
