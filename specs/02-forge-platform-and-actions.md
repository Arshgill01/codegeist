# ZeroEnergy — Forge Manifest, Action Mesh, JQL, Storage & Security Spec

## 1. Platform Compliance & Fresh App Registration

- **Runtime:** `nodejs24.x`, `arm64`, pinned locally via `.nvmrc` (`v24.22.3`) and `scripts/forge-env.sh`.
- **Fresh Forge App ID:** Before Wave 0 deploy, tag `master` (`2d803a4`) as `archive/rollforward-v3.2.0` and run `forge register` to mint a brand-new `ZeroEnergy` App ID inside Developer Space `Codegeist 2026` (`45a5128e-46dc-47ce-a114-b3193639cc4c`). Guarantees clean Custom Entity definitions, clean Rovo/MCP registration, and zero RollForward KVS collisions.
- **Runs on Atlassian Guarantee:** Zero `remotes`, zero external `permissions.external.fetch`, zero `@forge/llm`, zero Forge Containers, zero `rovo:agentConnector`. All icons and gadget thumbnails ship inside the Custom UI resource (`resource:zeroenergy-ui;icons/...`).
- **Minimal 6 OAuth Scopes (Zero `manage:jira-*`, Zero Org-Admin):**
  - `read:jira-user`
  - `read:jira-work`
  - `write:jira-work`
  - `storage:app`
  - `read:app-data:jira`
  - `write:app-data:jira`

## 2. Canonical `app/manifest.yml` Blueprint

```yaml
app:
  runtime:
    name: nodejs24.x
    architecture: arm64
  id: ari:cloud:ecosystem::app/<NEW-ZEROENERGY-UUID>
  rovo:
    tag: zeroeng
    description: Interactive energy-isolation graph solver, LOTO group lockbox, and SIMOPS safety engine for Jira.
    keywords:
      - loto
      - isolation
      - backfeed
      - simops
      - lockbox
  storage:
    entities:
      - name: ze-head
        attributes:
          stamp:
            type: string
          revision:
            type: integer
          manifestHash:
            type: string
          eventHash:
            type: string
          topologyHash:
            type: string
          projectKey:
            type: string
          isExample:
            type: boolean
      - name: ze-event
        attributes:
          stamp:
            type: string
          sequence:
            type: integer
          previousHash:
            type: string
          eventHash:
            type: string
          body:
            type: any
      - name: ze-command
        attributes:
          stamp:
            type: string
          requestHash:
            type: string
          result:
            type: any
      - name: ze-outbox
        attributes:
          stamp:
            type: string
          status:
            type: string
          payload:
            type: any

permissions:
  scopes:
    - read:jira-user
    - read:jira-work
    - write:jira-work
    - storage:app
    - read:app-data:jira
    - write:app-data:jira

resources:
  - key: zeroenergy-ui
    path: static/zeroenergy-ui/build

modules:
  jira:globalPage:
    - key: zeroenergy-studio
      resource: zeroenergy-ui
      resolver:
        function: zeroenergy-resolver
      title: ZeroEnergy
      layout: blank
      icon: resource:zeroenergy-ui;icons/zeroenergy-logo.svg

  jira:projectPage:
    - key: zeroenergy-project-studio
      resource: zeroenergy-ui
      resolver:
        function: zeroenergy-resolver
      title: ZeroEnergy LOTO
      layout: blank
      icon: resource:zeroenergy-ui;icons/zeroenergy-logo.svg

  jira:issuePanel:
    - key: zeroenergy-issue-panel
      resource: zeroenergy-ui
      resolver:
        function: zeroenergy-resolver
      title: ZeroEnergy Isolation & Lockbox
      icon: resource:zeroenergy-ui;icons/zeroenergy-logo.svg

  jira:issueContext:
    - key: zeroenergy-issue-context
      resource: zeroenergy-ui
      resolver:
        function: zeroenergy-resolver
      title: ZeroEnergy Permit
      label: Energy Isolation
      icon: resource:zeroenergy-ui;icons/zeroenergy-logo.svg
      status:
        type: lozenge
        value:
          label: LOTO PERMIT
          type: inprogress
      dynamicProperties:
        function: zeroenergy-context-status-fn
      displayConditions:
        entityPropertyExists:
          entity: issue
          propertyKey: com.zeroenergy.permit

  jira:dashboardGadget:
    - key: zeroenergy-readiness-gadget
      title: ZeroEnergy Turnaround Readiness
      description: Live energy-isolation readiness, active Group Lockbox padlocks, backfeed hazards, and SIMOPS status.
      thumbnail: resource:zeroenergy-ui;icons/gadget-thumb.svg
      resource: zeroenergy-ui
      resolver:
        function: zeroenergy-resolver
      edit:
        resource: zeroenergy-ui

  jira:command:
    - key: ze-cmd-studio
      title: "ZeroEnergy: Open Command Studio"
      icon: open
      keywords: [loto, scada, isolation, zeroenergy, schematic]
      target:
        page: zeroenergy-studio
    - key: ze-cmd-backfeed
      title: "ZeroEnergy: Simulate Switch & Backfeed Check"
      icon: notification-direct
      keywords: [backfeed, breaker, lockbox, tie, hazard]
      resolver:
        function: zeroenergy-resolver
      target:
        resource: zeroenergy-ui
        viewportSize: large
    - key: ze-cmd-simops
      title: "ZeroEnergy: Check SIMOPS & Verify Audit Chain"
      icon: activity
      keywords: [simops, turnaround, audit, ledger, osha]
      resolver:
        function: zeroenergy-resolver
      target:
        resource: zeroenergy-ui
        viewportSize: large

  jira:entityProperty:
    - key: zeroenergy-permit-property
      entityType: issue
      propertyKey: com.zeroenergy.permit
      values:
        - path: siteId
          type: string
          searchAlias: zeSiteId
        - path: equipmentId
          type: string
          searchAlias: zeEquipmentId
        - path: zoneId
          type: string
          searchAlias: zeZoneId
        - path: permitState
          type: string
          searchAlias: zePermitState
        - path: zeroEnergyVerified
          type: string
          searchAlias: zeZeroEnergyVerified
        - path: lockCount
          type: number
          searchAlias: zeLockCount
        - path: backfeedCount
          type: number
          searchAlias: zeBackfeedCount
        - path: hasActiveHazard
          type: string
          searchAlias: zeHasActiveHazard

  jira:jqlFunction:
    - key: zeroenergy-jql-backfeed
      name: zeroEnergyBackfeedHazard
      arguments: []
      types: [issue]
      operators: [in, "not in"]
      function: jql-backfeed-hazard-fn
    - key: zeroenergy-jql-unverified
      name: zeroEnergyUnverifiedIsolation
      arguments: []
      types: [issue]
      operators: [in, "not in"]
      function: jql-unverified-isolation-fn
    - key: zeroenergy-jql-shared-lock
      name: zeroEnergySharingLock
      arguments:
        - name: deviceId
          required: true
      types: [issue]
      operators: [in, "not in"]
      function: jql-sharing-lock-fn

  trigger:
    - key: zeroenergy-issue-updated-trigger
      function: issue-updated-trigger-fn
      events:
        - avi:jira:updated:issue
      filter:
        ignoreSelf: true

  rovo:agent:
    - key: zeroenergy-safety-officer
      name: ZeroEnergy Safety Officer
      description: Deterministic OSHA 29 CFR 1910.147 energy-isolation, multi-hop backfeed, Group Lockbox, and SIMOPS safety advisor for Jira.
      prompt: >
        You are the ZeroEnergy Safety Officer for critical-facility maintenance in Jira.
        ALWAYS invoke ZeroEnergy deterministic actions for reachability, min-cut isolation,
        counterfactual switching, lockbox state, and SIMOPS checks — NEVER estimate or guess
        graph topology, electrical/fluid conduction, or lock counts from text.
        Explicitly distinguish observed state from proof-level isolation, cite exact witness
        paths and snapshot revisions, state clearly when evidence is UNKNOWN/incomplete, and
        remind operators that ZeroEnergy is a digital-twin decision-support and evidence
        system that never remotely actuates switchgear or removes physical personal locks.
      conversationStarters:
        - "Simulate closing tie-breaker TB-1 and find a safe way to restore power to Rack R4."
        - "Compute the minimum safe isolation cut-set and bleed/meter checklist for pump P-201."
        - "Inspect Group Lockbox contention on TB-1 and check whether all active permits are verified."
        - "Detect SIMOPS collisions in Hall 4 and compute a conflict-free turnaround schedule."
      actions:
        - compute-safe-isolation
        - simulate-switch-action
        - evaluate-permit-gate
        - inspect-group-lockbox
        - optimize-simops-schedule
        - stage-isolation-remediation
      skills:
        - zeroenergy-loto-skill

  rovo:skill:
    - key: zeroenergy-loto-skill
      path: skills/zeroenergy-loto-skill

  rovo:mcp:
    - key: zeroenergy-mcp
      actions:
        - compute-safe-isolation
        - simulate-switch-action
        - evaluate-permit-gate
        - inspect-group-lockbox
        - optimize-simops-schedule
        - stage-isolation-remediation

  automation:actionProvider:
    - key: zeroenergy-automation-provider
      actions:
        - evaluate-permit-gate
        - compute-safe-isolation
        - simulate-switch-action
        - optimize-simops-schedule

  action:
    - key: compute-safe-isolation
      name: Compute Safe Isolation Cut-Set
      function: action-compute-safe-isolation
      actionVerb: GET
      description: Computes the exact minimum isolating cut-set, residual bleed devices, required zero-energy meters, and collateral load impact for an equipment node.
      inputs:
        siteId: { title: Site ID, type: string, required: false, description: Facility site ID (defaults to active site). }
        equipmentId: { title: Equipment ID, type: string, required: true, description: Target equipment node ID (e.g. P-201). }
      outputs:
        status: { type: string, nullable: false }
        isolatorIds: { type: string, nullable: false }
        bleedDeviceIds: { type: string, nullable: false }
        requiredMeterIds: { type: string, nullable: false }
        affectedLoadIds: { type: string, nullable: false }
        optimalityProven: { type: boolean, nullable: false }
        snapshotRevision: { type: number, nullable: false }
      outputContext: zeroenergyIsolation
      config:
        resource: zeroenergy-ui

    - key: simulate-switch-action
      name: Simulate Switch Action & Safe Restoration
      function: action-simulate-switch-action
      actionVerb: GET
      description: Simulates opening or closing an isolation device, returns exact multi-hop backfeed witness paths and blocking permits, and optionally finds a safe alternative restoration sequence.
      inputs:
        siteId: { title: Site ID, type: string, required: false, description: Facility site ID. }
        deviceId: { title: Device ID, type: string, required: true, description: Isolator/breaker/valve ID (e.g. TB-1). }
        desiredPosition: { title: Desired Position, type: string, required: true, description: Target position OPEN or CLOSED. }
        restoreTargetNodeId: { title: Restore Target Node, type: string, required: false, description: Optional load node ID (e.g. R4) to search for a safe alternative restoration sequence. }
      outputs:
        decision: { type: string, nullable: false }
        blockingPermitCount: { type: number, nullable: false }
        blockingIssueKeys: { type: string, nullable: false }
        witnessPath: { type: string, nullable: false }
        alternativeDeviceId: { type: string, nullable: false }
        alternativePath: { type: string, nullable: false }
        snapshotRevision: { type: number, nullable: false }
      outputContext: zeroenergySimulation
      config:
        resource: zeroenergy-ui

    - key: evaluate-permit-gate
      name: Evaluate Zero-Energy Permit Gate
      function: action-evaluate-permit-gate
      actionVerb: GET
      description: Evaluates whether a Jira maintenance permit satisfies OSHA 1910.147 isolation, bleed, zero-energy meter, Group Lockbox, and backfeed guards.
      inputs:
        issueKey: { title: Jira Issue Key, type: string, required: true, description: Jira issue key (e.g. OPS-102). }
        requestedTransition: { title: Requested Transition, type: string, required: false, description: Optional target phase such as WORK_ACTIVE or RESTORED. }
      outputs:
        gateDecision: { type: string, nullable: false }
        permitState: { type: string, nullable: false }
        lockCount: { type: number, nullable: false }
        backfeedCount: { type: number, nullable: false }
        blockingReason: { type: string, nullable: false }
        witnessPath: { type: string, nullable: false }
        auditHash: { type: string, nullable: false }
      outputContext: zeroenergyGate
      config:
        resource: zeroenergy-ui

    - key: inspect-group-lockbox
      name: Inspect Group Lockbox Contention
      function: action-inspect-group-lockbox
      actionVerb: GET
      description: Inspects shared Group Lockbox padlocks, distinct lock holders, and release eligibility for a device or Jira issue.
      inputs:
        siteId: { title: Site ID, type: string, required: false, description: Facility site ID. }
        deviceId: { title: Device ID, type: string, required: false, description: Optional isolator ID (e.g. TB-1). }
        issueKey: { title: Jira Issue Key, type: string, required: false, description: Optional Jira issue key. }

    - key: optimize-simops-schedule
      name: Detect & Repair SIMOPS Schedule Collisions
      function: action-optimize-simops-schedule
      actionVerb: GET
      description: Detects spatial-temporal SIMOPS hazard collisions and computes an optimal conflict-free turnaround schedule without moving active work.
      inputs:
        siteId: { title: Site ID, type: string, required: false, description: Facility site ID. }
      outputs:
        status: { type: string, nullable: false }
        initialConflictCount: { type: number, nullable: false }
        repairedConflictCount: { type: number, nullable: false }
        optimalMakespanMinutes: { type: number, nullable: false }
        summary: { type: string, nullable: false }
      outputContext: zeroenergySimops
      config:
        resource: zeroenergy-ui

    - key: stage-isolation-remediation
      name: Stage Isolation Remediation Draft
      function: action-stage-isolation-remediation
      actionVerb: CREATE
      description: Stages a human-reviewable remediation plan (bleed/meter checklist, safe alternative switch order, or repaired SIMOPS window) in ZeroEnergy Studio without mutating Jira or releasing physical locks.
      inputs:
        siteId: { title: Site ID, type: string, required: false, description: Facility site ID. }
        issueKey: { title: Jira Issue Key, type: string, required: false, description: Related permit issue key. }
        remediationType: { title: Remediation Type, type: string, required: true, description: SAFE_RESTORATION | SIMOPS_REPAIR | ISOLATION_CHECKLIST. }
        rationale: { title: Rationale, type: string, required: true, description: Deterministic solver justification. }
        confirmStage: { title: Confirm Stage, type: boolean, required: true, description: Must be true to stage draft. }

  function:
    - key: zeroenergy-resolver
      handler: index.resolverHandler
    - key: zeroenergy-context-status-fn
      handler: index.issueContextStatusHandler
    - key: jql-backfeed-hazard-fn
      handler: index.jqlBackfeedHazardHandler
    - key: jql-unverified-isolation-fn
      handler: index.jqlUnverifiedIsolationHandler
    - key: jql-sharing-lock-fn
      handler: index.jqlSharingLockHandler
    - key: issue-updated-trigger-fn
      handler: index.issueUpdatedTriggerHandler
    - key: action-compute-safe-isolation
      handler: index.computeSafeIsolationAction
    - key: action-simulate-switch-action
      handler: index.simulateSwitchActionHandler
    - key: action-evaluate-permit-gate
      handler: index.evaluatePermitGateAction
    - key: action-inspect-group-lockbox
      handler: index.inspectGroupLockboxAction
    - key: action-optimize-simops-schedule
      handler: index.optimizeSimopsScheduleAction
    - key: action-stage-isolation-remediation
      handler: index.stageIsolationRemediationAction
```

> **Schema Verification Rule (Wave 0):** On first `forge lint` against the freshly registered app, verify `jira:issueContext.dynamicProperties`, `app.storage.entities`, `rovo:skill`, `rovo:mcp`, `automation:actionProvider`, and `jira:command` against live Atlassian server lint. If `dynamicProperties` requires any minor syntax adjustment on Forge's server validator, adapt immediately during Wave 0 before Wave 1 starts.

## 3. Native JQL Engine Rules (`jqlFunctions.ts`)

1. **Symbolic Mode (Infinite Scale, Zero 1,000-ID Cap):**
   - `zeroEnergyBackfeedHazard()` → `{ jql: 'zeBackfeedCount > 0 OR zePermitState = "BACKFEED_BLOCKED"' }`
   - `zeroEnergyUnverifiedIsolation()` → `{ jql: 'zePermitState in ("DRAFT", "ISOLATION_LOCKED", "UNKNOWN_UNVERIFIED") AND zeZeroEnergyVerified = "false"' }`
2. **Precomputed Bounded Mode-B (`≤ 900` IDs):**
   - `zeroEnergySharingLock("TB-1")`: Validates `deviceId` strictly against `^[A-Za-z][A-Za-z0-9_-]{0,63}$` (rejects JQL injection cleanly with `error`), reads `ze:jql-index`, filters/caps to `≤ 900` Jira numeric issue IDs (`id in (...)`), and returns `zeSiteId = "__EMPTY__"` when zero issues match (guaranteed valid JQL on any Jira site).
   - `ze:jql-index` is refreshed synchronously at the end of every safety command commit so JQL reflects lock changes immediately.

## 4. `<10ms` Fast-Exit `avi:jira:updated:issue` Trigger (`issueTrigger.ts`)

- **Zero Noise on Unbound Issues:** Immediately reads `kvs.get('ze:issue-map:' + issueId)`. If `undefined`, returns in `<10ms` without making any Jira API calls or writing storage.
- **On Bound Permits:** Checks if the Jira issue was moved to an active/done workflow category (`statusCategory.key === 'indeterminate' || 'done'`) while the permit lacks `ZERO_ENERGY_VERIFIED` or still holds active Group Lockbox locks (`lockCount > 0`). Records a `DRIFT_DETECTED` audit entry + updates `com.zeroenergy.permit` projection cleanly (`ignoreSelf: true` prevents loops) without ever breaking Jira transitions.

## 5. Auth, Permission Redaction & Stale-Write Hygiene

- **Zero Silent `asUser()` → `asApp()` Escalation:** All UI resolvers, Rovo actions, MCP handlers, and JQL lookups check Jira visibility via `asUser()`. Always rethrow `NEEDS_AUTHENTICATION_ERR` so Forge displays its native OAuth consent prompt cleanly.
- **Permission-Redacted Fail-Closed Blocking:** When an authorized safety check hits a blocking permit whose Jira issue is inaccessible (`403`/`404`) to the calling user, keep `decision: 'BLOCKED'` and accurate `blockingPermitCount`, while redacting the restricted issue's key, summary, and worker identity as `[Restricted Permit]`.
- **Guarded Jira Projections:** Before updating Jira fields or `com.zeroenergy.permit`, read live Jira issue state, verify issue ID & expected projection baseline, apply write, and re-read to confirm before marking `ze-outbox` complete.

## 6. Frozen Custom UI ↔ Backend Resolver RPC Contract (`app/src/handlers/resolverContract.ts`)

All 7 Custom UI surfaces communicate with `zeroenergy-resolver` exclusively through these typed RPC method names so backend and frontend workers never drift:

| Resolver Key | Purpose |
|---|---|
| `getBootstrap` | Returns active sites, current Jira user (`accountId`, `displayName`), compatible projects, and surface-scoped initial state (`issueKey` / `projectKey` / `facilityId`). |
| `getSiteState` | Returns full `SiteSnapshot`, computed `Gobs` & `Gproof` reachability, per-device lock summaries, staged Rovo drafts, and audit chain head. |
| `seedPresetSite` | Runs `<6s` parallel seed (`hall-4` or `process-200`) creating real Jira issues with inline `com.zeroenergy.permit` properties + atomic CAS site initialization. |
| `cleanupExampleSite` | Runs `<4s` parallel cleanup deleting unmodified `[ZeroEnergy Example]` issues and cleanly unbinding any user-owned/modified issues. |
| `searchJiraIssues` | Debounced `asUser()` search (`issue/picker` + `search/jql`) for the **Bind Existing Jira Ticket** modal. |
| `bindJiraIssue` | Binds an existing Jira issue to an equipment node/scope/SIMOPS window and projects `com.zeroenergy.permit`. |
| `unbindJiraIssue` | Removes permit binding and deletes `com.zeroenergy.permit` from the Jira issue without deleting the ticket. |
| `computeMinCut` | Runs Algorithm B (`isolation.ts`) for a selected `equipmentId` and returns `IsolationPlan`. |
| `simulateSwitch` | Pure read-only Algorithm C (`switching.ts`) returning blocking permits, 3-hop witness paths, and optional safe restoration sequence (`restoreTargetNodeId`). |
| `affixPersonalLock` | Atomic CAS command affixing the logged-in user's personal padlock to a permit's lockbox. |
| `releasePersonalLock` | Atomic CAS command releasing *only* the logged-in user's personal padlock (enforces OSHA `1910.147(e)(3)`). |
| `toggleBleedValve` | Atomic CAS command opening/closing a bleed valve (`BV4`, `BH`, `BS`) and updating residual state. |
| `recordMeterEvidence` | Atomic CAS command recording canonical decimal meter reading (`"0.0"` verifies; `> 0` logs `METER_LIVE_DETECTED` and rejects verification). |
| `transitionPermitPhase` | Atomic CAS command evaluating OSHA 1910.147 guards before moving `DRAFT → ISOLATION_LOCKED → ZERO_ENERGY_VERIFIED → WORK_ACTIVE → CLEARANCE_REQUESTED → RESTORED`. |
| `optimizeSimops` | Runs Algorithm D (`simops.ts`); `commit: false` previews before/after schedule, `commit: true` persists via CAS and updates Jira due dates/properties. |
| `updateTopology` | Validates & commits live editor changes, fault injections (`STUCK_CLOSED` / `FAILED_OPEN`), or CSV/JSON netlist imports via CAS. |
| `exportTopology` | Returns canonical JSON or RFC 4180 CSV (`record,id,payload`) export of topology only. |
| `getAuditLedger` | Reads `ze-event` blocks (`1..N`) via strongly consistent `kvs.batchGet` + runs backend SHA-256 chain verification. |
| `dismissOrApplyDraft` | Reviews, dismisses, or applies a remediation draft staged by Rovo/MCP (`stage-isolation-remediation`). |

## 7. `rovo:skill` & Companion External MCP `SKILL.md`

- `app/skills/zeroenergy-loto-skill/SKILL.md`: YAML frontmatter `name: zeroenergy-loto-safety-review` (`≤ 55` chars), deterministic 5-step safety protocol (Never guess → Compute Min-Cut / Simulate Switch → Cite exact witness + revision → Propose verified alternative → Stage draft only with `confirmStage: true`).
- `app/skills/zeroenergy-loto-skill/references/osha-1910-147-guards.md` & `references/backfeed-and-simops.md`: Compact domain guard tables loaded on demand.
- `skills/external-mcp-skill/SKILL.md`: Standalone third-party agent skill (Claude Code / Codex / Cursor) instructing external coding & ops agents how to query `https://mcp.atlassian.com/forge/<zeroenergy-uuid>` safely over Atlassian OAuth 2.1 MCP.
