# NaySha EduCore — Phase 1.2.2 Independent Security Review

**Review Date:** 2026-12-17  
**Branch:** `feature/whatsapp-phase-1-remediation`  
**Primary Subject:** `NAYSHA_WHATSAPP_PHASE_1_2_1_TEST_COMPLETION_REPORT.md` (covering Phase 1.2 & Phase 1.2.1 remediation and test completion)  
**Scope:** Independent read-only review of code, test harness, route handlers, cryptography, ERP regression safety, full Git diff, and safe offline build/lint/test verification. No implementation files modified; no secrets opened or printed; no live Meta, Supabase, or Redis calls executed.

**Final Decision: APPROVED WITH CONDITIONS**  
*(Approved for isolated authorized staging verification once staging environment variables and Upstash Redis prerequisites are provisioned; not yet approved for direct production rollout until live staging verification and minor hardening items below are completed.)*

---

## Executive Assessment

The Phase 1.2 and Phase 1.2.1 changes eliminate the cross-tenant internal-secret bypass (R1), add context-bound AAD to temporary token encryption (R2), clarify delivery vs. primary-operation semantics (R7), clean up terminal onboarding state (R5), enforce atomic single-use nonce consumption with route binding for internal service calls (Phase C), and add real Next.js route-handler tests covering cross-tenant negative cases and concurrent replay (`test/whatsapp-routes.test.mjs`).

Independent inspection confirms **zero BLOCKER findings** in the reviewed code and test infrastructure. Several bounded limitations and low-risk hardening recommendations remain (detailed below).

---

## Findings by Review Area

### Review A — Route Test Harness

#### A-01 — PASS: Route handler invocation and security module fidelity
- **Severity:** Info  
- **Location:** `test/helpers/route-test-harness.mjs:315-368`, `test/whatsapp-routes.test.mjs:15-27`, `package.json:10`  
- **Evidence:** `test/whatsapp-routes.test.mjs` imports and directly executes real exported Next.js handlers (`sendWhatsAppGET`, `sendWhatsAppPOST`, `whatsappStatusGET`, `notifyPOST`, `notificationsPOST`, `retryNotificationPOST`, `admissionsPOST`, `createTeacherPOST`) after `configureTestEnvironmentAndHooks()`. Node `registerHooks` (`route-test-harness.mjs:331-367`) intercepts only `@/lib/supabase-admin` and `@/lib/internal-nonce-store`, plus tsconfig `@/` alias resolution and `next/server` -> `next/server.js`.  
- **Impact:** Security-critical application modules (`lib/api-auth.ts`, `lib/internal-service-auth.ts`, `lib/notification-access.ts`, `lib/notification-controls.ts`, `lib/whatsapp-cloud.ts`, `lib/whatsapp-sender-selection.ts`, `lib/whatsapp-tenant-db.ts`) run unmocked against real request objects and query filters.  
- **Required Action:** None.

#### A-02 — PASS WITH LIMITATIONS: Offline database, fetch isolation, and producer route coverage
- **Severity:** Low  
- **Location:** `test/helpers/route-test-harness.mjs:116-259, 370-458`, `test/whatsapp-routes.test.mjs:15-21, 582-671`  
- **Evidence:**
  1. `createQueryBuilder` evaluates `.eq()`, `.in()`, `.gt()`, `.gte()`, `.ilike()`, `.order()`, `.limit()`, `.single()`, and `.maybeSingle()` accurately over isolated per-test `testState.db` reset in `beforeEach` (`whatsapp-routes.test.mjs:29-31`). Minor behavioral difference vs. PostgREST: `.single()` (`route-test-harness.mjs:244-248`) returns `res.data?.[0]` without raising `PGRST116` if multiple rows match. This does not create a false positive on any current tenant test.
  2. `installFetchMock` (`route-test-harness.mjs:370-458`) dispatches `http://localhost:3000/api/send-whatsapp` and `/api/notify` back into the real route handlers, stubs `https://graph.facebook.com/...` while recording `phoneNumberId` and `Authorization` headers in `testState.metaMessages`, and throws on any other external origin (`line 456`).
  3. Negative assertions check HTTP status (`401`/`403`/`404`), absence of DB/log inserts (`testState.db.notifications.length`, `notifications_log.length`), and `testState.metaMessages.length === 0`.
  4. **Coverage boundary:** Route-level suite invokes `send-whatsapp`, `whatsapp/status`, `notify`, `notifications`, `retry-notification`, `admissions`, and `create-teacher`. It does **not** directly invoke `app/api/homework/route.ts`, `app/api/admission-enquiry/route.ts`, `app/api/whatsapp/phone-selection/route.ts`, or `app/api/whatsapp/callback/route.ts` at HTTP handler level (those rely on helper tests in `test/whatsapp-phase-1.test.mjs` and static code review).  
- **Impact:** Offline tests establish handler behavior under clean isolation without contacting production services, but PostgREST error nuances, Postgres RLS policies, and the four non-harnessed HTTP routes are not exercised end-to-end here.  
- **Required Action:** Extend `test/whatsapp-routes.test.mjs` (or follow-on suite) to invoke `/api/homework`, `/api/admission-enquiry`, `/api/whatsapp/phone-selection`, and `/api/whatsapp/callback` handlers, and validate live PostgREST/RLS behavior in authorized staging.

---

### Review B — Tenant Isolation

#### B-01 — PASS: Cross-tenant route enforcement across send, status, notify, retry, and general notifications
- **Severity:** Info  
- **Location:** `app/api/send-whatsapp/route.ts:13-20, 35-69`, `app/api/whatsapp/status/route.ts:5-13`, `app/api/notify/route.ts:17-129`, `app/api/notifications/route.ts:10-59`, `app/api/retry-notification/route.ts:6-36`, `lib/whatsapp-cloud.ts:20-38`  
- **Evidence:**
  - `GET /api/send-whatsapp` (`route.ts:13-16`) and `GET /api/whatsapp/status` (`route.ts:9-13`) derive `schoolId` from `auth.profile.schoolId` and return `403` when a differing `schoolId`/`school_id` query parameter is supplied.
  - `POST /api/send-whatsapp` (`route.ts:60-69`) rejects mismatched `body.schoolId` with `403` on **both** internal-claim and Bearer-authenticated paths and assigns `schoolId = authorizedSchoolId` without falling back to body parameters.
  - `POST /api/notifications` (`route.ts:20-27, 36-51`) rejects `!callerSchoolId` or mismatched `body.school_id` with `403`, verifies the student belongs to `schoolId`, and checks that any `parents` rows for `student_id` belong to `schoolId` (`403` before DB insert).
  - `POST /api/notify` (`route.ts:39-128`) rejects forged `body.schoolId`/`school_id` (`403`), enforces `adminSchoolId === payment.school_id` (`403`), verifies student ownership (`404`), and rejects `403` if any `parents` row, `student_enrollments` row, or `classes` row associated with `payment.student_id` belongs to another school.
  - `POST /api/retry-notification` (`route.ts:15-36`) rejects mismatched body `schoolId`/`school_id` (`403`) and verifies `authResult.profile.schoolId === log.school_id` (`403`).
  - `getMetaConfig` (`lib/whatsapp-cloud.ts:22-37`) filters `school_whatsapp` strictly with `.eq("school_id", schoolId)` and `selectWhatsAppSender` (`lib/whatsapp-sender-selection.ts:11-27`) never selects School B credentials for School A (falling back only to server central config).  
- **Impact:** School A internal or user identities cannot read School B status, send via School B credentials, forge School B body IDs, or trigger School B payment/parent/enrollment notifications.  
- **Required Action:** None.

#### B-02 — PASS WITH LIMITATIONS: Relationship anomaly check vs. snake_case `body.school_id` in `/api/send-whatsapp`
- **Severity:** Low  
- **Location:** `app/api/send-whatsapp/route.ts:60-69`, `app/api/notifications/route.ts:18-26`, `app/api/notify/route.ts:83-105`  
- **Evidence:**
  1. `POST /api/send-whatsapp` reads/validates `body.schoolId` (line 60) and never reads `body.school_id`; `POST /api/notifications` reads/validates `body.school_id` (line 18) and never reads `body.schoolId`. Neither unread field can switch tenants because `authorizedSchoolId`/`callerSchoolId` is authoritative, though supplying the alternate casing returns 200 rather than 403.
  2. In `POST /api/notify` lines 83-105, if `payment` belongs to School A, `student` belongs to School A, and the student legitimately has zero `parents` or `student_enrollments` rows, processing continues (`skipped` / `N/A`); if any row exists for `student_id` with `school_id !== payment.school_id`, the request rejects `403` cleanly.
  3. Notice `notification-access.ts` is invoked after `payment` tenant matching in `/api/notify` (line 72) and after `schoolId` matching in `/api/notifications` (line 33), preventing cross-tenant settings enumeration.  
- **Impact:** Negligible risk (no tenant switch or data exposure possible).  
- **Required Action:** Optionally check both `schoolId` and `school_id` uniformly across all notification routes.

---

### Review C — Signed Claim Security

#### C-01 — PASS: HMAC-SHA-256 verification, route binding, fail-closed Redis nonce consumption, and removal of legacy secret bypass
- **Severity:** Info  
- **Location:** `lib/internal-service-auth.ts:1-142`, `lib/internal-nonce-store.ts:1-17`, `lib/internal-api.ts:1-9`, `lib/api-auth.ts:1-175`, `app/api/retry-notification/route.ts:43-50`, `app/api/send-whatsapp/route.ts:35-48`, `app/api/notify/route.ts:17-29`  
- **Evidence:**
  - HMAC-SHA-256 digest checked via constant-time `timingSafeEqual` with length pre-check (`internal-service-auth.ts:75-79`).
  - Route allowlists restrict `/api/send-whatsapp` to `["admission-enquiry", "admissions", "teacher-creation", "homework", "notifications"]` and `/api/notify` to `["payment-retry"]`.
  - Signed payload binds `service`, `schoolId`, `route`, `exp` (60s TTL, max +5s skew), and 16-byte random `nonce`. Both `claims.route === expectedRoute` and request pathname are checked (`internal-service-auth.ts:68-73`).
  - Every internal caller uses route-bound helpers (`postInternalWhatsApp` parses `new URL(url).pathname`; `retry-notification` passes `"/api/notify"` explicitly).
  - Nonces are hashed canonically (`JSON.stringify([service, schoolId, route, nonce])`) and atomically consumed via Upstash `redis.set(key, "1", { ex: ttlSeconds, nx: true })` (`lib/internal-nonce-store.ts:14`). Missing Redis config (`!redis`) or errors throw and fail closed (`status: 503`, `reason: "unavailable"`). Replayed nonces fail closed (`status: 401`, `reason: "replayed"`). Invalid internal headers never fall back to Bearer auth (`send-whatsapp/route.ts:35-44`, `notify/route.ts:18-27`).
  - Legacy `isInternalRequest` and `SUPABASE_SERVICE_ROLE_KEY` HTTP auth bypass are completely removed (`lib/api-auth.ts`). Zero client (`"use client"`) files import `internal-service-auth`, `internal-nonce-store`, or `INTERNAL_WHATSAPP_SECRET_*`.  
- **Impact:** Signed internal claims cannot be replayed across concurrent or sequential requests within their 60-second window, cannot cross-invoke routes, and fail closed on Redis outage.  
- **Required Action:** Ensure `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`, and all six `INTERNAL_WHATSAPP_SECRET_*` variables are provisioned in staging before rollout.

#### C-02 — WARNING: Signed claim field type checks & simulated-only Redis concurrency
- **Severity:** Low  
- **Location:** `lib/internal-service-auth.ts:56-67, 98-100`, `test/helpers/route-test-harness.mjs:283-294`, `test/whatsapp-routes.test.mjs:677-743`  
- **Evidence:**
  1. `verifyInternalService` (`lib/internal-service-auth.ts:57-66`) checks `typeof claims.route === "string"`, whereas `claims.schoolId`, `claims.nonce`, and `claims.exp` rely on truthiness / numeric comparison (`claims.exp < now`). If an internal signer ever emitted non-numeric `exp`, `claims.exp < now` evaluates to `false` and `claims.exp - now + 5` evaluates to `NaN` in Redis TTL calculation (`line 99`), causing a `503` instead of clean `401`. (Requires a valid HMAC secret, so not externally forgeable.)
  2. Concurrent replay tests (`test/whatsapp-routes.test.mjs:677-743`) verify single-use enforcement across parallel `Promise.all` route calls against `mockNonceStore` (`Set` in JS event loop). Live multi-instance atomicity and `AbortSignal.timeout(1500)` behavior under Upstash Redis network conditions are not verified offline.  
- **Impact:** Non-numeric `exp` yields `503` instead of `401`; true distributed Redis atomicity requires staging verification.  
- **Required Action:** Add explicit `typeof claims.schoolId === "string"`, `typeof claims.nonce === "string"`, and `typeof claims.exp === "number" && Number.isFinite(claims.exp)` checks in `verifyInternalService` prior to production rollout, and test live Upstash `SET NX EX` behavior in staging.

---

### Review D — Cryptography

#### D-01 — PASS: AES-256-GCM encryption, HKDF key derivation, and canonical context AAD
- **Severity:** Info  
- **Location:** `lib/whatsapp-phone-selection.ts:51-77`, `app/api/whatsapp/callback/route.ts:130-137, 171-174`, `app/api/whatsapp/phone-selection/route.ts:39-51`, `test/whatsapp-phase-1.test.mjs:161-181`  
- **Evidence:**
  - Key derivation uses `hkdfSync("sha256", appSecret, appId, "naysha-whatsapp-onboarding-token-v1", 32)` with server-only `META_APP_SECRET` and `META_APP_ID`.
  - IV uses `randomBytes(12)` per encryption call (`whatsapp-phone-selection.ts:62`).
  - `tokenAad` (`lines 55-58`) validates all four fields non-empty and encodes canonical unambiguous JSON: `["naysha-wa-token-v1", context.stateHash, context.userId, context.schoolId, context.wabaId]`.
  - Both `encryptWhatsAppToken` and `decryptWhatsAppToken` invoke `setAAD(...)`, and decryption enforces strict 3-part dot format, restores `setAuthTag(...)`, and authenticates ciphertext + tag during `decipher.final()`.
  - `test/whatsapp-phase-1.test.mjs:161-181` verifies same-context decryption, wrong secret failure, ciphertext bit flip failure, tag bit flip failure, failures across all 4 AAD fields (`stateHash`, `userId`, `schoolId`, `wabaId`), and mutual cross-record substitution failure.  
- **Impact:** Temporary Meta access tokens cannot be decrypted outside their authenticated signup, user, school, and WABA context, and remain server-only.  
- **Required Action:** None.

---

### Review E — ERP Regression

#### E-01 — PASS WITH LIMITATIONS: Non-blocking ERP notifications and explicit failure reporting
- **Severity:** Info  
- **Location:** `app/api/notify/route.ts:133-179`, `app/api/notifications/route.ts:53-80`, `app/api/retry-notification/route.ts:43-55`, `app/api/admissions/route.ts:127-160`, `app/api/admission-enquiry/route.ts:149-162`, `app/api/create-teacher/route.ts:116-142`, `app/api/homework/route.ts:79-143`, `app/admin/payments/page.tsx:133-155`, `app/admin/exams/reportcard/page.tsx:430-447`  
- **Evidence:**
  - `/api/notify` returns `paymentOperationStatus: "completed"` alongside explicit `notificationStatus` (`"sent" | "skipped" | "failed"`), `whatsappStatus`, and `whatsappError`, writing failure status to `notifications_log`.
  - `/api/retry-notification` rejects unauthenticated/uncompleted calls (`502`/`503`) and forwards explicit delivery statuses; `app/admin/payments/page.tsx:147` checks `data?.notificationStatus !== "sent"` before treating delivery as succeeded.
  - `/api/notifications` persists the `notifications` DB row before WhatsApp dispatch and returns explicit `whatsappStatus` / `whatsappError`.
  - `/api/admissions` persists admission (`201 Created`), writes `confirmation_sent_at` only on `waResult.success === true` (`line 147`), and keeps admissions non-blocking if WhatsApp fails.
  - `/api/admission-enquiry` and `/api/create-teacher` use non-throwing `postInternalWhatsApp`, preserve completed primary inserts, and log failures; `/api/homework` triggers non-blocking `void notifyClassParents(...)` with error logging.
  - Report-card UI (`reportcard/page.tsx:441`) counts a send successful only when `res.ok && result?.success === true`, and `send-whatsapp/route.ts:97` returns HTTP `502` on Meta rejection.  
- **Limitation:** Retrying after an ambiguous provider network timeout between Meta acceptance and response receipt still lacks a durable provider-level idempotency ledger (`NAYSHA_WHATSAPP_PHASE_1_2_REMEDIATION_REPORT.md:60`, pre-existing design scope without schema migration). In addition, `POST /api/homework` async `void notifyClassParents(...)` fire-and-forget dispatch was reviewed statically and not directly executed in `whatsapp-routes.test.mjs`.  
- **Impact:** Primary ERP database operations are preserved cleanly when notifications fail; retries never claim false delivery in the payment UI.  
- **Required Action:** Preserve this behavior in staging; optionally add direct route-level tests for `/api/homework` and `/api/admission-enquiry`.

---

### Review F — Verification & Full Diff Inspection

#### Executed Checks (all run during this review against unmodified current state)

1. **`npm run test:whatsapp`**: **PASSED** — **37 passed, 0 failed** (`21` unit/onboarding/crypto tests in `test/whatsapp-phase-1.test.mjs` + `16` route-handler integration and Phase C replay/fail-closed tests in `test/whatsapp-routes.test.mjs`). Node emitted expected `MODULE_TYPELESS_PACKAGE_JSON` warning.
2. **`npx tsc --noEmit --incremental false`**: **PASSED** (exit code 0, zero TypeScript errors).
3. **`npx eslint` on changed & added Phase 1.2/1.2.1 files** (`lib/internal-service-auth.ts`, `lib/internal-nonce-store.ts`, `app/api/send-whatsapp/route.ts`, `app/api/notify/route.ts`, `app/api/notifications/route.ts`, `app/api/retry-notification/route.ts`, `app/api/whatsapp/status/route.ts`, `test/whatsapp-phase-1.test.mjs`, `test/whatsapp-routes.test.mjs`, `test/helpers/route-test-harness.mjs`): **PASSED** (exit code 0, 0 errors, 0 warnings).
4. **`npm run build`**: **PASSED** outside offline sandbox (`BypassSandbox: true` required so `next/font` could fetch Google Fonts `Manrope` and `Space Grotesk`; exit code 0, all 115 App Router routes compiled and generated).
5. **`git diff --check`**: **PASSED** (exit code 0; standard Windows LF/CRLF warnings only on existing modified files).
6. **Git diff inspection**: Inspected `git diff` across security-critical files (`app/api/send-whatsapp/route.ts`, `app/api/notify/route.ts`, `app/api/notifications/route.ts`, `app/api/retry-notification/route.ts`, `app/api/whatsapp/status/route.ts`, `lib/api-auth.ts`, `lib/internal-api.ts`, `package.json`) and new files (`lib/internal-nonce-store.ts`, `lib/internal-service-auth.ts`, `test/*`). Zero unrelated feature edits, SQL migrations, `.env` changes, or secret exposures present. Pre-existing untracked reports and `sitemap-check.xml` / `sitemap-headers.txt` remain untouched.

#### Live Services Scope Notice (`NOT VERIFIED`)
- **N-01 — NOT VERIFIED: Live Meta, Upstash Redis, and Supabase RLS staging behavior**  
  - **Severity:** Info (Operational Gate)  
  - Offline mocks do not verify actual Meta Graph v23.0 Embedded Signup v5 webhooks/events/phone-registration responses, live Upstash Redis TLS/latency/eviction under serverless concurrency, deployment environment variable isolation across Vercel runtimes, or Supabase PostgreSQL RLS behavior.

---

## Final Decision

**APPROVED WITH CONDITIONS**

Phase 1.2 + Phase 1.2.1 code and automated tests are approved to proceed to an **isolated, authorized staging environment** under the following conditions before production release:

1. **Staging Configuration:** Provision `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`, and all six distinct `INTERNAL_WHATSAPP_SECRET_*` server-only secrets in staging, and confirm they are absent from client bundles.
2. **Staging End-to-End Verification:** Execute live staging tests with non-production School A / School B accounts and Meta/Redis/Supabase staging assets to verify cross-tenant isolation, atomic Redis nonce single-use across concurrent serverless invocations, Embedded Signup v5 AAD/subscription read-back flows, and non-blocking ERP behavior.
3. **Recommended Pre-Production Hardening (Non-Blocking for Staging):** Add explicit `typeof claims.exp === "number" && Number.isFinite(claims.exp)`, `typeof claims.schoolId === "string"`, and `typeof claims.nonce === "string"` type checks in `lib/internal-service-auth.ts` (`C-02`), and extend `test/whatsapp-routes.test.mjs` to cover `POST /api/homework`, `POST /api/admission-enquiry`, `/api/whatsapp/phone-selection`, and `/api/whatsapp/callback` directly (`A-02`).
