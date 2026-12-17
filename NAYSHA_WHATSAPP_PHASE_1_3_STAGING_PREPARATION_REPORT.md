# NaySha EduCore — WhatsApp Phase 1.3 Staging Preparation Report

**Date:** 2026-12-17  
**Branch:** `feature/whatsapp-phase-1-remediation`  
**Status:** **STAGING PREPARATION COMPLETE**

---

## 1. Executive Summary

Completed all Phase 1.3 staging preparation tasks following the Phase 1.2.2 independent review (`APPROVED WITH CONDITIONS`):

1. **Task 1 (`C-02` Claim Hardening):** Added strict runtime type and allowlist validation in `lib/internal-service-auth.ts` for `claims.exp` (finite number), `claims.schoolId` (non-empty string), `claims.nonce` (non-empty string), `claims.service`, and `claims.route` (`ALLOWED_INTERNAL_ROUTES` + service-route binding), executing before HMAC comparison and Redis nonce consumption. Added negative tests covering malformed claim types and verifying zero calls to the nonce store.
2. **Task 2 (`A-02` Route Test Expansion):** Expanded `test/helpers/route-test-harness.mjs` and `test/whatsapp-routes.test.mjs` with route-level integration tests directly invoking `/api/homework`, `/api/admission-enquiry`, `/api/whatsapp/phone-selection`, and `/api/whatsapp/callback` (authentication, role enforcement, cross-tenant rejection, state binding, cancellation, non-blocking ERP persistence, and terminal onboarding failure cleanup).
3. **Task 3 (Staging Checklist Documentation):** Created `NAYSHA_WHATSAPP_STAGING_DEPLOYMENT_CHECKLIST.md` detailing Upstash Redis requirements, six internal service secrets, Meta app & Embedded Signup configuration, Graph API `v23.0` (`WHATSAPP_CLOUD_API_VERSION`), webhook setup, server-only secret hygiene, staging domain/callback URLs, isolated two-school staging test setup, verification steps, and rollback procedure—with zero actual secret values.
4. **Task 4 (Verification):** All automated suites, TypeScript check, ESLint, production build, and `git diff --check` passed cleanly. Zero commits, pushes, merges, migrations, production config edits, live Meta/Supabase calls, or real WhatsApp sends occurred.

---

## 2. Changes Applied

| File | Purpose |
| --- | --- |
| `lib/internal-service-auth.ts` | Hardened `verifyInternalService`: validates `parsed` object shape, string non-empty `schoolId` & `nonce`, `ALLOWED_INTERNAL_ROUTES` (`/api/send-whatsapp`, `/api/notify`), service-route consistency, and finite numerical `exp` before HMAC verification or nonce store calls. |
| `test/helpers/route-test-harness.mjs` | Added relative `./supabase-admin` module hook interception, `@/lib/whatsapp-state-store` & `@/lib/whatsapp-phone-selection-store` in-memory atomic adapters, and offline Meta Graph stubs for `/oauth/access_token`, `/debug_token`, `/phone_numbers`, `/subscribed_apps`, and `/register`. |
| `test/whatsapp-routes.test.mjs` | Added Phase 1.3 tests: 8 malformed claim type/route test cases proving rejection (`401`) prior to nonce consumption (`storeCalls === 0`), plus full route-level tests for `/api/homework`, `/api/admission-enquiry`, `/api/whatsapp/phone-selection`, and `/api/whatsapp/callback`. |
| `NAYSHA_WHATSAPP_STAGING_DEPLOYMENT_CHECKLIST.md` | Isolated staging deployment, configuration, domain/callback, webhook, two-school verification, and rollback guide (no secret values). |
| `NAYSHA_WHATSAPP_PHASE_1_3_STAGING_PREPARATION_REPORT.md` | This staging preparation report. |

---

## 3. Verification Results

All checks ran against the current working tree after the final code edit:

- **`npm run test:whatsapp`**: **PASSED — 41 passed, 0 failed** (`21` unit/crypto/helper tests in `test/whatsapp-phase-1.test.mjs` + `20` route-level integration tests in `test/whatsapp-routes.test.mjs`). Node emitted expected `MODULE_TYPELESS_PACKAGE_JSON` warning.
- **`npx tsc --noEmit --incremental false`**: **PASSED** (exit code 0, zero TypeScript errors).
- **`npx eslint` across modified/added auth, route, and test files** (`lib/internal-service-auth.ts`, `lib/internal-nonce-store.ts`, `app/api/send-whatsapp/route.ts`, `app/api/notify/route.ts`, `app/api/notifications/route.ts`, `app/api/retry-notification/route.ts`, `app/api/whatsapp/status/route.ts`, `app/api/homework/route.ts`, `app/api/admission-enquiry/route.ts`, `app/api/whatsapp/phone-selection/route.ts`, `app/api/whatsapp/callback/route.ts`, `test/whatsapp-phase-1.test.mjs`, `test/whatsapp-routes.test.mjs`, `test/helpers/route-test-harness.mjs`): **PASSED** (exit code 0, 0 errors, 0 warnings).
- **`npm run build`**: **PASSED** (exit code 0, all 115 App Router routes compiled and generated; run with `BypassSandbox: true` so `next/font` could fetch `Manrope` & `Space Grotesk`).
- **`git diff --check`**: **PASSED** (exit code 0; standard Windows LF/CRLF warnings on existing modified files only).

---

## 4. Environment Prerequisites & Remaining Risks

### Prerequisites Before Staging Verification
As documented in `NAYSHA_WHATSAPP_STAGING_DEPLOYMENT_CHECKLIST.md`, isolated staging must be configured with:
- Dedicated staging `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` (fail-closed `503` behavior applies if absent).
- Six distinct server-only `INTERNAL_WHATSAPP_SECRET_*` variables.
- Meta staging app credentials (`META_APP_ID`, `META_APP_SECRET`, `META_WHATSAPP_CONFIG_ID`, `WHATSAPP_VERIFY_TOKEN`, central fallback `META_WHATSAPP_TOKEN` & `META_PHONE_NUMBER_ID`, Graph version `v23.0`).
- Two isolated non-production test schools (`test-school-a`, `test-school-b`) and HTTPS domains configured in Vercel Staging and Meta App Dashboard.

### Remaining Risks (Offline Scope Boundary)
- Live Meta Graph v23.0 Embedded Signup v5 responses, webhook signature delivery (`POST /api/whatsapp/webhook`), Upstash Redis network latency/atomic concurrency across serverless instances, and Supabase Postgres RLS remain unverified until staging tests execute against live staging services.
- Ambiguous provider timeouts after Meta message acceptance remain non-idempotent at the provider layer (pre-existing architectural boundary requiring no schema changes in this phase).

---

## 5. Git Status & Safety Confirmation

- **Branch:** `feature/whatsapp-phase-1-remediation`
- **No commit, push, merge, schema migration, production configuration change, or deployment occurred.**
- All previous implementation files, audit reports, Phase 1 / 1.1 / 1.2 / 1.2.1 / 1.2.2 reports, and untracked files remain preserved.
- Modified tracked files in worktree: Phase 1–1.3 WhatsApp/auth/notification changes and `package.json`. Untracked directories/files include Phase reports, `NAYSHA_WHATSAPP_STAGING_DEPLOYMENT_CHECKLIST.md`, `app/api/whatsapp/phone-selection/`, `lib/internal-nonce-store.ts`, `lib/internal-service-auth.ts`, WhatsApp helper modules in `lib/`, `test/`, and pre-existing `sitemap-*` files.

---

## Final Status

**STAGING PREPARATION COMPLETE**
