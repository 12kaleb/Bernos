# Bernos

Editorial streetwear e-commerce storefront and multi-branch studio operations platform (**"Not Made To Fit In"**). Built with React 19, Vite, Tailwind CSS, Express, Supabase (Auth, PostgreSQL with Row-Level Security, Realtime), PayPal Braintree, Mapbox, Resend, and Sentry.

---

## Features

### Storefront
- **Editorial Drop & Archive**: Interactive Drop 001 rotation, Best Sellers, Archive search/sort/category/size filtering (letter and waist sizes), and URL-routed product detail modals (`/product/:id`).
- **Color Variants & Per-Size Stock**: Clickable color swatches with per-variant images and stock counts across Drop cards, Best Sellers, product modals, bag items, and orders.
- **3-Slot Fit Builder & Lookbook**: House-styled outfits (`OUTERWEAR` / `TOPS` / `BOTTOMS`) with bundle discounts, interactive model preview, and shop-the-look frames.
- **Checkout & Fulfillment**: Cart Drawer with promo codes, studio pickup (prepaid via PayPal Braintree) or local delivery (Mapbox pin picker, live route distance, pay-on-arrival fee), and idempotent server-authoritative order creation.
- **Post-Purchase**: Order tracking with verification code, QR pickup/handoff passes, account order history, saved wishlist drawer, back-in-stock alerts per product and size, and self-serve return/exchange requests.
- **VIP Exclusive Drops**: Invite-gated waitlist for qualifying buyers with server-enforced unit allocations and expiry checks.

### Admin Studio
- **Role-Tiered Access**: Root Admin, Branch Admin, and Team roles with server-verified permissions and branch-scoped data isolation.
- **Catalog & Color Variant Studio**: Create/edit garments, pricing, gallery images (up to 4 total), and up to 8 color variants (hex swatch picker, image URL/upload, per-size stock) with live card preview and bulk price/stock updates.
- **Revenue & Inventory Analytics**: 7D / 30D / 90D KPIs (revenue, AOV, active/cancelled orders, returns), daily revenue trend charts, branch breakdown, top sizes/colors, and low-stock velocity alerts.
- **Fulfillment & Operations**: Order status workflow with automated shopper emails, QR order verification, driver dispatch handoff queue, promo code management, restock demand alerts, return/exchange processing (atomic restock or size swap), CSV exports, and audit logs.
- **Store & Team Management**: Multi-branch pickup locations, lookbook editor, styled fits editor, and email-verified team invitations.

---

## Project Structure

```text
.
├── backend/              # Express API (runs via tsx backend/server.ts)
│   ├── config/           # Zod environment validation
│   ├── middleware/       # Auth/RBAC (JWKS + live revocation), CORS, Helmet, rate limits, logging
│   ├── routes/           # REST endpoints (catalog, orders, commerce, payments, team, uploads, etc.)
│   ├── services/         # Supabase store, analytics, email, stock, reconciliation, Sentry
│   └── server.ts         # App entry point (serves SPA if dist/ exists, else API-only mode)
├── frontend/             # React 19 + Vite + Tailwind CSS SPA
│   ├── public/           # Static imagery, fonts, robots.txt, sitemap.xml
│   └── src/
│       ├── components/   # Storefront sections, drawers, modals, and admin/ tabs
│       ├── data/         # Base catalog, shops, image manifest
│       ├── hooks/        # Storefront state, checkout, auth, realtime hooks
│       └── utils/        # API client (VITE_API_BASE_URL aware), catalog/admin helpers, tests
├── shared/               # Shared TypeScript types, money cents helpers, catalog/shop utilities
├── supabase/
│   ├── migrations/       # Ordered PostgreSQL migrations (schema, RLS, atomic RPCs)
│   ├── tests/            # pgTAP RLS & RPC security test suite (48 assertions)
│   ├── config.toml       # Local Supabase CLI config
│   └── schema.sql        # Consolidated schema reference
├── e2e/                  # Playwright end-to-end storefront tests
├── scripts/              # Asset optimization utilities
├── render.yaml           # Render Blueprint for the Express backend
├── vercel.json           # Vercel config for the Vite frontend
└── .env.example          # Environment variable reference
```

> **Note:** Both Render and Vercel must build from the **repository root** (leave **Root Directory** blank on both platforms) because `backend/` and `frontend/` share `shared/` and the root `package.json`.

---

## Tech Stack

- **Frontend**: React 19, TypeScript, Vite 8, Tailwind CSS 4, Motion, Recharts, Lucide React, Mapbox GL, Braintree Web Drop-in, jsQR, QRCode, Sentry React
- **Backend**: Node.js 22+, Express 4, TypeScript (`tsx`), Zod, Helmet, CORS, `express-rate-limit`, Braintree SDK, Supabase JS, Sentry Node
- **Database & Auth**: Supabase PostgreSQL with Row-Level Security (RLS), `pgTAP` security tests, Supabase Auth (JWKS + `auth.getUser` revocation checks)
- **Email**: Resend API (team invites, order lifecycle updates, restock alerts, return/exchange status updates)

---

## Database Setup (Supabase)

1. Create a Supabase project.
2. Apply all 5 migrations in order using **Supabase CLI** (`supabase db push`) or by running each file in the **SQL Editor**:
   1. `supabase/migrations/202612170001_hardened_storefront_schema.sql`
   2. `supabase/migrations/202612170002_api_catalog_drop_allocation_staff_reviews.sql`
   3. `supabase/migrations/202612180001_atomic_two_phase_order_reservation.sql`
   4. `supabase/migrations/202612190001_promos_and_restock_alerts.sql`
   5. `supabase/migrations/202612200001_return_requests_and_color_variants.sql`
3. In **Authentication → Providers → Email**, enable **Confirm email** so verified-user checks align with backend and RLS rules.
4. Run the database security suite when using local Supabase CLI:
   ```bash
   supabase db reset
   supabase test db
   ```

### JWT Configuration (`SUPABASE_JWT_SECRET`)
- **Modern JWT Signing Keys (`ES256`, `ES384`, `RS256`, `EdDSA`)**: Leave `SUPABASE_JWT_SECRET` **blank** — the backend automatically fetches and caches public keys from `<SUPABASE_URL>/auth/v1/.well-known/jwks.json`.
- **Legacy `HS256` tokens**: Set `SUPABASE_JWT_SECRET` to your project's **Legacy JWT Secret** (never paste a private signing key).

---

## Environment Variables

Copy `.env.example` to `.env` for local development. Never commit `.env` or expose private keys with a `VITE_` prefix.

### Backend (Render / server `.env`)

| Variable | Required | Purpose |
| --- | --- | --- |
| `NODE_ENV` | Prod | Set to `production` on Render |
| `NODE_VERSION` | Render | Set to `22` |
| `PORT` | Optional | HTTP port (defaults to `3000`; Render injects automatically) |
| `APP_URL` | Yes (prod) | Public frontend URL (e.g. `https://your-app.vercel.app`) for email links and CORS |
| `ALLOWED_CORS_ORIGINS` | Yes (prod) | Comma-separated allowed browser origins (no trailing slashes) |
| `ROOT_ADMIN_EMAIL` | Yes | Verified email of the primary Root Admin |
| `SUPABASE_URL` | Yes (prod) | Supabase project URL |
| `SUPABASE_ANON_KEY` | Yes (prod) | Supabase anon public key |
| `SUPABASE_SERVICE_ROLE_KEY` | Yes (prod) | Supabase service-role key *(server only)* |
| `SUPABASE_JWT_SECRET` | Legacy only | Legacy `HS256` JWT Secret; leave blank for asymmetric JWKS keys |
| `BRAINTREE_ENVIRONMENT` | Optional | `sandbox` (default) or `production` |
| `BRAINTREE_MERCHANT_ID` | Optional | PayPal Braintree Merchant ID |
| `BRAINTREE_PUBLIC_KEY` | Optional | PayPal Braintree Public Key |
| `BRAINTREE_PRIVATE_KEY` | Optional | PayPal Braintree Private Key |
| `RESEND_API_KEY` | Optional | Resend API key for transactional emails |
| `EMAIL_FROM` | Optional | Verified sender address (e.g. `Bernos Studio <studio@yourdomain.com>`) |
| `SENTRY_DSN` | Optional | Sentry DSN for backend error monitoring |

### Frontend (Vercel / client `.env`)

| Variable | Required | Purpose |
| --- | --- | --- |
| `VITE_API_BASE_URL` | Split deploy | Render backend origin (e.g. `https://bernos-api.onrender.com`, no trailing slash). Leave blank for single-host local dev. |
| `VITE_SUPABASE_URL` | Yes | Supabase project URL |
| `VITE_SUPABASE_ANON_KEY` | Yes | Supabase anon public key |
| `VITE_ROOT_ADMIN_EMAIL` | Optional | Public UI hint matching `ROOT_ADMIN_EMAIL` |
| `VITE_MAPBOX_ACCESS_TOKEN` | Optional | Public Mapbox token (`pk.*`) for delivery maps & distance |
| `VITE_SENTRY_DSN` | Optional | Sentry DSN for browser error monitoring |

---

## Local Development

**Prerequisites**: Node.js `>= 22.0.0`

```bash
npm install
cp .env.example .env
npm run dev
```

- Runs unified Express + Vite on `http://localhost:3000`.
- When Supabase credentials are not set in development, the backend falls back to local JSON storage under `.data/bernos-backend.json`.
- In production (`NODE_ENV=production`), `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are strictly required (local fallback is disabled).

---

## Deployment: Render (Backend) + Vercel (Frontend)

### 1. Deploy Backend on Render (`render.yaml`)
1. Go to **Render → New → Blueprint** (or **New → Web Service**) and connect this GitHub repo.
2. Confirm these settings (leave **Root Directory** blank):
   - **Runtime**: Node
   - **Build Command**: `npm install --include=dev`
   - **Start Command**: `npm start`
   - **Health Check Path**: `/api/health`
3. Add the **Backend** environment variables from the table above.
4. Deploy and open `https://<your-render-service>.onrender.com/api/health` — confirm `"ok": true` and `"supabaseConfigured": true`.

> **Render notes**:
> - When `dist/` is not present, `backend/server.ts` automatically runs in API-only mode (returning JSON at `/` and `404` JSON on unknown non-API routes).
> - Free Render instances sleep after ~15 minutes of inactivity and use an ephemeral filesystem. Files uploaded via `/api/uploads` are stored in `.data/uploads`; use HTTPS image URLs on free plans or attach a persistent disk mounted at `.data` on paid plans.

### 2. Deploy Frontend on Vercel (`vercel.json`)
1. Go to **Vercel → Add New → Project** and import the same GitHub repo.
2. Confirm these settings (leave **Root Directory** blank):
   - **Framework Preset**: Vite
   - **Build Command**: `npm run build`
   - **Output Directory**: `dist`
3. Add the **Frontend** environment variables (`VITE_API_BASE_URL` set to your Render URL with no trailing slash).
4. Deploy and copy your Vercel URL (e.g. `https://your-app.vercel.app`).

### 3. Connect Domains & Verify
1. Set `APP_URL` and `ALLOWED_CORS_ORIGINS` on Render to your exact Vercel origin (comma-separated if adding a custom domain, no trailing slashes) and redeploy Render.
2. In **Supabase → Authentication → URL Configuration**, set **Site URL** to your Vercel URL and add `https://your-app.vercel.app/**` to **Redirect URLs**.
3. Open your Vercel site, sign in as the Root Admin, go to **Admin Studio → RECORDS & INVENTORY → ANALYTICS**, and confirm `/api/admin/analytics?days=30` returns `200 OK` from your Render URL.

---

## Troubleshooting

| Symptom | Likely Cause & Fix |
| --- | --- |
| Vercel: `No Output Directory named "dist" found` | **Root Directory** is set to `frontend`. Clear it (leave blank) so Vite builds from repo root into `dist/`. |
| Render fails looking for `package.json` or `shared/` | **Root Directory** is set to `backend`. Clear it (leave blank). |
| CORS error or `403` on API calls | Ensure your exact Vercel origin (no trailing slash) is in `APP_URL` and `ALLOWED_CORS_ORIGINS` on Render, then redeploy Render. |
| Frontend calls `your-app.vercel.app/api/...` (`404`) | `VITE_API_BASE_URL` is missing on Vercel (or was added after the build). Set it and redeploy Vercel. |
| `401 Unauthorized` on Admin routes | Verify `SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY` match the frontend project, and sign out/in again. |

---

## Security Architecture

- **Authoritative Server Logic**: Pricing, promo discounts, bundle math, stock checks, and exclusive drop allocations are computed and enforced server-side in integer cents (`shared/money.ts`).
- **Database Isolation**: All operational tables enforce PostgreSQL Row-Level Security (RLS) with service-role-only access on sensitive tables (`return_requests`, `promo_codes`, `restock_alerts`, `idempotency_keys`, `audit_logs`), and public stats are exposed through the restricted `product_public_stats` view.
- **Atomic Transactions**: Order reservation, cancellation restock, promo usage increments, restock alert claiming, and return/exchange stock adjustments execute via row-locked PostgreSQL RPCs (`security definer`, locked to `service_role`).
- **Auth & Input Hardening**: Hybrid JWT verification (cached JWKS + live `auth.getUser` revocation checks on privileged routes), strict CORS allowlisting, Helmet/Vercel security headers, rate-limited sensitive routes, magic-byte image upload validation, safe URL/hex/ID checks, and HTML-escaped email templates.

See [`backend/security_spec.md`](backend/security_spec.md) for full details.

---

## Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Start unified Express + Vite dev server (`http://localhost:3000`) |
| `npm start` | Start Express server (`tsx backend/server.ts`) |
| `npm run build` | Build frontend production bundle into `dist/` |
| `npm run preview` | Preview built frontend locally via Vite |
| `npm run lint` | Run TypeScript type check (`tsc --noEmit`) and ESLint (`eslint .`) |
| `npm test` | Run backend, policy, Sentry, and frontend unit test suites |
| `npm run test:e2e` | Run Playwright storefront E2E suite against `http://localhost:3000` |
| `npm run images:optimize` | Regenerate responsive WebP assets and `frontend/src/data/imageManifest.json` |
