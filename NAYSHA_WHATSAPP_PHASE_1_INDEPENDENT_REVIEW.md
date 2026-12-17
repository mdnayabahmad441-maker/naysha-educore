# NaySha EduCore — Phase 1 Independent Security and Regression Review

**Review date:** 2026-12-16  
**Branch reviewed:** `feature/whatsapp-phase-1-remediation`  
**Review type:** Read-only static review plus focused local WhatsApp tests  
**Final decision: NOT APPROVED**

The implementation improves state handling, internal secret separation, and operational checks, but it still has a path that can choose and register a phone number the admin did not select. The callback also persists `connected` after a subscription POST acknowledgement without independently confirming that the app appears in the WABA subscription list. These need resolution and authorized staging validation before approval.

## Scope and evidence

Reviewed the WhatsApp connect/callback/status/test/disconnect routes, sender implementation, Meta helper modules, admin settings component, internal authentication and callers, plus admissions, enquiry, homework, teacher creation, notifications, payment notification and report-card paths. Compared the current worktree with the named implementation and original audit reports.

Ran `npm run test:whatsapp`: **11 passed, 0 failed**. The Node runner printed its `MODULE_TYPELESS_PACKAGE_JSON` warning. Ran `git diff --check`: no whitespace errors; Git printed line-ending normalization warnings. No build, lint, production request, migration, deployment, or environment inspection was performed in this independent review. No files were modified except this review report.

## Findings

### B1 — BLOCKER: WABA-only completion can register an arbitrary first number

**Evidence:** [`WhatsAppConnect.tsx`](/C:/naysha-educore/naysha-educore/app/admin/settings/WhatsAppConnect.tsx:48) accepts `FINISH_ONLY_WABA` and stores the WABA even when the event contains no `phone_number_id`. [`callback/route.ts`](/C:/naysha-educore/naysha-educore/app/api/whatsapp/callback/route.ts:143) then falls back to `phonesRes.data[0]` at lines 149–155. The callback later registers the resolved phone at lines 256–263.

**Impact:** The first API result is not proof of the phone number selected or intended by the school administrator. On a multi-number WABA, the code may register a different number using the entered PIN and persist it as this school’s connected sender. The post-resolution WABA link check proves membership, not user selection.

**Recommendation:** Require an explicit phone ID tied to the current signup attempt, or add an explicit authenticated selection step that enumerates and confirms the intended number before registration. Never infer user selection from list order. Cover WABA-only and multi-number event variants in staging.

### B2 — BLOCKER: onboarding does not read back WABA subscription before persisting connected

**Evidence:** [`whatsapp-meta-onboarding.ts`](/C:/naysha-educore/naysha-educore/lib/whatsapp-meta-onboarding.ts:100) treats an HTTP 2xx plus `{success:true}` from the subscription POST as success. [`callback/route.ts`](/C:/naysha-educore/naysha-educore/app/api/whatsapp/callback/route.ts:250) sets `webhookSubscriptionVerified = true` from that result and persists `status: "connected"` at lines 287–294. The implementation does have a GET read-back helper at [`whatsapp-meta-onboarding.ts:33`](/C:/naysha-educore/naysha-educore/lib/whatsapp-meta-onboarding.ts:33), but it is only used by later connection verification, not as a gate before persistence.

**Impact:** A successful mutation acknowledgement is not independent evidence that this app is present in the WABA’s subscribed-app list. The database can contain a connected row even if a subsequent read does not show the subscription. The admin status route may then immediately report an error, while the onboarding response already told the user setup completed.

**Recommendation:** After subscribing, perform the GET check and require the expected app ID to be present before writing `connected`. Test POST success followed by absent app, API error, and delayed visibility in authorized staging. Meta’s reference describes GET as returning the subscribed app list: [WABA subscribed apps](https://developers.facebook.com/docs/graph-api/reference/whats-app-business-account/subscribed_apps).

### W1 — WARNING: Several ERP callers discard WhatsApp delivery outcomes

**Evidence:** Admission enquiry awaits the fetch but ignores its HTTP status/body ([`admission-enquiry/route.ts:153–162`](/C:/naysha-educore/naysha-educore/app/api/admission-enquiry/route.ts:153)); homework ignores both status and body ([`homework/route.ts:135–141`](/C:/naysha-educore/naysha-educore/app/api/homework/route.ts:135)); teacher creation ignores them ([`create-teacher/route.ts:124–132`](/C:/naysha-educore/naysha-educore/app/api/create-teacher/route.ts:124)); and report-card sending increments success from `res.ok` alone ([`reportcard/page.tsx:430–445`](/C:/naysha-educore/naysha-educore/app/admin/exams/reportcard/page.tsx:430)). Payment notification uses `res.ok && json?.success !== false` ([`notify/route.ts:116–118`](/C:/naysha-educore/naysha-educore/app/api/notify/route.ts:116)), which accepts a malformed or missing response body as success if the HTTP status is 2xx.

**Impact:** Current `/api/send-whatsapp` returns 2xx only after receiving a Meta message ID, which makes the report-card check reasonable for the current implementation. However, ignored results cannot inform support or users of delivery failure, and payment status handling can count an unexpected 2xx response as sent. There is no shared delivery ledger to reconcile later.

**Recommendation:** Make all callers require `response.ok` and `json.success === true` before recording success, and persist/report failures consistently. Where WhatsApp is intentionally non-blocking, retain the ERP operation’s success while clearly recording notification failure.

### W2 — WARNING: Missing internal secret can surface ERP errors after writes

**Evidence:** [`internal-service-auth.ts:13–18`](/C:/naysha-educore/naysha-educore/lib/internal-service-auth.ts:13) throws when `INTERNAL_SERVICE_SECRET` is absent. Several callers construct headers outside their local notification `try` blocks: admission enquiry ([`route.ts:149–153`](/C:/naysha-educore/naysha-educore/app/api/admission-enquiry/route.ts:149)), teacher creation ([`route.ts:113–117`](/C:/naysha-educore/naysha-educore/app/api/create-teacher/route.ts:113)), and payment notification ([`notify/route.ts:94–102`](/C:/naysha-educore/naysha-educore/app/api/notify/route.ts:94)). Their primary database work occurs earlier in those handlers.

**Impact:** If the deployment omits the new secret, a request can return an error after the enquiry, teacher, or payment-related work has already been committed. A user retry may create duplicate or confusing outcomes. The implementation report identifies secret configuration as a deployment prerequisite, but the secret’s presence in any target environment was not verified.

**Recommendation:** Provision the dedicated secret in every runtime before deploying this branch, then verify these workflows end-to-end. Also ensure notification-auth setup failure is isolated from the already-completed ERP operation or is reported in a retryable way.

### W3 — WARNING: Registration PIN survives a failed callback in client memory

**Evidence:** [`WhatsAppConnect.tsx:69–83`](/C:/naysha-educore/naysha-educore/app/admin/settings/WhatsAppConnect.tsx:69) clears the PIN on success at line 77 but not in the failure cleanup at line 81. `startConnect` resets the session and state/code but does not clear `registrationPin` ([lines 87–95](/C:/naysha-educore/naysha-educore/app/admin/settings/WhatsAppConnect.tsx:87)).

**Impact:** A rejected registration leaves the PIN in component state, and a later signup can retain the old value until replaced. The field is password-masked and the PIN is not logged or deliberately persisted, but the stale secret can be accidentally resubmitted for a different number.

**Recommendation:** Clear the PIN on every terminal callback result and whenever a new signup starts or is cancelled. Verify the error/retry UI manually in staging.

### W4 — WARNING: WABA and phone resolution has edge cases requiring staging

**Evidence:** [`callback/route.ts:115–139`](/C:/naysha-educore/naysha-educore/app/api/whatsapp/callback/route.ts:115) resolves a missing WABA using the first matching granular scope’s first target ID. [`callback/route.ts:147–155`](/C:/naysha-educore/naysha-educore/app/api/whatsapp/callback/route.ts:147) reads one `phone_numbers` response page and may choose its first entry. The later membership check at [`callback/route.ts:234–237`](/C:/naysha-educore/naysha-educore/app/api/whatsapp/callback/route.ts:234) also searches only the returned page.

**Impact:** Multiple granted WABAs or paginated phone lists may produce an arbitrary choice or reject a valid phone on a later page. The explicit phone selection path is checked against WABA membership, but API pagination and current v5 event shapes have not been tested against actual accounts.

**Recommendation:** Require unambiguous event values and handle pagination or explicitly fail with a user-directed selection step. Validate standard signup and WhatsApp Business App coexistence variants using Meta staging assets. No live Meta account behavior was verified in this review.

### W5 — WARNING: Internal secret is shared service-wide; internal routes trust supplied tenant IDs

**Evidence:** The constant-time comparison is implemented correctly in [`internal-service-auth.ts:5–10`](/C:/naysha-educore/naysha-educore/lib/internal-service-auth.ts:5). When a request has that secret, [`send-whatsapp/route.ts:31–44`](/C:/naysha-educore/naysha-educore/app/api/send-whatsapp/route.ts:31) bypasses user profile authorization and accepts the body’s `schoolId`. Internal callers set the school ID from their route context. For example, [`notifications/route.ts:17–27`](/C:/naysha-educore/naysha-educore/app/api/notifications/route.ts:17) trusts `school_id` on an authenticated internal call and does not visibly check that the selected `student_id` belongs to that school before inserting and looking up the parent.

**Impact:** Any compromised internal secret holder can invoke cross-tenant sender selection. The shared secret authenticates the service but does not bind a request to one tenant or calling route. This is a broad trust boundary; ordinary authenticated user requests to the send route correctly derive school ID from the profile and ignore a forged body school ID ([`send-whatsapp/route.ts:33–48`](/C:/naysha-educore/naysha-educore/app/api/send-whatsapp/route.ts:33)).

**Recommendation:** Keep the secret server-only, narrowly distribute and rotate it, and validate tenant ownership at every internal producer. Consider signed caller identity or per-service credentials with explicit tenant authorization for higher assurance.

### P1 — PASS: OAuth state and cookie protections are materially improved

**Evidence:** State uses `randomBytes(32)` and stores a SHA-256 key ([`whatsapp-onboarding-state.ts:17–29`](/C:/naysha-educore/naysha-educore/lib/whatsapp-onboarding-state.ts:17)). Redis uses `SET NX EX` and atomic `GETDEL` ([`whatsapp-state-store.ts:8–16`](/C:/naysha-educore/naysha-educore/lib/whatsapp-state-store.ts:8)). State records bind user, school, and timestamp; consume deletes before checking expiry or identity, so mismatch also invalidates it ([`whatsapp-onboarding-state.ts:32–47`](/C:/naysha-educore/naysha-educore/lib/whatsapp-onboarding-state.ts:32)). Connect sets HTTP-only, production Secure, SameSite=Lax, ten-minute cookie with an `/api/whatsapp` path ([`connect/route.ts:18–24`](/C:/naysha-educore/naysha-educore/app/api/whatsapp/connect/route.ts:18)). Callback requires matching cookie/request state and consumes it before exchanging the code ([`callback/route.ts:184–206`](/C:/naysha-educore/naysha-educore/app/api/whatsapp/callback/route.ts:184)). Redis absence or failure prevents onboarding rather than bypassing state checks.

**Limit:** State appears in the authenticated connect response and client request, which is expected for OAuth state; it is not logged. Callback logs inspected do not log access tokens or registration PINs. Cookie behavior on the actual production domain and Meta popup flow still needs staging verification. Meta authorization codes expire quickly; the PIN-entry pause occurs after the SDK returns a code, so test the flow promptly against the configured signup experience.

### P2 — PASS WITH LIMITS: Phone registration and coexistence paths

**Evidence:** Standard path posts to `/{phone_number_id}/register` with `{messaging_product:"whatsapp", pin}` and requires HTTP success plus `success:true` ([`whatsapp-meta-onboarding.ts:114–129`](/C:/naysha-educore/naysha-educore/lib/whatsapp-meta-onboarding.ts:114)). PIN is a password input, held in component state, posted over the same-origin API, and not logged. The callback then reads phone status/platform and requires `CONNECTED` and `CLOUD_API` before persistence ([`callback/route.ts:254–271`](/C:/naysha-educore/naysha-educore/app/api/whatsapp/callback/route.ts:254)). The coexistence branch derives `is_on_biz_app` from Meta’s phone response and skips registration only when true.

**Limit:** The API result and status field semantics, exact PIN behavior, and coexistence transition depend on the deployed Embedded Signup v5 configuration and selected account. Verify with Meta staging assets; never infer production readiness from these mocks. The POST/read-back subscription issue and arbitrary phone fallback are separately blocking.

### P3 — PASS: Central sender selection and school isolation in shared sender

**Evidence:** [`whatsapp-cloud.ts:15–37`](/C:/naysha-educore/naysha-educore/lib/whatsapp-cloud.ts:15) queries by exact `school_id`, requires persisted connected state and live Meta verification, then delegates to [`whatsapp-sender-selection.ts:11–26`](/C:/naysha-educore/naysha-educore/lib/whatsapp-sender-selection.ts:11). The selector only uses a school row whose `school_id` equals the requested tenant; otherwise it uses central credentials if configured. It does not copy tokens. Disconnect derives school ID from the authorized admin profile and deletes only that school row ([`disconnect/route.ts:6–16`](/C:/naysha-educore/naysha-educore/app/api/whatsapp/disconnect/route.ts:6)).

**Limit:** Tests exercise selector behavior rather than route-level sends against Meta. Central sender credentials and actual delivery are unverified. Existing school fallback is functional in sender selection, but status may report `source: "school"` with `configured:false` for an incomplete row while separately indicating `fallbackActive`; verify that admin messaging is clear for this state.

### P4 — PASS: Internal secret primitive and call-site migration

**Evidence:** Internal caller search found calls to `getInternalApiHeaders()` in admission enquiry, admissions, homework, teacher creation, notifications, payment notification, and retry notification. The helper emits `INTERNAL_SERVICE_SECRET`; the server validator uses timing-safe equality and rejects missing credentials. No HTTP internal-auth use of `SUPABASE_SERVICE_ROLE_KEY` was found; its remaining use is the Supabase admin client. The helper is referenced by server route files, not the client settings component.

**Limit:** Environment presence/distribution was not inspected. The secret is service-wide rather than tenant-scoped (W5), and misconfiguration causes caller failures (W2).

### P5 — PASS WITH LIMITS: Graph API version centralization

**Evidence:** Search found no WhatsApp server request pinned to `v19.0`. Server Graph URL construction uses `WHATSAPP_GRAPH_API_BASE` from [`whatsapp-meta-version.ts:3–12`](/C:/naysha-educore/naysha-educore/lib/whatsapp-meta-version.ts:3), including send and callback/test operations. The Facebook JS SDK version is independently returned by connect and used by `FB.init` ([`connect/route.ts:20–21`](/C:/naysha-educore/naysha-educore/app/api/whatsapp/connect/route.ts:20), [`WhatsAppConnect.tsx:95`](/C:/naysha-educore/naysha-educore/app/admin/settings/WhatsAppConnect.tsx:95)). Default is v23.0.

**Limit:** The override validates only the `vNN.0` shape, not whether a version is currently supported. Endpoint compatibility and Embedded Signup SDK/config compatibility require authorized staging checks. Meta’s published version schedule should be monitored: [Graph API versions](https://developers.facebook.com/docs/graph-api/changelog/versions).

### P6 — NOT VERIFIED: Meta and production environment readiness

The review did not inspect secrets or contact live services. Required staging/runtime settings (`INTERNAL_SERVICE_SECRET`, both Upstash Redis REST variables, Meta app/config credentials, central sender credentials) and actual Meta permissions, app status, webhook subscription, templates, phone eligibility, deployed Supabase health/schema/RLS, and production domain cookie behavior are **NOT VERIFIED**. The code adds no database migration and no production configuration change was observed in the worktree.

### P7 — PASS: Git and database-change scope

The branch is `feature/whatsapp-phase-1-remediation`. `git diff --name-only` shows edits in WhatsApp routes/components, `lib` auth/sender modules, and `package.json`; no `.env`, SQL schema, or migration file is in the changed-file list. The pre-existing untracked `NAYSHA_WHATSAPP_PRODUCTION_READINESS_AUDIT.md`, `sitemap-check.xml`, and `sitemap-headers.txt` remain present. The Phase 1 implementation report, implementation modules, and tests are also untracked as expected for this branch. This review ran no migration or deployment.

## Existing ERP workflow review

| Workflow | Review result |
|---|---|
| Admissions | Sends through the shared route; checks HTTP `ok` before marking `confirmation_sent_at`. Errors are non-blocking. Internal-secret setup is a prerequisite. |
| Admission enquiries | Send failure is intentionally non-blocking, but the response status/body is ignored. Header construction can throw outside the local send `try`. |
| Homework | Send failures are intentionally swallowed per parent; it neither reads response status/body nor records recipient delivery outcomes. |
| Teacher creation | Ignores send response; missing internal secret may throw after teacher rows were created and produce a misleading overall error. |
| Notifications | Checks HTTP and `success` JSON; internal requests trust supplied school ID and student relationship needs separate tenant validation. |
| Payment notifications | Checks response but accepts any 2xx response whose JSON does not explicitly say `success:false`; logs only coarse result. Secret construction occurs before the local send `try`. |
| Report cards | Authenticated request relies on server-derived school profile; counts `res.ok` as success. Current sender endpoint only returns 2xx after provider message ID, but no delivery ID/history is presented. |
| Admin settings | Connect/test/disconnect use authenticated APIs. UI distinguishes school connection/fallback states, but PIN cleanup on error is incomplete and connection status still depends on live checks. |

No route-level or ERP integration tests were run in this read-only review. Focused tests do not establish production Meta behavior or end-to-end caller semantics.

## Required actions before approval

1. Eliminate the implicit first-phone selection and bind registration to the administrator’s explicit selection.
2. Read back and confirm the WABA subscription before persisting the connection as `connected`.
3. Correct caller outcome handling and clear the PIN on all terminal paths.
4. Configure and verify the internal service secret and Redis state store in a staging environment; exercise affected ERP workflows after writes and notification failures.
5. Complete authorized Meta staging checks for event variants, account/phone selection, registration, coexistence, subscription, permissions, templates, callback cookies, and delivery.

## Final decision

**NOT APPROVED.** The WABA-only/first-phone fallback can register a number that the school admin did not explicitly select. Subscription read-back is also missing from the pre-persistence readiness gate. Re-review after these blockers are addressed and staging evidence is available.
