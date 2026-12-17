# NaySha EduCore — Staging Vercel Project Creation Preflight

**Audit Date:** 2026-12-17  
**Target Team:** `mdnayabahmad441-maker's projects` (`team_TvDaFkVys7ZYKQxChEjwjWUK`) — **`hobby`** plan  
**Proposed New Project:** `naysha-educore-staging`  
**Proposed Production Branch:** `feature/whatsapp-phase-1-remediation`  
**Existing Production Project:** `naysha-educore` (`prj_CjeDM3XXFBOtlAXvpnnvxuwJDMo8`, untouched)  
**Audit Method:** Read-only Vercel MCP inspection (`list_projects`, `get_project`, `list_domains`, `get_records`, `get_domain_config`, `list_project_domains`, `get_git_deployment_context`) + official Vercel documentation + local MCP schema inspection. Zero projects, domains, DNS records, env vars, or commits were created or modified.

**Final Status: `PARTIAL`**  
*(Creating an isolated `naysha-educore-staging` project linked to `mdnayabahmad441-maker/naysha-educore` with independent env vars and explicit staging subdomains is supported on the Hobby plan without altering `naysha-educore`. Three pre-creation conditions remain only partially verifiable offline/read-only: nested wildcard `*.staging.naysha.online` conflict handling alongside `*.naysha.online`, setting `productionBranch` outside MCP tool schemas after pushing `feature/whatsapp-phase-1-remediation`, and preventing unisolated Preview builds on `naysha-educore` upon Git push.)*

---

## Verification Summary (Items 1–8)

### 1. Hobby Plan Project Capacity
- **Result:** **VERIFIED — YES**
- **Evidence:** `list_projects(teamId="team_TvDaFkVys7ZYKQxChEjwjWUK")` returned **2** existing projects (`nayab-ventures` and `naysha-educore`). Vercel Hobby documentation confirms a limit of **200 projects** per team/account. Adding `naysha-educore-staging` (3/200) is well within capacity.

### 2. Linking `mdnayabahmad441-maker/naysha-educore` to a Second Project
- **Result:** **VERIFIED — YES**
- **Evidence:** Vercel documentation explicitly supports connecting the same GitHub repository (`mdnayabahmad441-maker/naysha-educore`) to multiple independent Vercel projects (for monorepos, multi-zone setups, and isolated staging/production replicas).

### 3. Project Name & Production Branch (`naysha-educore-staging` / `feature/whatsapp-phase-1-remediation`)
- **Project Name:** **VERIFIED AVAILABLE** (`naysha-educore-staging` does not appear in `list_projects` and satisfies the 100-character name limit in `create_project.json`).
- **Production Branch:** **SUPPORTED WITH IMPLEMENTATION NOTES:**
  - Vercel project settings support a custom **Production Branch** (`feature/whatsapp-phase-1-remediation`).
  - **Remote Branch Prerequisite:** `feature/whatsapp-phase-1-remediation` currently exists only locally (uncommitted/unpushed). Vercel requires the branch to exist on `github.com/mdnayabahmad441-maker/naysha-educore` before Production builds from it can run.
  - **Tooling Note:** Inspected `create_project.json` and `update_project.json` MCP schemas — neither exposes a `productionBranch` field directly; set `Production Branch = feature/whatsapp-phase-1-remediation` via Vercel Dashboard (**Project Settings -> Environments / Git Integration**) or Vercel REST API when importing/configuring the project.

### 4. Preserving `naysha-educore` Git Integration & Production Coupling Warning
- **Result:** **VERIFIED — YES (WITH CRITICAL PUSH-TRIGGER WARNING)**
- **Evidence:** Linking `mdnayabahmad441-maker/naysha-educore` to `naysha-educore-staging` does **not** alter `naysha-educore`'s Git link, Production Branch (`main`), or live deployments (`dpl_Hd9v656NjRtiBVWxTERcoqd3gzyk`).
- **Operational Side Effect to Mitigate:**
  1. When `main` is pushed, GitHub webhooks notify *both* projects. Configure `previewDeploymentsDisabled: true` (supported in `create_project` / `update_project`) on `naysha-educore-staging` so pushes to `main` do not create extra preview builds on staging.
  2. When `feature/whatsapp-phase-1-remediation` is pushed to GitHub, `naysha-educore` (still connected to the same repository) will attempt a **Preview deployment** of `feature/whatsapp-phase-1-remediation` unless Preview deployments are disabled or ignored on `naysha-educore`. Because `naysha-educore` currently exposes Production Supabase and Meta credentials to `preview` (documented in `NAYSHA_VERCEL_ENVIRONMENT_ISOLATION_AUDIT.md`), **strip `"preview"` from `naysha-educore`'s production environment variables (or prevent preview builds of that branch) BEFORE pushing `feature/whatsapp-phase-1-remediation` to `origin`.**

### 5. Domain Assignment (`www.staging.naysha.online`, `erp.staging.naysha.online`, `*.staging.naysha.online`)
- **`www.staging.naysha.online` & `erp.staging.naysha.online`:** **VERIFIED — ASSIGNABLE**
  - `list_domains` confirms `naysha.online` (`zone: true`, `serviceType: "zeit.world"`, nameservers `ns1.vercel-dns.com` / `ns2.vercel-dns.com`) is owned by the same team (`team_TvDaFkVys7ZYKQxChEjwjWUK`).
  - Vercel supports assigning explicit subdomains on a team-owned zone to a second project (`HTTP-01` challenge), taking routing precedence over `*.naysha.online` on `naysha-educore`.
- **`*.staging.naysha.online`:** **PARTIALLY VERIFIED — NEEDS LIVE ATTACH CHECK (WITH CONFIRMED FALLBACK)**
  - `get_domain_config("*.staging.naysha.online")` confirms Vercel DNS supports `DNS-01` (`acceptedChallenges: ["dns-01"]`, `serviceType: "zeit.world"`), which is mandatory for wildcard TLS issuance and auto-managed by Vercel when Vercel Nameservers are active.
  - **Overlap Constraint:** `naysha-educore` currently has `*.naysha.online` bound (`list_project_domains`). Vercel domain policy restricts overlapping wildcard domains across projects under the same apex (`"Already in use"` risk if Vercel treats `*.staging.naysha.online` as conflicting with `*.naysha.online`). Whether Vercel's backend permits a 4-level child wildcard on a second project can only be definitively confirmed during domain addition.
  - **Guaranteed Fallback (Zero Wildcard Conflict):** If Vercel rejects `*.staging.naysha.online`, assign explicit test-school subdomains **`test-school-a.staging.naysha.online`** and **`test-school-b.staging.naysha.online`** directly to `naysha-educore-staging`. Explicit subdomains use `HTTP-01`, do not conflict with `*.naysha.online`, remain well inside Hobby's 50-domain project limit, and work identically with `proxy.ts`, `lib/schoolFromRequest.ts`, and `lib/auth-storage.ts`.

### 6. DNS Records Required on `naysha.online` (`get_records` Read-Only Inspection)
- **Observed Live Zone (`naysha.online`, `12` records):**
  - Currently has `ALIAS` `""` -> `dfb0466c3bc33f19.vercel-dns-017.com`, `ALIAS` & `CNAME` `"*"` -> `dfb0466c3bc33f19.vercel-dns-017.com.`, `CNAME` `"www"` -> `dfb0466c3bc33f19.vercel-dns-017.com.`, plus Google/Facebook verification TXT, Resend DKIM/SPF/MX, and CAA records.
  - `get_domain_config` for `www.staging.naysha.online` and `*.staging.naysha.online` currently shows `ipStatus: "required-change"` with `recommendedCNAME: "cname.vercel-dns.com."` because no explicit child records exist yet (traffic currently matches `*`).
- **Records Needed When Staging Project Is Created (Leave all existing Production records untouched):**
  - Do **NOT** modify `""` (apex), `"*"`, `"www"`, `send`, `resend._domainkey`, or existing TXT/CAA records.
  - Create child records in `naysha.online` pointing to the DNS target assigned by Vercel to `naysha-educore-staging` (typically `cname.vercel-dns.com.`):
    - `www.staging` -> `CNAME`
    - `erp.staging` -> `CNAME`
    - `*.staging` -> `CNAME` *(or `test-school-a.staging` & `test-school-b.staging` -> `CNAME` if explicit subdomains are used)*
    - Temporary `_acme-challenge.staging` TXT records for `DNS-01` are managed automatically by Vercel because `naysha.online` uses Vercel DNS (`zeit.world`).

### 7. Environment Variable Independence
- **Result:** **VERIFIED — YES**
- **Evidence:** In Vercel, environment variables belong exclusively to their owning project unless Team Shared Environment Variables exist. `naysha-educore` uses zero Custom Environments and zero shared env linkages (`filter_project_envs` showed `customEnvironmentIds: []`/`null`). A newly created `naysha-educore-staging` project starts with `0` environment variables and cannot read any variable from `naysha-educore`.

### 8. Hobby Plan Limits & Operational Restrictions Relevant to Staging
- **Projects Limit:** 200 projects per team (2 currently used -> sufficient).
- **Custom Domains Limit:** 50 custom domains per project (staging needs 3–4 domains -> sufficient).
- **Custom Environments:** Unavailable (`accountLimit.total: 0`), already mitigated by using separate project `naysha-educore-staging`.
- **Deployment Protection / Auth:** On Hobby, Deployment Protection (`passwordProtection` / `ssoProtection`) is disabled on `naysha-educore` (`false`), and Hobby preview/staging custom domains are publicly reachable over HTTPS once mapped. Staging MUST use isolated Staging Supabase/Redis, non-production sandbox Meta assets, and strictly synthetic non-PII test data.
- **Usage & Runtime Quotas:** Hobby plan enforces shared build queue, standard function timeouts/memory, 100 deployments/day, single team owner seat, and non-commercial Hobby usage terms. Match `nodeVersion: "24.x"` (`get_project`) when creating `naysha-educore-staging`.

---

## Pre-Creation Sequencing Recommendations

1. **Before Creating/Pushing Anything Git-Linked:** Remediate the Preview credential exposure on `naysha-educore` (`NAYSHA_VERCEL_ENVIRONMENT_ISOLATION_AUDIT.md`) by removing `"preview"` from Production Supabase, Meta, Resend, and Anthropic variables on `naysha-educore` so any automatic preview build triggered when `feature/whatsapp-phase-1-remediation` is pushed cannot touch Production data.
2. **Provision Empty Project & Env Vars First:** Create `naysha-educore-staging` (`framework: "nextjs"`, `nodeVersion: "24.x"`, `previewDeploymentsDisabled: true`), populate all Staging-only environment variables (Staging Supabase, Staging Upstash Redis, 6 Staging `INTERNAL_WHATSAPP_SECRET_*`, Sandbox Meta, Staging `OTP_SECRET`/`RESEND_API_KEY`), and set **Production Branch = `feature/whatsapp-phase-1-remediation`** via Dashboard Git settings.
3. **Commit & Push Branch (`upon authorization`) -> Attach Staging Domains -> Verify `www.staging`, `erp.staging`, and wildcard or explicit `test-school-a/b.staging` DNS records.**

---

## Final Status

**`PARTIAL`**  
*(Creating `naysha-educore-staging` under team `team_TvDaFkVys7ZYKQxChEjwjWUK` is feasible within Hobby limits with fully isolated environment variables and explicit subdomains `www.staging.naysha.online` / `erp.staging.naysha.online`. Full readiness awaits: (1) protecting `naysha-educore` Preview variables before pushing `feature/whatsapp-phase-1-remediation`, (2) pushing `feature/whatsapp-phase-1-remediation` and setting `productionBranch` via Vercel Dashboard/REST API, and (3) verifying live domain attachment of `*.staging.naysha.online` vs. the explicit `test-school-a/b.staging.naysha.online` fallback.)*
