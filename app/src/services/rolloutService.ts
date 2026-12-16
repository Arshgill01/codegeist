import crypto from 'node:crypto';
import {
  advanceBaselineAfterDecision,
  computeCellExecutionPlan,
  computeLiveFingerprint,
  evaluateCell,
  summarizePlannedCells,
} from '../domain/mergeEngine';
import type {
  AuditReceipt,
  ConflictResolutionChoice,
  LiveIssueSnapshot,
  OperationRecord,
  PlannedCell,
  RolloutPlan,
  StepBinding,
} from '../domain/types';
import {
  type LiveIssueFetchResult,
  bulkFetchLiveIssues,
  createBoundIssue,
  getCurrentCaller,
  getLiveIssueDetailed,
  patchJiraIssue,
} from '../jira/jiraAdapter';
import {
  acquirePlanExecutionLock,
  deleteCreationReservation,
  getBinding,
  getBindingsForMatrix,
  getCreationReservationsForMatrix,
  getLaunch,
  getPlan,
  getReceipt,
  getTemplate,
  getTemplateVersion,
  listLaunches,
  releasePlanExecutionLock,
  reserveCreationSlot,
  saveBinding,
  savePlan,
  saveReceipt,
  updateCreationReservation,
} from '../storage/store';

function buildOperationForCell(cell: PlannedCell, now: string): OperationRecord | null {
  const baseOp = {
    operationId: `op-${crypto.randomUUID()}`,
    cellId: cell.cellId,
    launchId: cell.launchId,
    launchName: cell.launchName,
    stepId: cell.stepId,
    stepTitle: cell.stepTitle,
    issueId: cell.issueId,
    issueKey: cell.issueKey,
    webUrl: cell.webUrl,
    expectedFingerprint: cell.liveFingerprint,
    expectedBindingRevision: cell.expectedBindingRevision,
    attempts: 0,
    updatedAt: now,
  };

  if (cell.decision === 'CREATE_NEW_STEP') {
    return {
      ...baseOp,
      kind: 'CREATE_ISSUE',
      state: 'PLANNED',
      patchFields: {
        summary: cell.proposedSummary,
        ...(cell.proposedDueDate ? { duedate: cell.proposedDueDate } : {}),
      },
      message: cell.issueKey
        ? `Repair binding for previously created issue ${cell.issueKey}`
        : `Create new task "${cell.proposedSummary}"`,
    };
  }

  if (cell.decision === 'AUTO_UPGRADE') {
    const exec = computeCellExecutionPlan(cell);
    if (!exec.patch) return null;
    return {
      ...baseOp,
      kind: 'PATCH_ISSUE',
      state: 'PLANNED',
      patchFields: exec.patch,
      beforeSnapshot: {
        summary: cell.summaryDiff?.live,
        dueDate: cell.dueDateDiff?.live,
        statusName: cell.liveStatusName ?? undefined,
      },
      message: cell.reason,
    };
  }

  if (cell.decision === 'CONFLICT' || cell.decision === 'IN_PROGRESS_REVIEW') {
    if (!cell.resolution || cell.resolution === 'SKIP') {
      return {
        ...baseOp,
        kind: 'NOOP',
        state: cell.resolution === 'SKIP' ? 'SKIPPED' : 'BLOCKED',
        message:
          cell.resolution === 'SKIP'
            ? 'Skipped by user.'
            : 'Awaiting explicit conflict / In Progress resolution.',
      };
    }

    const exec = computeCellExecutionPlan(cell);
    const beforeSnapshot = {
      summary: cell.summaryDiff?.live,
      dueDate: cell.dueDateDiff?.live,
      statusName: cell.liveStatusName ?? undefined,
    };

    if (exec.patch && exec.keepLocalFields.length > 0) {
      return {
        ...baseOp,
        kind: 'PATCH_AND_KEEP_LOCAL',
        state: 'PLANNED',
        patchFields: exec.patch,
        keepLocalFields: exec.keepLocalFields,
        beforeSnapshot,
        message: `Keep local ${exec.keepLocalFields.join(' & ')} while applying non-conflicting template update on ${cell.issueKey}.`,
      };
    }

    if (exec.patch) {
      return {
        ...baseOp,
        kind: 'PATCH_ISSUE',
        state: 'PLANNED',
        patchFields: exec.patch,
        beforeSnapshot,
        message: `Apply approved template override on ${cell.issueKey}.`,
      };
    }

    if (exec.keepLocalFields.length > 0) {
      return {
        ...baseOp,
        kind: 'ACKNOWLEDGE_LOCAL',
        state: 'PLANNED',
        keepLocalFields: exec.keepLocalFields,
        beforeSnapshot,
        message:
          'Record "Keep Local" exception and advance upstream baseline without touching Jira.',
      };
    }

    return null;
  }

  if (
    (cell.decision === 'CONVERGED' || cell.decision === 'LOCAL_PRESERVED') &&
    cell.needsConvergedAdvancement
  ) {
    return {
      ...baseOp,
      kind: 'ADVANCE_CONVERGED',
      state: 'PLANNED',
      beforeSnapshot: {
        summary: cell.summaryDiff?.live,
        dueDate: cell.dueDateDiff?.live,
        statusName: cell.liveStatusName ?? undefined,
      },
      message: `Advance baseline to match converged live Jira state on ${cell.issueKey} (zero Jira writes).`,
    };
  }

  if (cell.decision === 'RETIRE_STEP') {
    return {
      ...baseOp,
      kind: 'RETIRE_MANAGEMENT',
      state: 'PLANNED',
      message: 'Mark binding retired from RollForward management (Jira issue stays intact).',
    };
  }

  if (cell.decision === 'MISSING_OR_INACCESSIBLE' || cell.decision === 'STRUCTURAL_FREEZE') {
    return {
      ...baseOp,
      kind: 'BLOCKED_CELL',
      state: 'BLOCKED',
      message: cell.reason,
    };
  }

  return null;
}

function checkBindingGuard(
  binding: StepBinding,
  op: OperationRecord,
  targetVersion: number,
): string | null {
  const currentRev = binding.revision ?? 0;
  if (op.expectedBindingRevision !== null && currentRev !== op.expectedBindingRevision) {
    return `RollForward baseline changed after preview (binding rev ${currentRev} vs preview rev ${op.expectedBindingRevision}). Re-scan before applying.`;
  }
  const ackVer = binding.lastAcknowledgedVersion ?? binding.createdVersion ?? 0;
  if (ackVer > targetVersion) {
    return `Binding already acknowledged template v${ackVer}; refusing regression to v${targetVersion}.`;
  }
  return null;
}

function verifyPatchedFields(
  res: LiveIssueFetchResult,
  patchFields: { summary?: string; duedate?: string | null },
): { ok: true; snapshot: LiveIssueSnapshot } | { ok: false; reason: string } {
  if (res.status !== 'OK' || !res.snapshot) {
    return {
      ok: false,
      reason: `post-write read failed (${res.status} HTTP ${res.httpStatus}${res.error ? `: ${res.error}` : ''})`,
    };
  }
  const snap = res.snapshot;
  if (patchFields.summary !== undefined && snap.summary !== patchFields.summary) {
    return {
      ok: false,
      reason: `expected title "${patchFields.summary}" but Jira returned "${snap.summary}"`,
    };
  }
  if (patchFields.duedate !== undefined && snap.dueDate !== patchFields.duedate) {
    return {
      ok: false,
      reason: `expected due date "${patchFields.duedate ?? 'none'}" but Jira returned "${snap.dueDate ?? 'none'}"`,
    };
  }
  return { ok: true, snapshot: snap };
}

export async function buildRolloutPreview(
  templateId: string,
  targetVersion?: number,
): Promise<RolloutPlan> {
  const caller = await getCurrentCaller();
  const template = await getTemplate(templateId);
  if (!template) {
    throw new Error(`Template "${templateId}" not found.`);
  }
  if (template.ownerAccountId !== caller.accountId) {
    throw new Error('Only the template owner can preview rollouts for this template.');
  }

  const versionNum = targetVersion ?? template.latestVersion;
  const version = await getTemplateVersion(template.id, versionNum);
  if (!version) {
    throw new Error(`Template version v${versionNum} not found.`);
  }

  const launches = await listLaunches(template.id);
  const stepIds = version.steps.map((s) => s.stepId);
  const bindings = await getBindingsForMatrix(launches, stepIds);
  const reservations = await getCreationReservationsForMatrix(launches, stepIds);

  const issueIds = Array.from(bindings.values()).map((b) => b.issueId);
  const liveByIssueId = await bulkFetchLiveIssues(issueIds, caller.siteBaseUrl);

  const cells: PlannedCell[] = [];
  for (const launch of launches) {
    for (const step of version.steps) {
      const key = `${launch.id}::${step.stepId}`;
      const binding = bindings.get(key) ?? null;
      const live = binding ? (liveByIssueId.get(binding.issueId) ?? null) : null;
      const reservation = reservations.get(key) ?? null;

      cells.push(
        evaluateCell({
          launch,
          step,
          binding,
          live,
          creationReservation: reservation,
        }),
      );
    }
  }

  const now = new Date().toISOString();
  const operations = cells
    .map((c) => buildOperationForCell(c, now))
    .filter((o): o is OperationRecord => Boolean(o));

  const plan: RolloutPlan = {
    planId: `plan-${crypto.randomUUID()}`,
    templateId: template.id,
    templateName: template.name,
    targetVersion: version.version,
    actorAccountId: caller.accountId,
    createdAt: now,
    updatedAt: now,
    status: 'PREVIEW',
    cells,
    summary: summarizePlannedCells(cells),
    operations,
  };

  await savePlan(plan);
  return plan;
}

export async function setCellResolution(
  planId: string,
  cellId: string,
  choice: ConflictResolutionChoice,
): Promise<RolloutPlan> {
  const caller = await getCurrentCaller();
  const plan = await getPlan(planId);
  if (!plan) {
    throw new Error(`Rollout plan "${planId}" not found.`);
  }
  if (plan.actorAccountId !== caller.accountId) {
    throw new Error('Only the actor who created this preview plan can resolve conflicts on it.');
  }
  if (plan.status !== 'PREVIEW') {
    throw new Error('Cannot change conflict resolutions after rollout execution has started.');
  }

  const cell = plan.cells.find((c) => c.cellId === cellId);
  if (!cell) {
    throw new Error(`Cell "${cellId}" not found in plan.`);
  }
  if (cell.decision !== 'CONFLICT' && cell.decision !== 'IN_PROGRESS_REVIEW') {
    throw new Error(`Cell "${cellId}" (${cell.decision}) does not accept conflict resolution.`);
  }

  cell.resolution = choice;
  const now = new Date().toISOString();
  const rebuilt = buildOperationForCell(cell, now);

  const existingIdx = plan.operations.findIndex((o) => o.cellId === cellId);
  if (existingIdx >= 0) {
    if (rebuilt) {
      plan.operations[existingIdx] = rebuilt;
    } else {
      plan.operations.splice(existingIdx, 1);
    }
  } else if (rebuilt) {
    plan.operations.push(rebuilt);
  }

  plan.summary = summarizePlannedCells(plan.cells);
  plan.updatedAt = now;
  await savePlan(plan, false);
  return plan;
}

/**
 * Resumable bounded rollout batch execution (stays safely within Forge's 25s UI resolver limit).
 * Hardened invariants:
 * - Exclusive plan execution lock (`FAIL_IF_EXISTS` with 45s TTL) prevents duplicate concurrent apply loops (C2).
 * - Terminal plans (`COMPLETED` / `COMPLETED_WITH_ISSUES`) return existing receipt without re-running (C2).
 * - Blocks Apply while unresolved conflicts or In Progress reviews exist (H9).
 * - Refuses plans targeting older versions than `template.latestVersion`, and checks `binding.revision` & `lastAcknowledgedVersion` (H3).
 * - Checkpoints plan after every individual operation (C2).
 * - Verifies post-write Jira fields strictly before marking VERIFIED or advancing baselines (C1).
 * - Separates mixed-field Keep Local + safe field patch cleanly (H1) and advances converged baselines (H2).
 */
export async function applyNextBatch(
  planId: string,
  maxOps = 4,
): Promise<{ plan: RolloutPlan; processedInBatch: number; done: boolean; receipt?: AuditReceipt }> {
  const caller = await getCurrentCaller();
  const initialPlan = await getPlan(planId);
  if (!initialPlan) {
    throw new Error(`Rollout plan "${planId}" not found.`);
  }
  if (initialPlan.actorAccountId !== caller.accountId) {
    throw new Error('Only the actor who created this rollout plan can apply it.');
  }

  if (initialPlan.status === 'COMPLETED' || initialPlan.status === 'COMPLETED_WITH_ISSUES') {
    const existingReceipt = initialPlan.receiptId
      ? ((await getReceipt(initialPlan.receiptId)) ?? undefined)
      : undefined;
    return { plan: initialPlan, processedInBatch: 0, done: true, receipt: existingReceipt };
  }

  const template = await getTemplate(initialPlan.templateId);
  if (!template) {
    throw new Error(`Template "${initialPlan.templateId}" not found.`);
  }
  if (initialPlan.targetVersion < template.latestVersion) {
    throw new Error(
      `Plan targets v${initialPlan.targetVersion}, but template "${template.name}" is now at v${template.latestVersion}. Refresh preview before applying.`,
    );
  }

  if (initialPlan.summary.unresolvedConflicts > 0) {
    throw new Error(
      `Resolve or skip all ${initialPlan.summary.unresolvedConflicts} conflict / In Progress item(s) before applying this rollout.`,
    );
  }

  const version = await getTemplateVersion(initialPlan.templateId, initialPlan.targetVersion);
  if (!version) {
    throw new Error(`Template version v${initialPlan.targetVersion} not found.`);
  }

  const holderId = crypto.randomUUID();
  const locked = await acquirePlanExecutionLock(initialPlan.planId, holderId);
  if (!locked) {
    throw new Error(
      'This rollout plan is already being applied by another request. Wait a moment and retry.',
    );
  }

  try {
    // Re-read inside lock so we operate on the freshest checkpoint
    const plan = await getPlan(planId);
    if (!plan) {
      throw new Error(`Rollout plan "${planId}" not found.`);
    }
    if (plan.status === 'COMPLETED' || plan.status === 'COMPLETED_WITH_ISSUES') {
      const existingReceipt = plan.receiptId
        ? ((await getReceipt(plan.receiptId)) ?? undefined)
        : undefined;
      return { plan, processedInBatch: 0, done: true, receipt: existingReceipt };
    }
    if (plan.summary.unresolvedConflicts > 0) {
      throw new Error(
        `Resolve or skip all ${plan.summary.unresolvedConflicts} conflict / In Progress item(s) before applying this rollout.`,
      );
    }

    plan.status = 'APPLYING';
    const checkpoint = async () => {
      plan.updatedAt = new Date().toISOString();
      await savePlan(plan, false);
    };

    const pending = plan.operations.filter((o) => o.state === 'PLANNED');
    const slice = pending.slice(0, Math.max(1, Math.min(maxOps, 6)));

    for (const op of slice) {
      const cell = plan.cells.find((c) => c.cellId === op.cellId);
      const step = version.steps.find((s) => s.stepId === op.stepId);
      const launch = await getLaunch(op.launchId);
      const now = new Date().toISOString();
      op.attempts += 1;
      op.updatedAt = now;

      if (!cell || !step || !launch) {
        op.state = 'BLOCKED';
        op.message = 'Missing launch, step, or cell metadata; operation halted.';
        await checkpoint();
        continue;
      }

      // 1. CREATE_ISSUE with atomic FAIL_IF_EXISTS slot reservation & interrupted-binding recovery (C3)
      if (op.kind === 'CREATE_ISSUE') {
        const existingBinding = await getBinding(launch.id, step.stepId);
        if (existingBinding) {
          op.state = 'VERIFIED';
          op.issueId = existingBinding.issueId;
          op.issueKey = existingBinding.issueKey;
          op.webUrl = caller.siteBaseUrl
            ? `${caller.siteBaseUrl}/browse/${existingBinding.issueKey}`
            : undefined;
          op.message = `Binding already exists for ${existingBinding.issueKey}; prevented duplicate creation.`;
          await checkpoint();
          continue;
        }

        op.state = 'CLAIMED';
        const creationId = op.operationId;
        const reservation = await reserveCreationSlot({
          launchId: launch.id,
          stepId: step.stepId,
          creationId,
          state: 'RESERVED',
          updatedAt: now,
        });

        if (!reservation.acquired) {
          if (reservation.existing?.state === 'CREATED' && reservation.existing.issueId) {
            const recovered = await getLiveIssueDetailed(
              reservation.existing.issueId,
              caller.siteBaseUrl,
            );
            if (recovered.status === 'OK' && recovered.snapshot) {
              const snap = recovered.snapshot;
              const repairedAt = new Date().toISOString();
              await saveBinding({
                launchId: launch.id,
                stepId: step.stepId,
                issueId: snap.issueId,
                issueKey: snap.issueKey,
                expectedProjectId: launch.projectId,
                expectedParentId: snap.parentId,
                revision: 1,
                lastAcknowledgedVersion: plan.targetVersion,
                summaryBaseline: {
                  acknowledgedUpstream: cell.proposedSummary,
                  lastUpdatedAt: repairedAt,
                },
                dueDateBaseline: {
                  acknowledgedUpstream: cell.proposedDueDate,
                  lastUpdatedAt: repairedAt,
                },
                dueOffsetRuleAtAck: step.dueOffsetDays,
                createdVersion: plan.targetVersion,
              });
              op.state = 'VERIFIED';
              op.issueId = snap.issueId;
              op.issueKey = snap.issueKey;
              op.webUrl = snap.webUrl;
              op.afterSnapshot = {
                summary: snap.summary,
                dueDate: snap.dueDate,
                statusName: snap.statusName,
              };
              op.message = `Repaired missing binding for previously created issue ${snap.issueKey} without creating a duplicate.`;
            } else {
              op.state = 'UNKNOWN_OUTCOME';
              op.issueId = reservation.existing.issueId;
              op.issueKey = reservation.existing.issueKey ?? null;
              op.message = `Issue ${reservation.existing.issueKey ?? reservation.existing.issueId} was created earlier but could not be verified (${recovered.status}); binding not repaired.`;
            }
          } else {
            op.state = 'BLOCKED';
            op.message = `Creation slot already reserved (${reservation.existing?.state ?? 'unknown'}); refused duplicate POST.`;
          }
          await checkpoint();
          continue;
        }

        op.state = 'SENT';
        const created = await createBoundIssue({
          projectId: launch.projectId,
          issueTypeId: launch.issueTypeId,
          summary: cell.proposedSummary,
          dueDate: cell.proposedDueDate,
          launchId: launch.id,
          stepId: step.stepId,
          creationId,
        });

        if (!created.ok || !created.issueId || !created.issueKey) {
          if (created.status === 0 || created.status >= 500) {
            await updateCreationReservation({
              launchId: launch.id,
              stepId: step.stepId,
              creationId,
              state: 'AMBIGUOUS',
              updatedAt: new Date().toISOString(),
            });
            op.state = 'UNKNOWN_OUTCOME';
            op.message = `Jira create returned ambiguous network/5xx error (${created.error ?? created.status}). Slot frozen to prevent duplicates.`;
          } else if (created.status === 429) {
            await deleteCreationReservation(launch.id, step.stepId);
            op.state = 'RETRY_WAIT';
            op.message = `Jira rate-limited issue creation (HTTP 429). Retry after ${created.retryAfterSeconds ?? 5}s.`;
          } else {
            await deleteCreationReservation(launch.id, step.stepId);
            op.state = 'BLOCKED';
            op.message = `Jira rejected issue creation (HTTP ${created.status}): ${created.error ?? 'unknown error'}`;
          }
          await checkpoint();
          continue;
        }

        const doneAt = new Date().toISOString();
        await updateCreationReservation({
          launchId: launch.id,
          stepId: step.stepId,
          creationId,
          state: 'CREATED',
          issueId: created.issueId,
          issueKey: created.issueKey,
          updatedAt: doneAt,
        });

        const newBinding: StepBinding = {
          launchId: launch.id,
          stepId: step.stepId,
          issueId: created.issueId,
          issueKey: created.issueKey,
          expectedProjectId: launch.projectId,
          expectedParentId: null,
          revision: 1,
          lastAcknowledgedVersion: plan.targetVersion,
          summaryBaseline: {
            acknowledgedUpstream: cell.proposedSummary,
            lastUpdatedAt: doneAt,
          },
          dueDateBaseline: {
            acknowledgedUpstream: cell.proposedDueDate,
            lastUpdatedAt: doneAt,
          },
          dueOffsetRuleAtAck: step.dueOffsetDays,
          createdVersion: plan.targetVersion,
        };
        await saveBinding(newBinding);

        op.state = 'VERIFIED';
        op.issueId = created.issueId;
        op.issueKey = created.issueKey;
        op.webUrl = caller.siteBaseUrl
          ? `${caller.siteBaseUrl}/browse/${created.issueKey}`
          : undefined;
        op.afterSnapshot = {
          summary: cell.proposedSummary,
          dueDate: cell.proposedDueDate,
        };
        op.message = `Created ${created.issueKey} with RollForward binding property.`;
        await checkpoint();
        continue;
      }

      // 2. ADVANCE_CONVERGED (zero Jira write — advances lagging baseline when live already equals head; fixes H2)
      if (op.kind === 'ADVANCE_CONVERGED') {
        const binding = await getBinding(launch.id, step.stepId);
        if (!binding) {
          op.state = 'BLOCKED';
          op.message = 'Binding missing; cannot advance converged baseline.';
          await checkpoint();
          continue;
        }

        const guardErr = checkBindingGuard(binding, op, plan.targetVersion);
        if (guardErr) {
          op.state = 'STALE';
          op.message = guardErr;
          await checkpoint();
          continue;
        }

        const freshRes = await getLiveIssueDetailed(binding.issueId, caller.siteBaseUrl);
        if (freshRes.status === 'NOT_FOUND' || freshRes.status === 'FORBIDDEN') {
          op.state = 'BLOCKED';
          op.message = `Issue ${binding.issueKey} is missing or inaccessible (${freshRes.status}).`;
          await checkpoint();
          continue;
        }
        if (freshRes.status !== 'OK' || !freshRes.snapshot) {
          op.state = freshRes.httpStatus === 429 ? 'RETRY_WAIT' : 'UNKNOWN_OUTCOME';
          op.message = `Could not verify ${binding.issueKey} (${freshRes.error ?? freshRes.httpStatus}).`;
          await checkpoint();
          continue;
        }

        const fresh = freshRes.snapshot;
        if (op.expectedFingerprint && computeLiveFingerprint(fresh) !== op.expectedFingerprint) {
          op.state = 'STALE';
          op.message = `Live Jira issue ${fresh.issueKey} changed after preview; refresh preview before recording convergence.`;
          await checkpoint();
          continue;
        }

        const decidedAt = new Date().toISOString();
        const meta = { decidedAt, decidedBy: caller.accountId, targetVersion: plan.targetVersion };

        const nextSummaryBaseline =
          cell.summaryDiff?.needsBaselineAdvancement && fresh.summary === cell.summaryDiff.head
            ? advanceBaselineAfterDecision(
                binding.summaryBaseline,
                cell.summaryDiff.head,
                fresh.summary,
                'CONVERGED',
                meta,
              )
            : binding.summaryBaseline;

        const nextDueDateBaseline =
          cell.dueDateDiff?.needsBaselineAdvancement && fresh.dueDate === cell.dueDateDiff.head
            ? advanceBaselineAfterDecision(
                binding.dueDateBaseline,
                cell.dueDateDiff.head,
                fresh.dueDate,
                'CONVERGED',
                meta,
              )
            : binding.dueDateBaseline;

        await saveBinding({
          ...binding,
          issueKey: fresh.issueKey,
          revision: (binding.revision ?? 0) + 1,
          lastAcknowledgedVersion: Math.max(
            binding.lastAcknowledgedVersion ?? binding.createdVersion ?? 0,
            plan.targetVersion,
          ),
          retiredFromManagement: false,
          summaryBaseline: nextSummaryBaseline,
          dueDateBaseline: nextDueDateBaseline,
          dueOffsetRuleAtAck: step.dueOffsetDays,
        });

        op.state = 'VERIFIED';
        op.issueKey = fresh.issueKey;
        op.webUrl = fresh.webUrl ?? op.webUrl;
        op.afterSnapshot = {
          summary: fresh.summary,
          dueDate: fresh.dueDate,
          statusName: fresh.statusName,
        };
        op.message = `Recorded baseline convergence on ${fresh.issueKey} (already matched v${plan.targetVersion}; zero Jira writes).`;
        await checkpoint();
        continue;
      }

      // 3. ACKNOWLEDGE_LOCAL (Keep Local — zero Jira write, advance upstream baseline to rejected template value)
      if (op.kind === 'ACKNOWLEDGE_LOCAL') {
        const binding = await getBinding(launch.id, step.stepId);
        if (!binding) {
          op.state = 'BLOCKED';
          op.message = 'Binding missing; cannot record Keep Local exception.';
          await checkpoint();
          continue;
        }

        const guardErr = checkBindingGuard(binding, op, plan.targetVersion);
        if (guardErr) {
          op.state = 'STALE';
          op.message = guardErr;
          await checkpoint();
          continue;
        }

        const freshRes = await getLiveIssueDetailed(binding.issueId, caller.siteBaseUrl);
        if (freshRes.status === 'NOT_FOUND' || freshRes.status === 'FORBIDDEN') {
          op.state = 'BLOCKED';
          op.message = `Issue ${binding.issueKey} is missing or inaccessible (${freshRes.status}).`;
          await checkpoint();
          continue;
        }
        if (freshRes.status !== 'OK' || !freshRes.snapshot) {
          op.state = freshRes.httpStatus === 429 ? 'RETRY_WAIT' : 'UNKNOWN_OUTCOME';
          op.message = `Could not inspect ${binding.issueKey} before recording Keep Local (${freshRes.error ?? freshRes.httpStatus}).`;
          await checkpoint();
          continue;
        }

        const fresh = freshRes.snapshot;
        if (op.expectedFingerprint && computeLiveFingerprint(fresh) !== op.expectedFingerprint) {
          op.state = 'STALE';
          op.message = `Live Jira issue ${fresh.issueKey} changed after preview; refresh preview before acknowledging exception.`;
          await checkpoint();
          continue;
        }

        const decidedAt = new Date().toISOString();
        const meta = { decidedAt, decidedBy: caller.accountId, targetVersion: plan.targetVersion };
        const keepFields = new Set(op.keepLocalFields ?? []);

        const nextSummaryBaseline =
          cell.summaryDiff && keepFields.has('summary')
            ? advanceBaselineAfterDecision(
                binding.summaryBaseline,
                cell.summaryDiff.head,
                fresh.summary,
                'KEEP_LOCAL',
                meta,
              )
            : cell.summaryDiff?.needsBaselineAdvancement && fresh.summary === cell.summaryDiff.head
              ? advanceBaselineAfterDecision(
                  binding.summaryBaseline,
                  cell.summaryDiff.head,
                  fresh.summary,
                  'CONVERGED',
                  meta,
                )
              : binding.summaryBaseline;

        const nextDueDateBaseline =
          cell.dueDateDiff && keepFields.has('dueDate')
            ? advanceBaselineAfterDecision(
                binding.dueDateBaseline,
                cell.dueDateDiff.head,
                fresh.dueDate,
                'KEEP_LOCAL',
                meta,
              )
            : cell.dueDateDiff?.needsBaselineAdvancement && fresh.dueDate === cell.dueDateDiff.head
              ? advanceBaselineAfterDecision(
                  binding.dueDateBaseline,
                  cell.dueDateDiff.head,
                  fresh.dueDate,
                  'CONVERGED',
                  meta,
                )
              : binding.dueDateBaseline;

        await saveBinding({
          ...binding,
          issueKey: fresh.issueKey,
          revision: (binding.revision ?? 0) + 1,
          lastAcknowledgedVersion: Math.max(
            binding.lastAcknowledgedVersion ?? binding.createdVersion ?? 0,
            plan.targetVersion,
          ),
          retiredFromManagement: false,
          summaryBaseline: nextSummaryBaseline,
          dueDateBaseline: nextDueDateBaseline,
          dueOffsetRuleAtAck: step.dueOffsetDays,
        });

        op.state = 'ACKNOWLEDGED_LOCAL';
        op.issueKey = fresh.issueKey;
        op.webUrl = fresh.webUrl ?? op.webUrl;
        op.afterSnapshot = {
          summary: fresh.summary,
          dueDate: fresh.dueDate,
          statusName: fresh.statusName,
        };
        op.message = `Kept local Jira state on ${fresh.issueKey} and recorded upstream v${plan.targetVersion} exception (will not re-nag on unrelated future versions).`;
        await checkpoint();
        continue;
      }

      // 4. PATCH_ISSUE / PATCH_AND_KEEP_LOCAL with pre-write stale check + strict post-write verification (C1, H1, H3, M3, M5)
      if (op.kind === 'PATCH_ISSUE' || op.kind === 'PATCH_AND_KEEP_LOCAL') {
        const binding = await getBinding(launch.id, step.stepId);
        if (!binding || !op.patchFields) {
          op.state = 'BLOCKED';
          op.message = 'Missing binding or patch payload.';
          await checkpoint();
          continue;
        }

        const guardErr = checkBindingGuard(binding, op, plan.targetVersion);
        if (guardErr) {
          op.state = 'STALE';
          op.message = guardErr;
          await checkpoint();
          continue;
        }

        const freshRes = await getLiveIssueDetailed(binding.issueId, caller.siteBaseUrl);
        if (freshRes.status === 'NOT_FOUND' || freshRes.status === 'FORBIDDEN') {
          op.state = 'BLOCKED';
          op.message = `Issue ${binding.issueKey} is missing or no longer accessible; write refused.`;
          await checkpoint();
          continue;
        }
        if (freshRes.status !== 'OK' || !freshRes.snapshot) {
          op.state = freshRes.httpStatus === 429 ? 'RETRY_WAIT' : 'UNKNOWN_OUTCOME';
          op.message = `Pre-write check failed on ${binding.issueKey} (${freshRes.error ?? freshRes.httpStatus}); write refused.`;
          await checkpoint();
          continue;
        }

        const fresh = freshRes.snapshot;

        // Guard 1: Never touch Done issues even if transitioned after preview!
        if (fresh.statusCategory === 'done') {
          op.state = 'STALE';
          op.message = `Refused write: ${fresh.issueKey} was moved to "${fresh.statusName}" (Done) after preview.`;
          await checkpoint();
          continue;
        }

        // Guard 2: Structural integrity check
        if (
          fresh.projectId !== binding.expectedProjectId ||
          fresh.parentId !== binding.expectedParentId ||
          fresh.statusCategory === 'unknown'
        ) {
          op.state = 'STALE';
          op.message = `Refused write: ${fresh.issueKey} changed project, parent hierarchy, or status category after preview.`;
          await checkpoint();
          continue;
        }

        // Guard 3: Stale-preview fingerprint detection!
        const freshFp = computeLiveFingerprint(fresh);
        if (op.expectedFingerprint && freshFp !== op.expectedFingerprint) {
          op.state = 'STALE';
          op.message = `Refused stale edit: ${fresh.issueKey} changed in Jira since preview (live title: "${fresh.summary}", due: ${fresh.dueDate ?? 'none'}, status: ${fresh.statusName}). Re-scan and confirm.`;
          await checkpoint();
          continue;
        }

        op.state = 'SENT';
        const writeRes = await patchJiraIssue(binding.issueId, op.patchFields);
        let verifiedSnap: LiveIssueSnapshot;

        if (!writeRes.ok) {
          if (writeRes.status === 409) {
            op.state = 'STALE';
            op.message = `Jira reported concurrent edit conflict (HTTP 409) on ${fresh.issueKey}. Refresh and replan.`;
            await checkpoint();
            continue;
          }
          if (writeRes.status === 429) {
            op.state = 'RETRY_WAIT';
            op.message = `Jira rate-limited update (HTTP 429). Retry after ${writeRes.retryAfterSeconds ?? 5}s.`;
            await checkpoint();
            continue;
          }
          if (writeRes.status === 0 || writeRes.status >= 500) {
            const reconcileRes = await getLiveIssueDetailed(binding.issueId, caller.siteBaseUrl);
            const checked = verifyPatchedFields(reconcileRes, op.patchFields);
            if (!checked.ok) {
              op.state = 'UNKNOWN_OUTCOME';
              op.message = `Transient failure on ${fresh.issueKey} (${writeRes.error ?? writeRes.status}; ${checked.reason}). Inspect issue before retrying.`;
              await checkpoint();
              continue;
            }
            verifiedSnap = checked.snapshot;
          } else {
            op.state = 'BLOCKED';
            op.message = `Jira rejected update (HTTP ${writeRes.status}): ${writeRes.error ?? 'unknown error'}`;
            await checkpoint();
            continue;
          }
        } else {
          // Strict post-write verification read: NEVER mark VERIFIED or advance baseline unless live Jira matches patched fields (fixes C1)
          const postRes = await getLiveIssueDetailed(binding.issueId, caller.siteBaseUrl);
          const checked = verifyPatchedFields(postRes, op.patchFields);
          if (!checked.ok) {
            op.state = 'UNKNOWN_OUTCOME';
            op.message = `Post-write verification failed on ${fresh.issueKey}: ${checked.reason}. Baseline was NOT advanced.`;
            await checkpoint();
            continue;
          }
          verifiedSnap = checked.snapshot;
        }

        const doneAt = new Date().toISOString();
        const meta = {
          decidedAt: doneAt,
          decidedBy: caller.accountId,
          targetVersion: plan.targetVersion,
        };
        const keepFields = new Set(op.keepLocalFields ?? []);

        const nextSummaryBaseline =
          op.patchFields.summary !== undefined
            ? advanceBaselineAfterDecision(
                binding.summaryBaseline,
                op.patchFields.summary,
                verifiedSnap.summary,
                'APPLY_TEMPLATE',
                meta,
              )
            : keepFields.has('summary') && cell.summaryDiff
              ? advanceBaselineAfterDecision(
                  binding.summaryBaseline,
                  cell.summaryDiff.head,
                  verifiedSnap.summary,
                  'KEEP_LOCAL',
                  meta,
                )
              : cell.summaryDiff?.needsBaselineAdvancement &&
                  verifiedSnap.summary === cell.summaryDiff.head
                ? advanceBaselineAfterDecision(
                    binding.summaryBaseline,
                    cell.summaryDiff.head,
                    verifiedSnap.summary,
                    'CONVERGED',
                    meta,
                  )
                : binding.summaryBaseline;

        const nextDueDateBaseline =
          op.patchFields.duedate !== undefined
            ? advanceBaselineAfterDecision(
                binding.dueDateBaseline,
                op.patchFields.duedate,
                verifiedSnap.dueDate,
                'APPLY_TEMPLATE',
                meta,
              )
            : keepFields.has('dueDate') && cell.dueDateDiff
              ? advanceBaselineAfterDecision(
                  binding.dueDateBaseline,
                  cell.dueDateDiff.head,
                  verifiedSnap.dueDate,
                  'KEEP_LOCAL',
                  meta,
                )
              : cell.dueDateDiff?.needsBaselineAdvancement &&
                  verifiedSnap.dueDate === cell.dueDateDiff.head
                ? advanceBaselineAfterDecision(
                    binding.dueDateBaseline,
                    cell.dueDateDiff.head,
                    verifiedSnap.dueDate,
                    'CONVERGED',
                    meta,
                  )
                : binding.dueDateBaseline;

        await saveBinding({
          ...binding,
          issueKey: verifiedSnap.issueKey,
          revision: (binding.revision ?? 0) + 1,
          lastAcknowledgedVersion: Math.max(
            binding.lastAcknowledgedVersion ?? binding.createdVersion ?? 0,
            plan.targetVersion,
          ),
          retiredFromManagement: false,
          summaryBaseline: nextSummaryBaseline,
          dueDateBaseline: nextDueDateBaseline,
          dueOffsetRuleAtAck: step.dueOffsetDays,
        });

        op.state = 'VERIFIED';
        op.issueKey = verifiedSnap.issueKey;
        op.webUrl = verifiedSnap.webUrl ?? op.webUrl;
        // Exact post-write snapshot without null-coalescing bug (fixes M5)
        op.afterSnapshot = {
          summary: verifiedSnap.summary,
          dueDate: verifiedSnap.dueDate,
          statusName: verifiedSnap.statusName,
        };
        op.message =
          op.kind === 'PATCH_AND_KEEP_LOCAL'
            ? `Verified non-conflicting field update on ${op.issueKey} while keeping local ${op.keepLocalFields?.join(' & ')} exception.`
            : `Verified update on ${op.issueKey} (patched only approved fields; untouched local customizations preserved).`;
        await checkpoint();
        continue;
      }

      // 5. RETIRE_MANAGEMENT (never deletes Jira issue)
      if (op.kind === 'RETIRE_MANAGEMENT') {
        const binding = await getBinding(launch.id, step.stepId);
        if (!binding) {
          op.state = 'VERIFIED';
          op.message = 'Binding already absent.';
          await checkpoint();
          continue;
        }
        const guardErr = checkBindingGuard(binding, op, plan.targetVersion);
        if (guardErr) {
          op.state = 'STALE';
          op.message = guardErr;
          await checkpoint();
          continue;
        }
        await saveBinding({
          ...binding,
          revision: (binding.revision ?? 0) + 1,
          lastAcknowledgedVersion: Math.max(
            binding.lastAcknowledgedVersion ?? binding.createdVersion ?? 0,
            plan.targetVersion,
          ),
          retiredFromManagement: true,
        });
        op.state = 'VERIFIED';
        op.message = `Retired ${binding.issueKey} from RollForward management without deleting the Jira issue.`;
        await checkpoint();
      }
    }

    const remaining = plan.operations.filter((o) => o.state === 'PLANNED').length;
    const done = remaining === 0;
    let receipt: AuditReceipt | undefined;

    if (done) {
      const counts = {
        verified: plan.operations.filter((o) => o.state === 'VERIFIED').length,
        acknowledgedLocal: plan.operations.filter((o) => o.state === 'ACKNOWLEDGED_LOCAL').length,
        stale: plan.operations.filter((o) => o.state === 'STALE').length,
        blocked: plan.operations.filter((o) => o.state === 'BLOCKED' || o.state === 'RETRY_WAIT')
          .length,
        unknownOutcome: plan.operations.filter((o) => o.state === 'UNKNOWN_OUTCOME').length,
        skipped: plan.operations.filter((o) => o.state === 'SKIPPED').length,
      };

      plan.status =
        counts.stale > 0 || counts.blocked > 0 || counts.unknownOutcome > 0
          ? 'COMPLETED_WITH_ISSUES'
          : 'COMPLETED';

      if (plan.receiptId) {
        receipt = (await getReceipt(plan.receiptId)) ?? undefined;
      }
      if (!receipt) {
        receipt = {
          receiptId: `rcpt-${crypto.randomUUID()}`,
          planId: plan.planId,
          templateId: plan.templateId,
          templateName: plan.templateName,
          targetVersion: plan.targetVersion,
          actorAccountId: caller.accountId,
          appliedAt: new Date().toISOString(),
          counts,
          operations: plan.operations,
        };
        plan.receiptId = receipt.receiptId;
        await saveReceipt(receipt);
      }
    }

    plan.updatedAt = new Date().toISOString();
    await savePlan(plan);

    return { plan, processedInBatch: slice.length, done, receipt };
  } finally {
    await releasePlanExecutionLock(initialPlan.planId);
  }
}
