# ZeroEnergy — Codegeist 2026 Devpost Submission Copy

> **Project Name:** ZeroEnergy  
> **Tagline:** Deterministic OSHA LOTO Energy-Isolation Graph Solver, Multi-Hop Backfeed Simulator, Group Lockbox, N-1 Resilience & SIMOPS Turnaround Engine — 100% Native on Atlassian Forge.  
> **Main Track:** **Apps for Specialized Industries** ($15,000 Grand Prize)  
> **Primary Bonus Category:** **Best Agents** ($1,500 — co-shipping **Best MCP Servers & Skills** + **Jira Automation** over the exact same 8 deterministic tools)  
> **Live Forge App ID:** `3cb16b03-18e1-4c7d-b278-2c47a0098622`  
> **External MCP Endpoint (`rovo:mcp`):** `https://mcp.atlassian.com/forge/3cb16b03-18e1-4c7d-b278-2c47a0098622`  
> **Trust Profile:** **Runs on Atlassian** eligible · Zero external egress · 6 minimal OAuth scopes · $0 runtime cost

---

## Inspiration

Every day, high-density **AI data centers** (480V dual-bus switchgear paired with 185 PSI liquid cooling loops), **industrial process plants** (high-pressure steam and hydrocarbon pumps), and **utility BESS/solar microgrids** (800V DC battery banks tied to 13.8kV feeders through step-up transformers) track live maintenance permits in Jira.

The problem is that **Jira tickets are flat text — physical energy is a cyclic, multi-carrier graph**. Flat tickets cannot see:
- **Multi-hop backfeed** when closing a tie-breaker (`TB-1`) routes 480V power from Bus B back into an isolated coolant pump (`UPS-B → TB-1 → BA → P-201`), or when closing a battery tie breaker (`CB-BESS`) steps `800V DC` up through an inverter and bidirectional transformer onto a `13.8kV` overhead line (`BESS-DC → INV-1 → CB-BESS → XFMR-1 → MV-LINE`).
- **Trapped residual energy** in pressurized glycol accumulators (`185.0 PSI`) or `800.0 V` DC-link capacitors that remain lethal even after every upstream breaker and valve is locked out.
- **Shared Group Lockbox contention** when three different maintenance tickets share one upstream isolator and one crew finishes early while another crew's hands are still inside the cabinet.
- **Hidden single-point-of-failure barriers** (like a `FAILED_OPEN` bypass valve defeating a local inlet valve, or a non-isolating `PLC-ESTOP` control relay masquerading as a physical disconnect) and **SIMOPS collisions** where Hot Work overlaps pressurized line opening in an adjacent bay.

Existing enterprise ePTW/LOTO suites sit completely disconnected from Jira, and generic AI chatbots are dangerously unreliable at circuit topology and OSHA compliance because LLMs guess instead of proving. We built **ZeroEnergy** so Jira itself becomes a deterministic, SCADA-grade digital-twin safety engine — with a **Rovo Safety Officer** and **External MCP Server** that never hallucinate safety math.

---

## What it does

**ZeroEnergy** embeds a formal multi-energy isolation solver, Group Lockbox ledger, and interactive 20-symbol IEEE/ISA SCADA schematic natively across **7 Jira surfaces**, **3 native JQL functions**, **Rovo Agent + Skill**, **External MCP**, and **Jira Automation**:

1. **6 Deterministic Physics & Compliance Solvers (Algorithms A–F, `<20 ms` in Forge):**
   - **A — Multi-Energy Port-Level `Gobs` / `Gproof` Reachability:** Separates live observed telemetry (`Gobs`) from proof-level isolation (`Gproof`) across 5 energy carriers (`ELECTRICAL_480V`, `ELECTRICAL_DC`, `PRESSURIZED_GLYCOL`, `PRESSURIZED_STEAM`, `HYDROCARBON`). Enforces inverted electrical (`OPEN`) vs fluid (`CLOSED`) isolation semantics, denies check valves isolation credit in `Gproof`, tracks latched residuals, and returns exact 0–1 physical-hop shortest witness paths.
   - **B — Exact Branch-and-Bound Minimum Isolating Cut-Set:** Proves globally minimum lockable cut-sets in `Gproof` (`optimalityProven: true`), enforces OSHA `1910.147(b)` eligibility (rejecting check valves, faulted devices, and control-circuit traps like `PLC-ESTOP`), and auto-discovers bleed valves, zero-energy meters, and collateral load impact.
   - **C — Counterfactual Switching & Safe Restoration Planner:** Simulates single- or multi-step switch actions read-only, flags exact backfeed witness paths and blocking lockbox permits, and computes intermediate-safe alternative restoration paths (e.g., keep `TB-1` `LOCKED_OPEN` and close `QB` to restore GPU Rack `R4` via `UPS-B → QB → BB → PDB → R4`) — with gated 1-click **Execute Safe Switch** for unlocked, conflict-free operations.
   - **D — Exact Disjunctive Precedence SIMOPS Schedule Repair:** Detects spatial-temporal collisions across 5 hazard classes (`HOT_WORK`, `LIVE_ELECTRICAL`, `PRESSURIZED_OPENING`, `CONFINED_SPACE`, `OVERHEAD_LIFT`) over same/adjacent zones plus DAG prerequisites, and computes the lexicographically optimal conflict-free turnaround schedule without moving `WORK_ACTIVE` work.
   - **E — Automated N-1 SPOF Fault Resilience & Tier III/IV `2N`/`N`/`0N` SLA Heatmap:** Sweeps single-device faults (`STUCK_CLOSED`, `STUCK_OPEN`, `FAILED_OPEN`, `REVERSE_LEAK`) across every device, highlights crimson `N-1 BREACH` single-barrier halos and live `2N`/`N`/`0N` rack SLA badges directly on the SVG, and proposes concrete Double-Block or feeder mitigations.
   - **F — Intermediate-Proof Ordered Switching Runbook Compiler + Printable OSHA Danger Tag:** Compiles step-by-step OSHA `1910.147(d)` isolation and `1910.147(e)` restoration sequences proving intermediate safety at every step, paired with zero-egress client-side exports for a **Printable OSHA Danger Tag (SVG + 16×16 SHA-256 verification grid)** and **Zero-Energy Certificate (HTML)**.

2. **Full OSHA 29 CFR 1910.147 / 1910.333 & NFPA 70E Guard Mechanics:**
   - **Derived Reference-Counted Group Lockbox (`|H_d|`):** Prevents removing equipment locks while any other worker's personal padlock or active permit remains.
   - **Bleed-Under-Pressure Hard Block (`1910.147(d)(5)`):** Refuses opening bleed/discharge switches while primary sources still reach the reservoir.
   - **Atomic Zero-Gap Shift Handover (`1910.147(f)(4)`):** Single-CAS `N → N+1 → N` lock swap guarantees protection never drops to zero during active work.
   - **Statutory Absent-Worker Lock Removal (`1910.147(e)(3)`):** Hard-blocked during `WORK_ACTIVE`; enforces all 3 statutory verification gates and logs `EMERGENCY_LOCK_REMOVAL_E3`.
   - **Canonical Exact `"0.0"` Meter Proof + NFPA 70E `120.5(7)` Live-Dead-Live:** Rejects float approximations and logs `METER_LIVE_DETECTED` on non-zero voltage/pressure readings.

3. **Cryptographic Time-Travel SHA-256 SCADA Replay:**
   - Every mutation is stored in a SHA-256 hash-chained Custom Entity ledger (`ze-event`) anchored to an immutable content-addressed snapshot blob in Forge KVS. Operators can scrub `#1 → #N` directly on the live SCADA SVG to replay historical padlock counts, accumulator depressurization, backfeed refusals, and SIMOPS shifts — with independent browser Web Crypto verification and current-user `asUser()` redaction.

4. **3 Built-In Industry Presets + Custom CSV/JSON Netlist Builder:**
   - **Hall 4 AI Data Center** (`hall-4`, 24 nodes / 23 edges — 3-hop `TB-1` backfeed vs safe `QB` restore, `185.0 PSI` glycol accumulator `A4`, 3-craft Group Lockbox, SIMOPS repair).
   - **Process Unit 200** (`process-200`, 20 nodes / 21 edges — `FAILED_OPEN` bypass `BY`, check-valve `CV` reverse leakage, dual `120.0 PSI` steam + `80.0 PSI` hydrocarbon residuals).
   - **Substation 500** (`microgrid-500`, 22 nodes / 21 edges — 4-hop `800V DC → 480V → 13.8kV` step-up backfeed via `XFMR-1`, `800.0 V` DC-link capacitor `CAP-DC`, non-isolating `PLC-ESTOP` control-circuit trap).
   - Plus live node/edge editing, 10px CAD drag-to-arrange (preserving `topologyHash`), CSV/JSON import/export, and binding to any real Jira issue.

5. **ZeroEnergy Safety Officer (`rovo:agent` + `rovo:skill`), External MCP (`rovo:mcp`) & Jira Automation (`automation:actionProvider`):**
   - **8 shared deterministic tools** (`compute-safe-isolation`, `simulate-switch-action`, `evaluate-permit-gate`, `inspect-group-lockbox`, `optimize-simops-schedule`, `stage-isolation-remediation`, `analyze-n1-resilience`, `generate-switching-runbook`) guarantee that native Rovo Chat, external AI clients (Claude Code, Cursor, Codex over OAuth 2.1), and Jira Automation rules (`{{getZeroenergyPermitGate.*}}`, `{{getZeroenergySimulation.*}}`, `{{getZeroenergyIsolation.*}}`, `{{getZeroenergySimopsPlan.*}}`, `{{getZeroenergyResilience.*}}`, `{{getZeroenergyRunbook.*}}`) execute the **exact same formal proofs** as Studio — and can only stage drafts for human review, never remotely actuate switchgear or mutate live locks.

> **Honest Regulatory Boundary:** ZeroEnergy is a **digital-twin decision-support and tamper-evident evidence-recording system**. It never remotely actuates physical switchgear/valves, never removes physical personal locks, and never replaces qualified field verification under OSHA 29 CFR 1910.147 / 1910.333 / NFPA 70E.

---

## How we built it

- **100% Native Atlassian Forge (`nodejs24.x` `arm64`, `Runs on Atlassian` Eligible):** Zero external compute, zero external databases, zero external network egress, zero paid `@forge/llm` or Forge Containers, and only **6 minimal OAuth scopes** (`read:jira-user`, `read:jira-work`, `write:jira-work`, `storage:app`, `read:app-data:jira`, `write:app-data:jira`).
- **Pure TypeScript Physics Engine (`app/src/domain/zeroenergy/`):** Zero platform imports inside the solver layer — enabling strict TypeScript verification, sub-20ms execution, and 97 fast automated unit, service, and integration tests.
- **Transactional CAS Custom Entities + Content-Addressed Immutable Snapshots (`app/src/storage/safetyStore.ts`):** Uses 4 Forge Custom Entities (`ze-head`, `ze-event`, `ze-command`, `ze-outbox`) for compare-and-swap concurrency, idempotent command replay, and a SHA-256 hash-chained audit ledger, paired with content-addressed KVS snapshot blobs (`ze:site:{id}:manifest:{hash}`) that power **Cryptographic Time-Travel Replay with zero extra storage writes**.
- **Single Unified Custom UI Bundle Across 7 Jira Surfaces (`app/static/zeroenergy-ui/`):** React 19 + Vite 6 + TypeScript rendering `jira:globalPage`, `jira:projectPage`, `jira:issuePanel`, `jira:issueContext`, `jira:dashboardGadget`, `jira:command`, and `automation:actionProvider` from one CSP-strict bundle (zero inline styles, zero external CDNs) with native Atlassian Design System `--ds-*` tokens in both Light and Dark modes, plus 20 custom IEEE/ISA SVG equipment symbols.
- **Native Jira Platform Depth:** Indexed `jira:entityProperty` (`com.zeroenergy.permit` with 8 search aliases), **3 native `jira:jqlFunction` modules** (`zeroEnergyBackfeedHazard()`, `zeroEnergyUnverifiedIsolation()`, `zeroEnergySharingLock("TB-1")`), dynamic `jira:issueContext` lozenge status function, and a fast-exit `avi:jira:updated:issue` drift trigger.
- **Unified Agent + MCP + Automation Surface:** 8 typed `action` modules shared across `rovo:agent` + `rovo:skill` (with domain reference tables), `rovo:mcp` (with compliant `app.rovo` discovery metadata and companion `skills/external-mcp-skill/SKILL.md`), and `automation:actionProvider` (6 read-only actions returning typed `{{getZeroenergy*}}` smart values).

---

## Challenges we ran into

1. **Modeling Multi-Energy Physics Without False Cross-Conduction or False Negatives:** Dual-carrier equipment like CDU pump `P-201` (480V electrical + 185 PSI glycol) or bidirectional inverters (`800V DC ↔ 480V AC`) cannot be modeled as simple node-to-node graphs without causing electricity to "leak" into glycol pipes. Moving to a typed **port-level graph (`nodeId:portId`)** with explicit `SWITCH` / `CONVERT` / `CHECK` transfers and separate `Gobs` vs `Gproof` expansions solved both cross-carrier fidelity and check-valve conservatism cleanly.
2. **Preventing Visual Layout Edits from Voiding Active LOTO Proofs:** Early on, any topology save bumped `topologyHash` — which meant simply dragging an icon to tidy a schematic invalidated every verified permit on the site. We solved this by excluding purely visual `node.layout` / `zone.bounds` coordinates from canonical `topologyHash` (via `saveNodeLayout`), while adding an audited `reverifyPermitsForTopology` (`TOPOLOGY_REBASELINED`) command for structural edits that preserves unaffected permits and bumps `isolationEpoch` only when a permit's cut-set or exposed residuals actually change.
3. **Fail-Closed `asUser()` Redaction in Historical Replay & Async Jira Triggers:** Time-traveling to an earlier snapshot could accidentally expose a Jira ticket that the viewer no longer has permission to see — and async `avi:jira:updated:issue` triggers do not carry interactive `asUser()` context. We enforced live `asUser()` redaction on every historical replay frame (`redactSiteViewForUser`), added explicit `redacted: true` markers so browser Web Crypto verification distinguishes authorized `403` redaction from storage tampering, and refactored the async trigger to update the JQL index and run `asApp()` JQL refresh cleanly while surfacing redacted `activeDriftAlerts` in Studio and Gadget.
4. **Forge Automation Smart-Value & Strict CSP Discipline:** Ensuring Jira Automation's `{{getZeroenergyPermitGate.*}}` / `{{getZeroenergyResilience.*}}` / `{{getZeroenergyRunbook.*}}` smart values matched `outputContext` declarations in `app/manifest.yml` 1-to-1 — while shipping a zero-inline-style CSP-safe SCADA canvas and client-side printable OSHA Danger Tag / Certificate exports — required rigorous automated verification across manifest, bundle, and SSR smoke tests.

---

## Accomplishments that we're proud of

- **Genuine Specialized-Industry Engineering Depth:** 6 formal graph, combinatorial optimization, contingency, and runbook-verification solvers running deterministically in `<20 ms` natively inside Atlassian Forge with zero external infrastructure.
- **Zero-Hallucination Safety AI Across 3 Surfaces:** One shared set of **8 deterministic tools** powers the native **Rovo Safety Officer**, **External MCP Server** (`Claude Code` / `Cursor` / `Codex`), and **Jira Automation**, with strict fail-closed handling (`UNKNOWN` / `CANNOT_ISOLATE` / `[Restricted Permit]`).
- **Cryptographic Time-Travel SCADA Replay:** Turning content-addressed audit snapshots into an interactive, Web-Crypto-verified forensic scrubber right over the live facility schematic — with zero extra KVS write amplification.
- **Real End-to-End Verification:** 97 automated backend/domain/service/integration tests across 8 suites plus `ui-smoke.spec.mjs` validating CSP hygiene, 7 Jira surfaces, 20 IEEE/ISA symbols, Web Crypto tamper detection, and 9 UI routes across both Light and Dark themes.
- **Frictionless Judge Experience:** `<8s` 1-click seeding across 3 realistic industry facilities, a built-in 5-drill Guided Judge Tour + 1-click MCP Quick-Connect drawer, and `<4s` clean teardown leaving zero stray Jira issues.

---

## What we learned

- **In safety-critical workflows, LLMs should narrate and orchestrate — never calculate.** Pairing Rovo and MCP with deterministic, fail-closed Forge actions produces responses that cite exact witness paths, padlock counts, and snapshot revisions every single time.
- **Forge Custom Entities + content-addressed KVS blobs are surprisingly powerful.** Designing around immutable snapshot digests gave us atomic CAS concurrency, idempotent command replay, tamper-evident audit verification, *and* historical Time-Travel Replay out of a single clean storage model.
- **Building for `Runs on Atlassian` from day one is a feature, not a constraint.** Zero external egress and 6 minimal OAuth scopes dramatically simplify enterprise security review for regulated energy, manufacturing, and data-center operators.

---

## What's next

- **Opt-In Read-Only SCADA/BMS Telemetry Connectors:** Optional IEC 61850 / Modbus / BACnet read-only telemetry bridges for sites wishing to stream live breaker and pressure sensor observations into `Gobs` while keeping `Gproof` human-verified.
- **DEXPI / AutoCAD P&ID Netlist Ingestion:** Automated graph extraction from industrial P&ID and single-line electrical drawings into ZeroEnergy's JSON/CSV netlist schema.
- **Multi-Site Portfolio Turnaround Rollups & Enterprise Marketplace Listing:** Cross-facility outage readiness dashboards, recurring turnaround templates, and formal Atlassian Marketplace publication.

---

## Built With

`atlassian-forge` · `jira` · `rovo` · `model-context-protocol` · `jira-automation` · `jql` · `typescript` · `react` · `vite` · `svg` · `web-crypto-api` · `nodejs`

---

## Try It Out / Judge Verification Guide

1. **Install via Production Sharing Link** on a Forge-provisioned Jira + Rovo demo site (`forge site provision`).
2. **Seed in `<8s`:** Open **Apps → ZeroEnergy**, pick any Jira project, choose **Hall 4 AI Data Center** (or **Process Unit 200** / **Substation 500**), and click **Seed Example Facility**.
3. **Run the Built-In 5 Guided Judge Drills** right from Studio's top tour bar:
   - *Drill 1:* 3-Hop Backfeed (`Close TB-1` → blocked by 3 locks; proves safe `QB` restore for Rack `R4` + 1-click **Execute Safe Switch**).
   - *Drill 2:* `185.0 PSI` Trapped Residual (`A4` bleed via `BV4` + `"0.0"` meter verification with NFPA 70E Live-Dead-Live on electrical meters).
   - *Drill 3:* **N-1 Fault Resilience Heatmap** (`<20 ms` SPOF sweep + `2N`/`N`/`0N` rack SLA badges + Double-Block mitigations).
   - *Drill 4:* **SIMOPS Turnaround Repair** (`DC-104` Hot Work collision resolved `2 → 0` without moving active work).
   - *Drill 5:* **Cryptographic SHA-256 Time-Travel Replay** (`#1 → #N` scrubber over live SVG + Web Crypto verification).
4. **Explore Substation 500 (`microgrid-500`), Real Jira Tickets & JQL:**
   - Seed **Substation 500** to test the **4-hop cross-carrier step-up backfeed** (`BESS-DC → INV-1 → CB-BESS → XFMR-1 → MV-LINE`), `800.0 V` DC capacitor discharge (`CAP-DC`/`GND-DC`), and `PLC-ESTOP` OSHA `1910.147(b)` rejection.
   - Click any permit badge (e.g., `DC-102`) to open the real Jira issue and inspect `jira:issuePanel`, the dynamic `jira:issueContext` lozenge, and the **Printable OSHA Danger Tag / Ordered Switching Runbook** modal.
   - Run native JQL in Jira Issue Search: `issue in zeroEnergyUnverifiedIsolation()` and `issue in zeroEnergySharingLock("TB-1")`.
5. **Test Native Rovo Safety Officer (`rovo:agent` + `rovo:skill`):**
   - Open **Rovo Chat → ZeroEnergy Safety Officer** and ask:
     - *"Simulate closing TB-1 and find a safe way to restore power to Rack R4."*
     - *"Run an N-1 resilience audit and generate an ordered OSHA switching runbook for P-201."*
6. **Optional — Test External MCP (`rovo:mcp`):**
   - Enable **Expose tools to MCP-compatible apps** in **Atlassian Admin → Apps → Sites → `<site>` → Connected apps → ZeroEnergy (`3cb16b03-18e1-4c7d-b278-2c47a0098622`) → Details → Tools**.
   - Prime `asUser()` consent once via Studio or native Rovo Chat, then connect:
     ```bash
     claude mcp add --transport http zeroenergy https://mcp.atlassian.com/forge/3cb16b03-18e1-4c7d-b278-2c47a0098622
     ```
7. **Clean Teardown (`<4s`):** Click **Cleanup Example Data** in Studio's header to remove only `[ZeroEnergy Example]` Jira tickets and KVS state cleanly.

---

## 4:30 Demo Video Shot List (Production Storyboard)

Target runtime: **4:25 – 4:30** (comfortably under Codegeist's strict 5:00 judge ceiling; 100% real working product footage on live Jira Cloud).

| Timecode | Segment | Exact On-Screen Footage & Key Proof Points |
|---|---|---|
| **0:00 – 0:28** | **Hook & `<8s` Live Seed** | Open Jira Cloud → **Apps → ZeroEnergy**. Show flat maintenance tickets problem in 1 sentence, select project + **Hall 4 AI Data Center**, click **Seed Example Facility** (`<8s` real-time creation of 4 live Jira permits + 24-node IEEE/ISA SCADA schematic + Group Lockbox + SHA-256 genesis block `#1`). |
| **0:28 – 1:12** | **3-Hop Backfeed Wave + Group Lockbox + Safe Restoration** | Trigger **Drill 1** (or click `TB-1` → **Simulate Close**). Watch the animated **3-hop crimson backfeed wave** (`UPS-B → TB-1 → BA → P-201`) light up across the schematic with **`BLOCKED` (3 shared personal locks: `DC-101`, `DC-102`, `DC-103`)**. Show the solver's verified safe alternative (`Keep TB-1 LOCKED_OPEN; Close QB → UPS-B → QB → BB → PDB → R4`) and click **Execute Safe Switch** to close `QB` and energize GPU Rack `R4` safely in real time. |
| **1:12 – 1:48** | **185 PSI Trapped Residual + Real Jira Ticket (`issuePanel` & `issueContext`)** | Select `P-201` / `A4` (`185.0 PSI` pulsing gold residual). Click `DC-102` badge to jump into the **real Jira issue**: show `jira:issueContext` right-rail **`UNVERIFIED`** lozenge and `jira:issuePanel`. Open bleed valve `BV4` (noting Bleed-Under-Pressure guard), record exact `"0.0"` PSI (`MG`) and `"0.0"` V (`ME` with **NFPA 70E Live-Dead-Live**), and watch the Jira sidebar lozenge flip live to **`SHARED LOCK (3)` / `ZERO ENERGY ✓`**. |
| **1:48 – 2:30** | **Substation 500 (`microgrid-500`): 4-Hop Step-Up Backfeed + `PLC-ESTOP` Trap + N-1 Fault Heatmap** | Switch to **Substation 500**. Simulate closing `CB-BESS` to show the **4-hop cross-carrier step-up backfeed wave** (`BESS-DC 800V DC → INV-1 → CB-BESS → XFMR-1 480V↔13.8kV → MV-LINE`). Highlight `PLC-ESTOP` (`CTRL ONLY` badge rejected by Min-Cut per OSHA `1910.147(b)`). Click **`🛡 N-1 Stress Test`**: watch crimson **`N-1 BREACH`** single-barrier halos, amber **`SPOF BLACKOUT`** rings, and live **`2N` / `N` / `0N`** SLA badges light up across the schematic in `<20 ms`, with concrete Double-Block mitigations. |
| **2:30 – 3:08** | **SIMOPS Turnaround Repair + Ordered Runbook & Printable OSHA Danger Tag** | Open **Tab 3 (SIMOPS Timeline)**: show spatial-temporal Hot Work collision (`2` conflicts) → click **Repair Schedule** → watch `Collisions: 2 → 0` while `WORK_ACTIVE` permits remain pinned. Open **Runbook & Danger Tag** modal: show per-step intermediate safety proofs (`ISOLATE` + `RESTORE`) and download/preview the **Printable OSHA Danger Tag SVG** (with 16×16 SHA-256 verification matrix). |
| **3:08 – 3:42** | **Cryptographic Time-Travel SHA-256 SCADA Replay** | Click **`⏱ Replay Timeline`** (or jump from **Tab 5 Audit Ledger**). Scrub `#1 → #N` across the top of the live SCADA SVG: watch padlock counts, `A4` `185 PSI → 0.0 PSI` bleed-down, `QB` safe restoration, and SIMOPS shift animate deterministically with the **Before → After Delta Strip** and independent **Web Crypto SHA-256 Verified ✓** badge on every frame. |
| **3:42 – 4:14** | **Live Rovo Safety Officer + External MCP + Jira Automation + JQL** | Open **Rovo Chat → ZeroEnergy Safety Officer**: ask *"Simulate closing TB-1 and find a safe way to restore power to Rack R4."* Show Rovo calling `simulate-switch-action` live and citing exact witness path & `snapshotRevision`. Quick-cut (8s) to Studio's **MCP Quick-Connect drawer** (`https://mcp.atlassian.com/forge/3cb16b03-18e1-4c7d-b278-2c47a0098622` + 8 tools), **Jira Automation Rule Builder** (`{{getZeroenergyPermitGate.gateDecision}}` smart values), and native JQL `issue in zeroEnergySharingLock("TB-1")`. |
| **4:14 – 4:30** | **Honest Regulatory Framing, `Runs on Atlassian` & `<4s` Cleanup** | Show Studio's digital-twin OSHA disclaimer + **Runs on Atlassian** profile (zero external egress, 6 minimal scopes, $0 runtime cost). Click **Cleanup Example Data** (`<4s` clean teardown) and close on the ZeroEnergy title card. |
