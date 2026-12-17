# NaySha EduCore — Phase 1.1 Independent Security Review

**Review date:** 2026-12-17  
**Branch:** `feature/whatsapp-phase-1-remediation`  
**Scope:** Read-only source, report, diff and local-check review. No environment values were inspected or printed. No live Meta or Supabase verification was attempted.  
**Final decision: NOT APPROVED**

The original Phase 1.1 blockers for arbitrary phone selection and subscription read-back are addressed in source. However, the shared internal service secret still grants cross-tenant capabilities in internal routes. That fails the explicit tenant-isolation criterion for this review. The temporary token encryption also lacks associated data binding the ciphertext to its signup, user, school and WABA context.

## Findings

### R1 — BLOCKER: Service-wide internal secret does not bind calls to a tenant

**Classification:** BLOCKER  
**Evidence:** [`lib/internal-service-auth.ts:5–10`](/C:/naysha-educore/naysha-educore/lib/internal-service-auth.ts:5) authenticates any caller presenting the shared `INTERNAL_SERVICE_SECRET`; there is no school claim or per-route caller identity. When that check succeeds, [`app/api/send-whatsapp/route.ts:31–55`](/C:/naysha-educore/naysha-educore/app/api/send-whatsapp/route.ts:31) skips profile authorization and accepts arbitrary `body.schoolId` for sender selection and a send. The same bypass exists for GET status, which accepts arbitrary `schoolId` ([`route.ts:8–20`](/C:/naysha-educore/naysha-educore/app/api/send-whatsapp/route.ts:8)). [`app/api/notify/route.ts:18–39`](/C:/naysha-educore/naysha-educore/app/api/notify/route.ts:18) skips the admin-school check for internal calls and loads a payment using caller-supplied `refId`; it then reads payment-associated student, parent and school data and sends through that payment’s school sender.

**Impact:** Any compromised internal caller, or any code path holding the service-wide secret, can query another school’s WhatsApp status, trigger sends from another school’s number, or request a payment notification for another school. Constant-time secret comparison protects the secret comparison; it does not provide tenant authorization. The normal user-authenticated send path does derive its tenant from the profile, but the internal path remains cross-tenant capable.

**Required action:** Bind internal authorization to an explicitly authorized tenant and caller, or use route-specific signed service identities with tenant-scoped claims. Do not allow an internal header alone to authorize arbitrary `schoolId` or `refId`. Add negative route-level tests proving School A’s internal identity cannot read/send/notify for School B.

### R2 — WARNING: AES-GCM ciphertext lacks associated data for signup/tenant binding

**Classification:** WARNING  
**Evidence:** [`lib/whatsapp-phone-selection.ts:50–55`](/C:/naysha-educore/naysha-educore/lib/whatsapp-phone-selection.ts:50) derives a 32-byte key with HKDF, creates a random 12-byte nonce, and encrypts with AES-256-GCM. [`lib/whatsapp-phone-selection.ts:58–64`](/C:/naysha-educore/naysha-educore/lib/whatsapp-phone-selection.ts:58) restores the tag and authenticates ciphertext during `final()`. No `cipher.setAAD()` or `decipher.setAAD()` is used. The pending Redis record stores `userId`, `schoolId`, `wabaId`, phone choices and ciphertext separately ([`callback/route.ts:130–139`](/C:/naysha-educore/naysha-educore/app/api/whatsapp/callback/route.ts:130)).

**Impact:** HKDF parameters and GCM tag usage are structurally sound, and random nonce generation is cryptographically secure with negligible collision probability at this short TTL/low volume. GCM detects ciphertext/tag tampering, but without AAD a valid ciphertext can be transplanted into another pending record and still decrypt if Redis record metadata is modified. The decrypted token is then checked against the selected WABA and phone, which provides a later gate, but the encryption itself does not bind the token to the pending school/signup context. The current test covers wrong-key failure, not ciphertext/tag tampering or context swapping ([`test/whatsapp-phase-1.test.mjs:164–169`](/C:/naysha-educore/naysha-educore/test/whatsapp-phase-1.test.mjs:164)).

**Required action:** Supply canonical, unambiguous AAD derived from the state hash, authenticated user ID, school ID and WABA ID at both encryption and decryption. Test altered ciphertext, tag, AAD, and cross-record substitution. Keep app secrets server-only as currently implemented.

### R3 — PASS: Explicit phone selection prevents implicit first-result choice

**Classification:** PASS  
**Evidence:** [`lib/whatsapp-phone-selection.ts:67–100`](/C:/naysha-educore/naysha-educore/lib/whatsapp-phone-selection.ts:67) enumerates all pages and has no first-entry selection. It requires the same Graph origin and exact expected phone-list pathname for `paging.next` ([lines 73–98](/C:/naysha-educore/naysha-educore/lib/whatsapp-phone-selection.ts:73)), with cycle and page-count limits. [`callback/route.ts:113–145`](/C:/naysha-educore/naysha-educore/app/api/whatsapp/callback/route.ts:113) resolves an unambiguous WABA, verifies a Meta-supplied phone ID against the WABA list, or returns choices for WABA-only completion. [`WhatsAppConnect.tsx:53–67`](/C:/naysha-educore/naysha-educore/app/admin/settings/WhatsAppConnect.tsx:53) rejects multiple WABA event IDs. The admin must confirm a listed number in [`phone-selection/route.ts:16–48`](/C:/naysha-educore/naysha-educore/app/api/whatsapp/phone-selection/route.ts:16); `SET NX` locks that ID, and callback completion does not accept a replacement phone ID ([`whatsapp-phone-selection.ts:103–121`](/C:/naysha-educore/naysha-educore/lib/whatsapp-phone-selection.ts:103), [`callback/route.ts:148–172`](/C:/naysha-educore/naysha-educore/app/api/whatsapp/callback/route.ts:148)).

**Impact:** The reviewed code does not select `phones[0]`. School/user identity is checked against the pending record and Meta phone membership is rechecked at completion.

**Required action:** None for the static behavior reviewed. Verify actual Embedded Signup v5 event variants and pagination against authorized staging assets before enabling the flow.

### R4 — PASS: WABA subscription read-back gates persistence

**Classification:** PASS  
**Evidence:** [`lib/whatsapp-meta-onboarding.ts:114–135`](/C:/naysha-educore/naysha-educore/lib/whatsapp-meta-onboarding.ts:114) requires POST HTTP success and JSON `success === true`, then checks the subscribed-app GET result for the expected app ID. Malformed/error responses return false; delayed visibility gets at most five GET attempts with bounded waits. [`app/api/whatsapp/callback/route.ts:176–194`](/C:/naysha-educore/naysha-educore/app/api/whatsapp/callback/route.ts:176) fails before `upsertConnected` unless read-back succeeds, phone registration succeeds when required, and final phone state is `CONNECTED`/`CLOUD_API`.

**Impact:** A successful POST acknowledgement by itself cannot cause the callback to save `status: "connected"`. No new connected row is written on a subscription read-back failure. Existing rows from a prior connection are not overwritten until all final checks succeed.

**Required action:** None for the static gate. Confirm the GET payload shape and visibility delay with Meta staging; mocks do not establish live behavior.

### R5 — PASS WITH LIMITATIONS: State binding, atomic consumption and replay handling

**Classification:** PASS WITH LIMITATIONS  
**Evidence:** Signup state is random, stored by hash, bound to user/school, and consumed through Redis `GETDEL`; pending selection uses a separate hashed state key and five-minute TTL. Confirmation uses Redis `SET NX`; callback atomically consumes pending state so concurrent completion requests cannot both proceed. The selection route checks current authenticated user/school before confirming or cancelling.

**Limit:** A phone-selection Meta lookup failure after the confirmation `SET NX` leaves the confirmed selection and encrypted pending token until their five-minute TTL. The UI catches the error and clears the PIN but does not automatically call the cancel endpoint; manual cancellation is available. A Meta CANCEL before the prepare callback leaves only the original signup-state record until its ten-minute TTL. These are bounded retention cases, not indefinite state. Redis outage fails the flow closed.

**Evidence paths:** [`lib/whatsapp-onboarding-state.ts:14–47`](/C:/naysha-educore/naysha-educore/lib/whatsapp-onboarding-state.ts:14), [`lib/whatsapp-state-store.ts:8–16`](/C:/naysha-educore/naysha-educore/lib/whatsapp-state-store.ts:8), [`lib/whatsapp-phone-selection-store.ts:8–23`](/C:/naysha-educore/naysha-educore/lib/whatsapp-phone-selection-store.ts:8), [`app/api/whatsapp/phone-selection/route.ts:34–50`](/C:/naysha-educore/naysha-educore/app/api/whatsapp/phone-selection/route.ts:34), [`WhatsAppConnect.tsx:109–131`](/C:/naysha-educore/naysha-educore/app/admin/settings/WhatsAppConnect.tsx:109).

**Required action:** Consider consuming pending/confirmation records on terminal selection-verification failures and cancellation, while preserving retry only for explicitly recoverable cases. Keep TTL as a final cleanup bound.

### R6 — PASS: Temporary token is encrypted and not returned/logged

**Classification:** PASS  
**Evidence:** Redis record contains `encryptedToken`, not the plaintext token ([`callback/route.ts:130–139`](/C:/naysha-educore/naysha-educore/app/api/whatsapp/callback/route.ts:130)). AES-GCM uses a secure random 96-bit nonce, HKDF-SHA-256 derives a 256-bit key from server-side app secret and app ID, and decryption validates the authentication tag. The browser receives only phone choice metadata. Callback logs a fixed generic failure message rather than token or PIN values.

**Limit:** R2’s missing AAD is a separate integrity/context-binding warning. The test does not currently attempt ciphertext or tag tampering.

**Required action:** Address R2’s AAD and test additions.

### R7 — WARNING: Retry endpoint distinguishes delivery status in a field but returns top-level success

**Classification:** WARNING  
**Evidence:** [`app/api/notify/route.ts:132–139`](/C:/naysha-educore/naysha-educore/app/api/notify/route.ts:132) returns HTTP 200 and `success:true` even when `whatsappStatus` is `failed` or `error`, because the payment-notification workflow itself completed and logged the attempt. [`app/api/retry-notification/route.ts:37–41`](/C:/naysha-educore/naysha-educore/app/api/retry-notification/route.ts:37) treats that response as a successful retry and forwards `success:true` alongside the actual WhatsApp status. The current payment UI checks `whatsappStatus` before treating the retry as delivered ([`app/admin/payments/page.tsx:147–148`](/C:/naysha-educore/naysha-educore/app/admin/payments/page.tsx:147)).

**Impact:** The status field and current UI prevent a false delivered indication there, but other API consumers that only inspect top-level `success` could misread a failed delivery. Retrying a send is also not provider-idempotent; a timeout after provider acceptance may result in a duplicate message. The original audit’s queue/idempotency limitation remains.

**Required action:** Give retry responses unambiguous delivery semantics and require consumers to inspect the explicit send result. Add idempotency/deduplication if retry delivery is expected to be safe after ambiguous timeouts.

### R8 — PASS WITH LIMITATIONS: Authenticated tenant checks in notification producers

**Classification:** PASS WITH LIMITATIONS  
**Evidence:** Ordinary user-authenticated send requests derive the school from `requireAuthorizedProfile` and ignore a forged body school ID ([`send-whatsapp/route.ts:31–48`](/C:/naysha-educore/naysha-educore/app/api/send-whatsapp/route.ts:31)). General notifications constrain student and parent queries by school ([`notifications/route.ts:30–50`](/C:/naysha-educore/naysha-educore/app/api/notifications/route.ts:30)); payment notifications constrain student, parent and enrollment to the payment’s school ([`notify/route.ts:44–74`](/C:/naysha-educore/naysha-educore/app/api/notify/route.ts:44)); homework filters enrollments and parents by authenticated school ([`homework/route.ts:99–116`](/C:/naysha-educore/naysha-educore/app/api/homework/route.ts:99)). Sender resolution queries only the exact school row and falls back to central credentials, never another school’s sender ([`whatsapp-cloud.ts:20–37`](/C:/naysha-educore/naysha-educore/lib/whatsapp-cloud.ts:20)).

**Limit:** These safeguards apply to record relationships and normal user requests. They do not close the internal service-wide secret bypass in R1. The central fallback itself does not select or copy another school’s token.

**Required action:** Resolve R1; retain school-scoped filters and tests.

### R9 — NOT VERIFIED: Live Meta, Redis deployment and production tenant configuration

**Classification:** NOT VERIFIED  
**Evidence:** No live service credentials or APIs were used. Actual v5 event shapes, Graph pagination, token fields, subscription propagation, coexistence behavior, Redis TTL/GETDEL behavior in the deployed instance, environment distribution and deployed Supabase policies remain unverified.

**Impact:** Passing mocks and local compilation cannot establish operational compatibility or production security configuration.

**Required action:** After R1 is resolved, validate with authorized non-production Meta and Redis assets and run cross-school route tests before any production rollout.

### R10 — PASS: Scope and working-tree review

**Classification:** PASS  
**Evidence:** Current branch is `feature/whatsapp-phase-1-remediation`. Tracked diff files are WhatsApp code, notification callers, report-card response handling, internal auth, sender/status paths and the test script. No SQL, migration, or environment file is in the tracked diff. Pre-existing untracked sitemap artifacts and earlier audit/implementation/review reports remain in the worktree; they were preserved. This review added only `NAYSHA_WHATSAPP_PHASE_1_1_INDEPENDENT_REVIEW.md`. `git diff --check` passed with Git line-ending normalization warnings only.

**Impact:** No unrelated source change was identified. The sitemap files are unrelated artifacts already present in the worktree; they are not part of the WhatsApp changes. Earlier reports are retained as historical records and were not edited.

**Required action:** None.

## ERP and regression review

- Admissions only records `confirmation_sent_at` after the shared helper confirms HTTP success and JSON `success:true`; the admission operation remains non-blocking on WhatsApp failure.
- Admission enquiry, teacher creation and homework use a non-throwing send helper and report failures without converting completed primary operations to errors.
- Payment/general notification paths expose `whatsappStatus` and errors. Student/parent/payment/enrollment queries are school-scoped, but internal `notify` remains cross-tenant reachable through R1.
- Retry does not recreate the payment record, but can create another notification log/send attempt. It remains non-idempotent under ambiguous provider timeouts (R7).
- Report-card UI requires both HTTP success and JSON `success:true`; sender success itself requires a provider message ID.

## Local checks

- `npm run test:whatsapp` — **21 passed, 0 failed**. The Node runner emitted the existing `MODULE_TYPELESS_PACKAGE_JSON` warning.
- `npx tsc --noEmit --incremental false` — passed.
- ESLint on the changed WhatsApp/auth/notification/report-card files and test file — passed without reported warnings/errors.
- `npm run build` — passed; Next.js compiled and generated all routes, including `/api/whatsapp/phone-selection`.
- `git diff --check` — passed; only line-ending normalization warnings.

`test_post_cleanup_verification.py` is a live Supabase audit and was not run. No migration, production API call, Meta request, message send, merge, commit or deployment occurred. The production build reported `.env.local` as an environment source but did not print values; no environment file was opened or inspected during this review.

## Required action before approval

Resolve R1 by preventing a service-wide internal secret from authorizing arbitrary cross-school reads/sends, and address R2 by binding encrypted token ciphertext to the pending signup/user/school/WABA context. Add route-level cross-tenant tests and encryption tamper/context tests. Re-review before authorized staging.

## Final decision

**NOT APPROVED**
