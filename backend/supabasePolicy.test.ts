import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { createAuthMiddleware, type AuthenticatedRequest } from './middleware/auth.ts';
import { emailToMemberKey } from '../shared/catalog.ts';

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
}

describe('Supabase PostgreSQL schema RLS policy & RBAC invariants', () => {
  const schemaText = readRepoFile('supabase/schema.sql');
  const specText = readRepoFile('backend/security_spec.md');
  const authText = readRepoFile('backend/middleware/auth.ts');

  it('enables Row-Level Security on all 11 storefront and operational tables', () => {
    const tables = [
      'profiles',
      'clothes',
      'styled_fits',
      'product_stats',
      'product_likes',
      'product_reviews',
      'saved_fits',
      'team_members',
      'orders',
      'exclusive_waitlist',
      'app_state',
    ];
    for (const table of tables) {
      assert.match(
        schemaText,
        new RegExp(`alter\\s+table\\s+public\\.${table}\\s+enable\\s+row\\s+level\\s+security;`, 'i'),
        `Expected RLS enabled on public.${table}`
      );
    }
  });

  it('keeps supabase schema, server auth, and security spec free of hardcoded personal Gmail addresses', () => {
    assert.equal(/kalebteshome|@gmail\.com/i.test(schemaText), false);
    assert.equal(/kalebteshome|@gmail\.com/i.test(specText), false);
    assert.equal(/kalebteshome|@gmail\.com/i.test(authText), false);
  });

  it('authorizes admins via server-controlled app_metadata claims only, never user_metadata', () => {
    assert.match(schemaText, /create\s+or\s+replace\s+function\s+public\.is_bernos_root_admin\(\)/i);
    assert.match(schemaText, /auth\.jwt\(\)\s*->\s*'app_metadata'\s*->>\s*'role'/);
    assert.match(schemaText, /auth\.jwt\(\)\s*->\s*'app_metadata'\s*->>\s*'rootAdmin'/);
    assert.match(schemaText, /create\s+or\s+replace\s+function\s+public\.is_bernos_admin\(\)/i);
    assert.equal(
      /is_bernos_(root_)?admin[\s\S]*user_metadata/i.test(
        schemaText.slice(0, schemaText.indexOf('create or replace function public.is_bernos_verified_user'))
      ),
      false
    );
  });

  it('keeps operational tables (team_members, orders, exclusive_waitlist, app_state) and product_stats write-locked from client JWTs', () => {
    for (const lockedTable of ['team_members', 'orders', 'exclusive_waitlist', 'app_state', 'product_stats']) {
      assert.equal(
        new RegExp(`on\\s+public\\.${lockedTable}[\\s\\S]{0,120}for\\s+(insert|update|delete)`, 'i').test(
          schemaText
        ),
        false,
        `Client write policy unexpectedly present on public.${lockedTable}`
      );
    }

    // app_state must have zero client policies (even SELECT)
    assert.equal(/on\s+public\.app_state/i.test(schemaText), false);

    // product_likes count maintenance runs via SECURITY DEFINER trigger
    assert.match(schemaText, /create\s+trigger\s+trg_product_likes_count/i);
    assert.match(schemaText, /security\s+definer/i);
  });

  it('enforces verified user gate on reviews and strict ownership on user tables', () => {
    assert.match(schemaText, /on\s+public\.product_reviews\s+for\s+insert[\s\S]*is_bernos_verified_user\(\)/i);
    assert.match(schemaText, /on\s+public\.profiles\s+for\s+select[\s\S]*auth\.uid\(\)\s*=\s*id/i);
    assert.match(schemaText, /on\s+public\.saved_fits\s+for\s+select[\s\S]*auth\.uid\(\)\s*=\s*owner_id/i);
    assert.match(schemaText, /on\s+public\.product_likes\s+for\s+insert[\s\S]*auth\.uid\(\)\s*=\s*user_id/i);
  });

  it('produces safe alphanumeric member keys via emailToMemberKey', () => {
    const samples = [
      'alex@bernos.test',
      'Alex.Mercer+ops@Example.com',
      'london-lead_01@bernos.shop',
    ];
    for (const email of samples) {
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

    // Optional auth passes anonymous callers when Authorization header is absent
    const optionalAnon = await runMiddleware(auth.attachOptionalAuth);
    assert.equal(optionalAnon.calledNext, true);
    assert.equal(optionalAnon.req.caller, null);

    // Optional auth rejects invalid/expired tokens with 401 instead of silently degrading to guest
    const optionalExpired = await runMiddleware(auth.attachOptionalAuth, 'Bearer expired-token');
    assert.equal(optionalExpired.calledNext, false);
    assert.equal(optionalExpired.statusCode, 401);
  });
});
