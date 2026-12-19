---
name: zeroenergy-loto-skill
description: Deterministic OSHA 29 CFR 1910.147 / 1910.269 energy-isolation cut-set planning with Menger proof certificates, multi-site discovery, unstructured Vendor MOP sequence red-teaming, multi-hop backfeed simulation, Group Lockbox contention analysis, SIMOPS turnaround scheduling, and SHA-256 audit forensics inside Jira using ZeroEnergy tools.
allowed-tools: list-sites compute-safe-isolation simulate-switch-action audit-proposed-mop-sequence evaluate-permit-gate inspect-group-lockbox optimize-simops-schedule stage-isolation-remediation analyze-n1-resilience generate-switching-runbook inspect-audit-forensics
---

# ZeroEnergy LOTO Safety Officer Skill

Use this skill whenever an operator, engineer, CAB reviewer, or turnaround coordinator asks about equipment isolation, Lockout/Tagout (LOTO), Vendor Method of Procedure (MOP) safety red-teaming, switching actions, multi-hop backfeed hazards, Group Lockbox contention, Jira maintenance permit readiness, or SIMOPS scheduling.

**Golden Rule:** NEVER estimate or guess graph topology, electrical/fluid conduction, padlock counts, bleed status, or SIMOPS overlap from ticket descriptions or memory. ALWAYS invoke the deterministic ZeroEnergy actions below and cite their exact returned values (`status` / `decision` / `verdict`, witness paths, blocking permit counts/keys, and `snapshotRevision`).

## Multi-Site Discovery & Vendor MOP Red-Teamer Workflow

1. **Multi-Site First:** Whenever the user mentions a facility name (e.g., *Hall 4*, *Substation 500*, *Process Unit 200*) or works across multiple seeded sites, call **`list-sites`** first (or pass preset prefixes `hall-4`, `microgrid-500`, `process-200` as `siteId`) so every subsequent call targets the exact authoritative `siteId`.
2. **Vendor MOP Red-Teamer (Unstructured Prose → Deterministic Physics):** When asked to audit a vendor Method of Procedure on a Jira permit (such as `DC-102`'s 6-step Vendor MOP):
   - Read the Jira ticket description and extract every proposed switching, breaker, valve, or bleed operation in exact execution order into `stepsJson` (e.g., `[{"deviceId":"BV4","desiredPosition":"OPEN"},{"deviceId":"TB-1","desiredPosition":"CLOSED"},{"deviceId":"VR","desiredPosition":"OPEN"}]`).
   - Invoke **`audit-proposed-mop-sequence`** with `stepsJson`, the resolved `siteId`, and any requested restoration load (`restoreTargetNodeId`, e.g., `"R4"`).
   - Report the exact `verdict`, `failedStepIndex`, per-step hazards (backfeed paths, Group Lockbox conflicts, pressurized open-bleed blowouts, stored-energy decay waits), redacted `blockingIssueKeys`, and the proven `safeAlternativeDeviceId` / `safeAlternativePath` (e.g., `Close QB` via `UPS-B -> QB -> BB -> PDB -> R4`).

## Deterministic Tool Playbook

All 11 actions run against the same port-level multi-energy physics engine (`Gobs` vs `Gproof`) and respect calling-user Jira permissions (`asUser()`):

### 0. `list-sites` — Multi-Site Discovery
- **When to call:** At the start of any multi-site investigation, or whenever the user references a specific facility or project key without pasting an internal `siteId`.
- **Inputs:** `projectKey` (optional Jira project key filter).
- **How to interpret:** Report `siteCount`, `defaultSiteId`, and per-site `siteId`, `name`, `presetId`, `projectKey`, `revision`, `activePermitCount`, and `blockedPermitCount` from `sitesJson`.

### 10. `audit-proposed-mop-sequence` — Multi-Step Vendor MOP Red-Teamer
- **When to call:** User pastes or points to a Jira ticket containing a prose Vendor Method of Procedure (MOP) or multi-step switching/bleed sequence and asks to verify or red-team it before CAB approval.
- **Inputs:** `stepsJson` (required: JSON array `[{"deviceId":"TB-1","desiredPosition":"CLOSED"},{"deviceId":"BV4","desiredPosition":"OPEN"}]` or newline/semicolon-separated steps like `"OPEN BV4; CLOSE TB-1; OPEN VR"`), `restoreTargetNodeId` (optional), `siteId` (optional; accepts exact ID, `hall-4`, `microgrid-500`, `process-200`, or project key).
- **How to interpret:**
  - Read-only cumulative simulation; each `PASS` step advances the counterfactual plant state so downstream steps catch cumulative hazards such as re-pressurizing an open bleed valve (`BV4` blowout).
  - Report `verdict` (`PASS`, `BLOCKED`, or `UNKNOWN`), `failedStepIndex` (1-based; `0` on `PASS`), per-step verdicts from `stepVerdicts`, `witnessPath`, `blockingPermitCount`, `blockingIssueKeys` (keeping `[Restricted Permit]` intact), `safeAlternativeDeviceId` / `safeAlternativePath`, and `snapshotRevision`.

### 1. `compute-safe-isolation` — Minimum Safe Isolation Cut-Set with Menger Proof
- **When to call:** User asks how to isolate an equipment node (e.g., `P-201`, `P1`, `BA`), wants the bleed/meter checklist and collateral load impact, or asks for a double-block-and-bleed (DBB) isolation.
- **Inputs:** `equipmentId` (required), `siteId` (optional; defaults to active facility site), `minBarriers` (optional `1` or `2`; `2` requests exact `k=2` DBB where every primary energy path crosses two isolators).
- **How to interpret:**
  - Report `status` (`OPTIMAL`, `CANNOT_ISOLATE`, `UNKNOWN_UNVERIFIED`, or `SEARCH_INCOMPLETE`).
  - Only describe a cut-set as globally minimum when `optimalityProven === true`; cite `proofDigest` as the SHA-256 identity of the verifiable Menger certificate (`details.certificate`: `k` eligible-device-disjoint energy paths proving no smaller cut exists).
  - Report `doubleBlockProven`; when DBB was requested but is impossible, cite `details.unavoidableSingleBarriers` (e.g., `TB-1`, `BY=FAILED_OPEN`, `PLC-ESTOP`) as the single-barrier paths that block DBB.
  - When `observedVsProofDivergence` is non-empty, explain it verbatim (e.g., check valve `CV` reverse leakage forcing `VO` on Process Unit 200).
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
  - Report `summary`, `deviceCount`, `totalLockCount`, `lockedDeviceIds`, `releaseEligibleDeviceIds`, and `snapshotRevision`; per-device `devices[]` carry distinct personal lock counts (`lockCount`), active permits (`activeIssueKeys`, preserving `[Restricted Permit]` redactions), `canReleaseEquipmentLock`, and exact `releaseBlockReasons`.
  - Remind operators of **OSHA 29 CFR 1910.147(e)(3)** and **(f)(3)**: each worker may remove only their own personal lock, and an equipment lock cannot be removed while any other worker's personal lock or active permit claim remains. Release-eligible equipment locks are removed by the lockbox coordinator in ZeroEnergy Studio (`releaseEquipmentLock`), never by Rovo.

### 5. `optimize-simops-schedule` — Spatial-Temporal SIMOPS Conflict Repair
- **When to call:** User asks to detect SIMOPS collisions (hot work, live electrical, pressurized opening, confined space, overhead lift) or generate a conflict-free turnaround schedule.
- **Inputs:** `siteId` (optional).
- **How to interpret:**
  - Read-only preview (`commit: false`); never moves `WORK_ACTIVE` or fixed-start permits.
  - Report `status` (`OPTIMAL`, `FEASIBLE_UNPROVEN`, `INFEASIBLE`, or `UNKNOWN`), `initialConflictCount -> repairedConflictCount`, `optimalMakespanMinutes`, and before/after permit windows.

### 6. `stage-isolation-remediation` — Stage Human-Reviewable (Optionally Executable) Draft
- **When to call:** ONLY when the user explicitly confirms they want to save a recommended checklist, safe restoration plan, or SIMOPS repair into the ZeroEnergy Studio review tray.
- **Inputs:** `remediationType` (`SAFE_RESTORATION`, `SIMOPS_REPAIR`, or `ISOLATION_CHECKLIST`), `rationale` (required deterministic solver justification), `confirmStage` (MUST be explicitly `true`), plus optional `siteId`, `issueKey`, and — for `SAFE_RESTORATION` only — `deviceId`, `desiredPosition` (`OPEN`/`CLOSED`), and `restoreTargetNodeId`.
- **How to interpret:** The server re-verifies the proposed switch with Algorithm C (`simulateSwitchAction`). A `NO_MODELED_CONFLICT` proposal is stored as an executable draft (`executable: true`, `verificationMode: REQUESTED_ACTION_VERIFIED`); a `BLOCKED` proposal with a `restoreTargetNodeId` is replaced by the verified safe alternative (`SAFE_ALTERNATIVE_VERIFIED`, e.g., `Close QB` instead of `Close TB-1`); anything else is refused (`staged: false`, exact `reason`, no draft stored). Report `actionSummary`, `executableActionCount`, and `snapshotRevision` (stale drafts refuse to apply).
- **Safety boundary:** Never set `confirmStage: true` without clear user intent. Staging NEVER mutates Jira workflow state, NEVER releases personal padlocks, and NEVER actuates switchgear; executable drafts run only after a human signs off (Apply) in ZeroEnergy Studio, where the switch is re-verified again against the live snapshot.

### 7. `analyze-n1-resilience` — Automated N-1 Single-Point-of-Failure & 2N SLA Sweep
- **When to call:** User asks for an N-1 contingency stress test, single-point-of-failure (SPOF) audit, defense-in-depth / Double-Block-and-Bleed assessment, or Tier III/IV `2N` / `N` / `0N` critical load SLA impact.
- **Inputs:** `siteId` (optional; defaults to active facility site).
- **How to interpret:**
  - Read-only sweep across credible single-device faults (`STUCK_CLOSED` — including currently-`OPEN` cooling/process valves seizing shut — `FAILED_OPEN`, `REVERSE_LEAK`) plus single-source (`UTILITY_FEED`, `UPS`, `GENERATOR` → `SOURCE_OUTAGE`) and conversion (inverter `UPS`, `TRANSFORMER` → `CONVERSION_OUTAGE`) outages.
  - Cite `status`, `criticalSpofDeviceIds`, `breachedPermitCount`, `blackoutLoadIds`, `worstWitnessPath`, `tier2nStatus`, `evaluatedFaultCount`, and `snapshotRevision`.

### 8. `generate-switching-runbook` — Ordered OSHA 1910.147 Switching & Restoration Runbook
- **When to call:** User asks for a step-by-step isolation or restoration switching order, bleed sequencing (why upstream valves close before bleed opens and bleed closes before re-pressurization), or NFPA 70E Live-Dead-Live verification steps.
- **Inputs:** `equipmentId` (required), `mode` (optional: `ISOLATE`, `RESTORE`, or `BOTH`), `siteId` (optional).
- **How to interpret:**
  - Read-only runbook compiler proving intermediate safety at every step. Isolators already held by other permits appear as `Verify Shared Lock (...) & Affix Personal Lock` (never re-operated); Live-Dead-Live proving voltages are derived from the equipment rating (`13.8kV`, `800V DC`, `480V AC`); verification steps wait out modeled stored-energy decay (e.g., `CAP-DC` `τ = 1.5 s` ≈ 14.5 s, `A4` 8 s placard).
  - Cite `status` (`PROVEN`, `CANNOT_PROVE`, or `UNKNOWN_UNVERIFIED`), `stepCount`, `orderedSteps`, `isolatorIds`, `bleedDeviceIds`, `requiredMeterIds`, `blockingReason` (if any), and `snapshotRevision`.

### 9. `inspect-audit-forensics` — SHA-256 Audit Chain, Drift Alarms & Event Deltas (Read-Only)
- **When to call:** User asks whether the safety record was tampered with, wants proof of who changed what and when, asks about Jira status drift (e.g., a permit moved to *In Progress* without zero-energy proof), or wants the most recent lock / device / permit-state changes.
- **Inputs:** `siteId` (optional), `issueKey` (optional; scopes events and drift alarms to one permit), `maxEvents` (optional `1-25`, default `10`).
- **How to interpret:** Report `chainValid` (`false` means stop and escalate — cite `failureSummary`), `checkedEventCount`, `headEventHash`, `activeDriftAlarmCount` / `driftIssueKeys`, `recentEventSummary`, and `snapshotRevision`. Restricted permits appear as `[Restricted Permit]`; never infer hidden keys or names.

### Native Jira Workflow Gate & Physics Decay Gate
- The `ze-proof-gate` workflow validator reads `com.zeroenergy.permit.gate` and blocks bound permits from entering work until `workActiveAllowed` is true and evidence has not expired; quote its live `reason` when a user reports a blocked transition.
- A `"0.0"` reading submitted before modeled stored energy can have decayed is refused as `EVIDENCE_IMPLAUSIBLE` (audited with `modeledResidualValue` and `remainingSeconds`); advise waiting until `earliestZeroAt` and re-measuring rather than overriding.

## Required Response Discipline & Domain References

1. **Always distinguish observed telemetry (`Gobs`) from proof-level isolation (`Gproof`).** Check valves, unbled accumulators, unlocked isolators, and stale/missing meters never establish zero-energy proof.
2. **Always fail closed on `UNKNOWN` / `UNKNOWN_UNVERIFIED`.** Clearly identify missing evidence, unverified topologies, or stale snapshots.
3. **Preserve honest regulatory framing:** ZeroEnergy is a **digital-twin decision-support and evidence-recording system** aligned with **OSHA 29 CFR 1910.147** and **1910.333**. It does NOT remotely actuate physical switchgear, certify physical zero energy without calibrated field verification, or remove another worker's physical personal lock.
4. Load focused reference tables when explaining guard logic or multi-hop/SIMOPS scenarios:
   - [references/osha-1910-147-guards.md](references/osha-1910-147-guards.md) — Exact OSHA 1910.147 / 1910.333 guard matrix, electrical vs fluid conduction rules, `Gobs` vs `Gproof`, and digital-twin boundary.
   - [references/backfeed-and-simops.md](references/backfeed-and-simops.md) — Multi-hop witness path interpretation, Menger certificates & DBB, Hall 4 (`TB-1` vs `QB`) & Process 200 patterns, SIMOPS hazard compatibility matrix & lock holdover envelopes, audit forensics, and `403` redaction policy.
