# NaySha EduCore — Vercel Environment Isolation Audit

**Audit Date:** 2026-12-17  
**Project Audited:** `naysha-educore` (`prj_CjeDM3XXFBOtlAXvpnnvxuwJDMo8`)  
**Team / Plan:** `mdnayabahmad441-maker's projects` (`team_TvDaFkVys7ZYKQxChEjwjWUK`) — **`hobby`** plan  
**Target Branch Under Review:** `feature/whatsapp-phase-1-remediation`  
**Audit Method:** Read-only Vercel MCP inspection (`decrypt: "false"`, `hiddenProductionEnvCount: 0`) + read-only codebase inspection. Zero values were decrypted, viewed, copied, or logged; zero settings were altered.

**Final Status: `BLOCKED`**  
*(Production Supabase, central Meta WhatsApp sender, Resend, and Anthropic credentials in Vercel currently include the `preview` target with `gitBranch: null`. Any Preview/Staging deployment created right now would directly inherit Production credentials.)*

---

## 1. Project & Branch Configuration

| Property | Observed Value | Evidence / Source |
| --- | --- | --- |
| **Project Name** | `naysha-educore` | `get_project` |
| **Project ID** | `prj_CjeDM3XXFBOtlAXvpnnvxuwJDMo8` | `get_project`, `.vercel/project.json` |
| **Org / Team ID** | `team_TvDaFkVys7ZYKQxChEjwjWUK` (`mdnayabahmad441-makers-projects`) | `get_project`, `get_team` |
| **Vercel Plan** | `hobby` | `get_git_deployment_context` |
| **Git Repository** | GitHub `mdnayabahmad441-maker/naysha-educore` | `get_git_deployment_context` |
| **Current Production Branch** | `main` (latest READY deployment `dpl_Hd9v656NjRtiBVWxTERcoqd3gzyk` on commit `a0b5d31`) | `get_project`, `list_deployments` |
| **Custom `staging` Environment** | **Does not exist (`environments: []`, `accountLimit.total: 0`)** | `list_project_custom_environments` |
| **Preview Deployments** | Enabled at platform level by Git integration (0 prior Preview deployments recorded) | `list_deployments(target="preview")` |
| **Branch Override for `feature/whatsapp-phase-1-remediation`** | **None (`envs: []`, `hiddenProductionEnvCount: 0`)** | `filter_project_envs(gitBranch=...)` |
| **Existing Domains (`gitBranch: null`, `customEnvironmentId: null`)** | `naysha.online` (308 -> `www.naysha.online`), `www.naysha.online`, `*.naysha.online`, `erp.naysha.online`, `naysha-educore.vercel.app` (all verified) | `list_project_domains` |

---

## 2. Environment-Variable Scope Inventory (Names & Scopes Only)

All **18** project environment variables returned by Vercel (`hiddenProductionEnvCount: 0`, `decrypt: "false"`), plus requested/app-referenced variables not yet configured in Vercel:

### A. Configured Variables Present in Vercel (`18` total)

| Variable Name | Vercel Storage Type | Environment Scope (`target`) | Git Branch Restriction | Custom Env | Preview Accessible? | Classification | Isolation Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | `encrypted` | `development`, `preview`, `production` | `null` | `[]` | **YES** | Public URL (Data Boundary) | **RISK** |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | `encrypted` | `development`, `preview`, `production` | `null` | `[]` | **YES** | Public Anon Key | **RISK** |
| `SUPABASE_SERVICE_ROLE_KEY` | `encrypted` | `development`, `preview`, `production` | `null` | `[]` | **YES** | **Secret (Admin Bypass)** | **RISK** |
| `META_APP_ID` | `sensitive` | `preview`, `production` | `null` | `[]` | **YES** | Public / App ID | **RISK** |
| `META_APP_SECRET` | `sensitive` | `production` only | `null` | `null` | **NO** | **Secret** | **SAFE** |
| `META_WHATSAPP_CONFIG_ID` | `encrypted` | `production` only | `null` | `[]` | **NO** | Config ID | **SAFE** |
| `META_WHATSAPP_TOKEN` | `sensitive` | `preview`, `production` | `null` | `[]` | **YES** | **Secret (Sender Token)** | **RISK** |
| `META_PHONE_NUMBER_ID` | `sensitive` | `preview`, `production` | `null` | `[]` | **YES** | Sender Identifier | **RISK** |
| `WHATSAPP_TEMPLATE_NAME` | `sensitive` | `preview`, `production` | `null` | `[]` | **YES** | Public Config | **RISK** |
| `META_CONFIG_ID` *(extra/legacy)* | `sensitive` | `preview`, `production` | `null` | `[]` | **YES** | Config ID | **RISK** |
| `META_WHATSAPP_REDIRECT_URI` *(extra/legacy)* | `sensitive` | `preview`, `production` | `null` | `[]` | **YES** | Config URL | **RISK** |
| `META_BUSINESS_ACCOUNT_ID` *(extra/legacy)* | `sensitive` | `preview`, `production` | `null` | `[]` | **YES** | WABA Identifier | **RISK** |
| `ANTHROPIC_API_KEY` | `sensitive` | `preview`, `production` | `null` | `[]` | **YES** | **Secret** | **RISK** |
| `RESEND_API_KEY` | `encrypted` | `development`, `preview`, `production` | `null` | `[]` | **YES** | **Secret** | **RISK** |
| `TWILIO_ACCOUNT_SID` *(extra/legacy)* | `sensitive` | `preview`, `production` | `null` | `[]` | **YES** | Identifier | **RISK** |
| `TWILIO_AUTH_TOKEN` *(extra/legacy)* | `sensitive` | `preview`, `production` | `null` | `[]` | **YES** | **Secret** | **RISK** |
| `TWILIO_PHONE_NUMBER` *(extra/legacy)* | `sensitive` | `preview`, `production` | `null` | `[]` | **YES** | Identifier | **RISK** |
| `INTERAKT_API_KEY` *(extra/legacy)* | `sensitive` | `preview`, `production` | `null` | `[]` | **YES** | **Secret** | **RISK** |

### B. Required / App-Referenced Variables Not Yet Present in Vercel

| Variable Name | Expected Classification | Present in Vercel? | Notes |
| --- | --- | --- | --- |
| `UPSTASH_REDIS_REST_URL` | **Secret / Auth URL** | **Absent** | Fail-closed `503` on onboarding & internal signed claims until configured per environment |
| `UPSTASH_REDIS_REST_TOKEN` | **Secret** | **Absent** | Required paired with `UPSTASH_REDIS_REST_URL` |
| `INTERNAL_WHATSAPP_SECRET_ADMISSION_ENQUIRY` | **Secret** | **Absent** | Needed for Phase 1.2+ internal WhatsApp authentication |
| `INTERNAL_WHATSAPP_SECRET_ADMISSIONS` | **Secret** | **Absent** | Needed for Phase 1.2+ internal WhatsApp authentication |
| `INTERNAL_WHATSAPP_SECRET_TEACHER_CREATION` | **Secret** | **Absent** | Needed for Phase 1.2+ internal WhatsApp authentication |
| `INTERNAL_WHATSAPP_SECRET_HOMEWORK` | **Secret** | **Absent** | Needed for Phase 1.2+ internal WhatsApp authentication |
| `INTERNAL_WHATSAPP_SECRET_NOTIFICATIONS` | **Secret** | **Absent** | Needed for Phase 1.2+ internal WhatsApp authentication |
| `INTERNAL_WHATSAPP_SECRET_PAYMENT_RETRY` | **Secret** | **Absent** | Needed for Phase 1.2+ internal WhatsApp authentication |
| `WHATSAPP_VERIFY_TOKEN` | **Secret** | **Absent** | Webhook `GET /api/whatsapp/webhook` fails 403 without it |
| `WHATSAPP_CLOUD_API_VERSION` | Public Config | **Absent** | Code defaults to `v23.0` |
| `NEXT_PUBLIC_META_SDK_VERSION` | Public Config | **Absent** | Code defaults to `v23.0` |
| `OTP_SECRET` | **Secret** | **Absent** | Required for `POST /api/auth/parent-otp/verify` (fails 500 if unset) |
| `RESEND_FROM_EMAIL` | Public Config | **Absent** | Code defaults to `onboarding@resend.dev` |
| `CLAUDE_MODEL` | Public Config | **Absent** | Code defaults to `claude-sonnet-4-6` |

*(No Vercel Shared Environment Variables or hidden production variables exist per `hiddenProductionEnvCount: 0`.)*

---

## 3. Supabase Isolation Findings

| Variable | Classification | Rationale |
| --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | **`RISK`** | Scoped to `["development", "preview", "production"]` with `gitBranch: null`. Preview deployments inherit the Production Supabase project URL. |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | **`RISK`** | Scoped to `["development", "preview", "production"]` with `gitBranch: null`. Preview deployments authenticate against Production Supabase Auth. |
| `SUPABASE_SERVICE_ROLE_KEY` | **`RISK`** | Scoped to `["development", "preview", "production"]` with `gitBranch: null`. **Critical risk:** Preview/Staging code has full RLS-bypass administrative write access to Production school, student, fee, and admission tables. |

- Branch-specific Preview override check for `feature/whatsapp-phase-1-remediation`: **None exists (`envs: []`).**

---

## 4. Redis Isolation Findings

| Variable | Classification | Rationale |
| --- | --- | --- |
| `UPSTASH_REDIS_REST_URL` | **`SAFE` (Not configured in Vercel)** | Absent from all Vercel targets (`production` and `preview`), so Preview/Staging cannot inherit a Production Redis URL right now. **Operational note:** When Redis is added, it must be added with separate staging vs. production credentials (never shared across `preview` and `production`). Without Redis configured, Phase 1.2/1.3 nonce and onboarding state stores fail closed with `503`. |
| `UPSTASH_REDIS_REST_TOKEN` | **`SAFE` (Not configured in Vercel)** | Absent from all Vercel targets. Same isolation and `503` fail-closed requirement applies. |

---

## 5. Meta & Internal-Secret Findings

- **Already Safe (Production-only):**
  - `META_APP_SECRET` (`target: ["production"]`) — Not accessible to Preview/Staging (`SAFE`).
  - `META_WHATSAPP_CONFIG_ID` (`target: ["production"]`) — Not accessible to Preview/Staging (`SAFE`).
- **Exposed to Preview (`RISK`):**
  - `META_WHATSAPP_TOKEN`, `META_PHONE_NUMBER_ID`, `META_APP_ID`, `WHATSAPP_TEMPLATE_NAME`, plus legacy `META_CONFIG_ID`, `META_WHATSAPP_REDIRECT_URI`, `META_BUSINESS_ACCOUNT_ID` all include `preview` with `gitBranch: null`. Deploying Staging now would hand Staging the **Production central WhatsApp sender token and phone ID**, creating a real risk of sending messages to real recipients from Staging/Preview builds.
- **Internal Secrets (`INTERNAL_WHATSAPP_SECRET_*`):** None exist in Vercel yet (`Absent`). Must be provisioned as six distinct staging-only secrets (and later six distinct production-only secrets).
- **Other Exposed Secrets (`RISK`):** `ANTHROPIC_API_KEY` (`preview`, `production`), `RESEND_API_KEY` (`development`, `preview`, `production`), plus legacy `TWILIO_*` and `INTERAKT_API_KEY` (`preview`, `production`).

---

## 6. Preview Inheritance Risks

1. **Direct Production DB Mutation from Preview:** Because all three Supabase variables (`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`) include `preview` with no `gitBranch` restriction, any Preview deployment pushed for `feature/whatsapp-phase-1-remediation` would read/write live production customer data immediately on first request.
2. **Production WhatsApp & Email Dispatch from Preview:** Preview builds inherit `META_WHATSAPP_TOKEN`, `META_PHONE_NUMBER_ID`, and `RESEND_API_KEY`, enabling unintended outbound production communications.
3. **Production Deployment Branch Contamination / Preview Bypass via Existing Domains:** Because existing wildcard `*.naysha.online` has `gitBranch: null`, Preview deployments get `*.vercel.app` URLs only, while bare domain/subdomain assumptions (`lib/auth-storage.ts`) can redirect back to `*.naysha.online` if staging domains are misconfigured.

---

## 7. Evaluation of Staging Isolation Options on Vercel

### Can a dedicated Custom Environment named `staging` be created on `naysha-educore`?
- **No — not on the current Vercel plan.** `get_git_deployment_context` reports team plan **`hobby`**, and `list_project_custom_environments` explicitly returned **`accountLimit.total: 0`**. Vercel Custom Environments (`staging`) are unavailable on Hobby accounts without upgrading the Vercel team plan.

### Practical Isolation Options Compared

#### Option 1 — Separate Standalone Staging Vercel Project (`naysha-educore-staging`) *(Strongly Recommended on Hobby)*
- Create a second Vercel project (`naysha-educore-staging`) under the same team linked to `mdnayabahmad441-maker/naysha-educore` with its **Production Branch** set to `feature/whatsapp-phase-1-remediation`:
  - **Can be restricted to the feature branch?** Yes (`Production Branch = feature/whatsapp-phase-1-remediation`).
  - **Own isolated environment variables?** **100% isolated.** Zero possibility of inheriting `naysha-educore` Production variables (`NEXT_PUBLIC_SUPABASE_*`, `SUPABASE_SERVICE_ROLE_KEY`, `META_WHATSAPP_TOKEN`, `RESEND_API_KEY`, etc.).
  - **Dedicated staging domains?** Yes — assign `www.staging.naysha.online`, `erp.staging.naysha.online`, and `*.staging.naysha.online` (or a dedicated staging root domain) exclusively to `naysha-educore-staging`.
  - **Production `naysha-educore` untouched?** **100% untouched** (zero edits to existing `naysha-educore` env vars, branches, or domains, and existing production rollback remains completely independent).

#### Option 2 — Branch-Scoped `Preview` Overrides Inside Existing `naysha-educore`
If staying inside `naysha-educore` on the `hobby` plan using `target: ["preview"]` + `gitBranch: "feature/whatsapp-phase-1-remediation"`:
- **Exact Mandatory Changes Before Pushing `feature/whatsapp-phase-1-remediation`:**
  1. Remove `"preview"` (and review `"development"`) from the `target` list of **all 16 variables** currently exposing Production resources to Preview (`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `META_APP_ID`, `META_WHATSAPP_TOKEN`, `META_PHONE_NUMBER_ID`, `WHATSAPP_TEMPLATE_NAME`, `META_CONFIG_ID`, `META_WHATSAPP_REDIRECT_URI`, `META_BUSINESS_ACCOUNT_ID`, `ANTHROPIC_API_KEY`, `RESEND_API_KEY`, `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_PHONE_NUMBER`, `INTERAKT_API_KEY`), keeping them strictly scoped to **`["production"]`** (keeping exact existing Production values intact).
  2. Add dedicated **Staging Supabase, Staging Upstash Redis, Sandbox Meta App/Sender, Staging OTP/Resend/Claude, and six fresh Staging `INTERNAL_WHATSAPP_SECRET_*`** variables scoped strictly to `target: ["preview"]`, `gitBranch: "feature/whatsapp-phase-1-remediation"`.
  3. Add Staging domains (`www.staging.naysha.online`, `erp.staging.naysha.online`, `*.staging.naysha.online`) scoped to `gitBranch: "feature/whatsapp-phase-1-remediation"`.
  - *Caveat:* On Option 2, modifying `target` on existing `naysha-educore` variables changes project env configuration on the production project itself (though Production values stay untouched), and accidental omission of a single variable override would cause inheritance if `preview` remained checked. Option 1 (`naysha-educore-staging`) eliminates that human-error surface completely.

---

## 8. Safety Confirmation

- Verified **zero** Vercel project settings, environment variables, environment values, domains, or Git branches were created, modified, deleted, or pushed during this audit.
- Checked `filter_project_envs` exclusively with `decrypt: "false"` and extracted only variable metadata (`key`, `type`, `target`, `gitBranch`, `customEnvironmentIds`); **zero secret or plain variable values were viewed, copied, or printed**.
- Production deployment (`dpl_Hd9v656NjRtiBVWxTERcoqd3gzyk` on `main`) and all five production domains remain completely untouched.

---

## Final Status

**`BLOCKED`**  
*(Production Supabase (`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`), `META_WHATSAPP_TOKEN`, `META_PHONE_NUMBER_ID`, `META_APP_ID`, `ANTHROPIC_API_KEY`, `RESEND_API_KEY`, and legacy messaging secrets are currently exposed to `preview` with `gitBranch: null`, and Vercel Custom Environments (`staging`) are unavailable on the `hobby` plan (`accountLimit.total === 0`). Isolate Preview/Staging credentials via either a separate `naysha-educore-staging` Vercel project or stripping `preview` from all Production variables plus branch-scoped overrides before deploying `feature/whatsapp-phase-1-remediation`.)*
