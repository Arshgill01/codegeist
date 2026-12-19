# ZeroEnergy — AI Data Center RFC / Vendor MOP Blast-Radius & LOTO Proof Engine for Jira

**Jira Change (RFC) tickets are flat prose; critical facility energy is a cyclic, multi-carrier graph.** **ZeroEnergy** turns Jira maintenance RFCs and Vendor Methods of Procedure (MOPs) into a deterministic **one-line electrical & cooling drawing and formal isolation proof engine** — 100% native on **Atlassian Forge** (*Codegeist 2026 — Apps for Specialized Industries + Best App with Atlassian MCP*, co-shipping *Rovo Safety Officer* and *Jira Automation*).

> **One AI data center incident, one formal proof:** In **Hall 4 AI Data Center**, GPU Rack `R4` is in a `0/2` feeds blackout while three maintenance RFCs (`DC-101`, `DC-102`, `DC-103`) hold personal padlocks on `480 V` Bus A and `185 PSI` Coolant Pump `P-201`. A vendor MOP proposes closing tie breaker `TB-1` to restore `R4`. Flat Jira tickets cannot see that closing `TB-1` backfeeds `480 V` along `UPS-B → TB-1 → BA → P-201` into all three protected crews. ZeroEnergy blocks `TB-1` with an exact 3-hop witness path, simultaneously proves closing reserve breaker `QB` restores `R4` (`UPS-B → QB → BB → PDB → R4`, `0` padlocks violated), auto-wires Jira's native **`ze-proof-gate` workflow validator** in 1 click, and lets **Rovo** and **Claude Code / Cursor (`rovo:mcp`)** red-team unstructured prose Vendor MOPs step-by-step.

- **External Sharing Install Link:** `[External Sharing Install Link]` (`https://developer.atlassian.com/console/install/3cb16b03-18e1-4c7d-b278-2c47a0098622?signature=...`)
- **4:15 Demo Video:** `[4:15 Demo Video YouTube URL]`
- **Live Forge App ARI:** `ari:cloud:ecosystem::app/3cb16b03-18e1-4c7d-b278-2c47a0098622`
- **Remote MCP Endpoint (`rovo:mcp`):** `https://mcp.atlassian.com/forge/3cb16b03-18e1-4c7d-b278-2c47a0098622`
- **Trust & Cost Profile:** **Runs on Atlassian** eligible · **Zero external egress** · **Zero external servers** · **Zero paid `@forge/llm` or Forge Containers** ($0 developer runtime cost) · **7 single-product Jira OAuth scopes** (`read:jira-user`, `read:jira-work`, `write:jira-work`, `manage:jira-configuration`, `storage:app`, `read:app-data:jira`, `write:app-data:jira`)

---

## Why Flat Change Tickets & Prose Vendor MOPs Fail

When AI data center critical-facilities teams (`480 V` dual-bus switchgear + `185 PSI` liquid cooling), process units (steam-jacketed hydrocarbon loops), or utility BESS/PV substations (`800 V DC` ↔ `480 V AC` ↔ `13.8 kV`) coordinate concurrent maintenance windows in Jira, five physical failure modes stay invisible to prose tickets and CAB checklists:

1. **Multi-hop & cross-carrier backfeed** across tie breakers (`UPS-B → TB-1 → BA → P-201`) or bidirectional inverters and step-up transformers (`BESS-DC → INV-1 → CB-BESS → XFMR-1 → MV-LINE`).
2. **Trapped stored energy & premature `"0.0"` sign-offs** in pressurized glycol/steam accumulators (`185.0 PSI`, `120.0 PSI`, `80.0 PSI`) or `800.0 V` DC-link capacitors that stay hazardous *after* upstream breakers open — plus premature `"0.0"` meter entries submitted before physical discharge curves elapse.
3. **Flawed multi-step Vendor MOP sequences** written in ticket prose (e.g., closing a tie breaker while shared Group Lockbox claims remain active, or cracking a bleed valve under live supply pressure).
4. **Hidden single-point barriers & non-isolating traps** — a `FAILED_OPEN` bypass valve defeating a local inlet valve, a forward check valve (`CV`) granting zero reverse-leak proof credit, or a PLC control relay (`PLC-ESTOP`) rejected under OSHA `1910.147(b)`.
5. **Spatial-temporal SIMOPS & Group Lockbox Holdovers** where Hot Work overlaps Pressurized Line Opening in the same or adjacent bay, or where shared isolators (`QA`, `TB-1`) must remain locked after one craft finishes.

---

## Engineering & Operational Boundaries

ZeroEnergy states its operating boundary clearly across Studio title blocks, Rovo/MCP outputs, and printable packets:

- **Pre-Window Verification & Evidence-Recording Only:** ZeroEnergy models facility topologies, verifies multi-step switching/bleed sequences, auto-wires Jira workflow transition gates, and records personal padlock, shift handover, and calibrated `"0.0"` verification evidence. It **never** remotely actuates physical switchgear or valves and **never** replaces field verification by qualified personnel under **OSHA 29 CFR 1910.147**, **29 CFR 1910.269** (substation high-voltage), **29 CFR 1910.333**, and **NFPA 70E `120.5(7)`**.
- **LLMs Extract Prose; Deterministic Solvers Prove Physics:** **Rovo Safety Officer** and external **MCP** agents (`Claude Code`, `Cursor`) extract candidate step sequences from unstructured Vendor MOP prose on Jira tickets and pass them to **`audit-proposed-mop-sequence`** and 10 companion deterministic Forge tools. Every incomplete or hazardous state fails closed (`BLOCKED`, `UNKNOWN`, `CANNOT_ISOLATE`) with exact witness paths, `proofDigest`, and `snapshotRevision`.
- **Tamper-Evident SHA-256 Ledger & Browser-Verified Menger Certificates:** Every state mutation appends a canonical SHA-256 hash-chained `ze-event` block linked to a content-addressed snapshot (`ze:site:{id}:manifest:{hash}`). Browser Web Crypto independently verifies both the hash chain and every permit's **Menger `k`-disjoint-path isolation certificate**.
- **Fail-Closed `asUser()` Redaction (`403`/`404`):** All UI surfaces, Rovo/MCP tools, replay frames, and forensics responses enforce live per-user Jira permissions using word-boundary redaction — preserving exact safety blocks (`BLOCKED`, `blockingPermitCount`, physical witness paths) while scrubbing restricted ticket keys, summaries, Vendor MOP prose, and worker identities to `[Restricted Permit]`.

---

## Deterministic Proof Engine (6 Solvers + Guard Layer)

All solvers are pure TypeScript modules under [`app/src/domain/zeroenergy/`](app/src/domain/zeroenergy/) with zero Forge runtime imports (`<20 ms` execution, **157 automated tests**):

| Solver | Module(s) | Formal Model & Guarantees |
|---|---|---|
| **A. Multi-Energy Port-Level `Gobs` / `Gproof`** | [`topology.ts`](app/src/domain/zeroenergy/topology.ts), [`reachability.ts`](app/src/domain/zeroenergy/reachability.ts) | Typed port-level graph (`nodeId.portId`) across 5 energy carriers (`ELECTRICAL_480V`, `ELECTRICAL_DC`, `PRESSURIZED_GLYCOL`, `PRESSURIZED_STEAM`, `HYDROCARBON`). Separates observed state (`Gobs`) from conservative proof (`Gproof`: check valves grant zero credit, unlocked/faulted/unknown devices conduct, latched residuals stay live until bled and `"0.0"` metered). |
| **B. Exact Min-Cut, `k=2` DBB & Menger Certificates** | [`isolation.ts`](app/src/domain/zeroenergy/isolation.ts), [`mengerProof.ts`](app/src/domain/zeroenergy/mengerProof.ts), [`certification.ts`](app/src/domain/zeroenergy/certification.ts) | Branch-and-bound in `Gproof` proving globally minimum lockable cut-sets (`optimalityProven: true`), exact **`k=2` Double-Block-and-Bleed (DBB)** mode, and **Menger `k`-disjoint-path certificates** (`P1..P5` + SHA-256 `proofDigest`) verified independently in the browser. Rejects non-isolating control circuits (`PLC-ESTOP`). |
| **C. Counterfactual Switching, MOP Sequence Audit & Safe Restoration** | [`switching.ts`](app/src/domain/zeroenergy/switching.ts) | Single- and multi-step switching/MOP sequence verifier detecting backfeed (`Delta+`), recharged reservoirs, Group Lockbox violations, and **intermediate open-bleed blowout / bolted-ground-fault hazards**, while synthesizing an intermediate-safe restoration alternative (`Close QB → UPS-B → QB → BB → PDB → R4`). |
| **D. Exact SIMOPS Schedule Repair & Lock Holdover** | [`simops.ts`](app/src/domain/zeroenergy/simops.ts) | Detects spatial-temporal collisions across 5 hazard classes over same/adjacent zones plus DAG prerequisites and **Group Lockbox Holdover Envelopes**; repairs schedules optimally without moving `WORK_ACTIVE` work. |
| **E. N-1 Fault Resilience & Tier III/IV `2N`/`N`/`0N` SLA** | [`resilience.ts`](app/src/domain/zeroenergy/resilience.ts) | Sweeps single-device faults and source/inverter outages in `<20 ms`, ranking `WORK_ACTIVE`-first single-barrier breaches and `0N` critical-load blackouts with concrete mitigations. |
| **F. Intermediate-Proof Switching Runbook & MOP Packet Compiler** | [`runbook.ts`](app/src/domain/zeroenergy/runbook.ts) | Compiles ordered isolation and restoration runbooks verified safe at every intermediate step, paired with offline exports for a field **Danger Tag `.svg`** and **Pre-Window MOP Isolation & Verification Packet `.html`**. |

---

## Bespoke v3.0 One-Line Drawing Interface (7 Jira Surfaces)

The frontend (`app/static/zeroenergy-ui/`) makes the one-line drawing self-explanatory in `<15 seconds` for both critical-facilities engineers and generalist CAB reviewers:

- **Plain-English Equipment Backplates & Crisis Visual Pop:** Renders concise plain-English roles (`Tie Breaker`, `Coolant Pump`, `AI GPU Rack`, `Glycol Tank`, `Bus A Breaker`, `Reserve Breaker`) on crisp translucent `<rect>` backplates (`forced-colors` and Dark Reader safe, zero fragile stroke halos), high-contrast crisis badges (`R4 · BLACKOUT · 0/2 FEEDS`, `A4 · 185.0 PSI TRAPPED`), readable zone headers (`Z-SWGR · Switchgear`, `Z-COOL · Cooling`, `Z-POD · GPU Pod`) down to `450 px` Rovo side-by-side split width, and subtle directional carrier flow pulses (`prefers-reduced-motion` safe).
- **1-Line Incident Mission Strip + 4-Beat Guided Story Bar:** Guides cold reviewers through the entire Hall 4 crisis in 4 1-click beats (`1. Test TB-1 Shortcut (Blocked)` → `2. Compare & Restore via QB` → `3. 4-Path Menger Proof & Bleed A4` → `4. Repair SIMOPS & Audit MOP`), plus a direct **`Find Safe Power Restoration Route`** CTA when clicking any blacked-out or degraded load (`R4`, `CRIT-LOAD`).
- **Simultaneous Dual-Overlay Comparison & Auto-Visible Menger Lanes:** Clicking **`Compare QB route`** renders the ghosted crimson blocked shortcut (`TB-1`) **and** the solid emerald safe restoration route (`QB → R4 Restored · 0 Padlocks Violated`) simultaneously. Opening any certified permit (`DC-102`, `PU-201`, `MG-302`) illuminates `P1..P4` Menger proof lanes on the drawing immediately across all 7 stepper phases, paired with a visual **Group Lockbox** padlock strip and 1-click meter presets (`Test Early 0.0 PSI (Physics Guard)`, `Prefill Valid 0.0 Live-Dead-Live`).
- **Upgraded Native Jira Surfaces:**
  - **`jira:dashboardGadget` (`zeroenergy-readiness-gadget`):** 4-tile **Executive Turnaround KPI Strip** (`Active Permits`, `Active Padlocks`, `Blocked / Trapped`, `Ledger SHA-256`) + per-facility SVG readiness bars + plain-English action rollup.
  - **`jira:command` (`ze-cmd-backfeed`, `ze-cmd-simops`):** 2-column `Cmd+K` modals pairing a live compact `SchematicCanvas` with `Backfeed`, `SIMOPS`, and browser-verified **`Audit Chain`** tabs + stateful **Review in Studio** handoff.
  - **`jira:issuePanel` & `jira:issueContext`:** Plain-English equipment headings, permit summaries, linear proof-path strip, 7-step stepper, and 5-tier dynamic status lozenge.
  - **1-Click Auto-Wired `jira:workflowValidator` (`ze-proof-gate`):** Automatically attaches `ze-proof-gate` (`new Date(gate.validUntilMs) <= new Date()` + pre-projected `gate.validUntilIso`, zero `.getTime()` or `.toISOString()` calls) when seeding company-managed projects (with clean non-admin drift-alarm fallback), blocking premature *In Progress* transitions live in Jira.

---

## 11 Shared External MCP, Rovo & Jira Automation Tools

One authoritative set of **11 deterministic `action` modules** in [`app/manifest.yml`](app/manifest.yml) powers **External MCP** (`rovo:mcp` — 11/11 over Atlassian OAuth 2.1), **Rovo Safety Officer** (`rovo:agent` + `rovo:skill` — 11/11), and **Jira Automation** (`automation:actionProvider` — 9/11 read-only `GET` actions):

| Action Key | Verb | Surfaces | Purpose |
|---|---|---|---|
| `list-sites` | `GET` | MCP · Rovo · Automation | Discover initialized facility digital twins, revisions, lock counts & project keys (resolves multi-site timestamped `siteId`s). |
| `audit-proposed-mop-sequence` | `GET` | MCP · Rovo · Automation | Red-team an ordered switching/bleed sequence extracted from unstructured Vendor MOP prose (`MOP-H4-201-REV2` on `DC-102`), returning exact failed step, witness path, blocking RFCs & safe `QB` alternative. |
| `compute-safe-isolation` | `GET` | MCP · Rovo · Automation | Exact Min-Cut + `k=2` DBB + Menger `proofDigest` + observed-vs-proof divergence (`{{getZeroenergyIsolation.*}}`). |
| `simulate-switch-action` | `GET` | MCP · Rovo · Automation | Counterfactual backfeed, open-bleed blowout latch & safe load restoration planner (`{{getZeroenergySimulation.*}}`). |
| `evaluate-permit-gate` | `GET` | MCP · Rovo · Automation | Isolation, decay, `"0.0"` meter, Group Lockbox & `ze-proof-gate` transition check (`{{getZeroenergyPermitGate.*}}`). |
| `optimize-simops-schedule` | `GET` | MCP · Rovo · Automation | Spatial-temporal SIMOPS collision detection & optimal schedule repair (`{{getZeroenergySimopsPlan.*}}`). |
| `analyze-n1-resilience` | `GET` | MCP · Rovo · Automation | Automated N-1 SPOF sweep & Tier III/IV `2N`/`N`/`0N` critical-load SLA report (`{{getZeroenergyResilience.*}}`). |
| `generate-switching-runbook` | `GET` | MCP · Rovo · Automation | Intermediate-proof ordered isolation & restoration switching runbook (`{{getZeroenergyRunbook.*}}`). |
| `inspect-audit-forensics` | `GET` | MCP · Rovo · Automation | SHA-256 hash-chain verification, `DRIFT_DETECTED` alarms & redacted recent deltas (`{{getZeroenergyForensics.*}}`). |
| `inspect-group-lockbox` | `GET` | MCP · Rovo | Multi-craft personal padlock counts (`|H_d|`), owning RFCs, `releaseEligibleDeviceIds` & Shift Handover / E3 records. |
| `stage-isolation-remediation` | `CREATE` | MCP · Rovo | Stage a topology-hash-pinned draft (`SAFE_RESTORATION` \| `SIMOPS_REPAIR` \| `ISOLATION_CHECKLIST`, requires `confirmStage: true`) into Studio's human sign-off tray. |

### 3-Minute External MCP Quick-Connect (Top-Bar `MCP` Button)

Click the top-bar **`MCP`** button inside ZeroEnergy Studio for the built-in **3-Minute MCP Verification Console** (with 1-click consent check, copy-ready client configs, and an interactive **Live MCP Tool Payload Tester**):

1. **Enable Site Tool Exposure:** `admin.atlassian.com → Apps → Sites → <your-site> → Connected apps → ZeroEnergy (3cb16b03-18e1-4c7d-b278-2c47a0098622) → Details → Tools → Enable`.
2. **Prime Per-User Consent:** Click **Prime `asUser()` Consent** in the `MCP` console (or open ZeroEnergy once in Jira).
3. **Connect Claude Code, Cursor, or MCP Inspector:**
   ```bash
   claude mcp add --transport http zeroenergy https://mcp.atlassian.com/forge/3cb16b03-18e1-4c7d-b278-2c47a0098622
   ```

---

## Judge Quick-Start (`<8s` Seed · 4-Beat Guided Tour · `<4s` Reset)

1. **Seed in `<8s`:** Open **Apps → ZeroEnergy**, pick a Jira project, select **Hall 4 · AI Data Center**, and click **Seed example facility** (creates 4 real Jira RFC tickets, seeds 4 progressive SHA-256 replay frames `#1–#4`, and auto-wires `ze-proof-gate` when admin permissions allow).
2. **Click Through the 4-Beat Guided Incident Bar (or Click `R4` Directly):**
   - **`1. Test TB-1 Shortcut (Blocked)`** → shows the crimson 3-hop backfeed (`UPS-B → TB-1 → BA → P-201`) blocked by 3 shared locks.
   - **`2. Compare & Restore via QB`** → displays the **simultaneous dual overlay** (ghosted crimson `TB-1` blocked path + solid emerald `QB → BB → PDB → R4` restoration, flipping `R4` to `RESTORED · 1/2 FEEDS` with `0 Padlocks Violated`).
   - **`3. 4-Path Menger Proof & Bleed A4`** → opens `DC-102` (`P-201 · CDU Primary Glycol Pump`) with `P1..P4` Menger proof lanes auto-illuminated on the canvas; test **`Test Early 0.0 PSI (Physics Guard)`** on `A4`, **`Prefill Valid 0.0 Live-Dead-Live`** on `ME`, and **`Preview MOP Packet & Field Tag`**.
   - **`4. Repair SIMOPS & Audit MOP`** → previews the 0px-aligned SIMOPS schedule repair (`2 → 0` conflicts, `QA`/`TB-1` Lock Holdover envelopes) and prompts **Rovo Safety Officer** (or Claude Code via MCP) to red-team the flawed 6-step prose Vendor MOP (`MOP-H4-201-REV2`) on `DC-102`.
3. **Inspect Time-Travel Replay, Secondary Surfaces & Clean Reset (`<4s`):**
   - Scrub **`Ledger · 4 ▲`** on the bottom Time Rail across blocks `#1 → #4` to watch Bus A and Pump `P-201` lockouts replay on the schematic.
   - Check the **Executive KPI Dashboard Gadget**, **`Cmd+K` (`ZeroEnergy: Check SIMOPS & Verify Audit Chain`)** split-schematic modal, and real Jira ticket `DC-102 ↗` (try dragging unverified `DC-102` to *In Progress* to witness `ze-proof-gate` block it live!).
   - Open **`More → Reset Demo Site`** to delete `[ZeroEnergy Example]` issues (including ZeroEnergy's own ADF receipt comments) cleanly in `<4s`.

---

## Local Verification & Build Commands

```bash
# 1. Verify pinned Node LTS (.nvmrc -> 24.22.3) + @forge/cli
npm run forge:check

# 2. Full local verification gate:
#    ui:build + 157 backend tests + tsc --noEmit + @forge/manifest + @forge/bundler + real-Chrome ui:smoke
npm run app:ci
npm run app:verify

# 3. Production deploy & Runs on Atlassian verification
npm run app:lint
npm run app:deploy:prod
npm run app:eligibility:prod
```

See [`app/README.md`](app/README.md) for the app module architecture and [`DEVPOST.md`](DEVPOST.md) for the Codegeist 2026 submission narrative and 4:15 single-story video shot list.
