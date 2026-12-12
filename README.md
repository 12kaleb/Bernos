# Bernos Storefront

Editorial streetwear e-commerce storefront and studio operations platform for **Bernos** ("Not Made To Fit In"), built with React, Vite, Tailwind CSS, Express (`server.ts`), Firebase Auth/Firestore, PayPal Braintree, Chapa (ETB), and Mapbox delivery routing.

## Architecture Overview

- **Frontend (`src/`)**: React 19 + TypeScript SPA featuring interactive garment drop views, a 3-slot Fit Builder (`OUTERWEAR` / `TOPS` / `BOTTOMS`), Cart Drawer with Braintree Drop-in and Chapa ETH checkout, Order Tracking lookup, Account/QR passes, URL-routed product modals (`/product/:id`), and role-tiered Studio Workspace (`AdminClothModal` + modular `AdminCatalogTab`, `AdminRecordsTab`, `AdminWaitlistTab`, `AdminTeamTab`, `AdminDispatchTab`, `AdminShopLocationsTab`, `AdminStyledFitsTab`).
- **Backend (`server.ts` & `server/`)**: Modular Express API (`routes/`, `middleware/auth.ts`, `middleware/security.ts`, `services/`) with authoritative server-side pricing (`shared/money.ts`), integer cents storage, rate-limited endpoints, magic-byte upload verification, Helmet security headers, and Braintree void/refund + inventory restock on cancellation.
- **Shared Domain (`shared/`)**: Shared money conversion/formatting helpers (`shared/money.ts`) and TypeScript types (`shared/types.ts`).
- **Security (`firestore.rules`, `firebase-blueprint.json`, `security_spec.md`)**: Strict default-deny Firestore security rules using `/admins/{uid}` (`ROOT_ADMIN`), branch-scoped `teamMembers` (`ADMIN` / `TEAM`), `email_verified == true` enforcement, schema validation (`hasAll`/`hasOnly`/`affectedKeys`), and atomic stock/order/like/rollup integrity.

## Prerequisites

- **Node.js**: v22+
- **Java JDK 17+**: Required only when running local Firebase Firestore Emulator rules tests (`firestore.rules.test.ts`).

## Setup & Local Development

1. Install dependencies:
   ```bash
   npm install
   ```
2. Configure environment variables:
   Copy `.env.example` to `.env` (never commit `.env`) and populate the required values.
3. Run the unified Vite + Express development server on port `3000`:
   ```bash
   npm run dev
   ```
4. Build and run production server:
   ```bash
   npm run build
   npm start
   ```

## Environment Variables

See `.env.example` for the complete list:

| Variable | Scope | Purpose |
| --- | --- | --- |
| `PORT` | Server | HTTP port (`3000` default) |
| `APP_URL` | Server | Canonical public URL for redirects, Chapa callbacks, and invite links |
| `ROOT_ADMIN_EMAIL` | Server | Primary Root Admin email (fallback if custom claim `role: 'ROOT_ADMIN'` is not set on token) |
| `VITE_ROOT_ADMIN_EMAIL` | Client | Optional public UI badge hint matching the primary Root Admin |
| `ALLOWED_CORS_ORIGINS` | Server | Comma-separated allowed browser origins for CORS |
| `BRAINTREE_ENVIRONMENT` | Server | `sandbox` or `production` |
| `BRAINTREE_MERCHANT_ID`, `BRAINTREE_PUBLIC_KEY`, `BRAINTREE_PRIVATE_KEY` | Server | PayPal Braintree credentials |
| `CHAPA_SECRET_KEY`, `CHAPA_WEBHOOK_SECRET` | Server | Chapa Ethiopian payment credentials |
| `USD_TO_ETB_RATE` | Server | Display & settlement USD -> ETB rate (`130` default) |
| `RESEND_API_KEY`, `EMAIL_FROM` | Server | Transactional email dispatch for invites & receipts |
| `VITE_MAPBOX_ACCESS_TOKEN` | Client | Public Mapbox token (`pk.*`) for delivery map & route distance |
| `VITE_FIREBASE_RECAPTCHA_SITE_KEY` | Client | Optional reCAPTCHA v3 key for Firebase App Check |
| `SENTRY_DSN` | Server | Optional structured error reporting endpoint |

## Scripts

- `npm run dev` — Start Express + Vite dev server (`http://localhost:3000`)
- `npm start` — Run Express production server via `tsx server.ts`
- `npm run build` — Build frontend bundle into `dist/`
- `npm run lint` — TypeScript check (`tsc --noEmit`) + ESLint (`eslint .`, including `@firebase/eslint-plugin-security-rules`)
- `npm test` — Run unit & policy test suites (`server/*.test.ts`, `src/utils/*.test.ts`)
- `npm run test:e2e` — Run Playwright headless browser storefront E2E checks against `http://localhost:3000`
- `npm run images:optimize` — Regenerate responsive WebP variants under `public/images/opt/` and `src/data/imageManifest.json`

## Firestore Rules & Emulator Testing

Deploy updated security rules with Firebase CLI (or project deployment tooling):
```bash
firebase deploy --only firestore:rules
```
Run the "Dirty Dozen" Firestore Emulator rules test suite (requires Java 17+):
```bash
firebase emulators:exec --only firestore "npx tsx --test firestore.rules.test.ts"
```
Offline static policy & RBAC verification is included in `npm test` via `server/firestoreRulesPolicy.test.ts`.
