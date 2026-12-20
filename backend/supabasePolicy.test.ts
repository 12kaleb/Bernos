import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { describe, it } from 'node:test';
import { resetServerEnvCacheForTests } from './config/env.ts';
import { createAuthMiddleware, type AuthenticatedRequest } from './middleware/auth.ts';
import {
  resetJwksCacheForTests,
  resetSupabaseAdminClientForTests,
  verifySupabaseAccessTokenLocal,
} from './services/supabase.ts';
import { emailToMemberKey } from '../shared/catalog.ts';

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
}

function signEs256Jwt(
  payload: Record<string, unknown>,
  privateKey: crypto.KeyObject,
  kid: string
): string {
  const header = Buffer.from(JSON.stringify({ alg: 'ES256', typ: 'JWT', kid }), 'utf8').toString(
    'base64url'
  );
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const signingInput = Buffer.from(`${header}.${body}`, 'utf8');
  const sig = crypto.sign('sha256', signingInput, {
    key: privateKey,
    dsaEncoding: 'ieee-p1363',
  });
  return `${header}.${body}.${sig.toString('base64url')}`;
}

describe('Supabase PostgreSQL schema RLS policy, migrations & constraints', () => {
  const schemaText = readRepoFile('supabase/schema.sql');
  const migration0001 = readRepoFile('supabase/migrations/202612170001_hardened_storefront_schema.sql');
  const migration0002 = readRepoFile('supabase/migrations/202612170002_api_catalog_drop_allocation_staff_reviews.sql');
  const migration0003 = readRepoFile('supabase/migrations/202612180001_atomic_two_phase_order_reservation.sql');
  const migration0004 = readRepoFile('supabase/migrations/202612200001_return_requests_and_color_variants.sql');
  const combinedMigrations = `${migration0001}\n${migration0002}\n${migration0003}\n${migration0004}`;
  const migrationText = schemaText;
  const pgTapText = readRepoFile('supabase/tests/rls_security.test.sql');
  const ciText = readRepoFile('.github/workflows/ci.yml');
  const configTomlText = readRepoFile('supabase/config.toml');
  const specText = readRepoFile('backend/security_spec.md');
  const authText = readRepoFile('backend/middleware/auth.ts');

  it('keeps supabase/schema.sql aligned with versioned migrations 0001 + 0002 + 0003 and configures CI pgTAP without skipping', () => {
    assert.match(migration0001, /drop table if exists public\.app_state cascade;/i);
    assert.match(migration0002, /add column if not exists is_staff boolean not null default false;/i);
    assert.match(migration0002, /add column if not exists drop_id text not null default 'DROP-002'/i);
    assert.match(migration0003, /v_planned_updates\s+jsonb\s*:=\s*'\[\]'::jsonb/i);
    assert.match(migration0003, /raise\s+exception\s+'__bernos_order_abort__'/i);
    assert.match(schemaText, /v_planned_updates\s+jsonb\s*:=\s*'\[\]'::jsonb/i);
    assert.match(schemaText, /is_staff boolean not null default false/i);
    assert.match(schemaText, /p_exclusive_claim jsonb default null/i);
    assert.match(schemaText, /drop policy if exists "clothes_admin_insert" on public\.clothes;/i);
    assert.match(schemaText, /drop policy if exists "styled_fits_admin_insert" on public\.styled_fits;/i);
    assert.match(configTomlText, /jwt_expiry\s*=\s*300/);
    assert.match(configTomlText, /enable_confirmations\s*=\s*true/);
    assert.match(ciText, /uses:\s*supabase\/setup-cli@[0-9a-f]{40}\s*#\s*v3(?:\.\d+)*\b/i);
    assert.equal(/version:\s*latest/i.test(ciText), false, 'CI must pin Supabase CLI version instead of resolving latest');
    assert.match(ciText, /supabase\s+db\s+reset/i);
    assert.match(ciText, /supabase\s+test\s+db/i);
    assert.equal(/command\s+-v\s+supabase/i.test(ciText), false, 'CI must never conditionally skip pgTAP');
  });

  it('enables Row-Level Security on all normalized storefront and operational tables with idempotent drop policy if exists', () => {
    const tables = [
      'profiles',
      'clothes',
      'styled_fits',
      'product_stats',
      'product_stock',
      'product_likes',
      'product_reviews',
      'saved_fits',
      'team_members',
      'team_invites',
      'orders',
      'idempotency_keys',
      'audit_logs',
      'exclusive_waitlist',
      'lookbook_frames',
      'shop_locations',
      'store_settings',
    ];
    for (const table of tables) {
      assert.match(
        migrationText,
        new RegExp(`alter\\s+table\\s+public\\.${table}\\s+enable\\s+row\\s+level\\s+security;`, 'i'),
        `Expected RLS enabled on public.${table}`
      );
    }

    const createMatches = migrationText.match(/create\s+policy\s+"[^"]+"/gi) ?? [];
    assert.ok(createMatches.length >= 12);
    for (const stmt of createMatches) {
      const policyName = stmt.match(/"([^"]+)"/)?.[1];
      assert.ok(policyName);
      assert.match(
        migrationText,
        new RegExp(`drop\\s+policy\\s+if\\s+exists\\s+"${policyName}"`, 'i'),
        `Expected drop policy if exists before ${policyName}`
      );
    }
  });

  it('keeps supabase schema, server auth, and security spec free of hardcoded personal Gmail addresses', () => {
    assert.equal(/kalebteshome|@gmail\.com/i.test(migrationText), false);
    assert.equal(/kalebteshome|@gmail\.com/i.test(specText), false);
    assert.equal(/kalebteshome|@gmail\.com/i.test(authText), false);
  });

  it('verifies email/phone confirmation via SECURITY DEFINER auth.users lookup and never trusts user_metadata (#1)', () => {
    assert.match(
      migrationText,
      /create\s+or\s+replace\s+function\s+public\.is_bernos_verified_user\(\)[\s\S]*security\s+definer[\s\S]*from\s+auth\.users[\s\S]*email_confirmed_at\s+is\s+not\s+null[\s\S]*phone_confirmed_at\s+is\s+not\s+null/i
    );
    const fnStart = migrationText.indexOf('create or replace function public.is_bernos_verified_user()');
    const fnEnd = migrationText.indexOf('$$;', fnStart);
    const fnBody = migrationText.slice(fnStart, fnEnd);
    assert.equal(/user_metadata/i.test(fnBody), false);
  });

  it('blocks direct client cross-branch reads on orders, exclusive_waitlist, and team_members (#2)', () => {
    assert.match(
      migrationText,
      /create\s+policy\s+"orders_select_own_only"[\s\S]*on\s+public\.orders[\s\S]*for\s+select\s+using\s*\(buyer_uid\s*=\s*auth\.uid\(\)::text\)/i
    );
    assert.equal(/create\s+policy\s+"orders_select_[^"]*"[\s\S]{0,120}is_bernos_admin\(\)/i.test(migrationText), false);

    assert.match(
      migrationText,
      /create\s+policy\s+"waitlist_select_own_only"[\s\S]*on\s+public\.exclusive_waitlist[\s\S]*for\s+select\s+using\s*\(user_id\s*=\s*auth\.uid\(\)::text\)/i
    );
    assert.equal(/create\s+policy\s+"waitlist_select_[^"]*"[\s\S]{0,120}is_bernos_admin\(\)/i.test(migrationText), false);

    assert.match(
      migrationText,
      /create\s+policy\s+"team_members_select_scoped"[\s\S]*on\s+public\.team_members[\s\S]*public\.is_bernos_root_admin\(\)[\s\S]*public\.bernos_caller_branch_id\(\)/i
    );
  });

  it('locks operational tables, protects product_stats revenue/sales behind admin RLS, exposes public likes view, and removes duplicated stock columns (#8)', () => {
    for (const lockedTable of [
      'clothes',
      'styled_fits',
      'team_members',
      'team_invites',
      'orders',
      'product_stock',
      'idempotency_keys',
      'audit_logs',
      'exclusive_waitlist',
      'product_stats',
      'store_settings',
    ]) {
      assert.equal(
        new RegExp(`create\\s+policy[\\s\\S]{0,120}on\\s+public\\.${lockedTable}[\\s\\S]{0,120}for\\s+(insert|update|delete)`, 'i').test(
          schemaText
        ),
        false,
        `Client write policy unexpectedly present on public.${lockedTable}`
      );
      assert.equal(
        new RegExp(`create\\s+policy[\\s\\S]{0,120}on\\s+public\\.${lockedTable}[\\s\\S]{0,120}for\\s+(insert|update|delete)`, 'i').test(
          migration0002
        ),
        false,
        `Migration 0002 unexpectedly defines client write policy on public.${lockedTable}`
      );
    }

    assert.match(
      combinedMigrations,
      /create\s+policy\s+"clothes_public_read_published"[\s\S]*on\s+public\.clothes[\s\S]*is_bernos_root_admin\(\)/i
    );
    assert.match(
      migrationText,
      /create\s+policy\s+"product_stats_admin_read"[\s\S]*on\s+public\.product_stats[\s\S]*for\s+select\s+using\s*\(public\.is_bernos_admin\(\)\)/i
    );
    assert.match(
      migrationText,
      /create\s+or\s+replace\s+view\s+public\.product_public_stats[\s\S]*select\s+product_id,\s*likes_count,\s*updated_at\s+from\s+public\.product_stats/i
    );
    assert.match(migrationText, /drop\s+column\s+if\s+exists\s+stock_override/i);
    assert.match(migrationText, /drop\s+column\s+if\s+exists\s+size_stock/i);
    assert.match(
      migrationText,
      /product_id\s+text\s+not\s+null\s+references\s+public\.clothes\(id\)\s+on\s+delete\s+cascade/i
    );
  });

  it('enforces server-side review author/is_staff/immutable columns, catalog constraints + price_cents, indexes, and pgTAP coverage', () => {
    assert.match(migrationText, /create\s+trigger\s+trg_product_reviews_integrity/i);
    assert.match(migrationText, /new\.is_staff\s*:=\s*v_is_staff/i);
    assert.match(migrationText, /new\.is_staff\s*:=\s*old\.is_staff/i);
    assert.match(migrationText, /price_cents\s+integer\s+not\s+null\s+check/i);
    assert.match(migrationText, /jsonb_array_length\(gallery_images\)\s*<=\s*3/i);
    assert.match(migrationText, /jsonb_array_length\(craft_details\)\s*<=\s*6/i);

    for (const indexName of [
      'idx_orders_buyer_uid',
      'idx_product_reviews_product_id',
      'idx_product_likes_product_id',
      'idx_saved_fits_owner_id',
      'idx_exclusive_waitlist_drop_status',
    ]) {
      assert.match(combinedMigrations, new RegExp(`create\\s+index\\s+if\\s+not\\s+exists\\s+${indexName}`, 'i'));
    }

    assert.match(pgTapText, /select\s+plan\(48\)/i);
    assert.match(pgTapText, /promo_codes/i);
    assert.match(pgTapText, /restock_alerts/i);
    assert.match(pgTapText, /increment_promo_usage/i);
    assert.match(pgTapText, /claim_restock_alerts_for_notify/i);
    assert.match(pgTapText, /return_requests/i);
    assert.match(pgTapText, /complete_return_request_with_stock_adjust/i);
    assert.match(pgTapText, /color_variants/i);
    assert.match(migration0004, /alter\s+table\s+public\.return_requests\s+enable\s+row\s+level\s+security/i);
    assert.match(migration0004, /return_requests_service_role_only/i);
    assert.match(migration0004, /revoke\s+all\s+on\s+function\s+public\.complete_return_request_with_stock_adjust/i);
    assert.match(migration0004, /clothes_color_variants_array_chk/i);
    assert.match(migration0004, /add\s+column\s+if\s+not\s+exists\s+variant_stock\s+jsonb/i);
    assert.match(pgTapText, /reserve_stock_and_insert_order/i);
    assert.match(pgTapText, /EXCLUSIVE_ALLOCATION_EXHAUSTED/i);
    assert.match(pgTapText, /restore_stock_and_cancel_order/i);
    assert.match(pgTapText, /pgtap-idem-multi-size-fail/i);
    assert.match(pgTapText, /pgtap-idem-tx-rollback/i);

    // Ensure updates to product_stock and exclusive_waitlist inside reserve_stock_and_insert_order happen after Phase 1 validation
    for (const sqlSource of [schemaText, migration0003]) {
      const fnStart = sqlSource.indexOf('create or replace function public.reserve_stock_and_insert_order(');
      const fnEnd = sqlSource.indexOf('$$;', fnStart);
      const fnBody = sqlSource.slice(fnStart, fnEnd);
      const validateLoopIdx = fnBody.indexOf('for v_line in');
      const plannedApplyIdx = fnBody.indexOf('for v_plan in');
      const stockUpdateIdx = fnBody.indexOf('update public.product_stock');
      const waitlistUpdateIdx = fnBody.indexOf('update public.exclusive_waitlist');
      assert.ok(validateLoopIdx > 0 && plannedApplyIdx > validateLoopIdx);
      assert.ok(stockUpdateIdx > plannedApplyIdx, 'product_stock updates must occur only after all lines are validated');
      assert.ok(waitlistUpdateIdx > plannedApplyIdx, 'exclusive_waitlist updates must occur only after all stock validations pass');
    }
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

describe('Server RBAC middleware hierarchy, local JWKS verification & strict revocation split (#12)', () => {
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

  it('verifies ES256 Supabase JWTs locally via cached JWKS and splits local vs strict revocation middleware', async () => {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', {
      namedCurve: 'prime256v1',
    });
    const publicJwk = publicKey.export({ format: 'jwk' }) as Record<string, unknown>;
    const kid = 'test-es256-kid';
    let jwksFetches = 0;

    const jwksServer = http.createServer((req, res) => {
      if (req.url === '/auth/v1/.well-known/jwks.json') {
        jwksFetches += 1;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            keys: [{ ...publicJwk, kid, alg: 'ES256', use: 'sig' }],
          })
        );
        return;
      }
      res.writeHead(404);
      res.end();
    });

    await new Promise<void>((resolve) => jwksServer.listen(0, '127.0.0.1', () => resolve()));
    const addr = jwksServer.address();
    assert.ok(addr && typeof addr === 'object');
    const mockUrl = `http://127.0.0.1:${addr.port}`;

    const prevSupabaseUrl = process.env.SUPABASE_URL;
    const prevViteSupabaseUrl = process.env.VITE_SUPABASE_URL;
    process.env.SUPABASE_URL = mockUrl;
    process.env.VITE_SUPABASE_URL = mockUrl;
    resetServerEnvCacheForTests();
    resetJwksCacheForTests();
    resetSupabaseAdminClientForTests();

    try {
      const nowSec = Math.floor(Date.now() / 1000);
      const validShopperToken = signEs256Jwt(
        {
          sub: 'uid-jwks-shopper',
          email: 'shopper.jwks@bernos.test',
          iss: `${mockUrl}/auth/v1`,
          exp: nowSec + 3600,
          amr: [{ method: 'password' }],
          user_metadata: { email_verified: true },
        },
        privateKey,
        kid
      );

      // Token with no verified authentication signal (only client user_metadata spoofed)
      const spoofedUnverifiedToken = signEs256Jwt(
        {
          sub: 'uid-jwks-spoof',
          email: 'spoof@bernos.test',
          iss: `${mockUrl}/auth/v1`,
          exp: nowSec + 3600,
          amr: [],
          user_metadata: { email_verified: true },
        },
        privateKey,
        kid
      );

      const claims1 = await verifySupabaseAccessTokenLocal(validShopperToken);
      const claims2 = await verifySupabaseAccessTokenLocal(validShopperToken);
      assert.equal(claims1.uid, 'uid-jwks-shopper');
      assert.equal(claims1.email_verified, true);
      assert.equal(claims2.email, 'shopper.jwks@bernos.test');
      assert.equal(jwksFetches, 1, 'JWKS keyset should be cached after initial fetch');

      const spoofClaims = await verifySupabaseAccessTokenLocal(spoofedUnverifiedToken);
      assert.equal(spoofClaims.email_verified, false);

      // Wrong issuer must fail
      const wrongIssToken = signEs256Jwt(
        {
          sub: 'uid-bad-iss',
          email: 'bad@bernos.test',
          iss: 'https://evil.example/auth/v1',
          exp: nowSec + 3600,
          amr: [{ method: 'password' }],
        },
        privateKey,
        kid
      );
      await assert.rejects(() => verifySupabaseAccessTokenLocal(wrongIssToken), /INVALID_SUPABASE_ISSUER/);

      // Middleware split check: local verifies storefront requests without hitting live revocation,
      // while strict runs live revocation checks on admin/team/waitlist/account routes.
      let strictCalls = 0;
      const splitAuth = createAuthMiddleware({
        rootAdminEmail: 'root.ops@bernos.test',
        verifyTokenStrict: async () => {
          strictCalls += 1;
          return {
            uid: 'uid-jwks-admin',
            email: 'root.ops@bernos.test',
            email_verified: true,
          };
        },
      });

      const storefrontReq = await runMiddleware(
        splitAuth.attachOptionalAuth,
        `Bearer ${validShopperToken}`
      );
      assert.equal(storefrontReq.calledNext, true);
      assert.equal(storefrontReq.req.caller?.uid, 'uid-jwks-shopper');
      assert.equal(strictCalls, 0);

      const adminReq = await runMiddleware(
        splitAuth.requireAdminAuth,
        `Bearer ${validShopperToken}`
      );
      assert.equal(adminReq.calledNext, true);
      assert.equal(strictCalls, 1);
    } finally {
      if (prevSupabaseUrl === undefined) delete process.env.SUPABASE_URL;
      else process.env.SUPABASE_URL = prevSupabaseUrl;
      if (prevViteSupabaseUrl === undefined) delete process.env.VITE_SUPABASE_URL;
      else process.env.VITE_SUPABASE_URL = prevViteSupabaseUrl;
      resetServerEnvCacheForTests();
      resetJwksCacheForTests();
      resetSupabaseAdminClientForTests();
      jwksServer.closeAllConnections?.();
      await new Promise<void>((resolve) => jwksServer.close(() => resolve()));
    }
  });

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
