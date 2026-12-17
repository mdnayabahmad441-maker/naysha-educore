# NaySha EduCore — Phase 1 WhatsApp Critical Remediation Report

**Date:** 2026-12-16  
**Branch:** `feature/whatsapp-phase-1-remediation`  
**Result:** Phase 1 code changes implemented and locally verified. Production rollout is not performed and is blocked on environment setup and authorized Meta staging verification.

## Scope and safety

The work addresses critical WhatsApp Cloud API connection and tenant-safety issues in the repository. It did not change environment files, database schema or production records; contact Meta or Supabase; exchange real authorization codes; send WhatsApp messages; or deploy the application. The existing untracked audit and sitemap files were preserved. No commit was created.

## Changes made

### Graph API version

- Added a shared server-side Graph API version setting in `lib/whatsapp-meta-version.ts`. It defaults to `v23.0` and accepts an optional validated `WHATSAPP_CLOUD_API_VERSION` override.
- Updated callback, diagnostics and sending code to use the shared version. The Facebook SDK version is configured independently through `NEXT_PUBLIC_META_SDK_VERSION`, defaulting to `v23.0`.
- Version choice was based on Meta’s [Graph API version schedule](https://developers.facebook.com/docs/graph-api/changelog/versions): v19.0 has passed its support window, while v23.0 remains supported through October 8, 2027. Confirm compatibility in staging and revisit before that date; this is not a claim that v23.0 is the newest release.

### OAuth state and callback binding

- Connect now creates a cryptographically random state, binds it to the authenticated user and school, gives it a ten-minute lifetime, and places it in an HTTP-only cookie.
- State records are stored by hash in Upstash Redis and consumed atomically with `GETDEL`. Callback requires the same state in the cookie and request, validates the user/school binding, expiry and one-use property, and clears the cookie on terminal callback responses.
- Onboarding fails closed if Redis state storage is not configured or available. Configure `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` in each runtime before enabling this flow.

### Meta permissions and phone readiness

- Callback validates the token and required WhatsApp scopes, including granular access to the selected WABA; verifies the selected phone belongs to that WABA; and requires successful WABA app subscription.
- Standard Cloud API phone onboarding now requires a six-digit PIN and calls Meta’s phone registration endpoint, then verifies `CONNECTED` and `CLOUD_API` status before saving the connection.
- WhatsApp Business App coexistence is handled separately: the server checks Meta’s `is_on_biz_app` result and skips registration only for that path, then verifies Cloud API status.
- Existing phone access, test-connection, and status checks now distinguish verified readiness from saved credentials. Failure does not create a newly connected record.
- These steps follow Meta’s [Embedded Signup v5](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/version-5/), [Tech Provider onboarding](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-customers-as-a-tech-provider/), and [phone registration reference](https://developers.facebook.com/documentation/business-messaging/whatsapp/reference/whatsapp-business-phone-number/phone-number-registration). The deployed Meta app’s config must support the flow used here. Dashboard access, app review/Advanced Access, Tech Provider status, Business Verification, and actual account eligibility were not available to verify.

### Tenant sender selection and internal calls

- School sender selection now requires a connected row for the exact school plus live operational verification. A missing or unusable school sender falls back to the central sender when configured; school tokens are never copied between records.
- Removed a redundant provider status check from the send POST path so sender selection does not make the same set of Graph checks twice per send.
- Replaced the Supabase service-role key as the internal HTTP request credential with a distinct `INTERNAL_SERVICE_SECRET`, compared in constant time. Internal callers use that secret; it must be independently configured and distributed only to trusted server runtimes. Calls fail closed if absent.
- Disconnect uses a school-scoped delete helper. Provider errors returned to send callers are normalized, and a missing Meta message ID is no longer treated as a successful send.

### Tests

- Added `npm run test:whatsapp` and 11 focused Node tests covering central fallback, school isolation, incomplete connection fallback, expiring and single-use state, permission checks, registration request shape/PIN validation, webhook subscription, operational readiness, internal-secret separation, and school-scoped disconnect.
- This repository had no WhatsApp-specific baseline tests to run before the changes. The central-sender regression assertion was added and run after the changes; it is not represented as a pre-change test result.

## Verification performed

- `npm run test:whatsapp` — passed, 11 tests.
- `npx tsc --noEmit --incremental false` — passed.
- ESLint on the changed WhatsApp and auth modules and the new test file — passed with no reported errors or warnings.
- `npm run build` — passed; Next.js production compilation and route generation completed.
- `git diff --check` — passed. Git emitted only line-ending normalization warnings for edited files.

The Node test runner emits a `MODULE_TYPELESS_PACKAGE_JSON` performance warning while loading the TypeScript state module. Tests pass; package-wide module mode was left unchanged to avoid affecting the Next.js project configuration.

## Deployment prerequisites and remaining verification

Do not enable this build in a deployment until operators have:

1. Configured `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`, and a unique `INTERNAL_SERVICE_SECRET` for each intended environment. Keep the Supabase service-role key server-only and do not reuse it as the internal request secret.
2. Confirmed `META_APP_ID`, `META_APP_SECRET`, `META_WHATSAPP_CONFIG_ID`, production domains, and the Embedded Signup v5 configuration in Meta. `NEXT_PUBLIC_META_SDK_VERSION` and `WHATSAPP_CLOUD_API_VERSION` are optional overrides; defaults are v23.0.
3. Confirmed required permissions, account eligibility, WABA webhook subscription, selected phone’s registration/coexistence state, and approved template configuration using authorized staging assets.
4. Verified production Supabase Auth/PostgREST health and deployed database schema/RLS with an authorized operator. This code change adds no migration and cannot establish deployed policy state.
5. Run authorized staging onboarding and tenant-isolation checks, then make a consented test delivery and confirm its result before enabling school-wide sends.

This implementation does not add durable send queues, retries, rate limits, or a message-level delivery ledger. Those remain follow-up reliability work from the broader readiness audit. Live Meta settings, token durability, production Supabase health, template approval, and successful real delivery remain unverified.

## Working tree and rollback

The feature branch contains the source edits, focused tests, and this report. Pre-existing untracked files `NAYSHA_WHATSAPP_PRODUCTION_READINESS_AUDIT.md`, `sitemap-check.xml`, and `sitemap-headers.txt` remain untouched. To abandon this branch, switch back to the prior branch without deleting the working tree; preserve or commit the changes first if they are to be retained. No deployment or merge was performed.
