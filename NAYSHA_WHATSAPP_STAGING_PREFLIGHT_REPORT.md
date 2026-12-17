# NaySha EduCore — Staging Infrastructure Preflight Audit

**Date:** 2026-12-17  
**Target Branch:** `feature/whatsapp-phase-1-remediation`  
**Audit Scope:** Read-only repository, routing, Vercel configuration, environment inventory, database/Redis isolation, and domain/Meta preflight inspection. Zero files edited; zero `.env*` values opened or printed; zero live Vercel/Meta/Supabase/Redis calls made.

**Final Status: PREFLIGHT BLOCKED**  
*(No architectural obstacle prevents an isolated staging deployment on `feature/whatsapp-phase-1-remediation`, and production remains completely untouched. However, staging deployment is currently blocked by four mandatory pre-deployment actions below—most critically verifying that Vercel Preview/Staging environment overrides are separated from Production Supabase/Redis and pushing the currently local-only branch.)*

---

## 1. Current Architecture & Git State

### Git & Branch Status
- **Repository Remote (`origin`):** `https://github.com/mdnayabahmad441-maker/naysha-educore.git`
- **Production Branch (`main`):** Tracked at `origin/main` (`a0b5d31 fix: align sitemap and canonical URLs`). Untouched.
- **Staging Candidate Branch:** `feature/whatsapp-phase-1-remediation` (currently **local-only**, branched from `a0b5d31`, with **no upstream tracking branch** yet).
- **Working Tree:** 20 modified tracked files (WhatsApp/auth/notification code + `package.json`) and 22 untracked paths/files (Phase reports, staging checklist, new WhatsApp modules/routes, `test/`, plus pre-existing `sitemap-check.xml` and `sitemap-headers.txt`). Everything remains uncommitted locally.

### Runtime Request & Tenant Architecture
- **Edge Proxy (`proxy.ts:36-89`):** Applies CSP/HSTS security headers, enforces same-origin `origin.includes(host)` CSRF checks on non-GET `/api/*` requests (`lines 41-46`), passes through `/api`, `/onboarding`, `/login`, `/verify`, `/_next`, `/favicon`, `/robots.txt`, `/sitemap*` (`lines 49-58`), strips any client-supplied `x-tenant` header (`line 69`), and sets `x-tenant` to the first hostname label whenever the first label is not in `{"www", "naysha", "erp"}` and host is not `localhost`/`127.0.0.1` (`lines 64-80`).
- **Root Routing (`app/page.tsx:18-36`):** Serves marketing homepage for `www` and `naysha`; redirects `/` to `/login` when `x-tenant` is present or first label is anything other than `naysha`/`www`.
- **Client Subdomain Redirect (`lib/auth-storage.ts:31-50`, `lib/auth-flow.ts:98-103`, `app/admin/layout.tsx:35-43`):** After login or session check, non-super-admin school admins are redirected to `resolveTenantOrigin(subdomain)` using `window.location.hostname`.
- **Internal Server-to-Server Calls (`lib/internal-api.ts:6-9`):** Uses `new URL(request.url).origin` dynamically, so internal WhatsApp calls (`/api/send-whatsapp`, `/api/notify`) automatically stay on the active staging origin without hardcoded production URLs.

---

## 2. Vercel Staging Configuration Requirements

### Observed Local Project Config
- `.vercel/project.json` binds this directory to Vercel Project `naysha-educore` (`projectId: prj_CjeDM3XXFBOtlAXvpnnvxuwJDMo8`, `orgId: team_TvDaFkVys7ZYKQxChEjwjWUK`).
- No `vercel.json` exists in the repository; all branch mappings, domains, and environment scopes are managed in Vercel Project Settings.
- Local Vercel CLI (`vercel`) is not installed in the workspace environment, so live Vercel dashboard configuration was not queried.

### Required Vercel Configuration (Without Touching Production)
1. **Branch Isolation:**
   - Keep **Production Branch = `main`**. Never assign `feature/whatsapp-phase-1-remediation` as the Production branch.
   - Configure a dedicated Vercel **Custom Environment (`staging`)** or branch-scoped **Preview Environment** tied exclusively to `feature/whatsapp-phase-1-remediation`.
2. **Environment Variable Scoping Guard:**
   - Vercel Variables scoped to **"Production"** MUST stay untouched.
   - **CRITICAL:** Any variable currently scoped to **"All Environments"** or **"Preview"** in Vercel (especially Supabase and Upstash Redis) MUST be overridden on the `staging` environment (or branch `feature/whatsapp-phase-1-remediation`) with dedicated staging values so Preview/Staging can never inherit production databases or Redis.

---

## 3. Domain & Subdomain Routing Requirements

Inspecting `proxy.ts:64-80`, `app/page.tsx:25-36`, `lib/schoolFromRequest.ts:6-28`, `hooks/useTenant.ts:15-28`, and `lib/auth-storage.ts:31-50` surfaced **two critical multi-tenant routing constraints** for staging:

1. **Standard `*.vercel.app` Preview URLs Are Insufficient for Full Multi-Tenant Flows:**
   - A URL like `naysha-educore-git-feature-...vercel.app` has first label `"naysha-educore-git-..."`, so `proxy.ts` sets `x-tenant: naysha-educore-git-...` and `app/page.tsx` redirects `/` to `/login`.
   - When an admin logs into School A (`test-school-a`), `resolveTenantOrigin("test-school-a")` (`lib/auth-storage.ts:48-49`) replaces the first label with `"test-school-a"`, constructing `https://test-school-a.vercel.app`, which is not owned or routed to this deployment.
2. **Avoid Bare 3-Label `staging.naysha.online` as the Primary Entrypoint:**
   - Because `resolveTenantOrigin(subdomain)` strips ONLY the first label when `hostParts.length > 2` (`const [, ...rest] = hostParts` -> `${subdomain}.${rest.join(".")}`), logging in on bare `https://staging.naysha.online` would redirect to `https://test-school-a.naysha.online` — **jumping out of staging directly onto Production (`*.naysha.online`)**!
   - Furthermore, `proxy.ts:71-79` treats first label `"staging"` as a tenant slug (`x-tenant: staging`).

### Recommended Safe Staging Domain Topology (Zero Code Changes Required)
Use either **Option A (Staging Zone under Subdomain)** or **Option B (Dedicated Staging Root Domain)**:

- **Option A — Dedicated 4-Label Staging Zone (Recommended if using `naysha.online`):**
  - Primary staging marketing/login hosts: `www.staging.naysha.online` and `erp.staging.naysha.online`
  - Wildcard staging tenant host: `*.staging.naysha.online` (e.g., `test-school-a.staging.naysha.online`, `test-school-b.staging.naysha.online`)
  - **Verification against code:**
    - `www.staging.naysha.online/` -> `subdomain = "www"` -> public marketing (`proxy.ts` skips `x-tenant`; `resolveTenantOrigin("test-school-a")` strips `"www"` -> `https://test-school-a.staging.naysha.online`!).
    - `erp.staging.naysha.online/` -> `subdomain = "erp"` -> redirects to `/login` (`app/page.tsx:27-35`); `resolveTenantOrigin("test-school-a")` -> `https://test-school-a.staging.naysha.online`!
    - `test-school-a.staging.naysha.online/` -> `proxy.ts` sets `x-tenant: test-school-a` -> isolated inside staging!
  - **DNS/TLS Note:** Production's `*.naysha.online` wildcard TLS certificate covers only single-level subdomains (`foo.naysha.online`), NOT `*.staging.naysha.online`. Vercel & DNS must explicitly add `*.staging.naysha.online` and `www.staging.naysha.online` mapped exclusively to `feature/whatsapp-phase-1-remediation`. Note also production sends HSTS `includeSubDomains` (`proxy.ts:10`), so valid TLS on staging subdomains is mandatory (HTTPS only).
- **Option B — Separate Root Domain (Maximum Isolation):**
  - Register/map a separate domain with `www.<staging-domain>.tld` + `*.<staging-domain>.tld` mapped to `feature/whatsapp-phase-1-remediation`. Access marketing/root via `www.<staging-domain>.tld` (note `proxy.ts` expects `www` or `"naysha"` to skip tenant extraction).

### Production Untouched Verification
- Mapping `*.staging.naysha.online` / `www.staging.naysha.online` strictly to Preview/`staging` branch `feature/whatsapp-phase-1-remediation` leaves `naysha.online`, `www.naysha.online`, `erp.naysha.online`, and existing `*.naysha.online` production records pointing at the `main` Production deployment.

---

## 4. Complete Application Environment-Variable Inventory

All **26** `process.env.*` variables (plus `NODE_ENV`) referenced anywhere in `app/`, `components/`, `lib/`, `hooks/`, `context/`, `proxy.ts`, `next.config.ts`, and `capacitor.config.ts`:

| Variable | Scope | Files Referencing It | Staging Requirement |
| --- | --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Client + Server | `lib/supabase.ts`, `lib/supabase-admin.ts`, `app/api/auth/request-password-reset/route.ts` | **Mandatory — Separate Staging Supabase URL** |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Client + Server | `lib/supabase.ts`, `app/api/auth/request-password-reset/route.ts` | **Mandatory — Staging Supabase Anon Key** |
| `SUPABASE_SERVICE_ROLE_KEY` | Server-only | `lib/supabase-admin.ts` | **Mandatory — Staging Supabase Service Key** |
| `UPSTASH_REDIS_REST_URL` | Server-only | `lib/security.ts`, `lib/whatsapp-state-store.ts`, `lib/whatsapp-phone-selection-store.ts`, `lib/internal-nonce-store.ts` | **Mandatory — Separate Staging Upstash Redis URL** |
| `UPSTASH_REDIS_REST_TOKEN` | Server-only | `lib/security.ts`, `lib/whatsapp-state-store.ts`, `lib/whatsapp-phone-selection-store.ts`, `lib/internal-nonce-store.ts` | **Mandatory — Staging Upstash Redis Token** |
| `INTERNAL_WHATSAPP_SECRET_ADMISSION_ENQUIRY` | Server-only | `lib/internal-service-auth.ts` | **Mandatory — Fresh staging random secret** |
| `INTERNAL_WHATSAPP_SECRET_ADMISSIONS` | Server-only | `lib/internal-service-auth.ts` | **Mandatory — Fresh staging random secret** |
| `INTERNAL_WHATSAPP_SECRET_TEACHER_CREATION` | Server-only | `lib/internal-service-auth.ts` | **Mandatory — Fresh staging random secret** |
| `INTERNAL_WHATSAPP_SECRET_HOMEWORK` | Server-only | `lib/internal-service-auth.ts` | **Mandatory — Fresh staging random secret** |
| `INTERNAL_WHATSAPP_SECRET_NOTIFICATIONS` | Server-only | `lib/internal-service-auth.ts` | **Mandatory — Fresh staging random secret** |
| `INTERNAL_WHATSAPP_SECRET_PAYMENT_RETRY` | Server-only | `lib/internal-service-auth.ts` | **Mandatory — Fresh staging random secret** |
| `META_APP_ID` | Server runtime (`connect` JSON) | `app/api/whatsapp/{connect,callback,phone-selection,test}/route.ts`, `lib/whatsapp-cloud.ts` | **Mandatory — Sandbox/Staging Meta App ID** |
| `META_APP_SECRET` | Server-only | `app/api/whatsapp/{callback,phone-selection,test,webhook}/route.ts`, `lib/whatsapp-cloud.ts` | **Mandatory — Sandbox/Staging Meta App Secret** |
| `META_WHATSAPP_CONFIG_ID` | Server runtime (`connect` JSON) | `app/api/whatsapp/connect/route.ts` | **Mandatory — Embedded Signup Config ID** |
| `META_WHATSAPP_TOKEN` | Server-only | `lib/whatsapp-cloud.ts` | **Sandbox central fallback sender token** |
| `META_PHONE_NUMBER_ID` | Server-only | `lib/whatsapp-cloud.ts` | **Sandbox central fallback phone ID** |
| `WHATSAPP_VERIFY_TOKEN` | Server-only | `app/api/whatsapp/webhook/route.ts` | **Mandatory — Unique staging verify token** |
| `WHATSAPP_CLOUD_API_VERSION` | Server-only (Optional) | `lib/whatsapp-meta-version.ts` | Defaults to `v23.0` (must match `/^v\d+\.0$/`) |
| `WHATSAPP_TEMPLATE_NAME` | Server-only (Optional) | `app/api/send-whatsapp/route.ts`, `lib/whatsapp-cloud.ts` | Defaults to `school_notice` |
| `NEXT_PUBLIC_META_SDK_VERSION` | Client (Optional) | `app/api/whatsapp/connect/route.ts` | Defaults to `v23.0` |
| `OTP_SECRET` | Server-only | `app/api/auth/parent-otp/verify/route.ts` | Needed for Parent OTP verification; use staging-unique secret |
| `RESEND_API_KEY` | Server-only | `app/api/auth/parent-otp/send/route.ts` | Staging Resend key (or test key) if testing OTP emails |
| `RESEND_FROM_EMAIL` | Server-only (Optional) | `app/api/auth/parent-otp/send/route.ts` | Defaults to `onboarding@resend.dev` |
| `ANTHROPIC_API_KEY` | Server-only (Optional) | `lib/claude.ts` | Needed only if testing AI endpoints on staging |
| `CLAUDE_MODEL` | Server-only (Optional) | `lib/claude.ts` | Defaults to `claude-sonnet-4-6` |
| `NEXT_PUBLIC_APP_URL` | Capacitor build-time only | `capacitor.config.ts` | Defaults to `https://erp.naysha.online`; only affects Android wrapper builds |

*(Note: `NAYSHA_WHATSAPP_STAGING_DEPLOYMENT_CHECKLIST.md` covered Redis, the 6 internal secrets, and Meta/WhatsApp vars, and this preflight adds the remaining Supabase, OTP, Resend, Claude, and Capacitor variables identified across the full codebase.)*

---

## 5. Supabase & Redis Isolation Requirements

### Supabase Separation
- **Must provision a separate Staging Supabase project.** No production credential (`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`) should ever be copied into Staging.
- **Schema Parity:** Staging database must be initialized with the base ERP schema plus all security and WhatsApp tables (`schools`, `profiles`, `students`, `parents`, `teachers`, `teacher_classes`, `teacher_subjects`, `classes`, `student_enrollments`, `admissions`, `admission_enquiries`, `payments`, `homework`, `notifications`, `notifications_log`, `school_whatsapp`, `settings`, `parent_otps`) and Supabase RLS policies (`supabase/migrations/*`, `meta_whatsapp_setup.sql`, etc.).
- **Auth URL Configuration (Staging Supabase Dashboard):**
  - Site URL: `https://erp.staging.naysha.online` (or `https://www.staging.naysha.online`)
  - Redirect URLs allowlist: `https://www.staging.naysha.online/**`, `https://erp.staging.naysha.online/**`, `https://*.staging.naysha.online/**` (required by `/auth/callback`, `/reset-password`, and `app/api/auth/parent-otp/send/route.ts`).
- **Synthetic Test Data Only:** Seed `test-school-a` and `test-school-b` with synthetic users/phones and zero real student/parent records.

### Upstash Redis Separation
- **Must provision a separate Staging Upstash Redis database** (`UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`), preventing key collisions or quota interference with production keys (`naysha:ratelimit:*`, `naysha:whatsapp:signup-state:*`, `naysha:whatsapp:phone-selection:*`, `naysha:whatsapp:internal-nonce:*`).
- Never reuse the production Redis URL/token.

---

## 6. Meta Callback & Webhook URL Requirements

- **Webhook Callback URL:** `https://www.staging.naysha.online/api/whatsapp/webhook` (or dedicated staging apex), configured in a **non-production/sandbox Meta Developer App** with `WHATSAPP_VERIFY_TOKEN` and `META_APP_SECRET`, subscribed to `messages`.
- **Embedded Signup Domains & Origins:** In the Sandbox Meta App Dashboard, whitelist `www.staging.naysha.online` and test school domains (`test-school-a.staging.naysha.online`, `test-school-b.staging.naysha.online`) as Allowed JavaScript SDK Domains / App Domains.
- **Session Cookie Constraints:** `wa_embedded_signup` is set with `httpOnly: true`, `sameSite: "lax"`, `path: "/api/whatsapp"`, and `secure: true` in production Node builds — staging MUST use HTTPS (Vercel preview/custom domains always terminate TLS).

---

## 7. Checklist Cross-Check

Reviewed `NAYSHA_WHATSAPP_STAGING_DEPLOYMENT_CHECKLIST.md`:
- Accurately covers Upstash Redis, all 6 `INTERNAL_WHATSAPP_SECRET_*` names, Meta app/Embedded Signup config, `WHATSAPP_CLOUD_API_VERSION=v23.0`, `/api/whatsapp/webhook`, server-only secret hygiene, two-school synthetic setup, verification checklist, and rollback procedure with zero secret values exposed.
- **Preflight Enhancement Noted:** Update step 7 of staging setup operationally to use 4-label `www.staging.naysha.online` / `*.staging.naysha.online` (or a separate root domain) rather than bare `staging.naysha.online` so `proxy.ts` and `lib/auth-storage.ts` keep tenant redirects completely inside staging, and provision the additional non-WhatsApp env vars (`NEXT_PUBLIC_SUPABASE_*`, `SUPABASE_SERVICE_ROLE_KEY`, `OTP_SECRET`, `RESEND_API_KEY`) listed in Section 4.

---

## 8. Identified Blockers Before Launching Staging Deployment

1. **[BLOCKER-1] Uncommitted & Unpushed Feature Branch:** All Phase 1–1.3 code sits uncommitted in the local worktree on local branch `feature/whatsapp-phase-1-remediation` (zero commits ahead of `origin/main` yet, and pre-existing temporary artifacts like `sitemap-check.xml`/`sitemap-headers.txt` remain untracked). Vercel cannot build the branch until the team cleans/stages intended changes, commits, and pushes `feature/whatsapp-phase-1-remediation` to `origin`.
2. **[BLOCKER-2] Unverified Vercel Environment Scoping ("All Environments" Risk):** Live Vercel project settings could not be inspected offline (read-only rule + no local Vercel CLI). Deploying `feature/whatsapp-phase-1-remediation` before verifying that Production Supabase (`NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`) and Production Redis (`UPSTASH_REDIS_REST_*`) are **not** inherited by Preview/Staging environments risks connecting Staging directly to Production data.
3. **[BLOCKER-3] Unprovisioned Staging External Infrastructure:** Dedicated Staging Supabase project, Staging Upstash Redis instance, Sandbox Meta App + Embedded Signup Config ID + Webhook setup, six fresh `INTERNAL_WHATSAPP_SECRET_*` secrets, `OTP_SECRET`, and `RESEND_API_KEY` remain to be provisioned in Vercel Staging.
4. **[BLOCKER-4] Multi-Tenant Staging Wildcard Domain & TLS:** Default `*.vercel.app` preview domains and bare 3-label `staging.naysha.online` both break `resolveTenantOrigin()`/`proxy.ts` multi-tenant isolation. Wildcard DNS (`*.staging.naysha.online` + `www.staging.naysha.online`, or a separate staging domain) must be mapped strictly to Staging in DNS and Vercel before multi-tenant staging tests can run.

---

## 9. Recommended Staging Deployment Sequence

1. **Provision Isolated Staging Backends First (Before Any Code Push):**
   - Create Staging Supabase project -> apply schema/RLS migrations -> seed synthetic `test-school-a` & `test-school-b`.
   - Create Staging Upstash Redis database.
   - Configure non-production/sandbox Meta App (App ID/Secret, Embedded Signup Config ID, Sandbox WABA/test numbers, `WHATSAPP_VERIFY_TOKEN`).
   - Generate 6 new random `INTERNAL_WHATSAPP_SECRET_*` secrets and a new `OTP_SECRET`.
2. **Configure Vercel `staging` / Branch-Scoped Preview Environment (Strict Scope):**
   - Verify all production env vars in Vercel apply **only** to `Production` (remove any `Preview`/`All Environments` inheritance for Supabase/Redis/Meta).
   - Add all Staging variables from Section 4 scoped strictly to the `staging` custom environment or branch `feature/whatsapp-phase-1-remediation`.
3. **Configure Staging Wildcard Domain & Auth Redirects:**
   - Map `www.staging.naysha.online`, `erp.staging.naysha.online`, and `*.staging.naysha.online` (or separate staging domain) solely to `feature/whatsapp-phase-1-remediation` in Vercel and DNS.
   - Whitelist those staging origins in Staging Supabase Auth Redirect URLs and Sandbox Meta App Domains.
   - Set Meta Staging Webhook URL to `https://www.staging.naysha.online/api/whatsapp/webhook`.
4. **Clean, Commit & Push Feature Branch (Upon Explicit Authorization):**
   - Stage only intended implementation/test/report files (exclude temporary scratch outputs such as `sitemap-check.xml` / `sitemap-headers.txt`), commit to `feature/whatsapp-phase-1-remediation`, and push to `origin/feature/whatsapp-phase-1-remediation`.
5. **Verify Staging Deployment & Run Checklist:**
   - Confirm Production (`main` -> `naysha.online`) deployment ID and domain aliases remain completely unchanged.
   - Execute `NAYSHA_WHATSAPP_STAGING_DEPLOYMENT_CHECKLIST.md` Section 9 against `www.staging.naysha.online` and `test-school-a.staging.naysha.online` / `test-school-b.staging.naysha.online`.

---

## 10. Rollback & Production Protection Precautions

- **Production Zero-Touch Guarantee:** Never merge `feature/whatsapp-phase-1-remediation` into `main` or promote a Preview/Staging build to Production during staging validation.
- **Database Safety:** Staging uses an independent Supabase instance, so even destructive testing on `test-school-a`/`test-school-b` cannot touch production student/payment rows; no schema migrations exist on this branch.
- **Instant Staging Teardown:** Delete the staging Vercel branch deployment/domain alias, revoke the sandbox Meta OAuth tokens/webhook, and flush the staging Redis/Supabase instances cleanly without any impact on `main` (`naysha.online`).
- **Existing Production Rollback:** Existing Production deployment on `main` remains pinned and instantly promotable in Vercel Deployments (`prj_CjeDM3XXFBOtlAXvpnnvxuwJDMo8`) regardless of preview builds on `feature/whatsapp-phase-1-remediation`.

---

## Final Status

**PREFLIGHT BLOCKED**  
*(Repository and architectural design are staging-capable with zero code conflicts against production, provided Blockers 1–4 above—branch commit/push after review, strict Vercel Preview/Staging env scoping, isolated Staging Supabase/Redis/Meta provisioning, and 4-label/wildcard staging DNS—are completed before deployment.)*
