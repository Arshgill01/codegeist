---
name: preflight-process-change
description: Use when a user asks what would happen to active Jira projects or client launches if a shared process template step changes (for example moving a deadline, renaming a step, or adding a new required step) or asks why a specific launch has a conflict, retained exception, or protected completed task.
allowed-tools: list-managed-processes simulate-rollout explain-rollout-decision
---

# Preflight Process Change Skill

## When To Use
Activate this skill whenever a user evaluates a potential change to a RollForward managed process, compares two candidate deadlines (e.g., T-5 vs T-3), or asks why an active launch has a conflict, retained local exception, or protected completed task.

## Procedure
1. Call `list-managed-processes` first if the process name or step identifiers are not already known.
2. Clarify the proposed step change (existing step modification vs adding a new required obligation, plus any alternative deadline to compare).
3. Call `simulate-rollout` with the proposed change (and `alternativeDueOffsetDays` when comparing options).
4. Separate findings strictly into:
   - **Safe auto-upgrades** (untouched fields that can update while preserving custom titles/dates)
   - **3-way conflicts** (live Jira commitments that conflict with the template change)
   - **In Progress review** (active work protected from automatic mutation)
   - **Completed (Done) protected** — explicitly explain that completed old approvals are never mutated or treated as evidence of a new obligation; new obligations must be added as separate steps
   - **Missing / blocked / unavailable evidence** — never fabricate missing Jira state
5. When the user asks about one specific launch and step, call `explain-rollout-decision` and quote exact Base, Live, Proposed values and any recorded "Keep Local" exception.
6. Recommend the least disruptive feasible option and direct the user to the RollForward Jira page to review, resolve conflicts, and apply the rollout (this agent is strictly read-only and never writes to Jira).
