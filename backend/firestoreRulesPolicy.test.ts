import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { createAuthMiddleware, type AuthenticatedRequest } from './middleware/auth.ts';
import { emailToMemberKey } from '../frontend/src/utils/adminOperations.ts';

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
}

function applyFirestoreRulesMemberKey(email: string): string {
  // Mirrors firestore.rules: request.auth.token.email.lower().replace('[^a-z0-9_\\-]', '_')
  return email.toLowerCase().replace(/[^a-z0-9_-]/g, '_');
}

describe('Firestore security rules static policy & RBAC invariants', () => {
  const rulesText = readRepoFile('backend/firestore.rules');
  const specText = readRepoFile('backend/security_spec.md');
  const authText = readRepoFile('backend/middleware/auth.ts');

  it('enforces a global default-deny catch-all rule at the top of firestore.rules', () => {
    assert.match(
      rulesText,
      /match\s+\/\{document=\*\*\}\s*\{\s*allow\s+read,\s*write:\s*if\s+false;\s*\}/
    );
  });

  it('keeps firestore.rules, server auth, and security spec free of hardcoded personal Gmail addresses', () => {
    assert.equal(/kalebteshome|@gmail\.com/i.test(rulesText), false);
    assert.equal(/kalebteshome/i.test(specText), false);
    assert.equal(/kalebteshome|@gmail\.com/i.test(authText), false);
  });

  it('authorizes Root Admin via email-verified custom claims or /admins/{uid} and Branch Admin via ACTIVE branch teamMembers', () => {
    assert.match(rulesText, /function hasRootClaim\(\)\s*\{\s*return isValidEmailToken\(\)/);
    assert.match(rulesText, /request\.auth\.token\.role == 'ROOT_ADMIN'/);
    assert.match(rulesText, /function hasAdminDoc\(\)\s*\{\s*return isValidEmailToken\(\)\s*&& exists\(\/databases\/\$\(database\)\/documents\/admins\/\$\(request\.auth\.uid\)\);/);
    assert.match(rulesText, /function isRootAdmin\(\)[\s\S]*hasRootClaim\(\)[\s\S]*hasAdminDoc\(\)[\s\S]*ROOT_ADMIN/);
    assert.match(rulesText, /function isAdminManager\(\)[\s\S]*hasRootClaim\(\)[\s\S]*hasAdminDoc\(\)[\s\S]*(?:hasActiveTeamRecord|activeTeamDataFor)\([\s\S]*role == 'ADMIN'/);
    assert.match(rulesText, /match \/admins\/\{userId\}[\s\S]*allow list, create, update, delete: if false;/);
  });

  it('requires email_verified == true, HTTPS external image URLs, and server-only locks on orders, stock, and waitlist', () => {
    assert.match(rulesText, /request\.auth\.token\.email_verified == true/);
    assert.equal(rulesText.includes('https?://'), false);
    assert.ok(rulesText.includes('^https://.*'));

    for (const fieldCheck of [
      "affectedKeys().hasOnly(['displayName', 'email', 'photoURL', 'updatedAt'])",
      "affectedKeys().hasOnly(['name', 'role', 'status', 'branchId', 'branchName', 'updatedAt'])",
      "affectedKeys().hasOnly(['name', 'status', 'updatedAt'])",
      "affectedKeys().hasOnly(['likesCount', 'updatedAt'])",
    ]) {
      assert.ok(
        rulesText.includes(fieldCheck),
        `Expected firestore.rules to enforce ${fieldCheck}`
      );
    }

    for (const lockedCollection of [
      /match \/orders\/\{orderId\}[\s\S]*?allow create, update, delete: if false;/,
      /match \/orderCodes\/\{codeId\}[\s\S]*?allow list, create, update, delete: if false;/,
      /match \/customerStats\/\{userId\}[\s\S]*?allow create, update, delete: if false;/,
      /match \/exclusiveWaitlist\/\{userId\}[\s\S]*?allow create, update, delete: if false;/,
    ]) {
      assert.match(rulesText, lockedCollection);
    }
  });

  it('aligns Firestore memberKeyFromAuth regex replacement with emailToMemberKey for typical studio emails', () => {
    const samples = [
      'alex@bernos.test',
      'Alex.Mercer+ops@Example.com',
      'london-lead_01@bernos.shop',
    ];
    for (const email of samples) {
      assert.equal(
        applyFirestoreRulesMemberKey(email.trim()),
        emailToMemberKey(email)
      );
      assert.match(emailToMemberKey(email), /^[a-zA-Z0-9_-]+$/);
    }
  });
});

describe('Server RBAC middleware hierarchy (Root Admin > Branch Admin > Team > Customer)', () => {
  function runMiddleware(
    middleware: (req: AuthenticatedRequest, res: any, next: () => void) => Promise<void>,
    authHeader?: string
  ): Promise<{ calledNext: boolean; statusCode: number; body: any; req: AuthenticatedRequest }> {
    return new Promise((resolve) => {
      const req = {
        headers: authHeader ? { authorization: authHeader } : {},
      } as AuthenticatedRequest;
      let statusCode = 200;
      let body: any = null;
      const res = {
        status(code: number) {
          statusCode = code;
          return this;
        },
        json(payload: unknown) {
          body = payload;
          resolve({ calledNext: false, statusCode, body, req });
          return this;
        },
      };
      void middleware(req, res, () => {
        resolve({ calledNext: true, statusCode: 200, body: null, req });
      });
    });
  }

  it('rejects unauthenticated and unverified tokens and enforces strict Root Admin authority', async () => {
    const auth = createAuthMiddleware({
      rootAdminEmail: 'root.ops@bernos.test',
      verifyToken: async (token) => {
        if (token === 'unverified-root') {
          return {
            uid: 'u-root',
            email: 'root.ops@bernos.test',
            email_verified: false,
          };
        }
        if (token === 'claim-root') {
          return {
            uid: 'u-claim-root',
            email: 'delegate-root@bernos.test',
            email_verified: true,
            role: 'ROOT_ADMIN',
          };
        }
        if (token === 'env-root') {
          return {
            uid: 'u-env-root',
            email: 'root.ops@bernos.test',
            email_verified: true,
          };
        }
        if (token === 'shopper') {
          return {
            uid: 'u-shopper',
            email: 'customer@bernos.test',
            email_verified: true,
          };
        }
        throw new Error('INVALID_TOKEN');
      },
    });

    // Unauthenticated rejected
    const noAuth = await runMiddleware(auth.requireVerifiedAuth);
    assert.equal(noAuth.calledNext, false);
    assert.equal(noAuth.statusCode, 401);

    // Unverified root email cannot escalate
    const unverified = await runMiddleware(auth.requireRootAdminAuth, 'Bearer unverified-root');
    assert.equal(unverified.calledNext, false);
    assert.equal(unverified.statusCode, 403);

    // Verified shopper cannot pass admin or root admin guards
    const shopperVerified = await runMiddleware(auth.requireVerifiedAuth, 'Bearer shopper');
    assert.equal(shopperVerified.calledNext, true);
    const shopperAdmin = await runMiddleware(auth.requireAdminAuth, 'Bearer shopper');
    assert.equal(shopperAdmin.calledNext, false);
    assert.equal(shopperAdmin.statusCode, 403);

    // Custom-claim ROOT_ADMIN passes root guard with branchId = ALL
    const claimRoot = await runMiddleware(auth.requireRootAdminAuth, 'Bearer claim-root');
    assert.equal(claimRoot.calledNext, true);
    assert.equal(claimRoot.req.caller?.isRootAdmin, true);
    assert.equal(claimRoot.req.caller?.branchId, 'ALL');

    // Configured ROOT_ADMIN_EMAIL (verified) passes root guard
    const envRoot = await runMiddleware(auth.requireRootAdminAuth, 'Bearer env-root');
    assert.equal(envRoot.calledNext, true);
    assert.equal(envRoot.req.caller?.isRootAdmin, true);
    assert.equal(envRoot.req.caller?.isAdminManager, true);
  });
});
