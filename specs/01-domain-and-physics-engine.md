# ZeroEnergy — Domain Model, Deterministic Physics Engine & Storage Spec

## 1. Core Modeling Principle: Port-Level Multi-Energy Graph (`Gobs` vs `Gproof`)

A node-only graph is physically invalid: a pump (`P-201`) carries 480V electrical power *and* pressurized glycol coolant simultaneously, so collapsing its edges onto one vertex would falsely propagate fluid pressure into an electrical bus.

ZeroEnergy models every equipment node as **typed carrier ports connected by explicit internal transfers**, and constructs **two distinct evaluation graphs** from every snapshot:
- **Observed Graph (`Gobs`):** Reported physical state using conservative handling of `UNKNOWN` devices (drives SCADA live flow telemetry).
- **Isolation Proof Graph (`Gproof`):** Credible transmission paths granting isolation credit **only** to approved, operable, lockable devices with verified lock claims (drives Min-Cut, Zero-Energy verification, and Backfeed blocks). For example, a healthy check valve blocks reverse flow in `Gobs`, but receives **zero isolation credit** in `Gproof` because check valves can leak in reverse.

### 1.1 Exact Physical Conduction Table (Zero False-Negative Guard)

| Device Kind | `OPEN` | `CLOSED` | `FAILED_OPEN` | `STUCK_CLOSED` | `UNKNOWN` |
|---|---|---|---|---|---|
| `BREAKER` / `DISCONNECT` | Blocks | Conducts | Physically open, faulted (no proof credit) | Conducts (ineligible) | Conducts |
| `TIE_BREAKER` | Blocks | Conducts both ways | Faulted (no proof credit) | Conducts both ways | Conducts both ways |
| `VALVE` / `BYPASS_VALVE` | **Conducts** | **Blocks** (if sound) | **Conducts** (uncuttable locally) | Blocks (faulted) | Conducts |
| `BLEED_VALVE` | Discharge route open | Discharge unavailable | Faulted discharge route | Discharge unavailable | No verified discharge |
| `CHECK_VALVE` | Forward only in `Gobs`; bidirectional credible leakage in `Gproof` | Same | Same | Same | Bidirectional credible leakage |

> **Critical Rule:** An `OPEN` electrical breaker interrupts energy; an `OPEN` process valve transmits energy. Every device explicitly declares `isolationPosition: 'OPEN' | 'CLOSED'`.

## 2. Frozen TypeScript Domain Contracts (`app/src/domain/zeroenergy/types.ts`)

```ts
export type Id = string;

export type NodeKind =
  | 'UTILITY_FEED' | 'GENERATOR' | 'UPS'
  | 'TRANSFORMER' | 'BUS' | 'BREAKER'
  | 'TIE_BREAKER' | 'DISCONNECT' | 'PDU'
  | 'RACK_LOAD' | 'CHILLER' | 'CDU' | 'PUMP'
  | 'VALVE' | 'CHECK_VALVE' | 'BYPASS_VALVE'
  | 'ACCUMULATOR' | 'BLEED_VALVE'
  | 'METER_POINT' | 'EQUIPMENT';

export type Carrier =
  | 'ELECTRICAL_480V'
  | 'ELECTRICAL_DC'
  | 'PRESSURIZED_GLYCOL'
  | 'PRESSURIZED_STEAM'
  | 'HYDROCARBON';

export type EdgeType = Carrier | 'STORED_RESIDUAL';

export type SwitchState =
  | 'OPEN' | 'CLOSED'
  | 'LOCKED_OPEN' | 'LOCKED_CLOSED'
  | 'FAILED_OPEN' | 'UNKNOWN';

export type Fault =
  | 'NONE' | 'STUCK_CLOSED' | 'STUCK_OPEN'
  | 'LEAKING' | 'REVERSE_LEAK' | 'UNVERIFIED';

export type Hazard =
  | 'HOT_WORK'
  | 'LIVE_ELECTRICAL'
  | 'PRESSURIZED_OPENING'
  | 'CONFINED_SPACE'
  | 'OVERHEAD_LIFT';

export interface Port {
  id: Id;
  carrier: Carrier;
}

export interface PortRef {
  nodeId: Id;
  portId: Id;
}

export interface Transfer {
  id: Id;
  from: Id; // local portId
  to: Id;   // local portId
  direction: 'FORWARD' | 'BOTH';
  kind: 'PASS' | 'SWITCH' | 'CONVERT' | 'CHECK';
}

export interface DeviceSpec {
  lockable: boolean;
  isolationPosition: 'OPEN' | 'CLOSED';
  approvedIsolationDevice: boolean;
  procedureId: Id;
}

export interface LayoutCoord {
  x: number;
  y: number;
}

export interface TopologyNode {
  id: Id;
  label: string;
  ratedLabel?: string; // e.g. "480V AC", "185 PSI"
  kind: NodeKind;
  zoneIds: Id[];
  ports: Port[];
  transfers: Transfer[];
  device?: DeviceSpec;
  sourcePorts: Id[];
  criticality: number; // collateral load weight
  layout: LayoutCoord;
}

export interface TopologyEdge {
  id: Id;
  from: PortRef;
  to: PortRef;
  type: EdgeType;
  carrier: Carrier;
  direction: 'FORWARD' | 'BOTH';
}

export interface Residual {
  id: Id;
  label: string;
  reservoir: PortRef;
  exposedPorts: PortRef[];
  bleedDeviceIds: Id[];
  meterIds: Id[];
  nominalReading: string; // e.g. "185.0"
  unit: 'V' | 'PSI';
  dischargeProcedureId: Id;
  reaccumulationPossible: boolean;
}

export interface Meter {
  id: Id;
  nodeId: Id;
  label: string;
  covers: PortRef[];
  unit: 'V' | 'PSI';
  precision: number;
  procedureId: Id;
  maximumAgeSeconds: number;
}

export interface Zone {
  id: Id;
  label: string;
  adjacentZoneIds: Id[];
  bounds: { x: number; y: number; width: number; height: number };
}

export interface Topology {
  schemaVersion: 1;
  id: Id;
  name: string;
  revision: number;
  verified: boolean;
  nodes: TopologyNode[];
  edges: TopologyEdge[];
  zones: Zone[];
  residuals: Residual[];
  meters: Meter[];
}

export interface DeviceObservation {
  deviceId: Id;
  position: SwitchState;
  fault: Fault;
  observedAt: string;
  observedBy: Id;
  revision: number;
}

export interface MeterEvidence {
  id: Id;
  meterId: Id;
  reading: string; // canonical decimal string, e.g. "0.0" — never rounded floats
  unit: 'V' | 'PSI';
  measuredAt: string;
  verifiedBy: Id;
  verifiedByName?: string;
  instrumentId: Id;
  procedureId: Id;
  isolationEpoch: number;
  topologyHash: string;
  validUntil: string;
}

export interface ResidualState {
  residualId: Id;
  energizedLatch: boolean;
  dischargeEpoch: number;
  lastBledAt?: string;
  lastBledBy?: Id;
}

export interface IsolationRequirement {
  deviceId: Id;
  requiredPosition: 'OPEN' | 'CLOSED';
  purpose: 'ISOLATE' | 'DISSIPATE';
}

export interface WorkScope {
  targetNodeId: Id;
  protectedPorts: PortRef[];
  mandatoryDeviceIds: Id[];
  requiredMeterIds: Id[];
  residualIds: Id[];
  zoneIds: Id[];
  hazards: Hazard[];
  procedureId: Id;
}

export type NormalPhase =
  | 'DRAFT'
  | 'ISOLATION_LOCKED'
  | 'ZERO_ENERGY_VERIFIED'
  | 'WORK_ACTIVE'
  | 'CLEARANCE_REQUESTED'
  | 'RESTORED';

export type HoldType = 'BACKFEED_BLOCKED' | 'UNKNOWN_UNVERIFIED';
export type PermitState = NormalPhase | HoldType;

export interface ScheduledWindow {
  durationMinutes: number;
  releaseMinute: number;   // UTC minutes from turnaround anchor
  deadlineMinute: number;
  proposedStart: number;
  fixedStart?: number;
  prerequisites: Id[];     // permitIds
}

export interface Permit {
  id: Id;
  jiraIssueId: string;
  issueKey: string;
  summary: string;
  isExample: boolean;
  phase: NormalPhase;
  holds: HoldType[];
  scope: WorkScope;
  schedule: ScheduledWindow;
  coordinatorId: Id;
  authorizedWorkerIds: Id[];
  isolationRequirements: IsolationRequirement[];
  topologyHash: string;
  isolationEpoch: number;
  revision: number;
}

export interface EquipmentLock {
  id: Id;
  deviceId: Id;
  securedPosition: 'OPEN' | 'CLOSED';
  boxId: Id;
  appliedBy: Id;
  appliedAt: string;
  removedAt?: string;
}

export interface PersonalLock {
  id: Id;
  serial: string;
  holderAccountId: Id;
  holderDisplayName: string;
  boxId: Id;
  appliedAt: string;
  removedAt?: string;
}

export interface ProtectionClaim {
  id: Id;
  permitId: Id;
  equipmentLockId: Id;
  personalLockId: Id;
  workerAccountId: Id;
  releasedAt?: string;
}

export interface GroupLockbox {
  id: Id;
  label: string;
  coordinatorId: Id;
  equipmentLockIds: Id[];
  personalLockIds: Id[];
}

export interface SiteSnapshot {
  siteId: Id;
  projectKey: string;
  isExample: boolean;
  revision: number;
  stamp: string;
  topologyHash: string;
  topology: Topology;
  observations: Record<Id, DeviceObservation>;
  residuals: Record<Id, ResidualState>;
  meters: Record<Id, MeterEvidence[]>;
  permits: Record<Id, Permit>;
  lockboxes: Record<Id, GroupLockbox>;
  equipmentLocks: Record<Id, EquipmentLock>;
  personalLocks: Record<Id, PersonalLock>;
  claims: Record<Id, ProtectionClaim>;
  turnaroundAnchorIso: string; // e.g. "2026-12-18T00:00:00Z"
}
```

## 3. Four Deterministic Algorithms

### Algorithm A — Multi-Energy Reachability, Residual Latch & Witness Solver (`reachability.ts`)
- Expands `Topology` into typed port graph $G=(V,E)$ in either `OBSERVED` (`Gobs`) or `PROOF` (`Gproof`) mode.
- **Residual Discharge Predicate:** Residual $r$ is discharged iff `routeVerified && bleedsOpen && freshZeroEvidence && correctEpoch && !rechargedByPrimarySource`. Closing an upstream valve NEVER clears a trapped accumulator; opening a bleed valve without fresh exact `"0.0"` meter evidence NEVER clears it either.
- **Monotone Fixed-Point Expansion:** Start with $S_0 = S_{\text{primary}} \cup \{r : \neg D_r\}$. Propagate reachability; any discharged residual reached by an active primary source re-latches energized and invalidates its epoch.
- **0–1 / Lexicographic Shortest Physical-Hop Witness Extraction:** Physical edges have weight `1`; internal transfers have weight `0`. Minimize `(physicalHops, totalArcs)` lexicographically with stable ID sorting so witness paths are 100% deterministic regardless of input array order and never loop on zero-cost cycles.
- Supports `SHORTEST`, `ALL_SHORTEST`, and `ALL_SIMPLE` (DFS with per-path visited set). Truncating witness lists for UI pagination NEVER suppresses blocking hazards.
- Projects port-level paths cleanly onto equipment IDs for SCADA SVG overlays (e.g. `UPS-B → TB-1 → BA → P-201`, exactly 3 physical hops).

### Algorithm B — Exact Minimum Isolating Cut-Set Solver (`isolation.ts`)
- **Candidate Universe $D$:** Strictly devices with `approvedIsolationDevice && lockable && fault === 'NONE' && position !== 'FAILED_OPEN'`. Excludes buses, sources, transformers, check valves, control switches, and failed/unknown devices (per OSHA `1910.147(b)`).
- **Exact Branch-and-Bound Reference Solver (with bitset memoization & optional Dinic lower-bound pruning):**
  - Lexicographically minimizes `(|C|, collateralLoadLoss(C), sumDistToTarget(C), sortedIds(C))`.
  - Separately reports `affectedLoadIds` (total loss of service) vs `lostRedundancyIds` (loss of 1 of 2 dual feeds on `R4`).
  - Charges multi-arc physical devices **once** per device.
  - Branches only on eligible isolators interrupting the current proof witness, proving global optimality (`optimalityProven: true`) or proven infeasibility (`CANNOT_ISOLATE`).
  - Distinguishes `OPTIMAL | CANNOT_ISOLATE | UNKNOWN_UNVERIFIED | SEARCH_INCOMPLETE` — never returns `OPTIMAL` or `CANNOT_ISOLATE` after hitting a search budget.

### Algorithm C — Counterfactual Switch Simulator & Safe Restoration Sequence Planner (`switching.ts`)
- `simulateSwitchAction(snapshot, actions, serviceGoal?)` operates on an immutable clone.
- Computes pre- vs post-action reachability ($\Delta^+$, $\Delta^-$, plus source-set additions on already-energized buses), recharged residuals, conflicting lock IDs, and every newly exposed permit with its exact witness path (`decision: 'BLOCKED' | 'NO_MODELED_CONFLICT' | 'UNKNOWN'`).
- **Safe Alternative Sequence Search:** When `serviceGoal` is provided (e.g., restore at least one electrical input to `R4`) and the requested switch (`Close TB-1`) is `BLOCKED`, BFS over unlocked, operable, authorized transitions searches for the shortest safe sequence preserving every active lock, permit isolation proof, and SIMOPS constraint at **every intermediate state**.
  - On Hall 4: `Close TB-1` → **`BLOCKED`** (`UPS-B → TB-1 → BA → P-201`, blocking `DC-101`, `DC-102`, `DC-103`) → Verified Safe Alternative: **`Keep TB-1 LOCKED_OPEN → Close QB`** (`UPS-B → QB → BB → PDB → R4.b`), restoring Rack 4 without exposing A-side permits!

### Algorithm D — Exact Spatial-Temporal SIMOPS Conflict & Schedule Repair (`simops.ts`)
- Uses safe integer UTC minutes and half-open intervals $I_i = [s_i, s_i + d_i)$; touching endpoints ($s_i + d_i = s_j$) do NOT overlap.
- Conservative symmetric hazard compatibility matrix (`S` = same zone conflict, `A` = same or adjacent zone conflict):
  - `HOT_WORK`, `LIVE_ELECTRICAL`, `PRESSURIZED_OPENING`, `CONFINED_SPACE`, `OVERHEAD_LIFT`: same-hazard in same zone = `S`; any distinct pair = `A` (`OVERHEAD_LIFT` = `A` across all).
- **Exact Disjunctive Precedence Branch-and-Bound Solver:**
  - Rejects prerequisite cycles and fixed-start contradictions cleanly (`INFEASIBLE`).
  - Branches on conflict orientations (`i before j` vs `j before i`), propagates DAG earliest/latest bounds, minimizes `(makespan, totalDisplacement, sortedStarts)` with explicit secondary integer displacement optimization.
  - Never reschedules already-started (`WORK_ACTIVE` / `fixedStart`) work.

## 4. Permit Lifecycle & Reference-Counted Group Lockbox (`permit.ts`, `lockbox.ts`)

- **Overlays over Normal Phases:** `phase` stays in `DRAFT → ISOLATION_LOCKED → ZERO_ENERGY_VERIFIED → WORK_ACTIVE → CLEARANCE_REQUESTED → RESTORED`; `holds` (`BACKFEED_BLOCKED`, `UNKNOWN_UNVERIFIED`) overlay without losing phase or lock obligations.
- **No Shortcut:** `ISOLATION_LOCKED → WORK_ACTIVE` is structurally forbidden; `ZERO_ENERGY_VERIFIED` requires zero primary paths in `Gproof`, all residuals discharged, and fresh canonical `"0.0"` meter evidence matching `isolationEpoch` and `topologyHash`.
- **Derived Reference Counting (Never Mutable Counters):** For any device $d$, $P_d$ = active permits requiring $d$, $H_d$ = distinct active `PersonalLock.id` protecting $d$, $\text{lockCount}(d) = |H_d|$. A physical worker's personal lock referenced across multiple tickets counts once while preserving all permit claims.
- **OSHA `1910.147(e)(3)` Release Guard:** A worker may release only *their own* personal lock (`holderAccountId === actorAccountId`). An `EquipmentLock` on device $d$ can be removed **only** when $|H_d| = 0 \land |P_d| = 0 \land \text{remainingScopesProtected}(d)$.

## 5. Two Mathematically Verified Reference Presets (`fixtures.ts`)

### Preset 1 (Default): `Hall 4 — AI Data Center Dual-Bus 480V & Liquid Cooling` (24 Nodes, 23 Physical Edges, 3 Zones, 4 Permits)
- **Zones:** `Z-SWGR` (480V Switchgear Hall, adjacent to `Z-COOL`), `Z-COOL` (Liquid Cooling Skid, adjacent to `Z-SWGR`, `Z-POD`), `Z-POD` (AI GPU Rack Pod 4, adjacent to `Z-COOL`).
- **Nodes (24):** `UA, UB` (`UTILITY_FEED`), `UPS-A, UPS-B` (`UPS`), `QA, QB` (`BREAKER`), `TB-1` (`TIE_BREAKER`), `BA, BB` (`BUS`), `PDA, PDB` (`PDU`), `R4` (`RACK_LOAD`), `P-201` (`PUMP`), `CH4` (`CHILLER`), `CDU4` (`CDU`), `VS, VR` (`VALVE`), `A4` (`ACCUMULATOR`, `185.0 PSI`), `BV4` (`BLEED_VALVE`), `DRAIN4` (`EQUIPMENT`), `MA, MD, ME, MG` (`METER_POINT`).
- **Initial State:** `QA=LOCKED_OPEN`, `TB-1=LOCKED_OPEN`, `QB=OPEN`, `VS=LOCKED_CLOSED`, `VR=LOCKED_CLOSED`, `BV4=CLOSED`, `A4` residual latched energized (`185.0 PSI`), `MA`/`MD` verified `0.0 V`, `ME`/`MG` pending.
- **4 Seeded Permits (Mapped to Real Jira Issues on 1-Click Seed):**
  1. `DC-101` (`Bus-A Cabinet Maintenance`, `BA`, `Z-SWGR`, `08:00–10:00` fixed, `WORK_ACTIVE`, worker: Alice Chen) — locks `QA`, `TB-1`.
  2. `DC-102` (`P-201 CDU Pump Seal Swap & Coolant Opening`, `P-201`, `Z-COOL`, `09:00–11:00` fixed, `ISOLATION_LOCKED`, worker: **current logged-in Jira user**) — locks `QA`, `TB-1`, `VS`, `VR`; awaits `BV4` bleed + `ME`/`MG` `0.0` verification.
  3. `DC-103` (`PDU-A Input Feeder Maintenance`, `PDA`, `Z-SWGR`, `08:00–10:00` fixed, `WORK_ACTIVE`, worker: Maya Patel) — locks `QA`, `TB-1`.
  4. `DC-104` (`Support Bracket Hot Work Adjacent to P-201`, `R4`, `Z-POD`, `09:30–10:30` proposed, `60m`, prereq `DC-103`, deadline `12:00`, `DRAFT`, `HOT_WORK`) — live dependency + SIMOPS conflict, uniquely repaired to **`11:00–12:00`**.
- **Verified Benchmarks:** Unique 4-device Min-Cut for `P-201` (`QA, TB-1, VS, VR` + bleed `BV4` + meters `ME, MG`); forced `TB-1` closure exposes `P-201, BA, PDA` via 3-hop witness `UPS-B → TB-1 → BA → P-201`; counterfactual `Close QB` safely feeds `R4.b`; fault `TB-1=STUCK_CLOSED` yields `CANNOT_ISOLATE`.

### Preset 2: `Process Unit 200 — Steam-Jacketed Hydrocarbon Pump Loop` (20 Nodes, 21 Physical Edges, 3 Zones, 3 Permits)
- **Zones:** `Z-MCC` (MCC Electrical Room, adjacent `Z-PROC`), `Z-PROC` (Hydrocarbon Pump Bay, adjacent `Z-MCC`, `Z-FAB`), `Z-FAB` (Adjacent Fabrication Bay, adjacent `Z-PROC`).
- **Nodes (20):** `U`, `Q1`, `D1`, `P1`, `S`, `H`, `VS`, `VSR`, `V0`, `VI`, `VO`, `CV` (`CHECK_VALVE`), `BY` (`BYPASS_VALVE`, `FAILED_OPEN`), `AH`, `AS` (`ACCUMULATOR`), `BH`, `BS` (`BLEED_VALVE`), `ME`, `MS`, `MH` (`METER_POINT`).
- **Verified Benchmarks:** With `BY=FAILED_OPEN`, `VI` is bypassed so distance-optimal 5-device Min-Cut selects `D1, VS, VSR, V0, VO` (beating `Q1` on proximity); omitting `VO` triggers conservative reverse witness `H.r → VO → CV → P1.ho`; fault `V0=FAILED_OPEN` yields `CANNOT_ISOLATE`.

## 6. CSV / JSON Topology Import-Export (`topology.ts`)

- **JSON:** Canonical `Topology` v1 document (`schemaVersion: 1`). Exports topology only — never injects forged evidence or physical locks.
- **CSV:** Single RFC 4180 UTF-8 file (`record,id,payload`) with allowed records `META | ZONE | NODE | EDGE | RESIDUAL | METER`, losslessly preserving port arrays and transfers.
- **Atomic Fail-Closed Validation:** Rejects unknown fields, duplicate IDs, bad ID regex (`^[A-Za-z][A-Za-z0-9_-]{0,63}$`), dangling port/zone/meter refs, mismatched carrier edges, nonreciprocal zone adjacency, lockable buses/sources, malformed CSV, or oversized partitions (`> 192 KiB`). Imported topologies start `verified: false` until explicitly reviewed, and topology edits against protected permits bump `revision` and trigger impact assessment.

## 7. Transactional Storage & Tamper-Evident Audit Ledger (`safetyStore.ts`, `auditLedger.ts`)

- **Storage Verdict (Unanimous Council):** **Partitioned `@forge/kvs` + Custom Entity Store conditional CAS transactions** (`@forge/kvs@2.1.5` already installed). Skip `@forge/sql` (avoids multi-statement transaction gaps, 25 DDL/min limits, and fresh-install DDL races).
- **Immutable Content-Addressed KVS Documents** (written with `FAIL_IF_EXISTS`, each capped `≤ 192 KiB` well below Forge's `240 KiB` raw limit):
  - `ze:site:{siteId}:top:{hash}`, `ze:site:{siteId}:chunk:{hash}`, `ze:site:{siteId}:manifest:{hash}`, `ze:site:{siteId}:proof:{hash}`
  - Fast O(1) lookup projections: `ze:sites` (site registry), `ze:issue-map:{jiraIssueId}` (`<10ms` trigger exit), `ze:jql-index` (Mode-B JQL shared-lock lookup).
- **Authoritative Custom Entities (`app.storage.entities`, frozen schema):**
  - `ze-head` (`key: {siteId}`): `stamp`, `revision`, `manifestHash`, `eventHash`, `topologyHash`, `projectKey`, `isExample`
  - `ze-event` (`key: {siteId}:{seq}`): `stamp`, `sequence`, `previousHash`, `eventHash`, `body`
  - `ze-command` (`key: {siteId}:{commandId}`): `stamp`, `requestHash`, `result`
  - `ze-outbox` (`key: {siteId}:{commandId}`): `stamp`, `status`, `payload`
- **Atomic CAS Commit Protocol:** Stage immutable partitions → single `kvs.transact()` conditionally checking `ze-head.stamp === expectedStamp` (`FilterConditions.equalTo`) + `notExists` on `ze-event` and `ze-command` → return `STALE_SNAPSHOT` on contention or cached receipt on idempotent retry.
- **SHA-256 Hash Chain:** `h_i = SHA256(canonicalJSON({ siteId, sequence, previousHash, actor, commandId, eventType, beforeManifestHash, afterManifestHash, topologyHash, evidenceHashes, timestamp }))` with genesis `0000...0000` (64 zeros). Verified identically via `node:crypto` on backend and `crypto.subtle` in Custom UI.

## 8. 48-Invariant Verification Catalog

`app/tests/` will enforce all 48 formal invariants using `node:test` + seeded deterministic fuzz generators + small-graph exhaustive oracles:
- **Invariants 1–14 (Graph & Physical Semantics):** Input-order invariance, monotonicity, `UNKNOWN` conservatism, electrical `OPEN` vs fluid `OPEN`, `Gobs` vs `Gproof` check-valve divergence, isolated rectifier/rack-input separation, cycle termination, oracle-matched 0–1 shortest witnesses.
- **Invariants 15–24 (Residuals & Exact Min-Cut):** Residual persistence across upstream isolation, bleed-without-meter blocking, epoch/topology freshness, recharge invalidation, brute-force subset optimality (`|D| ≤ 12`), single-charge multi-arc devices, failed-open bypass defeat, search-budget honesty.
- **Invariants 25–32 (Counterfactual & SIMOPS):** Pure non-mutation, intermediate-state guard preservation, source-addition detection, service-goal fulfillment, half-open touching intervals, brute-force small-horizon schedule optimality, cycle/fixed-window infeasibility.
- **Invariants 33–48 (Lockbox, CAS Concurrency, Ledger & Security):** Deduplicated multi-ticket personal lock counting, cross-permit release protection, worker-only personal unlock guard, CAS race rejection, idempotent command retries, crash-before-commit isolation, ledger tamper detection, stale-Jira projection refusal, and fail-closed `403` redaction.
