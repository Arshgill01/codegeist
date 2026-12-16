import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { computeDueDate, isWeekend } from './dates';
import {
  advanceBaselineAfterDecision,
  classifyScalarField,
  computeApprovedPatch,
  computeCellExecutionPlan,
  computeLiveFingerprint,
  evaluateCell,
  renderStepSummary,
  simulateHypotheticalChange,
} from './mergeEngine';
import type { Launch, LiveIssueSnapshot, StepBinding, Template, TemplateVersion } from './types';

function makeLaunch(overrides: Partial<Launch> = {}): Launch {
  return {
    id: 'launch-atlas',
    templateId: 'tpl-campaign',
    name: 'Atlas',
    projectId: '10000',
    projectKey: 'MKT',
    issueTypeId: '10001',
    issueTypeName: 'Task',
    supportsDueDate: true,
    anchorDate: '2027-01-20',
    timezone: 'UTC',
    ownerAccountId: 'user-1',
    createdFromVersion: 1,
    isExample: false,
    createdAt: '2026-12-16T00:00:00Z',
    ...overrides,
  };
}

function makeBinding(launch: Launch, overrides: Partial<StepBinding> = {}): StepBinding {
  return {
    launchId: launch.id,
    stepId: 'step-approval',
    issueId: '20001',
    issueKey: 'MKT-101',
    expectedProjectId: launch.projectId,
    expectedParentId: null,
    revision: 1,
    lastAcknowledgedVersion: 1,
    summaryBaseline: {
      acknowledgedUpstream: renderStepSummary(launch.name, 'Creative approval', launch.isExample),
      lastUpdatedAt: '2026-12-16T00:00:00Z',
    },
    dueDateBaseline: {
      acknowledgedUpstream: '2027-01-18', // T-2 from 2027-01-20
      lastUpdatedAt: '2026-12-16T00:00:00Z',
    },
    dueOffsetRuleAtAck: -2,
    createdVersion: 1,
    ...overrides,
  };
}

function makeLive(launch: Launch, overrides: Partial<LiveIssueSnapshot> = {}): LiveIssueSnapshot {
  return {
    issueId: '20001',
    issueKey: 'MKT-101',
    projectId: launch.projectId,
    parentId: null,
    summary: renderStepSummary(launch.name, 'Creative approval', launch.isExample),
    dueDate: '2027-01-18',
    statusName: 'To Do',
    statusCategory: 'new',
    updated: '2026-12-16T01:00:00Z',
    hasSubtasks: false,
    linkCount: 0,
    ...overrides,
  };
}

describe('Date math (YYYY-MM-DD calendar arithmetic)', () => {
  it('computes negative and positive offsets without timezone drift', () => {
    assert.equal(computeDueDate('2027-01-20', -2), '2027-01-18');
    assert.equal(computeDueDate('2027-01-20', -5), '2027-01-15');
    assert.equal(computeDueDate('2027-01-20', 0), '2027-01-20');
    assert.equal(computeDueDate('2027-01-20', null), null);
    assert.equal(isWeekend('2027-01-16'), true); // Saturday
    assert.equal(isWeekend('2027-01-15'), false); // Friday
  });
});

describe('3-way scalar merge exhaustive 125-combination invariants', () => {
  it('verifies every (B, H, L) combination and guarantees zero repeated proposal after acknowledgement', () => {
    const domain: Array<string | null> = [null, 'A', 'B', 'C', 'D'];
    let count = 0;
    for (const B of domain) {
      for (const H of domain) {
        for (const L of domain) {
          count += 1;
          const outcome = classifyScalarField(B, H, L);
          if (L === H) assert.equal(outcome, 'CONVERGED');
          else if (H === B) assert.equal(outcome, 'LOCAL_PRESERVED');
          else if (L === B) assert.equal(outcome, 'AUTO_UPGRADE');
          else assert.equal(outcome, 'CONFLICT');

          // After KEEP_LOCAL acknowledgement, re-evaluating against same H must never propose an upgrade or conflict.
          if (outcome === 'CONFLICT') {
            const nextBaseline = advanceBaselineAfterDecision(
              { acknowledgedUpstream: B, lastUpdatedAt: '2026-12-16T00:00:00Z' },
              H,
              L,
              'KEEP_LOCAL',
              { decidedAt: '2026-12-16T02:00:00Z', decidedBy: 'u1', targetVersion: 2 },
            );
            const afterKeep = classifyScalarField(nextBaseline.acknowledgedUpstream, H, L);
            assert.equal(afterKeep, 'LOCAL_PRESERVED');
          }

          // After APPLY_TEMPLATE / AUTO_UPGRADE, live becomes H and re-evaluating converges.
          if (outcome === 'CONFLICT' || outcome === 'AUTO_UPGRADE') {
            const nextBaseline = advanceBaselineAfterDecision(
              { acknowledgedUpstream: B, lastUpdatedAt: '2026-12-16T00:00:00Z' },
              H,
              L,
              outcome === 'CONFLICT' ? 'APPLY_TEMPLATE' : 'AUTO_UPGRADE',
              { decidedAt: '2026-12-16T02:00:00Z', decidedBy: 'u1', targetVersion: 2 },
            );
            const afterApply = classifyScalarField(nextBaseline.acknowledgedUpstream, H, H);
            assert.equal(afterApply, 'CONVERGED');
          }
        }
      }
    }
    assert.equal(count, 125);
  });
});

describe('Signature RollForward v1 -> v2 -> v3 -> v4 agency campaign scenario', () => {
  it('handles Atlas (custom title preserved + date auto-upgrade), Beacon (Keep Local remembered in v3, reopened in v4), and Cedar (Done protected + new obligation created)', () => {
    const atlas = makeLaunch({ id: 'atlas', name: 'Atlas' });
    const beacon = makeLaunch({ id: 'beacon', name: 'Beacon' });
    const cedar = makeLaunch({ id: 'cedar', name: 'Cedar' });

    const stepApprovalV2 = {
      stepId: 'step-approval',
      title: 'Creative approval',
      dueOffsetDays: -5, // moved from T-2 (Jan 18) -> T-5 (Jan 15)
      required: true,
    };
    const stepRightsV2 = {
      stepId: 'step-rights',
      title: 'Collect written usage-rights evidence',
      dueOffsetDays: -3,
      required: true,
    };

    // Atlas: locally customized summary, untouched deadline -> AUTO_UPGRADE patches ONLY duedate!
    const atlasBinding = makeBinding(atlas);
    const atlasLive = makeLive(atlas, {
      summary: '[Atlas] Creative approval (London legal signoff)',
      dueDate: '2027-01-18',
    });
    const atlasCell = evaluateCell({
      launch: atlas,
      step: stepApprovalV2,
      binding: atlasBinding,
      live: atlasLive,
      referenceToday: '2026-12-16',
    });
    assert.equal(atlasCell.decision, 'AUTO_UPGRADE');
    assert.deepEqual(computeApprovedPatch(atlasCell), { duedate: '2027-01-15' });

    // Beacon: locally negotiated Jan 17 deadline -> CONFLICT against v2 Jan 15!
    let beaconBinding = makeBinding(beacon);
    const beaconLive = makeLive(beacon, { dueDate: '2027-01-17' });
    const beaconV2 = evaluateCell({
      launch: beacon,
      step: stepApprovalV2,
      binding: beaconBinding,
      live: beaconLive,
      referenceToday: '2026-12-16',
    });
    assert.equal(beaconV2.decision, 'CONFLICT');
    assert.equal(beaconV2.requiresResolution, true);

    // User chooses KEEP_LOCAL on Beacon v2 -> baseline advances to REJECTED upstream (Jan 15), live remains Jan 17!
    beaconBinding = {
      ...beaconBinding,
      dueDateBaseline: advanceBaselineAfterDecision(
        beaconBinding.dueDateBaseline,
        '2027-01-15',
        '2027-01-17',
        'KEEP_LOCAL',
        { decidedAt: '2026-12-16T03:00:00Z', decidedBy: 'u1', targetVersion: 2 },
      ),
    };
    assert.equal(beaconBinding.dueDateBaseline.acknowledgedUpstream, '2027-01-15');
    assert.equal(beaconBinding.dueDateBaseline.retainedException?.keptLocalAtDecision, '2027-01-17');

    // v3: Unrelated change (step stays at T-5) -> Beacon MUST NOT re-nag!
    const beaconV3 = evaluateCell({
      launch: beacon,
      step: stepApprovalV2,
      binding: beaconBinding,
      live: beaconLive,
      referenceToday: '2026-12-16',
    });
    assert.equal(beaconV3.decision, 'LOCAL_PRESERVED');
    assert.equal(beaconV3.requiresResolution, false);

    // v4: Template tightens deadline AGAIN (T-5 -> T-7, Jan 13) -> Beacon conflict MUST reopen!
    const beaconV4 = evaluateCell({
      launch: beacon,
      step: { ...stepApprovalV2, dueOffsetDays: -7 },
      binding: beaconBinding,
      live: beaconLive,
      referenceToday: '2026-12-16',
    });
    assert.equal(beaconV4.decision, 'CONFLICT');

    // Cedar: Approval is already Done -> DONE_PROTECTED (never mutated), while new usage-rights step is CREATE_NEW_STEP!
    const cedarBinding = makeBinding(cedar);
    const cedarLive = makeLive(cedar, { statusName: 'Done', statusCategory: 'done' });
    const cedarApprovalCell = evaluateCell({
      launch: cedar,
      step: stepApprovalV2,
      binding: cedarBinding,
      live: cedarLive,
      referenceToday: '2026-12-16',
    });
    assert.equal(cedarApprovalCell.decision, 'DONE_PROTECTED');
    assert.equal(computeApprovedPatch(cedarApprovalCell), null);

    const cedarRightsCell = evaluateCell({
      launch: cedar,
      step: stepRightsV2,
      binding: null,
      live: null,
      referenceToday: '2026-12-16',
    });
    assert.equal(cedarRightsCell.decision, 'CREATE_NEW_STEP');
  });

  it('protects In Progress tasks, missing issues, moved issues, ambiguous creations, and detects stale fingerprints', () => {
    const launch = makeLaunch();
    const binding = makeBinding(launch);
    const stepV2 = { stepId: 'step-approval', title: 'Creative approval', dueOffsetDays: -5, required: true };

    // In Progress protection
    const inProg = evaluateCell({
      launch,
      step: stepV2,
      binding,
      live: makeLive(launch, { statusName: 'In Progress', statusCategory: 'indeterminate' }),
      referenceToday: '2026-12-16',
    });
    assert.equal(inProg.decision, 'IN_PROGRESS_REVIEW');
    assert.equal(computeApprovedPatch(inProg), null);
    assert.deepEqual(computeApprovedPatch({ ...inProg, resolution: 'APPLY_TEMPLATE' }), {
      duedate: '2027-01-15',
    });

    // Missing / deleted issue -> never silently recreates
    const missing = evaluateCell({
      launch,
      step: stepV2,
      binding,
      live: null,
      referenceToday: '2026-12-16',
    });
    assert.equal(missing.decision, 'MISSING_OR_INACCESSIBLE');

    // Moved project -> structural freeze
    const moved = evaluateCell({
      launch,
      step: stepV2,
      binding,
      live: makeLive(launch, { projectId: '99999' }),
      referenceToday: '2026-12-16',
    });
    assert.equal(moved.decision, 'STRUCTURAL_FREEZE');

    // Ambiguous creation reservation -> frozen to prevent duplicates
    const ambiguous = evaluateCell({
      launch,
      step: { stepId: 'step-new', title: 'New step', dueOffsetDays: -1, required: true },
      binding: null,
      live: null,
      creationReservation: {
        launchId: launch.id,
        stepId: 'step-new',
        creationId: 'op-1',
        state: 'AMBIGUOUS',
        updatedAt: '2026-12-16T00:00:00Z',
      },
      referenceToday: '2026-12-16',
    });
    assert.equal(ambiguous.decision, 'STRUCTURAL_FREEZE');

    // Stale fingerprint detection when live Jira changes between Preview and Apply
    const liveBefore = makeLive(launch, { dueDate: '2027-01-18', updated: '2026-12-16T01:00:00Z' });
    const liveAfterUserEdit = makeLive(launch, {
      dueDate: '2027-01-17',
      updated: '2026-12-16T01:05:00Z',
    });
    assert.notEqual(
      computeLiveFingerprint(liveBefore),
      computeLiveFingerprint(liveAfterUserEdit),
    );
  });

  it('runs counterfactual preflight simulation comparing T-5 vs T-3 before editing any template', () => {
    const tpl: Template = {
      id: 'tpl-1',
      name: 'Client Campaign Launch',
      description: 'Agency campaign workflow',
      ownerAccountId: 'u1',
      latestVersion: 1,
      createdAt: '2026-12-16T00:00:00Z',
      updatedAt: '2026-12-16T00:00:00Z',
    };
    const v1: TemplateVersion = {
      templateId: 'tpl-1',
      version: 1,
      summaryOfChange: 'Initial v1',
      steps: [{ stepId: 'step-approval', title: 'Creative approval', dueOffsetDays: -2, required: true }],
      createdAt: '2026-12-16T00:00:00Z',
      createdBy: 'u1',
    };
    const atlas = makeLaunch({ id: 'atlas', name: 'Atlas' });
    const beacon = makeLaunch({ id: 'beacon', name: 'Beacon' });
    const cedar = makeLaunch({ id: 'cedar', name: 'Cedar' });

    const bindings = new Map<string, StepBinding>([
      ['atlas::step-approval', makeBinding(atlas, { issueId: '1', issueKey: 'MKT-1' })],
      ['beacon::step-approval', makeBinding(beacon, { issueId: '2', issueKey: 'MKT-2' })],
      ['cedar::step-approval', makeBinding(cedar, { issueId: '3', issueKey: 'MKT-3' })],
    ]);
    const live = new Map<string, LiveIssueSnapshot>([
      ['1', makeLive(atlas, { issueId: '1', issueKey: 'MKT-1', summary: '[Atlas] Creative approval (London)' })],
      ['2', makeLive(beacon, { issueId: '2', issueKey: 'MKT-2', dueDate: '2027-01-17' })], // T-3!
      ['3', makeLive(cedar, { issueId: '3', issueKey: 'MKT-3', statusName: 'Done', statusCategory: 'done' })],
    ]);

    // T-5 conflicts with Beacon
    const simT5 = simulateHypotheticalChange({
      template: tpl,
      currentVersion: v1,
      launches: [atlas, beacon, cedar],
      bindingsByLaunchStep: bindings,
      liveByIssueId: live,
      change: { stepId: 'step-approval', dueOffsetDays: -5 },
      referenceToday: '2026-12-16',
    });
    assert.equal(simT5.summary.safeAutoUpgrades, 1);
    assert.equal(simT5.summary.conflicts, 1);
    assert.equal(simT5.summary.doneProtected, 1);
    // M2: Verify counterfactual returns actual dueDate evidence, not title
    assert.equal(simT5.impacts[1].inspectedField, 'dueDate');
    assert.equal(simT5.impacts[1].baseValue, '2027-01-18');
    assert.equal(simT5.impacts[1].liveValue, '2027-01-17');
    assert.equal(simT5.impacts[1].proposedValue, '2027-01-15');

    // T-3 converges cleanly with Beacon (0 conflicts!)
    const simT3 = simulateHypotheticalChange({
      template: tpl,
      currentVersion: v1,
      launches: [atlas, beacon, cedar],
      bindingsByLaunchStep: bindings,
      liveByIssueId: live,
      change: { stepId: 'step-approval', dueOffsetDays: -3 },
      referenceToday: '2026-12-16',
    });
    assert.equal(simT3.summary.safeAutoUpgrades, 1);
    assert.equal(simT3.summary.conflicts, 0);
    assert.equal(simT3.summary.localPreservedOrConverged, 1);
    assert.equal(simT3.summary.doneProtected, 1);
  });

  it('handles mixed-field Keep Local (H1), converged baseline advancement (H2), and RESERVED/CREATED slots (C3)', () => {
    const launch = makeLaunch();
    const binding = makeBinding(launch);

    // H1: summary is AUTO_UPGRADE (template renamed step, live untouched), dueDate is CONFLICT (live negotiated)
    const renamedStepV2 = {
      stepId: 'step-approval',
      title: 'Creative & Legal approval',
      dueOffsetDays: -5,
      required: true,
    };
    const mixedCell = evaluateCell({
      launch,
      step: renamedStepV2,
      binding,
      live: makeLive(launch, { dueDate: '2027-01-17' }),
      referenceToday: '2026-12-16',
    });
    assert.equal(mixedCell.decision, 'CONFLICT');

    // On a `new` task, KEEP_LOCAL preserves conflicted dueDate AND still patches safe summary!
    const keepPlanNew = computeCellExecutionPlan({ ...mixedCell, resolution: 'KEEP_LOCAL' });
    assert.deepEqual(keepPlanNew.patch, { summary: '[Atlas] - Creative & Legal approval' });
    assert.deepEqual(keepPlanNew.keepLocalFields, ['dueDate']);

    // On an `indeterminate` (In Progress) task, KEEP_LOCAL protects the entire task (no Jira write)
    const mixedInProgress = evaluateCell({
      launch,
      step: renamedStepV2,
      binding,
      live: makeLive(launch, {
        dueDate: '2027-01-17',
        statusName: 'In Progress',
        statusCategory: 'indeterminate',
      }),
      referenceToday: '2026-12-16',
    });
    const keepPlanInProg = computeCellExecutionPlan({
      ...mixedInProgress,
      resolution: 'KEEP_LOCAL',
    });
    assert.equal(keepPlanInProg.patch, null);
    assert.deepEqual(keepPlanInProg.keepLocalFields, ['summary', 'dueDate']);

    // H2: live already equals head (Jan 15) while base lags at Jan 18 -> CONVERGED + needsConvergedAdvancement
    const convergedCell = evaluateCell({
      launch,
      step: { stepId: 'step-approval', title: 'Creative approval', dueOffsetDays: -5, required: true },
      binding,
      live: makeLive(launch, { dueDate: '2027-01-15' }),
      referenceToday: '2026-12-16',
    });
    assert.equal(convergedCell.decision, 'CONVERGED');
    assert.equal(convergedCell.needsConvergedAdvancement, true);

    // C3: RESERVED slot freezes cell; CREATED slot without binding proposes repair
    const reservedCell = evaluateCell({
      launch,
      step: { stepId: 'step-rights', title: 'Usage rights', dueOffsetDays: -3, required: true },
      binding: null,
      live: null,
      creationReservation: {
        launchId: launch.id,
        stepId: 'step-rights',
        creationId: 'c1',
        state: 'RESERVED',
        updatedAt: '2026-12-16T00:00:00Z',
      },
      referenceToday: '2026-12-16',
    });
    assert.equal(reservedCell.decision, 'STRUCTURAL_FREEZE');

    const createdRepairCell = evaluateCell({
      launch,
      step: { stepId: 'step-rights', title: 'Usage rights', dueOffsetDays: -3, required: true },
      binding: null,
      live: null,
      creationReservation: {
        launchId: launch.id,
        stepId: 'step-rights',
        creationId: 'c2',
        state: 'CREATED',
        issueId: '999',
        issueKey: 'MKT-999',
        updatedAt: '2026-12-16T00:00:00Z',
      },
      referenceToday: '2026-12-16',
    });
    assert.equal(createdRepairCell.decision, 'CREATE_NEW_STEP');
    assert.equal(createdRepairCell.issueKey, 'MKT-999');
  });
});
