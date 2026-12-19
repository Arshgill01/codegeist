# ZeroEnergy — Codegeist 2026 Devpost Submission Copy

> **Project Name:** ZeroEnergy
>
> **Tagline:** Deterministic OSHA LOTO one-line proof engine, multi-hop backfeed simulator, Menger isolation certificates, Group Lockbox & SIMOPS scheduler — 100% native on Atlassian Forge.
>
> **Main Track:** **Apps for Specialized Industries** ($15,000 Grand Prize)
>
> **Primary Bonus Category:** **Best Agents** ($1,500 — co-shipping **Best MCP Servers & Skills** + **Jira Automation** over the exact same 9 deterministic tools)
>
> **Live Forge App ID:** `3cb16b03-18e1-4c7d-b278-2c47a0098622`
>
> **External MCP Endpoint (`rovo:mcp`):** `https://mcp.atlassian.com/forge/3cb16b03-18e1-4c7d-b278-2c47a0098622`
>
> **Trust Profile:** **Runs on Atlassian** eligible · Zero external egress · 6 minimal OAuth scopes · $0 runtime cost

---

## Inspiration

In **Hall 4 AI Data Center**, GPU Rack `R4` is dark (`0N Blackout`) while three maintenance teams hold active Jira tickets on `480 V` switchgear and a `185 PSI` glycol cooling skid. An operator wants to close tie breaker `TB-1` to restore power.

**Jira tickets are flat text — facility energy is a cyclic, multi-carrier graph.** Flat tickets cannot prove that closing `TB-1` backfeeds `480 V` along `UPS-B → TB-1 → BA → P-201` straight into three locked permits (`DC-101`, `DC-102`, `DC-103`), nor that closing reserve breaker `QB` restores `R4` safely (`UPS-B → QB → BB → PDB → R4`) without violating a single padlock. The same gap repeats across industrial process units (a `FAILED_OPEN` hydrocarbon bypass valve defeating a local inlet valve, or a check valve masking reverse leakage) and utility BESS/solar substations (`800 V DC` stepping up through an inverter and bidirectional transformer onto a `13.8 kV` overhead line where a crew is working).

Disconnected ePTW suites live outside Jira, and general-purpose AI chatbots should never calculate electrical or hydraulic safety from prose. We built **ZeroEnergy** so Jira itself hosts a deterministic **one-line electrical & process drawing instrument** — where **Rovo Safety Officer**, **External MCP**, and **Jira Automation** cannot invent safety math and can only invoke formal graph proofs.

---

## What it does

ZeroEnergy embeds a deterministic multi-energy isolation solver, Group Lockbox ledger, native workflow validator, and bespoke one-line drawing instrument across **7 Jira surfaces**, **3 native JQL functions**, **Rovo Agent + Skill**, **External MCP**, and **Jira Automation**:

1. **6 Deterministic Physics & Compliance Solvers (`<20 ms` in Forge) + Browser-Verified Menger Certificates:**
   - **Port-Level `Gobs` / `Gproof` Reachability:** Models typed ports (`nodeId.portId`) across 5 energy carriers (`ELECTRICAL_480V`, `ELECTRICAL_DC`, `PRESSURIZED_GLYCOL`, `PRESSURIZED_STEAM`, `HYDROCARBON`), separating observed telemetry (`Gobs`) from conservative proof (`Gproof`: check valves grant zero credit; unlocked/faulted/unknown devices conduct; latched residuals stay live until bled and `"0.0"` metered).
   - **Exact Min-Cut, `k=2` Double-Block-and-Bleed (DBB) & Menger Proofs:** Branch-and-bound proves globally optimal isolation cut-sets (`optimalityProven: true`) and exact `k=2` DBB cuts (`minBarriers: 2`), rejects control-circuit traps like `PLC-ESTOP` per OSHA `1910.147(b)`, surfaces **Observed-vs-Proof Divergence** (`CV` check valves), and emits a **Menger proof-carrying certificate** (`k` eligible-device-disjoint paths + SHA-256 `proofDigest`) independently verified in the browser.
   - **Counterfactual Switching, Intermediate Blowout Latch & Safe Restoration:** Simulates single- or multi-step switch actions read-only, latches open-bleed blowout and bolted-ground-fault hazards at every intermediate step, reports exact multi-hop witness paths and blocking permits, and proves safe alternatives (`Keep TB-1 LOCKED_OPEN; Close QB → R4`).
   - **Exact SIMOPS Repair & Lock Holdover Envelopes:** Detects spatial-temporal collisions across 5 hazard classes over same/adjacent zones plus DAG prerequisites, visualizes shared-isolator **Lock Holdover Envelopes** (`QA`, `TB-1`), and computes the lexicographically optimal repair without moving `WORK_ACTIVE` work.
   - **N-1 Fault Resilience & Tier III/IV `2N`/`N`/`0N` SLA:** Sweeps single-device faults and source/conversion outages across the facility, ranking `WORK_ACTIVE`-first single-barrier breaches and critical-load blackouts alongside concrete Double-Block / feeder mitigations.
   - **Intermediate-Proof Ordered Switching Runbooks & Offline Prints:** Compiles step-by-step OSHA `1910.147(d)` isolation and `1910.147(e)` restoration runbooks verified at every intermediate step, paired with zero-egress exports for an authentic **OSHA Danger Tag SVG** (with bordered 64-character SHA-256 ledger digest block) and **Printable Zero-Energy Certificate HTML**.

2. **Full OSHA 29 CFR 1910.147 / 1910.333 / NFPA 70E Enforcement + Native Jira Workflow Gate:**
   - **Derived Group Lockbox (`|H_d|`):** Reference-counted from active personal locks and claims; `releaseEquipmentLock` is blocked until all personal locks clear and any E3 return-to-work hold is acknowledged.
   - **Physics-Checked Stored-Energy Decay Gate:** Premature `"0.0"` meter entries submitted before modeled RC/placard discharge elapses are refused and logged as `EVIDENCE_IMPLAUSIBLE`; live readings commit `METER_LIVE_DETECTED`; electrical meters enforce NFPA 70E `120.5(7)` Live-Dead-Live.
   - **Bleed-Under-Pressure (`1910.147(d)(5)`), Atomic Zero-Gap Shift Handover (`1910.147(f)(4)`), & 3-Gate Emergency Lock Removal (`1910.147(e)(3)` with Return-to-Work Hold).**
   - **Native `jira:workflowValidator` (`ze-proof-gate`, 0 new scopes):** Blocks Jira transitions into work-in-progress until `com.zeroenergy.permit.gate` proves unexpired zero energy, while verification milestones post deterministic **ADF Permit Evidence Receipt** comments directly on bound Jira tickets.

3. **Bespoke One-Line Drawing Interface + Cryptographic Time-Travel Replay:**
   - Designed around *"the one-line electrical drawing is the interface"*: a `48px` command rail, ~70% drafting viewport with 20 inline IEEE 315 / ISA symbols and selectable Menger proof lanes (`P1..P5`), a 7-step OSHA vertical stepper evidence sheet, and a `56px` unified **Bottom Time Rail** (`Ledger ← NOW → SIMOPS`) that expands into SHA-256 Time-Travel Replay or the 0px-aligned SIMOPS Gantt.
   - Ships 3 built-in facilities (**Hall 4 AI Data Center**, **Process Unit 200**, **Substation 500**) plus a live CSV/JSON topology editor with layout-safe CAD dragging (`saveNodeLayout` preserves `topologyHash`).

4. **9 Shared Deterministic Tools Across Rovo, External MCP & Jira Automation:**
   - `compute-safe-isolation`, `simulate-switch-action`, `evaluate-permit-gate`, `inspect-group-lockbox`, `optimize-simops-schedule`, `stage-isolation-remediation`, `analyze-n1-resilience`, `generate-switching-runbook`, and `inspect-audit-forensics` run the exact same proofs across native **Rovo Safety Officer** (9/9), **External MCP** (9/9 over OAuth 2.1), and **Jira Automation** (7/9 read-only actions returning `{{getZeroenergy*}}` smart values). Staged `SAFE_RESTORATION` drafts are re-verified server-side and execute only on human sign-off in Studio.

> **Honest Regulatory Boundary:** ZeroEnergy is a **digital-twin decision-support and tamper-evident evidence-recording system**. It never remotely actuates physical switchgear/valves, never removes physical personal locks, and never replaces qualified field verification under OSHA 29 CFR 1910.147 / 1910.333 / NFPA 70E.

---

## How we built it

- **100% Native Atlassian Forge (`nodejs24.x` `arm64`, `Runs on Atlassian` Eligible):** Zero external servers, zero external egress, zero paid `@forge/llm` or Forge Containers, and strictly **6 minimal OAuth scopes**.
- **Pure TypeScript Physics & Proof Core (`app/src/domain/zeroenergy/`):** Zero Forge imports inside the solver layer — enabling strict TypeScript checks, `<20 ms` execution, browser-side proof re-verification (`mengerProof.ts`, `pureHash.ts`), and **121 automated backend/domain/integration tests**.
- **CAS Custom Entities + Content-Addressed Immutable Snapshots (`app/src/storage/safetyStore.ts`):** 4 Forge Custom Entities (`ze-head`, `ze-event`, `ze-command`, `ze-outbox`) provide optimistic CAS concurrency, idempotent replay, outbox reconciliation, and a SHA-256 hash-chained audit ledger linked to content-addressed KVS snapshot blobs (`ze:site:{id}:manifest:{hash}`) for zero-write-overhead Time-Travel Replay.
- **Bespoke Zero-Inline-Style Custom UI (`app/static/zeroenergy-ui/`):** Single React 19 + Vite 6 bundle serving all 7 Jira surfaces with strict CSP hygiene (zero inline `style={{}}`, zero `<style>` tags, zero CDN assets, zero emojis), semantic Dark/Light tokens (`60/60` contrast pairs ≥ `5.57:1`), `<meta name="darkreader-lock" />`, and real-Chrome Playwright verification (`ui-smoke.spec.mjs`) enforcing `≥4 px` conductor clearance, `≥6 px` label clearance, and `0 px` SIMOPS ruler alignment across 8 viewport widths (`1680 → 390`).
- **Native Jira Platform Depth:** `jira:workflowValidator` (`ze-proof-gate`), indexed `jira:entityProperty` (`com.zeroenergy.permit` with 8 search aliases), 3 native `jira:jqlFunction` modules, dynamic `jira:issueContext` lozenge, ADF receipt comments, and a fast-exit `avi:jira:updated:issue` drift trigger.

---

## Challenges we ran into

1. **Multi-Carrier Physics Without False Conduction or False Safety:** Modeling dual-carrier equipment (480V + 185 PSI glycol pump `P-201`; 800V DC ↔ 480V AC inverter `INV-1`) required a port-level graph (`nodeId.portId`) separating live telemetry (`Gobs`) from conservative proof (`Gproof`), plus latching open-bleed blowout and bolted-ground hazards across every intermediate step of multi-action switching sequences.
2. **Proving Isolation Independently in the Browser Without Trusting the Server's Summary:** Rather than rendering an opaque "Proven" badge, we built a pure-TS **Menger proof-carrying certificate** (`k` eligible-device-disjoint paths bound to the permit's exact credited lock cut and snapshot topology) verified independently via Web Crypto SHA-256 inside the client.
3. **Fail-Closed `asUser()` Redaction Across Replay, Triggers & Browser Verification:** Historical replay frames and audit forensics must never leak tickets a viewer can no longer read. We enforced live `asUser()` redaction on every replay frame and forensics response, distinguished authorized `403` redaction from storage tampering in browser hash checks, and kept async `avi:jira:updated:issue` triggers strictly on `asApp()` JQL refresh while surfacing redacted drift alarms.
4. **Drafting-Grade One-Line Legibility Across `1680 px → 390 px` Under Strict CSP:** Preventing overlapping labels, colliding padlocks, or ruler drift across 3 dense 20–24 node facilities without inline styles required a deterministic conductor-aware label placer (`drawingLabels.ts`), adaptive compact pitch (`routing.ts`), server-anchored decay clocks, and automated Chrome pixel-clearance checks (`≥4 px` conductors, `≥6 px` labels, `0 px` Gantt drift).

---

## Accomplishments that we're proud of

- **Mathematical Proof Carried Into the UI:** Every isolation plan and permit carries a browser-verified Menger `k`-disjoint-path certificate, exact `k=2` Double-Block-and-Bleed mode, and physics-checked stored-energy decay enforcement (`EVIDENCE_IMPLAUSIBLE`).
- **One Authoritative Proof Layer Across 4 Surfaces:** Studio, native **Rovo Safety Officer** (9 tools), **External MCP** (9 tools over OAuth 2.1), and **Jira Automation** (7 tools with typed smart values) all call the exact same deterministic Forge functions — plus native Jira `ze-proof-gate` workflow validation with zero extra OAuth scopes.
- **Bespoke Drafting-Instrument UX:** Built from scratch with zero template feel, verified in real Chrome across 9 routes × 2 themes and 66 equipment IDs × 8 viewport widths (`4.55 px` min conductor clearance, `7.42 px` min label gap, `0 px` SIMOPS drift, `0` console errors, `0` inline styles).
- **121 Automated Tests + Live Jira Cloud Verification:** End-to-end coverage across domain oracles, concurrency CAS, `403` redaction, outbox reconciliation, ADF receipts, workflow validator expressions, manifest/bundle gates, and Forge `Runs on Atlassian` eligibility.

---

## What we learned

- **In safety workflows, LLMs should explain and stage — never compute.** Constraining Rovo and MCP to deterministic, fail-closed Forge proofs produces answers grounded in exact witness paths, lock counts, and proof digests every time.
- **Putting the one-line drawing first eliminates dashboard bloat.** Collapsing tabs, legends, and split panels into one drafting sheet + 7-step vertical OSHA stepper + unified `Ledger ← NOW → SIMOPS` time rail made every complex proof legible at a glance.
- **Designing for `Runs on Atlassian` from day one pays off immediately.** Zero external egress and 6 minimal scopes keep deployment, security review, and Forge free-tier runtime cost at zero friction.

---

## What's next

- **Opt-In Read-Only SCADA/BMS Telemetry Bridges:** Optional IEC 61850 / Modbus / BACnet read-only feeds populating `Gobs` while keeping `Gproof` human-verified.
- **DEXPI / AutoCAD P&ID Netlist Ingestion:** Automated graph extraction from industrial P&ID and single-line drawings into ZeroEnergy's JSON/CSV schema.
- **Portfolio Turnaround Rollups & Marketplace Release:** Multi-site outage readiness rollups, recurring turnaround templates, and Atlassian Marketplace listing.

---

## Built With

`atlassian-forge` · `jira` · `rovo` · `model-context-protocol` · `jira-automation` · `jql` · `typescript` · `react` · `vite` · `svg` · `web-crypto-api` · `nodejs`

---

## Try It Out / Judge Verification Guide

1. **Install via Production Sharing Link** on a Jira + Rovo Cloud site.
2. **Seed in `<8s`:** Open **Apps → ZeroEnergy**, choose any Jira project, select **Hall 4 · AI Data Center** (or **Process Unit 200** / **Substation 500**), and click **Seed example facility**.
3. **Verify the Core Flows:**
   - **What-if (`TB-1` vs `QB`):** Open **What-if** → confirm `TB-1` **BLOCKED** (`UPS-B → TB-1 → BA → P-201`, 3 locked permits) → click **Compare QB route** to view the safe `R4` restoration overlay.
   - **Menger Proof & Decay Gate (`DC-102`):** In **Live**, open `DC-102 · P-201` → click `P1..P4` proof lanes on the drawing or toggle **2 barriers · DBB** → test `BV4` bleed & `"0.0"` meter proof on `A4` (`185.0 PSI`) → click **Runbook & danger tag** to inspect/download the OSHA Danger Tag SVG and HTML certificate.
   - **Barriers (N-1 Sweep):** Switch to **Barriers** to inspect single-barrier exposures and `R4` `0N Blackout` status.
   - **SIMOPS + Lock Holdover:** Click the red collision notch on the **Bottom Time Rail** (or open **SIMOPS**) → inspect `Z-COOL` / `Z-POD` hazard hatch and `QA`/`TB-1` Lock Holdover rows → click **Preview repair** (`2 → 0` conflicts, `11:00–12:00`).
   - **Time-Travel Replay, Real Jira Issue & JQL:** Scrub the **Ledger** slider (`#1 → #N`) with browser Web Crypto verification; click `DC-102 ↗` to inspect `jira:issuePanel`, `jira:issueContext`, and ADF receipt comment; query `issue in zeroEnergySharingLock("TB-1")` in Jira Search.
4. **Test Rovo Safety Officer & Optional External MCP:**
   - Open **Rovo Chat → ZeroEnergy Safety Officer** (or click **Ask Rovo** in Studio) and ask: *"Simulate closing TB-1 and find a safe way to restore power to Rack R4."* or *"Verify the SHA-256 audit chain and list active drift alarms."*
   - Optional External MCP: enable **ZeroEnergy MCP** in Atlassian Admin → Connected apps, prime consent in Jira once, and run `claude mcp add --transport http zeroenergy https://mcp.atlassian.com/forge/3cb16b03-18e1-4c7d-b278-2c47a0098622`.
5. **Clean Teardown (`<4s`):** Open **`More → Reset Demo Site`** to remove only `[ZeroEnergy Example]` Jira tickets and Forge KVS state cleanly.

---

## 4:30 Demo Video Shot List (Production Storyboard)

Target runtime: **4:25 – 4:30** (under Codegeist's 5:00 ceiling; 100% real working product footage on live Jira Cloud).

| Timecode | Segment | Exact On-Screen Footage & Key Proof Points |
|---|---|---|
| **0:00 – 0:28** | **Hook & `<8s` Seed** | Open Jira Cloud → **Apps → ZeroEnergy**. State the Hall 4 incident in one sentence (`R4` is dark; flat tickets can't see backfeed), choose project + **Hall 4 · AI Data Center**, click **Seed example facility** (`<8s` real-time creation of 4 Jira tickets + bespoke one-line drawing + SHA-256 block `#1`). |
| **0:28 – 1:12** | **3-Hop Backfeed (`TB-1`) vs Safe `QB` Restoration** | Switch to **What-if**. Show the animated 3-hop crimson witness (`UPS-B → TB-1 → BA → P-201`) **BLOCKED** by 3 shared locks (`DC-101`, `DC-102`, `DC-103`). Click **Compare QB route** to overlay the blue safe restoration path (`UPS-B → QB → BB → PDB → R4`) and restore `R4` safely without touching any padlock. |
| **1:12 – 1:52** | **Menger Proof Lanes + Decay Gate + Real Jira Ticket** | In **Live**, open `DC-102 · P-201`. Click `P1..P4` proof lanes directly on the drawing (`Optimal · verified in browser`), toggle **2 barriers · DBB**, then jump to the real Jira ticket (`DC-102 ↗`): show `jira:issuePanel`, `jira:issueContext` lozenge, ADF receipt comment, `BV4` bleed + decay gate + exact `"0.0"` proof on `ME`/`MG` unlocking `ZERO_ENERGY_VERIFIED` and `ze-proof-gate`. |
| **1:52 – 2:32** | **Substation 500 (`microgrid-500`) + N-1 Barriers** | Switch to **Substation 500**. Open **What-if** to show the 4-hop cross-carrier step-up backfeed (`BESS-DC 800 V DC → INV-1 → CB-BESS → XFMR-1 → MV-LINE`), point out `PLC-ESTOP` (`Control only`, rejected per OSHA `1910.147(b)`), and click **Barriers** to inspect N-1 single-barrier breaches and `CRIT-LOAD` `1 feed · Degraded` mitigation (`CB-AUX`). |
| **2:32 – 3:10** | **SIMOPS + Lock Holdover + OSHA Danger Tag** | Click the red collision notch on the **Bottom Time Rail** to hatch `Z-COOL` / `Z-POD`, expand **SIMOPS** showing 0px-aligned bars and purple `QA`/`TB-1` **Lock Holdover** envelopes, and click **Preview repair** (`2 → 0` conflicts, `11:00–12:00`). Open **Runbook & danger tag** to preview/download the offline **OSHA Danger Tag SVG** and HTML certificate. |
| **3:10 – 3:42** | **SHA-256 Time-Travel Replay** | Scrub the **Ledger** slider (`#1 → #N`) on the Bottom Time Rail: watch historical lock counts, `A4` `185.0 PSI → 0.0 PSI` discharge, and `QB` restoration replay live on the one-line drawing with independent browser **SHA-256 Verified in browser** confirmation. |
| **3:42 – 4:14** | **Rovo Safety Officer + External MCP + Automation + JQL** | Click **Ask Rovo** → prompt **ZeroEnergy Safety Officer**: *"Simulate closing TB-1 and find a safe way to restore power to Rack R4."* Show live `simulate-switch-action` output citing witness path & revision. Quick-cut to `More → MCP Connect` (`9` shared tools), Jira Automation (`{{getZeroenergyPermitGate.gateDecision}}`), and JQL `issue in zeroEnergySharingLock("TB-1")`. |
| **4:14 – 4:30** | **Honest Boundary, `Runs on Atlassian` & `<4s` Reset** | Highlight the drawing's *"Decision support · No remote actuation"* title block + **Runs on Atlassian** (0 egress, 6 minimal scopes). Click **`More → Reset Demo Site`** (`<4s` clean teardown) and close. |
