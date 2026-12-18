# ZeroEnergy — SCADA Visual System, Multi-Surface UI & 4:30 Demo Spec

## 1. Native Atlassian Light + Dark Theme System (`styles.css` & `main.tsx`)

- **First-Paint Theme Activation:** `main.tsx` awaits `view.theme.enable()` from `@forge/bridge` (with `150ms` fallback for standalone Vite/Playwright smoke tests) before rendering React. Atlassian sets `html[data-color-mode="light" | "dark"]` and resolves `--ds-*` tokens dynamically.
- **Strict CSP Hygiene:** Zero runtime `<style>` injection, zero inline color style blobs, zero external CDN fonts/icons. All SCADA states map via CSS data attributes (`data-energy`, `data-selected`, `data-locked`) + bundled `--ds-*` → `--ze-*` token layers.
- **Semantic SCADA Palette (Triple-Redundant: Hue + Stroke/Geometry + Monospace Pill):**
  - **Live Electrical (`480V` / `DC`):** `--ds-chart-orange-bold` (Amber/Orange) + animated `10 8` dash flow.
  - **Pressurized Fluid (`Glycol` / `Steam` / `Hydrocarbon`):** `--ds-chart-teal-bold` (Industrial Cyan/Teal) + animated `10 8` dash flow.
  - **De-Energized / Open Path:** `--ds-border-bold` (Slate) + static `4 6` dashes (visual stillness = dead line).
  - **Trapped Residual Energy (`Accumulator`):** `--ds-background-warning-bold` / `--ds-chart-yellow-bold` (Warning Gold) + breathing opacity pulse with zero directional drift (visibly trapped).
  - **Multi-Hop Backfeed Hazard (Witness Path):** `--ds-background-danger-bold` / `--ds-chart-red-bold` (Crimson) + `10px` pulsing halo + `3.5px` directional wave + numbered crimson hop medallions (`①`, `②`, `③`).
  - **Verified Zero-Energy (`Locked + Bled + 0.0 Metered`):** `--ds-background-success-bold` / `--ds-chart-green-bold` (Emerald) + double-ring verified perimeter.
  - **Rovo Safety Officer Accent:** `--ds-background-discovery` / `--ds-text-discovery` (Atlassian Discovery Purple).
- **Accessibility & Reduced Motion:** `@media (prefers-reduced-motion: reduce)` + explicit header `Motion: Auto / Reduced` toggle freezes dash animations into static directional chevrons (`▸▸`) and crisp `3px` high-contrast borders.

## 2. Standard IEEE 315 / ISA-5.1 SVG Iconography (`scadaSymbols.tsx`)

Every schematic node renders inside a unified `64×64` local coordinate frame (`viewBox="-32 -32 64 64"`, `stroke-width="2"`, `N/S/E/W` port anchors) with a bottom monospace equipment nameplate (`font-variant-numeric: tabular-nums`, e.g., `TB-1 · 480V`):

1. `UTILITY_FEED` — Dual horizontal busbars + incoming feeder arrow + `3~` + earth ground.
2. `GENERATOR` — Stator ring + prime-mover lug + `G~` glyph.
3. `UPS` — Split AC/DC chamfered chassis (`~ / =` + battery plates), displaying live inverter output badge even if upstream opens.
4. `TRANSFORMER` — Opposing 3-loop inductor windings across dual core bars.
5. `BREAKER` / `DISCONNECT` — Fixed terminal contacts + arc chute + hinged contact blade (`0°` solid bridge when `CLOSED`; visibly swung open `-32°` showing unmistakable air-gap when `OPEN` / `LOCKED_OPEN`).
6. `TIE_BREAKER` — Horizontal draw-out bus-tie assembly with interlock chevrons (`« »`) + hinged bridge between Bus A and Bus B.
7. `BUS` / `PDU` / `RACK_LOAD` — Thick multi-tap busbar, dual-domain PDU housing, and split `A | B` dual-feed AI GPU rack chassis (independently lighting Feed A vs Feed B!).
8. `CHILLER` / `CDU` / `PUMP` — Heat-exchanger fins, split facility/tech CDU coils, and centrifugal volute pump with impeller & tangential discharge.
9. `VALVE` / `BYPASS_VALVE` — Opposed ISA bowtie triangles + T-handwheel (`CLOSED` shows hollow bowties + bold perpendicular shutoff bar; `FAILED_OPEN` stamps crimson fault chevron).
10. `CHECK_VALVE` — Triangle + vertical seat bar + check ball + directional arrow (`Gproof` warns reverse leakage!).
11. `BLEED_VALVE` — Angled T-branch mini-bowtie venting into atmospheric drain sump; pulses gold while connected accumulator is trapped, turns emerald `VENTED ✓` once bled.
12. `ACCUMULATOR` — Domed vertical pressure capsule with dynamic inner level fill (`185 PSI` → `0.0 PSI`) and gold breathing halo while residual latch is energized.
13. `METER_POINT` — Circular test probe gauge + tabular readout pill (`480.0 V`, `185.0 PSI`, `0.0 V ✓`).
14. `PADLOCK_HASP` & `ZONE_BOUNDARY` — Top-right lockbox badge (`🔒3` with hover popover listing permits & holders) + CAD dashed zone enclosure with fiducial crosshairs (`+`) and `45°` crimson hazard hatch on SIMOPS collision.

## 3. Seven Routed Native Jira Surfaces (`App.tsx` Entry Router)

One Vite + React bundle (`app/static/zeroenergy-ui/`) switches cleanly on `context.extension.type` and `context.extension.entryPoint`:

### Surfaces 1 & 2: `jira:globalPage` & `jira:projectPage` (`ZeroEnergy Command Studio`)
- `jira:projectPage` auto-scopes to `context.extension.project.key`; `jira:globalPage` provides a facility/project switcher across all site facilities.
- **Persistent Header:** Facility selector, **`🧪 What-If Simulator`** toggle (`W`), **`✦ Ask Rovo Safety Officer`** (`R`), **`Practice Data / Seed / Cleanup`** menu, `Motion` toggle, and honest regulatory boundary badge (*Digital-Twin ePTW & Group Lockbox Coordinator — OSHA 29 CFR 1910.147 / 1910.333*).
- **Live KPI Strip:** `Zero-Energy Ready (X/Y)`, `Active Group Padlocks`, `Trapped Residuals`, `SIMOPS Collisions`, and `SHA-256 Chain Status`.
- **5 Studio Modes (`Shortcuts 1–5`):**
  1. **Schematic & Isolation Studio (`1`):** Pan/zoom SVG canvas (`F` fit, `+/-` zoom, `Esc` reset) + `380px` Equipment & Lockbox Inspector Drawer:
     - **`Compute Min-Cut Isolation` (`M`):** Draws emerald dashed isolation hull, stamps `[L1..L4]` isolator callouts, `[B1]` bleed valve callout, `[M1..M2]` meter callouts, and collateral vs redundancy impact.
     - **`What-If Switch Simulator` (`W`):** Striped counterfactual banner (*"SIMULATION ONLY — Live Jira untouched"*). Clicking **`Simulate Closing TB-1`** (with optional service goal **`Restore Rack R4`**) animates the 3-hop crimson backfeed wave (`UPS-B ①→ TB-1 ②→ BA ③→ P-201`), lists blocking permits (`DC-101`, `DC-102`, `DC-103`), AND renders the verified **Safe Alternative Card (`Keep TB-1 open → Close QB` → emerald preview path `UPS-B → QB → BB → PDB → R4.b`)**!
     - **Group Lockbox & Meter Controls:** Shows every permit & holder on the selected device; lets the logged-in user affix/release *only their own* personal lock, toggle bleed valve `BV4`, submit exact canonical `"0.0"` meter readings (rejecting non-zero inputs like `12.4` with `METER_LIVE_DETECTED` ledger warning!), and hand off directly via `rovo.open(...)`.
     - **Staged Rovo Drafts Tray:** Displays any remediation staged by Rovo/MCP (`stage-isolation-remediation`) with explicit human Review / Dismiss / Apply controls.
  2. **Topology Editor & CSV/JSON Netlist (`2`):** Interactive visual node/edge/zone editor (add any of the 20 node kinds, connect typed carrier ports, inject `STUCK_CLOSED` / `FAILED_OPEN` faults for live testing, edit properties) + **CSV / JSON Netlist Importer & Exporter** with atomic validation preview, `verified: false` review banner, and clean download.
  3. **SIMOPS Turnaround Timeline (`3`):** Hourly Zone Gantt (`08:00–16:00`) grouping `Z-SWGR`, `Z-COOL`, `Z-POD` with pulsing crimson collision bands (`DC-104` hot work colliding with `DC-102` pressurized opening + `DC-103` prerequisite). Clicking **`⚡ Optimize Conflict-Free Schedule`** previews Before/After ghost bars (`09:30–10:30` → `11:00–12:00`, `Collisions: 2 → 0 ✓`) + **`Commit Optimized Windows to Jira`**.
  4. **Permits & Bind Existing Jira Issues (`4`):** Table of bound permits + **`+ Bind Existing Jira Ticket`** modal (debounced search via `/rest/api/3/issue/picker` + `/rest/api/3/search/jql` using `asUser()`, immediately writing `com.zeroenergy.permit`!) + 1-click **Native JQL Chips** (`issue in zeroEnergyBackfeedHazard()`, `issue in zeroEnergyUnverifiedIsolation()`, `issue in zeroEnergySharingLock("TB-1")`, `zeLockCount >= 2`) opening Jira Issue Navigator via `router.open('/issues/?jql=...')`.
  5. **Tamper-Evident SHA-256 Audit Ledger (`5`):** Displays every committed command event (`PADLOCK_AFFIXED`, `PADLOCK_RELEASED`, `BLEED_VENTED`, `METER_VERIFIED`, `METER_LIVE_DETECTED`, `REENERGIZE_REFUSED`, `SIMOPS_OPTIMIZED`, `TOPOLOGY_UPDATED`), **`Verify SHA-256 Chain Integrity`** button (independent client-side `crypto.subtle` re-hashing matching backend `node:crypto`), and client-side JSON/CSV audit export.

### Surface 3: `jira:issuePanel` (`ZeroEnergy Isolation & Lockbox`)
- Inline focused 2-hop isolation mini-schematic (`180px` SVG centered on the issue's target equipment + min-cut isolators + bleed/meter nodes) paired with personal padlock toggle, bleed/meter verification, inline `Simulate Re-Energize`, `✦ Ask Rovo`, and `Open Studio ↗` (`router.navigate`).
- On unbound issues: compact single-row `44px` quick-bind bar (`Bind this issue to equipment node`).

### Surface 4: `jira:issueContext` (`ZeroEnergy Permit` Sidebar Lozenge)
- Hidden cleanly on all non-permit Jira tickets via `displayConditions.entityPropertyExists` (`com.zeroenergy.permit`).
- Dynamic lozenge states via `dynamicProperties`:
  - `ZERO ENERGY ✓` (`success` / Green)
  - `BACKFEED HAZARD` (`removed` / Red)
  - `SHARED LOCK (N)` (`new` / Purple)
  - `UNVERIFIED` (`moved` / Amber)
  - `ISOLATING` (`inprogress` / Blue)
- Expanded quick card shows target equipment, lock count, zero-energy meter verification, latest ledger hash, and `Open Studio ↗` / `✦ Ask Rovo`.

### Surface 5: `jira:dashboardGadget` (`ZeroEnergy Turnaround Readiness`)
- **View Mode:** `110×110` SVG Readiness Gauge, 3 KPI tiles (`Active Padlocks`, `Backfeed / SIMOPS Alerts`, `Verified Audit Blocks`), live highest-priority alert pill, and `Open Command Studio →`. Subscribes to `JIRA_DASHBOARD_GADGET_REFRESH`.
- **Edit Mode:** Facility selector (`All Facilities` or specific site) persisted via `view.submit(...)`.

### Surface 6: `jira:command` (`Cmd+K` / `Ctrl+K` Quick Modals)
- `ze-cmd-studio` → Opens `ZeroEnergy` full Studio page.
- `ze-cmd-backfeed` → Large modal running instant What-If Switch & Backfeed Simulator (`TB-1` / `QB`) from anywhere in Jira.
- `ze-cmd-simops` → Large modal showing live SIMOPS collision status & 1-click SHA-256 Audit Chain verification.

### Surface 7: `automation:actionProvider` Config Form
- Compact ADS-styled configuration panel allowing Jira Automation rule authors to pick `siteId`, `equipmentId`, `deviceId`, `desiredPosition`, `issueKey` (`{{issue.key}}`), and preview the exact smart values returned (`{{zeroenergyGate.gateDecision}}`, `{{zeroenergySimulation.witnessPath}}`, etc.).

## 4. Onboarding, Seed/Cleanup Budgets & Edge States

- **Empty State Launch Card:** Reuses parallel wave-of-4 `discoverCompatibleProjects()` (compatible with both team-managed and company-managed projects) + 3 Blueprint Cards:
  1. **Preset 1 (Default):** `Hall 4 — AI Data Center Dual-Bus 480V & Liquid Cooling` (4 real Jira permits).
  2. **Preset 2:** `Process Unit 200 — Steam-Jacketed Hydrocarbon Pump Loop` (3 real Jira permits).
  3. **Custom Netlist / Blank Canvas:** Creates 0 example tickets; opens Mode 2 immediately.
- **Performance Budgets (Zero 25s Forge Timeout):**
  - **1-Click Seed (`< 6s` target, `< 8s` ceiling):** Parallel `Promise.all` of 4 `POST /rest/api/3/issue` calls embedding `properties: [{ key: 'com.zeroenergy.permit', value: ... }]` directly in the create payload + single atomic CAS site initialization.
  - **1-Click Cleanup (`< 4s` target, `< 6s` ceiling):** Parallel wave deletion of unmodified `[ZeroEnergy Example]` issues; user-bound or modified tickets are **never deleted** (only unbound by deleting `com.zeroenergy.permit`).
- **Zero `<a target="_blank">` in Custom UI:** Every ticket/page/JQL jump uses `@forge/bridge` `router.open` / `router.navigate`.
- **Resilient States:** Token skeletons (`--ds-skeleton`), graceful `NEEDS_AUTHENTICATION_ERR` retry banner, `rovo.isEnabled()` deterministic inline fallback, `HTTP 429` `Retry-After` countdown toast, and fail-closed `ISSUE UNAVAILABLE (404/403)` badge.

## 5. Exact 4:30 Minute Judge Demo Storyboard

| Time | Surface & Visual Action | Core Takeaway |
|---|---|---|
| **0:00–0:15** | **Dark Mode** Hall 4 Studio → click **`Simulate Closing TB-1`** → 3-hop crimson backfeed wave (`UPS-B ①→ TB-1 ②→ BA ③→ P-201`) + **`REFUSED: 3 BLOCKING PERMITS (🔒3)`** + quick 3s flash of **Light Mode** CAD sheet and back. | 15s mute-test hook + native Light/Dark `--ds-*` polish. |
| **0:15–0:45** | Fresh onboarding → pick project → **`Seed Hall 4 (4 Live Jira Permits)`** completes in ~5s → KPI strip populates live. | Zero-friction `<8s` judge experience on team- & company-managed Jira. |
| **0:45–1:30** | Click **`P-201`** → **`Compute Min-Cut Isolation`** (`QA, TB-1, VS, VR` + `BV4` + `ME/MG`) → try `0.0` verify early (blocked by `185 PSI` on `A4`) → click **`Vent Bleed Valve BV4`** → record `0.0 V` & `0.0 PSI` → `P-201` turns **Verified Zero-Energy Emerald**. | Real port-level physics: electrical vs fluid semantics + trapped residual energy (`1910.147(d)(5)-(6)`). |
| **1:30–2:15** | Open real Jira ticket `DC-102` via `router.open` → show `jira:issueContext` purple **`SHARED LOCK (3)`** lozenge (and unrelated ticket with zero clutter) → inline `jira:issuePanel` mini-schematic → release own personal padlock (`🔒3 → 🔒2`) → click `Simulate Re-Energize` → **STILL HARD-BLOCKED** by Alice (`DC-101`) & Maya (`DC-103`). | Multi-surface Jira native UX + OSHA `1910.147(f)(3)` Group Lockbox contention. |
| **2:15–3:05** | Back in Studio → What-If `Close TB-1` with goal `Restore R4` → **BLOCKED** + click **`✦ Ask Rovo Safety Officer`** (`rovo.open`) → live Rovo invokes deterministic actions, cites 3-hop witness, and recommends verified **`Keep TB-1 open → Close QB`** feeding `R4.b` → flash Automation `evaluate-permit-gate` rule + external `rovo:mcp` tool parity. | Best Agents + `rovo:mcp` + Automation over one shared zero-hallucination engine. |
| **3:05–3:40** | Tab **`3. SIMOPS Timeline`** → pulsing crimson collision on `DC-104` hot work (`09:30–10:30`) → click **`⚡ Optimize Conflict-Free Schedule`** → uniquely shifts to `11:00–12:00` (`Collisions: 2 → 0 ✓`) → **`Commit to Jira`**. | Exact disjunctive precedence SIMOPS solver with immediate operational ROI. |
| **3:40–4:10** | Tab **`2. Topology Editor`** → inject `TB-1 = STUCK_CLOSED` (watch instant `CANNOT_ISOLATE`) or import CSV/JSON netlist → Tab **`4. Permits`** → bind an existing Jira ticket → click **`Open in Jira JQL ↗`** running `issue in zeroEnergySharingLock("TB-1")` live. | Anti-slop proof: live topology mutability + native Forge JQL functions. |
| **4:10–4:30** | Tab **`5. Audit Ledger`** → click **`Verify SHA-256 Chain`** (all blocks sweep green `HASH VALID ✓`) → press `Cmd+K` (`jira:command`) → cut to **`jira:dashboardGadget`** (`Turnaround Readiness`) → crisp closing tagline. | Full 7-surface Jira platform footprint + tamper-evident regulated auditability. |
