# NaySha EduCore — Phase 1.2.1 Route-Level Security Test Completion Report

**Date:** 2026-12-17  
**Branch:** `feature/whatsapp-phase-1-remediation`  
**Status:** **TESTING COMPLETE — READY FOR INDEPENDENT REVIEW**

---

## 1. Executive Summary

Closed the route-level tenant-isolation testing gap identified in `NAYSHA_WHATSAPP_PHASE_1_2_REMEDIATION_REPORT.md`, completed a signed-claim replay security review (Phase C), implemented targeted defense-in-depth route and replay protections, retained and ran all AAD cryptographic regression checks (Phase D), and verified everything with Next.js route-handler execution, TypeScript, ESLint, and production build checks.

No production Meta, Supabase, or Redis service was contacted. No real WhatsApp messages were sent. Zero environment secret values were read or printed. Zero commits, merges, migrations, or deployments were performed.

---

## 2. Route-Level Test Infrastructure & Mocking Strategy

Created a reusable offline route-handler test harness in `test/helpers/route-test-harness.mjs` and the Phase B + Phase C integration suite in `test/whatsapp-routes.test.mjs`, wired into `npm run test:whatsapp` alongside `test/whatsapp-phase-1.test.mjs`.

- **Real Route Handlers Invoked Directly**: Tests import and execute the real Next.js App Router handlers (`app/api/send-whatsapp/route.ts`, `app/api/whatsapp/status/route.ts`, `app/api/notify/route.ts`, `app/api/notifications/route.ts`, `app/api/retry-notification/route.ts`, `app/api/admissions/route.ts`, and `app/api/create-teacher/route.ts`) together with real `lib/api-auth.ts`, `lib/internal-service-auth.ts`, `lib/notification-access.ts`, `lib/whatsapp-cloud.ts`, `lib/whatsapp-sender-selection.ts`, and `lib/whatsapp-tenant-db.ts`.
- **Module-Level Mocking via Node `registerHooks`**: Node `module.registerHooks` resolves `@/*` tsconfig path aliases and `next/server` -> `next/server.js`, intercepts only `@/lib/supabase-admin` and `@/lib/internal-nonce-store`:
  - **In-memory Queryable Supabase Simulator**: Simulates `.from(table)` with `.select()`, `.insert()`, `.upsert()`, `.update()`, `.delete()`, `.eq()`, `.in()`, `.gt()`, `.gte()`, `.ilike()`, `.order()`, `.limit()`, `.single()`, and `.maybeSingle()`, plus `auth.getUser(token)` and `auth.admin.createUser(...)` over seeded `school-a` and `school-b` records.
  - **Atomic Single-Use Nonce Store Simulator**: Enforces single-use `SET NX` semantics in memory (`testState.consumedNonces`) and supports failure injection (`testState.failNonceStore = true`) to simulate Redis outages.
  - **Offline `fetch` Router**: Dispatches internal calls (`http://localhost:3000/api/send-whatsapp` and `/api/notify`) directly into the real route handlers and stubs `https://graph.facebook.com/...` endpoints while recording every outbound Meta URL, bearer token, and `phoneNumberId` in `testState.metaMessages` (plus configurable downstream failure injection). Any unexpected outbound URL throws immediately.
- **Isolated Dummy Credentials**: Test-only dummy secrets (`INTERNAL_WHATSAPP_SECRET_*`, `META_APP_ID`, `META_APP_SECRET`, `META_WHATSAPP_TOKEN`, `META_PHONE_NUMBER_ID`) are set exclusively in memory inside the test harness. `.env.local` was not opened or read.

---

## 3. Route-Level Test Cases & Actual Results (Phase B)

All 14 Phase B cases ran against the real route handlers in `test/whatsapp-routes.test.mjs` and passed:

| Case | Scenario Verified | Target Route(s) | Result |
| --- | --- | --- | --- |
| **1** | School A internal identity attempts to send through School B (`schoolId: "school-b"`, and omitted `schoolId`) | `POST /api/send-whatsapp` | **PASS** — `403 Forbidden`, 0 Meta calls |
| **2** | School A attempts to read School B WhatsApp status (`?schoolId=school-b`) | `GET /api/send-whatsapp`, `GET /api/whatsapp/status` | **PASS** — `403 Forbidden` on both |
| **3** | School A attempts to trigger a payment notification for School B (`payment-retry` internal claim for `pay-b1`; retry for `log-b1`) | `POST /api/notify`, `POST /api/retry-notification` | **PASS** — `403 Forbidden`, 0 Meta calls |
| **4** | School A supplies a forged School B body ID (internal claim + body `schoolId`/`school_id`, admin + body `schoolId`/`school_id`) | `POST /api/send-whatsapp`, `POST /api/notify` | **PASS** — `403 Forbidden`, 0 Meta calls |
| **5** | School A supplies a payment reference belonging to School B (`refId: "pay-b1"`) | `POST /api/notify` | **PASS** — `403 Forbidden`, 0 logs, 0 Meta calls |
| **6** | Payment belongs to School A (`school-a`) while referenced `student_id` belongs to School B (`student-b1`) | `POST /api/notify` | **PASS** — `404`, 0 logs, 0 Meta calls |
| **7** | Student belongs to School A while `parents` relationship belongs to School B | `POST /api/notify`, `POST /api/notifications` | **PASS** — `403 Forbidden`, 0 DB/log inserts, 0 Meta calls |
| **8** | Enrollment (`student_enrollments`) belongs to School B for School A student | `POST /api/notify` | **PASS** — `403 Forbidden`, 0 logs, 0 Meta calls |
| **9** | Unauthorized internal service identity (`payment-retry` on `/api/send-whatsapp`, `admissions` on `/api/notify`, cross-route token, and Bearer mixed with invalid internal header) | `POST /api/send-whatsapp`, `POST /api/notify`, `verifyAndConsumeInternalService` | **PASS** — `401 Unauthorized` (no Bearer fallback) |
| **10** | Malformed token, tampered payload/signature, missing nonce, excessive future `exp`, and expired HMAC claim | `POST /api/send-whatsapp`, `POST /api/notify` | **PASS** — `401 Unauthorized`, 0 Meta calls |
| **11** | Normal authenticated School A administrator supplies forged School B ID in body (`schoolId` / `school_id`) | `POST /api/send-whatsapp`, `POST /api/notifications`, `POST /api/notify`, `POST /api/retry-notification` | **PASS** — `403 Forbidden`, 0 inserts, 0 Meta calls |
| **12** | Valid School A operations succeed (`GET /api/send-whatsapp`, `GET /api/whatsapp/status`, `POST /api/notifications`, `POST /api/retry-notification`) | All status & notification routes | **PASS** — `200 OK`, `notificationStatus: "sent"`, school-scoped DB logs |
| **13** | Valid School A send uses only School A credentials (`school-a-token`/`school-a-phone-id`), and falls back only to `central-fallback-token`/`central-fallback-phone-id` when School A is disconnected while School B remains connected | `POST /api/send-whatsapp` | **PASS** — `school-b` credentials never selected |
| **14** | Downstream Meta failure does not undo completed primary ERP operation and explicitly reports failure (`paymentOperationStatus: "completed"`, `notificationStatus: "failed"` on `/api/notify` & `/api/retry-notification`; persisted `notifications` row with `whatsappStatus: "failed"` on `/api/notifications`; `201` persisted admission without `confirmation_sent_at` on `/api/admissions`; `200` persisted teacher on `/api/create-teacher`) | `POST /api/notify`, `POST /api/retry-notification`, `POST /api/notifications`, `POST /api/admissions`, `POST /api/create-teacher` | **PASS** — primary writes preserved, delivery failures surfaced |

---

## 4. Cross-Tenant Authorization Gaps Found & Remediated During Route Testing

Writing the real route-handler tests exposed five subtle gaps that helper-only tests had missed; each received a minimal, targeted fix:

1. **Authenticated non-internal forged body ID (`app/api/send-whatsapp/route.ts`, `app/api/notifications/route.ts`, `app/api/notify/route.ts`, `app/api/retry-notification/route.ts`)**:
   - Previously, `POST /api/send-whatsapp` only enforced `requestedSchoolId !== authorizedSchoolId` when `internal` was set, allowing a normal School A admin supplying `body.schoolId = "school-b"` to fall back to their profile or proceed without `403`. Similarly, `POST /api/notifications` used `callerSchoolId || body.school_id`, and `POST /api/notify` / `POST /api/retry-notification` ignored supplied body `schoolId`/`school_id`.
   - Fixed all four routes to reject mismatched supplied body `schoolId`/`school_id` with `403 Forbidden` and removed the untrusted body fallback if `schoolId` is missing from profile.
2. **Cross-school `parents` & `student_enrollments` silent skip (`app/api/notify/route.ts`, `app/api/notifications/route.ts`)**:
   - Previously, filtering `.eq("school_id", payment.school_id)` before checking relationship ownership caused a cross-tenant parent (Case 7) or cross-tenant enrollment (Case 8) for a School A student to return `null` instead of rejecting (causing `/api/notify` to skip WhatsApp or default `className = "N/A"` with HTTP 200).
   - Updated lookups to detect when `parents` or `student_enrollments` records for that `student_id` belong to a different school (`!== payment.school_id` / `!belongsToSchool`) and reject with `403 Forbidden` (before any `notifications` or `notifications_log` write), while still permitting legitimate School A students who simply have no parent or enrollment row.
3. **`GET /api/whatsapp/status` query parameter (`app/api/whatsapp/status/route.ts`)**:
   - Added explicit `403 Forbidden` rejection if a mismatched `schoolId` or `school_id` query parameter is passed, aligning it with `GET /api/send-whatsapp`.

---

## 5. Phase C — Signed Claim Replay Review & Atomic Nonce Consumption

### Risk Assessment
In Phase 1.2, `lib/internal-service-auth.ts` included a random 16-byte `nonce` and 60-second `exp` in HMAC-signed claims, but `verifyInternalService` did not consume nonces. Within that 60-second window:
- Replaying an `x-internal-service-key` header to `/api/send-whatsapp` could trigger **duplicate WhatsApp sends** (and because request bodies were not hashed into the token, any arbitrary phone/message within that school could be sent).
- Replaying a `payment-retry` claim to `/api/notify` could cause **repeated payment notifications** and **duplicate `notifications_log` entries**.
- Claims were separated only by endpoint `allowed` service lists and lacked cryptographic `route` path binding against **cross-route invocation** if routes ever shared service names.

### Implementation (`lib/internal-service-auth.ts` & `lib/internal-nonce-store.ts`)
- **Route Binding**: Added `route` to `InternalClaims` (`{ service, schoolId, route, exp, nonce }`). `postInternalWhatsApp` binds `route` from the target URL pathname, `app/api/retry-notification/route.ts` passes `"/api/notify"`, and `verifyInternalService` validates both `claims.route === expectedRoute` and the request URL pathname when `expectedRoute` is specified.
- **Atomic Redis Single-Use Consumption**: Added `lib/internal-nonce-store.ts` using `@upstash/redis` (`redis.set(key, "1", { ex: ttlSeconds, nx: true })`) with a 1500ms `AbortSignal` timeout, matching `lib/whatsapp-state-store.ts`.
- **Canonical Key Binding**: Keys derive from `sha256(JSON.stringify([claims.service, claims.schoolId, claims.route, claims.nonce]))` scoped under `naysha:whatsapp:internal-nonce:<service>:<schoolId>:<digest>` with TTL `Math.max(1, Math.min(65, claims.exp - now + 5))`.
- **Fail-Closed Policy**: Missing Redis credentials, Redis errors, or duplicate/already-consumed nonces fail closed (`401` on replay/invalid claim, `503` when nonce storage is unavailable), without falling back to user auth or bypassing verification.
- **Concurrent & Outage Verification**: Added Phase C tests executing parallel `Promise.all` requests with identical headers against `POST /api/send-whatsapp` (3 concurrent calls + 1 sequential replay -> strictly 1 `200`, 3 `401`, 1 Meta send) and `POST /api/notify` (2 concurrent calls -> strictly 1 `200`, 1 `401`, 1 log entry, 1 Meta send), plus fail-closed `503` verification when the nonce store errors.

---

## 6. Phase D — Cryptographic Regression Results

Retained and executed all existing AAD and encryption regression assertions in `test/whatsapp-phase-1.test.mjs`:
- Same-context decryption succeeds (`AES-256-GCM` with `HKDF-SHA-256` key derivation and canonical JSON-array AAD).
- Wrong server app secret fails decryption.
- Altered ciphertext fails authentication tag verification.
- Altered GCM authentication tag fails decryption.
- Context changes fail across every bound field: altered `stateHash`, altered `userId`, altered `schoolId`, and altered `wabaId`.
- Cross-record ciphertext substitution between two school contexts fails in both directions.

---

## 7. Verification Commands & Results (Phase E)

All checks ran cleanly after the final code edit (zero live Meta/Supabase API calls):

- **`npm run test:whatsapp`**: **37 passed, 0 failed** (`21` helper/onboarding/AAD crypto tests in `test/whatsapp-phase-1.test.mjs` + `16` route-level integration & concurrent replay tests in `test/whatsapp-routes.test.mjs`). Existing Node `MODULE_TYPELESS_PACKAGE_JSON` warning observed.
- **`npx tsc --noEmit --incremental false`**: **Passed** (exit code 0, zero errors).
- **`npx eslint` on changed & new test/auth/route files** (`lib/internal-service-auth.ts`, `lib/internal-nonce-store.ts`, `app/api/send-whatsapp/route.ts`, `app/api/notify/route.ts`, `app/api/notifications/route.ts`, `app/api/retry-notification/route.ts`, `app/api/whatsapp/status/route.ts`, `test/whatsapp-phase-1.test.mjs`, `test/whatsapp-routes.test.mjs`, `test/helpers/route-test-harness.mjs`): **Passed** (exit code 0, 0 errors, 0 warnings).
- **`npm run build`**: Initial offline-sandboxed run failed fetching external Google Fonts (`Manrope`, `Space Grotesk`) from `fonts.googleapis.com`; re-run outside sandbox **passed** (exit code 0, all 115 App Router routes compiled and statically generated).
- **`git diff --check`**: **Passed** (exit code 0; Git emits standard LF/CRLF normalization warnings for existing modified files, no whitespace errors).

---

## 8. Remaining Limitations

- **Live Provider & Database Verification**: All route-level and cryptographic checks ran against offline mocked Meta Graph API, mocked `@/lib/supabase-admin`, and mocked `@/lib/internal-nonce-store`. Real Meta Graph v23.0 Embedded Signup events, real Upstash Redis network latency/behavior, and Supabase Postgres RLS policies still require isolated staging verification before production rollout.
- **Deployment Prerequisites**: Ensure `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`, and all six distinct `INTERNAL_WHATSAPP_SECRET_*` server environment variables are configured in staging/production before enabling internal WhatsApp flows (missing Redis now causes internal signed-claim routes to fail closed with HTTP `503`).
- **Pre-existing Idempotency Note**: Atomic nonce consumption eliminates replay of the same signed claim header, but independent retries triggered by legitimate users after ambiguous downstream provider timeouts still create separate fresh requests without Meta-level message idempotency keys.

---

## 9. Git Status & Changed Files for Phase 1.2.1

### Files Created / Modified in Phase 1.2.1
- **Created**:
  - `lib/internal-nonce-store.ts` — Upstash Redis `SET NX EX` single-use nonce store.
  - `test/helpers/route-test-harness.mjs` — Reusable Node loader-hook route integration harness with in-memory Supabase, nonce-store, and Meta Graph simulators.
  - `test/whatsapp-routes.test.mjs` — Route-level cross-tenant negative/positive integration tests (Cases 1–14) and Phase C concurrent replay & fail-closed tests.
  - `NAYSHA_WHATSAPP_PHASE_1_2_1_TEST_COMPLETION_REPORT.md` — This completion report.
- **Modified in Phase 1.2.1**:
  - `lib/internal-service-auth.ts` — Route binding (`claims.route`) and `verifyAndConsumeInternalService` atomic fail-closed nonce consumption.
  - `app/api/send-whatsapp/route.ts` — Atomic nonce verification + unified forged body `schoolId` rejection for both internal and bearer paths.
  - `app/api/notify/route.ts` — Atomic nonce verification + forged body `schoolId`/`school_id` rejection + cross-school parent and enrollment relationship rejection.
  - `app/api/notifications/route.ts` — Forged body `school_id` rejection + missing profile school guard + cross-school parent rejection prior to insert.
  - `app/api/retry-notification/route.ts` — Explicit `/api/notify` route claim + forged body `schoolId`/`school_id` guard.
  - `app/api/whatsapp/status/route.ts` — Explicit `403 Forbidden` guard on mismatched query `schoolId`/`school_id`.
  - `package.json` — Included `test/whatsapp-routes.test.mjs` in `npm run test:whatsapp`.

Pre-existing Phase 1/1.1/1.2 changes, historical reports, and untracked sitemap artifacts in the working tree were preserved unmodified. Branch remains `feature/whatsapp-phase-1-remediation` with no commits, merges, pushes, migrations, or deployments performed.

---

## Final Status

**TESTING COMPLETE — READY FOR INDEPENDENT REVIEW**
