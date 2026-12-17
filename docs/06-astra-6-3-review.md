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

---

## 3. RollForward Architecture Stress-Test & Implementation Code Review (Dec 16, 2026)

- **Model / Provider:** GPT-6.3 Astra (`gpt-6-3-astra-medium`, `thought_level: xhigh`) via Devin (`acpRegistry_devin`)
- **Phases Run:**
  1. **Broad Direction Search** — Evaluated 5 new non-overlapping directions; **RollForward** (3-way change management for Jira processes already underway) selected for **Business Teams** + **Best Agents** ($0 developer cost, zero external egress).
  2. **Brutal Roast & Architecture Stress-Test** — Verified live GraphQL SDL on `one-atlas-xgjj.atlassian.net` (dropped Teamwork Graph as primary dependency), validated Forge KVS `FAIL_IF_EXISTS` / Jira `createmeta` / `bulkfetch` / `PUT /rest/api/3/issue` constraints, and locked down honest staleness guards (never falsely claim atomic Jira CAS).
  3. **Adversarial Code Review of Built Implementation** — Audited full RollForward MVP across domain engine, KVS store, Jira adapter, services, Rovo actions, and Custom UI. Initial verdict: **NO-GO** for unguarded live demo until C1–C3 and H1–H12 were fixed.

### Implementation Review Findings & Applied Fixes

| ID | Severity | Finding | Fix Applied |
| --- | --- | --- | --- |
| **C1** | CRITICAL | HTTP 409/429 in `PATCH_ISSUE` fell through without `continue` and marked ops `VERIFIED`; post-write GET never validated patched fields. | Added explicit `continue` on 409/429 and strict `verifyPatchedFields()` validation against live `getLiveIssueDetailed` before marking `VERIFIED` or advancing baselines ([`rolloutService.ts`](../app/src/services/rolloutService.ts)). |
| **C2** | CRITICAL | No exclusive plan lock, no per-op checkpointing, and terminal plans could re-run and mint duplicate receipts. | Added `acquirePlanExecutionLock` (45s TTL `FAIL_IF_EXISTS`) / `releasePlanExecutionLock`, per-op `checkpoint()`, and idempotent terminal-plan receipt return ([`store.ts`](../app/src/storage/store.ts), [`rolloutService.ts`](../app/src/services/rolloutService.ts)). |
| **C3** | CRITICAL | Rejected 4xx Jira POST stranded creation slots in `RESERVED`; retry after interrupted `saveBinding` skipped binding repair; `launchService` ignored `acquired`. | Release reservation on definitive 4xx/429, freeze `RESERVED` & `AMBIGUOUS` slots, repair missing bindings from `CREATED` reservations without duplicate POSTs, and check `slot.acquired` ([`launchService.ts`](../app/src/services/launchService.ts), [`rolloutService.ts`](../app/src/services/rolloutService.ts)). |
| **H1** | HIGH | Mixed-field `KEEP_LOCAL` suppressed safe non-conflicting field updates. | Added `computeCellExecutionPlan()` + `PATCH_AND_KEEP_LOCAL` op so safe field patches still apply while conflicted fields record Keep-Local exceptions ([`mergeEngine.ts`](../app/src/domain/mergeEngine.ts), [`rolloutService.ts`](../app/src/services/rolloutService.ts)). |
| **H2** | HIGH | `CONVERGED` fields with lagging `acknowledgedUpstream` caused false conflicts on v3. | Added `needsConvergedAdvancement` + `ADVANCE_CONVERGED` zero-write baseline update ([`mergeEngine.ts`](../app/src/domain/mergeEngine.ts), [`rolloutService.ts`](../app/src/services/rolloutService.ts)). |
| **H3** | HIGH | Older plans (e.g. v2) could overwrite newer v3 baselines. | Added `template.latestVersion` check, monotonic `binding.revision`, `lastAcknowledgedVersion`, and guarded latest-plan pointer ([`types.ts`](../app/src/domain/types.ts), [`store.ts`](../app/src/storage/store.ts), [`rolloutService.ts`](../app/src/services/rolloutService.ts)). |
| **H4** | HIGH | Blank/invalid `anchorDate` saved launch before failing, breaking workspace load. | Strictly validate `name`, `parseDateOnly(anchorDate)`, and pre-render all steps before writing KVS or Jira ([`launchService.ts`](../app/src/services/launchService.ts)). |
| **H5** | HIGH | Explicit missing `projectId` silently fell back to `destinations[0]`. | Explicitly reject unknown `projectId` in `seedAgencyExampleWorkspace` and `createLaunch` ([`launchService.ts`](../app/src/services/launchService.ts), [`globalPageResolver.ts`](../app/src/resolvers/globalPageResolver.ts)). |
| **H6** | HIGH | Example v1 banner hardcoded Atlas/Beacon/Cedar assumptions regardless of project capabilities. | Derive v1 banner copy from verified live matrix state and adapt `publishExampleLegalV2` for summary-only projects ([`launchService.ts`](../app/src/services/launchService.ts), [`App.tsx`](../app/static/rollforward-ui/src/App.tsx)). |
| **H7** | HIGH | Sequential 9-issue seed and eager project discovery on every reload risked Forge's 25s limit. | Parallelized launch step creation in waves of 3 + concurrent divergence edits, and made project discovery lazy (`discoverDestinations`) when templates already exist ([`launchService.ts`](../app/src/services/launchService.ts), [`globalPageResolver.ts`](../app/src/resolvers/globalPageResolver.ts)). |
| **H8** | HIGH | Post-Apply workspace reload displayed stale completed-plan cells instead of live Jira state. | Rebuild a fresh `PREVIEW` matrix whenever latest plan is terminal while surfacing receipt guardrail alerts separately ([`globalPageResolver.ts`](../app/src/resolvers/globalPageResolver.ts), [`App.tsx`](../app/static/rollforward-ui/src/App.tsx)). |
| **H9** | HIGH | Apply allowed unresolved conflicts and omitted `MISSING` / `STRUCTURAL_FREEZE` cells from receipts. | Gate `applyNextBatch` on `unresolvedConflicts === 0` and emit `BLOCKED_CELL` records so `AuditReceipt` accurately reports blocked cells ([`rolloutService.ts`](../app/src/services/rolloutService.ts)). |
| **H10** | HIGH | Concurrent template/version writes risked lost index entries or overwritten immutable versions. | Merge KVS prefix queries with direct consistent `get` and enforce `createImmutableTemplateVersion` with `FAIL_IF_EXISTS` ([`store.ts`](../app/src/storage/store.ts), [`templateService.ts`](../app/src/services/templateService.ts)). |
| **H11** | HIGH | Cleanup treated 429 as deleted, orphaned bindings on kept issues, and deleted templates with non-example launches. | Introduced `getLiveIssueDetailed` (`OK \| NOT_FOUND \| FORBIDDEN \| ERROR`), retain bindings/launches on any kept/failed issue, and preserve templates with non-example launches ([`jiraAdapter.ts`](../app/src/jira/jiraAdapter.ts), [`launchService.ts`](../app/src/services/launchService.ts)). |
| **H12** | HIGH | `<a target="_blank">` links blocked in Forge Custom UI sandbox iframe. | Replaced all issue links with `@forge/bridge` `router.open({ target: 'issue', issueKey })` ([`App.tsx`](../app/static/rollforward-ui/src/App.tsx)). |
| **M1–M7 & LOW** | MED/LOW | SDK auth error name (`NEEDS_AUTHENTICATION_ERR`), counterfactual field/typo mismatch, reactivated `retiredFromManagement`, paginated `createmeta`, null `dueDate` `afterSnapshot`, simulator default/reset, custom template creation UI, full UUIDs, a11y labels & live regions. | Fixed across [`jiraAdapter.ts`](../app/src/jira/jiraAdapter.ts), [`rovoActions.ts`](../app/src/actions/rovoActions.ts), [`impactService.ts`](../app/src/services/impactService.ts), [`rolloutService.ts`](../app/src/services/rolloutService.ts), [`App.tsx`](../app/static/rollforward-ui/src/App.tsx), [`styles.css`](../app/static/rollforward-ui/src/styles.css). |

### Post-Hardening Verification

- `npm run app:verify`: ✅ PASS (`ui:build` 560ms, **18/18** domain + service regression tests in `mergeEngine.test.ts` & `rolloutService.test.ts`, `tsc --noEmit`, offline manifest validation, Webpack bundle `index.cjs: 335,702 bytes`).
- `npm run app:lint`: ✅ PASS (`No issues found.`).
- `forge deploy -e development` & `forge eligibility -e development`: ✅ PASS — deployed **`v3.1.0`** to `development` (live on `https://one-atlas-xgjj.atlassian.net`) and confirmed **Runs on Atlassian** eligible.

---

## 4. Live Firefox End-to-End QA (Codex GPT-6.3 Astra) & Post-QA Fixes (Dec 17, 2026)

- **Model / Provider:** GPT-6.3 Astra (`gpt-6.3-astra`, `reasoningEffort: high`) via Codex (`codex`) executing live against `https://one-atlas-xgjj.atlassian.net` in Firefox (`MC` — Marketing Content).
- **Verified Live on Real Jira & Rovo Cloud:**
  - Clean iframe onboarding (8 due-date-capable projects, 2 summary-only); 9 `[RollForward Example]` tasks (`MC-62`..`MC-70`) seeded.
  - **Rovo Chat (`RollForward Advisor`)**: `rovo.open()` launched side-by-side inside Jira with zero OAuth consent loop, invoked `list-managed-processes` (2.04s) + `simulate-rollout` (2.39s), cited real issue keys (`MC-63`, `MC-65`, `MC-68`), and compared `T-5` (1 conflict) vs `T-3` (0 conflicts).
  - **Legal v2 + Live Stale-Write Refusal**: Edited `MC-63` live in Jira (`[Live Edit]`) between Preview and Apply without rescanning → RollForward refused the stale edit (`STALE`, Guardrail Alert persisted), recorded Beacon's `Keep Local` exception (`MC-65`), and created 3 new usage-rights tasks (`MC-71`, `MC-72`, `MC-73`, including Cedar while protecting `MC-68` Complete). Audit receipt `rcpt-6b789f3d`: `verified=3, acknowledgedLocal=1, stale=1`.
  - **Unrelated `v3` Zero Re-Nag**: Renaming *Final launch sign-off* kept Beacon `Local Kept` (0 conflicts) with remembered v2 exception (`rejected 2027-01-11, kept 2027-01-13`).

### Live QA Findings & Applied Fixes (`v3.2.0`)

| Severity | Live Finding | Fix Applied |
| --- | --- | --- |
| **HIGH** | Monolithic sequential cleanup of 12 Jira tasks hit Forge's 25.00s UI resolver timeout (`5caf5210-18e0-4012-af2c-3680037304b1`), leaving `MC-73` and stale `Apply` UI until retry. | Refactored `cleanupExampleWorkspaces(maxIssuesPerBatch = 6)` into bounded parallel batches (waves of 3) returning `{ remainingIssues, done }`, looped cleanly in `App.tsx`, and always refresh workspace in `finally` ([`launchService.ts`](../app/src/services/launchService.ts), [`App.tsx`](../app/static/rollforward-ui/src/App.tsx)). |
| **MEDIUM** | Multi-stage Business workflow (`MC`: `To Do → Planning → Ready for review → In Review → Accepted → Complete`) required 5 manual transitions for Cedar. | Upgraded `transitionIssueToDoneIfPossible` to walk up to 6 zero-required-fields forward transitions with cycle detection ([`jiraAdapter.ts`](../app/src/jira/jiraAdapter.ts)). |
| **MEDIUM** | Seed latency (~16s) re-scanned up to 10 projects even when `projectId` was already chosen. | Added single-project `discoverCompatibleProjectById(projectId)` (~0.7s) and parallelized full discovery in waves of 4 ([`jiraAdapter.ts`](../app/src/jira/jiraAdapter.ts), [`launchService.ts`](../app/src/services/launchService.ts), [`globalPageResolver.ts`](../app/src/resolvers/globalPageResolver.ts)). |
| **MEDIUM** | Post-Apply Guardrail Alert told users "Re-scan and confirm" even though the matrix below had already auto-refreshed live Jira state. | Updated banner copy to clarify matrix auto-refresh and replaced button with **Inspect Affected Cell** ([`App.tsx`](../app/static/rollforward-ui/src/App.tsx)). |
| **COSMETIC** | `Done · Protected` cell showed proposed due-date arrow and `AUTO_UPGRADE` badge in inspector; custom template inputs lacked `width: 100%`; pills wrapped across 2 lines. | Show `Never mutated` + `PROTECTED` badge on `DONE_PROTECTED` cells, added `width: 100%` on form fields and `white-space: nowrap` on `.rf-pill` ([`App.tsx`](../app/static/rollforward-ui/src/App.tsx), [`styles.css`](../app/static/rollforward-ui/src/styles.css)). |

### Post-Live-QA Verification

- `npm run app:verify`: ✅ PASS (`ui:build` 634ms, **19/19** unit + service tests including batched cleanup tests, `tsc --noEmit`, manifest validation, Webpack bundle `339,571 bytes`).
- `forge deploy -e development` & `forge eligibility -e development`: ✅ PASS (`No issues found`, deployed **`v3.2.0`** live on `https://one-atlas-xgjj.atlassian.net`, **Runs on Atlassian** eligible).
