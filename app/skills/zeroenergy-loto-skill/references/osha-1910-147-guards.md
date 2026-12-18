# OSHA 29 CFR 1910.147 & 1910.333 Deterministic Guard Reference

Use this reference when explaining why ZeroEnergy blocks a permit transition, refuses lock removal, rejects a candidate isolation cut-set, or diverges between live observed telemetry (`Gobs`) and proof-level isolation (`Gproof`).

## 1. Exact Regulatory Guard Matrix

| OSHA Reference | Requirement | ZeroEnergy Deterministic Guard | Failure / Block Outcome |
|---|---|---|---|
| **1910.147(b)** | Approved energy-isolating device | Candidate cut-set universe `D` includes **only** devices with `approvedIsolationDevice === true && lockable === true && fault === 'NONE' && position !== 'FAILED_OPEN'`. Excludes buses, sources, transformers, check valves, control switches, and faulted/unknown devices. | Device excluded from `compute-safe-isolation`; if no valid cut exists, returns `CANNOT_ISOLATE`. |
| **1910.147(d)(3)** | Machine or equipment isolation | Every required isolating device in `permit.isolationRequirements` must be in its carrier-specific `isolationPosition` (`OPEN` for electrical breakers/disconnects; `CLOSED` for process valves) and prove zero primary source paths to `scope.protectedPorts` in `Gproof`. | `BACKFEED_BLOCKED` hold or `BLOCK` gate decision with exact `witnessPath`. |
| **1910.147(d)(4)** | Lockout device application | Each authorized worker affixes their own personal padlock (`PersonalLock`) backed by an active `EquipmentLock` and `ProtectionClaim` inside the `GroupLockbox`. | `ISOLATION_LOCKED` / `ZERO_ENERGY_VERIFIED` blocked until valid lock claims exist. |
| **1910.147(d)(5)** | Stored / residual energy dissipation | Trapped accumulators and stored-energy reservoirs (`Residual`) remain latched energized (`energizedLatch === true`) even after all upstream valves/breakers isolate. Discharge requires `routeVerified && bleedsOpen && freshZeroEvidence && correctEpoch && !rechargedByPrimarySource`. Re-exposure to a primary source immediately re-latches the residual and invalidates its epoch. | `ZERO_ENERGY_VERIFIED` blocked with `unresolvedResidualIds` (e.g., `A4` at `185.0 PSI` until `BV4` is vented and `MG` reads `"0.0"`). |
| **1910.147(d)(6)** | Verification of isolation | Requires fresh canonical exact decimal zero meter readings (e.g., `"0.0"` V / `"0.0"` PSI — never rounded floats) covering every `requiredMeterIds` point, matching the current `isolationEpoch`, current `topologyHash`, and `validUntil` freshness window. | Non-zero readings (e.g., `"12.4"` V) log `METER_LIVE_DETECTED` in the SHA-256 audit ledger and refuse verification. Missing/stale readings block `ZERO_ENERGY_VERIFIED`. |
| **1910.147(e)(3)** | Lock removal by applier only | A worker may release **only** their own personal padlock (`personalLock.holderAccountId === actorAccountId`). An `EquipmentLock` on device `d` can be removed **only** when `|H_d| === 0 && |P_d| === 0 && remainingScopesProtected(d)`. | Unauthorized unlock or premature equipment lock removal is hard-blocked (`GUARD_BLOCKED` / `REENERGIZE_REFUSED`). |
| **1910.147(f)(3)** | Group lockout/tagout | Reference counting is **derived** from active claims, never mutable counters: `lockCount(d) = |H_d|` (distinct active `PersonalLock.id` protecting device `d`). One worker referencing the same personal lock across two permits counts once while retaining both permit claims. | Releasing one permit's claim keeps device `d` locked and protected while any other permit or personal lock remains active. |
| **1910.147(f)(4)** | Shift or personnel change continuity | Continuity of lock protection requires incoming worker lock application before outgoing personal lock release so `|H_d|` never drops to `0` while active maintenance permits depend on device `d`. | Dropping the final personal lock while work remains active is blocked. |
| **1910.333** | Electrical safety-related work practices | Electrical maintenance permits (`ELECTRICAL_480V`, `ELECTRICAL_DC`) require physical live-dead-live voltage testing with a calibrated meter (`instrumentId`, `procedureId`) before physical contact, alongside process standards (`1910.119` PSM, `1910.146` permit-required confined space) where applicable. | ZeroEnergy records calibrated meter evidence and surfaces regulatory boundary notices; it never substitutes for physical test-before-touch. |

## 2. Electrical vs. Fluid Conduction Semantics (Zero False-Negative Rule)

Electrical breakers and process valves have **inverted** isolation positions: an `OPEN` breaker stops electricity, while an `OPEN` valve passes pressurized fluid.

| Device Kind | `OPEN` | `CLOSED` | `FAILED_OPEN` | `STUCK_CLOSED` | `UNKNOWN` |
|---|---|---|---|---|---|
| `BREAKER` / `DISCONNECT` | **Blocks** | Conducts | Physically open, faulted (**no `Gproof` credit**) | Conducts (ineligible for cut-set) | **Conducts** (fail-closed) |
| `TIE_BREAKER` | **Blocks** | Conducts both ways | Faulted (**no `Gproof` credit**) | Conducts both ways | **Conducts both ways** |
| `VALVE` / `BYPASS_VALVE` | **Conducts** | **Blocks** (if fault-free) | **Conducts** (bypasses local parallel valves) | Blocks (faulted; ineligible) | **Conducts** (fail-closed) |
| `BLEED_VALVE` | Discharge route open | Discharge closed | Faulted discharge (no verified bleed) | Discharge unavailable | No verified discharge |
| `CHECK_VALVE` | Forward only in `Gobs`; **bidirectional credible leakage in `Gproof`** | Same | Same | Same | Bidirectional credible leakage |

## 3. Observed Graph (`Gobs`) vs. Isolation Proof Graph (`Gproof`)

| Dimension | `Gobs` (Observed State Graph) | `Gproof` (Isolation Proof Graph) |
|---|---|---|
| **Primary Purpose** | Live SCADA telemetry visualization & expected normal energy flow. | Min-Cut isolation planning, Zero-Energy permit gates, and Counterfactual Backfeed blocking. |
| **Check Valves (`CHECK_VALVE`)** | Blocks reverse flow when nominal. | **Zero isolation credit** — modeled as bidirectional credible leakage (check valves can leak in reverse). |
| **Unlocked Open Breaker / Closed Valve** | Appears de-energized if reported open/closed. | **No proof credit** unless locked in `isolationPosition` with valid `EquipmentLock` + active `PersonalLock` claims. |
| **Faulted Devices (`FAILED_OPEN`, `LEAKING`, `UNVERIFIED`)** | Reflects reported position conservatively. | **Zero isolation credit** — treated as conducting credible energy paths. |
| **Unknown State (`UNKNOWN`)** | Conservative (conducts). | Conservative (**conducts**; triggers `UNKNOWN_UNVERIFIED` fail-closed state). |
| **Unverified Topology (`topology.verified === false`)** | Renders schematic for engineering review. | Blocks `ZERO_ENERGY_VERIFIED` / `WORK_ACTIVE` transitions until topology review is verified. |

## 4. Permit Lifecycle & Hold Overlays

- **Normal Phases:** `DRAFT -> ISOLATION_LOCKED -> ZERO_ENERGY_VERIFIED -> WORK_ACTIVE -> CLEARANCE_REQUESTED -> RESTORED`.
- **Forbidden Shortcut:** `ISOLATION_LOCKED -> WORK_ACTIVE` is **structurally forbidden**. Every permit must pass through `ZERO_ENERGY_VERIFIED` first.
- **Hold Overlays (`BACKFEED_BLOCKED`, `UNKNOWN_UNVERIFIED`):** Overlays sit on top of `phase` without erasing the underlying phase or releasing existing lock obligations.

## 5. Honest Digital-Twin Boundary

Always communicate this boundary clearly when advising operators:
- ZeroEnergy is a **digital-twin decision-support, planning, and tamper-evident evidence-recording system** running inside Atlassian Jira Forge.
- It **never** remotely actuates physical breakers or valves, **never** removes physical personal padlocks, and **never** certifies physical zero energy without field verification by qualified authorized personnel.
- The SHA-256 hash-chained audit ledger (`ze-event`) provides **tamper-evident** integrity within Forge hosted storage (detecting alteration, deletion, insertion, or reordering), not external cryptographic non-repudiation.
