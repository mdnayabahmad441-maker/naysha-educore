# NaySha EduCore — WhatsApp Cloud API Production Readiness Audit

**Audit date:** 2026-12-16  
**Scope:** Read-only repository and configuration-reference review. No Meta onboarding, production API calls, real message sends, DB writes, migrations, builds, lint runs, or deployments were performed.  
**Overall status: NOT PRODUCTION READY.**

The repository contains the expected multi-tenant shape (one credential record keyed by school, server-side sender selection, admin onboarding UI, admin-only connection routes, and RLS hardening). But the implementation does not currently establish a production operational connection end-to-end: sending uses expired Graph API v19.0; the callback never performs phone registration; setup can be persisted without proving required scopes or successful app subscription; state-cookie checks are optional and nonce is not bound to or compared with a request value; status reports “connected” based on a non-empty phone display string; and webhook status handling logs rather than retaining message-level delivery history. Meta account readiness and current Supabase service health cannot be established from local source.

## A. Executive Summary

| Area | Result | Summary |
|---|---|---|
| School sender isolation | WARNING | Lookup and writes are scoped by authenticated school ID, but service-role internal trust and broader route validation deserve hardening. |
| Embedded Signup | FAIL | Code flow exists, but state is not mandatory/nonce-verified, required scopes are only warned about, phone registration is absent, subscription is non-fatal, and DB persistence can imply readiness prematurely. |
| Message delivery | FAIL | Shared sender pins v19.0, which Meta’s current version table marks expired May 21, 2026. It has no timeout/retry/rate-limit/idempotency layer and treats HTTP success without checking `messages` payload. |
| DB credential exposure | WARNING | RLS migration blocks anon and scopes authenticated SELECT; server API responses do not intentionally return access tokens. Service-role usage bypasses RLS, so correctness depends on every route enforcing tenant scope. |
| Webhooks | WARNING | GET challenge and POST HMAC signature checks exist. Webhook events only update a coarse per-number “last event” field; no message-level history or idempotency. |
| External readiness | NOT VERIFIED | App review/access, Tech Provider eligibility, Business Verification, webhook subscription/configuration, templates, number registration, credentials, and live Supabase health require dashboard access. |

At the audit date, Meta lists Graph API v27.0 as latest and v23.0 available until October 8, 2027; v19.0 ended May 21, 2026. The library’s send endpoint is therefore a P0/P1 operational blocker in the current date context. These version facts are based on Meta’s [Graph API version table](https://developers.facebook.com/docs/graph-api/changelog/versions) and [platform versioning documentation](https://developers.facebook.com/docs/graph-api/guides/versioning). The repository is read-only evidence; no endpoint was exercised.

## B. Feature-by-feature status

### 1. Meta Developer App readiness — NOT VERIFIED

- **Implemented:** SDK login config supplies an app ID and Embedded Signup config ID from server environment; callback exchanges the authorization code using a server-side app secret. Source references required WhatsApp scopes and logs scope diagnostics.
- **Not established:** App is in Live mode; app review/Advanced Access approved; business verification complete; tech provider requirements satisfied; requested scopes enabled on the exact config; production domains and OAuth settings correct; webhook product/fields subscribed; business portfolio permissions or payment/account eligibility.
- Source cannot confirm Standard vs Advanced Access or approval status. Do not treat scope names in code or debug logs as approval.
- Meta’s Embedded Signup docs describe partner/Tech Provider onboarding and associated registration/subscription steps; verify the exact current flow and config in the [Meta Embedded Signup documentation](https://www.postman.com/meta/whatsapp-business-platform/documentation/du6gzjv/embedded-signup).

### 2. Embedded Signup flow — FAIL

- The browser loads the Facebook JS SDK, initializes it with Graph API v23.0, calls `FB.login` using `config_id`, `response_type: code`, and `override_default_response_type: true`, and captures `WA_EMBEDDED_SIGNUP` FINISH data.
- `/api/whatsapp/connect` is admin-authenticated and sets a 10-minute, HTTP-only state cookie with `Secure` in production and `SameSite=Lax`.
- Callback code exchange is server-side and does not send `redirect_uri`; this is consistent with the JS SDK flow as implemented, but must be tested against the exact Meta configuration.
- Cookie validation has a critical weakness: absent cookie is accepted; if present, only a non-empty nonce and matching school ID are checked. The nonce is not generated per attempt for comparison or sent in/validated against a callback request. There is no callback replay/idempotency record. Authorization codes are naturally single-use, but this alone does not provide app-level replay handling.
- `resolvePhoneNumber` accepts client-supplied WABA/phone IDs and verifies phone access with Meta. If phone ID is absent, it selects the first number returned for a WABA rather than requiring an explicit selection. WABA resolution can fall back to granular token scopes.
- The callback logs missing WhatsApp permissions but continues; subscription to `/{WABA_ID}/subscribed_apps` is non-fatal; then the access token and IDs are persisted. It does not call `/{PHONE_NUMBER_ID}/register`, check registration state, or require subscription success before marking the setup usable.
- DB writes are update-or-insert and school-scoped, but a select error is only warned about; a later insert may fail or duplicate depending on deployed constraints.
- **Conclusion:** a school may complete the UI flow and receive a success toast without the number being registered and usable for API sends. Operational onboarding without support intervention is not demonstrated.

Meta documents phone registration as a separate API operation and says signup numbers must be registered within 14 days; see [Meta’s Register Phone Number endpoint](https://www.postman.com/meta/whatsapp-business-platform/http-request/13382743-da7a1009-01a6-4012-9e97-c9e887aa7223). The account-specific applicability (including flow variant/coexistence) needs verification.

### 3. API versions — FAIL

| Request family | Source version | Finding |
|---|---:|---|
| Shared send, status metadata | hard-coded v19.0 | Expired May 21, 2026 according to Meta’s current version table. |
| Embedded Signup JS SDK | v23.0 | SDK setting, not a universal Graph API setting. Confirm compatibility with current Embedded Signup config/flow. |
| Callback Graph calls | `WHATSAPP_CLOUD_API_VERSION` or v23.0 | Currently within Meta’s listed availability through Oct 8, 2027. |
| Connection test Graph calls | `WHATSAPP_CLOUD_API_VERSION` or v23.0 | Same version as callback. |
| Webhook | no Graph API calls | Uses Meta signature validation. |

Affected files: `lib/whatsapp-cloud.ts`, `app/api/whatsapp/callback/route.ts`, `app/api/whatsapp/test/route.ts`, `app/admin/settings/WhatsAppConnect.tsx`. Recommended strategy: one validated server-side version constant/config shared by all server Graph calls; keep the Facebook SDK version independently selected according to Meta’s SDK guidance; pin versions, monitor retirement dates, run mocked contract tests and a controlled staging integration before upgrading. Do not blindly use “latest” without regression testing.

### 4. Database and Supabase — WARNING / NOT VERIFIED LIVE

- `meta_whatsapp_setup.sql` defines `school_whatsapp` with `school_id` primary key and FK to `schools(id)` with cascade delete; token, phone ID, WABA ID, display number, display name, status, webhook summary, and timestamps. Thus one row per school is enforced. A phone-number uniqueness constraint, token expiration/refresh metadata, granular permission state, and explicit connection state model are absent in this setup SQL.
- `20260929_security_rls_hardening.sql` enables and forces RLS, revokes anon rights, grants authenticated/service-role table rights, and adds an authenticated SELECT policy requiring own school and admin role. `20260929_cleanup_legacy_rls_policies.sql` removes an old broad service-role policy. RLS does not constrain the service-role client, so API authorization remains essential.
- The app uses `supabaseAdmin` in server routes. Status returns IDs/display metadata but not token. The token is persisted in plaintext in the database; at-rest encryption, key rotation, and backup access controls are external operational controls and not established here.
- Callback and diagnostics logs include phone/account identifiers and Meta error messages/scopes/targets. Sender logs Meta response JSON. No access token is deliberately logged in reviewed code, but logging should be minimized/redacted and tested against actual provider error payloads.
- Token expiry/refresh: no stored expiration timestamp or refresh job is visible. Meta token lifetime/revocation behavior and the actual token class must be verified from debug-token responses in an authorized environment; source does not establish durable credentials.
- **Live Supabase health:** not checked. The previously reported Auth/PostgREST unhealthy dashboard state is historical user-provided context; this audit cannot confirm current state. WhatsApp auth depends on Supabase Auth `getUser`, profile/school lookups depend on PostgREST, and connection/sending depend on PostgREST DB access via service role. Auth or PostgREST outage can block both connect and sends. RLS live state/migration deployment also cannot be confirmed from local files.

### 5. Message sending — FAIL

- Shared sender selects the row by exact `school_id`, then can fall back to central credentials if the school row is absent or not considered fully verified. However, `/api/send-whatsapp` pre-checks `getWhatsAppCloudStatus`: an incomplete school row reports `configured:false`, so the route returns 503 before shared sender fallback runs. With no row, central fallback status is configured and can proceed. It never copies tokens between schools. Disconnect deletes only the authenticated school row, preserving other tenants.
- Authenticated `/api/send-whatsapp` requests derive school ID from the verified profile and ignore a forged body school ID. Internal requests bypass profile auth when `x-internal-service-key` equals `SUPABASE_SERVICE_ROLE_KEY`; internal requests can supply arbitrary school IDs. That key is highly privileged and used as an application request secret. A leak compromises broad Supabase access and allows cross-tenant sender selection. Prefer a distinct, narrowly scoped internal secret or signed service identity and minimize its distribution.
- `GET /api/send-whatsapp` lets an authenticated admin/teacher query only their school status; internal requests may choose a school ID.
- Indian phone normalization is permissive: 10 digits get `91`; `91` plus 10 digits passes; any >10 digit number passes, including malformed lengths and invalid country-code cases. Not a full E.164 validator.
- Every normal send is a template send: free-form `message` becomes the sole body parameter for `school_notice`. `variables` callers specify name and parameters, but language remains default `en`; callers cannot set language through the route. Variable count/format is not checked against template schema.
- Sender does not set timeout, retry policy, rate limit, queue, or idempotency key. A timeout/retry at caller or platform boundary can produce duplicates. No consent/opt-out enforcement found in sender; privacy/terms put consent responsibility on school.
- Sender tests only `response.ok`, logs JSON response, and can return HTTP 200 with `messageId: null` if Meta returned a 2xx body without a `messages` array. The route also converts many Meta/template errors to HTTP 200 with `{success:false}`. Callers are inconsistent about inspecting response JSON, leading to false-success behavior.

**All shared sender callers found:**

| Workflow | Caller |
|---|---|
| Admission enquiry / welcome | `app/api/admission-enquiry/route.ts` |
| Admission confirmation | `app/api/admissions/route.ts` |
| Homework assigned to class parents | `app/api/homework/route.ts` |
| New teacher credentials notice | `app/api/create-teacher/route.ts` |
| Payment receipt/reminder notification | `app/api/notify/route.ts` (admin payment screen triggers this flow) |
| General student notification | `app/api/notifications/route.ts` |
| Report card | `app/admin/exams/reportcard/page.tsx` |

Attendance UI and other terms found by text search do not necessarily invoke the shared send route. The report card caller and each route must be checked for actual payload/response behavior before claiming full coverage.

### 6. Template readiness — NOT VERIFIED / WARNING

- Default template is `school_notice`, language `en`, with one text parameter for free-form message. `WHATSAPP_TEMPLATE_NAME` can override the default centrally; POST body can override template name. There is no school-specific template registry or per-workflow template mapping.
- `notify` supplies `school_notice` and `[whatsappMessage]`. `notifications` supplies `school_notice` and `[message]` even though the standalone message includes school name/title. Other workflows send a message and use the default template wrapper. The report-card route must be audited against its exact body and recipient logic; template readiness cannot be inferred from its button alone.
- No code verifies template existence, approval status, parameter count/order, category, language variant, or current quality status with WhatsApp Manager. A template mismatch is a delivery failure. No evidence that `school_notice` exists or is approved.
- Supported practical content is currently one general template body; multiple distinct approved templates for admission, homework, attendance, fees and report cards are not modeled. Templates may be customized by passing name and variables per request, but this is not a controlled/validated registry.

### 7. Webhooks and delivery tracking — WARNING

- GET checks `hub.mode=subscribe` and exact `WHATSAPP_VERIFY_TOKEN`, returning challenge as text.
- POST validates `X-Hub-Signature-256` against raw body with HMAC-SHA256 and timing-safe equality before parsing; this is a positive control.
- Events parse `metadata.phone_number_id`, message status, recipient, and inbound messages, then store only a summary in `school_whatsapp.last_webhook_status` and update last-event timestamp. Mapping is by phone-number ID. WABA ID from the entry is not persisted/validated against the school record.
- No message ID, recipient, school ID audit row, sender ID history, status transition, event timestamp, error code/description, sent/delivered/read timestamps, or deduplication key is stored. Multiple events overwrite the same summary; duplicate events are not explicitly idempotent. No delivery retry queue exists (Meta webhook retry is external behavior; app always responds success after persistence attempt even if DB update logs an error).
- Status route returns `lastWebhookAt` and `lastWebhookStatus` as `null` because shared status helper hardcodes both to null; webhook-maintained fields are not selected there. UI therefore cannot show real webhook health.

### 8. Multi-tenant security — WARNING

| Scenario | Code-inspection result |
|---|---|
| School A/B connect different numbers | Callback’s `schoolId` comes from authenticated profile; DB query/update/insert scopes by this ID. Per-school records are separated by primary key. |
| A/B send | Sender query filters exact supplied school ID; normal client requests derive ID from auth profile. |
| A disconnects | DELETE filters authenticated `school_id`; B record unaffected. |
| A attempts to read B status | Status route uses authenticated profile school ID; no request ID is accepted. |
| Teacher tries other school | Auth profile derives teacher school; send/status routes use it. Connection management routes require admin. |
| Unauthenticated send | Rejected unless caller has internal header equal to service-role key. |
| Forged school ID in normal request | Ignored in send route in favor of authenticated profile. Other app routes that call notification APIs need independent review; not proven safe by sender alone. |
| Internal impersonation | Internal caller can supply a school ID; safety depends on secrecy of the Supabase service-role key and correct caller logic. Key equality makes this a high-impact trust boundary. |

No live cross-tenant tests were run. The migration’s policy is positive evidence for direct client access control but is not proof of deployed RLS. Super-admin internal routes and notification producers are outside the direct WhatsApp route boundary and should be included in full regression tests.

### 9. Onboarding UX — WARNING

- UI explains Meta business portfolio account requirement, selected phone/account after connection, fallback sender, test, reconnect, and disconnect confirmation.
- UI does not show a genuine persisted state machine, token expiry, number registration status, webhook subscription status, or granular granted permissions. `connected` is based on backend `configured` plus source `school`; backend `configured` is simply token + phone ID + display number that is not `ID:`. It does not mean registered or that a template send succeeded.
- Callback success toast claims the school number is active before a send test. The “Test Connection” route performs token/WABA/phone GET checks (not a real delivery) and can have a swallowed WABA network exception; it does not test send permission with a harmless non-mutating check or delivery.
- Status helper’s webhook fields are hardcoded null. Authorization-required screen is only used when token+phone ID exist but display phone is missing/placeholder.
- Recommend states: `not_connected`, `onboarding`, `authorization_required`, `phone_verification_required`, `registration_required`, `subscribing`, `verifying`, `connected`, `connection_error`, `disconnected`; only mark connected after verified scopes, registered phone state, required subscription, and a successful operational validation.

### 10. Testing and verification — NOT RUN / BLOCKED

- No WhatsApp-focused unit or mock integration tests were identified in the reviewed repository. Existing Python phase reports include historical claims for disconnected graceful behavior and mark live external send as blocked; they are not current proof.
- No tests, lint, or build were run during this read-only audit. They were not needed to establish the static blockers and a local build could write generated artifacts. No live credential-dependent checks were attempted.
- Blocked checks: actual app/config permissions and scopes; token class/expiry; selected number registration; template approval; webhook subscription; current Auth/PostgREST availability; actual sender delivery; current deployed schema/RLS.

### 11. Operational and documentation state — WARNING

- Marketing copy describes automated WhatsApp delivery and high open rates; these are not verified by source audit. Historical reports refer to credentials pending and live send blocked, so historical reports must not be treated as current live status.
- `README.md` and `.env` references do not establish what is configured in deployment. Local `.env.local` was not read or printed to avoid exposing secrets.
- `whatsapp-web.js` exists as a package dependency, but the reviewed production flow is Cloud API. No evidence found that it participates in this sender path; remove or document it only after a separate dependency audit.

## C. Critical blockers

| Priority | Blocker | Why it blocks readiness |
|---|---|---|
| P0 | v19.0 is expired while the shared sender pins it | Message sends use an API version no longer listed as available. Must validate a supported version in staging before production. |
| P1 | Phone registration is absent after Embedded Signup | Meta documents a registration operation; code can persist a selected phone without making it API-send ready. |
| P1 | Callback accepts missing state cookie and does not validate nonce | CSRF/session binding and callback replay safeguards are incomplete. |
| P1 | Permission check is warn-only and webhook subscription is non-fatal | Incomplete authorization may be presented as successful connection. |
| P1 | “Connected” is inferred from display phone presence | State can be green despite unregistered phone, insufficient send permission, expired token, or failed template delivery. |
| P1 | Template is assumed, not verified; all payloads are forced through it | A missing/unapproved/wrong-language/wrong-parameter template prevents normal messages. |
| P1 | Fallback status discrepancy | An incomplete school row makes `getWhatsAppCloudStatus` return `configured:false` and `source:"school"`; the send route rejects before the sender can choose central fallback. With no school row, central fallback can work. UI also reports fallback inactive for the incomplete-row case. Clarify policy and make status/send selection consistent. |
| P2 | Meta/provider errors and IDs may be exposed in logs/API responses | Debug details include asset IDs and scopes; provider errors may be returned to callers. Redact and normalize. |
| P2 | No sender timeout/retry/idempotency/rate limiting | Reliability, duplicate-send, and cost/abuse exposure. |
| P2 | No persistent message delivery ledger; UI webhook health fields are null | No operational proof or support trail for queued/sent/delivered/read/failed messages. |
| P2 | Supabase Auth/PostgREST health not verified | These are direct dependencies for authentication, credential reads/writes, and status/send requests. |

## D. Code findings

Line numbers refer to the local source as inspected on 2026-12-16.

| ID / priority | File and relevant lines | Problem and impact | Recommended correction |
|---|---|---|---|
| F01 / P0 | `lib/whatsapp-cloud.ts:3-4, 163-170` | Send endpoint pins expired v19.0. | Centralize a supported Graph API version and validate all WhatsApp calls against Meta’s changelog in staging before rollout. |
| F02 / P1 | `app/api/whatsapp/callback/route.ts:171-187` | Cookie is optional; nonce only checked for non-empty, not against server-held attempt state. Callback replay/CSRF binding is incomplete. | Require state cookie, compare high-entropy single-use state bound to authenticated school and signup attempt, expire/consume it on every outcome. |
| F03 / P1 | `app/api/whatsapp/callback/route.ts:214-244, 249-265` | Scope diagnostics warn only; WABA webhook subscription failure is non-fatal. | Require all scopes needed by the configured path and successful subscription; persist explicit failed/incomplete state. |
| F04 / P1 | `app/api/whatsapp/callback/route.ts:246-311` | No phone registration/readiness check before persistence and success response. | Implement current Meta-required registration/verification workflow for supported signup variant; verify registered state before marking usable. |
| F05 / P1 | `lib/whatsapp-cloud.ts:48-64, 68-85`; `app/api/whatsapp/status/route.ts:11-33`; `app/api/send-whatsapp/route.ts:50-59` | Configured/connected inferred from token/IDs/display string; does not inspect token validity, phone registration, permission, or webhook state. An incomplete school row suppresses central fallback because the route rejects `configured:false` before sender selection. | Use explicit state transitions driven by successful Meta checks; apply and report fallback consistently for absent or unusable school connections if that is the approved policy. |
| F06 / P1 | `lib/whatsapp-cloud.ts:150-182`; `app/api/send-whatsapp/route.ts:64-82` | Template input unvalidated; HTTP 200 API error mapping and sender accepts missing `messages` response. | Validate payload/template; map provider errors to appropriate non-2xx codes; require a provider message ID for success; callers inspect structured outcome. |
| F07 / P1 | `lib/api-auth.ts:177-184`; `app/api/send-whatsapp/route.ts:31-48` | Internal privilege is keyed to the Supabase service-role key; internal requests may choose any school ID. A leaked key enables broad DB access and tenant sender impersonation. | Use a distinct internal credential with rotation, or signed service-to-service auth and explicit caller-side tenant authorization. Do not reuse DB superuser credentials. |
| F08 / P2 | `lib/whatsapp-cloud.ts:112-120` | Phone validation accepts arbitrary strings longer than 10 digits. | Parse with strict E.164/country-aware validation and reject malformed numbers before provider calls. |
| F09 / P2 | `lib/whatsapp-cloud.ts:163-182`; callers table below | No timeout, retry policy, idempotency, queue, or rate limiting; retries can duplicate sends and one slow provider call can hang request processing. | Add bounded timeout, durable queue/outbox, controlled retry with idempotency, per-school limits, and backpressure. |
| F10 / P2 | `lib/whatsapp-cloud.ts:172-179`; `app/api/whatsapp/callback/route.ts:95-105, 229-239, 313-318`; `app/api/whatsapp/test/route.ts:52-59, 78-90` | Logs and API errors include raw provider details/asset identifiers/recipient information. | Redact identifiers/phone numbers and avoid returning raw provider messages to client; retain safe correlation IDs. |
| F11 / P2 | `app/api/whatsapp/webhook/route.ts:35-47, 52-72, 88-121`; `lib/whatsapp-cloud.ts:55-62` | Coarse status overwrites; no idempotency or delivery ledger; status getter reports webhook fields as null. | Persist normalized status events with unique provider event/message keys, tenant mapping and timestamps; expose actual health state. |
| F12 / P2 | `meta_whatsapp_setup.sql:1-29` | No phone-number unique constraint, token expiry, or scope/registration state. | Add schema only after design approval; record token metadata/state and prevent unintended cross-tenant duplicate sender binding where business policy requires. |
| F13 / P2 | `app/admin/settings/WhatsAppConnect.tsx:57-71, 136-167` | UI claims active after callback and has only connected/authorization-required/central status branches; omits registration and webhook readiness. | Tie UI to backend explicit lifecycle states and show which checks passed/failed. |
| F14 / P2 | `app/api/whatsapp/test/route.ts:63-99, 102-163` | WABA network errors are swallowed; test checks API reads, not registration or send/template readiness. | Distinguish test failure from inconclusive network condition and label this as credential/access check unless full operational readiness is proven. |
| F15 / P2 | `app/api/whatsapp/connect/route.ts:14-19`; callback `:321-327` | Cookie uses `SameSite=Lax`, Secure only in production (appropriate in dev), but cookie expiration is not explicitly enforced by callback beyond browser expiry and cookie is not consumed on every error path. | Enforce server-side issued-at/expiry and single-use state; clear cookie on success and failure. |

Other caller behavior to correct as part of F06/F09:

| Caller | Relevant location | Response behavior |
|---|---|---|
| Admission enquiry | `app/api/admission-enquiry/route.ts:154+` | Fetch result handling should be confirmed; source logs caught failure but no durable send state. |
| Admission confirmation | `app/api/admissions/route.ts:126-159` | Non-blocking send; inspect JSON `success` as well as HTTP status. |
| Homework broadcast | `app/api/homework/route.ts:78-145` | Fire-and-forget; per-parent fetch ignores HTTP status/body; no queue or recipient-level result. |
| Teacher creation | `app/api/create-teacher/route.ts:113-133` | Awaits fetch but ignores status/body; teacher creation can appear successful despite delivery error. |
| Payment notice | `app/api/notify/route.ts:98-143` | Checks `res.ok && json.success !== false`, logs only coarse result; stores a separate `notifications_log` record, not provider message ID. |
| General notification | `app/api/notifications/route.ts:42-76` | Checks JSON success; provider message ID is not saved. |
| Report card | `app/admin/exams/reportcard/page.tsx:403-445` | UI route caller; inspect exact response JSON handling as part of remediation; no shared delivery ledger. |

## E. Meta Dashboard checklist

The following are **NOT VERIFIED** and must be checked by an authorized Meta app/account owner:

- [ ] Correct Meta Developer App ID and app ownership; app in Live mode for external schools.
- [ ] WhatsApp product configured and correct Facebook Login for Business/Embedded Signup configuration ID.
- [ ] Current supported Embedded Signup flow version and exact `extras`/session-info requirements; whether business-management permission is needed for the selected endpoints/flow.
- [ ] `whatsapp_business_management` and `whatsapp_business_messaging` access level, review status, granted scopes, and granular target IDs. `business_management` only if required by actual account operations.
- [ ] Advanced Access/app review and Tech Provider/solution-partner eligibility requirements for third-party school onboarding and data access.
- [ ] Business verification and any required business portfolio verification/terms/payment setup.
- [ ] App domains, JavaScript SDK allowed domains, OAuth redirect settings if applicable to the chosen code flow, and production URL consistency.
- [ ] Webhook callback URL `/api/whatsapp/webhook`, verify token, app-secret signature, WhatsApp `messages` field subscription, and each onboarded WABA app subscription.
- [ ] Each selected number’s ownership, verification, Cloud API registration status, display-name approval, quality/limits, and coexistence/migration eligibility.
- [ ] `school_notice` (and every other configured template) exists, is approved, has exact language code and matching body parameter count/order/type, and has acceptable category/quality.
- [ ] Central fallback number has its own approved templates, valid permissions, sender identity, spending limits, and consent policy.
- [ ] Token type, validity, expiration, revocation behavior, and durable system-user/token strategy for the deployed onboarding model.

## F. Supabase checklist

- [ ] Verify production Auth, PostgREST, and DB service health now. Prior dashboard state in the prompt is not current evidence.
- [ ] Confirm deployed `school_whatsapp` schema matches `meta_whatsapp_setup.sql` and all callback/webhook columns exist.
- [ ] Confirm production migrations applied, RLS enabled/forced, anon privileges revoked, authenticated policy restricted to own-school admins, and service-role bypass is limited to server runtime.
- [ ] Confirm `school_id` FK/primary key and intended uniqueness of `phone_number_id`; inspect duplicates safely in a read-only admin session.
- [ ] Verify server-only service-role secret is absent from `NEXT_PUBLIC_*`, browser bundles, logs, and internal caller distribution; rotate if exposure suspected.
- [ ] Set DB backup, PITR, audit logging, key rotation, and access restrictions appropriate for stored Meta tokens.
- [ ] Define token expiry/refresh/reconnect and revocation monitoring. Current source stores no expiry field.
- [ ] Confirm Auth `getUser` and PostgREST reads/writes are available; all WhatsApp connect/send flows depend on these services.
- [ ] Avoid production migration or credential change during this audit.

## G. School onboarding checklist

1. The school admin signs into the correct EduCore school tenant.
2. Use a Meta/Facebook account with admin access to the school’s Business Portfolio and WhatsApp Business Account.
3. Select the intended WABA and exact phone number in Meta’s Embedded Signup dialog; do not assume a pre-existing number is API-ready.
4. Complete any Meta business, number verification, display-name, and registration steps presented.
5. Return to EduCore and wait for backend verification; do not treat OAuth completion alone as operational connection.
6. Confirm EduCore displays the selected number, WABA, granted permissions, number registration, webhook subscription, and connected status.
7. An authorized operator verifies the approved template and language/parameters in WhatsApp Manager.
8. Use a designated staging/test recipient with consent for a real delivery test only after the integration is approved for testing.
9. Confirm delivery status in WhatsApp Manager and EduCore’s event ledger once implemented.
10. Before disconnecting, understand that the school returns to central fallback only if policy permits and central credentials are configured.

## H. Recommended remediation plan

### Phase 1: Critical security and connectivity blockers

- Adopt a currently supported Graph API version after staging compatibility checks; unify sender, callback, and test routes (`lib/whatsapp-cloud.ts`, callback route, test route, settings UI SDK version).
- Require single-use, expiring state tied to school/admin/signup attempt; reject absent/mismatched state (`connect/route.ts`, `callback/route.ts`).
- Require permission and asset checks; implement/verify required phone registration and WABA subscription before connection activation (`callback/route.ts`).
- Replace service-role-key internal auth with a distinct service identity/secret and audit every internal caller (`lib/api-auth.ts`, `lib/internal-api.ts`, send route and caller routes).
- **Tests required:** mocked OAuth success/failure, replay, missing state, cross-tenant state, missing scopes, registration failure, subscription failure, DB failure, authenticated and internal tenant-boundary cases. No production Meta call in these tests.

### Phase 2: Reliable onboarding

- Add explicit persisted state model, error reason, token validity metadata, and verified phone registration state; choose uniqueness constraints and migration only after review (`meta_whatsapp_setup.sql`, new migration if approved, status/callback routes).
- Make callback idempotent and consume state on every terminal path; avoid first-number fallback where selection is ambiguous.
- Verify duplicate concurrent signup behavior and transaction/upsert semantics.
- **Tests required:** callback retry/concurrency, duplicate rows, stale token, partial completion, and accurate admin status response.

### Phase 3: Reliable message sending

- Add approved-template registry by workflow, language and variable schema; validate recipients and E.164 normalization (`lib/whatsapp-cloud.ts`, send route, all seven callers).
- Return accurate HTTP errors and require provider message ID; make callers record actual success/failure.
- Add bounded timeout, queue/outbox, controlled retries, per-school rate controls, duplicate suppression, consent/opt-out policy, and redacted logs.
- **Tests required:** schema-valid/invalid templates, every caller payload, provider 2xx error body, malformed recipient, timeout, retry/idempotency and tenant fallback selection.

### Phase 4: Webhooks and delivery tracking

- Retain signature verification; persist normalized inbound/status events with deduplication, WABA/phone-to-school validation, message ID, recipient, status, provider time/error, and delivery/read timestamps (`webhook/route.ts`, approved schema migration, status route).
- Surface actual webhook subscription/last event and per-message delivery results in admin/support UI.
- **Tests required:** signature valid/invalid, malformed event, duplicate event, unknown phone/WABA, out-of-order statuses, DB outage and provider retry response behavior.

### Phase 5: User experience and monitoring

- Implement the lifecycle states, clear fallback disclosure, distinct “authorization incomplete” vs “phone registration required” vs “connected”, and describe that test connection does not send a message (`WhatsAppConnect.tsx`, status/test routes).
- Add alerts for token revocation/expiry, Meta API errors, webhook silence, queue backlog and template failures; publish runbook for reconnection and fallback policy.
- **Tests required:** state rendering, fallback/unconfigured conditions, accessible error messages, monitoring alerts and support runbook rehearsal.

## I. Final acceptance criteria

Do not declare production-ready until all are true:

1. A currently supported, centrally managed API version is used consistently for all Graph calls, with staging contract coverage and retirement monitoring.
2. External school onboarding works end-to-end with Meta-approved production app/config and no manual database intervention.
3. Callback requires cryptographically strong, expiring, single-use state bound to the authenticated tenant; replay, absent cookie and cross-school attempts fail closed.
4. Required scopes/asset access are verified; phone registration and webhook subscription complete successfully before state becomes connected.
5. School A/B connection, send, status and disconnect tests prove isolation; forged school ID and unauthorized teacher/admin requests fail; central fallback follows explicitly approved policy.
6. Credentials never reach browser responses; internal authorization does not reuse the Supabase service-role key; secrets and PII are redacted from logs.
7. Approved templates and parameter schemas are verified for every workflow and language; caller code uses provider message IDs and accurate failure outcomes.
8. Send path has bounded timeouts, rate controls, deduplication/idempotency and durable retry/outbox behavior; error and partial-failure paths are tested.
9. Webhook signature, tenant mapping, deduplication, and status ledger are tested; sent/delivered/read/failed messages can be traced by authorized support users.
10. Production Auth/PostgREST/DB health, deployed schema and RLS are verified by an authorized operator; backup, token retention and rotation procedures are documented.
11. Meta Dashboard checklist is complete and evidence recorded without exposing tokens or personal data.
12. Staging integration tests pass with authorized test assets, then a deliberately approved and consented test delivery is verified before enabling school-wide production sends.

## Audit execution confirmation

- **Git working tree:** At initial inspection, the repository already contained untracked `sitemap-check.xml` and `sitemap-headers.txt`. No source or configuration files were modified by this audit. The requested report is the sole intended new file.
- **No production configuration changed.** No environment files were opened or changed, no Supabase/Meta production API was called, and no migration/deployment was run.
- **No real WhatsApp messages were sent.** No Meta onboarding or authorization-code exchange was attempted.
- Static code inspection only; live Meta settings, current Supabase health, current deployed database policies, and operational delivery remain unverified.
