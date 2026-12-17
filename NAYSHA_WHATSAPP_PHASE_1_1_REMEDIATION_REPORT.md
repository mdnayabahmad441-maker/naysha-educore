# NaySha EduCore — WhatsApp Phase 1.1 Critical Remediation Report

**Date:** 2026-12-16  
**Branch:** `feature/whatsapp-phase-1-remediation`  
**Result:** **REMEDIATION COMPLETE — READY FOR INDEPENDENT REVIEW**

## Summary

Addressed both blockers and the requested Phase 1.1 warnings from the 2026-12-16 independent review. Signup no longer chooses the first phone in a WABA response. The admin explicitly confirms a server-listed phone before it can be registered, and the choice is immutable and bound to the authenticated user, school, and signup state. The WABA subscription must be observed through GET read-back, including bounded retries, before the database connection is saved.

Central sender fallback and school-level sender separation remain in place. ERP notifications remain non-blocking to the primary ERP write, report failure explicitly, and require a strict `{success:true}` response before counting a notification as sent. No deployment, merge, migration, production change, Meta/Supabase production request, or real message send occurred.

## Findings addressed

### B1 — Explicit, school-bound phone selection

- The prepare step exchanges the one-use authorization code server-side, resolves exactly one WABA from the authenticated Meta event or unique granted WABA scope, verifies the selected WABA access, and enumerates its phone numbers through all safe Graph pagination pages.
- When Meta’s event includes a phone ID, the server verifies it is in that WABA and limits the choice to that exact ID. When Meta returns WABA-only completion, the UI shows every verified phone as an explicit choice. It never infers intent from result ordering.
- The admin confirms the exact number through the authenticated `/api/whatsapp/phone-selection` route. Redis stores that selection with the hashed signup state and authenticated user/school. `SET NX` makes confirmation immutable; a different phone cannot replace it.
- The temporary access token required across the selection step is encrypted using AES-256-GCM with a key derived via HKDF from the server-side Meta app secret and app ID, then stored only in short-lived Redis state. It is never returned to the browser or logged. The final callback decrypts it server-side and consumes the selection once.
- Multiple WABA IDs are rejected unless the signup explicitly identifies one WABA; ambiguous phone or WABA selection fails closed. Pagination URLs are restricted to the expected Meta Graph host and phone-list path, with loop/page-count protection.
- The admin can cancel selection; PIN state is cleared on cancellation, failure, success, and when starting a new signup.

### B2 — Subscription read-back gate

1. The completion callback calls POST `/{WABA_ID}/subscribed_apps` and requires HTTP success plus `{success:true}`.
2. It then GETs the same edge and checks that the expected `META_APP_ID` appears in the returned app list.
3. If not yet visible, it retries with bounded delays (200, 400, 800, and 1,600 ms; at most five GET checks total).
4. A missing app, malformed response, request failure, or exhausted retries leaves onboarding incomplete and returns an error to the admin.
5. Phone registration and final phone operational checks must also pass. Only then does the callback persist `status: "connected"`.

This ordering also avoids registering a new phone when the WABA webhook subscription cannot be confirmed.

### W1 — Delivery outcomes

- Added a common non-throwing internal WhatsApp POST helper. It regards delivery as successful only when both HTTP `ok` and JSON `success === true` are present. A missing secret, invalid JSON, network failure, or provider failure returns a notification failure instead of escaping into the completed ERP operation.
- Admissions marks `confirmation_sent_at` only after strict success. Admission enquiries, teacher creation, and homework report failed notifications in server logs while keeping their main ERP actions non-blocking. Payment and general notification routes expose the notification status/error. Report-card UI now parses and requires `success === true` as well as HTTP success.
- Retry-notification checks the downstream HTTP and JSON result and returns an explicit failure when the retry cannot be authenticated or completed.

### W2 — Internal secret failure isolation

- No fallback to the Supabase service-role key was introduced. `INTERNAL_SERVICE_SECRET` remains the sole internal HTTP secret.
- Direct WhatsApp callers use the non-throwing helper, so missing internal auth cannot turn an already-persisted admission enquiry or teacher into a misleading overall ERP failure. Payment notification logs `failed` and returns its primary operation result. Retry notification returns explicit 503/502 failure rather than claiming success.

### W3 — PIN cleanup

- PIN input uses a password field, remains only in component state until submit, and is never logged or persisted.
- PIN state is cleared on success, callback failure, Meta CANCEL/ERROR, cancelled phone selection, and every new signup attempt. Tests include static guards for the terminal cleanup branches.

### W4 — Unambiguous WABA and phone resolution

- Removed implicit first-phone selection. Phone results are fully paginated and validated; explicit event phone IDs must be members of the selected WABA.
- The client rejects Meta completion events that contain multiple WABA IDs. If no WABA ID is present, the server accepts only one unique granted WABA; otherwise it asks the admin to restart and choose unambiguously.
- A selected phone can only be confirmed if it is among the current signup’s server-fetched choices. A Meta-supplied phone ID is pinned as the only allowed choice.

### W5 — Tenant ownership checks

- General notifications now verify that the student belongs to the supplied school before inserting the notification, and constrain the parent lookup to that same school.
- Payment notification constrains student, parent, and enrollment lookups to the payment’s school. Homework parent lookup is similarly school-scoped.
- Existing admin routes derive school IDs from the authenticated profile or from a school-scoped database record; report-card sends rely on the authenticated sender route’s profile-derived school.
- The internal secret helper remains in server route usage only; no browser code reads or receives it. The service-wide secret still represents a privileged internal trust boundary and must stay narrowly distributed.

## Files changed and reason

### WhatsApp onboarding and security

- `app/admin/settings/WhatsAppConnect.tsx` — selection/confirmation UI, explicit WABA ambiguity rejection, PIN cleanup, cancel flow.
- `app/api/whatsapp/callback/route.ts` — prepare/complete lifecycle, strict tenant/state binding, token verification, explicit phone choice, subscription read-back and final persistence gate.
- `app/api/whatsapp/phone-selection/route.ts` — authenticated immutable confirmation/cancel endpoint and server-side phone metadata check.
- `lib/whatsapp-phone-selection.ts` — paginated listing, WABA/phone choice validation, immutable confirmation, short-lived token encryption.
- `lib/whatsapp-phone-selection-store.ts` — Upstash Redis SET/GET/GETDEL adapter for encrypted temporary selection state.
- `lib/whatsapp-meta-onboarding.ts` — bounded POST plus GET subscription verification with retry delays.
- `lib/internal-service-auth.ts`, `lib/internal-api.ts` — strict, non-throwing WhatsApp send helper and existing dedicated internal-secret use.

### ERP notification and tenant checks

- `app/api/admission-enquiry/route.ts`, `app/api/admissions/route.ts`, `app/api/create-teacher/route.ts`, `app/api/homework/route.ts`, `app/api/notify/route.ts`, and `app/api/notifications/route.ts` — strict notification result handling without blocking the main ERP workflow; school-scoped referenced-record checks where relevant.
- `app/api/retry-notification/route.ts` — explicit retry failure response.
- `app/admin/exams/reportcard/page.tsx` — success requires both HTTP and JSON confirmation.
- `lib/whatsapp-tenant-db.ts` — reusable same-school record check, alongside existing school-scoped disconnect helper.
- `test/whatsapp-phase-1.test.mjs` and `package.json` — regression coverage and focused test command.

The earlier Phase 1 audit, implementation report, and independent review were preserved and not overwritten. No SQL/schema/migration file or environment file was changed.

## Tests and verification

- `npm run test:whatsapp` — **21 passed, 0 failed**. Coverage includes central fallback and school isolation; state binding; WABA ambiguity; explicit phone membership and immutable choice; pagination and unsafe URL rejection; token encryption; delayed/missing/error subscription read-back; strict internal notification success; missing secret isolation; PIN cleanup; disconnect isolation; and tenant ownership helper behavior.
- `npx tsc --noEmit --incremental false` — passed.
- `npx eslint` on all changed WhatsApp, notification caller, report-card, auth helper, and test files — passed with no warnings or errors.
- `npm run build` — passed. The new `/api/whatsapp/phone-selection` route compiled and the full Next.js route generation completed.
- `git diff --check` — passed. Git emitted only existing line-ending normalization warnings for edited files.

The only repository test command is `test:whatsapp`. `test_post_cleanup_verification.py` is a live Supabase audit that reads `.env.local` and makes REST requests; it was intentionally not run because this task prohibits production Supabase API contact. No credentials were read for the report.

## Remaining limitations and staging prerequisites

- Actual Meta Embedded Signup v5 event payloads, multi-number selection, Graph pagination, registration/PIN behavior, coexistence, app subscription visibility delay, and production-domain cookie behavior require authorized staging assets. No live Meta call was made.
- Configure `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`, `INTERNAL_SERVICE_SECRET`, and the existing Meta app/config settings in the staging runtime. Keep the internal secret distinct from `SUPABASE_SERVICE_ROLE_KEY` and server-only.
- Redis stores the temporary Meta token only in encrypted form with a five-minute TTL; after a failure during the final provider/database sequence, the admin may need to restart Embedded Signup. The connected DB token remains subject to the existing token lifecycle limitations; this work adds no refresh/rotation system.
- This change does not add a durable notification queue or provider delivery ledger. ERP notifications are explicitly reported/logged but remain best-effort.
- No migration was needed. Production Supabase schema/RLS health, Meta account approval/scopes/templates, and live delivery remain unverified.

## Safety, Git status, and uncommitted changes

- Current branch is `feature/whatsapp-phase-1-remediation`.
- No deployment, merge, commit, migration, production environment/record change, Meta/Supabase production API call, or real WhatsApp message occurred.
- The production-readiness audit, Phase 1 implementation report, Phase 1 independent review, and pre-existing sitemap artifacts remain untouched. The earlier independent review’s NOT APPROVED decision is historical; this report records the remediated work for a fresh independent review.
- All Phase 1 and Phase 1.1 changes remain uncommitted on the feature branch. The independent review report remains present and is not modified.

**Final status: REMEDIATION COMPLETE — READY FOR INDEPENDENT REVIEW**
