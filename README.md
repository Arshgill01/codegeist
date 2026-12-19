# ZeroEnergy — Deterministic OSHA LOTO & Backfeed Proof Engine for Jira

**Jira tickets are flat text; facility energy is a cyclic, multi-carrier graph.** **ZeroEnergy** turns Jira maintenance permits into a deterministic **OSHA 29 CFR 1910.147 / 1910.333 / NFPA 70E** one-line drawing and proof engine — 100% native on **Atlassian Forge** (*Codegeist 2026 — Apps for Specialized Industries + Best Agents*, co-shipping *External MCP* and *Jira Automation*).

> **One incident, one proof:** In **Hall 4 AI Data Center**, GPU Rack `R4` is dark (`0N Blackout`). An operator asks to close tie breaker `TB-1`. Flat Jira tickets cannot see that closing `TB-1` backfeeds `480 V` along `UPS-B → TB-1 → BA → P-201` into three locked maintenance permits (`DC-101`, `DC-102`, `DC-103`). ZeroEnergy blocks `TB-1` with an exact 3-hop witness path, proves closing reserve breaker `QB` restores `R4` (`UPS-B → QB → BB → PDB → R4`) without touching a single padlock, and lets every permit verify its own **Menger isolation certificate** (`k` eligible-device-disjoint paths) and **SHA-256 ledger chain** independently inside the browser.

- **Live Forge App ARI:** `ari:cloud:ecosystem::app/3cb16b03-18e1-4c7d-b278-2c47a0098622`
- **Remote MCP Endpoint (`rovo:mcp`):** `https://mcp.atlassian.com/forge/3cb16b03-18e1-4c7d-b278-2c47a0098622`
- **Trust & Cost Profile:** **Runs on Atlassian** eligible · **Zero external egress** · **Zero external servers** · **Zero paid `@forge/llm` or Forge Containers** ($0 developer runtime cost inside Forge free-tier) · **6 minimal OAuth scopes** (`read:jira-user`, `read:jira-work`, `write:jira-work`, `storage:app`, `read:app-data:jira`, `write:app-data:jira`)

---

## Why Flat Tickets Fail in Critical Facilities

When AI data centers (`480 V` dual-bus switchgear + `185 PSI` glycol cooling), process plants (steam-jacketed hydrocarbon pumps), or utility BESS/PV substations (`800 V DC` ↔ `480 V AC` ↔ `13.8 kV`) coordinate concurrent maintenance in Jira, five physical failure modes stay invisible to text tickets:

1. **Multi-hop & cross-carrier backfeed** across tie breakers (`UPS-B → TB-1 → BA → P-201`) or bidirectional inverters and step-up transformers (`BESS-DC → INV-1 → CB-BESS → XFMR-1 → MV-LINE`).
2. **Trapped stored energy** in pressurized accumulators (`185.0 PSI`, `120.0 PSI`, `80.0 PSI`) or `800.0 V` DC-link capacitors that stay lethal *after* upstream isolators are locked, plus premature `"0.0"` readings submitted before physical discharge time constants elapse.
3. **Multi-craft Group Lockbox contention** where multiple Jira permits share an upstream isolator (`TB-1`, `QA`) and one crew finishes while another crew's personal padlock still protects live work.
4. **Hidden single-point barriers & non-isolating traps** — a `FAILED_OPEN` bypass valve defeating a local inlet valve, a forward check valve (`CV`) granting zero reverse-leak proof credit, or a control-circuit relay (`PLC-ESTOP`) violating OSHA `1910.147(b)`.
5. **Spatial-temporal SIMOPS collisions** where Hot Work overlaps Pressurized Line Opening or Live Electrical work in the same or adjacent facility bay — including shared-lock holdover windows.

---

## Honest Regulatory, Security & AI Boundaries

ZeroEnergy states its operating boundary on every drawing title block, Rovo response, printable danger tag, and certificate export:

- **Decision-Support & Evidence-Recording Only:** ZeroEnergy computes isolation cut-sets, simulates multi-hop backfeed paths, enforces workflow gates, and records personal padlock, shift handover, and calibrated `"0.0"` verification evidence. It **never** remotely actuates switchgear or valves, **never** removes physical personal locks, and **never** certifies physical zero energy without field verification by qualified personnel under **OSHA 29 CFR 1910.147**, **29 CFR 1910.333**, and **NFPA 70E `120.5(7)`** (`1910.119` / `1910.146` where applicable).
- **Rovo Cannot Compute Safety Math:** Both **Rovo Safety Officer** and **External MCP** call the exact same **9 deterministic Forge tools** used by Studio and Jira Automation. When topology or evidence is incomplete, every solver fails closed (`UNKNOWN`, `CANNOT_ISOLATE`, `BLOCKED`) and cites exact witness paths, proof digests, and `snapshotRevision`. Staged `SAFE_RESTORATION` drafts are re-verified server-side and execute only after explicit human sign-off inside Studio.
- **Tamper-Evident SHA-256 Ledger & Browser-Verified Menger Proofs:** Every state mutation appends a canonical SHA-256 hash-chained `ze-event` block linked to an immutable content-addressed snapshot (`ze:site:{id}:manifest:{hash}`). Browser Web Crypto independently verifies both the ledger chain and every permit's **Menger `k`-disjoint-path isolation certificate** (accurately framed as **tamper-evident** within Forge hosted storage, not external cryptographic non-repudiation).
- **Fail-Closed `asUser()` Redaction (`403`/`404`):** Every UI surface, Rovo/MCP action, N-1 report, switching runbook, audit forensics query, and historical replay frame respects the caller's live Jira permissions. Restricted permits preserve exact safety blocks (`BLOCKED`, exact `blockingPermitCount`, physical witness paths) while redacting issue keys, summaries, and worker identities to `[Restricted Permit]`.
- **Constructed Engineering Blueprints:** Built-in presets (`Hall 4`, `Process Unit 200`, `Substation 500`) are constructed fixtures for evaluation and training, not certified site drawings. Operators can edit topologies live, drag-to-arrange layouts without voiding verified permits, import/export custom CSV/JSON netlists, and bind real Jira tickets.

---

## Deterministic Proof Engine (6 Solvers + OSHA Guard Layer)

All solvers are pure TypeScript modules under [`app/src/domain/zeroenergy/`](app/src/domain/zeroenergy/) with zero Forge runtime imports, running deterministically in `<20 ms` across Studio, Rovo, MCP, and Jira Automation:

| Solver | Module(s) | Formal Model & Guarantees |
|---|---|---|
| **A. Multi-Energy Port-Level `Gobs` / `Gproof`** | [`topology.ts`](app/src/domain/zeroenergy/topology.ts), [`reachability.ts`](app/src/domain/zeroenergy/reachability.ts) | Typed port-level graph (`nodeId.portId`) across 5 energy carriers (`ELECTRICAL_480V`, `ELECTRICAL_DC`, `PRESSURIZED_GLYCOL`, `PRESSURIZED_STEAM`, `HYDROCARBON`) with `SWITCH` / `CONVERT` / `CHECK` / `PASS` transfers and inverted isolation states (electrical `OPEN` vs fluid `CLOSED`). Separates observed telemetry (`Gobs`) from conservative proof (`Gproof`: check valves grant zero credit, unlocked/faulted/unknown devices conduct, latched residuals stay live until bled and `"0.0"` metered). |
| **B. Exact Min-Cut, `k=2` DBB & Menger Certificates** | [`isolation.ts`](app/src/domain/zeroenergy/isolation.ts), [`mengerProof.ts`](app/src/domain/zeroenergy/mengerProof.ts), [`certification.ts`](app/src/domain/zeroenergy/certification.ts) | Exhaustive branch-and-bound in `Gproof` proving globally minimum lockable cut-sets (`optimalityProven: true`) plus exact **`k=2` Double-Block-and-Bleed (DBB)** mode (`minBarriers: 2`) and explicit **Observed-vs-Proof Divergence** diagnostics. Emits a **Menger proof-carrying certificate** (Edmonds-Karp `k` eligible-device-disjoint paths + SHA-256 `proofDigest`) verified independently in the browser via `verifyIsolationCertificate`. Rejects non-isolating control circuits (`PLC-ESTOP`) per OSHA `1910.147(b)`. |
| **C. Counterfactual Switching, Blowout Latch & Safe Restoration** | [`switching.ts`](app/src/domain/zeroenergy/switching.ts) | Read-only single- and multi-step switching simulator detecting newly energized ports (`Delta+`), recharged reservoirs, Group Lockbox blocks, and **intermediate open-bleed blowout / bolted-ground-fault hazards** latched across every step of a sequence. Searches for an intermediate-safe alternative restoration sequence (`Keep TB-1 LOCKED_OPEN; Close QB → UPS-B → QB → BB → PDB → R4`) preserving every active lock and proof. |
| **D. Exact SIMOPS Schedule Repair & Lock Holdover** | [`simops.ts`](app/src/domain/zeroenergy/simops.ts) | Detects spatial-temporal collisions across 5 hazard classes (`HOT_WORK`, `LIVE_ELECTRICAL`, `PRESSURIZED_OPENING`, `CONFINED_SPACE`, `OVERHEAD_LIFT`) over same/adjacent zones plus DAG prerequisites and **Group Lockbox Holdover Envelopes** (showing when shared isolators stay locked past one craft's finish). Never moves `WORK_ACTIVE` or `fixedStart` permits; lexicographically minimizes `(makespan, totalDisplacement, sortedStarts)`. |
| **E. N-1 Fault Resilience & Tier III/IV `2N`/`N`/`0N` SLA** | [`resilience.ts`](app/src/domain/zeroenergy/resilience.ts) | Sweeps single-device faults (`STUCK_CLOSED`, `STUCK_OPEN`, `FAILED_OPEN`, `REVERSE_LEAK`) and source/conversion outages across the facility in `<20 ms`, classifying `SINGLE_POINT_SAFETY_BREACH`, `SPOF_LOAD_BLACKOUT`, `DEGRADED_REDUNDANCY`, and `DEFENSE_IN_DEPTH_OK` alongside live Tier III/IV `2N`/`N`/`0N` rack feeds and Double-Block / feeder mitigations. |
| **F. Intermediate-Proof OSHA Runbook Compiler** | [`runbook.ts`](app/src/domain/zeroenergy/runbook.ts) | Compiles ordered OSHA `1910.147(d)` isolation and `1910.147(e)` restoration runbooks with per-step intermediate safety proofs, Bleed-Under-Pressure sequencing, stored-energy decay waits, shared-lock checks, and NFPA 70E `120.5(7)` Live-Dead-Live checks at the rated proving voltage. |

### OSHA 1910.147 / NFPA 70E Enforcement Built Into Every State Transition
- **Single-Source Derived Group Lockbox (`lockbox.ts`, `permit.ts`):** `lockCount(d) = |H_d|` is derived strictly from active `PersonalLock` / `ProtectionClaim` records. Equipment locks can only be released via `releaseEquipmentLock` once all personal locks clear (`|H_d| = 0`), all permits referencing that lock are cleared/restored, and any E3 return-to-work hold has been acknowledged.
- **Physics-Checked Stored-Energy Decay Gate (`decay.ts`):** Evaluates RC/placard discharge curves (`A4`, `AS`, `AH`, `CAP-DC`); premature `"0.0"` meter entries before modeled decay elapses are refused and logged as `EVIDENCE_IMPLAUSIBLE`, while live non-zero readings commit `METER_LIVE_DETECTED`.
- **Bleed-Under-Pressure Hard Block (`1910.147(d)(5)`):** Opening bleed/grounding devices (`BV4`, `BS`, `BH`, `GND-DC`) is hard-blocked (`GUARD_BLOCKED`) while primary sources reach the reservoir; energizing into an open bleed or engaged ground is likewise blocked at every step.
- **Atomic Zero-Gap Shift Handover (`1910.147(f)(4)`):** Single-CAS `N → N+1 → N` lock transfer guarantees `|H_d|` never hits `0` during active work.
- **Statutory Absent-Worker Emergency Lock Removal (`1910.147(e)(3)`):** Hard-blocked during `WORK_ACTIVE` and on one's own lock; enforces all 3 statutory verification gates, logs `EMERGENCY_LOCK_REMOVAL_E3`, and attaches a **Return-to-Work Notification Hold** (`acknowledgeEmergencyRemoval`) before equipment lock release.
- **Native Jira Workflow Gate & ADF Evidence Receipts:** `jira:workflowValidator` (`ze-proof-gate`, **0 new scopes**, company- & team-managed projects) blocks Jira transitions into work-in-progress until `com.zeroenergy.permit.gate.workActiveAllowed === true` and `validUntilMs` is unexpired; every verification/lock milestone posts a deterministic **ADF Permit Evidence Receipt** comment directly on the Jira issue.

---

## Bespoke One-Line Drawing Interface (7 Jira Surfaces)

The frontend (`app/static/zeroenergy-ui/`) was designed from scratch around a single rule: **the one-line electrical & process drawing is the interface**.

- **3-Zone Spatial Discipline:** `48px` single-row command rail (`Facility` · `Live / What-if / Barriers / Topology / Permits` lenses · readiness counter · `Ask Rovo` · `More`) + **~70% drafting viewport** (inline IEEE 315 / ISA symbols, continuous busbars, orthogonal routing, interactive selectable Menger proof lanes `P1..P5`, `≥4 px` conductor and `≥6 px` label clearances across `1680 px → 390 px`) + `clamp(300px, 25vw, 360px)` evidence sheet (7-step OSHA vertical stepper, What-if counterfactual cards, N-1 barrier list) + `56px` unified **Bottom Time Rail** (`Ledger ← NOW → SIMOPS`, expanding into Time-Travel Replay or the 0px-aligned SIMOPS Gantt with Lock Holdover envelopes).
- **Zero-Inline-Style Strict CSP & Native Dark/Light Sync:** Driven by semantic `--ze-*` tokens synchronized to Jira's native theme (`data-ze-theme`, `60/60` contrast pairs ≥ `5.57:1`), `<meta name="darkreader-lock" />` to prevent browser-extension SVG inversion, zero CDN fonts/assets, zero inline `style={{}}`, and zero emojis.
- **Authentic Offline Prints:** Zero-egress client-side **OSHA Danger Tag `.svg`** (red-oval DANGER header + bordered 64-character SHA-256 ledger digest block) and **Printable Zero-Energy Certificate + Runbook `.html`** with server-anchored UTC timestamps.

| Forge Module | Key & Purpose in Jira |
|---|---|
| `jira:globalPage` | **`zeroenergy-studio`** — Full 3-zone One-Line Drawing Studio across all 5 lenses (`Live`, `What-if`, `Barriers`, `Topology`, `Permits`), Time-Travel Replay, SIMOPS Gantt + Lock Holdover, and CSV/JSON netlist editor. |
| `jira:projectPage` | **`zeroenergy-project-studio`** — Project-scoped Studio inside Jira project navigation. |
| `jira:issuePanel` | **`zeroenergy-issue-panel`** — Embedded on every bound maintenance ticket: linear energy-path strip, 7-step OSHA stepper, bleed/decay/"0.0" verification, personal padlock controls, Runbook & Danger Tag modal, and quick-bind. |
| `jira:issueContext` | **`zeroenergy-issue-context`** — Right-rail permit card with dynamic `ze-ctx-status-fn` lozenge (`BACKFEED HAZARD` → `SHARED LOCK (N)` → `ZERO ENERGY ✓` → `UNVERIFIED` → `ISOLATING`) and live drift alerts. |
| `jira:dashboardGadget` | **`zeroenergy-readiness-gadget`** — Turnaround readiness rollup across single or all facilities with semantic next-action guidance and live SHA-256 ledger head. |
| `jira:command` | **`ze-cmd-studio`**, **`ze-cmd-backfeed`**, **`ze-cmd-simops`** — Instant `Cmd+K` modals with stateful **Review in Studio** handoff preserving selected candidate queues and SIMOPS repair previews. |
| `automation:actionProvider` | **`zeroenergy-automation-provider`** — Native Jira Automation rule config UI + **7 read-only deterministic actions** returning typed `{{getZeroenergy*}}` smart values. |

### Native Jira Platform Primitives
- **`jira:workflowValidator` (`ze-proof-gate`):** Blocks transition into active work until `com.zeroenergy.permit.gate` proves unexpired zero energy (unbound Jira issues pass transparently).
- **`jira:entityProperty` (`com.zeroenergy.permit`):** Indexes 8 searchable aliases (`zeSiteId`, `zeEquipmentId`, `zeZoneId`, `zePermitState`, `zeZeroEnergyVerified`, `zeLockCount`, `zeBackfeedCount`, `zeHasActiveHazard`).
- **3 Native `jira:jqlFunction` Modules:** `zeroEnergyBackfeedHazard()`, `zeroEnergyUnverifiedIsolation()`, and `zeroEnergySharingLock("TB-1")` (all support `in` and `not in`).
- **Fast-Exit Drift Trigger (`avi:jira:updated:issue`):** Detects out-of-band ticket edits, appends `DRIFT_DETECTED`, refreshes the JQL lockbox index via `asApp()`, and surfaces redacted drift alerts.

---

## 3 Industry Presets + Custom CSV/JSON Netlist

| Preset (`presetId`) | Facility & Scale | Signature Scenarios |
|---|---|---|
| **Hall 4 AI Data Center** (`hall-4`) | Dual-Bus 480V Switchgear + 185 PSI Liquid Cooling *(24 nodes · 23 edges · 4 permits `DC-101`..`DC-104`)* | 3-hop `TB-1` backfeed (`UPS-B → TB-1 → BA → P-201`) blocked by 3 shared locks; safe `QB` restore moves GPU Rack `R4` from `0N Blackout → 1 feed Degraded`; `A4` `185.0 PSI` glycol decay gate + `BV4` + `ME`/`MG` `"0.0"`; 4-path Menger proof on `P-201`; `DC-104` SIMOPS repaired `09:30 → 11:00–12:00` with `QA`/`TB-1` Lock Holdover envelopes. |
| **Process Unit 200** (`process-200`) | Steam-Jacketed Hydrocarbon Pump Loop *(20 nodes · 21 edges · 3 permits `PU-201`..`PU-203`)* | `FAILED_OPEN` bypass `BY` defeats inlet `VI` (`H → V0 → BY → P1`); check-valve `CV` observed-vs-proof reverse-leak divergence; dual residuals (`AS` `120.0 PSI` steam + `AH` `80.0 PSI` hydrocarbon) requiring `BS`/`BH` + `MS`/`MH` `"0.0"`. |
| **Substation 500** (`microgrid-500`) | Utility Microgrid BESS & Solar PV *(22 nodes · 21 edges · 3 permits `MG-301`..`MG-303`)* | 4-hop cross-carrier step-up backfeed (`BESS-DC 800 V DC → INV-1 → CB-BESS → XFMR-1 480 V ↔ 13.8 kV → MV-LINE`); `CAP-DC` `800.0 V` capacitor ground `GND-DC` + NFPA 70E Live-Dead-Live; OSHA `1910.147(b)` rejection of control-only `PLC-ESTOP`; `CRIT-LOAD` safe `CB-AUX` mitigation; `MG-303` SIMOPS repair. |
| **Custom Netlist** (`Start blank` / `Topology`) | Visual CAD & CSV/JSON netlist editor | Add/edit all 20 IEEE/ISA equipment kinds, drag on 10px grid (`saveNodeLayout` preserves `topologyHash`), import/export CSV/JSON, toggle `Set Unverified Hold` + `Re-baseline Active Permits`, and bind real Jira issues. |

---

## 9 Shared Rovo / External MCP / Jira Automation Tools

One authoritative set of **9 deterministic `action` modules** in [`app/manifest.yml`](app/manifest.yml) powers **Rovo Safety Officer** (`rovo:agent` + `rovo:skill` — 9/9), **External MCP** (`rovo:mcp` — 9/9), and **Jira Automation** (`automation:actionProvider` — 7/9 read-only actions):

| Action Key | Verb | Surfaces | Purpose & Jira Automation Smart Values (`{{getZeroenergy*}}`) |
|---|---|---|---|
| `compute-safe-isolation` | `GET` | Rovo · MCP · Automation | Exact Min-Cut + `k=2` DBB + Menger `proofDigest` + observed-vs-proof divergence.<br>`{{getZeroenergyIsolation.status}}`, `.isolatorIds`, `.bleedDeviceIds`, `.requiredMeterIds`, `.affectedLoadIds`, `.optimalityProven`, `.proofDigest`, `.doubleBlockProven`, `.observedVsProofDivergence`, `.snapshotRevision` |
| `simulate-switch-action` | `GET` | Rovo · MCP · Automation | Counterfactual backfeed, open-bleed/ground blowout latch & safe restoration alternative.<br>`{{getZeroenergySimulation.decision}}`, `.blockingPermitCount`, `.blockingIssueKeys`, `.witnessPath`, `.alternativeDeviceId`, `.alternativePath`, `.snapshotRevision` |
| `evaluate-permit-gate` | `GET` | Rovo · MCP · Automation | OSHA 1910.147 isolation, decay, `"0.0"` meter, Lockbox & backfeed gate check.<br>`{{getZeroenergyPermitGate.gateDecision}}`, `.permitState`, `.lockCount`, `.backfeedCount`, `.blockingReason`, `.witnessPath`, `.auditHash`, `.snapshotRevision` |
| `optimize-simops-schedule` | `GET` | Rovo · MCP · Automation | Spatial-temporal SIMOPS collision detection & conflict-free schedule preview.<br>`{{getZeroenergySimopsPlan.status}}`, `.initialConflictCount`, `.repairedConflictCount`, `.optimalMakespanMinutes`, `.summary` |
| `analyze-n1-resilience` | `GET` | Rovo · MCP · Automation | N-1 SPOF sweep & Tier III/IV `2N`/`N`/`0N` critical load SLA report.<br>`{{getZeroenergyResilience.status}}`, `.criticalSpofDeviceIds`, `.breachedPermitCount`, `.blackoutLoadIds`, `.worstWitnessPath`, `.tier2nStatus`, `.evaluatedFaultCount`, `.snapshotRevision` |
| `generate-switching-runbook` | `GET` | Rovo · MCP · Automation | Intermediate-proof ordered OSHA isolation/restoration switching runbook.<br>`{{getZeroenergyRunbook.status}}`, `.stepCount`, `.orderedSteps`, `.isolatorIds`, `.bleedDeviceIds`, `.requiredMeterIds`, `.blockingReason`, `.snapshotRevision` |
| `inspect-audit-forensics` | `GET` | Rovo · MCP · Automation | SHA-256 ledger verification, active `DRIFT_DETECTED` alarms & redacted recent deltas.<br>`{{getZeroenergyForensics.chainValid}}`, `.checkedEventCount`, `.headEventHash`, `.activeDriftAlarmCount`, `.driftIssueKeys`, `.failureSummary`, `.recentEventSummary`, `.summary`, `.snapshotRevision` |
| `inspect-group-lockbox` | `GET` | Rovo · MCP | Multi-craft shared padlock counts (`|H_d|`), owning permits, `releaseEligibleDeviceIds` & Shift Handover / E3 records. |
| `stage-isolation-remediation` | `CREATE` | Rovo · MCP | Stages a server-verified draft (`SAFE_RESTORATION` \| `SIMOPS_REPAIR` \| `ISOLATION_CHECKLIST`, requires `confirmStage: true`) for human sign-off in Studio. Never mutates Jira status or physical locks. |

### External MCP Quick-Connect (`rovo:mcp` over Atlassian OAuth 2.1)

Full client configs (Claude Code, Cursor, Codex) and agent workflow rules live in [`skills/external-mcp-skill/SKILL.md`](skills/external-mcp-skill/SKILL.md).

1. Enable per-site external MCP exposure in **Atlassian Administration → Apps → Sites → `<your-site>.atlassian.net` → Connected apps → ZeroEnergy (`3cb16b03-18e1-4c7d-b278-2c47a0098622`) → Details → Tools**.
2. Open **ZeroEnergy** in Jira (or prompt **ZeroEnergy Safety Officer** in native Rovo Chat) once to prime `asUser()` OAuth consent.
3. Connect from your external client:
   ```bash
   claude mcp add --transport http zeroenergy https://mcp.atlassian.com/forge/3cb16b03-18e1-4c7d-b278-2c47a0098622
   ```

---

## Judge Quick-Start (`<8s` Seed · Live Proofs · `<4s` Reset)

1. **Open ZeroEnergy in Jira:** Go to **Apps → ZeroEnergy** (`jira:globalPage`) or **ZeroEnergy LOTO** inside any Jira project (`jira:projectPage`).
2. **Seed in `<8s`:** Choose a Jira project, select **Hall 4 · AI Data Center** *(recommended first)*, **Process Unit 200**, or **Substation 500**, and click **Seed example facility**.
3. **Walk the 5 Core Proofs:**
   - **What-if (`TB-1` vs `QB`):** Switch to the **What-if** lens to see closing `TB-1` **BLOCKED** along 3 hops (`UPS-B → TB-1 → BA → P-201`, 3 shared permits), then click **Compare QB route** to overlay the verified safe restoration path for `R4`.
   - **Browser-Verified Menger Proof & Decay Gate (`DC-102`):** In **Live**, open `DC-102 · P-201`: inspect Step 1's **4 independent paths** (click `P1..P4` right on the drawing or toggle **2 barriers · DBB**), test Step 3/4's physics-checked decay gate on `A4` (`185.0 PSI` via `BV4`, `"0.0"` on `ME` & `MG`), and open **Runbook & danger tag** to export the OSHA Danger Tag SVG and HTML certificate.
   - **Barriers (N-1 Fault Sweep):** Switch to **Barriers** to inspect single-barrier breaches and `0N Blackout` / `1 feed Degraded` critical-load feeds.
   - **SIMOPS + Lock Holdover:** Click the red collision notch on the **Bottom Time Rail** (or expand **SIMOPS**) to highlight colliding zones `Z-COOL` / `Z-POD`, inspect `QA`/`TB-1` Lock Holdover envelopes, and click **Preview repair** (`09:30–10:30 → 11:00–12:00`, `2 → 0` conflicts).
   - **Time-Travel SHA-256 Replay & Rovo/JQL:** Drag the **Ledger** scrubber on the left of the Time Rail (`#1 → #N`) with live browser SHA-256 verification; click `DC-102 ↗` to open the real Jira ticket (`jira:issuePanel`, dynamic `jira:issueContext` lozenge, ADF receipt comment); test **Ask Rovo** (`ZeroEnergy Safety Officer`) and JQL `issue in zeroEnergySharingLock("TB-1")`.
4. **Clean Teardown (`<4s`):** Open **`More → Reset Demo Site`** to delete only `[ZeroEnergy Example]` Jira tickets and Forge storage state cleanly.

---

## Repository Layout & Local Verification

```text
.
├── app/
│   ├── manifest.yml                          # Forge manifest (App ID 3cb16b03-18e1-4c7d-b278-2c47a0098622)
│   ├── src/
│   │   ├── domain/zeroenergy/                # Pure TS physics & compliance engine (6 solvers, Menger proof, decay gate, 3 presets)
│   │   ├── storage/safetyStore.ts            # Custom Entities CAS (ze-head/ze-event/ze-command/ze-outbox) + immutable KVS snapshots
│   │   ├── jira/jiraAdapter.ts               # asUser() Jira Cloud v3 client, ADF receipts & safe example cleanup
│   │   ├── services/                         # safetyCommandService (commands + replay) & redactionService
│   │   ├── handlers/                         # resolver, issueContext status, 3 JQL functions, drift trigger
│   │   └── actions/safetyActions.ts          # 9 shared deterministic Rovo / MCP / Automation action handlers
│   ├── skills/zeroenergy-loto-skill/         # Native rovo:skill SKILL.md + OSHA & backfeed/SIMOPS references
│   ├── static/zeroenergy-ui/                 # Bespoke React 19 + Vite 6 One-Line Drawing UI (7 surfaces, 20 symbols, Dark/Light)
│   └── tests/                                # 121 backend/domain/integration tests + ui-smoke.spec.mjs (Chrome Playwright)
├── skills/external-mcp-skill/SKILL.md        # Companion external MCP skill (Claude Code, Cursor, Codex)
├── specs/                                    # Architecture, domain physics, bespoke UI design system & QA specs
├── docs/                                     # Codegeist 2026 rules, Forge setup & environment guide
├── scripts/                                  # forge-env.sh, run-app-tests.mjs, validate-manifest.mjs, check-bundle.mjs
├── DEVPOST.md                                # Codegeist 2026 judge-ready Devpost submission & 4:30 storyboard
└── package.json                              # Canonical root-level build, verify, lint & deploy scripts
```

```bash
# 1. Verify pinned Node LTS (.nvmrc -> 24.22.3) + @forge/cli
npm run forge:check

# 2. Full local verification gate:
#    ui:build + 121 backend tests + tsc --noEmit + @forge/manifest + @forge/bundler + ui:smoke
npm run app:ci
npm run app:verify

# 3. Authenticated Forge lint, deploy, demo install & Runs on Atlassian eligibility
npm run app:lint
npm run app:deploy
npm run app:install:demo
npm run app:eligibility

# 4. Production deploy & Runs on Atlassian verification (for external Sharing link)
npm run app:deploy:prod
npm run app:eligibility:prod
```

See [`app/README.md`](app/README.md) for the concise app developer reference and [`docs/05-forge-and-atlassian-setup.md`](docs/05-forge-and-atlassian-setup.md) for API token setup, external MCP enablement, and production Sharing steps.
