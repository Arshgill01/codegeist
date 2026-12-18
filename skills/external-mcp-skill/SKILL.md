---
name: zeroenergy-mcp
description: Connect external AI coding and operations agents (Claude Code, Codex, Cursor) to the ZeroEnergy Forge MCP server over Atlassian OAuth 2.1 for deterministic OSHA 29 CFR 1910.147 energy-isolation cut-sets, multi-hop backfeed simulation, Group Lockbox inspection, permit gate evaluation, and SIMOPS schedule repair in Jira.
---

# ZeroEnergy External MCP Skill

Use this skill when operating from an external MCP-compatible AI client (**Claude Code**, **OpenAI Codex**, or **Cursor**) connected to ZeroEnergy's Forge `rovo:mcp` server in Atlassian Jira.

ZeroEnergy runs **100% on Atlassian Forge** (zero external servers, zero external egress) and exposes 6 deterministic physics, Group Lockbox, and SIMOPS tools over Atlassian OAuth 2.1.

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

When connecting for the first time, complete the browser OAuth 2.1 flow, choose the Jira site where ZeroEnergy is installed and enabled, and approve the minimal 6 Jira/storage scopes.

## 2. Available ZeroEnergy MCP Tools (All 6 Shared Deterministic Actions)

Every tool executes the exact same deterministic solver used inside ZeroEnergy Command Studio, native Rovo Safety Officer, and Jira Automation.

| Tool Key | Verb | Inputs | Purpose & Key Outputs |
|---|---|---|---|
| `compute-safe-isolation` | `GET` | `equipmentId` (required), `siteId` (optional) | Exact branch-and-bound minimum isolating cut-set in `Gproof`. Returns `status`, `isolatorIds`, `bleedDeviceIds`, `requiredMeterIds`, `affectedLoadIds`, `optimalityProven`, `snapshotRevision`, and `details` (including `lostRedundancyIds` & `blockingWitnessPaths`). |
| `simulate-switch-action` | `GET` | `deviceId` (required), `desiredPosition` (`OPEN` \| `CLOSED`, required), `restoreTargetNodeId` (optional), `siteId` (optional) | Read-only counterfactual switching simulator & safe restoration planner. Returns `decision` (`BLOCKED` \| `NO_MODELED_CONFLICT` \| `UNKNOWN`), `blockingPermitCount`, `blockingIssueKeys`, shortest `witnessPath` (e.g., `UPS-B -> TB-1 -> BA -> P-201`), `alternativeDeviceId` (e.g., `QB`), `alternativePath`, and `snapshotRevision`. |
| `evaluate-permit-gate` | `GET` | `issueKey` (required), `requestedTransition` (optional: `DRAFT` \| `ISOLATION_LOCKED` \| `ZERO_ENERGY_VERIFIED` \| `WORK_ACTIVE` \| `CLEARANCE_REQUESTED` \| `RESTORED`) | Evaluates OSHA 29 CFR 1910.147 isolation, residual bleed, calibrated `"0.0"` meter freshness, Group Lockbox, and backfeed guards for a Jira issue. Returns `gateDecision` (`ALLOW` \| `BLOCK` \| `UNKNOWN`), `permitState`, `lockCount`, `backfeedCount`, `blockingReason`, `witnessPath`, `auditHash`, and `snapshotRevision`. |
| `inspect-group-lockbox` | `GET` | `siteId` (optional), `deviceId` (optional), `issueKey` (optional) | Inspects shared multi-craft Group Lockbox personal padlocks (`lockCount = |H_d|`), owning permits, `canReleaseEquipmentLock`, and `releaseBlockReasons`. |
| `optimize-simops-schedule` | `GET` | `siteId` (optional) | Detects spatial-temporal SIMOPS hazard collisions and prerequisite violations and computes a conflict-free schedule preview (`commit: false`) without moving `WORK_ACTIVE` work. Returns `status`, `initialConflictCount`, `repairedConflictCount`, `optimalMakespanMinutes`, `summary`, `before`, and `after`. |
| `stage-isolation-remediation` | `CREATE` | `remediationType` (`SAFE_RESTORATION` \| `SIMOPS_REPAIR` \| `ISOLATION_CHECKLIST`), `rationale` (required), `confirmStage` (must be boolean `true`), `siteId` (optional), `issueKey` (optional) | Stages a human-reviewable remediation draft inside ZeroEnergy Studio's review tray. **Never** mutates Jira issue status, releases personal padlocks, or actuates physical equipment. |

## 3. Recommended External Agent Workflow

1. **Discover & Prove Before Advising:**
   - For isolation requests, call `compute-safe-isolation` first.
   - For restoration or breaker/valve proposals, call `simulate-switch-action` with `restoreTargetNodeId` when the operator needs a safe alternative path (e.g., `deviceId: "TB-1"`, `desiredPosition: "CLOSED"`, `restoreTargetNodeId: "R4"`).
   - For ticket readiness reviews, call `evaluate-permit-gate` and `inspect-group-lockbox`.
   - For turnaround schedule reviews, call `optimize-simops-schedule`.
2. **Stage Only on Explicit User Confirmation:**
   - Never call `stage-isolation-remediation` with `confirmStage: true` unless the user explicitly asks to stage a draft for human review in ZeroEnergy Studio.
   - Calling `stage-isolation-remediation` with `confirmStage: false` is deterministically rejected with zero storage writes.
3. **Enforce Strict Fail-Closed & Redaction Discipline:**
   - Treat `UNKNOWN`, `UNKNOWN_UNVERIFIED`, `CANNOT_ISOLATE`, and `SEARCH_INCOMPLETE` as **fail-closed** — never declare equipment safe or verified when topology or meter evidence is incomplete.
   - When `blockingIssueKeys` includes `[Restricted Permit]`, uphold the `BLOCKED` decision, report the exact `blockingPermitCount` and physical `witnessPath`, and never attempt to infer hidden Jira ticket keys or worker identities.
   - Always distinguish observed state (`Gobs`) from proof-level isolation (`Gproof`), cite exact `snapshotRevision` and `auditHash` when present, and note that ZeroEnergy is a digital-twin decision-support and evidence-recording system (OSHA 29 CFR 1910.147 / 1910.333) that never remotely actuates switchgear or removes physical personal locks.
