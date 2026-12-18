# ZeroEnergy — Product Overview, Track Strategy & Guardrails

## 1. Thesis & Differentiation

**ZeroEnergy** is a native Jira Forge **Digital-Twin Energy-Isolation (LOTO / OSHA 29 CFR 1910.147), Multi-Hop Backfeed Graph Solver, Reference-Counted Group Lockbox & SIMOPS Turnaround Safety Engine**.

When critical facilities — AI data centers (480V dual-bus switchgear + pressurized liquid cooling) or industrial process plants (high-pressure steam/hydrocarbon pumps) — run concurrent maintenance in Jira, maintenance tickets are flat text. Flat tickets cannot see:
- **Multi-hop electrical backfeed** across tie-breakers, standby UPS/generators, or dual-winding transformers.
- **Trapped residual energy** in pressurized coolant accumulators or steam/hydrocarbon pockets that remain lethal *after* upstream valves and breakers are closed.
- **Multi-craft Group Lockbox contention** where two maintenance tickets share an upstream isolator and one crew finishes early while another crew is still exposed.
- **Spatial-temporal SIMOPS collisions** where hot work or energized testing overlaps open pressurized line work in the same or adjacent facility bay.

ZeroEnergy turns Jira into an interactive SCADA-grade schematic and deterministic safety verification engine — running 100% inside Atlassian Forge with zero external servers, zero external egress, and zero paid LLM compute.

## 2. Codegeist 2026 Track & Bonus Alignment

| Dimension | Decision | Rationale |
|---|---|---|
| **Main Track** | **Apps for Specialized Industries** ($15,000 Grand Prize) | 0.0% overlap across audited 1,055 Codegeist 2026 repos / 843 manifests (industrial LOTO / energy-isolation graph solving is completely uncontested). |
| **Primary Bonus Nomination** | **Best Agents** ($1,500) | `rovo:agent` (`ZeroEnergy Safety Officer`) + `rovo:skill` (`zeroenergy-loto-skill` + references) backed by 6 deterministic graph/lockbox/SIMOPS actions — never hallucinates safety math. |
| **Co-Shipped Platform Bonus Surface** | **Best MCP Servers & Skills** + **Jira Automation** | Exposes the exact same 6 shared deterministic actions via `rovo:mcp` (OAuth 2.1, compliant `app.rovo` Jan 5 metadata, companion `SKILL.md`) and 4 gate/solver actions via `automation:actionProvider`. |
| **Explicitly Omitted** | Marketplace Bonus, Teamwork Graph Bonus, Confluence multi-app, `jira:workflowValidator`, `@forge/llm`, Forge Containers, `rovo:agentConnector` | Keeps 1-click External Sharing judge install clean, avoids Teamwork Graph live demo-site bugs, prevents company-managed-only transition lockouts, and guarantees `Runs on Atlassian` eligibility. |

## 3. Honest Regulatory & Platform Framing

ZeroEnergy enforces strict domain honesty in every UI banner, Rovo response, and audit export:
1. **Digital-Twin Decision-Support & Evidence-Recording Boundary:** ZeroEnergy plans isolation cut-sets, simulates multi-hop backfeed paths, and records personal LOTO padlock and calibrated meter evidence. It **does not** remotely actuate physical switchgear or independently certify physical zero energy. Under **OSHA 29 CFR 1910.147(d)(4)(i)**, each authorized worker must physically affix their own personal lockout device, and electrical work must also comply with **29 CFR 1910.333** (with process line openings governed by **1910.119** / **1910.146** as applicable).
2. **Constructed Reference Blueprints:** Built-in presets (Hall 4 AI Data Center modeled after public OCP Advanced Cooling Facility & 2N electrical concepts; Process Unit 200 industrial loop) are realistic constructed engineering fixtures, not certified site drawings. Users can edit topologies live, import/export CSV/JSON netlists, and bind any existing Jira issue.
3. **Tamper-Evident Audit Ledger:** The SHA-256 hash-chained ledger detects altered, deleted, inserted, or reordered history within Forge hosted storage; it is described accurately as **tamper-evident** rather than cryptographic external non-repudiation.
4. **Cost & Residency Profile:** Zero external infrastructure, zero external egress, zero paid `@forge/llm` or Forge Containers — designed to operate within Atlassian Forge free-tier allowances and verified against `forge eligibility` for **Runs on Atlassian** on both `development` and `production`.

## 4. Live Atlassian Assets & Repository Hygiene

- **Repository:** `/Users/arshdeepsingh/Developer/codegeist` (`origin` → `https://github.com/Arshgill01/codegeist.git`).
- **Clean Cutover:** Before Wave 0 scaffolding, tag current `master` (`2d803a4`) as `archive/rollforward-v3.2.0` and register a **fresh Forge App ID (`ZeroEnergy`)** in Developer Space `Codegeist 2026` (`45a5128e-46dc-47ce-a114-b3193639cc4c`) to guarantee clean Rovo/MCP caches, fresh custom entity storage, and zero legacy keys.
- **Verification Demo Site:** `https://one-atlas-xgjj.atlassian.net` (Rovo-enabled enterprise demo site, plus clean-site External Sharing install gate before final submission).

## 5. Modular Spec Map

1. [01-domain-and-physics-engine.md](/Users/arshdeepsingh/Developer/codegeist/specs/01-domain-and-physics-engine.md) — Frozen TypeScript contracts, port-level multi-energy graph model (`Gobs` vs `Gproof`), 4 deterministic algorithms (Reachability/Witnesses, Exact Min-Cut, Counterfactual Switching + Safe Restoration, Exact SIMOPS Repair), Permit/Group Lockbox state machine, Preset 1 & 2 full topologies, CSV/JSON import/export, and 48-invariant test catalog.
2. [02-forge-platform-and-actions.md](/Users/arshdeepsingh/Developer/codegeist/specs/02-forge-platform-and-actions.md) — Exact `manifest.yml`, Custom Entity CAS + Immutable KVS partition storage layout, minimal 6 OAuth scopes, 6 shared Rovo/MCP/Automation actions, 3 JQL functions, `jira:entityProperty`, `<10ms` fast-exit `avi:jira:updated:issue` trigger, and `rovo:skill` + external MCP skill layout.
3. [03-scada-ui-and-native-surfaces.md](/Users/arshdeepsingh/Developer/codegeist/specs/03-scada-ui-and-native-surfaces.md) — Native Atlassian Light/Dark `--ds-*` token system, 14 IEEE/ISA SVG equipment symbols, dual-stroke flow/backfeed mechanics, all 7 routed Jira Custom UI surfaces, `<8s` seed / `<6s` cleanup onboarding, and 4:30 judge demo storyboard.
4. [04-swarm-build-and-qa-plan.md](/Users/arshdeepsingh/Developer/codegeist/specs/04-swarm-build-and-qa-plan.md) — Exact repository file tree, Wave 0 → Wave 1 (4 disjoint parallel swarm workers) → Wave 2 hardening, and 8 mandatory QA verification gates (G1–G8).
