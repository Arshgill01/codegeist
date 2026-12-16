import { computeDueDate, isBeforeDate, isWeekend, todayInTimezone } from './dates';
import type {
  CellDecisionKind,
  ConflictResolutionChoice,
  CounterfactualLaunchImpact,
  CounterfactualResult,
  CreationReservation,
  FieldBaseline,
  FieldDiff,
  HypotheticalStepChange,
  Launch,
  LiveIssueSnapshot,
  PlannedCell,
  RolloutPlanSummary,
  ScalarMergeOutcome,
  StepBinding,
  Template,
  TemplateStep,
  TemplateVersion,
} from './types';

export function renderStepSummary(launchName: string, stepTitle: string, isExample?: boolean): string {
  const prefix = isExample ? `[RollForward Example] ${launchName}` : `[${launchName}]`;
  return `${prefix} - ${stepTitle}`;
}

/**
 * Pure 3-way scalar merge rule:
 *   B = last acknowledged upstream value
 *   H = proposed template HEAD value
 *   L = live Jira value
 */
export function classifyScalarField<T extends string | null>(
  base: T,
  head: T,
  live: T,
): ScalarMergeOutcome {
  if (live === head) return 'CONVERGED';
  if (head === base) return 'LOCAL_PRESERVED';
  if (live === base) return 'AUTO_UPGRADE';
  return 'CONFLICT';
}

export function computeLiveFingerprint(live: LiveIssueSnapshot | null): string | null {
  if (!live) return null;
  return JSON.stringify({
    issueId: live.issueId,
    projectId: live.projectId,
    parentId: live.parentId,
    summary: live.summary,
    dueDate: live.dueDate,
    statusCategory: live.statusCategory,
    updated: live.updated,
  });
}

function describeFieldDiff<T extends string | null>(
  field: 'summary' | 'dueDate',
  outcome: ScalarMergeOutcome,
  base: T,
  head: T,
  live: T,
  baseline: FieldBaseline<T>,
): string {
  const label = field === 'summary' ? 'Title' : 'Due date';
  switch (outcome) {
    case 'CONVERGED':
      return `${label} already matches the new template (${head ?? 'none'}).`;
    case 'LOCAL_PRESERVED':
      if (baseline.retainedException) {
        return `${label} preserves prior "Keep Local" exception (${live ?? 'none'}) because template stayed at ${head ?? 'none'}.`;
      }
      return `${label} was customized locally (${live ?? 'none'}) and template did not change; local value preserved.`;
    case 'AUTO_UPGRADE':
      return `${label} was untouched since baseline (${base ?? 'none'}) and can safely update to ${head ?? 'none'}.`;
    case 'CONFLICT':
      return `Both template (${base ?? 'none'} → ${head ?? 'none'}) and live Jira (${live ?? 'none'}) changed ${label.toLowerCase()}.`;
  }
}

export interface EvaluateCellInput {
  launch: Launch;
  step: TemplateStep;
  binding: StepBinding | null;
  live: LiveIssueSnapshot | null;
  creationReservation?: CreationReservation | null;
  referenceToday?: string;
}

export function evaluateCell(input: EvaluateCellInput): PlannedCell {
  const { launch, step, binding, live, creationReservation } = input;
  const today = input.referenceToday ?? todayInTimezone(launch.timezone);
  const cellId = `${launch.id}::${step.stepId}`;
  const proposedSummary = renderStepSummary(launch.name, step.title, launch.isExample);
  const proposedDueDate = launch.supportsDueDate
    ? computeDueDate(launch.anchorDate, step.dueOffsetDays)
    : null;
  const expectedBindingRevision = binding ? (binding.revision ?? 0) : null;

  const warnings: string[] = [];
  if (proposedDueDate) {
    if (isWeekend(proposedDueDate)) {
      warnings.push(`Proposed due date ${proposedDueDate} falls on a weekend.`);
    }
    if (isBeforeDate(proposedDueDate, today)) {
      warnings.push(`Proposed due date ${proposedDueDate} is in the past (today: ${today}).`);
    }
  } else if (step.dueOffsetDays !== null && !launch.supportsDueDate) {
    warnings.push(
      `Destination project ${launch.projectKey} does not expose Due Date on ${launch.issueTypeName}; deadline changes skipped.`,
    );
  }

  // Case 1: Step is retired in template
  if (step.retired) {
    if (!binding || binding.retiredFromManagement) {
      return {
        cellId,
        launchId: launch.id,
        launchName: launch.name,
        stepId: step.stepId,
        stepTitle: step.title,
        decision: 'CONVERGED',
        issueId: binding?.issueId ?? null,
        issueKey: live?.issueKey ?? binding?.issueKey ?? null,
        webUrl: live?.webUrl,
        liveStatusName: live?.statusName ?? null,
        liveStatusCategory: live?.statusCategory ?? null,
        liveFingerprint: computeLiveFingerprint(live),
        expectedBindingRevision,
        summaryDiff: null,
        dueDateDiff: null,
        proposedSummary,
        proposedDueDate,
        warnings,
        reason: 'Step is already retired from template management.',
        requiresResolution: false,
      };
    }
    return {
      cellId,
      launchId: launch.id,
      launchName: launch.name,
      stepId: step.stepId,
      stepTitle: step.title,
      decision: 'RETIRE_STEP',
      issueId: binding.issueId,
      issueKey: live?.issueKey ?? binding.issueKey,
      webUrl: live?.webUrl,
      liveStatusName: live?.statusName ?? null,
      liveStatusCategory: live?.statusCategory ?? null,
      liveFingerprint: computeLiveFingerprint(live),
      expectedBindingRevision,
      summaryDiff: null,
      dueDateDiff: null,
      proposedSummary,
      proposedDueDate,
      warnings,
      reason:
        'Step removed from template. Proposing retirement from RollForward management without deleting the Jira issue.',
      requiresResolution: false,
    };
  }

  // Case 2: No binding exists yet -> new step obligation (guard against RESERVED/AMBIGUOUS/CREATED slots)
  if (!binding) {
    if (creationReservation && (creationReservation.state === 'AMBIGUOUS' || creationReservation.state === 'RESERVED')) {
      return {
        cellId,
        launchId: launch.id,
        launchName: launch.name,
        stepId: step.stepId,
        stepTitle: step.title,
        decision: 'STRUCTURAL_FREEZE',
        issueId: creationReservation.issueId ?? null,
        issueKey: creationReservation.issueKey ?? null,
        liveStatusName: null,
        liveStatusCategory: null,
        liveFingerprint: null,
        expectedBindingRevision: null,
        summaryDiff: null,
        dueDateDiff: null,
        proposedSummary,
        proposedDueDate,
        warnings: [
          ...warnings,
          `Previous create slot is in ${creationReservation.state} state; reconcile before retrying to avoid duplicate work.`,
        ],
        reason: `Creation slot is frozen (${creationReservation.state}) to prevent duplicate Jira issues.`,
        requiresResolution: false,
      };
    }

    return {
      cellId,
      launchId: launch.id,
      launchName: launch.name,
      stepId: step.stepId,
      stepTitle: step.title,
      decision: 'CREATE_NEW_STEP',
      issueId: creationReservation?.state === 'CREATED' ? (creationReservation.issueId ?? null) : null,
      issueKey: creationReservation?.state === 'CREATED' ? (creationReservation.issueKey ?? null) : null,
      liveStatusName: null,
      liveStatusCategory: null,
      liveFingerprint: null,
      expectedBindingRevision: null,
      summaryDiff: null,
      dueDateDiff: null,
      proposedSummary,
      proposedDueDate,
      warnings,
      reason:
        creationReservation?.state === 'CREATED' && creationReservation.issueKey
          ? `Issue ${creationReservation.issueKey} was created earlier but its binding was interrupted; Apply will repair the binding without creating a duplicate.`
          : `New template step "${step.title}" does not exist on ${launch.name} yet; will create a new Jira task.`,
      requiresResolution: false,
    };
  }

  // Case 3: Binding exists, but live Jira issue is missing or inaccessible (404 / 403)
  if (!live) {
    return {
      cellId,
      launchId: launch.id,
      launchName: launch.name,
      stepId: step.stepId,
      stepTitle: step.title,
      decision: 'MISSING_OR_INACCESSIBLE',
      issueId: binding.issueId,
      issueKey: binding.issueKey,
      liveStatusName: null,
      liveStatusCategory: null,
      liveFingerprint: null,
      expectedBindingRevision,
      summaryDiff: null,
      dueDateDiff: null,
      proposedSummary,
      proposedDueDate,
      warnings,
      reason: `Bound issue ${binding.issueKey} could not be read (deleted or inaccessible). RollForward will not silently recreate it.`,
      requiresResolution: false,
    };
  }

  const liveFingerprint = computeLiveFingerprint(live);

  // Case 4: Structural guards (project move, reparenting, unknown status)
  if (
    live.projectId !== binding.expectedProjectId ||
    live.parentId !== binding.expectedParentId ||
    live.statusCategory === 'unknown'
  ) {
    const reasons: string[] = [];
    if (live.projectId !== binding.expectedProjectId) {
      reasons.push(`issue moved out of project ${launch.projectKey}`);
    }
    if (live.parentId !== binding.expectedParentId) {
      reasons.push('issue parent hierarchy changed');
    }
    if (live.statusCategory === 'unknown') {
      reasons.push(`status category for "${live.statusName}" is unknown`);
    }
    return {
      cellId,
      launchId: launch.id,
      launchName: launch.name,
      stepId: step.stepId,
      stepTitle: step.title,
      decision: 'STRUCTURAL_FREEZE',
      issueId: live.issueId,
      issueKey: live.issueKey,
      webUrl: live.webUrl,
      liveStatusName: live.statusName,
      liveStatusCategory: live.statusCategory,
      liveFingerprint,
      expectedBindingRevision,
      summaryDiff: null,
      dueDateDiff: null,
      proposedSummary,
      proposedDueDate,
      warnings,
      reason: `Frozen for manual review: ${reasons.join('; ')}.`,
      requiresResolution: false,
    };
  }

  // Compute field-level 3-way diffs
  const summaryOutcome = classifyScalarField(
    binding.summaryBaseline.acknowledgedUpstream,
    proposedSummary,
    live.summary,
  );
  const summaryDiff: FieldDiff<string> = {
    field: 'summary',
    outcome: summaryOutcome,
    base: binding.summaryBaseline.acknowledgedUpstream,
    head: proposedSummary,
    live: live.summary,
    needsBaselineAdvancement:
      summaryOutcome === 'CONVERGED' &&
      (binding.summaryBaseline.acknowledgedUpstream !== proposedSummary ||
        Boolean(binding.summaryBaseline.retainedException)),
    retainedException: binding.summaryBaseline.retainedException,
    reason: describeFieldDiff(
      'summary',
      summaryOutcome,
      binding.summaryBaseline.acknowledgedUpstream,
      proposedSummary,
      live.summary,
      binding.summaryBaseline,
    ),
  };

  let dueDateDiff: FieldDiff<string | null> | null = null;
  if (launch.supportsDueDate) {
    const dueOutcome = classifyScalarField(
      binding.dueDateBaseline.acknowledgedUpstream,
      proposedDueDate,
      live.dueDate,
    );
    dueDateDiff = {
      field: 'dueDate',
      outcome: dueOutcome,
      base: binding.dueDateBaseline.acknowledgedUpstream,
      head: proposedDueDate,
      live: live.dueDate,
      needsBaselineAdvancement:
        dueOutcome === 'CONVERGED' &&
        (binding.dueDateBaseline.acknowledgedUpstream !== proposedDueDate ||
          Boolean(binding.dueDateBaseline.retainedException)),
      retainedException: binding.dueDateBaseline.retainedException,
      reason: describeFieldDiff(
        'dueDate',
        dueOutcome,
        binding.dueDateBaseline.acknowledgedUpstream,
        proposedDueDate,
        live.dueDate,
        binding.dueDateBaseline,
      ),
    };
  }

  const outcomes: ScalarMergeOutcome[] = [
    summaryDiff.outcome,
    ...(dueDateDiff ? [dueDateDiff.outcome] : []),
  ];
  const hasConflict = outcomes.includes('CONFLICT');
  const hasUpgrade = outcomes.includes('AUTO_UPGRADE');
  const hasLocalPreserved = outcomes.includes('LOCAL_PRESERVED');
  const needsConvergedAdvancement =
    Boolean(summaryDiff.needsBaselineAdvancement) || Boolean(dueDateDiff?.needsBaselineAdvancement);

  if (binding.retiredFromManagement) {
    warnings.push('Step was previously retired and reactivated in this template version.');
  }
  if (live.linkCount > 0 && (hasConflict || hasUpgrade)) {
    warnings.push(
      `Issue has ${live.linkCount} Jira issue link(s); review downstream schedule impact before applying.`,
    );
  }
  if (live.hasSubtasks && (hasConflict || hasUpgrade)) {
    warnings.push('Issue has subtasks; RollForward will preserve hierarchy and only patch owned fields.');
  }

  // Case 5: Completed work protection — NEVER edit or reopen Done tasks
  if (live.statusCategory === 'done') {
    const reason =
      hasConflict || hasUpgrade
        ? `Completed task (${live.statusName}) is protected from template edits. New obligations require a separate step.`
        : `Completed task (${live.statusName}) is protected and already aligned.`;
    return {
      cellId,
      launchId: launch.id,
      launchName: launch.name,
      stepId: step.stepId,
      stepTitle: step.title,
      decision: 'DONE_PROTECTED',
      issueId: live.issueId,
      issueKey: live.issueKey,
      webUrl: live.webUrl,
      liveStatusName: live.statusName,
      liveStatusCategory: live.statusCategory,
      liveFingerprint,
      expectedBindingRevision,
      summaryDiff,
      dueDateDiff,
      needsConvergedAdvancement: false,
      proposedSummary,
      proposedDueDate,
      warnings,
      reason,
      requiresResolution: false,
    };
  }

  // Case 6: No template changes to write -> CONVERGED or LOCAL_PRESERVED
  if (!hasConflict && !hasUpgrade) {
    const decision: CellDecisionKind = hasLocalPreserved ? 'LOCAL_PRESERVED' : 'CONVERGED';
    const reason = hasLocalPreserved
      ? 'Local customization preserved; template did not alter the customized field(s).'
      : needsConvergedAdvancement
        ? 'Already matches target template; Apply will record baseline convergence (no Jira write).'
        : 'Already matches the target template version.';
    return {
      cellId,
      launchId: launch.id,
      launchName: launch.name,
      stepId: step.stepId,
      stepTitle: step.title,
      decision,
      issueId: live.issueId,
      issueKey: live.issueKey,
      webUrl: live.webUrl,
      liveStatusName: live.statusName,
      liveStatusCategory: live.statusCategory,
      liveFingerprint,
      expectedBindingRevision,
      summaryDiff,
      dueDateDiff,
      needsConvergedAdvancement,
      proposedSummary,
      proposedDueDate,
      warnings,
      reason,
      requiresResolution: false,
    };
  }

  // Case 7: Conflict (explicitly note if another field has a safe upgrade!)
  if (hasConflict) {
    const conflictFields = [
      summaryDiff.outcome === 'CONFLICT' ? 'title' : null,
      dueDateDiff?.outcome === 'CONFLICT' ? 'due date' : null,
    ].filter(Boolean);
    const safeFields = [
      summaryDiff.outcome === 'AUTO_UPGRADE' ? 'title' : null,
      dueDateDiff?.outcome === 'AUTO_UPGRADE' ? 'due date' : null,
    ].filter(Boolean);
    const preservedFields = [
      summaryDiff.outcome === 'LOCAL_PRESERVED' ? 'local title' : null,
      dueDateDiff?.outcome === 'LOCAL_PRESERVED' ? 'local due date' : null,
    ].filter(Boolean);

    const extraNotes: string[] = [];
    if (safeFields.length > 0 && live.statusCategory !== 'indeterminate') {
      extraNotes.push(`Choosing Keep Local still applies the non-conflicting ${safeFields.join(' & ')} update`);
    }
    if (preservedFields.length > 0) {
      extraNotes.push(`${preservedFields.join(', ')} stays untouched`);
    }
    const suffix = extraNotes.length > 0 ? ` (${extraNotes.join('; ')})` : '';

    return {
      cellId,
      launchId: launch.id,
      launchName: launch.name,
      stepId: step.stepId,
      stepTitle: step.title,
      decision: 'CONFLICT',
      issueId: live.issueId,
      issueKey: live.issueKey,
      webUrl: live.webUrl,
      liveStatusName: live.statusName,
      liveStatusCategory: live.statusCategory,
      liveFingerprint,
      expectedBindingRevision,
      summaryDiff,
      dueDateDiff,
      needsConvergedAdvancement,
      proposedSummary,
      proposedDueDate,
      warnings:
        live.statusCategory === 'indeterminate'
          ? [...warnings, `Task is currently "${live.statusName}" (In Progress); Keep Local preserves the whole task.`]
          : warnings,
      reason: `3-way conflict on ${conflictFields.join(' & ')}${suffix}. Choose Keep Local, Apply Template, or Skip.`,
      requiresResolution: true,
    };
  }

  // Case 8: Template-only upgrade on an In Progress issue -> protect from silent auto-mutation
  if (live.statusCategory === 'indeterminate') {
    return {
      cellId,
      launchId: launch.id,
      launchName: launch.name,
      stepId: step.stepId,
      stepTitle: step.title,
      decision: 'IN_PROGRESS_REVIEW',
      issueId: live.issueId,
      issueKey: live.issueKey,
      webUrl: live.webUrl,
      liveStatusName: live.statusName,
      liveStatusCategory: live.statusCategory,
      liveFingerprint,
      expectedBindingRevision,
      summaryDiff,
      dueDateDiff,
      needsConvergedAdvancement,
      proposedSummary,
      proposedDueDate,
      warnings,
      reason: `Task is "${live.statusName}" (In Progress). Protected from automatic mutation until you confirm Apply or Keep Local.`,
      requiresResolution: true,
    };
  }

  // Case 9: Safe fast-forward upgrade on a `new` issue
  const upgradingFields = [
    summaryDiff.outcome === 'AUTO_UPGRADE' ? 'title' : null,
    dueDateDiff?.outcome === 'AUTO_UPGRADE' ? `due date → ${proposedDueDate ?? 'none'}` : null,
  ].filter(Boolean);
  const keptFields = [
    summaryDiff.outcome === 'LOCAL_PRESERVED' ? 'custom title' : null,
    dueDateDiff?.outcome === 'LOCAL_PRESERVED' ? 'custom due date' : null,
  ].filter(Boolean);

  return {
    cellId,
    launchId: launch.id,
    launchName: launch.name,
    stepId: step.stepId,
    stepTitle: step.title,
    decision: 'AUTO_UPGRADE',
    issueId: live.issueId,
    issueKey: live.issueKey,
    webUrl: live.webUrl,
    liveStatusName: live.statusName,
    liveStatusCategory: live.statusCategory,
    liveFingerprint,
    expectedBindingRevision,
    summaryDiff,
    dueDateDiff,
    needsConvergedAdvancement,
    proposedSummary,
    proposedDueDate,
    warnings,
    reason:
      keptFields.length > 0
        ? `Ready to update ${upgradingFields.join(' & ')} while preserving ${keptFields.join(' & ')}.`
        : `Ready to update ${upgradingFields.join(' & ')}.`,
    requiresResolution: false,
  };
}

export function summarizePlannedCells(cells: PlannedCell[]): RolloutPlanSummary {
  let createNew = 0;
  let autoUpgrade = 0;
  let conflicts = 0;
  let unresolvedConflicts = 0;
  let inProgressReview = 0;
  let doneProtected = 0;
  let localPreserved = 0;
  let converged = 0;
  let retireStep = 0;
  let blocked = 0;
  let executableOps = 0;

  for (const c of cells) {
    switch (c.decision) {
      case 'CREATE_NEW_STEP':
        createNew += 1;
        executableOps += 1;
        break;
      case 'AUTO_UPGRADE':
        autoUpgrade += 1;
        executableOps += 1;
        break;
      case 'CONFLICT':
        conflicts += 1;
        if (!c.resolution) {
          unresolvedConflicts += 1;
        } else if (c.resolution !== 'SKIP') {
          executableOps += 1;
        }
        break;
      case 'IN_PROGRESS_REVIEW':
        inProgressReview += 1;
        if (!c.resolution) {
          unresolvedConflicts += 1;
        } else if (c.resolution !== 'SKIP') {
          executableOps += 1;
        }
        break;
      case 'DONE_PROTECTED':
        doneProtected += 1;
        break;
      case 'LOCAL_PRESERVED':
        localPreserved += 1;
        if (c.needsConvergedAdvancement) executableOps += 1;
        break;
      case 'CONVERGED':
        converged += 1;
        if (c.needsConvergedAdvancement) executableOps += 1;
        break;
      case 'RETIRE_STEP':
        retireStep += 1;
        executableOps += 1;
        break;
      case 'MISSING_OR_INACCESSIBLE':
      case 'STRUCTURAL_FREEZE':
        blocked += 1;
        break;
    }
  }

  return {
    totalCells: cells.length,
    createNew,
    autoUpgrade,
    conflicts,
    unresolvedConflicts,
    inProgressReview,
    doneProtected,
    localPreserved,
    converged,
    retireStep,
    blocked,
    executableOps,
  };
}

/**
 * Advances stored field baseline after a decision is executed or acknowledged.
 * - On APPLY_TEMPLATE / AUTO_UPGRADE / CONVERGED: acknowledgedUpstream = head, clears retainedException.
 * - On KEEP_LOCAL: acknowledgedUpstream = head (the REJECTED template value!),
 *   retaining the local value in Jira and recording retainedException so subsequent versions
 *   do NOT re-nag unless the template changes that field AGAIN.
 */
export function advanceBaselineAfterDecision<T extends string | null>(
  current: FieldBaseline<T>,
  head: T,
  live: T,
  choice: ConflictResolutionChoice | 'AUTO_UPGRADE' | 'CONVERGED',
  meta: { decidedAt: string; decidedBy: string; targetVersion: number },
): FieldBaseline<T> {
  if (choice === 'SKIP') {
    return current;
  }
  if (choice === 'KEEP_LOCAL') {
    return {
      acknowledgedUpstream: head,
      lastUpdatedAt: meta.decidedAt,
      retainedException: {
        rejectedUpstream: head,
        keptLocalAtDecision: live,
        decidedAt: meta.decidedAt,
        decidedBy: meta.decidedBy,
        targetVersion: meta.targetVersion,
      },
    };
  }
  return {
    acknowledgedUpstream: head,
    lastUpdatedAt: meta.decidedAt,
  };
}

/**
 * Computes field-separated actions for a cell:
 * - `patch`: minimal Jira field update (only approved fields; never touches LOCAL_PRESERVED or CONVERGED)
 * - `keepLocalFields`: fields where KEEP_LOCAL should advance upstream baseline without writing Jira
 *
 * Notice mixed-field handling (H1):
 * If `summary=AUTO_UPGRADE` and `dueDate=CONFLICT` on a `new` task and user chooses `KEEP_LOCAL`:
 *   - `dueDate` goes to `keepLocalFields` (local deadline preserved, exception recorded)
 *   - `summary` goes to `patch` (non-conflicting title upgrade still applies!)
 * On an `indeterminate` (In Progress) task, `KEEP_LOCAL` protects the whole task (patch is null).
 */
export function computeCellExecutionPlan(cell: PlannedCell): {
  patch: { summary?: string; duedate?: string | null } | null;
  keepLocalFields: Array<'summary' | 'dueDate'>;
} {
  const patch: { summary?: string; duedate?: string | null } = {};
  const keepLocalFields: Array<'summary' | 'dueDate'> = [];

  if (cell.decision === 'AUTO_UPGRADE') {
    if (cell.summaryDiff?.outcome === 'AUTO_UPGRADE') patch.summary = cell.summaryDiff.head;
    if (cell.dueDateDiff?.outcome === 'AUTO_UPGRADE') patch.duedate = cell.dueDateDiff.head;
  } else if (cell.decision === 'IN_PROGRESS_REVIEW') {
    if (cell.resolution === 'APPLY_TEMPLATE') {
      if (cell.summaryDiff?.outcome === 'AUTO_UPGRADE') patch.summary = cell.summaryDiff.head;
      if (cell.dueDateDiff?.outcome === 'AUTO_UPGRADE') patch.duedate = cell.dueDateDiff.head;
    } else if (cell.resolution === 'KEEP_LOCAL') {
      if (cell.summaryDiff?.outcome === 'AUTO_UPGRADE') keepLocalFields.push('summary');
      if (cell.dueDateDiff?.outcome === 'AUTO_UPGRADE') keepLocalFields.push('dueDate');
    }
  } else if (cell.decision === 'CONFLICT') {
    if (cell.resolution === 'APPLY_TEMPLATE') {
      if (
        cell.summaryDiff &&
        (cell.summaryDiff.outcome === 'AUTO_UPGRADE' || cell.summaryDiff.outcome === 'CONFLICT')
      ) {
        patch.summary = cell.summaryDiff.head;
      }
      if (
        cell.dueDateDiff &&
        (cell.dueDateDiff.outcome === 'AUTO_UPGRADE' || cell.dueDateDiff.outcome === 'CONFLICT')
      ) {
        patch.duedate = cell.dueDateDiff.head;
      }
    } else if (cell.resolution === 'KEEP_LOCAL') {
      const isInProgress = cell.liveStatusCategory === 'indeterminate';
      if (cell.summaryDiff?.outcome === 'CONFLICT') {
        keepLocalFields.push('summary');
      } else if (cell.summaryDiff?.outcome === 'AUTO_UPGRADE') {
        if (isInProgress) keepLocalFields.push('summary');
        else patch.summary = cell.summaryDiff.head;
      }
      if (cell.dueDateDiff?.outcome === 'CONFLICT') {
        keepLocalFields.push('dueDate');
      } else if (cell.dueDateDiff?.outcome === 'AUTO_UPGRADE') {
        if (isInProgress) keepLocalFields.push('dueDate');
        else patch.duedate = cell.dueDateDiff.head;
      }
    }
  }

  return {
    patch: Object.keys(patch).length > 0 ? patch : null,
    keepLocalFields,
  };
}

export function computeApprovedPatch(cell: PlannedCell): {
  summary?: string;
  duedate?: string | null;
} | null {
  return computeCellExecutionPlan(cell).patch;
}

/**
 * Pure counterfactual preflight simulator shared by UI, Rovo Agent, and rovo:mcp.
 */
export function simulateHypotheticalChange(params: {
  template: Template;
  currentVersion: TemplateVersion;
  launches: Launch[];
  bindingsByLaunchStep: Map<string, StepBinding>;
  liveByIssueId: Map<string, LiveIssueSnapshot>;
  change: HypotheticalStepChange;
  referenceToday?: string;
}): CounterfactualResult {
  const { template, currentVersion, launches, bindingsByLaunchStep, liveByIssueId, change } = params;

  let virtualStep: TemplateStep;
  let proposalDescription: string;
  let targetField: 'summary' | 'dueDate' | 'newStep' = 'dueDate';

  if (change.isNewStep || !change.stepId) {
    const title = (change.title ?? 'New required step').trim();
    const dueOffsetDays = change.dueOffsetDays ?? null;
    targetField = 'newStep';
    virtualStep = {
      stepId: `hypothetical::${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
      title,
      dueOffsetDays,
      required: true,
    };
    proposalDescription = `Add new step "${title}" (${dueOffsetDays === null ? 'no deadline' : `T${dueOffsetDays >= 0 ? `+${dueOffsetDays}` : dueOffsetDays}d`})`;
  } else {
    const existing = currentVersion.steps.find((s) => s.stepId === change.stepId);
    if (!existing) {
      throw new Error(`Step "${change.stepId}" not found in template v${currentVersion.version}.`);
    }
    virtualStep = {
      ...existing,
      title: change.title !== undefined ? change.title : existing.title,
      dueOffsetDays:
        change.dueOffsetDays !== undefined ? change.dueOffsetDays : existing.dueOffsetDays,
    };
    const parts: string[] = [];
    const titleChanged = change.title !== undefined && change.title !== existing.title;
    const dueChanged =
      change.dueOffsetDays !== undefined && change.dueOffsetDays !== existing.dueOffsetDays;
    if (titleChanged) {
      parts.push(`rename "${existing.title}" → "${change.title}"`);
    }
    if (dueChanged && change.dueOffsetDays !== undefined) {
      const fmt = (v: number | null) => (v === null ? 'none' : `T${v >= 0 ? `+${v}` : v}d`);
      parts.push(`deadline ${fmt(existing.dueOffsetDays)} → ${fmt(change.dueOffsetDays)}`);
    }
    targetField = dueChanged ? 'dueDate' : titleChanged ? 'summary' : 'dueDate';
    proposalDescription =
      parts.length > 0
        ? `Modify "${existing.title}": ${parts.join(', ')}`
        : `Inspect current status of "${existing.title}"`;
  }

  const impacts: CounterfactualLaunchImpact[] = [];
  const summary = {
    safeAutoUpgrades: 0,
    newTasksToCreate: 0,
    conflicts: 0,
    inProgressReview: 0,
    doneProtected: 0,
    localPreservedOrConverged: 0,
    blockedOrMissing: 0,
  };

  for (const launch of launches) {
    const binding = bindingsByLaunchStep.get(`${launch.id}::${virtualStep.stepId}`) ?? null;
    const live = binding ? (liveByIssueId.get(binding.issueId) ?? null) : null;
    const cell = evaluateCell({
      launch,
      step: virtualStep,
      binding,
      live,
      referenceToday: params.referenceToday,
    });

    // Always return evidence matching the field actually simulated (fixes M2: never return title 3x when simulating deadline!).
    let baseValue: string | null = null;
    let liveValue: string | null = null;
    let proposedValue: string | null = null;
    if (targetField === 'dueDate' && cell.dueDateDiff) {
      baseValue = cell.dueDateDiff.base;
      liveValue = cell.dueDateDiff.live;
      proposedValue = cell.dueDateDiff.head;
    } else if (targetField === 'summary' && cell.summaryDiff) {
      baseValue = cell.summaryDiff.base;
      liveValue = cell.summaryDiff.live;
      proposedValue = cell.summaryDiff.head;
    } else {
      proposedValue = cell.proposedDueDate ?? cell.proposedSummary;
    }

    impacts.push({
      launchId: launch.id,
      launchName: launch.name,
      anchorDate: launch.anchorDate,
      decision: cell.decision,
      issueKey: cell.issueKey,
      liveStatusName: cell.liveStatusName,
      inspectedField: targetField,
      baseValue,
      liveValue,
      proposedValue,
      reason: cell.reason,
      warnings: cell.warnings,
    });

    switch (cell.decision) {
      case 'AUTO_UPGRADE':
        summary.safeAutoUpgrades += 1;
        break;
      case 'CREATE_NEW_STEP':
        summary.newTasksToCreate += 1;
        break;
      case 'CONFLICT':
        summary.conflicts += 1;
        break;
      case 'IN_PROGRESS_REVIEW':
        summary.inProgressReview += 1;
        break;
      case 'DONE_PROTECTED':
        summary.doneProtected += 1;
        break;
      case 'LOCAL_PRESERVED':
      case 'CONVERGED':
      case 'RETIRE_STEP':
        summary.localPreservedOrConverged += 1;
        break;
      case 'MISSING_OR_INACCESSIBLE':
      case 'STRUCTURAL_FREEZE':
        summary.blockedOrMissing += 1;
        break;
    }
  }

  return {
    templateId: template.id,
    templateName: template.name,
    currentVersion: currentVersion.version,
    proposalDescription,
    impacts,
    summary,
  };
}
