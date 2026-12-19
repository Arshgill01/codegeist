# ZeroEnergy Forge App (`app/`)

Developer reference for the **ZeroEnergy** Atlassian Forge application — a deterministic OSHA 29 CFR 1910.147 / 1910.333 / NFPA 70E one-line drawing, Menger isolation proof, multi-hop backfeed, Group Lockbox, N-1 resilience, cryptographic replay, and SIMOPS turnaround engine for Jira.

- **Forge App ARI:** `ari:cloud:ecosystem::app/3cb16b03-18e1-4c7d-b278-2c47a0098622`
- **Runtime:** `nodejs24.x` (`arm64`)
- **Trust & Residency:** **Runs on Atlassian** eligible · Zero external egress · 6 minimal OAuth scopes (`read:jira-user`, `read:jira-work`, `write:jira-work`, `storage:app`, `read:app-data:jira`, `write:app-data:jira`)
- **External MCP Endpoint:** `https://mcp.atlassian.com/forge/3cb16b03-18e1-4c7d-b278-2c47a0098622`

---

## Module Architecture (`app/`)

```text
app/
├── manifest.yml                       # 7 Jira surfaces, ze-proof-gate workflow validator, 3 JQL functions,
│                                      # entity property, drift trigger, rovo:agent + rovo:skill + rovo:mcp +
│                                      # automation:actionProvider (9 shared deterministic tools)
├── src/
│   ├── index.ts                       # Forge handler exports (resolver, issueContext, 3 JQL, trigger, 9 actions)
│   ├── domain/zeroenergy/             # Pure deterministic physics & compliance engine (zero Forge imports)
│   │   ├── types.ts, canonical.ts     # Domain schema, ID validation, canonical decimal zero math
│   │   ├── pureHash.ts                # Pure JS SHA-256 (shared across Forge runtime & browser proof checks)
│   │   ├── topology.ts, reachability.ts  # Algorithm A: Gobs vs Gproof expansion & 0-1 shortest witness paths
│   │   ├── isolation.ts               # Algorithm B: Branch-and-bound Min-Cut + k=2 DBB + bleed/meter discovery
│   │   ├── mengerProof.ts, certification.ts  # Edmonds-Karp k-disjoint-path Menger proof certificates & verifier
│   │   ├── decay.ts                   # Physics-checked stored-energy discharge gate (EVIDENCE_IMPLAUSIBLE)
│   │   ├── switching.ts               # Algorithm C: Counterfactual switching, blowout latch & safe restoration
│   │   ├── simops.ts                  # Algorithm D: Exact disjunctive SIMOPS repair & Lock Holdover envelopes
│   │   ├── resilience.ts              # Algorithm E: N-1 SPOF sweep & Tier III/IV 2N/N/0N load SLA analyzer
│   │   ├── runbook.ts                 # Algorithm F: Intermediate-proof OSHA isolation/restoration runbooks
│   │   ├── lockbox.ts, permit.ts      # Derived Group Lockbox |H_d|, releaseEquipmentLock, (f)(4) handover, (e)(3) E3
│   │   └── fixtures.ts, microgridFixture.ts  # Hall 4, Process Unit 200, Substation 500 presets
│   ├── storage/safetyStore.ts         # Custom Entities CAS (ze-head/ze-event/ze-command/ze-outbox) + immutable KVS snapshots
│   ├── jira/jiraAdapter.ts            # Per-user asUser() Jira Cloud v3 client, ADF receipts & safe example cleanup
│   ├── services/
│   │   ├── safetyCommandService.ts    # Authoritative transactional command/query orchestration, outbox reconcile & replay
│   │   └── redactionService.ts        # Fail-closed 403/404 asUser() redaction across views, reports & audit blocks
│   ├── handlers/                      # Custom UI resolver, dynamic issueContext lozenge, 3 JQL functions, drift trigger
│   └── actions/safetyActions.ts       # 9 shared deterministic Rovo Agent / MCP / Jira Automation action handlers
├── skills/zeroenergy-loto-skill/      # Native rovo:skill SKILL.md + OSHA guard & backfeed/SIMOPS reference tables
├── static/zeroenergy-ui/              # Bespoke React 19 + Vite 6 One-Line Drawing UI (7 surfaces, 20 IEEE/ISA symbols, Dark/Light)
└── tests/                             # 121 backend/domain/integration tests + ui-smoke.spec.mjs (real Chrome Playwright)
```

---

## Canonical Commands (Run From Repository Root)

Run all scripts from the repository root (`../`) so `./scripts/forge-env.sh` automatically resolves the pinned Node LTS (`.nvmrc` → `24.22.3`) and `@forge/cli`:

```bash
# Reproducible install (backend + Custom UI)
npm run app:ci

# Full local verification gate:
# ui:build -> app:test (121 tests) -> tsc --noEmit -> @forge/manifest -> @forge/bundler -> ui:smoke
npm run app:verify

# Individual checks
npm run ui:build                # Type-check + build app/static/zeroenergy-ui/build
npm run app:test                # Compile & run all app/tests/*.test.ts suites via node --test
npm run app:typecheck           # Strict TypeScript check on app/src
npm run app:validate:manifest   # Offline @forge/manifest FullValidationProcessor validation
npm run app:check:bundle        # Offline @forge/bundler Webpack + ts-loader bundle check
npm run ui:smoke                # CSP hygiene, 7 surfaces, 66 centers × 8 widths, proof/clock/notch/E3 Chrome checks

# Authenticated Forge CLI workflow
npm run app:lint                # Forge lint (including server-side predeployment checks)
npm run app:deploy              # Deploy to development environment
npm run app:install:demo        # Install/upgrade on provisioned Rovo-enabled demo site
npm run app:eligibility         # Verify Runs on Atlassian eligibility (development)
npm run app:tunnel              # Live Forge tunnel for development debugging

# Production release & eligibility verification (required before Sharing link)
npm run app:deploy:prod         # Deploy to production environment
npm run app:eligibility:prod    # Verify Runs on Atlassian eligibility (production)
```

> **Important:** Do **not** run `npm run app:register` on an already-registered checkout — it provisions a brand-new Forge App ARI instead of rebinding `3cb16b03-18e1-4c7d-b278-2c47a0098622`.

See the root [README.md](../README.md) for architecture, presets, smart values, and judge quick-start, and [docs/05-forge-and-atlassian-setup.md](../docs/05-forge-and-atlassian-setup.md) for scoped API token login, demo site provisioning, external MCP exposure, and production external Sharing steps.
