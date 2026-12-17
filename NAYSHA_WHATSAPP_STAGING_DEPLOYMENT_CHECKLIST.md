# NaySha EduCore — WhatsApp Phase 1.3 Staging Deployment Checklist

**Branch:** `feature/whatsapp-phase-1-remediation`  
**Target Environment:** Isolated Authorized Staging Only (NOT Production)  
**Security Rule:** Never store or paste actual secret values into documentation, source files, logs, or browser bundles. Configure values strictly inside the hosting provider's Staging environment store.

---

## 1. Required Upstash Redis Environment Variables

Provision a dedicated **staging** Upstash Redis instance (isolated from production keys/data):

| Variable | Visibility | Purpose |
| --- | --- | --- |
| `UPSTASH_REDIS_REST_URL` | Server-only | REST endpoint for atomic signup state (`SET NX` / `GETDEL`), phone-selection state, rate limiting, and internal nonce replay store (`lib/internal-nonce-store.ts`). |
| `UPSTASH_REDIS_REST_TOKEN` | Server-only | Authentication token for staging Upstash Redis. |

> **Fail-Closed Requirement:** If either variable is absent or Redis is unreachable in staging, `/api/whatsapp/connect`, `/api/whatsapp/phone-selection`, `/api/whatsapp/callback`, `/api/send-whatsapp` (internal signed calls), and `/api/notify` (internal signed calls) fail closed with HTTP `503`.

---

## 2. Six Internal WhatsApp Service Secrets

Generate six **independent, high-entropy random secrets** (for example `openssl rand -hex 32` per variable) exclusively for staging internal service-to-service HMAC-SHA-256 signing in `lib/internal-service-auth.ts`:

| Environment Variable | Service Identity | Authorized Target Route | Calling Path |
| --- | --- | --- | --- |
| `INTERNAL_WHATSAPP_SECRET_ADMISSION_ENQUIRY` | `admission-enquiry` | `/api/send-whatsapp` | `app/api/admission-enquiry/route.ts` |
| `INTERNAL_WHATSAPP_SECRET_ADMISSIONS` | `admissions` | `/api/send-whatsapp` | `app/api/admissions/route.ts` |
| `INTERNAL_WHATSAPP_SECRET_TEACHER_CREATION` | `teacher-creation` | `/api/send-whatsapp` | `app/api/create-teacher/route.ts` |
| `INTERNAL_WHATSAPP_SECRET_HOMEWORK` | `homework` | `/api/send-whatsapp` | `app/api/homework/route.ts` |
| `INTERNAL_WHATSAPP_SECRET_NOTIFICATIONS` | `notifications` | `/api/send-whatsapp` | `app/api/notifications/route.ts`, `app/api/notify/route.ts` |
| `INTERNAL_WHATSAPP_SECRET_PAYMENT_RETRY` | `payment-retry` | `/api/notify` | `app/api/retry-notification/route.ts` |

- **Isolation Rule:** Never reuse `SUPABASE_SERVICE_ROLE_KEY`, Meta secrets, or the same value across any two internal secrets.

---

## 3. Meta App & Embedded Signup Configuration

Configure non-production / sandbox Meta Developer App assets for staging:

| Variable | Visibility | Purpose |
| --- | --- | --- |
| `META_APP_ID` | Server-only runtime read (returned safely in `/api/whatsapp/connect` JSON) | Meta App ID for OAuth code exchange, `/debug_token`, WABA `subscribed_apps` verification, and HKDF salt. |
| `META_APP_SECRET` | Server-only | Used for OAuth exchange, `/debug_token`, AES-256-GCM / HKDF key derivation (`lib/whatsapp-phone-selection.ts`), and webhook HMAC verification (`x-hub-signature-256`). |
| `META_WHATSAPP_CONFIG_ID` | Server-only runtime read (returned safely in `/api/whatsapp/connect` JSON) | Meta Embedded Signup Configuration ID (`v5`) authorizing WhatsApp Business App / Cloud API onboarding. |
| `NEXT_PUBLIC_META_SDK_VERSION` | Public (`v23.0` default) | Facebook JS SDK initialization version used by `WhatsAppConnect.tsx`. |
| `META_WHATSAPP_TOKEN` | Server-only | Central EduCore fallback sender token when a school has not connected its own number. |
| `META_PHONE_NUMBER_ID` | Server-only | Central EduCore fallback sender phone number ID (`https://graph.facebook.com/<version>/<phoneNumberId>/messages`). |
| `WHATSAPP_TEMPLATE_NAME` | Server-only | Approved Meta template name (defaults to `school_notice`). |

---

## 4. Graph API Version

| Variable | Default Value | Format Constraint | Source Reference |
| --- | --- | --- | --- |
| `WHATSAPP_CLOUD_API_VERSION` | `v23.0` | Must match `/^v\d+\.0$/` | `lib/whatsapp-meta-version.ts` |

- Base URL resolves to `https://graph.facebook.com/${WHATSAPP_CLOUD_API_VERSION}`.
- Setting an invalid version string causes startup failure on import; verify `WHATSAPP_CLOUD_API_VERSION` is unset (uses `v23.0`) or matches `vNN.0`.

---

## 5. Webhook Configuration

Configure the Meta App Dashboard **WhatsApp -> Configuration -> Webhook** settings for staging:

| Setting | Required Value | Route & Handler |
| --- | --- | --- |
| **Callback URL** | `https://<staging-domain>/api/whatsapp/webhook` | `app/api/whatsapp/webhook/route.ts` |
| **Verify Token Env Var** | `WHATSAPP_VERIFY_TOKEN` (Server-only, staging-unique string) | Checked in `GET /api/whatsapp/webhook` (`hub.verify_token`) |
| **Signature Validation** | `META_APP_SECRET` | Verified in `POST /api/whatsapp/webhook` (`x-hub-signature-256`) |
| **Subscribed Fields** | `messages` | Tracks inbound messages and delivery status updates in `school_whatsapp` |

---

## 6. Server-Only Secret Hygiene

- Prefix **none** of the following with `NEXT_PUBLIC_`:
  - `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`
  - `INTERNAL_WHATSAPP_SECRET_*` (all 6)
  - `META_APP_SECRET`, `META_WHATSAPP_TOKEN`, `WHATSAPP_VERIFY_TOKEN`
  - `SUPABASE_SERVICE_ROLE_KEY`
- After staging build, verify `.next/static` browser chunks contain zero secret variable names or values.

---

## 7. Required Staging Domains & Callback URLs

Configure in Vercel Staging Environment and Meta App Settings (**App Domains**, **Valid OAuth Redirect URIs**, **Embedded Signup Allowed Domains**):

1. **Staging Apex / Primary Domain:** `https://<staging-domain>` (e.g., `https://staging.naysha.online` or preview alias)
2. **Staging Tenant Subdomains (Test Schools A & B):**
   - `https://school-a.<staging-root>`
   - `https://school-b.<staging-root>`
3. **Meta Embedded Signup Origins & Paths:**
   - JavaScript SDK domain whitelist: `<staging-domain>` and school subdomains where admins open `/admin/settings`.
   - Onboarding session cookie (`wa_embedded_signup`) uses `httpOnly: true`, `sameSite: "lax"`, `path: "/api/whatsapp"`, and `secure: process.env.NODE_ENV === "production"` — **staging must be served over HTTPS**.
   - CSP (`proxy.ts`) permits `https://connect.facebook.net`, `https://www.facebook.com`, `https://graph.facebook.com`, and `https://business.facebook.com`.
4. **Webhook Endpoint:** `https://<staging-domain>/api/whatsapp/webhook` (and `GET` subscription challenge verified in Meta App Dashboard).

---

## 8. Two-School Test Account Preparation (Isolated Staging DB)

Create two dedicated non-production test schools in **staging Supabase** with zero real student/parent PII:

| Entity | School A (Staging Test Tenant 1) | School B (Staging Test Tenant 2) |
| --- | --- | --- |
| **School Subdomain** | `test-school-a` | `test-school-b` |
| **Admin Account** | `admin-a@staging.test` (`role: admin`) | `admin-b@staging.test` (`role: admin`) |
| **Teacher Account** | `teacher-a@staging.test` (`role: teacher`) | `teacher-b@staging.test` (`role: teacher`) |
| **Sample Class & Enrollment** | Class A1, Test Student A1 (synthetic phone) | Class B1, Test Student B1 (synthetic phone) |
| **Sample Fee Payment + Log** | Payment A1 + `notifications_log` entry A1 | Payment B1 + `notifications_log` entry B1 |
| **WhatsApp Onboarding** | Sandboxed WABA A / synthetic test recipient only | Sandboxed WABA B (connected or disconnected case) |

---

## 9. Staging Verification Checklist

Run each check against isolated staging before considering production approval:

- [ ] **Health & Env Gate:** Trigger `POST /api/whatsapp/connect` as Admin A -> returns `200` with `state` and `wa_embedded_signup` `HttpOnly; Secure; SameSite=Lax` cookie.
- [ ] **Onboarding Lifecycle (Meta Sandbox):** Complete Embedded Signup -> WABA phone enumeration -> `/api/whatsapp/phone-selection` confirm -> `/api/whatsapp/callback` complete (`subscribed_apps` POST + GET read-back + registration) -> `GET /api/whatsapp/status` shows `connected: true` for School A only.
- [ ] **Webhook Round-Trip:** Send a sandbox test template message -> verify `POST /api/whatsapp/webhook` validates `x-hub-signature-256` and updates `school_whatsapp.last_webhook_status`.
- [ ] **Cross-Tenant Negative Checks (Live Staging):**
  - Admin A `GET /api/whatsapp/status?schoolId=<schoolB>` -> `403`.
  - Admin A `GET /api/send-whatsapp?schoolId=<schoolB>` -> `403`.
  - Admin A `POST /api/send-whatsapp` with `body.schoolId = <schoolB>` -> `403`.
  - Admin A `POST /api/notifications` with `body.school_id = <schoolB>` -> `403`.
  - Admin A `POST /api/notify` with School B payment `refId` -> `403`.
  - Admin A `POST /api/retry-notification` with School B `logId` -> `403`.
- [ ] **Atomic Redis Replay Check:** Capture one internal signed call (in an authorized staging trace) or run two parallel requests with identical `x-internal-service-key` -> verify only 1 succeeds (`200`) and duplicate returns `401`.
- [ ] **Fallback Isolation Check:** Disconnect School A while keeping School B connected -> School A send uses `source: "central"` fallback, never School B's token/phone.
- [ ] **Non-Blocking ERP Check:** Temporarily use an invalid phone/template -> confirm `/api/admissions`, `/api/create-teacher`, `/api/homework`, and `/api/admission-enquiry` still persist primary records and `/api/notify` + `/api/retry-notification` report `notificationStatus: "failed"`.
- [ ] **Bundle Hygiene Check:** Inspect client JS build output to confirm none of `INTERNAL_WHATSAPP_SECRET_*`, `META_APP_SECRET`, `META_WHATSAPP_TOKEN`, `UPSTASH_REDIS_REST_TOKEN`, or `SUPABASE_SERVICE_ROLE_KEY` appear.

---

## 10. Rollback Procedure

If staging (or later promoted deployment) encounters any regression or authentication issue:

1. **Application Rollback (Zero-Downtime):**
   - In Vercel Dashboard -> Project `naysha-educore` -> **Deployments**, promote the immediately prior healthy deployment (commit prior to `feature/whatsapp-phase-1-remediation`).
   - Or via Git (on authorization): revert the merge commit on the deployment branch and redeploy.
2. **Feature Isolation Toggle:**
   - Remove school-specific rows or revoke Meta OAuth tokens via `DELETE /api/whatsapp/disconnect` (or disable school notification flags in `settings` -> `notification_controls`).
   - Clearing/rotating `UPSTASH_REDIS_REST_*` immediately fails closed all internal signed WhatsApp dispatches and Embedded Signup sessions without touching database tables.
3. **Database Impact:** No SQL schema migrations were introduced by Phase 1–1.3; zero database schema rollback is required.
