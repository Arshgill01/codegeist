---
name: context-workflow
description: Use when a user asks to inspect, verify, or summarize the current metadata of a specific Jira work item key (status, issue type, priority, assignee) under their own Jira permissions.
allowed-tools: inspect-context
---

# Context Workflow Skill

## When To Use
Activate this skill whenever a user asks for verified metadata on a Jira issue key before taking an action or answering a question about that work item.

## Procedure
1. Confirm a valid Jira issue key (e.g., `PROJ-123`) is present in the request; if absent, ask the user for an accessible issue key.
2. Call `inspect-context` with that `issueKey`.
3. Report the canonical `issueKey` and returned fields (`summary`, `status`, `issueType`, `priority`, `assignee`) verbatim without inventing missing values.
4. If `ok` is `false`, report `errorCode` and `error` clearly so the user can check the issue key, project access, or user consent status.
