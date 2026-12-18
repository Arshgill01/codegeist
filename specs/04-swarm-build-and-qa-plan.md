# ZeroEnergy — File Tree, 3-Wave Swarm Execution Plan & QA Gates

## 1. Canonical Repository File Tree

```text
/Users/arshdeepsingh/Developer/codegeist/
├── specs/
│   ├── 00-overview-and-tracks.md
│   ├── 01-domain-and-physics-engine.md
│   ├── 02-forge-platform-and-actions.md
│   ├── 03-scada-ui-and-native-surfaces.md
│   └── 04-swarm-build-and-qa-plan.md
├── skills/
│   └── external-mcp-skill/
│       └── SKILL.md                          # Companion open-source third-party MCP skill
├── scripts/
│   ├── forge-env.sh                          # Node v24.22.3 + PATH pinning
│   ├── validate-manifest.mjs                 # Offline manifest + Jan 5 app.rovo + custom entity validator
│   └── verify-bundle.mjs                     # Webpack + Vite bundle cleanliness check
└── app/
    ├── manifest.yml                          # Fresh ZeroEnergy App ID + all modules + custom entities
    ├── package.json                          # Unified test glob (runs ALL app/tests/*.test.ts) + verify scripts
    ├── tsconfig.json                         # noEmit OFF (Forge Webpack ts-loader requirement)
    ├── skills/
    │   └── zeroenergy-loto-skill/
    │       ├── SKILL.md                      # rovo:skill (name <= 55 chars, no manifest name:)
    │       └── references/
    │           ├── osha-1910-147-guards.md
    │           └── backfeed-and-simops.md
    ├── src/
    │   ├── index.ts                          # Single clean Forge entry wiring all 12 manifest function handlers
    │   ├── domain/
    │   │   └── zeroenergy/
    │   │       ├── types.ts                  # FROZEN Wave 0 contract (shared across engine, storage, actions, UI)
    │   │       ├── canonical.ts              # Deterministic canonical JSON & SHA-256 helpers
    │   │       ├── topology.ts               # Port-graph expansion (Gobs vs Gproof) + CSV/JSON import/export validator
    │   │       ├── reachability.ts           # Algorithm A: Multi-energy reachability, residual latches, 0-1 witnesses
    │   │       ├── isolation.ts              # Algorithm B: Exact Min-Cut branch-and-bound + Dinic bound
    │   │       ├── switching.ts              # Algorithm C: Counterfactual switch simulator + BFS safe restoration
    │   │       ├── simops.ts                 # Algorithm D: Exact disjunctive precedence SIMOPS conflict & repair
    │   │       ├── permit.ts                 # OSHA 1910.147 permit lifecycle & guard evaluator
    │   │       ├── lockbox.ts                # Derived reference-counted Group Lockbox & personal padlock guards
    │   │       └── fixtures.ts               # Preset 1 (Hall 4: 24n/23e) & Preset 2 (Process 200: 20n/21e)
    │   ├── storage/
    │   │   ├── safetyStore.ts                # Custom Entity CAS (ze-head/event/command/outbox) + immutable KVS chunks
    │   │   └── auditLedger.ts                # Append-only SHA-256 chain construction & full verification
    │   ├── jira/
    │   │   ├── jiraAdapter.ts                # asUser() REST v3 client, project discovery, parallel seed/cleanup, 403/429 handling
    │   │   └── jiraProjectionService.ts      # Guarded outbox projection to com.zeroenergy.permit + drift checks
    │   ├── services/
    │   │   ├── safetyCommandService.ts       # Authoritative CAS command pipeline (lock/bleed/meter/SIMOPS/topology/seed/bind)
    │   │   └── redactionService.ts           # Fail-closed 403 redaction for Rovo, MCP & Automation
    │   ├── handlers/
    │   │   ├── resolver.ts                   # @forge/resolver endpoints for all 7 Custom UI surfaces
    │   │   ├── issueContextStatus.ts         # jira:issueContext dynamicProperties lozenge resolver
    │   │   ├── jqlFunctions.ts               # 3 jira:jqlFunction handlers (2 symbolic + 1 bounded Mode-B)
    │   │   └── issueTrigger.ts               # <10ms fast-exit avi:jira:updated:issue drift detector
    │   └── actions/
    │       └── safetyActions.ts              # 6 shared deterministic handlers for rovo:agent, rovo:mcp & automation
    ├── tests/
    │   ├── engine-reachability.test.ts       # Invariants 1-14 + exhaustive 4-vertex oracle + 10k fuzz
    │   ├── engine-isolation.test.ts          # Invariants 15-24 + brute-force subset oracle (Hall 4 & Process 200)
    │   ├── engine-switching-simops.test.ts   # Invariants 25-32 + brute-force schedule oracle
    │   ├── lockbox-storage-ledger.test.ts    # Invariants 33-45 + CAS race, idempotency, crash & tamper tests
    │   ├── services-actions-jql.test.ts      # Invariants 46-48 + auth rethrow, 403 redaction, <10ms trigger, JQL injection
    │   └── ui-smoke.spec.mjs                 # Local Vite headless Playwright check across all 7 UI routes
    └── static/
        └── zeroenergy-ui/
            ├── package.json                  # Vite + React 18 + TS
            ├── public/
            │   └── icons/
            │       ├── zeroenergy-logo.svg   # Zero-egress bundled brand icon
            │       └── gadget-thumb.svg      # Zero-egress bundled gadget preview thumbnail
            └── src/
                ├── main.tsx                  # Awaits view.theme.enable() before paint
                ├── styles.css                # Native --ds-* Light/Dark tokens + SCADA animations + reduced-motion
                ├── bridge.ts                 # Typed invoke/router/rovo/events wrapper + local Vite dev mock
                ├── App.tsx                   # 7-surface extension router + keyboard shortcuts
                ├── components/
                │   ├── scadaSymbols.tsx      # 14 IEEE 315 / ISA-5.1 SVG symbols (64x64 frame)
                │   ├── SchematicCanvas.tsx   # Pan/zoom SVG canvas, dual-stroke conduits, hop medallions, Min-Cut hull
                │   ├── InspectorDrawer.tsx   # Equipment telemetry, Min-Cut CTA, Group Lockbox, bleed & 0.0 meter controls
                │   ├── TopologyEditor.tsx    # Interactive visual editor + CSV/JSON netlist validator/importer
                │   ├── SimopsTimeline.tsx    # Hourly Zone Gantt + 1-click conflict-free optimizer
                │   ├── PermitsTab.tsx        # Bound permits table + Bind Existing Jira Ticket modal + JQL chips
                │   ├── AuditLedgerTab.tsx    # SHA-256 chain viewer + Web Crypto verifier + JSON/CSV export
                │   └── OnboardingCard.tsx    # 3-step project discovery + Preset 1/2/Custom launch card
                └── surfaces/
                    ├── CommandStudio.tsx     # jira:globalPage & jira:projectPage
                    ├── IssuePanelView.tsx    # jira:issuePanel (focused 2-hop schematic + lockbox)
                    ├── IssueContextView.tsx  # jira:issueContext expanded quick card
                    ├── GadgetView.tsx        # jira:dashboardGadget view + edit modes
                    ├── CommandModalView.tsx  # jira:command quick Backfeed / SIMOPS modals
                    └── AutomationConfig.tsx  # automation:actionProvider rule config UI
```

## 2. Three-Wave Parallel Swarm Execution Plan (Zero Merge Conflicts)

### Wave 0 — Archive, Fresh App Registration & Frozen Contracts (Coordinator)
1. Tag current `master` (`2d803a4`) as `archive/rollforward-v3.2.0` so RollForward is permanently preserved, then remove legacy RollForward source files (`app/src/*`, `app/tests/*`, `app/static/rollforward-ui/`) when scaffolding ZeroEnergy.
2. Register fresh Forge App ID (`ZeroEnergy`) in Developer Space `Codegeist 2026` (`45a5128e-46dc-47ce-a114-b3193639cc4c`). *(In an unauthenticated cloud thread, use placeholder `ari:cloud:ecosystem::app/00000000-0000-0000-0000-000000000000` in `app/manifest.yml` and swap in the real UUID locally before `forge lint` / `forge deploy`.)*
3. Scaffold & **freeze** shared contracts before parallel Wave 1 branches fan out:
   - `app/manifest.yml` (verified via live `forge lint` locally, or `scripts/validate-manifest.mjs` in cloud threads).
   - `app/src/domain/zeroenergy/types.ts` + `canonical.ts` + `app/src/handlers/resolverContract.ts` (exact RPC input/output DTOs between backend and Custom UI).
   - Updated `app/package.json` + `scripts/validate-manifest.mjs` + `app/static/zeroenergy-ui/public/icons/*.svg`.

### Cloud-Thread Execution Boundary
- **100% Cloud-Thread Ready (No Atlassian Auth Needed):** Wave 0 code scaffolding (`types.ts`, `canonical.ts`, `resolverContract.ts`, `manifest.yml` with placeholder App ID), all 4 Wave 1 workstreams (Engine, Storage/Jira mocks, Forge Handlers/Skills, SCADA Custom UI), and Gates **G1–G4** (`node --test`, `tsc`, Vite/Webpack builds, offline manifest check, local Playwright UI smoke).
- **Must Run Locally (Requires Forge CLI Auth & Logged-In Browser):** `forge register` (fresh `ZeroEnergy` App ID), `forge lint` (server-side schema check), `forge deploy` / `forge install` / `forge eligibility` (**G5, G8**), Live Firefox E2E QA on `https://one-atlas-xgjj.atlassian.net` (**G6**), and External MCP / Developer Console External Sharing setup (**G7–G8**).
- **Recommended Cloud-Thread Sequence:** Execute **Wave 0** first and merge/commit it so `types.ts` and `resolverContract.ts` are frozen on `master`; then fan out up to 4 independent cloud threads for **Wave 1A–1D** (zero overlapping files) and merge before running local **G5–G8**.

### Wave 1 — 4 Disjoint Parallel Swarm Workers (Zero Overlapping Files!)

| Worker | Model / Provider | Exclusive File Ownership | Deliverables |
|---|---|---|---|
| **Worker A: Physics Engine & Oracles** | `codex` (`gpt-6.3-astra`, `xhigh`) | `app/src/domain/zeroenergy/{topology,reachability,isolation,switching,simops,permit,lockbox,fixtures}.ts`, `app/tests/engine-*.test.ts` | Port-level `Gobs`/`Gproof` engine, all 4 deterministic algorithms, Preset 1 & 2, CSV/JSON import/export, Invariants 1–32 + exhaustive oracles + 10k fuzz. |
| **Worker B: Transactional Storage, Ledger & Jira Adapter** | `antigravity` (`gemini-4-neon`, `xhigh`) | `app/src/storage/*`, `app/src/jira/*`, `app/src/services/*`, `app/tests/lockbox-storage-ledger.test.ts` | Custom Entity CAS `safetyStore.ts`, SHA-256 `auditLedger.ts`, parallel wave `jiraAdapter.ts` (`<6s` seed / `<4s` cleanup), `jiraProjectionService.ts`, `safetyCommandService.ts`, `redactionService.ts`, Invariants 33–45. |
| **Worker C: Forge Mesh (Resolver, Actions, JQL, Trigger & Skills)** | `antigravity` (`gemini-4-neon`, `xhigh`) | `app/src/index.ts`, `app/src/handlers/*`, `app/src/actions/*`, `app/skills/*`, `skills/external-mcp-skill/*`, `app/tests/services-actions-jql.test.ts` | All 12 manifest handlers, 6 shared Rovo/MCP/Automation actions, 3 JQL functions, `dynamicProperties`, `<10ms` trigger, `rovo:skill` + references, external MCP skill, Invariants 46–48. |
| **Worker D: SCADA Custom UI & 7 Native Surfaces** | `antigravity` (`gemini-4-carbon`, native high) | `app/static/zeroenergy-ui/**`, `app/tests/ui-smoke.spec.mjs` | Native Light/Dark `--ds-*` styling, 14 IEEE/ISA SVG symbols, pan/zoom dual-stroke `SchematicCanvas`, 5 Studio modes, all 7 Jira surfaces, client-side Web Crypto ledger verifier, local Playwright smoke test. |

### Wave 2 — Integration, Adversarial Review, Deploy & Live Firefox E2E QA (Coordinator + Independent Reviewers)
1. **Local Verification (`G1–G4`):** Run unified `npm run app:verify` (all 48 invariants + TS typecheck + offline manifest check + Webpack/Vite builds + Playwright 7-route smoke test).
2. **Independent Adversarial Code Audit:** Launch a fresh read-only Codex Astra 6.3 (`xhigh`) audit checking for subtle graph/conduction bugs, auth leaks, stale-write gaps, `asUser()` violations, and UI CSP/theme defects — fix every finding cleanly.
3. **Authenticated Forge Lint, Deploy & Eligibility (`G5`):** `forge lint`, `forge deploy -e development`, `forge install --upgrade` on `one-atlas-xgjj.atlassian.net`, and `forge eligibility -e development` (**Runs on Atlassian** confirmed).
4. **Live Firefox End-to-End QA (`G6` via Codex Astra on `one-atlas-xgjj.atlassian.net`):**
   - Full live walkthrough capturing screenshots across **Light & Dark modes**, onboarding `<8s` seed, `P-201` Min-Cut + `BV4` bleed + `0.0` meter test, real Jira ticket `issueContext` lozenge (and zero clutter on unrelated ticket) + `issuePanel` Group Lockbox release refusal, What-If `TB-1` backfeed + live **Rovo Safety Officer** chat recommending `QB`, SIMOPS 1-click optimization, live Topology Editor + CSV/JSON import + Bind Existing Ticket, native JQL (`zeroEnergySharingLock("TB-1")`), `Cmd+K` (`jira:command`), `jira:dashboardGadget`, Automation rule picker, SHA-256 ledger verification, and `<6s` cleanup.
5. **External MCP & Production External Sharing Gate (`G7–G8`):**
   - Verify live `tools/list` + `tools/call` over `https://mcp.atlassian.com/forge/<zeroenergy-uuid>` (or document exact Admin toggle step if Admin console requires manual click).
   - Deploy `production`, verify `forge eligibility -e production` (`Runs on Atlassian`), enable **Distribution → Sharing** (never Marketplace on judged App ID), and run clean-site install verification.

## 3. Mandatory QA Verification Gates (`G1–G8`)

| Gate | Command / Verification | Pass Requirement |
|---|---|---|
| **G1** | `npm run app:test` (`engine-*.test.ts`) | All 32 physics, min-cut, counterfactual & SIMOPS invariants + exhaustive oracles pass 100%. |
| **G2** | `npm run app:test` (`lockbox-storage-ledger.test.ts` + `services-actions-jql.test.ts`) | All 16 concurrency, CAS, tamper, auth rethrow, 403 redaction, `<10ms` trigger & JQL injection tests pass 100%. |
| **G3** | `npm run app:verify` | 0 TS errors, 0 Webpack warnings, 0 Vite build errors, 0 offline manifest hard errors. |
| **G4** | Local Playwright UI smoke (`ui-smoke.spec.mjs`) | All 7 surfaces render cleanly in both Light & Dark modes with 0 console/page errors and working SVG interactivity. |
| **G5** | `forge lint && forge deploy -e development && forge eligibility -e development` | 0 server lint errors; **`Runs on Atlassian` eligible**. |
| **G6** | Live Firefox E2E QA on `one-atlas-xgjj.atlassian.net` | Complete seed → isolate/bleed/meter → Group Lockbox → What-If + live Rovo → SIMOPS → Topology Edit/Bind → native JQL → `Cmd+K` → Gadget → Ledger verify → Cleanup verified with screenshots. |
| **G7** | External MCP live verification | OAuth 2.1 + `tools/list` (6 tools) + live `tools/call` verified. |
| **G8** | Production deploy + Eligibility + External Sharing | `production` `Runs on Atlassian` eligible + External Sharing link clean-install verified. |
