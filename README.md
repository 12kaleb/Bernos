# Bernos Storefront

Editorial streetwear e-commerce storefront and studio operations platform for **Bernos** ("Not Made To Fit In"), built with React, Vite, Tailwind CSS, Express (`backend/server.ts`), Supabase (Auth, PostgreSQL + RLS, Realtime), PayPal Braintree, and Mapbox delivery routing.

## Architecture Overview

- **Frontend (`frontend/`)**: React 19 + TypeScript SPA featuring interactive garment drop views, a 3-slot Fit Builder (`OUTERWEAR` / `TOPS` / `BOTTOMS`), Cart Drawer with PayPal Braintree Drop-in checkout, Order Tracking lookup, Account/QR passes, URL-routed product modals (`/product/:id`), and role-tiered Studio Workspace (`AdminClothModal` + modular studio tabs).
- **Backend (`backend/`)**: Modular Express API (`routes/`, `middleware/auth.ts`, `middleware/security.ts`, `services/`) with authoritative server-side pricing (`shared/money.ts`), server-enforced VIP exclusive SKU checks, integer cents storage, rate-limited endpoints, magic-byte upload verification, strict Helmet CSP headers, cached JWKS verification for public routes plus live `auth.getUser` revocation checks on admin/team/sensitive routes, server-synced `app_metadata` team claims with `revoke_user_sessions`, and Braintree void/refund + transactional inventory restock on cancellation.
- **Shared Domain (`shared/`)**: Shared money conversion/formatting helpers (`shared/money.ts`), catalog helpers (`shared/catalog.ts`), and TypeScript types (`shared/types.ts`).
- **Database & Security (`supabase/migrations/202612170001_hardened_storefront_schema.sql`, `supabase/tests/rls_security.test.sql`, `backend/security_spec.md`)**: Normalized PostgreSQL tables with Row-Level Security (RLS), `pgTAP` RLS assertions, `is_bernos_verified_user()` checking `auth.users`, atomic `reserve_stock_and_insert_order` / `restore_stock_and_cancel_order` RPCs, `product_public_stats` public view vs admin-only `product_stats`, and `clothes.price_cents` + `CHECK` constraints.

## Prerequisites

- **Node.js**: v22+
- **Supabase Project** (optional for local preview): Needed for persistent Postgres storage, Google/Email/Phone Auth, and Realtime catalog sync. Without Supabase env vars set, the backend falls back cleanly to `.data/bernos-backend.json`.

## Setup & Local Development

1. Install dependencies:
   ```bash
   npm install
   ```
2. Provision Supabase tables, triggers, RPCs & RLS policies:
   Run the idempotent migration `supabase/migrations/202612170001_hardened_storefront_schema.sql` via `supabase db push` or in your Supabase Dashboard **SQL Editor**.
   In Supabase Dashboard **Authentication → Providers → Email**, ensure **Confirm email** is enabled so `email_confirmed_at` matches backend and RLS verification rules.
3. Configure environment variables:
   Copy `.env.example` to `.env` (never commit `.env`) and populate your Supabase, Braintree, and Mapbox credentials.
4. Run the unified Vite + Express development server on port `3000`:
   ```bash
   npm run dev
   ```
5. Build and run production server:
   ```bash
   npm run build
   npm start
   ```

## Environment Variables

See `.env.example` for the complete list:

| Variable | Scope | Purpose |
| --- | --- | --- |
| `PORT` | Server | HTTP port (`3000` default) |
| `APP_URL` | Server | Canonical public URL for redirects and invite links |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_ANON_KEY` | Server | Supabase Auth verification, `app_metadata` team claims, and Postgres state persistence |
| `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` | Client | Supabase browser client Auth, catalog reads, reviews, and Realtime subscriptions |
| `ROOT_ADMIN_EMAIL` | Server | Primary Root Admin email (fallback alongside `app_metadata.role = 'ROOT_ADMIN'`) |
| `VITE_ROOT_ADMIN_EMAIL` | Client | Optional public UI badge hint matching the primary Root Admin |
| `ALLOWED_CORS_ORIGINS` | Server | Comma-separated allowed browser origins for CORS |
| `BRAINTREE_ENVIRONMENT` | Server | `sandbox` or `production` |
| `BRAINTREE_MERCHANT_ID`, `BRAINTREE_PUBLIC_KEY`, `BRAINTREE_PRIVATE_KEY` | Server | PayPal Braintree credentials |
| `RESEND_API_KEY`, `EMAIL_FROM` | Server | Transactional email dispatch for invites & receipts |
| `VITE_MAPBOX_ACCESS_TOKEN` | Client | Public Mapbox token (`pk.*`) for delivery map & route distance |
| `SENTRY_DSN` | Server | Sentry Node.js DSN for Express backend monitoring (`@sentry/node`) |
| `VITE_SENTRY_DSN` | Client | Sentry React DSN for browser monitoring (`@sentry/react`) |

## Scripts

- `npm run dev` — Start Express + Vite dev server (`http://localhost:3000`)
- `npm start` — Run Express production server via `tsx backend/server.ts`
- `npm run build` — Build frontend bundle into `dist/`
- `npm run lint` — TypeScript check (`tsc --noEmit`) + ESLint (`eslint .`)
- `npm test` — Run unit & policy test suites (`backend/store.test.ts`, `backend/supabasePolicy.test.ts`, `frontend/src/**/*.test.ts*`)
- `npm run test:e2e` — Run Playwright headless browser storefront E2E checks against `http://localhost:3000`
- `npm run images:optimize` — Regenerate responsive WebP variants under `frontend/public/images/opt/` and `frontend/src/data/imageManifest.json`
