# ZeroEnergy — Interactive Energy-Isolation (LOTO), Backfeed Graph Solver & SIMOPS Engine for Jira

**ZeroEnergy** is a native **Atlassian Forge** application for **Codegeist 2026** (*Apps for Specialized Industries* + *Best Agents*, co-shipping *External MCP* and *Jira Automation*) that transforms Jira maintenance tickets into a deterministic **OSHA 29 CFR 1910.147 / 1910.333 / NFPA 70E** digital-twin safety engine — featuring port-level multi-energy reachability (`Gobs` / `Gproof`), exact minimum isolating cut-sets, counterfactual multi-hop backfeed & restoration simulation, derived reference-counted Group Lockbox enforcement, automated N-1 single-point-of-failure resilience heatmaps, ordered OSHA switching runbooks, cryptographic SHA-256 time-travel SCADA replay, and exact spatial-temporal SIMOPS turnaround repair.

- **Live Forge App ARI:** `ari:cloud:ecosystem::app/3cb16b03-18e1-4c7d-b278-2c47a0098622`
- **Remote MCP Endpoint (`rovo:mcp`):** `https://mcp.atlassian.com/forge/3cb16b03-18e1-4c7d-b278-2c47a0098622`
- **Trust & Cost Profile:** **Runs on Atlassian** eligible · **Zero external egress** · **Zero external servers** · **Zero paid `@forge/llm` or Forge Containers** ($0 developer runtime cost inside Forge free-tier) · **6 minimal OAuth scopes** (`read:jira-user`, `read:jira-work`, `write:jira-work`, `storage:app`, `read:app-data:jira`, `write:app-data:jira`)

---

## Why ZeroEnergy Exists

When AI data centers (480V dual-bus switchgear + 185 PSI liquid cooling), petrochemical process units (steam-jacketed hydrocarbon pumps), or utility substations (800V DC BESS + Solar PV + 480V→13.8kV step-up transformers) coordinate concurrent maintenance in Jira, tickets are flat text. Flat tickets cannot prove:

1. **Multi-hop electrical & cross-carrier backfeed** across tie-breakers (`UPS-B → TB-1 → BA → P-201`) or bidirectional inverters and step-up transformers (`BESS-DC → INV-1 → CB-BESS → XFMR-1 → MV-LINE`).
2. **Trapped residual energy** in pressurized glycol/steam/hydrocarbon accumulators (`185.0 PSI`, `120.0 PSI`, `80.0 PSI`) or `800.0 V` DC-link capacitor banks that stay lethal *after* upstream isolators lock open/closed.
3. **Multi-craft Group Lockbox contention** where multiple Jira maintenance permits share an upstream isolator (`TB-1`, `QA`) and one craft finishes early while another worker's personal padlock still protects live work.
4. **N-1 single-point-of-failure barriers & Tier III/IV 2N SLA blackouts** where one stuck breaker, failed-open bypass valve, or leaking check valve exposes active workers or blacks out a critical GPU/SCADA rack.
5. **Spatial-temporal SIMOPS collisions** where Hot Work overlaps Pressurized Line Opening or Live Electrical work in the same or adjacent facility bay.

---

## Honest Regulatory, Security & Platform Framing

ZeroEnergy enforces explicit domain honesty in every UI banner, Rovo Safety Officer response, printable tag, and audit export:

- **Digital-Twin Decision-Support & Evidence-Recording Boundary:** ZeroEnergy plans isolation cut-sets, simulates multi-hop backfeed paths, and records personal LOTO padlock, shift handover, and calibrated zero-energy meter evidence. It **never** remotely actuates physical switchgear or valves, **never** removes physical personal padlocks, and **never** certifies physical zero energy without field verification by qualified personnel under **OSHA 29 CFR 1910.147**, **29 CFR 1910.333**, and **NFPA 70E `120.5(7)`** (with process line openings governed by `1910.119` / `1910.146` as applicable).
- **Tamper-Evident SHA-256 Audit Chain:** Every state mutation appends a canonical SHA-256 hash-chained `ze-event` block anchored to an immutable content-addressed snapshot blob (`ze:site:{id}:manifest:{hash}`) in Forge storage. Browser-side Web Crypto verification independently detects altered, deleted, inserted, or reordered history within Forge hosted storage (accurately framed as **tamper-evident**, not external cryptographic non-repudiation).
- **Fail-Closed `asUser()` Redaction (`403`/`404`):** Every UI view, Rovo action, external MCP call, N-1 resilience report, switching runbook, and historical Time-Travel Replay frame enforces the invoking caller's live Jira permissions. Inaccessible permits preserve exact safety blocks (`BLOCKED`, exact `blockingPermitCount` and physical witness paths) while redacting keys, summaries, and worker identities to `[Restricted Permit]` — never silently escalating to `asApp()`.
- **Constructed Reference Blueprints:** Built-in presets (`Hall 4`, `Process Unit 200`, `Substation 500`) are constructed engineering fixtures for evaluation and training, not certified site drawings. Operators can edit nodes/edges live, drag-to-arrange layouts without voiding verified permits, import/export custom CSV/JSON netlists, and bind real Jira issues.

---

## 6 Deterministic Algorithms (A–F)

All 6 solvers are pure TypeScript modules under [`app/src/domain/zeroenergy/`](app/src/domain/zeroenergy/) with zero Forge runtime dependencies, executing in `<20 ms` deterministically across Studio, Rovo, MCP, and Jira Automation:

| ID | Algorithm & Module | Core Formal Model & Guarantees |
|---|---|---|
| **A** | **Multi-Energy Port-Level `Gobs` / `Gproof` Reachability** ([`topology.ts`](app/src/domain/zeroenergy/topology.ts), [`reachability.ts`](app/src/domain/zeroenergy/reachability.ts)) | Typed port-level graph (`nodeId:portId`) across 5 energy carriers (`ELECTRICAL_480V`, `ELECTRICAL_DC`, `PRESSURIZED_GLYCOL`, `PRESSURIZED_STEAM`, `HYDROCARBON`) with explicit `SWITCH` / `CONVERT` / `CHECK` / `PASS` transfers and inverted isolation positions (electrical `OPEN` vs fluid `CLOSED`). Separates observed telemetry (`Gobs`) from conservative proof (`Gproof`: check valves grant zero isolation credit; unlocked/faulted/unknown devices conduct; latched residuals stay hot until bled and `"0.0"` metered). Computes exact 0–1 physical-hop shortest witness paths. |
| **B** | **Exact Branch-and-Bound Minimum Isolating Cut-Set** ([`isolation.ts`](app/src/domain/zeroenergy/isolation.ts)) | Exhaustive branch-and-bound in `Gproof` proving globally optimal minimum-cardinality cut-sets (`optimalityProven: true`) with deterministic `(cardinality, loadLoss, proximityDistance, lexical)` tie-breaking. Enforces OSHA `1910.147(b)` eligibility (`approvedIsolationDevice && lockable && fault === 'NONE'`, rejecting check valves, faulted devices, and control-circuit traps like `PLC-ESTOP`). Automatically discovers required bleed valves, zero-energy meters, total load loss, and lost 2N redundancy. |
| **C** | **Counterfactual Switching & Safe Alternative Restoration** ([`switching.ts`](app/src/domain/zeroenergy/switching.ts)) | Read-only single- and multi-step switching simulator detecting newly energized ports (`Delta+`), new source feeds reaching active buses, recharged residual accumulators, and Group Lockbox conflicts. Given a restoration goal (e.g., Rack `R4`), searches for an intermediate-safe alternative sequence (`Keep TB-1 LOCKED_OPEN; Close QB → UPS-B → QB → BB → PDB → R4`) that preserves every active padlock and permit proof at every intermediate step. |
| **D** | **Exact Disjunctive Precedence SIMOPS Schedule Repair** ([`simops.ts`](app/src/domain/zeroenergy/simops.ts)) | Detects spatial-temporal collisions across 5 hazard classes (`HOT_WORK`, `LIVE_ELECTRICAL`, `PRESSURIZED_OPENING`, `CONFINED_SPACE`, `OVERHEAD_LIFT`) over same and adjacent facility zones plus DAG prerequisite and time-window violations. Never moves `WORK_ACTIVE` or `fixedStart` permits; lexicographically minimizes `(makespan, totalDisplacement, sortedStarts)` over half-open integer UTC-minute intervals. |
| **E** | **Automated N-1 SPOF Fault Resilience & Tier III/IV `2N`/`N`/`0N` SLA** ([`resilience.ts`](app/src/domain/zeroenergy/resilience.ts)) | Sweeps credible single-device faults (`STUCK_CLOSED`, `STUCK_OPEN`, `FAILED_OPEN`, `REVERSE_LEAK`) across every facility device in `<20 ms`, classifying each into `SINGLE_POINT_SAFETY_BREACH`, `SPOF_LOAD_BLACKOUT`, `DEGRADED_REDUNDANCY`, or `DEFENSE_IN_DEPTH_OK`. Evaluates live Tier III/IV critical-load SLA tiers (`2N_FULL` / `N_DEGRADED` / `0N_BLACKOUT`), ranks `WORK_ACTIVE`-first worst witness paths, and emits concrete Double-Block or feeder-restoration mitigations. |
| **F** | **Intermediate-Proof Ordered Switching Runbook Compiler** ([`runbook.ts`](app/src/domain/zeroenergy/runbook.ts)) | Compiles ordered OSHA `1910.147(d)` isolation runbooks (load-break breakers → tie breakers → non-load-break disconnects → process valves → lockbox → bleed/discharge → NFPA 70E `120.5(7)` Live-Dead-Live / `"0.0"` checks) and strict reverse `1910.147(e)` restoration sequences (clear locks → close bleeds before re-pressurizing/re-energizing → disconnects before load-break breakers), verifying intermediate `Gobs`/`Gproof` safety at every step. |

### OSHA 1910.147 / NFPA 70E Compliance & Forensic Capabilities
- **Derived Reference-Counted Group Lockbox (`lockbox.ts`, `permit.ts`):** `lockCount(d) = |H_d|` is computed strictly from active `PersonalLock` / `ProtectionClaim` links — never mutable counters. `ISOLATION_LOCKED → WORK_ACTIVE` is structurally forbidden without passing through `ZERO_ENERGY_VERIFIED`.
- **Bleed-Under-Pressure Hard Guard (`1910.147(d)(5)`):** Opening any bleed or DC grounding switch (`BV4`, `BS`, `BH`, `GND-DC`) is hard-blocked (`GUARD_BLOCKED`) while any primary source still reaches its reservoir.
- **Atomic Zero-Gap Shift Handover (`1910.147(f)(4)`):** Single-CAS `N → N+1 → N` swap affixes the incoming worker's personal padlock and claims *before* releasing the outgoing worker's lock, proving `|H_d|` never drops to `0` even during `WORK_ACTIVE`.
- **Statutory Absent-Worker Emergency Lock Removal (`1910.147(e)(3)`):** Hard-refused on `WORK_ACTIVE` permits; requires all 3 statutory attestations (`verifiedOffSite`, non-empty contact log + named witness, return-to-work notification hold) and permanently logs `EMERGENCY_LOCK_REMOVAL_E3`.
- **Exact Canonical Decimal `"0.0"` + NFPA 70E `120.5(7)` Live-Dead-Live:** Exact string-parsed decimal zero (`"0.0"` V / `"0.0"` PSI — never float rounding) with optional 3-point Live-Dead-Live electrical test proof; non-zero readings commit `METER_LIVE_DETECTED` and refuse verification.
- **Cryptographic Time-Travel SHA-256 SCADA Replay:** Scrubs `#1 → #N` across immutable content-addressed Forge KVS snapshots (`loadSnapshotByManifestHash`) directly on the live SCADA SVG with Before→After deltas, independent Web Crypto SHA-256 verification, and live `asUser()` redaction.
- **Printable OSHA Danger Tag & Zero-Energy Certificate:** Zero-egress client-side Blob `.svg` Danger Tag (with deterministic 16×16 SHA-256 verification matrix) and printable `.html` Certificate + Ordered Switching Runbook.
- **Layout-Safe CAD Dragging & Audited Re-Baseline:** Dragging equipment symbols (`10px` snap, `saveNodeLayout`) excludes coordinates from `topologyHash` so visual adjustments never invalidate active permits; structural topology edits safely re-baseline unaffected verified permits via `reverifyPermitsForTopology`.

---

## 3 Built-In Industry Presets + Custom CSV/JSON Netlist

| Preset (`presetId`) | Facility & Scale | Signature Physics, Hazard & Compliance Scenarios |
|---|---|---|
| **Hall 4 AI Data Center** (`hall-4`) | Dual-Bus 480V Switchgear + 185 PSI Liquid Cooling<br>*(24 nodes · 23 edges · 3 zones: `Z-SWGR`, `Z-COOL`, `Z-POD` · 4 permits `DC-101`..`DC-104`)* | **3-Hop Backfeed:** Closing `TB-1` backfeeds `UPS-B → TB-1 → BA → P-201`, blocked by 3 shared locks (`DC-101`, `DC-102`, `DC-103`), while solver proves safe `QB` restore (`UPS-B → QB → BB → PDB → R4`) moving GPU Rack `R4` from `0N BLACKOUT` → `N DEGRADED`.<br>**Trapped Residual:** `A4` (`185.0 PSI` glycol) requires bleed `BV4` + `"0.0"` on `ME` & `MG`.<br>**SIMOPS:** `DC-104` Hot Work (`09:30–10:30`) repaired cleanly to `11:00–12:00` (`2 → 0` collisions). |
| **Process Unit 200** (`process-200`) | Steam-Jacketed Hydrocarbon Pump Loop<br>*(20 nodes · 21 edges · 3 zones: `Z-MCC`, `Z-PROC`, `Z-FAB` · 3 permits `PU-201`..`PU-203`)* | **`FAILED_OPEN` Bypass Defeat:** Bypass valve `BY = FAILED_OPEN` defeats local inlet `VI`; Algorithm B proves unique 5-device Min-Cut `D1, VS, VSR, V0, VO`.<br>**Check-Valve Reverse Leak:** Omitting `VO` triggers `Gproof` witness `H.r → VO → CV → P1.ho` despite forward-only `CV` in `Gobs`.<br>**Dual Residuals:** Steam `AS` (`120.0 PSI`, bleed `BS`, gauge `MS`) + Hydrocarbon `AH` (`80.0 PSI`, bleed `BH`, gauge `MH`). |
| **Substation 500** (`microgrid-500`) | Utility Microgrid BESS & Solar PV<br>*(22 nodes · 21 edges · 3 zones: `Z-GRID`, `Z-XFMR`, `Z-BESS` · 3 permits `MG-301`..`MG-303`)* | **4-Hop Cross-Carrier Step-Up Backfeed:** Closing `CB-BESS` backfeeds `800V DC → CONVERT → 480V AC → 13.8kV` along `BESS-DC → INV-1 → CB-BESS → XFMR-1 → MV-LINE` into active line crew `MG-301`.<br>**`800.0 V` DC-Link Capacitor:** `CAP-DC` discharged via `GND-DC` + `"0.0 V"` on `M-DC` & `M-480`.<br>**OSHA `1910.147(b)` Control-Circuit Trap:** `PLC-ESTOP` (`approvedIsolationDevice: false`) is deterministically rejected by Min-Cut & Runbook.<br>**SIMOPS & 2N Rack:** `MG-303` Hot Work repaired to `11:00–12:00`; SCADA rack `CRIT-LOAD` tracked for `2N` SLA (`CB-AUX` mitigation). |
| **Custom CSV / JSON Netlist** (`custom-blank` / Topology Builder) | Blank starter + full visual CAD & netlist editor | Add/edit any of the **20 IEEE/ISA equipment node kinds**, wire typed multi-carrier ports/edges, drag nodes on a 10px CAD grid, import/export deterministic JSON or CSV netlists, toggle `Set Unverified Hold` / `Mark Verified` + `Re-baseline Active Permits`, and bind any existing Jira issue. |

---

## 7 Native Jira Surfaces, 3 JQL Functions & Drift Trigger

All 7 UI surfaces are served from a single zero-inline-style, CSP-strict React 19 + Vite 6 bundle styled natively with Atlassian Design System `--ds-*` tokens (full Light & Dark Mode support):

| Forge Module | Key & Role in Jira |
|---|---|
| `jira:globalPage` | **`zeroenergy-studio`** — Full Command Studio with 5 operational modes: *(1) Interactive SCADA Schematic + N-1 Heatmap + Time-Travel Replay + Guided Judge Tour*, *(2) Permits & Group Lockbox*, *(3) SIMOPS Turnaround Gantt*, *(4) Live Topology Builder & CSV/JSON Netlist*, *(5) Tamper-Evident SHA-256 Audit Ledger*. |
| `jira:projectPage` | **`zeroenergy-project-studio`** — Project-scoped Command Studio inside Jira project navigation. |
| `jira:issuePanel` | **`zeroenergy-issue-panel`** — Embedded directly inside every Jira maintenance ticket: live isolation status, permit-scoped multi-bleed & meter verification (`ME`/`MG`/`BS`/`BH`/`GND-DC`), personal padlock affix/release, isolator backfeed simulator, Printable OSHA Danger Tag / Runbook modal, and quick-bind for unbound tickets. |
| `jira:issueContext` | **`zeroenergy-issue-context`** — Right-rail permit card backed by dynamic `ze-ctx-status-fn` lozenge (strict 5-tier precedence: `BACKFEED HAZARD` → `SHARED LOCK (N)` → `ZERO ENERGY ✓` → `UNVERIFIED` → `ISOLATING`) + live Jira drift alert banner. |
| `jira:dashboardGadget` | **`zeroenergy-readiness-gadget`** — Turnaround Readiness gadget (single facility or All Facilities rollup) showing active locks, trapped residuals, backfeed/SIMOPS hazards, drift alerts, and SHA-256 ledger head with native edit config and live refresh. |
| `jira:command` | **`ze-cmd-studio`**, **`ze-cmd-backfeed`**, **`ze-cmd-simops`** — Instant Jira `Cmd+K` palette commands opening Studio or large modal simulators for any facility. |
| `automation:actionProvider` | **`zeroenergy-automation-provider`** — Native Jira Automation Rule Builder configuration UI + 6 typed deterministic actions returning Forge smart values (`{{getZeroenergy*}}`). |

### Indexed Issue Entity Property, Drift Trigger & 3 Native JQL Functions
- **`jira:entityProperty` (`com.zeroenergy.permit`):** Indexes 8 searchable fields directly on bound Jira issues: `zeSiteId`, `zeEquipmentId`, `zeZoneId`, `zePermitState`, `zeZeroEnergyVerified`, `zeLockCount`, `zeBackfeedCount`, `zeHasActiveHazard`.
- **Fast-Exit Drift Trigger (`avi:jira:updated:issue`):** Detects out-of-band edits on bound permit tickets, appends an audited `DRIFT_DETECTED` block, refreshes the JQL lockbox index via `asApp()`, and surfaces a live drift alert banner in Studio, Issue Panel, Issue Context, and Dashboard Gadget.
- **3 Native `jira:jqlFunction` Modules:**
  - `issue in zeroEnergyBackfeedHazard()` — Expands to `(zeBackfeedCount > 0 OR zePermitState = "BACKFEED_BLOCKED")` (supports `not in`).
  - `issue in zeroEnergyUnverifiedIsolation()` — Expands to `zePermitState in ("DRAFT", "ISOLATION_LOCKED", "UNKNOWN_UNVERIFIED") AND zeZeroEnergyVerified = "false"` (supports `not in`).
  - `issue in zeroEnergySharingLock("TB-1")` — Resolves all active Jira issues currently holding Group Lockbox protection claims on isolator `TB-1` (validated ID regex, supports `not in`).

---

## 8 Shared Rovo Agent / External MCP / Jira Automation Tools

ZeroEnergy registers **one authoritative set of 8 deterministic `action` modules** in [`app/manifest.yml`](app/manifest.yml) shared across **Rovo Safety Officer** (`rovo:agent` + `rovo:skill` — 8/8), **ZeroEnergy MCP** (`rovo:mcp` — 8/8), and **Jira Automation** (`automation:actionProvider` — 6/8 read-only actions):

| Action Key | Verb | Surfaces | Purpose & Exact Jira Automation Smart Values (`{{getZeroenergy*}}`) |
|---|---|---|---|
| `compute-safe-isolation` | `GET` | Rovo · MCP · Automation | Exact Min-Cut isolators, bleeds, meters & collateral load impact.<br>**Smart values:** `{{getZeroenergyIsolation.status}}`, `.isolatorIds`, `.bleedDeviceIds`, `.requiredMeterIds`, `.affectedLoadIds`, `.optimalityProven`, `.snapshotRevision` |
| `simulate-switch-action` | `GET` | Rovo · MCP · Automation | Counterfactual backfeed witness & intermediate-safe restoration alternative.<br>**Smart values:** `{{getZeroenergySimulation.decision}}`, `.blockingPermitCount`, `.blockingIssueKeys`, `.witnessPath`, `.alternativeDeviceId`, `.alternativePath`, `.snapshotRevision` |
| `evaluate-permit-gate` | `GET` | Rovo · MCP · Automation | OSHA 1910.147 isolation, bleed, `"0.0"` meter, Lockbox & backfeed gate check.<br>**Smart values:** `{{getZeroenergyPermitGate.gateDecision}}`, `.permitState`, `.lockCount`, `.backfeedCount`, `.blockingReason`, `.witnessPath`, `.auditHash`, `.snapshotRevision` |
| `optimize-simops-schedule` | `GET` | Rovo · MCP · Automation | Spatial-temporal SIMOPS collision detection & conflict-free schedule repair preview.<br>**Smart values:** `{{getZeroenergySimopsPlan.status}}`, `.initialConflictCount`, `.repairedConflictCount`, `.optimalMakespanMinutes`, `.summary` |
| `analyze-n1-resilience` | `GET` | Rovo · MCP · Automation | Automated N-1 SPOF sweep & Tier III/IV `2N`/`N`/`0N` critical load SLA report.<br>**Smart values:** `{{getZeroenergyResilience.status}}`, `.criticalSpofDeviceIds`, `.breachedPermitCount`, `.blackoutLoadIds`, `.worstWitnessPath`, `.tier2nStatus`, `.evaluatedFaultCount`, `.snapshotRevision` |
| `generate-switching-runbook` | `GET` | Rovo · MCP · Automation | Intermediate-proof ordered OSHA isolation/restoration switching runbook.<br>**Smart values:** `{{getZeroenergyRunbook.status}}`, `.stepCount`, `.orderedSteps`, `.isolatorIds`, `.bleedDeviceIds`, `.requiredMeterIds`, `.blockingReason`, `.snapshotRevision` |
| `inspect-group-lockbox` | `GET` | Rovo · MCP | Multi-craft shared padlock contention (`|H_d|`), owning permits, release eligibility & Shift Handover / E3 records. |
| `stage-isolation-remediation` | `CREATE` | Rovo · MCP | Stages a human-reviewable remediation draft (`SAFE_RESTORATION` \| `SIMOPS_REPAIR` \| `ISOLATION_CHECKLIST`) into Studio (`confirmStage: true` required). Never mutates Jira status or physical locks. |

### External MCP Quick-Connect (`rovo:mcp` over Atlassian OAuth 2.1)

Full setup instructions, Cursor/Codex configs, and agent workflow rules live in [`skills/external-mcp-skill/SKILL.md`](skills/external-mcp-skill/SKILL.md).

1. **Enable per-site external MCP exposure (disabled by default by Atlassian):**
   Open **Atlassian Administration → Apps → Sites → `<your-site>.atlassian.net` → Connected apps → ZeroEnergy (`3cb16b03-18e1-4c7d-b278-2c47a0098622`) → Details → Tools** and enable **Expose tools to MCP-compatible apps**.
2. **Prime native `asUser()` OAuth consent once:**
   Open **ZeroEnergy Command Studio** in Jira or send one prompt to **ZeroEnergy Safety Officer** in native Rovo Chat and approve the Forge consent screen.
3. **Connect Claude Code (or Cursor / Codex / MCP Inspector):**
   ```bash
   claude mcp add --transport http zeroenergy https://mcp.atlassian.com/forge/3cb16b03-18e1-4c7d-b278-2c47a0098622
   ```
   Complete the browser OAuth 2.1 login, select the Jira site where ZeroEnergy is installed, and invoke any of the 8 deterministic tools directly from your external agent.

---

## Judge Quick-Start (`<8s` Seed · 5 Guided Drills · `<4s` Cleanup)

1. **Open ZeroEnergy in Jira:** Navigate to **Apps → ZeroEnergy** (`jira:globalPage`) or **ZeroEnergy LOTO** inside any Jira project (`jira:projectPage`).
2. **1-Click Seed (`<8s`):** Select any compatible Jira project, choose **Hall 4 AI Data Center** *(recommended first)*, **Process Unit 200**, or **Substation 500**, and click **Seed Example Facility**. ZeroEnergy creates clearly labeled `[ZeroEnergy Example]` Jira tickets, projects `com.zeroenergy.permit` properties, initializes the Group Lockbox, and anchors block `#1` in the SHA-256 ledger.
3. **Run the 5 Guided Judge Drills** *(collapsible tour bar at top of Studio — adapts automatically to whichever preset is active)*:
   - **Drill 1 — Multi-Hop Backfeed & Safe Restoration:** Simulates closing `TB-1` (Hall 4: 3-hop `UPS-B → TB-1 → BA → P-201` blocked by 3 locks, proving safe `QB` path for `R4` with 1-click **Execute Safe Switch**), opening `V0` (Process 200: `FAILED_OPEN` bypass `BY`), or closing `CB-BESS` (Substation 500: 4-hop `800V DC → 480V → 13.8kV` step-up backfeed via `XFMR-1`).
   - **Drill 2 — Trapped Residual & Live-Dead-Live `"0.0"` Verification:** Inspects latched `A4` (`185.0 PSI`), `AS`/`AH` (`120.0`/`80.0 PSI`), or `CAP-DC` (`800.0 V`), vents via bleed/grounding switch, records exact `"0.0"` meter proof (with NFPA 70E Live-Dead-Live on voltage meters), and unlocks `ZERO_ENERGY_VERIFIED`.
   - **Drill 3 — N-1 Fault Resilience Heatmap:** Sweeps single-device faults in `<20 ms`, highlights crimson `N-1 BREACH` single-barriers and `2N`/`N`/`0N` rack SLA badges, and shows concrete Double-Block / feeder mitigations.
   - **Drill 4 — SIMOPS Turnaround Repair:** Opens the SIMOPS Gantt chart, detects spatial-temporal collisions (`DC-104` / `MG-303` Hot Work), and repairs `Collisions: 2 → 0` without moving active work.
   - **Drill 5 — Cryptographic Time-Travel SHA-256 Replay:** Opens the timeline scrubber (`#1 → #N`) directly over the live SCADA SVG, animating historical lockbox counts, residual bleed-down, and verified Web Crypto SHA-256 hashes.
4. **Inspect Native Surfaces & Rovo:**
   - Click any permit badge (e.g., `DC-102`) to open the real Jira issue and inspect `jira:issuePanel` + `jira:issueContext` dynamic lozenge + **Runbook / OSHA Danger Tag** modal.
   - Open **Rovo Chat → ZeroEnergy Safety Officer** and ask: *"Simulate closing TB-1 and find a safe way to restore power to Rack R4."*
   - Test JQL in Jira Issue Search: `issue in zeroEnergyUnverifiedIsolation()` or `issue in zeroEnergySharingLock("TB-1")`.
5. **1-Click Clean Teardown (`<4s`):** Click **Cleanup Example Data** in Studio's header to delete only example-tagged Jira tickets and Forge KVS state, restoring the judge site cleanly.

---

## Repository Layout

```text
.
├── app/
│   ├── manifest.yml                          # Forge manifest (App ID 3cb16b03-18e1-4c7d-b278-2c47a0098622)
│   ├── src/
│   │   ├── domain/zeroenergy/                # 6 pure deterministic algorithms (A–F), lockbox, permit, 3 presets
│   │   ├── storage/safetyStore.ts            # Custom Entities CAS + content-addressed immutable KVS snapshots
│   │   ├── jira/jiraAdapter.ts               # asUser() Jira Cloud v3 adapter & safe cleanup
│   │   ├── services/                         # safetyCommandService (commands + replay) & redactionService
│   │   ├── handlers/                         # resolver, issueContext status, 3 JQL functions, issue trigger
│   │   └── actions/safetyActions.ts          # 8 shared Rovo / MCP / Automation action handlers
│   ├── skills/zeroenergy-loto-skill/         # Native rovo:skill SKILL.md + OSHA & backfeed/SIMOPS references
│   ├── static/zeroenergy-ui/                 # React 19 + Vite 6 Custom UI (7 surfaces, 20 IEEE/ISA symbols)
│   └── tests/                                # 8 backend/domain test suites (97 tests) + ui-smoke.spec.mjs
├── skills/external-mcp-skill/SKILL.md        # Companion external MCP skill (Claude Code, Cursor, Codex)
├── specs/                                    # Modular architecture, domain physics, Forge & QA specifications
├── docs/                                     # Codegeist 2026 rules, Forge setup & environment guide
├── scripts/                                  # forge-env.sh, run-app-tests.mjs, validate-manifest.mjs, check-bundle.mjs
├── DEVPOST.md                                # Codegeist 2026 judge-ready Devpost submission & 4:30 shot list
└── package.json                              # Canonical root-level build, verify, lint & deploy scripts
```

---

## Local Verification & Deployment Commands (Run From Repo Root)

```bash
# 1. Verify pinned Node LTS (.nvmrc -> 24.22.3) + @forge/cli
npm run forge:check

# 2. Install reproducible dependencies & run the full local verification suite
#    (ui:build + 97 backend/domain tests + tsc --noEmit + @forge/manifest + @forge/bundler + ui:smoke)
npm run app:ci
npm run app:verify

# 3. Authenticated Forge lint, development deploy, demo-site install & Runs on Atlassian check
npm run app:lint
npm run app:deploy
npm run app:install:demo
npm run app:eligibility

# 4. Production deploy & Runs on Atlassian verification (required for external judge Sharing link)
npm run app:deploy:prod
npm run app:eligibility:prod
```

See [`app/README.md`](app/README.md) for the concise app developer reference and [`docs/05-forge-and-atlassian-setup.md`](docs/05-forge-and-atlassian-setup.md) for scoped API token setup, demo site provisioning, external MCP exposure, and production Sharing steps.
