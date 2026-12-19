# ZeroEnergy — Codegeist 2026 Devpost Submission Copy

> **Project Name:** ZeroEnergy
>
> **Tagline:** AI Data Center RFC & Vendor MOP blast-radius verifier, one-line electrical/cooling proof engine, Menger isolation certificates, Group Lockbox & SIMOPS scheduler — 100% native on Atlassian Forge.
>
> **Main Track:** **Apps for Specialized Industries** ($15,000 Grand Prize)
>
> **Nominated Bonus Category:** **Best App with Atlassian MCP** ($1,500 — 11 deterministic physics & OSHA 1910.147 & 1910.269 isolation-verification tools over `rovo:mcp` OAuth 2.1, co-shipping **Rovo Safety Officer** + **Jira Automation**)
>
> **External Sharing Install Link:** `[External Sharing Install Link]` (`https://developer.atlassian.com/console/install/3cb16b03-18e1-4c7d-b278-2c47a0098622?signature=...`)
>
> **4:15 Demo Video:** `[4:15 Demo Video YouTube URL]`
>
> **Live Forge App ID:** `3cb16b03-18e1-4c7d-b278-2c47a0098622`
>
> **External MCP Endpoint (`rovo:mcp`):** `https://mcp.atlassian.com/forge/3cb16b03-18e1-4c7d-b278-2c47a0098622`
>
> **Trust Profile:** **Runs on Atlassian** eligible · Zero external egress · 7 single-product Jira OAuth scopes · $0 runtime cost

---

## Inspiration

Every modern **AI Data Center** coordinates `480 V` switchgear, `185 PSI` liquid-cooling skids, and vendor maintenance windows through **Jira / JSM Change (RFC) tickets and CAB approvals**.

Here is the problem: **Jira RFCs and Vendor Methods of Procedure (MOPs) are flat prose — facility energy is a cyclic, multi-carrier graph.**

In **Hall 4 AI Data Center**, AI GPU Rack `R4` suffers a `0/2` feeds blackout while three concurrent maintenance RFCs (`DC-101`, `DC-102`, `DC-103`) hold personal padlocks on `480 V` Bus A and `185 PSI` Coolant Pump `P-201`. A vendor submits a 6-step prose MOP proposing to close tie breaker `TB-1` to restore power and crack bleed valve `BV4`. Neither a flat Jira board nor a general-purpose LLM can compute from prose alone that closing `TB-1` backfeeds `480 V` along `UPS-B → TB-1 → BA → P-201` straight into three locked maintenance crews — whereas closing reserve breaker `QB` restores `R4` (`UPS-B → QB → BB → PDB → R4`) with **zero padlocks violated**.

We built **ZeroEnergy** so Jira itself hosts a plain-English, formal **one-line electrical & cooling proof engine** — where **External MCP clients (`Claude Code`, `Cursor`)**, **Rovo Safety Officer**, and **Jira Automation** extract messy prose Vendor MOPs and delegate every safety calculation to deterministic graph solvers.

---

## What it does

ZeroEnergy embeds 6 deterministic multi-carrier physics solvers, a derived Group Lockbox ledger, a 1-click auto-wired `jira:workflowValidator`, and a bespoke one-line drawing studio across **7 Jira surfaces**, **3 native JQL functions**, **11 External MCP & Rovo tools**, and **9 Jira Automation actions**:

1. **Self-Explanatory One-Line Drawing Studio (`<15s` Clarity + Simultaneous Dual-Overlay Proofs):**
   - **Plain-English Equipment Backplates & Crisis Badges:** Every symbol carries concise plain-English roles (`Tie Breaker TB-1`, `Coolant Pump P-201`, `AI GPU Rack R4`, `Glycol Tank A4`) on crisp translucent `<rect>` backplates, high-contrast crisis indicators (`R4 · BLACKOUT · 0/2 FEEDS`, `A4 · 185.0 PSI TRAPPED`), readable zone headers down to `450 px` Rovo side-by-side width, and subtle directional carrier flow pulses.
   - **4-Beat Guided Incident Bar & `R4` Restore CTA:** Clicking blacked-out `R4` (or walking the 4-beat bar) tests the vendor's `TB-1` shortcut (`BLOCKED`, 3-hop witness), then clicks **`Compare QB route`** to display **both** the ghosted crimson `TB-1` blocked path and the solid emerald `QB → BB → PDB → R4` restoration simultaneously (`SAFE RESTORATION PROVEN · CLOSE QB · 0 Padlocks Violated`).
   - **Auto-Visible Browser-Verified Menger Proof Lanes (`P1..P4`):** Opening `DC-102` immediately illuminates 4 device-disjoint electro-fluidic proof lanes on the schematic, independently verified in the browser via Web Crypto SHA-256, alongside `k=2` Double-Block-and-Bleed (DBB) checks, physics-checked pressure-decay guards (`EVIDENCE_IMPLAUSIBLE`), 1-click meter presets, and offline **Pre-Window MOP Isolation & Verification Packet** (`.html` + field Danger Tag `.svg`) exports.

2. **11 Deterministic Tools Over Atlassian Remote MCP (`rovo:mcp`) + Rovo Vendor MOP Red-Teamer:**
   - External AI agents (`Claude Code`, `Cursor`) and **Rovo Safety Officer** connect to `https://mcp.atlassian.com/forge/3cb16b03-18e1-4c7d-b278-2c47a0098622` to invoke 11 deterministic tools — led by **`list-sites`** and **`audit-proposed-mop-sequence`**, which parses unstructured prose Vendor MOP steps (`MOP-H4-201-REV2` seeded on `DC-102`), flags multi-hop backfeed and open-bleed blowout violations at exact step indices, synthesizes the safe `QB` alternative, and stages a `topologyHash`-pinned remediation draft (`stage-isolation-remediation`) into Studio's human sign-off tray.
   - Includes an in-Studio **3-Minute MCP Verification Console** (top-bar **`MCP`** button) with the exact `admin.atlassian.com` toggle path, 1-click `asUser()` consent priming, copy-ready configs, and an interactive **Live MCP Tool Payload Tester**.

3. **1-Click Auto-Wired Jira Workflow Enforcement & Native Secondary Surfaces:**
   - **Auto-Wired `ze-proof-gate` (`jira:workflowValidator`):** Seeding a company-managed project wires `ze-proof-gate` onto *In Progress* transitions in 1 click (`new Date(gate.validUntilMs) <= new Date()` with pre-formatted `gate.validUntilIso`, zero `.getTime()` or `.toISOString()` sandbox calls), blocking premature ticket execution until `"0.0"` isolation proof is verified and posting deterministic **ADF Evidence Receipt** comments.
   - **Executive KPI Dashboard Gadget & Split-Schematic `Cmd+K` Modals:** 4-tile KPI rollup + SVG facility readiness bars on Jira Dashboards, plus 2-column `Cmd+K` modals pairing a live compact schematic with `Backfeed`, `SIMOPS`, and browser-verified **`Audit Chain`** tabs.
   - **Multi-Industry Generality:** Ships **Hall 4 AI Data Center** alongside **Process Unit 200** (failed-open hydrocarbon bypass + check-valve divergence) and **Substation 500** (`800 V DC → 480 V AC → 13.8 kV` step-up backfeed under OSHA `1910.269`, visible air disconnect `DS-13K`, and `PLC-ESTOP` control-relay rejection), plus a live CSV/JSON topology editor.

> **Engineering Boundary:** ZeroEnergy is a pre-window digital-twin verification and tamper-evident evidence-recording system. It never remotely actuates physical switchgear or valves and never replaces field verification by qualified personnel.

---

## How we built it

- **100% Native Atlassian Forge (`nodejs24.x` `arm64`, `Runs on Atlassian` Eligible):** Zero external egress, zero external servers, zero paid `@forge/llm` or Forge Containers, and 7 single-product Jira OAuth scopes (avoiding multi-product external MCP OAuth consent loops).
- **Pure TypeScript 6-Solver Engine (`app/src/domain/zeroenergy/`):** Port-level `Gobs`/`Gproof` reachability across 5 energy carriers, branch-and-bound Min-Cut + `k=2` DBB, Edmonds-Karp Menger proof certificates, counterfactual switching & MOP sequence auditing, disjunctive SIMOPS repair with Lock Holdover envelopes, N-1 SPOF analysis, and intermediate-proof runbooks — backed by **157 automated backend/domain/security tests** (`~2.3s`).
- **Optimistic CAS Custom Entities & 4-Frame Time-Travel Replay (`app/src/storage/safetyStore.ts`):** 4 Custom Entities (`ze-head`, `ze-event`, `ze-command`, `ze-outbox`) + content-addressed KVS snapshots (`ze:site:{id}:manifest:{hash}`) with ring-buffered command history, KVS garbage collection, receipt-safe `<4s` demo teardown, and lazy `<2s` `getBootstrap()`.
- **Bespoke Zero-Inline-Style Custom UI (`app/static/zeroenergy-ui/`):** React 19 + Vite 6 bundle serving all 7 Jira surfaces with `0` inline `style={{}}`, `0` `<style>` tags, `0` CDN assets, `0` emojis, `<meta name="darkreader-lock" />`, Dark/Light token parity (`≥5.5:1` contrast), and real-Chrome Playwright verification (`ui-smoke.spec.mjs`) enforcing `≥4 px` conductor clearance, `≥6 px` label clearance, and `0 px` SIMOPS ruler alignment across `1680 px → 390 px`.

---

## Challenges we ran into

1. **Turning an Engineer's Schematic Into a `<15s` Story Without Compromising Geometric Clearances:** Adding plain-English roles, `<rect>` backplates, crisis badges, and simultaneous dual red+emerald comparison traces across 66 equipment IDs × 8 viewport widths (`1680 px` down to `390 px` and `760 px` Rovo side-by-side split) required a multi-tier conductor-aware label placer (`drawingLabels.ts`) verified pixel-by-pixel in real Chrome.
2. **Genuine LLM + Formal Solver Synergy for Vendor MOPs:** Instead of asking an LLM to guess electrical safety or merely echo buttons, we seeded realistic prose Vendor MOPs (`MOP-H4-201-REV2`) so Rovo and Claude Code (`rovo:mcp`) perform unstructured prose-to-sequence extraction while `audit-proposed-mop-sequence` runs deterministic multi-step counterfactual physics checks.
3. **Auto-Wiring Jira Workflow Validators & Receipt-Safe Cleanup:** Jira Cloud's workflow validator APIs and expression sandbox (`new Date(ms) <= new Date()` with projected `validUntilIso`, zero `.getTime()` or `.toISOString()` method calls) require exact schema handling and graceful non-admin fallbacks, while demo cleanup had to recognize ZeroEnergy's own ADF receipt comments so `<4s` `Reset Demo Site` leaves zero orphaned tickets.

---

## Accomplishments that we're proud of

- **Mathematical Proof Carried Into the Browser:** Independent client-side Web Crypto verification of both Menger `k`-disjoint-path isolation certificates (`P1..P4`) and the 4-frame SHA-256 audit ledger chain.
- **11 Shared Tools Across External MCP, Rovo & Jira Automation:** External developer agents (`Claude Code`, `Cursor`) gain real physical graph-reasoning capabilities they literally cannot compute natively, testable in 3 minutes via the built-in MCP Verification Console.
- **157 Backend/Security Tests + Real-Chrome Pixel-Clearance Suite:** Zero overlaps (`>4.5 px` conductor gap, `>7.3 px` label gap, `0 px` SIMOPS Gantt drift), zero console errors, zero external requests, and full `403` word-boundary redaction with zero restricted-ticket existence oracles.

---

## What we learned

- **Pair LLM unstructured extraction with fail-closed deterministic verifiers.** Letting Rovo and Claude parse messy vendor procedures while Forge proves every intermediate graph state delivers both genuine AI utility and uncompromising engineering rigor.
- **Design directly for the `~800 px` Jira + Rovo side-by-side viewport.** Keeping plain-English zone headers, backplate labels, and Menger lanes legible when Jira's left nav and Rovo's right drawer are both open transforms the live judge experience.

---

## What's next

- **Read-Only BMS / DCIM / EPMS Telemetry Connectors:** Optional Modbus / BACnet / SNMP feeds updating `Gobs` while keeping `Gproof` human-verified.
- **Automated Single-Line & P&ID Netlist Import:** DEXPI and CAD netlist ingestion into ZeroEnergy's JSON/CSV topology schema.
- **Multi-Hall Campus Change Windows:** Cross-hall power/cooling redundancy rollups for hyperscale AI campus turnarounds.

---

## Built With

`atlassian-forge` · `rovo-mcp` · `model-context-protocol` · `rovo` · `jira` · `jira-automation` · `jql` · `typescript` · `react` · `vite` · `svg` · `web-crypto-api` · `nodejs`

---

## 4:15 Single-Story Demo Video Shot List (Hall 4 AI Data Center Hero Arc)

Target runtime: **4:10 – 4:15** (focused single-story arc on live Jira Cloud + Claude Code `rovo:mcp`, zero cognitive overload).

| Timecode | Beat | Exact On-Screen Footage & Proof Points |
|---|---|---|
| **0:00 – 0:30** | **The Hall 4 Crisis & `<8s` Gated Seed** | Open Jira Cloud → **Apps → ZeroEnergy**. State the incident in one sentence: *"AI GPU Rack R4 is dark; 3 maintenance RFCs hold padlocks on Bus A and Coolant Pump P-201, and a vendor MOP proposes closing Tie Breaker TB-1."* Click **Seed example facility** (`<8s` creation of 4 Jira RFCs, auto-wired `ze-proof-gate`, plain-English schematic with crimson `R4 · BLACKOUT · 0/2 FEEDS` & amber `A4 · 185.0 PSI TRAPPED`). |
| **0:30 – 1:15** | **Beat 1 & 2: `R4` Click → Blocked `TB-1` vs Simultaneous Safe `QB` Restore** | Click `R4` → **Find Safe Power Restoration Route**. Watch the 3-hop crimson backfeed (`UPS-B → TB-1 → BA → P-201`) block `TB-1` across 3 locked RFCs. Click **Compare QB route** (Beat 2): show the **simultaneous dual overlay** — ghosted crimson `TB-1` hazard above + solid emerald `QB → BB → PDB → R4` restoration below (`SAFE RESTORATION PROVEN · CLOSE QB · R4 Restored · 0 Padlocks Violated`). |
| **1:15 – 2:10** | **Beat 3: Auto-Visible Menger Proof (`P1..P4`), Physics Guard & Live `ze-proof-gate`** | Click Beat 3 (`DC-102 · P-201 · CDU Primary Glycol Pump`). Point out `P1..P4` Menger proof lanes auto-lit on the drawing (`verified in browser`). Click `DC-102 ↗` to open the real Jira ticket: try dragging `DC-102` to *In Progress* and watch **`ze-proof-gate` block it live**! In `jira:issuePanel`, click **Test Early 0.0 PSI (Physics Guard)** (`EVIDENCE_IMPLAUSIBLE` logged!), wait for bleed completion, click **Prefill Valid 0.0 Live-Dead-Live** → confirm zero energy → drag `DC-102` to *In Progress* (**allowed!**) + show ADF receipt comment & **Pre-Window MOP Packet** print preview. |
| **2:10 – 3:10** | **Beat 4: Vendor MOP Red-Teaming via Rovo + External Claude Code (`rovo:mcp`)** | Click Beat 4 (**Repair SIMOPS & Audit MOP**) showing `2 → 0` SIMOPS repair + `QA`/`TB-1` Lock Holdover bars. Open **Ask Rovo** side-by-side (`~800 px` split — plain-English labels stay crystal clear!) to audit the prose Vendor MOP (`MOP-H4-201-REV2`) on `DC-102`. Cut to **Claude Code** connected over `https://mcp.atlassian.com/forge/3cb16b03-18e1-4c7d-b278-2c47a0098622` calling `list-sites` → `audit-proposed-mop-sequence` → `stage-isolation-remediation`, watching the staged safe `QB` draft appear live in Jira Studio! |
| **3:10 – 3:50** | **4-Frame Time-Travel Replay, KPI Gadget, `Cmd+K` Audit Chain & 20s Generality** | Scrub **`Ledger · 4 ▲`** (`#1 → #4`) watching historical lockouts replay on the schematic. Flash the **4-tile Executive KPI Dashboard Gadget**, **`Cmd+K` Split-Schematic + Audit Chain** modal, and a 15-second switch to **Substation 500** (`800 V DC → 480 V AC → 13.8 kV` step-up backfeed + `PLC-ESTOP` `Control only` rejection). |
| **3:50 – 4:15** | **3-Min MCP Console, `Runs on Atlassian` & `<4s` Clean Reset** | Flash the top-bar **`MCP`** button (Live Tool Tester + **Runs on Atlassian**, 0 external egress, 7 single-product Jira OAuth scopes). Click **`More → Reset Demo Site`** (`<4s` clean teardown, 0 orphaned tickets). |
