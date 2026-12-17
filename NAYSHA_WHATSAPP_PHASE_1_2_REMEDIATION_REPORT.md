# NaySha EduCore — WhatsApp Phase 1.2 Security Remediation Report

**Date:** 2026-12-17  
**Branch:** `feature/whatsapp-phase-1-remediation`  
**Status:** **REMEDIATION PARTIAL — BLOCKERS REMAIN**

## Summary

Implemented the main Phase 1.2 code changes for findings R1, R2, R7 and R5. Internal WhatsApp calls now use short-lived, HMAC-signed claims containing a named service and school ID, verified against route-specific service allowlists. User-facing status requests derive their school from the authenticated profile. Payment notification requests verify the payment belongs to the claim/profile school and load its student, parent and enrollment using that same school. The old service-role-key HTTP fallback was removed.

Temporary Meta access tokens now use AES-256-GCM with canonical JSON-array AAD containing the SHA-256 signup-state hash, authenticated user ID, school ID and WABA ID. Retry responses report payment-operation status separately from notification delivery status. Terminal onboarding failures consume temporary pending and confirmation records; transient phone lookup network errors retain their short TTL state for retry.

The implementation is **partial** because the requested route-level integration tests were not added. The new automated coverage verifies the signed-claim policy and encryption tampering/context handling, but it does not invoke the Next.js route handlers with a mocked database to demonstrate the requested School A/School B cases end to end. Staging credentials/configuration also remain to be provisioned and verified. No production service was contacted.

## R1 — Internal tenant authorization

### Changes

- Replaced the shared raw-secret header with signed claims in `lib/internal-service-auth.ts`. Claims include `service`, `schoolId`, a 60-second expiration and a random nonce. HMAC-SHA-256 verification uses constant-time signature comparison.
- Added route-specific service allowlists. `/api/send-whatsapp` accepts only the named internal sending services, and `/api/notify` accepts only `payment-retry` for internal requests. An invalid internal header is rejected rather than falling back to user authentication.
- Each internal send call now supplies an explicit service identity and school ID. The API rejects a body school that differs from the signed school claim.
- `/api/send-whatsapp` GET now requires an authenticated user and derives the school from that profile. A supplied different `schoolId` is forbidden.
- `/api/notify` requires the payment school to match the internal claim or authenticated admin. The student must exist in that school; parent and enrollment lookups are constrained by payment student and school, and class lookup is also school-scoped.
- The shared service-role-key HTTP authentication fallback has been removed. `SUPABASE_SERVICE_ROLE_KEY` is not used by internal WhatsApp authentication.

### Internal caller identities

Configure separate server-only credentials for these service names:

| Service claim | Environment variable | Call path |
| --- | --- | --- |
| `admission-enquiry` | `INTERNAL_WHATSAPP_SECRET_ADMISSION_ENQUIRY` | Admission enquiry welcome send |
| `admissions` | `INTERNAL_WHATSAPP_SECRET_ADMISSIONS` | Admission confirmation send |
| `teacher-creation` | `INTERNAL_WHATSAPP_SECRET_TEACHER_CREATION` | Teacher account notice |
| `homework` | `INTERNAL_WHATSAPP_SECRET_HOMEWORK` | Homework parent notices |
| `notifications` | `INTERNAL_WHATSAPP_SECRET_NOTIFICATIONS` | Authenticated general/payment notification send to the sender route |
| `payment-retry` | `INTERNAL_WHATSAPP_SECRET_PAYMENT_RETRY` | Retry route to payment notification route |

Use independent high-entropy values. Do not send these credentials to browser code and do not substitute the Supabase service-role key. Deployments without the required secret fail closed for that caller.

### Coverage and remaining gap

Automated tests verify that signed School A claims do not match School B, forged claims fail signature verification, and route-specific service allowlists reject an unauthorized caller identity. The payment route has school-constrained record queries and checks payment school against the signed claim.

The required route-level negative integration cases were **not** implemented: School A send through School B sender, status read, payment notification, forged tenant body, mismatched payment/student/parent, and successful legitimate School A request. The source code and helper tests are not a substitute for invoking the route handlers with mocked authentication/database dependencies. This is the primary reason for the partial status; add and run those tests before independent approval.

## R2 — Token encryption context binding

- Added `WhatsAppTokenContext` and `signupStateHash()` in `lib/whatsapp-phone-selection.ts`.
- AAD is encoded as a JSON array with a version label and the signup state hash, user ID, school ID and WABA ID. JSON array encoding avoids ambiguous concatenation. No plaintext token or secret is included.
- Both phone-selection confirmation and final callback decryption use the same authenticated server-side context. Missing context, a context mismatch, or an altered GCM tag/ciphertext fails decryption.
- Nonces remain generated using `randomBytes(12)`; the GCM authentication tag is verified by Node crypto during finalization. Key derivation remains HKDF-SHA-256 to 32 bytes using server-side Meta app credentials.
- Tests cover same-context decryption, altered ciphertext, altered tag, changes to state/user/school/WABA context and cross-record ciphertext substitution.

## R7 — Retry delivery semantics

- `/api/notify` now returns `paymentOperationStatus: "completed"` independently from `notificationStatus` (`sent`, `failed` or `skipped`) and the compatibility `whatsappStatus` field.
- `/api/retry-notification` forwards the explicit status. The payment UI only reports delivery success when `notificationStatus === "sent"`; missing/skipped/failed status is surfaced as a notification result instead of being treated as delivered.
- Retry validates that the referenced log is a payment log with a nonempty payment reference. It does not create another payment record.
- No provider-level idempotency is claimed. A timeout after Meta accepted a message may still lead a subsequent retry to send a duplicate. Durable deduplication would require a queue/ledger or schema work and is outside this phase; no migration was introduced.

## R5 — Temporary state cleanup

- Final callback exceptions consume the state-keyed pending selection and confirmation records.
- Phone-selection cancellation removes both records. Expired/mismatched pending state, terminal Meta verification failure and token-context authentication failure clear both records.
- A network exception during phone lookup remains retryable until the existing five-minute TTL. Signup state retains its existing ten-minute TTL. Atomic `GETDEL` consumption and immutable Redis `SET NX` confirmation remain in place.

## Files changed for Phase 1.2

- `lib/internal-service-auth.ts` — signed service/tenant claims and strict internal POST helper.
- `lib/api-auth.ts` — removed legacy service-role-key internal request check.
- `app/api/send-whatsapp/route.ts` — profile-derived GET tenant and signed-claim POST tenant enforcement.
- `app/api/notify/route.ts` — payment tenant authorization, scoped related-record checks, explicit delivery status.
- `app/api/notifications/route.ts` — user-only tenant derivation and signed sender call.
- `app/api/retry-notification/route.ts` — payment-retry identity and explicit status forwarding.
- `app/api/admission-enquiry/route.ts`, `app/api/admissions/route.ts`, `app/api/create-teacher/route.ts`, `app/api/homework/route.ts` — explicit internal service identity and school on sender calls.
- `app/api/whatsapp/callback/route.ts` and `app/api/whatsapp/phone-selection/route.ts` — AAD context binding and cleanup.
- `lib/whatsapp-phone-selection.ts` — canonical AAD and state hash helpers.
- `app/admin/payments/page.tsx` — explicit delivery status check.
- `test/whatsapp-phase-1.test.mjs` — signed claim and cryptographic tampering/context tests.

Earlier Phase 1/1.1 changes, reports, sitemap artifacts and other untracked work were preserved. The broader worktree contains prior WhatsApp implementation changes as well; the file list above identifies this phase's edits, not every current worktree change.

## Checks and results

- `npm run test:whatsapp` — **21 passed, 0 failed**. Existing Node `MODULE_TYPELESS_PACKAGE_JSON` warning remains.
- `npx tsc --noEmit --incremental false` — passed.
- ESLint on the changed API, auth, crypto, UI and test files — passed with no lint findings.
- `npm run build` — passed; Next.js compiled and generated routes.
- `git diff --check` — passed after removing a trailing blank line; Git still emits line-ending normalization warnings for existing edited files.
- No other test scripts were found in `package.json`; no live Supabase audit was run.

## Limitations and prerequisites

- Add the route-level tenant-isolation integration tests listed above. Current tests exercise authorization/crypto helpers, not full route/database behavior.
- Configure the six distinct `INTERNAL_WHATSAPP_SECRET_*` values in the server runtime and deployment secret store. Confirm they are absent from browser bundles.
- Test actual internal call flows in an isolated staging environment. This review/remediation made no Meta or Supabase API requests, so Meta event, delivery, and deployment behavior remains unverified.
- The short-lived signed claims are replayable during their 60-second lifetime; they are scoped to service, endpoint allowlist and school, but no distributed nonce-replay store was added. If replay prevention is required for internal callers, add an atomic nonce-consumption mechanism before production rollout.
- Ambiguous provider timeouts may still produce duplicate notification sends. No schema, migration, queue or provider idempotency feature was added.

## Git and safety status

- Branch remains `feature/whatsapp-phase-1-remediation`.
- No commit, merge, deployment, migration, production configuration change, production Meta/Supabase call or real WhatsApp send occurred.
- `.env.local` was reported by the build tool as an environment source; no values were opened, read or printed in this work.
- Existing reports and untracked files were preserved. The remediation report is newly created and source changes remain uncommitted on the feature branch.

## Final status

**REMEDIATION PARTIAL — BLOCKERS REMAIN**
