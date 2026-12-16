# GPT-6.3 Astra (Devin) — Independent Research & Full-Repo Review Log

## 1. Independent Research Collaboration (Dec 16, 2026)

- **Model / Provider:** GPT-6.3 Astra (`gpt-6-3-astra-medium`, `thought_level: xhigh`) via Devin (`acpRegistry_devin`)
- **Scope:** Codegeist 2026 official rules & Dec 2026 community field reports, Forge Agent / `rovo:mcp` / `rovo:skill` / `rovo:agentConnector` / Teamwork Graph / `@forge/llm` / Forge Containers status, 2023–2025 Codegeist winner forensics, Marketplace feasibility, and non-slop direction territories.
- **Key Field Reports & Official Confirmations Surfaced (External Sources — Not Locally Executed Yet):**
  - Free Cloud Developer Bundle lacks Rovo; use `forge site provision` + `forge install --demo-site` ([Nov 23 Atlassian reply](https://community.developer.atlassian.com/t/rovo-agents-chat-not-appearing-on-new-cloud-developer-bundle-site-cant-test-forge-rovo-agent-rovo-mcp-app-for-codegeist/104157)).
  - Live Devpost form single-bonus selector report & TWG seeded-data missing edges ([Dec 15 thread](https://community.developer.atlassian.com/t/codegeist-2026-bonus-prize-choice-teamwork-graph-on-judges-sites-and-developer-space-billing/104835); [Nov 16 report](https://community.developer.atlassian.com/t/teamwork-graph-atlassianuserinteams-returns-edges-but-every-node-fails-with-teamsv2-status-code-is-403/103977)).
  - Judge environment & practice-data creation confirmation ([Nov 11](https://community.developer.atlassian.com/t/codegeist-2026-will-judges-test-sites-have-rovo-enabled-and-is-the-forge-llm-module-available-on-them/103823) & [Dec 9](https://community.developer.atlassian.com/t/codegeist-2026-questions-about-judges-sites-and-rules-access-review-app/104621)).
  - Live Codegeist 2026 competitor collisions: [Precedent](https://community.developer.atlassian.com/t/precedent-check-jira-issues-rovo-chats-and-coding-agents-against-your-teams-adrs-codegeist-2026/104238) (ADR conflict checking) and [Modelpin](https://community.developer.atlassian.com/t/feedback-wanted-modelpin-codegeist-2026-turns-ai-model-shutdown-dates-into-jira-work-items/104697) (model shutdown dates → Jira tasks).
  - External `rovo:mcp` working in production ([Dec 14](https://community.developer.atlassian.com/t/rovo-mcp-preview-oauth-consent-shows-no-site-to-pick-for-a-production-installed-forge-app/104766)), `asUser()` consent workaround ([thread](https://community.developer.atlassian.com/t/forge-rovo-asuser-tools-always-return-mcp-unauthenticated-user-consent-required-consent-does-not-persist/104088)), and `app.rovo` deployment vs CLI schema lag ([Dec 15](https://community.developer.atlassian.com/t/forge-manifest-schema-has-no-app-rovo-but-the-cli-now-asks-for-it/104841)).
  - `rovo:agentConnector` rejecting Forge Container endpoints ([Dec 3](https://community.developer.atlassian.com/t/rfc-159-rovo-agent-apis-for-forge/104167/17)) and Marketplace submission disabling install-link sharing ([Dec 15](https://community.developer.atlassian.com/t/codegeist-2026-installation-link-for-a-paid-app-that-is-already-in-marketplace-review/104839)).

---

## 2. Full-Repository Adversarial Review & Remediation (Dec 16, 2026)

- **Model / Provider:** GPT-6.3 Astra (`gpt-6-3-astra-medium`, `thought_level: xhigh`) via Devin (`acpRegistry_devin`)
- **Initial Verdict:** **NO-GO** until C1 and H1–H4 were resolved (reproduced an actual Forge Webpack `ts-loader` bundling failure hidden by `tsc --noEmit` and manifest validation).

### Findings & Applied Fixes

| ID | Severity | Finding | Fix Applied |
| --- | --- | --- | --- |
| **C1** | CRITICAL | `noEmit: true` in `app/tsconfig.json` broke Forge Webpack `ts-loader` (`TypeScript emitted no output for .../app/src/index.ts`). | Removed `noEmit` from [`app/tsconfig.json`](../app/tsconfig.json) (kept `tsc --noEmit` in `app:typecheck`) and added [`scripts/check-bundle.mjs`](../scripts/check-bundle.mjs) (`npm run app:check:bundle` / `npm run app:verify`). |
| **H1** | HIGH | Setup & plan omitted mandatory `forge deploy -e production` + external Sharing link procedure for judges. | Added mandatory Production Release & External Sharing section to [`docs/05`](05-forge-and-atlassian-setup.md), [`README.md`](../README.md), and Dec 20 exit gate in [`docs/04`](04-direction-exploration.md). |
| **H2** | HIGH | Treated offline `@forge/manifest@13.10.0` schema as deployment authority for `app.rovo`. | Documented CLI `.withoutSchemaValidation()` + server-side validation + Dec 15 field report in [`docs/02`](02-forge-agent-and-platform-capabilities-2026.md); updated [`scripts/validate-manifest.mjs`](../scripts/validate-manifest.mjs) to warn on that specific schema lag without suppressing unrelated errors. |
| **H3** | HIGH | Assumed Teamwork Graph can distinguish absence from incomplete visibility. | Added mandatory bounded-inventory + `UNKNOWN / INCOMPLETE EVIDENCE` + pagination-exhaustion rules to [`docs/02`](02-forge-agent-and-platform-capabilities-2026.md) and [`docs/04`](04-direction-exploration.md). |
| **H4** | HIGH | Marketplace dual-registration presented as solved rather than unconfirmed for contest judging. | Labeled as an unconfirmed contest workaround in [`docs/01`](01-codegeist-2026-rules-and-prizes.md), [`docs/04`](04-direction-exploration.md), and [`docs/05`](05-forge-and-atlassian-setup.md). |
| **M1** | MEDIUM | `handleInspectContext` threw on non-string input, transport failures, and invalid JSON, accepted `{}`, and returned stale keys on moved issues. | Hardened [`app/src/actions/inspectContext.ts`](../app/src/actions/inspectContext.ts) with type checks, structured error codes (`INVALID_INPUT`, `UNAUTHORIZED`, `FORBIDDEN`, `NOT_FOUND`, `RATE_LIMITED`, `UPSTREAM_ERROR`, `NETWORK_ERROR`, `INVALID_RESPONSE`), Forge auth-challenge rethrow preservation, shape validation, and canonical `data.key`. |
| **M2** | MEDIUM | Starter `rovo:agent` prompt, `DEMO-1` starter, `SKILL.md` description, and manifest-level `rovo:skill.name` were weak/internal. | Updated [`app/manifest.yml`](../app/manifest.yml) (working inspection prompt, `description`, neutral starter, removed internal `rovo:skill.name`) and [`app/skills/context-workflow/SKILL.md`](../app/skills/context-workflow/SKILL.md) (trigger-oriented description). |
| **M3** | MEDIUM | External MCP guide omitted native Rovo Chat user-consent workaround and real `tools/call` verification gate. | Added consent workaround + real Jira `tools/call` exit gate in [`docs/05`](05-forge-and-atlassian-setup.md) and [`docs/02`](02-forge-agent-and-platform-capabilities-2026.md). |
| **M4** | MEDIUM | Hardcoded NVM path, dual resolution between wrapper and validator, and `forge:check` swallowing auth errors. | Refactored [`scripts/forge-env.sh`](../scripts/forge-env.sh) (dynamic `.nvmrc` + `$NVM_DIR`, enforced Node version check, `--which` & `--check` modes) and routed [`scripts/validate-manifest.mjs`](../scripts/validate-manifest.mjs) + [`scripts/check-bundle.mjs`](../scripts/check-bundle.mjs) through `--which`. |
| **M5** | MEDIUM | `.env.example` advertised unconsumed vars and implied auto-loading / macOS Keychain storage. | Trimmed [`.env.example`](../.env.example) to `FORGE_EMAIL` & `FORGE_API_TOKEN` with explicit export note; corrected CLI 16 local credentials file note in [`docs/05`](05-forge-and-atlassian-setup.md). |
| **M6** | MEDIUM | Setup sequences disagreed across root README, app README, and setup guide (`app:register` directory, missing install step). | Unified one canonical root-level sequence (`npm run app:ci` → `app:verify` → login → register once → lint → deploy → install `--demo-site` → prod deploy + Sharing) across all three docs. |
| **M7** | MEDIUM | Platform doc inaccuracies (`@forge/manifest` version, `rovo:agent.description`, Node 20 EOL, skill name validator vs doc cap, `rovo:skill` Preview status). | Corrected all five facts in [`docs/02`](02-forge-agent-and-platform-capabilities-2026.md). |
| **M8** | MEDIUM | Missing legal/IP and conflict-of-interest eligibility items in rules doc. | Added explicit Eligibility & Legal/IP Preflight Checklist (§§3–5) in [`docs/01`](01-codegeist-2026-rules-and-prizes.md). |
| **M9** | MEDIUM | 6-day plan contradicted anti-sprawl rule and required TWG gate unsupported by starter. | Reframed [`docs/04`](04-direction-exploration.md) around 1 Minimum Working Product + 1 Primary Bonus + optional secondary surfaces + time-boxed TWG spike if needed. |
| **M10** | MEDIUM | Unresolved decision gates across all 5 territories (including live competitor *Modelpin* on Territory 1). | Added explicit decision gates and *Modelpin* collision check across all 5 territories in [`docs/04`](04-direction-exploration.md). |
| **M11** | MEDIUM | Unsupported competition-density claims and causation framing on historical podium overlap. | Reframed overlap as correlation in [`docs/03`](03-past-winners-forensics.md) and replaced unverified density claims with transparent ranking criteria in [`docs/04`](04-direction-exploration.md). |
| **LOW** | LOW | Marketplace timing conflation, KVS `storage:app` omission, unused deps/MIT license, Oct 27 start-time discrepancy, machine-specific snapshot framing, field-report vs local-test distinction. | Fixed across [`app/package.json`](../app/package.json), [`docs/01`](01-codegeist-2026-rules-and-prizes.md), [`docs/02`](02-forge-agent-and-platform-capabilities-2026.md), [`docs/05`](05-forge-and-atlassian-setup.md), and this log. |

### Post-Remediation Local Verification (Reproduced Locally)

| Check | Status |
| --- | --- |
| `npm run forge:check` | ✅ PASS (`node v24.22.3`, `@forge/cli@16.1.0`) |
| `npm run app:typecheck` (`tsc --noEmit`) | ✅ PASS (0 errors) |
| `npm run app:validate:manifest` (`@forge/manifest@13.10.0`) | ✅ PASS (0 errors) |
| `npm run app:check:bundle` (`@forge/bundler` Webpack + `ts-loader`) | ✅ PASS (`index.cjs` emitted, 0 errors, 0 warnings) |
| `handleInspectContext` edge-case harness (non-string, transport error, auth-challenge rethrow, invalid JSON, `{}`, moved issue canonical key, HTTP 401/403/404/429/500) | ✅ PASS |
| Authenticated `forge login`, Developer Space creation, `forge register`, `forge lint` (with `app.rovo`), `forge deploy` (v2.1.0), `forge eligibility` (Runs on Atlassian), `forge site provision`, `forge install --demo-site` (`one-atlas-xgjj.atlassian.net`) | ✅ PASS (`No issues found`, Runs on Atlassian eligible, installed in Jira) |
| Interactive Rovo Chat action invocation + external MCP `tools/call` (requires browser admin toggle) | ⏳ Ready to test on `https://one-atlas-xgjj.atlassian.net` |
