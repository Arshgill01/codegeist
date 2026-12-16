# RollForward — Codegeist 2026

**RollForward** is an Atlassian Forge app for **Codegeist 2026** (*"Build with context. Ship with confidence."*) that brings **3-way change management to Jira processes already underway** — targeting **Business Teams** + **Best Agents** (with optional `rovo:mcp` sharing the same read-only preflight actions) at **$0 developer runtime cost** and **Runs on Atlassian** eligibility (zero external egress).

> **Submission Deadline:** December 22, 2026 at 12:00 PM PST (`20:00 UTC` / `1:30 AM IST Dec 23`)

---

## What RollForward Solves

When a team updates a recurring process template (e.g., legal moves *Creative approval* from `T-2` to `T-5` and adds a new *Usage-rights evidence* step), Jira stops updating launches that are already in flight—while blind copy/sync tools overwrite negotiated client deadlines and mutate completed work.

RollForward tracks immutable template versions (`v1 → v2 → v3`) and per-launch field baselines (`B` acknowledged upstream vs `H` template HEAD vs `L` live Jira) to:
1. **Auto-upgrade untouched fields narrowly** (e.g., Atlas gets its new due date while keeping its custom local title).
2. **Surface real 3-way conflicts & remember `Keep Local` exceptions** across future template versions (advancing `acknowledgedUpstream` to the *rejected template value*, never the kept local value, so `v3` does not re-nag unless that field changes again).
3. **Protect `Done` and `In Progress` work** while still creating brand-new required obligations as separate Jira tasks (with atomic `FAIL_IF_EXISTS` creation slots to prevent duplicate tasks).
4. **Refuse stale writes immediately before applying** (re-reading live Jira before every `PUT` and verifying returned fields after every `PUT`).
5. **Simulate counterfactual changes before editing any template** via the **RollForward Advisor** (`rovo:agent` + `rovo:skill` + `rovo:mcp`), comparing candidate policies (e.g., `T-5` vs `T-3`) against live Jira commitments.

---

## Repository Layout

```text
.
├── app/
│   ├── manifest.yml                                    # jira:globalPage, rovo:agent, rovo:skill, rovo:mcp, 3 read-only GET actions
│   ├── src/
│   │   ├── domain/                                     # Pure YYYY-MM-DD math, 3-way merge engine, counterfactual simulator + tests
│   │   ├── storage/store.ts                            # Forge KVS persistence, FAIL_IF_EXISTS locks & reservations
│   │   ├── jira/jiraAdapter.ts                         # User-impersonated (asUser) Jira Cloud v3 adapter & safe cleanup
│   │   ├── services/                                   # templateService, launchService, rolloutService, impactService + regression tests
│   │   ├── actions/rovoActions.ts                      # Read-only Rovo Agent / MCP action handlers
│   │   └── resolvers/globalPageResolver.ts             # Custom UI resolver bridge
│   ├── skills/preflight-process-change/SKILL.md        # Rovo Agent skill instructions
│   └── static/rollforward-ui/                          # React + Vite Custom UI (Rollout Matrix, 3-Way Inspector, Editor, What-If, Receipts)
├── docs/
│   ├── 01-codegeist-2026-rules-and-prizes.md           # Timeline, $120k prize math, bonus rules, legal/IP checklist
│   ├── 02-forge-agent-and-platform-capabilities-2026.md # Forge Agent, rovo:*, TWG, storage & Dec 2026 field caveats
│   ├── 03-past-winners-forensics.md                    # Codegeist 2023–2025 winner forensics & anti-slop guardrails
│   ├── 04-direction-exploration.md                     # Strategic territories, decision gates & plan
│   ├── 05-forge-and-atlassian-setup.md                 # Portable setup, demo site, external MCP, prod sharing & Marketplace
│   └── 06-astra-6-3-review.md                          # GPT-6.3 Astra (Devin) research, architecture stress-test & code review log
├── scripts/
│   ├── forge-env.sh                                    # Resolves Node LTS (.nvmrc / $NVM_DIR) + @forge/cli
│   ├── validate-manifest.mjs                           # Offline @forge/manifest FullValidationProcessor check
│   └── check-bundle.mjs                                # Offline @forge/bundler Webpack + ts-loader bundle check
├── .nvmrc                                              # 24.22.3 (compatible with @forge/cli@16.x)
└── package.json                                        # Root Forge workflow scripts
```

## Canonical Setup & Verification Sequence (Run From Repo Root)

```bash
# 1. Verify Node LTS + @forge/cli toolchain
npm run forge:check

# 2. Install reproducible dependencies & run full verification (UI build + 18 unit/service tests + typecheck + manifest + Webpack bundle)
npm run app:ci
npm run app:verify

# 3. Lint, deploy to development, check Runs on Atlassian eligibility
npm run app:lint
npm run app:deploy
npm run app:eligibility

# 4. Install/upgrade on demo site (provision free Rovo-enabled site via `npm run forge:site:provision`)
npm run app:install:demo

# 5. Mandatory before submission: deploy to production & enable external Sharing link for judges
npm run app:deploy:prod
# Then: Developer Console -> Distribution -> Sharing (NOT "Sharing within organization") -> Jira -> copy & test install link
```

See [docs/05-forge-and-atlassian-setup.md](docs/05-forge-and-atlassian-setup.md) and [docs/06-astra-6-3-review.md](docs/06-astra-6-3-review.md) for auth, live demo-site verification, external `rovo:mcp` consent/exposure setup, and production sharing instructions.
