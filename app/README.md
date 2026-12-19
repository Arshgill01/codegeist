# ZeroEnergy Forge App (`app/`)

Developer reference for the **ZeroEnergy v3.0** Atlassian Forge application — an AI Data Center RFC / Vendor MOP blast-radius verifier, plain-English one-line electrical & cooling drawing studio, Menger isolation proof engine, Group Lockbox, N-1 resilience analyzer, SHA-256 Time-Travel Replay, and SIMOPS turnaround scheduler for Jira.

- **Forge App ARI:** `ari:cloud:ecosystem::app/3cb16b03-18e1-4c7d-b278-2c47a0098622`
- **Runtime:** `nodejs24.x` (`arm64`)
- **Trust & Residency:** **Runs on Atlassian** eligible · Zero external egress · 7 single-product Jira OAuth scopes (`read:jira-user`, `read:jira-work`, `write:jira-work`, `manage:jira-configuration`, `storage:app`, `read:app-data:jira`, `write:app-data:jira`)
- **External MCP Endpoint (`rovo:mcp`):** `https://mcp.atlassian.com/forge/3cb16b03-18e1-4c7d-b278-2c47a0098622`

---

## Module Architecture (`app/`)

```text
app/
├── manifest.yml                       # 7 Jira surfaces, auto-wirable ze-proof-gate workflow validator, 3 JQL functions,
│                                      # entity property, changelog-filtered drift trigger, rovo:agent + rovo:skill +
│                                      # rovo:mcp (11 tools) + automation:actionProvider (9 read-only GET actions)
├── src/
│   ├── index.ts                       # Forge handler exports (resolver, issueContext, 3 JQL, trigger, 11 actions)
│   ├── domain/zeroenergy/             # Pure deterministic physics & compliance engine (zero Forge imports)
│   │   ├── types.ts, canonical.ts     # Domain schema, ID/bounds validation, canonical decimal zero math
│   │   ├── pureHash.ts                # Pure JS SHA-256 (shared across Forge runtime & browser proof checks)
│   │   ├── topology.ts, reachability.ts  # Algorithm A: Gobs vs Gproof expansion & 0-1 shortest witness paths
│   │   ├── isolation.ts               # Algorithm B: Branch-and-bound Min-Cut + k=2 DBB + bleed/meter discovery
│   │   ├── mengerProof.ts, certification.ts  # Edmonds-Karp k-disjoint-path Menger proof certificates & verifier
│   │   ├── decay.ts                   # Physics-checked stored-energy discharge gate (EVIDENCE_IMPLAUSIBLE)
│   │   ├── switching.ts               # Algorithm C: Counterfactual switching, MOP sequence audit & safe restoration
│   │   ├── simops.ts                  # Algorithm D: Exact disjunctive SIMOPS repair & Lock Holdover envelopes
│   │   ├── resilience.ts              # Algorithm E: N-1 SPOF sweep & Tier III/IV 2N/N/0N load SLA analyzer
│   │   ├── runbook.ts                 # Algorithm F: Intermediate-proof switching runbooks & MOP packet compiler
│   │   ├── lockbox.ts, permit.ts      # Derived Group Lockbox |H_d|, releaseEquipmentLock, (f)(4) handover, (e)(3) E3
│   │   └── fixtures.ts, microgridFixture.ts  # Hall 4 (w/ Vendor MOP), Process Unit 200, Substation 500 (1910.269)
│   ├── storage/safetyStore.ts         # Custom Entities CAS (ze-head/ze-event/ze-command/ze-outbox), KVS snapshots & GC
│   ├── jira/jiraAdapter.ts            # asUser() Jira Cloud v3 client, 1-click ze-proof-gate wiring, ADF receipts & cleanup
│   ├── services/
│   │   ├── safetyCommandService.ts    # Lazy <2s getBootstrap, 4-frame seed, testMcpTool, MOP audit & replay orchestration
│   │   └── redactionService.ts        # Word-boundary 403/404 asUser() redaction with zero existence/count oracles
│   ├── handlers/                      # Custom UI resolver, dynamic issueContext lozenge, 3 JQL functions, drift trigger
│   └── actions/safetyActions.ts       # 11 shared deterministic External MCP / Rovo Agent / Jira Automation handlers
├── skills/zeroenergy-loto-skill/      # Native rovo:skill SKILL.md + Vendor MOP red-teaming & OSHA reference tables
├── static/zeroenergy-ui/              # Bespoke v3.0 React 19 + Vite 6 One-Line Drawing UI (plain-English backplates,
│                                      # responsive 4-beat guided bar, simultaneous dual overlay, KPI gadget, Cmd+K
│                                      # schematic/audit, top-bar 3-min MCP console, 20 IEEE/ISA symbols, Dark/Light)
└── tests/                             # 157 backend/domain/security tests + ui-smoke.spec.mjs (real Chrome Playwright)
```

---

## Canonical Commands (Run From Repository Root)

Run all scripts from the repository root (`../`) so `./scripts/forge-env.sh` automatically resolves the pinned Node LTS (`.nvmrc` → `24.22.3`) and `@forge/cli`:

```bash
# Reproducible install (backend + Custom UI)
npm run app:ci

# Full local verification gate:
# ui:build -> app:test (157 tests) -> tsc --noEmit -> @forge/manifest -> @forge/bundler -> ui:smoke
npm run app:verify

# Individual checks
npm run ui:build                # Type-check + build app/static/zeroenergy-ui/build
npm run app:test                # Compile & run all app/tests/*.test.ts suites via node --test
npm run app:typecheck           # Strict TypeScript check on app/src
npm run app:validate:manifest   # Offline @forge/manifest FullValidationProcessor validation
npm run app:check:bundle        # Offline @forge/bundler Webpack + ts-loader bundle check
npm run ui:smoke                # CSP hygiene, 9 routes × 2 themes, 66 IDs × 8 widths, v3.0 Chrome Playwright checks

# Authenticated Forge CLI workflow
npm run app:lint                # Forge lint (including server-side predeployment checks)
npm run app:deploy              # Deploy to development environment
npm run app:install:demo        # Install/upgrade on provisioned Rovo-enabled demo site
npm run app:eligibility         # Verify Runs on Atlassian eligibility (development)

# Production release & eligibility verification (required before Sharing link)
npm run app:deploy:prod         # Deploy to production environment
npm run app:eligibility:prod    # Verify Runs on Atlassian eligibility (production)
```

> **Important:** Do **not** run `npm run app:register` on an already-registered checkout — it provisions a brand-new Forge App ARI instead of rebinding `3cb16b03-18e1-4c7d-b278-2c47a0098622`.

See the root [README.md](../README.md) for architecture, 11 MCP tools, and judge quick-start, and [docs/05-forge-and-atlassian-setup.md](../docs/05-forge-and-atlassian-setup.md) for scoped API token login, external MCP exposure, and production external Sharing steps.
