# OSHA 29 CFR 1910.147 & 1910.333 Deterministic Guard Reference

Use this reference when explaining why ZeroEnergy blocks a permit transition, refuses lock removal, rejects a candidate isolation cut-set, or diverges between live observed telemetry (`Gobs`) and proof-level isolation (`Gproof`).

## 1. Exact Regulatory Guard Matrix

| OSHA Reference | Requirement | ZeroEnergy Deterministic Guard | Failure / Block Outcome |
|---|---|---|---|
| **1910.147(b)** | Approved energy-isolating device | Candidate cut-set universe `D` includes **only** devices with `approvedIsolationDevice === true && lockable === true && fault === 'NONE' && position !== 'FAILED_OPEN'`. Excludes buses, sources, transformers, check valves, control switches (e.g., `PLC-ESTOP` on `microgrid-500`), and faulted/unknown devices. | Device excluded from `compute-safe-isolation` and `generate-switching-runbook`; if no valid cut exists, returns `CANNOT_ISOLATE`. |
| **1910.147(d)(3)** | Machine or equipment isolation | Every required isolating device in `permit.isolationRequirements` must be in its carrier-specific `isolationPosition` (`OPEN` for electrical breakers/disconnects; `CLOSED` for process valves) and prove zero primary source paths to `scope.protectedPorts` in `Gproof`. | `BACKFEED_BLOCKED` hold or `BLOCK` gate decision with exact `witnessPath`. |
| **1910.147(d)(4)** | Lockout device application | Each authorized worker affixes their own personal padlock (`PersonalLock`) backed by an active `EquipmentLock` and `ProtectionClaim` inside the `GroupLockbox`. | `ISOLATION_LOCKED` / `ZERO_ENERGY_VERIFIED` blocked until valid lock claims exist. |
| **1910.147(d)(5)** | Stored / residual energy dissipation & Bleed-Under-Pressure guard | Trapped accumulators and DC-link capacitor banks (`Residual`) remain latched energized (`energizedLatch === true`) after upstream isolation. **Bleed-Under-Pressure guard:** opening a bleed/grounding switch (`BV4`, `BS`, `BH`, `GND-DC`) is **hard-blocked (`GUARD_BLOCKED`)** if any primary source still reaches its reservoir in `Gproof` or `Gobs`. Discharge requires `routeVerified && bleedsOpen && freshZeroEvidence && correctEpoch && !rechargedByPrimarySource`. | Premature bleed open throws `GUARD_BLOCKED`. Unbled residuals block `ZERO_ENERGY_VERIFIED` (`A4` at `185.0 PSI`, `CAP-DC` at `800.0 V`) until vented/grounded and metered `"0.0"`. |
| **1910.147(d)(6)** | Verification of isolation & NFPA 70E `120.5(7)` Live-Dead-Live | Requires fresh canonical exact decimal zero meter readings (e.g., `"0.0"` V / `"0.0"` PSI — never rounded floats) covering every `requiredMeterIds` point, matching `isolationEpoch`, `topologyHash`, and `validUntil`. Electrical meters support 3-point **Live-Dead-Live** (`liveDeadLiveCheck`: pre-test known-live → target dead → post-test known-live) attestation recorded in the audit ledger. | Non-zero readings (e.g., `"12.4"` V) log `METER_LIVE_DETECTED` in the SHA-256 audit ledger and refuse verification. Missing/stale readings block `ZERO_ENERGY_VERIFIED`. |
| **1910.147(e)(3)** | Lock removal by applier only & statutory absent-worker exception | Normally a worker may release **only** their own personal padlock (`personalLock.holderAccountId === actorAccountId`). Under the statutory **1910.147(e)(3) Absent-Worker Exception** (`emergencyRemoveLock`), a supervisor may remove an absent worker's lock **ONLY** when: (0) permit is **NOT `WORK_ACTIVE`**, (i) `verifiedOffSite === true`, (ii) non-empty `contactAttemptLog` & named `witnessName`, and (iii) `returnToWorkNotificationHold === true`. Permanently records `removedReason: 'EMERGENCY_E3'`, `EmergencyLockRemovalRecord`, and `EMERGENCY_LOCK_REMOVAL_E3` audit block. | Unauthorized unlock, `WORK_ACTIVE` E3 attempt, or missing statutory gate is hard-blocked (`GUARD_BLOCKED`). |
| **1910.147(f)(3)** | Group lockout/tagout | Reference counting is **derived** from active claims, never mutable counters: `lockCount(d) = |H_d|` (distinct active `PersonalLock.id` protecting device `d`). One worker referencing the same personal lock across two permits counts once while retaining both permit claims. | Releasing one permit's claim keeps device `d` locked and protected while any other permit or personal lock remains active. |
| **1910.147(f)(4)** | Atomic zero-gap shift handover | `performShiftHandover` executes an atomic single-CAS **`N → N+1 → N`** swap: creates the incoming authorized worker's `PersonalLock` and `ProtectionClaim`s **BEFORE** marking the outgoing worker's claims released (`removedReason: 'SHIFT_HANDOVER'`), proving `|H_d|` never reaches `0` even during `WORK_ACTIVE`, appending `ShiftHandoverRecord` and `SHIFT_HANDOVER_COMPLETED`. | Same-user handover, non-holder handover, or dropping the final lock during `WORK_ACTIVE` is hard-blocked (`GUARD_BLOCKED`). |
| **1910.333 / NFPA 70E** | Electrical safety-related work practices & ordered switching | Electrical permits (`ELECTRICAL_480V`, `ELECTRICAL_DC`) require calibrated Live-Dead-Live testing (`instrumentId`, `procedureId`, `liveDeadLiveCheck`) and safe switching order (`generate-switching-runbook`: isolate sources before bleed/grounding; verify zero locks and close bleeds before re-pressurization/re-energization). | ZeroEnergy proves every intermediate switching step via `Gobs`/`Gproof` and never substitutes for physical test-before-touch. |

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

## 4. Permit Lifecycle, Hold Overlays & Topology Re-Baseline

- **Normal Phases:** `DRAFT -> ISOLATION_LOCKED -> ZERO_ENERGY_VERIFIED -> WORK_ACTIVE -> CLEARANCE_REQUESTED -> RESTORED`.
- **Forbidden Shortcut:** `ISOLATION_LOCKED -> WORK_ACTIVE` is **structurally forbidden**. Every permit must pass through `ZERO_ENERGY_VERIFIED` first.
- **Hold Overlays (`BACKFEED_BLOCKED`, `UNKNOWN_UNVERIFIED`):** Overlays sit on top of `phase` without erasing the underlying phase or releasing existing lock obligations.
- **Layout-Safe Coordinates vs. Structural Re-Baseline:** Visual drag-to-arrange edits (`saveNodeLayout` → `LAYOUT_UPDATED`) exclude `node.layout`/`zone.bounds` from `topologyHash`, keeping active `ZERO_ENERGY_VERIFIED` permits intact. Structural topology edits bump `topologyHash` and require verification + audited `reverifyPermitsForTopology` (`TOPOLOGY_REBASELINED`), which preserves unaffected permits while bumping `isolationEpoch` on permits whose cut-set or exposed residuals changed.
- **Canonical `jira:issueContext` 5-Tier Lozenge Precedence:**
  1. `BACKFEED_BLOCKED` / `backfeedCount > 0` → `BACKFEED HAZARD` (`removed`)
  2. `zeroEnergyVerified && lockCount >= 2` → `SHARED LOCK (N)` (`new`)
  3. `zeroEnergyVerified` → `ZERO ENERGY ✓` (`success`)
  4. `UNKNOWN_UNVERIFIED` / unverified topology / `ISOLATION_LOCKED` awaiting bleed or `0.0` verification → `UNVERIFIED` (`moved`)
  5. Default (`DRAFT`, `CLEARANCE_REQUESTED`, or missing isolation locks) → `ISOLATING` (`inprogress`)

## 5. Honest Digital-Twin Boundary

Always communicate this boundary clearly when advising operators:
- ZeroEnergy is a **digital-twin decision-support, planning, and tamper-evident evidence-recording system** running inside Atlassian Jira Forge.
- It **never** remotely actuates physical breakers or valves, **never** removes physical personal padlocks, and **never** certifies physical zero energy without field verification by qualified authorized personnel.
- The SHA-256 hash-chained audit ledger (`ze-event`) and content-addressed Time-Travel Replay snapshots (`loadSnapshotByManifestHash`) provide **tamper-evident** integrity within Forge hosted storage (detecting alteration, deletion, insertion, or reordering), not external cryptographic non-repudiation. Redacted audit blocks carry `redacted: true` so client-side Web Crypto verifiers distinguish authorized `403` redaction from storage tampering.
