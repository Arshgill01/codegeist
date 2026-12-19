# Forge & Atlassian Environment Setup Guide

## 1. Portable Prerequisites

- **Node.js LTS:** `^22.23.4 || ^24.22.1 || >=26.12.1` (pinned to `24.22.3` in [`.nvmrc`](../.nvmrc)).
- **Forge CLI:** `@forge/cli@latest` (`16.x`) installed under the selected Node LTS.
- **Atlassian Account:** With permission to create a scoped Forge API token and provision a Forge demo site.
- **Optional AI Dev MCP Servers:**
  - Forge MCP: `https://mcp.atlassian.com/v1/forge/mcp`
  - Atlassian Design System MCP (`ads-mcp`): `https://mcp.atlassian.com/v1/ads/public/mcp`

### Author Machine & Live Atlassian Snapshot (Dec 2026)
- Local Node LTS: `v24.22.3` (via `$NVM_DIR`, avoiding Homebrew Node `v26.8.2` which falls below `>=26.12.1`).
- Installed `@forge/cli`: `16.1.0` (bundling `@forge/manifest@13.10.0`; npm registry already publishes `16.2.0` — upgrade before final deploy via `npm install -g @forge/cli@latest` under Node 24).
- T3 Code project MCP servers registered: `forge` and `ads-mcp`.
- GitHub CLI (`gh`) authenticated as `Arshgill01` (`origin` → `https://github.com/Arshgill01/codegeist.git`).
- Forge CLI authenticated (`forge whoami` verified).
- Atlassian Developer Space: `Codegeist 2026` (`45a5128e-46dc-47ce-a114-b3193639cc4c`).
- Registered Forge App: `ZeroEnergy` (`ari:cloud:ecosystem::app/3cb16b03-18e1-4c7d-b278-2c47a0098622`).
  - Developer Console: `https://developer.atlassian.com/console/myapps/3cb16b03-18e1-4c7d-b278-2c47a0098622/overview`
  - External MCP endpoint (after enabling per-app tool exposure in Atlassian Admin): `https://mcp.atlassian.com/forge/3cb16b03-18e1-4c7d-b278-2c47a0098622`
- Enterprise Demo Site (Rovo-enabled): `https://one-atlas-xgjj.atlassian.net` (**Runs on Atlassian** eligible, zero external egress, 6 minimal OAuth scopes, installed in Jira).

---

## 2. Critical Environment Fact: Use `forge site provision`, NOT Cloud Developer Bundle

> **Confirmed by Atlassian (Nov 23, 2026):** The free Atlassian Cloud Developer Bundle **does NOT include Rovo** ([community confirmation](https://community.developer.atlassian.com/t/rovo-agents-chat-not-appearing-on-new-cloud-developer-bundle-site-cant-test-forge-rovo-agent-rovo-mcp-app-for-codegeist/104157)).
> Use **`forge site provision`**, which creates a free, 90-day enterprise demo site with **Jira + Confluence + Jira Service Management + Rovo** — matching the exact environment Codegeist 2026 judges use.

- Limit: 1 active demo site per developer (deactivate via `./scripts/forge-env.sh site deactivate` before creating a new one).
- `--demo-site` cannot be combined with `--site`.

---

## 3. Canonical Root-Level Setup & Verification Sequence

Run **all** commands below from the **repository root** (not inside `app/`):

### Step 1: Verify Local Toolchain & Offline App Checks
```bash
npm run forge:check          # verifies supported Node LTS + @forge/cli
npm run app:ci               # reproducible install from app/package-lock.json
npm run app:verify           # ui:build + app:test + tsc --noEmit + @forge/manifest + @forge/bundler + ui:smoke
```

### Step 2: Create a Scoped Atlassian API Token & Log In
> **Important:** Forge CLI v16 requires an **API token with scopes** (not an unscoped token). CLI 16 stores credentials in a permission-restricted local file ([`forge login` docs](https://developer.atlassian.com/platform/forge/cli-reference/login/)).

1. Open `https://id.atlassian.com/manage-profile/security/api-tokens`
2. Click **Create API token with scopes** → name it `codegeist-2026-forge` → set expiry after **Feb 2027** → select **Forge** → keep default recommended Forge scopes → copy token.
3. Log in securely (never pass the token as a CLI argument, and keep any temporary token file outside the repository):
   ```bash
   # Recommended interactive login:
   ./scripts/forge-env.sh login --email <your-atlassian-email>

   # Non-interactive alternative using a temporary file outside the repo:
   # ./scripts/forge-env.sh login --email <your-atlassian-email> --read-token --non-interactive < /tmp/forge-token.txt && rm -f /tmp/forge-token.txt

   # Verify authentication:
   npm run forge:whoami
   ```
   *(If using environment variables instead of `forge login`, see [`.env.example`](../.env.example) — note that neither `@forge/cli` nor `scripts/forge-env.sh` auto-loads `.env`; export `FORGE_EMAIL` and `FORGE_API_TOKEN` explicitly.)*

### Step 3: Provision Enterprise Demo Site, Register Once, Deploy & Install
```bash
# 1. Provision Rovo-enabled enterprise demo site (Jira + Confluence + JSM + Rovo)
npm run forge:site:provision

# 2. Register app ONCE (replaces placeholder app.id in app/manifest.yml).
#    WARNING: Re-running `app:register` creates a NEW Forge app identity instead of rebinding the existing one.
npm run app:register

# 3. Authenticated lint (includes server-side predeployment checks), dev deploy & demo install
npm run app:lint
npm run app:deploy
npm run app:install:demo

# 4. Check Runs on Atlassian eligibility
npm run app:eligibility
```

---

## 4. External `rovo:mcp` Setup & Known User-Consent Workaround

Per-installation external MCP exposure is **disabled by default**:

1. Open **Atlassian Administration → Apps → Sites → `<your-demo-site>` → Connected apps**.
2. Select your Forge app → **Details → Tools**.
3. Enable **Expose tools to MCP-compatible apps**.
4. **Known `asUser()` Consent Workaround (Atlassian-confirmed):** Even when OAuth and `tools/list` succeed, remote `tools/call` can fail with an unauthenticated user-consent error (especially with multi-product scopes) ([community thread](https://community.developer.atlassian.com/t/forge-rovo-asuser-tools-always-return-mcp-unauthenticated-user-consent-required-consent-does-not-persist/104088)). Invoke the shared action **once from native Rovo Chat as the same user** to persist consent, then retry external MCP.
5. Connect MCP Inspector / Claude / Cursor / VS Code to:
   ```text
   https://mcp.atlassian.com/forge/3cb16b03-18e1-4c7d-b278-2c47a0098622
   ```
   *(App UUID after `ari:cloud:ecosystem::app/` in `app/manifest.yml`; see [`skills/external-mcp-skill/SKILL.md`](../skills/external-mcp-skill/SKILL.md) for Claude Code, Cursor, and Codex snippets).*
6. **Exit Gate:** Verify a real Jira `tools/call` succeeds end-to-end — not merely OAuth or `tools/list`.

---

## 5. Mandatory Production Release & External Sharing Procedure (Every Submission)

> **Critical:** Judges **cannot** install a `development` environment build via a sharing link. Every Codegeist submission — whether or not pursuing Marketplace — must execute this production release procedure ([Distribution docs](https://developer.atlassian.com/platform/forge/distribute-your-apps/#start-sharing-your-app)):

1. Run full local & authenticated checks (`npm run app:verify && npm run app:lint`).
2. Deploy to **production**:
   ```bash
   npm run app:deploy:prod
   ```
3. Open **Atlassian Developer Console** (`https://developer.atlassian.com/console/myapps/`) → select your app → **Distribution**.
4. Click **Edit** and enable **Sharing** *(choose external **Sharing**, **NOT** "Sharing within organization")*.
5. Save changes → select **Jira** (and Confluence if applicable) → copy the generated **Installation Link**.
6. **Mandatory Verification Gate (Dec 20):** Test installing from that exact link on an independent Atlassian site/account (not only your dev environment) and verify end-to-end functionality from a clean state.

---

## 6. Billing & Operational Watch-Out (Jan 2027 Judging Window)

- **Developer Space Billing:** Atlassian's policy states there is no payment enforcement when usage remains within the free threshold ($0 balance), though entrants have reported a Jan 1 billing warning banner even on $0 estimates. Check Developer Console billing status before Dec 22 so judging (Jan 5 – Feb 3) runs uninterrupted.
- **Zero-Free-Tier Paid Features:** Both **`@forge/llm`** and **Forge Containers** have **$0 free allowance** and bill the developer directly (no Codegeist credits). Prefer native `rovo:agent` (uses site Rovo) + deterministic Forge functions + `@forge/kvs` / `@forge/sql`.

---

## 7. Marketplace Bonus & Dual-Distribution Risk (Optional)

Only pursue **Best Marketplace Published App** if you actively want public Marketplace publication:

- **Timeline Reality:** Atlassian estimates **5–10 business days to start review** and **10–15 business days for approval** ([App approval guidelines](https://developer.atlassian.com/platform/marketplace/app-approval-guidelines/)). Approval will not finish by Dec 22 — you are submitting for a Marketplace review ticket, requiring Developer Space admin, billing consent, Marketplace Partner profile, Privacy Policy/EULA/Support URLs, and security questionnaires.
- **Distribution Conflict (Unconfirmed Contest Workaround):** Submitting an app for Marketplace listing (or enabling commercial licensing in `manifest.yml`) **disables installation-link sharing** for that app ID ([Dec 15 report](https://community.developer.atlassian.com/t/codegeist-2026-installation-link-for-a-paid-app-that-is-already-in-marketplace-review/104839)). While Forge docs suggest creating an unlicensed copy under a separate app ID for installation-link sharing, **Codegeist organizers have not confirmed whether testing one app ID while submitting a second app ID for Marketplace review is contest-eligible**. Get organizer confirmation before relying on it, or deprioritize the Marketplace bonus.
