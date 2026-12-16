# Security Summary

Remediated **11 of 13 findings** (**#1–#6, #9–#13**) across checkout idempotency, payment recovery/reconciliation, delivery handoff state enforcement, authentication handling, waitlist eligibility, account erasure, CSP/origin hardening, and shared backend/frontend separation.

## Status of Findings

### Fixed
- **#1 — Delivery Handoff State Machine & Verification Code (`backend/routes/orders.ts`, `frontend/src/components/AdminDispatchTab.tsx`)**:
  - `POST /api/admin/driver-dispatch/:orderId/handoff` now requires a non-empty matching `verificationCode`, rejects `PICKUP`, `CANCELLED`, and `COMPLETED` orders (`409`), enforces `OUT_FOR_DELIVERY` via `canTransitionOrderStatus` (`400 INVALID_HANDOFF_STAGE`), blocks unpaid online orders (`409 ONLINE_PAYMENT_UNSETTLED`), and marks COD orders `PAID` + `COMPLETED` on delivery handoff.
  - Added a `MARK OUT FOR DELIVERY` workflow button in `AdminDispatchTab.tsx` and disabled `SETTLE HANDOFF` until the order reaches `OUT_FOR_DELIVERY`.
- **#2 & #10 — Braintree Exception Recovery & Error Redaction (`backend/routes/payments.ts`, `backend/payments.ts`, `backend/services/reconciliation.ts`)**:
  - Gateway exceptions or timeouts no longer cancel/restock an order that may already be captured. Orders remain `PENDING_BRAINTREE` with `PENDING_GATEWAY` idempotency state, recover via `findBraintreeTransactionByOrderNumber` (`gateway.transaction.search` on `orderId`) on retries or background reconciliation, and return a generic `502 BRAINTREE_GATEWAY_ERROR` message without exposing internal `err.message` details.
- **#3 — Required Idempotency Keys & Synchronous Pre-Await Lock (`backend/routes/orders.ts`, `backend/routes/payments.ts`, `backend/services/orderRules.ts`, `backend/store.ts`)**:
  - `POST /api/orders`, `POST /api/payments/braintree/checkout`, and `POST /api/payments/chapa/initialize` require an `Idempotency-Key` header (`400 IDEMPOTENCY_KEY_REQUIRED`) and write an `IN_PROGRESS` lock synchronously before `await resolveExtraCatalogProducts`, blocking concurrent duplicates with `409 CHECKOUT_IN_PROGRESS`.
- **#4 — Unpaid Order Expiry & Declined Transaction Restocking (`backend/services/reconciliation.ts`, `backend/server.ts`)**:
  - Added a 45-minute unpaid checkout expiry (`UNPAID_ORDER_EXPIRY_MS`) and startup + 5-minute periodic reconciliation schedule (`runPaymentReconciliation`). Orders declined by Braintree (`voided`, `processor_declined`, `gateway_rejected`) or unpaid after 45 minutes are cancelled, restocked atomically, and marked `FAILED` in idempotency records.
- **#5 — Unified Cancellation & Refund Lifecycle (`backend/services/orderRules.ts`, `backend/routes/orders.ts`, `backend/routes/payments.ts`)**:
  - Routed both `POST /api/orders/:id/cancel` and `PATCH /api/admin/orders/:id/status` (`CANCELLED`) through `cancelAndRefundOrder`, ensuring admin cancellations also void/refund Braintree transactions and restock inventory.
  - Restricted customer self-cancellation to pre-dispatch stages (`AWAITING_STAFF_CONFIRMATION`, `CONFIRMED`, `PROCESSING`).
  - Prevented late settled webhooks from reverting `CANCELLED`/`REFUNDED` orders to `PAID`, and cancelled + restocked active orders when disputes or settlement declines arrive.
- **#6 — Reject Invalid / Expired Auth Tokens (`backend/middleware/auth.ts`)**:
  - `attachOptionalAuth` now returns `401 INVALID_AUTH_TOKEN` whenever a malformed, invalid, or expired `Authorization` header is supplied rather than falling back to guest checkout.
- **#9 — VIP Waitlist Eligibility Enforcement (`backend/routes/waitlist.ts`, `frontend/src/utils/exclusiveWaitlist.ts`, `frontend/src/hooks/useStorefrontSync.ts`)**:
  - Customer VIP waitlist eligibility and leaderboards now count exclusively orders where `status === 'COMPLETED' && paymentStatus === 'PAID'`.
- **#11 — Security Headers, Trusted Origin & Redacted Idempotent Responses (`backend/middleware/security.ts`, `backend/services/utils.ts`, `backend/config/env.ts`, `backend/services/orderRules.ts`, `frontend/src/components/cart/CartReceiptView.tsx`)**:
  - Enabled Helmet `contentSecurityPolicy` with explicit directives and `frameAncestors`, plus `X-Frame-Options: SAMEORIGIN` in production.
  - Hardened `resolvePublicOrigin` to trust only `APP_URL`, configured CORS origins, or explicit `localhost`/`127.0.0.1` instead of arbitrary `Host`/`X-Forwarded-Host` headers.
  - Duplicate-key `409` responses require caller ownership (`canCallerViewIdempotentOrder`) and strip `verificationCode`, PII, and gateway transaction IDs via `buildRedactedIdempotentOrderView`.
  - **Architectural Boundary**: Current JSON state (`backend/store.ts`) and in-memory `express-rate-limit` counters assume a single Node instance; multi-instance horizontal scaling requires backing stores (e.g., Redis/database persistence) and external job scheduling for reconciliation.
- **#12 — Account Deletion Guard & Full Erasure (`backend/routes/account.ts`, `frontend/src/utils/firebaseTeamStats.ts`, `frontend/src/components/AccountAuthModal.tsx`, `frontend/src/utils/backendApi.ts`)**:
  - `DELETE /api/account/me` rejects `409 ACTIVE_ORDERS_PRESENT` if the caller has active non-finalized orders, scrubs only `COMPLETED`/`CANCELLED` orders, removes `state.waitlist` entries, and repairs `deleteAllUserFirestoreData` in `firebaseTeamStats.ts` so client `writeBatch` deletion succeeds without touching rules-protected `customerStats` / `exclusiveWaitlist` documents.
- **#13 — Clean Shared Module Boundary (`shared/catalog.ts`, `shared/shops.ts`, `backend/*`, `frontend/*`)**:
  - Extracted shared catalog and shop types/constants into `/shared/`, removed all `../frontend` imports from `/backend/` and `/shared/`, and removed dead client-side order mutation helpers from `firebaseTeamStats.ts`.

### Needs Follow-Up (Gated Pending Firebase Project Ownership / IAM Confirmation)
- **#7 — Unify Team Roster via Custom Claims & Server Firestore Writes**: Deferred because calling `setCustomUserClaims()` and writing Firestore team documents from the backend Admin SDK requires `roles/firebaseauth.admin` / `roles/datastore.user` on target Firebase project `festive-will-0s7sz`.
- **#8 — Token Revocation Checks (`verifyIdToken(token, true)`)**: Deferred because `checkRevoked: true` requires `roles/firebaseauth.viewer` / Auth metadata read access on project `festive-will-0s7sz`.

---

## PoC Verification

- **Unit & Integration Test Suite (`npm test`)**:
  - Executed `tsx --test backend/store.test.ts backend/firestoreRulesPolicy.test.ts frontend/src/utils/*.test.ts frontend/src/components/*.test.tsx`
  - Result: **146/146 tests passed** across **7 suites** (`0` failures), including regression coverage for Findings **#1–#6, #9, #11, #12**, plus `attachOptionalAuth` 401 checks and `exclusiveWaitlist` `COMPLETED + PAID` enforcement.
- **Static Typecheck, Lint & Production Build (`npm run lint && npm run build`)**:
  - `tsc --noEmit && eslint .` passed with `0` errors.
  - `vite build` succeeded cleanly.
- **Boundary & IAM Invariant Checks**:
  - `grep -rnE "\.\./frontend" backend/ shared/` returned zero matches (`ZERO_FRONTEND_IMPORTS`).
  - `grep -rnE "setCustomUserClaims|verifyIdToken\([^)]*,\s*true\)" backend/` returned zero matches.
  - `firebase.json` points directly to `backend/firestore.rules`.
- **Dependency Audit (`bun audit`)**:
  - Ran `bun audit`; no direct application-package vulnerabilities surfaced in first-party app dependencies (remaining advisories are transitive upstream Firebase/ESLint subdependencies `@grpc/grpc-js`, `websocket-driver`, `minimatch`).
- **Live Browser End-to-End & Visual Verification (`npm run test:e2e` + `playwright-cli`)**:
  - `node e2e/storefront.e2e.mjs` passed against restarted `http://localhost:3000` (hero rendering, WebP responsive assets, currency switcher, `/product/signature-hoodie` add-to-bag, track order dialog, desktop `1440x900` & mobile `390x844` overflow checks, zero page/console errors).
  - Headless Chromium capture at `1440x900` verified clean layout rendering and **0 console errors / 0 CSP violations**.
