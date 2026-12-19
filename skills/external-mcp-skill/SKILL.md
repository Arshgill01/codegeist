---
name: zeroenergy-mcp
description: Connect external AI coding and operations agents (Claude Code, Codex, Cursor) to the ZeroEnergy Forge MCP server over Atlassian OAuth 2.1 for deterministic OSHA 29 CFR 1910.147 energy-isolation cut-sets with Menger proof certificates, multi-hop backfeed simulation, Group Lockbox inspection, permit gate evaluation, SIMOPS schedule repair, and SHA-256 audit forensics in Jira.
---

# ZeroEnergy External MCP Skill

Use this skill when operating from an external MCP-compatible AI client (**Claude Code**, **OpenAI Codex**, or **Cursor**) connected to ZeroEnergy's Forge `rovo:mcp` server in Atlassian Jira.

ZeroEnergy runs **100% on Atlassian Forge** (zero external servers, zero external egress) and exposes **11** deterministic physics, multi-site discovery, Vendor MOP sequence red-teaming, N-1 fault resilience, OSHA switching runbook, Group Lockbox, SIMOPS, and audit-forensics tools over Atlassian OAuth 2.1 — supporting all 3 industry presets (**Hall 4 AI Data Center**, **Process Unit 200**, and **Substation 500 `microgrid-500`** governed by OSHA 29 CFR 1910.269 with `480V → 13.8kV` BESS/PV step-up backfeed).

## 1. Remote MCP Endpoint & Prerequisites

- **Remote MCP Server URL:**
  `https://mcp.atlassian.com/forge/3cb16b03-18e1-4c7d-b278-2c47a0098622`
- **Authentication:** Atlassian OAuth 2.1 (per-user `asUser()` scopes; all Jira visibility checks and `[Restricted Permit]` redactions follow the authenticated user's Jira permissions).

### Required One-Time Site Setup (Before First External Tool Call)
1. **Admin MCP Enablement (Disabled by Default by Atlassian):**
   A Jira site or organization admin must explicitly enable external MCP exposure per site installation:
   - Open **Atlassian Administration → Apps → Sites → `<your-site>.atlassian.net` → Connected apps**.
   - Select **ZeroEnergy** (App ID `3cb16b03-18e1-4c7d-b278-2c47a0098622`).
   - Open app details and toggle on the **ZeroEnergy MCP** tools you want to expose externally.
2. **Native Rovo Chat / Jira Consent Priming Note:**
   Before running your first external MCP tool call on a newly installed site, open **ZeroEnergy Command Studio** in Jira or run a single prompt against the native **ZeroEnergy Safety Officer** in Rovo Chat and accept the Forge OAuth user-consent screen. Priming `asUser()` consent natively ensures external MCP calls execute smoothly without hitting an unprimed `NEEDS_AUTHENTICATION_ERR` consent challenge.

### Client Configuration Examples

#### Claude Code
```bash
claude mcp add --transport http zeroenergy https://mcp.atlassian.com/forge/3cb16b03-18e1-4c7d-b278-2c47a0098622
```

#### Cursor (`.cursor/mcp.json`)
```json
{
  "mcpServers": {
    "zeroenergy": {
      "url": "https://mcp.atlassian.com/forge/3cb16b03-18e1-4c7d-b278-2c47a0098622"
    }
  }
}
```

#### OpenAI Codex (`~/.codex/config.toml`)
```toml
[mcp_servers.zeroenergy]
url = "https://mcp.atlassian.com/forge/3cb16b03-18e1-4c7d-b278-2c47a0098622"
```

When connecting for the first time, complete the browser OAuth 2.1 flow, choose the Jira site where ZeroEnergy is installed and enabled, and approve the minimal 7 Jira/storage scopes (`manage:jira-configuration` enables 1-click auto-wiring of the `ze-proof-gate` workflow validator).

## 2. Available ZeroEnergy MCP Tools (All 11 Shared Deterministic Actions)

Every tool executes the exact same deterministic solver used inside ZeroEnergy Command Studio, native Rovo Safety Officer, and Jira Automation.

| Tool Key | Verb | Inputs | Purpose & Key Outputs |
|---|---|---|---|
| `list-sites` | `GET` | `projectKey` (optional) | Discovers all accessible ZeroEnergy facility sites (`hall-4`, `process-200`, `microgrid-500`, custom sites). Returns `siteCount`, `defaultSiteId`, `siteIds`, `sitesJson` (`siteId`, `name`, `presetId`, `projectKey`, `revision`, `activePermitCount`, `blockedPermitCount`), and `summary`. |
| `audit-proposed-mop-sequence` | `GET` | `stepsJson` (required: JSON array or newline/semicolon sequence), `restoreTargetNodeId` (optional), `siteId` (optional; accepts exact ID, `hall-4`, `microgrid-500`, `process-200`, or project key) | Multi-step Vendor Method of Procedure (MOP) red-teamer. Evaluates each proposed switching/bleed step cumulatively against multi-hop backfeed, open-bleed pressurized blowout, Group Lockbox contention, and stored-energy decay placards. Returns `verdict` (`PASS` \| `BLOCKED` \| `UNKNOWN`), `failedStepIndex`, `stepVerdicts` (JSON), `witnessPath`, `blockingPermitCount`, `blockingIssueKeys` (403-redacted), `safeAlternativeDeviceId` (e.g., `QB`), `safeAlternativePath`, `summary`, and `snapshotRevision`. |
| `compute-safe-isolation` | `GET` | `equipmentId` (required), `siteId` (optional), `minBarriers` (optional `1` \| `2` — `2` = exact double-block-and-bleed) | Exact branch-and-bound minimum isolating cut-set in `Gproof` (rejecting non-isolating control circuits like `PLC-ESTOP` per OSHA `1910.147(b)`) with a proof-carrying Menger certificate. Returns `status`, `isolatorIds`, `bleedDeviceIds`, `requiredMeterIds`, `affectedLoadIds`, `optimalityProven`, `snapshotRevision`, `proofDigest` (SHA-256 of the verifiable certificate), `doubleBlockProven`, `observedVsProofDivergence` (e.g., check valve `CV` reverse leakage), and `details` (including `certificate`, `unavoidableSingleBarriers`, `lostRedundancyIds` & `blockingWitnessPaths`). |
| `simulate-switch-action` | `GET` | `deviceId` (required), `desiredPosition` (`OPEN` \| `CLOSED`, required), `restoreTargetNodeId` (optional), `siteId` (optional) | Read-only counterfactual switching simulator & safe restoration planner. Returns `decision` (`BLOCKED` \| `NO_MODELED_CONFLICT` \| `UNKNOWN`), `blockingPermitCount`, `blockingIssueKeys`, shortest `witnessPath` (e.g., `UPS-B -> TB-1 -> BA -> P-201` or `BESS-DC -> INV-1 -> CB-BESS -> XFMR-1 -> MV-LINE`), `alternativeDeviceId` (e.g., `QB`), `alternativePath`, and `snapshotRevision`. |
| `evaluate-permit-gate` | `GET` | `issueKey` (required), `requestedTransition` (optional: `DRAFT` \| `ISOLATION_LOCKED` \| `ZERO_ENERGY_VERIFIED` \| `WORK_ACTIVE` \| `CLEARANCE_REQUESTED` \| `RESTORED`) | Evaluates OSHA 29 CFR 1910.147 isolation, residual bleed, calibrated `"0.0"` meter freshness (with NFPA 70E Live-Dead-Live support), Group Lockbox, and backfeed guards for a Jira issue. Returns `gateDecision` (`ALLOW` \| `BLOCK` \| `UNKNOWN`), `permitState`, `lockCount`, `backfeedCount`, `blockingReason`, `witnessPath`, `auditHash`, and `snapshotRevision`. |
| `inspect-group-lockbox` | `GET` | `siteId` (optional), `deviceId` (optional), `issueKey` (optional) | Inspects shared multi-craft Group Lockbox personal padlocks (`lockCount = |H_d|`), owning permits, `canReleaseEquipmentLock`, and `releaseBlockReasons` (respecting OSHA `1910.147(f)(4)` Shift Handover and `1910.147(e)(3)` emergency lock removal records). Returns `siteId`, `summary`, `deviceCount`, `totalLockCount`, `lockedDeviceIds`, `releaseEligibleDeviceIds`, `snapshotRevision`, and `devices`. |
| `optimize-simops-schedule` | `GET` | `siteId` (optional) | Detects spatial-temporal SIMOPS hazard collisions and prerequisite violations and computes a conflict-free schedule preview (`commit: false`) without moving `WORK_ACTIVE` work. Returns `status`, `initialConflictCount`, `repairedConflictCount`, `optimalMakespanMinutes`, `summary`, `before`, and `after`. |
| `stage-isolation-remediation` | `CREATE` | `remediationType` (`SAFE_RESTORATION` \| `SIMOPS_REPAIR` \| `ISOLATION_CHECKLIST`), `rationale` (required), `confirmStage` (must be boolean `true`), `siteId` (optional), `issueKey` (optional), and for `SAFE_RESTORATION` optional `deviceId`, `desiredPosition` (`OPEN` \| `CLOSED`), `restoreTargetNodeId` | Stages a human-reviewable remediation draft inside ZeroEnergy Studio's review tray. Switch proposals are re-verified server-side via Algorithm C: safe proposals (or the verified safe alternative toward `restoreTargetNodeId`) are stored as executable actions (`advisoryOnly: false`) that run live **only after human sign-off** in Studio; unsafe proposals are refused with the exact reason. Returns `staged`, `draftId`, `status`, `reason`, `executable`, `executableActionCount`, `actionSummary`, `verificationMode`, and `snapshotRevision`. **Never** mutates Jira issue status, releases personal padlocks, or actuates physical equipment by itself. |
| `analyze-n1-resilience` | `GET` | `siteId` (optional) | Sweeps N-1 single-device faults (`STUCK_CLOSED` — including currently-open cooling/process valves — `FAILED_OPEN`, `REVERSE_LEAK`) plus `UTILITY_FEED` / `UPS` / `GENERATOR` source outages and inverter / `TRANSFORMER` conversion outages across the facility to detect single-point safety breaches, active permit exposure, and Tier III/IV `2N` / `N` / `0N` load blackout risks. Returns `status`, `criticalSpofDeviceIds`, `breachedPermitCount`, `blackoutLoadIds`, `worstWitnessPath`, `tier2nStatus`, `evaluatedFaultCount`, `snapshotRevision`, and redacted `details`. |
| `generate-switching-runbook` | `GET` | `equipmentId` (required), `mode` (optional: `ISOLATE` \| `RESTORE` \| `BOTH`), `siteId` (optional) | Compiles an ordered OSHA 1910.147 isolation and restoration switching runbook with per-step intermediate safety proofs, Bleed-Under-Pressure sequencing, stored-energy decay waits, shared-lock verification steps, and NFPA 70E Live-Dead-Live checks at the rated proving voltage. Returns `status`, `stepCount`, `orderedSteps`, `isolatorIds`, `bleedDeviceIds`, `requiredMeterIds`, `blockingReason`, `snapshotRevision`, and `details`. |
| `inspect-audit-forensics` | `GET` | `siteId` (optional), `issueKey` (optional), `maxEvents` (optional `1-25`) | Read-only SHA-256 audit-chain verification, active `DRIFT_DETECTED` alarms, and redacted recent event deltas (device / lock / permit-state changes). Returns `siteId`, `chainValid`, `checkedEventCount`, `headEventHash`, `activeDriftAlarmCount`, `driftIssueKeys`, `failureSummary`, `recentEventSummary`, `summary`, `snapshotRevision`, and `details`. |

## 3. Recommended External Agent Workflow

1. **Discover Sites & Red-Team Vendor MOPs First:**
   - Call `list-sites` first when operating across multiple seeded facilities (`hall-4`, `process-200`, `microgrid-500`), or pass preset prefixes (`"hall-4"`, `"microgrid-500"`, `"process-200"`) directly as `siteId`.
   - When reviewing a Jira maintenance RFC containing an unstructured Vendor MOP (e.g., Hall 4 `DC-102`'s 6-step Vendor MOP), extract the ordered switching/bleed steps and call `audit-proposed-mop-sequence` (with `restoreTargetNodeId: "R4"` when service restoration is proposed) to catch lethal shortcuts (`Close TB-1`) and multi-step pressurized blowouts (`Open BV4` then `Open VR`) deterministically before CAB approval.
   - For isolation requests, call `compute-safe-isolation` first (or `generate-switching-runbook` for full step-by-step isolation & restoration sequencing with intermediate proofs).
   - For restoration or breaker/valve proposals, call `simulate-switch-action` with `restoreTargetNodeId` when the operator needs a safe alternative path (e.g., `deviceId: "TB-1"`, `desiredPosition: "CLOSED"`, `restoreTargetNodeId: "R4"`).
   - For contingency/defense-in-depth audits or Tier III/IV 2N SLA checks, call `analyze-n1-resilience`.
   - For ticket readiness reviews, call `evaluate-permit-gate` and `inspect-group-lockbox`.
   - For turnaround schedule reviews, call `optimize-simops-schedule`.
   - For tamper-evidence, drift, or "who changed what" questions, call `inspect-audit-forensics` (treat `chainValid: false` as an escalation).
2. **Stage Only on Explicit User Confirmation:**
   - Never call `stage-isolation-remediation` with `confirmStage: true` unless the user explicitly asks to stage a draft for human review in ZeroEnergy Studio.
   - Calling `stage-isolation-remediation` with `confirmStage: false` is deterministically rejected with zero storage writes.
   - Executable `SAFE_RESTORATION` drafts (`executable: true`) still require a human to press **Apply** in ZeroEnergy Studio; the switch is re-verified against the live snapshot at sign-off and refused if the site changed (`snapshotRevision` pinning).
3. **Enforce Strict Fail-Closed, OSHA & Redaction Discipline:**
   - Treat `UNKNOWN`, `UNKNOWN_UNVERIFIED`, `CANNOT_ISOLATE`, `CANNOT_PROVE`, `INCOMPLETE`, and `SEARCH_INCOMPLETE` as **fail-closed** — never declare equipment safe or verified when topology or meter evidence is incomplete.
   - When `blockingIssueKeys` or resilience/runbook outputs include `[Restricted Permit]`, uphold the `BLOCKED` decision, report exact counts and physical witness paths, and never attempt to infer hidden Jira ticket keys or worker identities.
   - Remind operators that ZeroEnergy enforces **OSHA 29 CFR 1910.147(d)(3)-(5)** Bleed-Under-Pressure blocking, physics-checked stored-energy decay (`EVIDENCE_IMPLAUSIBLE` for premature `"0.0"` readings), open-bleed blowout / bolted-ground-fault refusal, atomic zero-gap **`1910.147(f)(4)`** Shift Handover, 3-gate **`1910.147(e)(3)`** Absent-Worker Emergency Lock Removal (prohibited during `WORK_ACTIVE`, never on one's own padlock, with a return-to-work acknowledgment hold), and the native `ze-proof-gate` Jira workflow validator inside Studio and Jira, and is a digital-twin decision-support and evidence-recording system (OSHA 29 CFR 1910.147 / 1910.333) that never remotely actuates switchgear or removes physical personal locks.
