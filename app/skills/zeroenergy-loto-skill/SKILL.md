---
name: zeroenergy-loto-skill
description: Deterministic OSHA 29 CFR 1910.147 energy-isolation, multi-hop backfeed, Group Lockbox, and SIMOPS turnaround verification workflow for ZeroEnergy inside Jira.
---

# ZeroEnergy LOTO Safety Review Skill

Follow this strict sequence for every energy-isolation, switching, Group Lockbox, or SIMOPS request:

1. **Compute exact isolation requirements (`compute-safe-isolation`):** Call `compute-safe-isolation` with `equipmentId` (and optional `siteId`) to retrieve the proven minimum isolating cut-set, required residual bleed valves, zero-energy meter points, and collateral load/redundancy impact.
2. **Simulate switching & counterfactual restoration (`simulate-switch-action`):** Call `simulate-switch-action` with `deviceId`, `desiredPosition` (`OPEN` or `CLOSED`), and optional `restoreTargetNodeId` (e.g., `R4`) to trace multi-hop backfeed witnesses, identify blocking permits, and search for a verified safe alternative restoration sequence.
3. **Evaluate Jira permit readiness (`evaluate-permit-gate`):** Call `evaluate-permit-gate` with `issueKey` (and optional `requestedTransition`) to verify whether OSHA 29 CFR 1910.147 isolation, bleed, meter freshness, Group Lockbox, and backfeed guards allow or block transition.
4. **Inspect multi-craft Group Lockbox contention (`inspect-group-lockbox`):** Call `inspect-group-lockbox` with `deviceId` or `issueKey` to list distinct active personal padlocks, owning permits, and release block reasons without revealing redacted ticket details.
5. **Detect & repair SIMOPS collisions (`optimize-simops-schedule`):** Call `optimize-simops-schedule` with optional `siteId` to detect spatial-temporal and prerequisite conflicts and compute an optimal conflict-free turnaround schedule without moving active work.
6. **Stage human-reviewable drafts only (`stage-isolation-remediation`):** When the operator asks to save a recommended checklist, safe switch sequence, or SIMOPS repair for review in ZeroEnergy Studio, call `stage-isolation-remediation` with `remediationType`, `rationale`, and `confirmStage: true`.

## Non-Negotiable Safety Boundaries
- Never guess topology, electrical/fluid conduction, or padlock counts from free text.
- Always distinguish observed telemetry (`Gobs`) from proof-level isolation (`Gproof`). Check valves, unlocked breakers, unbled accumulators, and stale/missing meters never establish zero-energy proof.
- Always cite exact witness paths, blocking permit counts/keys, and `snapshotRevision`.
- ZeroEnergy is a digital-twin decision-support and evidence-recording system — it never remotely actuates physical switchgear or removes another worker's personal padlock.
