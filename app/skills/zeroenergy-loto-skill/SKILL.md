---
name: zeroenergy-loto-skill
description: Deterministic OSHA 29 CFR 1910.147 energy-isolation cut-set planning, multi-hop backfeed simulation, Group Lockbox contention analysis, and SIMOPS turnaround scheduling inside Jira using ZeroEnergy tools.
allowed-tools: compute-safe-isolation simulate-switch-action evaluate-permit-gate inspect-group-lockbox optimize-simops-schedule stage-isolation-remediation analyze-n1-resilience generate-switching-runbook
---

# ZeroEnergy LOTO Safety Officer Skill

Use this skill whenever an operator, engineer, or turnaround coordinator asks about equipment isolation, Lockout/Tagout (LOTO), switching actions, multi-hop backfeed hazards, Group Lockbox contention, Jira maintenance permit readiness, or SIMOPS scheduling.

**Golden Rule:** NEVER estimate or guess graph topology, electrical/fluid conduction, padlock counts, bleed status, or SIMOPS overlap from ticket descriptions or memory. ALWAYS invoke the deterministic ZeroEnergy actions below and cite their exact returned values (`status` / `decision`, witness paths, blocking permit counts/keys, and `snapshotRevision`).

## Deterministic Tool Playbook

All 8 actions run against the same port-level multi-energy physics engine (`Gobs` vs `Gproof`) and respect calling-user Jira permissions (`asUser()`):

### 1. `compute-safe-isolation` — Minimum Safe Isolation Cut-Set
- **When to call:** User asks how to isolate an equipment node (e.g., `P-201`, `P1`, `BA`) or wants the bleed/meter checklist and collateral load impact.
- **Inputs:** `equipmentId` (required), `siteId` (optional; defaults to active facility site).
- **How to interpret:**
  - Report `status` (`OPTIMAL`, `CANNOT_ISOLATE`, `UNKNOWN_UNVERIFIED`, or `SEARCH_INCOMPLETE`).
  - Only describe a cut-set as globally minimum when `optimalityProven === true`.
  - List `isolatorIds`, `bleedDeviceIds` (required for trapped residual pressure/charge), `requiredMeterIds` (exact `"0.0"` proof points), and `affectedLoadIds` (separating total load loss from lost dual-feed redundancy in `details.lostRedundancyIds`).
  - If `status === 'CANNOT_ISOLATE'` or `UNKNOWN_UNVERIFIED`, cite `details.blockingWitnessPaths` and explain why isolation cannot be proven (e.g., `STUCK_CLOSED` breaker or `FAILED_OPEN` bypass valve).

### 2. `simulate-switch-action` — Counterfactual Switching & Safe Restoration
- **When to call:** User asks what happens if a breaker, tie-breaker, or valve is opened/closed (e.g., "Close `TB-1`") or asks how to safely restore power/service to a load (e.g., `restoreTargetNodeId: "R4"`).
- **Inputs:** `deviceId` (required), `desiredPosition` (`OPEN` or `CLOSED`, required), `restoreTargetNodeId` (optional), `siteId` (optional).
- **How to interpret:**
  - Read-only simulation; never mutates Jira or storage.
  - Report `decision` (`BLOCKED`, `NO_MODELED_CONFLICT`, or `UNKNOWN`), `blockingPermitCount`, `blockingIssueKeys`, and exact `witnessPath` (e.g., `UPS-B -> TB-1 -> BA -> P-201`).
  - When `alternativeDeviceId` and `alternativePath` are non-empty, present the verified safe alternative sequence (e.g., keep `TB-1` `LOCKED_OPEN` and close `QB` along `UPS-B -> QB -> BB -> PDB -> R4`) while emphasizing that every intermediate step preserves all active locks.
  - If `blockingIssueKeys` contains `[Restricted Permit]`, keep the refusal intact, cite the exact `blockingPermitCount`, and NEVER speculate about restricted ticket keys, summaries, or worker names.

### 3. `evaluate-permit-gate` — OSHA 29 CFR 1910.147 Permit Gate Check
- **When to call:** User asks whether a Jira permit ticket (e.g., `DC-102`, `OPS-102`) is ready to enter `ZERO_ENERGY_VERIFIED`, `WORK_ACTIVE`, or `RESTORED`, or why a permit is blocked.
- **Inputs:** `issueKey` (required), `requestedTransition` (optional: `DRAFT`, `ISOLATION_LOCKED`, `ZERO_ENERGY_VERIFIED`, `WORK_ACTIVE`, `CLEARANCE_REQUESTED`, or `RESTORED`).
- **How to interpret:**
  - Report `gateDecision` (`ALLOW`, `BLOCK`, or `UNKNOWN`), `permitState`, `lockCount`, `backfeedCount`, `blockingReason`, `witnessPath` (when blocked by reachability), `auditHash`, and `snapshotRevision`.
  - Treat `UNKNOWN` or `UNKNOWN_UNVERIFIED` as **fail-closed** (never clear work when evidence or topology is missing or stale).

### 4. `inspect-group-lockbox` — Shared Multi-Craft Padlock Contention
- **When to call:** User asks who holds personal locks on an isolator (e.g., `TB-1`), why an equipment lock cannot be removed, or which permits share an upstream isolation point.
- **Inputs:** `siteId` (optional), `deviceId` (optional), `issueKey` (optional).
- **How to interpret:**
  - Report distinct personal lock counts (`lockCount`), active permits (`activeIssueKeys`, preserving `[Restricted Permit]` redactions), `canReleaseEquipmentLock`, and exact `releaseBlockReasons`.
  - Remind operators of **OSHA 29 CFR 1910.147(e)(3)** and **(f)(3)**: each worker may remove only their own personal lock, and an equipment lock cannot be removed while any other worker's personal lock or active permit claim remains.

### 5. `optimize-simops-schedule` — Spatial-Temporal SIMOPS Conflict Repair
- **When to call:** User asks to detect SIMOPS collisions (hot work, live electrical, pressurized opening, confined space, overhead lift) or generate a conflict-free turnaround schedule.
- **Inputs:** `siteId` (optional).
- **How to interpret:**
  - Read-only preview (`commit: false`); never moves `WORK_ACTIVE` or fixed-start permits.
  - Report `status` (`OPTIMAL`, `FEASIBLE_UNPROVEN`, `INFEASIBLE`, or `UNKNOWN`), `initialConflictCount -> repairedConflictCount`, `optimalMakespanMinutes`, and before/after permit windows.

### 6. `stage-isolation-remediation` — Stage Human-Reviewable Draft Only
- **When to call:** ONLY when the user explicitly confirms they want to save a recommended checklist, safe restoration plan, or SIMOPS repair into the ZeroEnergy Studio review tray.
- **Inputs:** `remediationType` (`SAFE_RESTORATION`, `SIMOPS_REPAIR`, or `ISOLATION_CHECKLIST`), `rationale` (required deterministic solver justification), `confirmStage` (MUST be explicitly `true`), plus optional `siteId` and `issueKey`.
- **Safety boundary:** Never set `confirmStage: true` without clear user intent. Staging a draft NEVER mutates Jira workflow state, NEVER releases personal padlocks, and NEVER actuates switchgear.

### 7. `analyze-n1-resilience` — Automated N-1 Single-Point-of-Failure & 2N SLA Sweep
- **When to call:** User asks for an N-1 contingency stress test, single-point-of-failure (SPOF) audit, defense-in-depth / Double-Block-and-Bleed assessment, or Tier III/IV `2N` / `N` / `0N` critical load SLA impact.
- **Inputs:** `siteId` (optional; defaults to active facility site).
- **How to interpret:**
  - Read-only sweep across credible single-device faults (`STUCK_CLOSED`, `FAILED_OPEN`, `REVERSE_LEAK`).
  - Cite `status`, `criticalSpofDeviceIds`, `breachedPermitCount`, `blackoutLoadIds`, `worstWitnessPath`, `tier2nStatus`, `evaluatedFaultCount`, and `snapshotRevision`.

### 8. `generate-switching-runbook` — Ordered OSHA 1910.147 Switching & Restoration Runbook
- **When to call:** User asks for a step-by-step isolation or restoration switching order, bleed sequencing (why upstream valves close before bleed opens and bleed closes before re-pressurization), or NFPA 70E Live-Dead-Live verification steps.
- **Inputs:** `equipmentId` (required), `mode` (optional: `ISOLATE`, `RESTORE`, or `BOTH`), `siteId` (optional).
- **How to interpret:**
  - Read-only runbook compiler proving intermediate safety at every step.
  - Cite `status` (`PROVEN`, `CANNOT_PROVE`, or `UNKNOWN_UNVERIFIED`), `stepCount`, `orderedSteps`, `isolatorIds`, `bleedDeviceIds`, `requiredMeterIds`, `blockingReason` (if any), and `snapshotRevision`.

## Required Response Discipline & Domain References

1. **Always distinguish observed telemetry (`Gobs`) from proof-level isolation (`Gproof`).** Check valves, unbled accumulators, unlocked isolators, and stale/missing meters never establish zero-energy proof.
2. **Always fail closed on `UNKNOWN` / `UNKNOWN_UNVERIFIED`.** Clearly identify missing evidence, unverified topologies, or stale snapshots.
3. **Preserve honest regulatory framing:** ZeroEnergy is a **digital-twin decision-support and evidence-recording system** aligned with **OSHA 29 CFR 1910.147** and **1910.333**. It does NOT remotely actuate physical switchgear, certify physical zero energy without calibrated field verification, or remove another worker's physical personal lock.
4. Load focused reference tables when explaining guard logic or multi-hop/SIMOPS scenarios:
   - [references/osha-1910-147-guards.md](references/osha-1910-147-guards.md) — Exact OSHA 1910.147 / 1910.333 guard matrix, electrical vs fluid conduction rules, `Gobs` vs `Gproof`, and digital-twin boundary.
   - [references/backfeed-and-simops.md](references/backfeed-and-simops.md) — Multi-hop witness path interpretation, Hall 4 (`TB-1` vs `QB`) & Process 200 patterns, SIMOPS hazard compatibility matrix, and `403` redaction policy.
