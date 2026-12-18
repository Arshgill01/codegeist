import test from 'node:test';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';

import * as ForgeEntry from '../src/index';
import {
  createResolverDefinitions,
  NEEDS_AUTHENTICATION_ERR,
} from '../src/handlers/resolver';
import { RESOLVER_METHODS } from '../src/handlers/resolverContract';
import {
  createIssueContextStatusHandler,
  FAIL_CLOSED_UNVERIFIED_LOZENGE,
} from '../src/handlers/issueContextStatus';
import {
  BACKFEED_HAZARD_JQL,
  createJqlBackfeedHazardHandler,
  createJqlSharingLockHandler,
  createJqlUnverifiedIsolationHandler,
  EMPTY_JQL_FALLBACK,
  MAX_JQL_SHARED_LOCK_IDS,
  UNVERIFIED_ISOLATION_JQL,
} from '../src/handlers/jqlFunctions';
import { createIssueUpdatedTriggerHandler } from '../src/handlers/issueTrigger';
import { createSafetyActionHandlers } from '../src/actions/safetyActions';
import { JiraRateLimitError } from '../src/jira/jiraAdapter';
import { REDACTED_ISSUE_LABEL } from '../src/services/redactionService';
import {
  SafetyCommandService,
  type GroupLockboxInspectionResult,
  type IssueContextLozengeStatus,
  type PermitGateResult,
} from '../src/services/safetyCommandService';
import {
  SafetyStore,
  SafetyStoreError,
  type JqlPrecomputedIndex,
} from '../src/storage/safetyStore';
import type {
  IsolationPlan,
  SimopsPlan,
  SimulationResult,
  StagedRemediationDraft,
} from '../src/domain/zeroenergy/types';

function makeAuthError(mode: 'name' | 'code' | 'cause' = 'name'): Error {
  if (mode === 'code') {
    const err = new Error('User OAuth consent required') as Error & { code?: string };
    err.code = NEEDS_AUTHENTICATION_ERR;
    return err;
  }
  if (mode === 'cause') {
    const inner = new Error('OAuth consent needed');
    inner.name = NEEDS_AUTHENTICATION_ERR;
    return new Error('Wrapped auth challenge', { cause: inner });
  }
  const err = new Error('Forge NEEDS_AUTHENTICATION_ERR');
  err.name = NEEDS_AUTHENTICATION_ERR;
  return err;
}

function createMockService(overrides: Partial<SafetyCommandService> = {}): SafetyCommandService {
  const base = new SafetyCommandService();
  return Object.assign(base, overrides);
}

function createMockStore(overrides: Partial<SafetyStore> = {}): SafetyStore {
  const base = new SafetyStore();
  return Object.assign(base, overrides);
}

function invokeResolver(
  handler: ReturnType<typeof createResolverDefinitions>,
  functionKey: string,
  payload?: unknown,
  context: Record<string, unknown> = {},
) {
  return handler({
    call: { functionKey, payload },
    context: context as never,
  });
}

test('Entry point exports all 12 exact handler functions declared in app/manifest.yml', () => {
  const expectedHandlers = [
    'resolverHandler',
    'issueContextStatusHandler',
    'jqlBackfeedHazardHandler',
    'jqlUnverifiedIsolationHandler',
    'jqlSharingLockHandler',
    'issueUpdatedTriggerHandler',
    'computeSafeIsolationAction',
    'simulateSwitchActionHandler',
    'evaluatePermitGateAction',
    'inspectGroupLockboxAction',
    'optimizeSimopsScheduleAction',
    'stageIsolationRemediationAction',
  ] as const;

  for (const name of expectedHandlers) {
    assert.equal(
      typeof (ForgeEntry as Record<string, unknown>)[name],
      'function',
      `Expected index.ts to export function ${name}`,
    );
  }
});

test('Resolver wires all 19 RESOLVER_METHODS and routes cleanly to SafetyCommandService', async () => {
  const called: string[] = [];
  const mockResult = { stub: true } as never;

  const service = createMockService({
    getBootstrap: async (req) => {
      called.push(`getBootstrap:${req.projectKey ?? ''}:${req.issueKey ?? ''}`);
      return mockResult;
    },
    getSiteState: async () => {
      called.push('getSiteState');
      return mockResult;
    },
    seedPresetSite: async () => {
      called.push('seedPresetSite');
      return mockResult;
    },
    cleanupExampleSite: async () => {
      called.push('cleanupExampleSite');
      return mockResult;
    },
    searchJiraIssues: async () => {
      called.push('searchJiraIssues');
      return [];
    },
    bindJiraIssue: async () => {
      called.push('bindJiraIssue');
      return mockResult;
    },
    unbindJiraIssue: async () => {
      called.push('unbindJiraIssue');
      return mockResult;
    },
    computeMinCut: async () => {
      called.push('computeMinCut');
      return mockResult;
    },
    simulateSwitch: async () => {
      called.push('simulateSwitch');
      return mockResult;
    },
    affixPersonalLock: async () => {
      called.push('affixPersonalLock');
      return mockResult;
    },
    releasePersonalLock: async () => {
      called.push('releasePersonalLock');
      return mockResult;
    },
    toggleBleedValve: async () => {
      called.push('toggleBleedValve');
      return mockResult;
    },
    recordMeterEvidence: async () => {
      called.push('recordMeterEvidence');
      return mockResult;
    },
    transitionPermitPhase: async () => {
      called.push('transitionPermitPhase');
      return mockResult;
    },
    optimizeSimops: async () => {
      called.push('optimizeSimops');
      return mockResult;
    },
    updateTopology: async () => {
      called.push('updateTopology');
      return mockResult;
    },
    exportTopology: async () => {
      called.push('exportTopology');
      return mockResult;
    },
    getAuditLedger: async () => {
      called.push('getAuditLedger');
      return mockResult;
    },
    dismissOrApplyDraft: async () => {
      called.push('dismissOrApplyDraft');
      return mockResult;
    },
  });

  const defs = createResolverDefinitions(service);

  const methodPayloads: Record<string, unknown> = {
    getBootstrap: {},
    getSiteState: { siteId: 'hall-4' },
    seedPresetSite: { presetId: 'hall-4', projectKey: 'OPS' },
    cleanupExampleSite: { siteId: 'hall-4' },
    searchJiraIssues: { query: 'pump', projectKey: 'OPS' },
    bindJiraIssue: {
      siteId: 'hall-4',
      issueKey: 'OPS-105',
      targetNodeId: 'P-201',
      hazards: ['PRESSURIZED_OPENING'],
      proposedStartMinute: 480,
      durationMinutes: 60,
    },
    unbindJiraIssue: { siteId: 'hall-4', permitId: 'p-1' },
    computeMinCut: { siteId: 'hall-4', equipmentId: 'P-201' },
    simulateSwitch: {
      siteId: 'hall-4',
      actions: [{ deviceId: 'TB-1', desiredPosition: 'CLOSED' }],
    },
    affixPersonalLock: {
      siteId: 'hall-4',
      permitId: 'p-1',
      expectedStamp: 's1',
      commandId: 'cmd-1',
    },
    releasePersonalLock: {
      siteId: 'hall-4',
      permitId: 'p-1',
      expectedStamp: 's1',
      commandId: 'cmd-2',
    },
    toggleBleedValve: {
      siteId: 'hall-4',
      deviceId: 'BV4',
      desiredPosition: 'OPEN',
      expectedStamp: 's1',
      commandId: 'cmd-3',
    },
    recordMeterEvidence: {
      siteId: 'hall-4',
      permitId: 'p-1',
      meterId: 'ME',
      reading: '0.0',
      instrumentId: 'FLK-87V',
      expectedStamp: 's1',
      commandId: 'cmd-4',
    },
    transitionPermitPhase: {
      siteId: 'hall-4',
      permitId: 'p-1',
      targetPhase: 'ZERO_ENERGY_VERIFIED',
      expectedStamp: 's1',
      commandId: 'cmd-5',
    },
    optimizeSimops: { siteId: 'hall-4', commit: false },
    updateTopology: { siteId: 'hall-4', commandId: 'cmd-6' },
    exportTopology: { siteId: 'hall-4', format: 'csv' },
    getAuditLedger: { siteId: 'hall-4' },
    dismissOrApplyDraft: {
      siteId: 'hall-4',
      draftId: 'draft-1',
      action: 'DISMISS',
      expectedStamp: 's1',
      commandId: 'cmd-7',
    },
  };

  assert.equal(Object.keys(RESOLVER_METHODS).length, 19);
  for (const method of Object.values(RESOLVER_METHODS)) {
    const context =
      method === 'getBootstrap'
        ? { extension: { project: { key: 'OPS' }, issue: { key: 'OPS-102' } } }
        : {};
    const res = (await invokeResolver(defs, method, methodPayloads[method], context)) as {
      ok: boolean;
    };
    assert.equal(res.ok, true, `Method ${method} should succeed`);
  }

  assert.equal(called.length, 19);
  assert.equal(called[0], 'getBootstrap:OPS:OPS-102');
});

test('Resolver rethrows NEEDS_AUTHENTICATION_ERR and maps store/rate/guard/validation errors uniformly', async () => {
  for (const mode of ['name', 'code', 'cause'] as const) {
    const authService = createMockService({
      getSiteState: async () => {
        throw makeAuthError(mode);
      },
    });
    const defs = createResolverDefinitions(authService);
    await assert.rejects(
      () => invokeResolver(defs, 'getSiteState', { siteId: 'hall-4' }),
      (err: unknown) => err instanceof Error,
      `Resolver must rethrow NEEDS_AUTHENTICATION_ERR (${mode})`,
    );
  }

  const errorCases: Array<{
    err: unknown;
    expectedCode: string;
    expectedRetryAfter?: number;
  }> = [
    {
      err: new SafetyStoreError('STALE_SNAPSHOT', 'Expected stamp s1 but found s2'),
      expectedCode: 'STALE_SNAPSHOT',
    },
    {
      err: new SafetyStoreError('IDEMPOTENCY_CONFLICT', 'Command reused with different body'),
      expectedCode: 'VALIDATION_ERROR',
    },
    {
      err: new SafetyStoreError('NOT_FOUND', 'Site missing'),
      expectedCode: 'NOT_FOUND',
    },
    {
      err: new JiraRateLimitError('Jira rate limit exceeded', 17),
      expectedCode: 'RATE_LIMITED',
      expectedRetryAfter: 17,
    },
    {
      err: Object.assign(new Error('Cannot release another worker lock'), {
        code: 'GUARD_BLOCKED',
        reasons: ['OSHA 1910.147(e)(3)'],
      }),
      expectedCode: 'GUARD_BLOCKED',
    },
    {
      err: Object.assign(new Error('Jira issue access denied'), { code: 'FORBIDDEN' }),
      expectedCode: 'FORBIDDEN',
    },
  ];

  for (const tc of errorCases) {
    const svc = createMockService({
      getSiteState: async () => {
        throw tc.err;
      },
    });
    const defs = createResolverDefinitions(svc);
    const res = (await invokeResolver(defs, 'getSiteState', { siteId: 'hall-4' })) as {
      ok: boolean;
      code: string;
      retryAfterSeconds?: number;
    };
    assert.equal(res.ok, false);
    assert.equal(res.code, tc.expectedCode);
    if (tc.expectedRetryAfter !== undefined) {
      assert.equal(res.retryAfterSeconds, tc.expectedRetryAfter);
    }
  }

  // Payload validation error (missing siteId)
  const defs = createResolverDefinitions(createMockService());
  const bad = (await invokeResolver(defs, 'getSiteState', {})) as { ok: boolean; code: string };
  assert.equal(bad.ok, false);
  assert.equal(bad.code, 'VALIDATION_ERROR');
});

test('issueContextStatusHandler maps all 5 lozenge states, fails closed on missing ID, and rethrows auth challenges', async () => {
  const states: Record<string, IssueContextLozengeStatus> = {
    '10001': { status: { type: 'lozenge', value: { label: 'ZERO ENERGY ✓', type: 'success' } } },
    '10002': { status: { type: 'lozenge', value: { label: 'BACKFEED HAZARD', type: 'removed' } } },
    '10003': { status: { type: 'lozenge', value: { label: 'SHARED LOCK (3)', type: 'new' } } },
    '10004': { status: { type: 'lozenge', value: { label: 'UNVERIFIED', type: 'moved' } } },
    '10005': { status: { type: 'lozenge', value: { label: 'ISOLATING', type: 'inprogress' } } },
  };

  const service = createMockService({
    resolveIssueContextStatus: async (jiraIssueId: string) => {
      if (jiraIssueId === '99999') {
        throw makeAuthError('name');
      }
      if (jiraIssueId === '88888') {
        throw new Error('Transient storage error');
      }
      return states[jiraIssueId];
    },
  });

  const handler = createIssueContextStatusHandler(service);

  // All 5 lozenge states via different Forge payload shapes
  assert.deepEqual(await handler({ extension: { issue: { id: '10001' } } }), states['10001']);
  assert.deepEqual(
    await handler({ context: { extension: { issue: { id: '10002' } } } }),
    states['10002'],
  );
  assert.deepEqual(await handler({ issueId: '10003' }), states['10003']);
  assert.deepEqual(await handler({ extension: { issue: { id: '10004' } } }), states['10004']);
  assert.deepEqual(await handler({ extension: { issue: { id: '10005' } } }), states['10005']);

  // Missing issue ID -> fail-closed UNVERIFIED (never falsely green)
  assert.deepEqual(await handler({}), FAIL_CLOSED_UNVERIFIED_LOZENGE);
  assert.deepEqual(await handler(undefined), FAIL_CLOSED_UNVERIFIED_LOZENGE);

  // Non-auth runtime error -> fail-closed UNVERIFIED
  assert.deepEqual(
    await handler({ extension: { issue: { id: '88888' } } }),
    FAIL_CLOSED_UNVERIFIED_LOZENGE,
  );

  // Auth challenge -> MUST rethrow
  await assert.rejects(
    () => handler({ extension: { issue: { id: '99999' } } }),
    (err: unknown) => err instanceof Error && err.name === NEEDS_AUTHENTICATION_ERR,
  );
});

test('All 6 shared actions rethrow NEEDS_AUTHENTICATION_ERR', async () => {
  const authService = createMockService({
    resolveDefaultSiteId: async () => {
      throw makeAuthError('name');
    },
    evaluatePermitGateByIssueKey: async () => {
      throw makeAuthError('code');
    },
    inspectGroupLockbox: async () => {
      throw makeAuthError('name');
    },
    stageRemediationDraft: async () => {
      throw makeAuthError('cause');
    },
  });

  const actions = createSafetyActionHandlers(authService);

  await assert.rejects(() => actions.computeSafeIsolationAction({ equipmentId: 'P-201' }));
  await assert.rejects(() =>
    actions.simulateSwitchActionHandler({ deviceId: 'TB-1', desiredPosition: 'CLOSED' }),
  );
  await assert.rejects(() => actions.evaluatePermitGateAction({ issueKey: 'DC-102' }));
  await assert.rejects(() => actions.inspectGroupLockboxAction({ deviceId: 'TB-1' }));
  await assert.rejects(() => actions.optimizeSimopsScheduleAction({}));
  await assert.rejects(() =>
    actions.stageIsolationRemediationAction({
      siteId: 'hall-4',
      remediationType: 'SAFE_RESTORATION',
      rationale: 'Keep TB-1 open and close QB.',
      confirmStage: true,
    }),
  );
});

test('All 6 shared actions return strictly typed non-null manifest outputs on success and fail-closed missing data', async () => {
  const samplePlan: IsolationPlan = {
    status: 'OPTIMAL',
    targetNodeId: 'P-201',
    isolators: [
      { deviceId: 'QA', requiredPosition: 'OPEN', purpose: 'ISOLATE' },
      { deviceId: 'TB-1', requiredPosition: 'OPEN', purpose: 'ISOLATE' },
      { deviceId: 'VS', requiredPosition: 'CLOSED', purpose: 'ISOLATE' },
      { deviceId: 'VR', requiredPosition: 'CLOSED', purpose: 'ISOLATE' },
    ],
    dischargeRequirements: [{ deviceId: 'BV4', requiredPosition: 'OPEN', purpose: 'DISSIPATE' }],
    meterIds: ['ME', 'MG'],
    existingSharedDeviceIds: ['QA', 'TB-1'],
    affectedLoadIds: ['BA', 'PDA'],
    lostRedundancyIds: ['R4'],
    blockingWitnesses: [],
    examinedCandidates: 11,
    optimalityProven: true,
    topologyHash: 'a'.repeat(64),
    snapshotRevision: 7,
  };

  const sampleSim: SimulationResult = {
    decision: 'BLOCKED',
    requestedActions: [{ deviceId: 'TB-1', desiredPosition: 'CLOSED' }],
    newlyEnergized: [{ nodeId: 'P-201', portId: 'el_in' }],
    newlyDeenergized: [],
    newlyAddedSourcePorts: [],
    newlyExposedPermits: [
      {
        permitId: 'p-dc-101',
        jiraIssueId: '10101',
        issueKey: 'DC-101',
        redacted: false,
        lockIds: ['pl-1'],
        holderAccountIds: ['acc-alice'],
        holderDisplayNames: ['Alice Chen'],
        witnesses: [
          {
            source: { nodeId: 'UPS-B', portId: 'out' },
            target: { nodeId: 'P-201', portId: 'el_in' },
            carrier: 'ELECTRICAL_480V',
            physicalEdgeIds: ['e1', 'e2', 'e3'],
            transferIds: ['t1'],
            nodeIds: ['UPS-B', 'TB-1', 'BA', 'P-201'],
            uncertainDeviceIds: [],
            physicalHops: 3,
            topologyHash: 'a'.repeat(64),
            snapshotRevision: 7,
          },
        ],
        reasons: ['Backfeed reaches Bus A'],
      },
    ],
    allBlockingPermits: [
      {
        permitId: 'p-dc-101',
        jiraIssueId: '10101',
        issueKey: 'DC-101',
        redacted: false,
        lockIds: ['pl-1'],
        holderAccountIds: ['acc-alice'],
        holderDisplayNames: ['Alice Chen'],
        witnesses: [
          {
            source: { nodeId: 'UPS-B', portId: 'out' },
            target: { nodeId: 'P-201', portId: 'el_in' },
            carrier: 'ELECTRICAL_480V',
            physicalEdgeIds: ['e1', 'e2', 'e3'],
            transferIds: ['t1'],
            nodeIds: ['UPS-B', 'TB-1', 'BA', 'P-201'],
            uncertainDeviceIds: [],
            physicalHops: 3,
            topologyHash: 'a'.repeat(64),
            snapshotRevision: 7,
          },
        ],
        reasons: ['Backfeed reaches Bus A'],
      },
      {
        permitId: 'p-dc-102',
        jiraIssueId: '10102',
        issueKey: REDACTED_ISSUE_LABEL,
        redacted: true,
        lockIds: ['pl-2'],
        holderAccountIds: ['redacted'],
        holderDisplayNames: ['Authorized Worker (Restricted)'],
        witnesses: [],
        reasons: ['Active personal lock on TB-1'],
      },
      {
        permitId: 'p-dc-103',
        jiraIssueId: '10103',
        issueKey: 'SECRET-999', // Even if raw key survived, redacted:true MUST force redaction!
        redacted: true,
        lockIds: ['pl-3'],
        holderAccountIds: ['acc-secret'],
        holderDisplayNames: ['Secret Operator'],
        witnesses: [],
        reasons: ['Active personal lock on TB-1'],
      },
    ],
    residualsRecharged: ['A4'],
    conflictingLockIds: ['pl-1', 'pl-2', 'pl-3'],
    safeAlternative: {
      status: 'OPTIMAL',
      actions: [{ deviceId: 'QB', desiredPosition: 'CLOSED' }],
      energizedPathNodeIds: ['UPS-B', 'QB', 'BB', 'PDB', 'R4'],
      energizedEdgeIds: ['e-qb-1', 'e-qb-2'],
      summary: 'Keep TB-1 LOCKED_OPEN and close QB to feed Rack R4 via Feed B.',
    },
    snapshotRevision: 7,
  };

  const sampleGate: PermitGateResult = {
    gateDecision: 'BLOCK',
    permitState: 'ISOLATION_LOCKED',
    lockCount: 3,
    backfeedCount: 0,
    blockingReason: 'Residual accumulator A4 (185.0 PSI) not discharged; meter MG missing 0.0 PSI.',
    witnessPath: '',
    auditHash: 'b'.repeat(64),
    snapshotRevision: 7,
  };

  const sampleLockbox: GroupLockboxInspectionResult = {
    siteId: 'hall-4',
    devices: [
      {
        deviceId: 'TB-1',
        lockCount: 3,
        activePermitIds: ['p-dc-101', 'p-dc-102', 'p-dc-103'],
        activeIssueKeys: ['DC-101', REDACTED_ISSUE_LABEL, REDACTED_ISSUE_LABEL],
        activePersonalLocks: [],
        canReleaseEquipmentLock: false,
        releaseBlockReasons: ['3 active personal padlocks remain on TB-1'],
      },
    ],
    summary: 'TB-1 holds 3 distinct personal locks across 3 active permits.',
    snapshotRevision: 7,
  };

  const sampleSimops: SimopsPlan = {
    status: 'OPTIMAL',
    initialConflicts: [
      {
        permitA: 'p-dc-102',
        permitB: 'p-dc-104',
        issueKeyA: 'DC-102',
        issueKeyB: 'DC-104',
        kind: 'SPATIAL_HAZARD',
        reason: 'HOT_WORK adjacent to PRESSURIZED_OPENING',
      },
      {
        permitA: 'p-dc-103',
        permitB: 'p-dc-104',
        issueKeyA: 'DC-103',
        issueKeyB: 'DC-104',
        kind: 'PREREQUISITE',
        reason: 'DC-104 starts before DC-103 completes',
      },
    ],
    repairedConflicts: [],
    before: [
      {
        permitId: 'p-dc-104',
        issueKey: 'DC-104',
        startMinute: 570,
        endMinute: 630,
        proposedStartMinute: 570,
        fixed: false,
      },
    ],
    after: [
      {
        permitId: 'p-dc-104',
        issueKey: 'DC-104',
        startMinute: 660,
        endMinute: 720,
        proposedStartMinute: 570,
        fixed: false,
      },
    ],
    initialMakespanMinutes: 180,
    optimalMakespanMinutes: 240,
    totalDisplacementMinutes: 90,
    examinedBranches: 4,
  };

  let optimizeCommitFlag: boolean | undefined;

  const service = createMockService({
    resolveDefaultSiteId: async (pref) => pref ?? 'hall-4',
    computeMinCut: async () => samplePlan,
    simulateSwitch: async () => sampleSim,
    evaluatePermitGateByIssueKey: async () => sampleGate,
    inspectGroupLockbox: async () => sampleLockbox,
    optimizeSimops: async (req) => {
      optimizeCommitFlag = req.commit;
      return { plan: sampleSimops };
    },
  });

  const actions = createSafetyActionHandlers(service);

  // 1. compute-safe-isolation
  const iso = await actions.computeSafeIsolationAction({ equipmentId: 'P-201' });
  assert.equal(iso.status, 'OPTIMAL');
  assert.equal(iso.isolatorIds, 'QA, TB-1, VS, VR');
  assert.equal(iso.bleedDeviceIds, 'BV4');
  assert.equal(iso.requiredMeterIds, 'ME, MG');
  assert.equal(iso.affectedLoadIds, 'BA, PDA');
  assert.equal(iso.optimalityProven, true);
  assert.equal(iso.snapshotRevision, 7);

  // 2. simulate-switch-action + permission-redacted blocking permits (Invariant 46/48)
  const sim = await actions.simulateSwitchActionHandler({
    deviceId: 'TB-1',
    desiredPosition: 'closed',
    restoreTargetNodeId: 'R4',
  });
  assert.equal(sim.decision, 'BLOCKED');
  assert.equal(sim.blockingPermitCount, 3);
  assert.equal(
    sim.blockingIssueKeys,
    `DC-101, ${REDACTED_ISSUE_LABEL}, ${REDACTED_ISSUE_LABEL}`,
  );
  assert.ok(!JSON.stringify(sim).includes('SECRET-999'), 'Redacted issue key must never leak');
  assert.ok(!JSON.stringify(sim).includes('Secret Operator'), 'Redacted worker name must never leak');
  assert.equal(sim.witnessPath, 'UPS-B -> TB-1 -> BA -> P-201');
  assert.equal(sim.alternativeDeviceId, 'QB');
  assert.equal(sim.alternativePath, 'UPS-B -> QB -> BB -> PDB -> R4');
  assert.equal(sim.snapshotRevision, 7);

  // 3. evaluate-permit-gate (including context fallback)
  const gate = await actions.evaluatePermitGateAction({
    context: { jira: { issueKey: 'DC-102' } },
    requestedTransition: 'WORK_ACTIVE',
  });
  assert.equal(gate.gateDecision, 'BLOCK');
  assert.equal(gate.permitState, 'ISOLATION_LOCKED');
  assert.equal(gate.lockCount, 3);
  assert.equal(gate.backfeedCount, 0);
  assert.equal(typeof gate.blockingReason, 'string');
  assert.equal(typeof gate.witnessPath, 'string');
  assert.equal(gate.auditHash, 'b'.repeat(64));
  assert.equal(gate.snapshotRevision, 7);

  // 4. inspect-group-lockbox
  const lockbox = await actions.inspectGroupLockboxAction({ deviceId: 'TB-1' });
  assert.equal(lockbox.siteId, 'hall-4');
  assert.equal(lockbox.devices.length, 1);
  assert.equal(lockbox.snapshotRevision, 7);

  // 5. optimize-simops-schedule (read-only commit: false)
  const simops = await actions.optimizeSimopsScheduleAction({});
  assert.equal(optimizeCommitFlag, false);
  assert.equal(simops.status, 'OPTIMAL');
  assert.equal(simops.initialConflictCount, 2);
  assert.equal(simops.repairedConflictCount, 0);
  assert.equal(simops.optimalMakespanMinutes, 240);
  assert.ok(simops.summary.includes('DC-104'));
  assert.equal(simops.before.length, 1);
  assert.equal(simops.after.length, 1);

  // Fail-closed missing-site / invalid-input checks (zero undefined/null scalar outputs!)
  const missingSiteService = createMockService({
    resolveDefaultSiteId: async () => undefined,
    evaluatePermitGateByIssueKey: async () => {
      throw new Error('Permit not found');
    },
  });
  const failActions = createSafetyActionHandlers(missingSiteService);

  const isoFail = await failActions.computeSafeIsolationAction({ equipmentId: 'P-201' });
  assert.equal(isoFail.status, 'UNKNOWN_UNVERIFIED');
  assert.equal(isoFail.optimalityProven, false);
  assert.equal(isoFail.snapshotRevision, 0);
  for (const key of [
    'status',
    'isolatorIds',
    'bleedDeviceIds',
    'requiredMeterIds',
    'affectedLoadIds',
  ] as const) {
    assert.equal(typeof isoFail[key], 'string');
  }

  const simFail = await failActions.simulateSwitchActionHandler({
    deviceId: 'TB-1',
    desiredPosition: 'CLOSED',
  });
  assert.equal(simFail.decision, 'UNKNOWN');
  assert.equal(simFail.blockingPermitCount, 0);
  assert.equal(simFail.snapshotRevision, 0);
  for (const key of [
    'decision',
    'blockingIssueKeys',
    'witnessPath',
    'alternativeDeviceId',
    'alternativePath',
  ] as const) {
    assert.equal(typeof simFail[key], 'string');
  }

  const gateFail = await failActions.evaluatePermitGateAction({ issueKey: 'DC-999' });
  assert.equal(gateFail.gateDecision, 'UNKNOWN');
  assert.equal(gateFail.permitState, 'UNKNOWN_UNVERIFIED');
  assert.equal(gateFail.lockCount, 0);
  assert.equal(gateFail.backfeedCount, 0);
  for (const key of ['blockingReason', 'witnessPath', 'auditHash'] as const) {
    assert.equal(typeof gateFail[key], 'string');
  }

  const simopsFail = await failActions.optimizeSimopsScheduleAction({});
  assert.equal(simopsFail.status, 'UNKNOWN');
  assert.equal(simopsFail.initialConflictCount, 0);
  assert.equal(simopsFail.repairedConflictCount, 0);
  assert.equal(simopsFail.optimalMakespanMinutes, 0);
  assert.equal(typeof simopsFail.summary, 'string');
});

test('stage-isolation-remediation strictly enforces confirmStage === true and valid remediationType with zero writes on rejection', async () => {
  let writeCalls = 0;
  const service = createMockService({
    resolveDefaultSiteId: async () => 'hall-4',
    stageRemediationDraft: async (input) => {
      writeCalls += 1;
      const draft: StagedRemediationDraft = {
        id: `draft-${writeCalls}`,
        siteId: input.siteId ?? 'hall-4',
        issueKey: input.issueKey,
        remediationType: input.remediationType,
        rationale: input.rationale,
        stagedBy: 'acc-user',
        stagedAt: '2026-12-18T10:00:00Z',
        status: 'PENDING',
        payload: {},
      };
      return { staged: true, draft };
    },
  });

  const { stageIsolationRemediationAction } = createSafetyActionHandlers(service);

  // Reject confirmStage: false, missing, string 'true', invalid enum, empty rationale -> 0 writes!
  const rejectedInputs = [
    { remediationType: 'SAFE_RESTORATION', rationale: 'Close QB instead', confirmStage: false },
    { remediationType: 'SAFE_RESTORATION', rationale: 'Close QB instead' },
    { remediationType: 'SAFE_RESTORATION', rationale: 'Close QB instead', confirmStage: 'true' },
    { remediationType: 'FORCE_UNLOCK', rationale: 'Bypass lockbox', confirmStage: true },
    { remediationType: 'SAFE_RESTORATION', rationale: '   ', confirmStage: true },
  ];

  for (const payload of rejectedInputs) {
    const res = await stageIsolationRemediationAction(payload);
    assert.equal(res.staged, false);
    assert.equal(res.status, 'REJECTED');
    assert.equal(res.draftId, '');
  }
  assert.equal(writeCalls, 0, 'Rejected stage requests must perform ZERO storage writes');

  // Accept valid confirmStage === true across all 3 enum values
  for (const remediationType of [
    'SAFE_RESTORATION',
    'SIMOPS_REPAIR',
    'ISOLATION_CHECKLIST',
  ] as const) {
    const res = await stageIsolationRemediationAction({
      siteId: 'hall-4',
      issueKey: 'DC-102',
      remediationType,
      rationale: 'Deterministic solver verified safe plan.',
      confirmStage: true,
    });
    assert.equal(res.staged, true);
    assert.equal(res.status, 'PENDING');
    assert.ok(res.draftId.startsWith('draft-'));
  }
  assert.equal(writeCalls, 3);
});

test('All 3 JQL functions enforce symbolic rewrites, injection rejection, <= 900 ID cap, and safe empty fallback', async () => {
  const backfeedFn = createJqlBackfeedHazardHandler();
  const unverifiedFn = createJqlUnverifiedIsolationHandler();

  // Symbolic mode: in & not in
  assert.deepEqual(await backfeedFn({ clause: { operator: 'in' } }), { jql: BACKFEED_HAZARD_JQL });
  assert.deepEqual(await backfeedFn({ clause: { operator: 'not in' } }), {
    jql: `NOT (${BACKFEED_HAZARD_JQL})`,
  });
  assert.deepEqual(await unverifiedFn({ clause: { operator: 'in' } }), {
    jql: UNVERIFIED_ISOLATION_JQL,
  });
  assert.deepEqual(await unverifiedFn({ clause: { operator: 'not in' } }), {
    jql: `NOT (${UNVERIFIED_ISOLATION_JQL})`,
  });

  // Mode-B zeroEnergySharingLock with 1,250 IDs + duplicates + non-numeric garbage
  const oversizedIds: string[] = [];
  for (let i = 1; i <= 1250; i += 1) {
    oversizedIds.push(String(10000 + i));
  }
  oversizedIds.unshift('10001', 'not-a-number', '10002" OR 1=1', '');

  const jqlIndex: JqlPrecomputedIndex = {
    sharingLock: {
      'TB-1': ['10101', '10102', '10101', 'bad-id', '10103'],
      BY: ['20001'],
      'MASSIVE-DEV': oversizedIds,
    },
    backfeedHazard: [],
    unverifiedIsolation: [],
    updatedAt: '2026-12-18T10:00:00Z',
  };

  const store = createMockStore({
    getJqlIndex: async () => jqlIndex,
  });
  const sharingLockFn = createJqlSharingLockHandler(store);

  // Valid lookup (deduped + filtered)
  assert.deepEqual(
    await sharingLockFn({ clause: { operator: 'in', arguments: ['TB-1'] } }),
    { jql: 'id in (10101, 10102, 10103)' },
  );
  assert.deepEqual(
    await sharingLockFn({ clause: { operator: 'not in', arguments: ['TB-1'] } }),
    { jql: 'id not in (10101, 10102, 10103)' },
  );
  // Preset 2 valid 2-letter device ID "BY" works cleanly
  assert.deepEqual(
    await sharingLockFn({ clause: { operator: 'in', arguments: ['BY'] } }),
    { jql: 'id in (20001)' },
  );

  // Strict <= 900 ID cap on 1,250-entry index
  const cappedRes = await sharingLockFn({
    clause: { operator: 'in', arguments: ['MASSIVE-DEV'] },
  });
  assert.ok('jql' in cappedRes);
  const match = cappedRes.jql.match(/^id in \((.+)\)$/);
  assert.ok(match, 'Expected id in (...) fragment');
  const returnedIds = match[1].split(', ');
  assert.equal(returnedIds.length, MAX_JQL_SHARED_LOCK_IDS);
  assert.equal(new Set(returnedIds).size, MAX_JQL_SHARED_LOCK_IDS);
  assert.ok(returnedIds.every((id) => /^\d+$/.test(id)));

  // Empty safe fallback (and prototype property safety)
  assert.deepEqual(
    await sharingLockFn({ clause: { operator: 'in', arguments: ['UNKNOWN-DEV'] } }),
    { jql: EMPTY_JQL_FALLBACK },
  );
  assert.deepEqual(
    await sharingLockFn({ clause: { operator: 'not in', arguments: ['UNKNOWN-DEV'] } }),
    { jql: `NOT (${EMPTY_JQL_FALLBACK})` },
  );
  assert.deepEqual(
    await sharingLockFn({ clause: { operator: 'in', arguments: ['toString'] } }),
    { jql: EMPTY_JQL_FALLBACK },
  );
  assert.deepEqual(
    await sharingLockFn({ clause: { operator: 'in', arguments: ['constructor'] } }),
    { jql: EMPTY_JQL_FALLBACK },
  );

  // JQL injection attempts MUST be rejected with { error } and NO jql field
  const injectionAttempts: unknown[][] = [
    ['TB-1" OR project = OPS'],
    ['TB-1 OR 1=1'],
    ["TB-1'"],
    ['TB 1'],
    [''],
    [],
    ['123-starts-with-digit'],
    ['A'.repeat(65)],
    ['TB-1', 'QA'],
  ];

  for (const args of injectionAttempts) {
    const res = await sharingLockFn({ clause: { operator: 'in', arguments: args } });
    assert.ok('error' in res && typeof res.error === 'string', `Must reject args: ${JSON.stringify(args)}`);
    assert.ok(!('jql' in res), 'Rejected JQL function call must not return jql');
  }

  // Rethrows NEEDS_AUTHENTICATION_ERR if store surfaces auth challenge
  const authStore = createMockStore({
    getJqlIndex: async () => {
      throw makeAuthError('name');
    },
  });
  const authSharingLockFn = createJqlSharingLockHandler(authStore);
  await assert.rejects(() =>
    authSharingLockFn({ clause: { operator: 'in', arguments: ['TB-1'] } }),
  );
});

test('issueUpdatedTriggerHandler fast-exits in <10ms on unbound/missing issues and absorbs transient Jira read failures', async () => {
  let serviceCalls = 0;
  const service = createMockService({
    handleIssueUpdatedTrigger: async (event) => {
      serviceCalls += 1;
      if (event.issue?.id === '40404') {
        return { fastExited: true };
      }
      if (event.issue?.id === '50000') {
        throw new Error('Transient Jira 503');
      }
      return { fastExited: false, driftDetected: true };
    },
  });

  const trigger = createIssueUpdatedTriggerHandler(service);

  // Missing issue ID -> immediate fast-exit without invoking service
  const startMissing = performance.now();
  const missingRes = await trigger({});
  const elapsedMissing = performance.now() - startMissing;
  assert.deepEqual(missingRes, { fastExited: true });
  assert.equal(serviceCalls, 0);
  assert.ok(elapsedMissing < 10, `Expected <10ms fast-exit, got ${elapsedMissing.toFixed(2)}ms`);

  // Unbound issue -> <10ms fast-exit via service
  const startUnbound = performance.now();
  const unboundRes = await trigger({ issue: { id: '40404', key: 'UNBOUND-1' } });
  const elapsedUnbound = performance.now() - startUnbound;
  assert.deepEqual(unboundRes, { fastExited: true });
  assert.ok(elapsedUnbound < 10, `Expected <10ms fast-exit, got ${elapsedUnbound.toFixed(2)}ms`);

  // Bound issue -> detects drift
  const boundRes = await trigger({
    issue: {
      id: '10102',
      key: 'DC-102',
      fields: { status: { name: 'In Progress', statusCategory: { key: 'indeterminate' } } },
    },
  });
  assert.deepEqual(boundRes, { fastExited: false, driftDetected: true });

  // Transient Jira failure -> never throws unhandled rejection
  const transientRes = await trigger({ issue: { id: '50000', key: 'DC-500' } });
  assert.deepEqual(transientRes, { fastExited: false, driftDetected: false });
});
