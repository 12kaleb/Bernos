# Security Summary

Remediated all **13 PostgreSQL RLS, backend, and client security findings** alongside stock deduplication cleanup across authentication verification, branch isolation, normalized PostgreSQL storage and atomic checkout RPCs, team claim synchronization and session revocation, VIP exclusive SKU enforcement, review immutability, public stats filtering, catalog constraints, CI RLS verification, database indexing, hybrid JWKS token verification, and in-memory browser session storage + hardened CSP.

## Status of Findings

### Fixed
- **#1 — Authoritative Verified-User Check (`supabase/migrations/202612170001_hardened_storefront_schema.sql`, `backend/middleware/auth.ts`, `backend/services/supabase.ts`, `README.md`)**:
  - Replaced unverified JWT / `user_metadata` trust in `public.is_bernos_verified_user()` with a `SECURITY DEFINER` query checking `auth.users.email_confirmed_at` / `auth.users.phone_confirmed_at`, aligned server `phone_verified` enforcement, and documented enabling **Confirm email** in Supabase Auth settings.
- **#2 — Branch & Direct Client Read Isolation (`supabase/migrations/202612170001_hardened_storefront_schema.sql`)**:
  - Restricted direct client `SELECT` on `public.orders` and `public.exclusive_waitlist` strictly to the owning buyer (`auth.uid()`), removing blanket `is_bernos_admin()` reads. Added `public.bernos_caller_branch_id()` scoping on `public.team_members` so Branch Admins only view same-branch staff while Express APIs serve scoped admin data.
- **#3 — Normalized PostgreSQL Tables & Atomic Checkout RPCs (`supabase/migrations/202612170001_hardened_storefront_schema.sql`, `backend/services/supabaseStore.ts`, `backend/store.ts`, `backend/routes/orders.ts`, `backend/routes/payments.ts`, `backend/services/orderRules.ts`)**:
  - Retired the single-row JSON document `public.app_state` (eliminating 500-order caps, last-writer-wins races, and `console.warn` swallowing).
  - Normalized `orders`, `product_stock`, `idempotency_keys`, `audit_logs`, `team_members`, `team_invites`, `exclusive_waitlist`, `lookbook_frames`, `shop_locations`, and `store_settings`, executing checkout stock reservation + order insertion + audit logging atomically in `public.reserve_stock_and_insert_order` and cancellation restock in `public.restore_stock_and_cancel_order` with explicit error propagation (`503 DATABASE_TX_UNAVAILABLE` / `409 INSUFFICIENT_STOCK`).
- **#4 — Fail-Closed Claim Sync & Session Revocation (`backend/routes/team.ts`, `backend/services/supabase.ts`, `supabase/migrations/202612170001_hardened_storefront_schema.sql`)**:
  - Made team add/update/pause/remove and invite acceptance `await syncSupabaseTeamClaims(...)` with retry, aborting with `502 AUTH_CLAIM_SYNC_FAILED` on upstream error without mutating roster state, and invoking `public.revoke_user_sessions` on role/branch changes, pauses, and removals.
- **#5 — Indexed Profile Lookup Instead of User List Pagination (`backend/services/supabase.ts`)**:
  - Replaced capped `auth.admin.listUsers` scanning in `findSupabaseUserByEmail` with an indexed case-insensitive lookup on `public.profiles(email)` followed by `auth.admin.getUserById`, backed by an `auth.users` sync trigger and backfill.
- **#6 — Server-Side Exclusive Drop Access Enforcement (`backend/services/exclusive.ts`, `backend/routes/orders.ts`, `backend/routes/payments.ts`)**:
  - Extracted `computeCallerTopCustomerMetrics`, `findExclusiveProductsInOrder`, and `checkExclusiveOrderAccess`, rejecting unauthorized checkout attempts on `isExclusive` garments with `403 EXCLUSIVE_ACCESS_REQUIRED` before stock reservation or Braintree charges.
- **#7 — Server-Derived Review Author & Immutable Fields (`supabase/migrations/202612170001_hardened_storefront_schema.sql`, `frontend/src/utils/supabaseReviews.ts`)**:
  - Added trigger `trg_product_reviews_integrity` on `public.product_reviews` deriving `user_name` from `public.profiles` (stripping staff impersonation strings) and preserving `id`, `product_id`, `user_id`, `user_name`, and `created_at` on `UPDATE`.
- **#8 — Restricted `product_stats` & Public View + Stock Cleanup (`supabase/migrations/202612170001_hardened_storefront_schema.sql`, `frontend/src/utils/supabaseTeamStats.ts`, `frontend/src/hooks/useStorefrontSync.ts`, `frontend/src/utils/adminOperations.ts`)**:
  - Restricted `public.product_stats` `SELECT` to `is_bernos_admin()`, created view `public.product_public_stats` exposing only `product_id`, `likes_count`, and `updated_at`, added `public.clothes(id)` foreign keys on `product_likes` and `product_stats`, and removed duplicated `stock_override` / `size_stock` from `product_stats`.
- **#9 — Catalog Size Constraints & `price_cents` (`supabase/migrations/202612170001_hardened_storefront_schema.sql`, `frontend/src/utils/supabaseCatalog.ts`, `backend/services/supabaseStore.ts`)**:
  - Added `CHECK` constraints (`gallery_images <= 3`, `craft_details <= 6`, `sizes 1..8`, bounded field lengths) and replaced `price text` with integer `price_cents` across SQL and TypeScript mappers.
- **#10 — Idempotent Migrations & Automated RLS Test Coverage (`supabase/migrations/202612170001_hardened_storefront_schema.sql`, `supabase/tests/rls_security.test.sql`, `backend/supabasePolicy.test.ts`, `.github/workflows/ci.yml`)**:
  - Moved schema to idempotent `supabase/migrations/` with `drop policy if exists`, added `pgTAP` RLS assertions in `supabase/tests/rls_security.test.sql`, multi-token integration tests in `backend/store.test.ts`, and a dedicated CI job.
- **#11 — Foreign/Filter Indexes (`supabase/migrations/202612170001_hardened_storefront_schema.sql`)**:
  - Added indexes on `orders(buyer_uid)`, `orders(branch_id)`, `orders(created_at_ms desc)`, `product_reviews(product_id)`, `product_likes(product_id)`, `saved_fits(owner_id)`, `profiles(lower(email))`, and `audit_logs(branch_id, created_at_ms desc)`.
- **#12 — Hybrid JWKS Local JWT Verification & Live Admin Revocation (`backend/services/supabase.ts`, `backend/middleware/auth.ts`, `backend/config/env.ts`)**:
  - Implemented cached JWKS (`ES256`/`ES384`/`RS256`/`EdDSA`) + optional `HS256` local JWT verification for public/storefront routes (`attachOptionalAuth`, `requireVerifiedAuth`), while preserving live `auth.getUser(token)` checks on privileged admin/team/waitlist/account routes (`requireTeamAuth`, `requireAdminAuth`, `requireRootAdminAuth`, `requireStrictVerifiedAuth`).
- **#13 — In-Memory Auth Sessions & Hardened CSP (`frontend/src/supabase.ts`, `backend/middleware/security.ts`)**:
  - Disabled `persistSession` in the browser client, switched auth tokens to an in-memory storage adapter that purges legacy `sb-*-auth-token*` Web Storage entries, removed `'unsafe-eval'` from `script-src`, and added `script-src-attr 'none'` and `form-action 'self'`.

---

## PoC Verification

- **Unit, RLS Policy & Integration Tests (`npm test`)**:
  - Verified all test suites (`backend/store.test.ts`, `backend/supabasePolicy.test.ts`, `frontend/src/utils/*.test.ts`, `frontend/src/components/*.test.tsx`), including local ES256 JWKS verification, strict live-check route splitting, exclusive SKU rejection (`403 EXCLUSIVE_ACCESS_REQUIRED`), team claim sync failure fail-closed (`502 AUTH_CLAIM_SYNC_FAILED`), `profiles` email lookups, atomic RPC checkout error handling (`503 DATABASE_TX_UNAVAILABLE`), and hardened CSP response headers.
- **Static Typecheck, Lint & Production Build (`npm run lint && npm run build`)**:
  - `tsc --noEmit && eslint .` and `vite build` pass with `0` errors.
- **Dependency Audit (`bun audit`)**:
  - Checked project packages cleanly with `bun audit`.
- **Live Browser & E2E Verification (`npm run test:e2e` + headless Chromium)**:
  - Verified rendered UI at `http://localhost:3000`, CSP enforcement, zero `sb-*` auth keys in `localStorage`, and `0` console/page errors.
