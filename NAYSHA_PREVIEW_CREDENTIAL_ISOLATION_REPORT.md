# NaySha EduCore — Production Project Preview Credential Isolation Report

**Date:** 2026-12-17  
**Project:** `naysha-educore` (`prj_CjeDM3XXFBOtlAXvpnnvxuwJDMo8`)  
**Team:** `team_TvDaFkVys7ZYKQxChEjwjWUK`  
**Verification Method:** Read-only Vercel `filter_project_envs(decrypt="false")` metadata & ciphertext integrity comparison (before vs. after), `get_project`, and `list_project_domains`.

**Final Status: `ISOLATED`**  
*(All 16 variables that previously included `preview` and/or `development` targets are now strictly scoped to `production` only, while preserving every Production variable ID, creation timestamp, and underlying value.)*

---

## 1. Before & After Environment Scope Inventory

Non-destructive `edit_project_env` updates specifying only `requestBody: { target: ["production"] }` succeeded across all 16 exposed variables without deleting/recreating any entry or touching any secret value:

| Variable Name | Storage Type | Before Scope (`target`) | After Scope (`target`) | Remediation Result |
| --- | --- | --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | `encrypted` | `development`, `preview`, `production` | **`production` only** | **SUCCEEDED** |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | `encrypted` | `development`, `preview`, `production` | **`production` only** | **SUCCEEDED** |
| `SUPABASE_SERVICE_ROLE_KEY` | `encrypted` | `development`, `preview`, `production` | **`production` only** | **SUCCEEDED** |
| `META_APP_ID` | `sensitive` | `preview`, `production` | **`production` only** | **SUCCEEDED** |
| `META_WHATSAPP_TOKEN` | `sensitive` | `production`, `preview` | **`production` only** | **SUCCEEDED** |
| `META_PHONE_NUMBER_ID` | `sensitive` | `preview`, `production` | **`production` only** | **SUCCEEDED** |
| `WHATSAPP_TEMPLATE_NAME` | `sensitive` | `preview`, `production` | **`production` only** | **SUCCEEDED** |
| `META_CONFIG_ID` | `sensitive` | `preview`, `production` | **`production` only** | **SUCCEEDED** |
| `META_WHATSAPP_REDIRECT_URI` | `sensitive` | `preview`, `production` | **`production` only** | **SUCCEEDED** |
| `META_BUSINESS_ACCOUNT_ID` | `sensitive` | `preview`, `production` | **`production` only** | **SUCCEEDED** |
| `ANTHROPIC_API_KEY` | `sensitive` | `preview`, `production` | **`production` only** | **SUCCEEDED** |
| `RESEND_API_KEY` | `encrypted` | `development`, `preview`, `production` | **`production` only** | **SUCCEEDED** |
| `TWILIO_ACCOUNT_SID` | `sensitive` | `preview`, `production` | **`production` only** | **SUCCEEDED** |
| `TWILIO_AUTH_TOKEN` | `sensitive` | `preview`, `production` | **`production` only** | **SUCCEEDED** |
| `TWILIO_PHONE_NUMBER` | `sensitive` | `preview`, `production` | **`production` only** | **SUCCEEDED** |
| `INTERAKT_API_KEY` | `sensitive` | `preview`, `production` | **`production` only** | **SUCCEEDED** |
| `META_APP_SECRET` *(already isolated)* | `sensitive` | `production` | `production` | **UNTOUCHED** |
| `META_WHATSAPP_CONFIG_ID` *(already isolated)* | `encrypted` | `production` | `production` | **UNTOUCHED** |

- **Failed or Skipped Variables:** **None** (16/16 target variables remediated; 2/2 already-isolated variables untouched; `Total: 18` before and `18` after).

---

## 2. Verification Results

Post-remediation `filter_project_envs(decrypt="false")`, `get_project`, and `list_project_domains` checks confirmed:
1. **Production Targets Intact:** All 18 variables retain `target: ["production"]` (zero variables accessible to `preview` or `development`).
2. **Production Values Unmodified:** SHA-256 comparison of metadata and encrypted payloads before vs. after confirmed every variable kept its exact original `id`, `createdAt`, and payload (`value_unchanged: true`).
3. **Production Deployment & Branch Untouched:** `latestDeployment` remains `dpl_Hd9v656NjRtiBVWxTERcoqd3gzyk` (`main`, `READY`); zero new deployments were triggered.
4. **Production Domains & DNS Untouched:** All 5 domains (`naysha.online`, `www.naysha.online`, `*.naysha.online`, `erp.naysha.online`, `naysha-educore.vercel.app`) remain unchanged.

---

## 3. Safety & Scope Confirmation

- Zero environment values were decrypted, read, copied, or printed (`decrypt: "false"` used throughout).
- Zero variables were deleted, recreated, or rotated.
- Zero staging projects were created yet (`naysha-educore-staging` remains uncreated per instructions).
- Zero Git commits, pushes, local source edits, or deployments occurred (`NAYSHA_PREVIEW_CREDENTIAL_ISOLATION_REPORT.md` only added).

---

## Final Status

**`ISOLATED`**
