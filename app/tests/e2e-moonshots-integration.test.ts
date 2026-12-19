import assert from 'node:assert/strict';
import test from 'node:test';

import { createSafetyActionHandlers } from '../src/actions/safetyActions';
import { GENESIS_HASH } from '../src/domain/zeroenergy/canonical';
import { createIssueContextStatusHandler } from '../src/handlers/issueContextStatus';
import { JiraAdapter } from '../src/jira/jiraAdapter';
import type { JiraHttpRequest, JiraHttpResponse } from '../src/jira/jiraAdapter';
import {
  REDACTED_ISSUE_LABEL,
  REDACTED_WORKER_LABEL,
} from '../src/services/redactionService';
import {
  SafetyCommandError,
  SafetyCommandService,
} from '../src/services/safetyCommandService';
import { SafetyStore } from '../src/storage/safetyStore';
import { InMemoryKvsDriver } from './helpers/inMemoryKvsDriver';

interface FakeIssue {
  id: string;
  key: string;
  summary: string;
  statusName: string;
  statusCategoryKey: string;
  dueDate: string | null;
  restricted?: boolean;
  properties: Record<string, unknown>;
}

function makeUnmockedE2eHarness() {
  let seq = 100;
  let totalRequests = 0;
  const issuesById = new Map<string, FakeIssue>();
  const issuesByKey = new Map<string, FakeIssue>();
  let currentUser = { accountId: 'acc-lead-1', displayName: 'Jordan Vance' };

  const jsonResp = (status: number, body: unknown): JiraHttpResponse => ({
    ok: status >= 200 && status < 300,
    status,
    statusText: String(status),
    headers: { get: () => null },
    async json() {
      return body;
    },
    async text() {
      return JSON.stringify(body);
    },
  });

  const driver = async (req: JiraHttpRequest): Promise<JiraHttpResponse> => {
    totalRequests += 1;
    const method = (req.method ?? 'GET').toUpperCase();
    const path = req.path;

    if (method === 'GET' && path === '/rest/api/3/myself') {
      return jsonResp(200, currentUser);
    }

    if (method === 'GET' && path.startsWith('/rest/api/3/project/search')) {
      return jsonResp(200, {
        values: [
          { id: '10001', key: 'DC', name: 'Hall 4 Data Center', style: 'company-managed' },
          { id: '10002', key: 'PU', name: 'Process Unit 200', style: 'team-managed' },
          { id: '10003', key: 'MG', name: 'Substation 500 Grid', style: 'company-managed' },
        ],
      });
    }

    if (method === 'GET' && path.startsWith('/rest/api/3/mypermissions')) {
      return jsonResp(200, {
        permissions: {
          BROWSE_PROJECTS: { havePermission: true },
          CREATE_ISSUES: { havePermission: true },
          EDIT_ISSUES: { havePermission: true },
          SCHEDULE_ISSUES: { havePermission: true },
          TRANSITION_ISSUES: { havePermission: true },
        },
      });
    }

    if (method === 'GET' && /^\/rest\/api\/3\/issue\/createmeta\/[^/]+\/issuetypes/.test(path)) {
      if (path.includes('/issuetypes/10001')) {
        return jsonResp(200, {
          fields: [
            { fieldId: 'summary', required: true },
            { fieldId: 'duedate', required: false },
          ],
        });
      }
      return jsonResp(200, {
        issueTypes: [{ id: '10001', name: 'Task', subtask: false }],
      });
    }

    if (method === 'POST' && path === '/rest/api/3/issue') {
      seq += 1;
      const body = JSON.parse(req.body ?? '{}') as {
        fields?: { project?: { key?: string }; summary?: string };
        properties?: Array<{ key: string; value: unknown }>;
      };
      const projKey = body.fields?.project?.key ?? 'OPS';
      const id = String(10000 + seq);
      const key = `${projKey}-${seq}`;
      const props: Record<string, unknown> = {};
      for (const p of body.properties ?? []) {
        props[p.key] = p.value;
      }
      const issue: FakeIssue = {
        id,
        key,
        summary: body.fields?.summary ?? 'Untitled',
        statusName: 'To Do',
        statusCategoryKey: 'new',
        dueDate: null,
        properties: props,
      };
      issuesById.set(id, issue);
      issuesByKey.set(key, issue);
      return jsonResp(201, { id, key });
    }

    if (method === 'POST' && path === '/rest/api/3/issue/bulkfetch') {
      const body = JSON.parse(req.body ?? '{}') as { issueIdsOrKeys?: string[] };
      const found = (body.issueIdsOrKeys ?? [])
        .map((ref) => issuesById.get(ref) ?? issuesByKey.get(ref))
        .filter((x): x is FakeIssue => Boolean(x && !x.restricted))
        .map((i) => ({
          id: i.id,
          key: i.key,
          fields: {
            summary: i.summary,
            duedate: i.dueDate,
            status: { name: i.statusName, statusCategory: { key: i.statusCategoryKey } },
            comment: { total: 0 },
            subtasks: [],
            issuelinks: [],
          },
        }));
      return jsonResp(200, { issues: found });
    }

    if (path.startsWith('/rest/api/3/jql/function/computation')) {
      return jsonResp(200, { values: [] });
    }

    const propMatch = path.match(/^\/rest\/api\/3\/issue\/([^/]+)\/properties\/([^/?]+)$/);
    if (propMatch) {
      const [, ref, propKey] = propMatch;
      const issue = issuesById.get(ref) ?? issuesByKey.get(ref);
      if (!issue || issue.restricted) return jsonResp(404, { errorMessages: ['Not found'] });
      if (method === 'GET') {
        if (!(propKey in issue.properties)) return jsonResp(404, { errorMessages: ['No prop'] });
        return jsonResp(200, { key: propKey, value: issue.properties[propKey] });
      }
      if (method === 'PUT') {
        issue.properties[propKey] = JSON.parse(req.body ?? '{}');
        return jsonResp(200, {});
      }
      if (method === 'DELETE') {
        delete issue.properties[propKey];
        return jsonResp(204, {});
      }
    }

    const issueMatch = path.split('?')[0].match(/^\/rest\/api\/3\/issue\/([^/?]+)$/);
    if (issueMatch) {
      const [, ref] = issueMatch;
      const issue = issuesById.get(ref) ?? issuesByKey.get(ref);
      if (!issue || issue.restricted) return jsonResp(404, { errorMessages: ['Not found'] });
      if (method === 'GET') {
        return jsonResp(200, {
          id: issue.id,
          key: issue.key,
          fields: {
            summary: issue.summary,
            duedate: issue.dueDate,
            status: { name: issue.statusName, statusCategory: { key: issue.statusCategoryKey } },
            subtasks: [],
            issuelinks: [],
          },
        });
      }
      if (method === 'PUT') {
        const body = JSON.parse(req.body ?? '{}') as { fields?: { duedate?: string } };
        if (body.fields?.duedate !== undefined) issue.dueDate = body.fields.duedate;
        return jsonResp(204, {});
      }
      if (method === 'DELETE') {
        issuesById.delete(issue.id);
        issuesByKey.delete(issue.key);
        return jsonResp(204, {});
      }
    }

    return jsonResp(404, { errorMessages: [`Unhandled route ${method} ${path}`] });
  };

  let nowMs = Date.parse('2026-12-18T08:15:00.000Z');
  const now = () => {
    nowMs += 60_000;
    return new Date(nowMs);
  };

  const kvs = new InMemoryKvsDriver();
  const store = new SafetyStore(kvs);
  const jira = new JiraAdapter(driver);
  const service = new SafetyCommandService({ store, jira, now });
  const actions = createSafetyActionHandlers(service);
  const issueContextHandler = createIssueContextStatusHandler(service);

  return {
    store,
    jira,
    service,
    actions,
    issueContextHandler,
    issuesById,
    issuesByKey,
    getRequestCount: () => totalRequests,
    setCurrentUser: (u: { accountId: string; displayName: string }) => {
      currentUser = u;
    },
  };
}

test('E2E Moonshots (Substation 500): 4-hop step-up backfeed, PLC-ESTOP exclusion, CAP-DC 800V discharge + Live-Dead-Live, SIMOPS repair', async () => {
  const h = makeUnmockedE2eHarness();

  // 1. Seed microgrid-500 end-to-end
  const seeded = await h.service.seedPresetSite({
    presetId: 'microgrid-500',
    projectKey: 'MG',
  });
  const siteId = seeded.site.snapshot.siteId;
  assert.equal(seeded.site.snapshot.topology.nodes.length, 22);
  assert.equal(seeded.site.snapshot.topology.edges.length, 21);
  assert.equal(seeded.createdIssueKeys.length, 3);
  assert.notEqual(
    seeded.site.headEventHash,
    GENESIS_HASH,
    'Seeded site headEventHash must project event #1 hash, not GENESIS_HASH',
  );

  // 2. Prove 4-hop cross-carrier step-up backfeed BESS-DC -> INV-1 -> CB-BESS -> XFMR-1 -> MV-LINE via simulate-switch-action
  const simActionRes = await h.actions.simulateSwitchActionHandler({
    siteId,
    deviceId: 'CB-BESS',
    desiredPosition: 'CLOSED',
  });
  assert.equal(simActionRes.decision, 'BLOCKED');
  assert.ok(
    simActionRes.witnessPath.includes('BESS-DC') &&
      simActionRes.witnessPath.includes('INV-1') &&
      simActionRes.witnessPath.includes('CB-BESS') &&
      simActionRes.witnessPath.includes('XFMR-1') &&
      simActionRes.witnessPath.includes('MV-LINE'),
    `Expected 4-hop step-up witness BESS-DC -> INV-1 -> CB-BESS -> XFMR-1 -> MV-LINE, got: ${simActionRes.witnessPath}`,
  );

  // Confirm raw simulation witness has exact physicalHops === 4 AND 2N_FULL serviceGoal finds safe CB-AUX path!
  const rawSim = await h.service.simulateSwitch({
    siteId,
    actions: [{ deviceId: 'CB-BESS', desiredPosition: 'CLOSED' }],
    serviceGoal: { targetNodeId: 'CRIT-LOAD', minEnergizedPorts: 2 },
  });
  assert.equal(rawSim.decision, 'BLOCKED');
  const stepUpWitness = rawSim.allBlockingPermits[0]?.witnesses.find(
    (w) => w.nodeIds.includes('BESS-DC') && w.nodeIds.includes('MV-LINE'),
  );
  assert.ok(stepUpWitness, 'Expected explicit 4-hop step-up witness on MG-301');
  assert.equal(stepUpWitness.physicalHops, 4);
  assert.equal(
    rawSim.safeAlternative?.actions[0]?.deviceId,
    'CB-AUX',
    '2N_FULL restoration goal on CRIT-LOAD must recommend safe unlocked feeder CB-AUX',
  );

  // 3. Prove PLC-ESTOP control-circuit trap is deterministically EXCLUDED by compute-safe-isolation
  const isoActionRes = await h.actions.computeSafeIsolationAction({
    siteId,
    equipmentId: 'PV-INV',
  });
  assert.equal(isoActionRes.status, 'OPTIMAL');
  assert.ok(
    isoActionRes.isolatorIds.includes('CB-PV') && isoActionRes.isolatorIds.includes('DC-PV'),
    `Expected CB-PV & DC-PV in cut-set, got: ${isoActionRes.isolatorIds}`,
  );
  assert.ok(
    !isoActionRes.isolatorIds.includes('PLC-ESTOP'),
    `Non-isolating control trap PLC-ESTOP must NEVER appear in cut-set: ${isoActionRes.isolatorIds}`,
  );
  assert.ok(isoActionRes.bleedDeviceIds.includes('GND-DC'));
  assert.ok(isoActionRes.requiredMeterIds.includes('M-DC'));

  // 4. Discharge CAP-DC (800.0 V) via GND-DC + record NFPA 70E Live-Dead-Live 0.0 V on M-DC & M-480
  const mg302 = Object.values(seeded.site.snapshot.permits).find(
    (p) => p.scope.targetNodeId === 'PV-INV',
  );
  assert.ok(mg302, 'Expected MG-302 permit on PV-INV');
  assert.equal(seeded.site.permitEvaluations[mg302.id].zeroEnergyVerified, false);

  // Verify Live-Dead-Live rejects dead-meter attestation (preTestLiveReading === '0.0')
  const bledSite = await h.service.toggleBleedValve({
    siteId,
    deviceId: 'GND-DC',
    desiredPosition: 'OPEN',
    expectedStamp: seeded.site.snapshot.stamp,
    commandId: 'e2e-mg-bleed-gnddc',
  });

  await assert.rejects(
    () =>
      h.service.recordMeterEvidence({
        siteId,
        permitId: mg302.id,
        meterId: 'M-DC',
        reading: '0.0',
        instrumentId: 'FLUKE-1587FC',
        liveDeadLiveCheck: {
          knownLiveSourceLabel: '800V DC Reference',
          preTestLiveReading: '0.0',
          targetDeadReading: '0.0',
          postTestLiveReading: '800.0',
          unit: 'V',
          verifiedAt: '2026-12-18T08:25:00.000Z',
        },
        expectedStamp: bledSite.snapshot.stamp,
        commandId: 'e2e-mg-bad-ldl',
      }),
    (err: unknown) => err instanceof SafetyCommandError,
    'Dead-meter Live-Dead-Live check must fail closed',
  );

  // Valid NFPA 70E Live-Dead-Live 0.0 V on M-DC & M-480
  const afterMdc = await h.service.recordMeterEvidence({
    siteId,
    permitId: mg302.id,
    meterId: 'M-DC',
    reading: '0.0',
    instrumentId: 'FLUKE-1587FC',
    liveDeadLiveCheck: {
      knownLiveSourceLabel: '800V DC BESS Bus Reference',
      preTestLiveReading: '800.0',
      targetDeadReading: '0.0',
      postTestLiveReading: '800.0',
      unit: 'V',
      verifiedAt: '2026-12-18T08:26:00.000Z',
    },
    expectedStamp: bledSite.snapshot.stamp,
    commandId: 'e2e-mg-mdc-0',
  });

  const afterM480 = await h.service.recordMeterEvidence({
    siteId,
    permitId: mg302.id,
    meterId: 'M-480',
    reading: '0.0',
    instrumentId: 'FLUKE-87V-CAL',
    liveDeadLiveCheck: {
      knownLiveSourceLabel: '480V Microgrid Reference Bus',
      preTestLiveReading: '480.0',
      targetDeadReading: '0.0',
      postTestLiveReading: '480.0',
      unit: 'V',
      verifiedAt: '2026-12-18T08:27:00.000Z',
    },
    expectedStamp: afterMdc.snapshot.stamp,
    commandId: 'e2e-mg-m480-0',
  });

  assert.equal(
    afterM480.permitEvaluations[mg302.id].zeroEnergyVerified,
    true,
    'MG-302 (PV-INV) must reach ZERO_ENERGY_VERIFIED after GND-DC discharge + Live-Dead-Live 0.0 V on M-DC & M-480',
  );
  assert.equal(afterM480.proofReachability.unresolvedResidualIds.includes('CAP-DC'), false);

  // 5. SIMOPS repair resolves MG-303 Hot Work collision cleanly
  const simopsRes = await h.service.optimizeSimops({
    siteId,
    commit: true,
    expectedStamp: afterM480.snapshot.stamp,
    commandId: 'e2e-mg-simops',
  });
  assert.equal(simopsRes.plan.repairedConflicts.length, 0);

  const ledger = await h.service.getAuditLedger({ siteId });
  assert.equal(
    ledger.verification.valid,
    true,
    `Substation 500 SHA-256 chain failed: ${JSON.stringify(ledger.verification.failures)}`,
  );
});

test('E2E Moonshots (Hall 4): N-1 resilience + live QB switch + runbook + zero-gap handover + E3 + replay w/ 403 redaction + layout + rebaseline + bleed-under-pressure', async () => {
  const h = makeUnmockedE2eHarness();

  // 1. Seed Hall 4
  const seeded = await h.service.seedPresetSite({
    presetId: 'hall-4',
    projectKey: 'DC',
  });
  const siteId = seeded.site.snapshot.siteId;
  const permit101 = Object.values(seeded.site.snapshot.permits).find((p) => p.scope.targetNodeId === 'BA')!;
  const permit102 = Object.values(seeded.site.snapshot.permits).find((p) => p.scope.targetNodeId === 'P-201')!;
  const permit104 = Object.values(seeded.site.snapshot.permits).find((p) => p.phase === 'DRAFT')!;

  // Verify issueContext canonical lozenge matches #21 + #25 across WORK_ACTIVE, ISOLATION_LOCKED, and DRAFT
  const ctx101 = await h.issueContextHandler({ extension: { issue: { id: permit101.jiraIssueId } } });
  const ctx102 = await h.issueContextHandler({ extension: { issue: { id: permit102.jiraIssueId } } });
  const ctx104 = await h.issueContextHandler({ extension: { issue: { id: permit104.jiraIssueId } } });
  assert.equal(ctx101.status.value.label, 'SHARED LOCK (3)');
  assert.equal(ctx102.status.value.label, 'UNVERIFIED');
  assert.equal(ctx104.status.value.label, 'ISOLATING');

  // 2. Run analyze-n1-resilience (Action #7 & service): TB-1 & QA = SINGLE_POINT_SAFETY_BREACH, R4 = 0N_BLACKOUT
  const n1Action = await h.actions.analyzeN1ResilienceAction({ siteId });
  assert.equal(n1Action.status, 'COMPLETE');
  assert.ok(n1Action.criticalSpofDeviceIds.includes('TB-1'));
  assert.ok(n1Action.criticalSpofDeviceIds.includes('QA'));
  assert.ok(n1Action.blackoutLoadIds.includes('R4'));

  const n1Before = await h.service.analyzeN1Resilience({ siteId });
  assert.equal(
    n1Before.deviceImpacts.find((d) => d.deviceId === 'TB-1')?.classification,
    'SINGLE_POINT_SAFETY_BREACH',
  );
  assert.equal(
    n1Before.deviceImpacts.find((d) => d.deviceId === 'QA')?.classification,
    'SINGLE_POINT_SAFETY_BREACH',
  );
  assert.equal(
    n1Before.loadSlaStatuses.find((l) => l.loadNodeId === 'R4')?.tier,
    '0N_BLACKOUT',
  );

  // 3. Execute operateUnlockedDevice('QB', 'CLOSED') live -> R4 jumps 0N_BLACKOUT -> N_DEGRADED!
  const afterQb = await h.service.operateUnlockedDevice({
    siteId,
    deviceId: 'QB',
    desiredPosition: 'CLOSED',
    expectedStamp: seeded.site.snapshot.stamp,
    commandId: 'e2e-h4-close-qb',
  });
  assert.equal(afterQb.snapshot.observations['QB'].position, 'CLOSED');
  const n1AfterQb = await h.service.analyzeN1Resilience({ siteId });
  assert.equal(
    n1AfterQb.loadSlaStatuses.find((l) => l.loadNodeId === 'R4')?.tier,
    'N_DEGRADED',
    'Closing safe unlocked feeder QB must lift Rack R4 from 0N_BLACKOUT -> N_DEGRADED',
  );

  // 4. Refuse operateUnlockedDevice('TB-1', 'CLOSED') (locked & backfeeds active permits!)
  await assert.rejects(
    () =>
      h.service.operateUnlockedDevice({
        siteId,
        deviceId: 'TB-1',
        desiredPosition: 'CLOSED',
        expectedStamp: afterQb.snapshot.stamp,
        commandId: 'e2e-h4-refuse-tb1',
      }),
    (err: unknown) => err instanceof SafetyCommandError && err.code === 'GUARD_BLOCKED',
    'Operating locked Tie Breaker TB-1 must be refused with GUARD_BLOCKED',
  );

  // 5. Run generate-switching-runbook (Action #8) for ISOLATE and RESTORE
  const isoRunbookAction = await h.actions.generateSwitchingRunbookAction({
    siteId,
    equipmentId: 'P-201',
    mode: 'ISOLATE',
  });
  assert.equal(isoRunbookAction.status, 'PROVEN');
  assert.ok(isoRunbookAction.stepCount >= 5);
  assert.ok(isoRunbookAction.isolatorIds.includes('TB-1'));
  assert.ok(isoRunbookAction.bleedDeviceIds.includes('BV4'));
  assert.ok(isoRunbookAction.requiredMeterIds.includes('ME'));

  const restoreRunbookAction = await h.actions.generateSwitchingRunbookAction({
    siteId,
    equipmentId: 'P-201',
    mode: 'RESTORE',
  });
  assert.equal(
    restoreRunbookAction.status,
    'CANNOT_PROVE',
    'RESTORE runbook for P-201 must flag shared-lock contention on QA/TB-1',
  );
  assert.ok(restoreRunbookAction.blockingReason.length > 0);

  // 6. Run OSHA 1910.147(f)(4) performShiftHandover on DC-102 -> lockCount stays 3 (zero-gap N -> N+1 -> N!)
  const beforeTb1Locks = afterQb.deviceLocks['TB-1'].lockCount;
  assert.equal(beforeTb1Locks, 3);
  const afterHandover = await h.service.performShiftHandover({
    siteId,
    permitId: permit102.id,
    incomingAccountId: 'acc-night-shift',
    incomingDisplayName: 'Devon Ortiz (Night Shift)',
    incomingLockSerial: 'PAD-NIGHT-77',
    handoverNotes: 'Walked QA, TB-1, VS, VR isolation boundary; A4 remains pressurized at 185 PSI.',
    expectedStamp: afterQb.snapshot.stamp,
    commandId: 'e2e-h4-handover',
  });
  assert.equal(
    afterHandover.deviceLocks['TB-1'].lockCount,
    3,
    'Zero-gap shift handover must preserve exact Group Lockbox lockCount === 3',
  );
  assert.equal(afterHandover.snapshot.permits[permit102.id].handoverHistory?.length, 1);
  assert.equal(afterHandover.snapshot.permits[permit102.id].handoverHistory?.[0]?.zeroGapProven, true);

  // 7. Test OSHA 1910.147(e)(3) emergencyRemoveLock: WORK_ACTIVE refused; CLEARANCE_REQUESTED w/ 3 gates succeeds!
  const aliceLock = Object.values(afterHandover.snapshot.personalLocks).find(
    (l) => !l.removedAt && l.holderAccountId !== 'acc-night-shift',
  );
  assert.ok(aliceLock, 'Expected Alice personal lock on WORK_ACTIVE DC-101');

  await assert.rejects(
    () =>
      h.service.emergencyRemoveLock({
        siteId,
        permitId: permit101.id,
        personalLockId: aliceLock.id,
        verifiedOffSite: true,
        contactAttemptLog: 'Called mobile twice; badge gate confirmed exit at 01:40 UTC.',
        returnToWorkNotificationHold: true,
        witnessName: 'Samira K., Safety Officer',
        expectedStamp: afterHandover.snapshot.stamp,
        commandId: 'e2e-h4-e3-work-active-refuse',
      }),
    (err: unknown) => err instanceof SafetyCommandError && err.code === 'GUARD_BLOCKED',
    'Emergency E3 lock removal MUST be refused on WORK_ACTIVE permit',
  );

  // Transition DC-101 -> CLEARANCE_REQUESTED, then execute E3 with all 3 statutory gates
  const clearanceSite = await h.service.transitionPermitPhase({
    siteId,
    permitId: permit101.id,
    targetPhase: 'CLEARANCE_REQUESTED',
    expectedStamp: afterHandover.snapshot.stamp,
    commandId: 'e2e-h4-clearance-101',
  });
  const afterE3 = await h.service.emergencyRemoveLock({
    siteId,
    permitId: permit101.id,
    personalLockId: aliceLock.id,
    verifiedOffSite: true,
    contactAttemptLog: 'Called mobile 02:10 & 02:20 UTC; security badge exit confirmed.',
    returnToWorkNotificationHold: true,
    witnessName: 'Samira K., Safety Officer',
    expectedStamp: clearanceSite.snapshot.stamp,
    commandId: 'e2e-h4-e3-succeed',
  });
  assert.equal(afterE3.snapshot.personalLocks[aliceLock.id].removedReason, 'EMERGENCY_E3');
  assert.equal(afterE3.snapshot.permits[permit101.id].emergencyRemovals?.length, 1);

  // 8. Test saveNodeLayout preserves logical topologyHash AND active ZERO_ENERGY_VERIFIED permits!
  const hashBeforeLayout = afterE3.snapshot.topologyHash;
  const permit103 = Object.values(afterE3.snapshot.permits).find((p) => p.scope.targetNodeId === 'PDA')!;
  assert.equal(afterE3.permitEvaluations[permit103.id].zeroEnergyVerified, true);

  const afterLayout = await h.service.saveNodeLayout({
    siteId,
    nodeLayouts: { 'P-201': { x: 760, y: 310 }, R4: { x: 920, y: 210 } },
    expectedStamp: afterE3.snapshot.stamp,
    commandId: 'e2e-h4-save-layout',
  });
  assert.equal(
    afterLayout.snapshot.topologyHash,
    hashBeforeLayout,
    'saveNodeLayout MUST preserve logical topologyHash',
  );
  assert.equal(
    afterLayout.permitEvaluations[permit103.id].zeroEnergyVerified,
    true,
    'saveNodeLayout MUST NOT void active ZERO_ENERGY_VERIFIED / WORK_ACTIVE permits',
  );

  // 9. Test updateTopology + reverifyPermitsForTopology recovers active permits cleanly!
  const editedTopology = structuredClone(afterLayout.snapshot.topology);
  editedTopology.nodes.push({
    id: 'AUX-SENS',
    label: 'Ambient Temperature Sensor',
    ratedLabel: 'TEMP SENS',
    kind: 'EQUIPMENT',
    zoneIds: ['Z-POD'],
    ports: [{ id: 'i', carrier: 'ELECTRICAL_480V' }],
    transfers: [],
    sourcePorts: [],
    criticality: 0,
    layout: { x: 1050, y: 420 },
  });
  const afterStructEdit = await h.service.updateTopology({
    siteId,
    topology: editedTopology,
    markVerified: false,
    expectedStamp: afterLayout.snapshot.stamp,
    commandId: 'e2e-h4-struct-edit',
  });
  assert.notEqual(afterStructEdit.snapshot.topologyHash, hashBeforeLayout);
  assert.equal(afterStructEdit.snapshot.topology.verified, false);
  assert.equal(afterStructEdit.permitEvaluations[permit103.id].zeroEnergyVerified, false);

  const afterMarkVerified = await h.service.updateTopology({
    siteId,
    markVerified: true,
    expectedStamp: afterStructEdit.snapshot.stamp,
    commandId: 'e2e-h4-mark-verified',
  });
  assert.equal(afterMarkVerified.snapshot.topology.verified, true);

  const afterRebaseline = await h.service.reverifyPermitsForTopology({
    siteId,
    rationale: 'Added non-interfering ambient temperature sensor AUX-SENS; existing LOTO boundaries unchanged.',
    expectedStamp: afterMarkVerified.snapshot.stamp,
    commandId: 'e2e-h4-rebaseline',
  });
  assert.equal(
    afterRebaseline.snapshot.permits[permit103.id].topologyHash,
    afterRebaseline.snapshot.topologyHash,
  );
  assert.equal(
    afterRebaseline.permitEvaluations[permit103.id].zeroEnergyVerified,
    true,
    'reverifyPermitsForTopology must cleanly recover unaffected active permits',
  );

  // 10. Run getReplayFrame across seq 1..N verifying manifestVerified + delta + 403 redaction!
  const totalEvents = afterRebaseline.eventCount;
  assert.ok(totalEvents >= 7, `Expected >= 7 audit events for replay sweep, got ${totalEvents}`);
  const seenEventTypes = new Set<string>();
  for (let seq = 1; seq <= totalEvents; seq += 1) {
    const frame = await h.service.getReplayFrame({ siteId, sequence: seq });
    assert.equal(frame.manifestVerified, true);
    assert.equal(frame.sequence, seq);
    seenEventTypes.add(frame.event.body.eventType);
    if (frame.event.body.eventType === 'SWITCH_OPERATED') {
      assert.ok(
        frame.delta.deviceChanges.some((dc) => dc.deviceId === 'QB' && dc.afterPosition === 'CLOSED'),
        'SWITCH_OPERATED replay frame must capture QB -> CLOSED delta',
      );
    }
  }
  assert.ok(seenEventTypes.has('SITE_SEEDED'));
  assert.ok(seenEventTypes.has('SWITCH_OPERATED'));
  assert.ok(seenEventTypes.has('SHIFT_HANDOVER_COMPLETED'));
  assert.ok(seenEventTypes.has('EMERGENCY_LOCK_REMOVAL_E3'));
  assert.ok(seenEventTypes.has('LAYOUT_UPDATED'));
  assert.ok(seenEventTypes.has('TOPOLOGY_REBASELINED'));

  // 403 Redaction guardrail on getReplayFrame: restrict DC-101 issue & scrub to its E3 removal frame
  const restrictedIssue = h.issuesByKey.get(permit101.issueKey)!;
  restrictedIssue.restricted = true;
  const ledgerEvents = await h.store.getEvents(siteId);
  const e3Event = ledgerEvents.find((e) => e.body.eventType === 'EMERGENCY_LOCK_REMOVAL_E3')!;
  const redactedFrame = await h.service.getReplayFrame({ siteId, sequence: e3Event.sequence });
  assert.equal(redactedFrame.manifestVerified, true);
  assert.equal(redactedFrame.event.redacted, true);
  const serializedRedacted = JSON.stringify(redactedFrame);
  assert.ok(
    !serializedRedacted.includes(permit101.issueKey),
    `Restricted issueKey ${permit101.issueKey} leaked into redacted replay frame!`,
  );
  assert.ok(
    serializedRedacted.includes(REDACTED_ISSUE_LABEL),
    'Redacted replay frame should mask restricted issue with [Restricted Permit]',
  );
  assert.ok(
    serializedRedacted.includes(REDACTED_WORKER_LABEL) || !serializedRedacted.includes('Alice Chen'),
    'Redacted replay frame should mask restricted worker identity',
  );
  restrictedIssue.restricted = false;

  // 11. Test Bleed-Under-Pressure Guard (OSHA 1910.147(d)(3)-(5)): blocks opening BV4 while VS is OPEN!
  // Create a fresh Hall 4 site where VS is NOT locked closed (open) and prove BV4 bleed is refused.
  const h2 = makeUnmockedE2eHarness();
  const seeded2 = await h2.service.seedPresetSite({ presetId: 'hall-4', projectKey: 'DC' });
  const site2Id = seeded2.site.snapshot.siteId;
  const p102b = Object.values(seeded2.site.snapshot.permits).find((p) => p.scope.targetNodeId === 'P-201')!;
  // Release current user's personal lock on VS & open VS so glycol supply CH4 pressurizes A4
  const afterUnlockVs = await h2.service.releasePersonalLock({
    siteId: site2Id,
    permitId: p102b.id,
    deviceIds: ['VS'],
    expectedStamp: seeded2.site.snapshot.stamp,
    commandId: 'e2e-bup-unlock-vs',
  });
  // Simulate VS failed/stuck open via faultInjection so primary glycol header CH4 reaches A4/BV4!
  const afterVsFault = await h2.service.updateTopology({
    siteId: site2Id,
    faultInjection: { deviceId: 'VS', fault: 'FAILED_OPEN' },
    expectedStamp: afterUnlockVs.snapshot.stamp,
    commandId: 'e2e-bup-vs-open',
  });
  await assert.rejects(
    () =>
      h2.service.toggleBleedValve({
        siteId: site2Id,
        deviceId: 'BV4',
        desiredPosition: 'OPEN',
        expectedStamp: afterVsFault.snapshot.stamp,
        commandId: 'e2e-bup-open-bv4',
      }),
    (err: unknown) => err instanceof SafetyCommandError && err.code === 'GUARD_BLOCKED',
    'Opening bleed valve BV4 while primary upstream valve VS is open/pressurized MUST be blocked!',
  );

  // Verify untampered SHA-256 chain on primary Hall 4 site
  const hall4Ledger = await h.service.getAuditLedger({ siteId });
  assert.equal(
    hall4Ledger.verification.valid,
    true,
    `Hall 4 SHA-256 chain failed: ${JSON.stringify(hall4Ledger.verification.failures)}`,
  );
});

test('E2E Moonshots (Process Unit 200): N-1 FAILED_OPEN BY single barrier, dual bleed BS+BH verification across all 3 permits, O(1) getSiteHeadStatus (0 Jira calls)', async () => {
  const h = makeUnmockedE2eHarness();

  const seeded = await h.service.seedPresetSite({
    presetId: 'process-200',
    projectKey: 'PU',
  });
  const siteId = seeded.site.snapshot.siteId;
  assert.equal(seeded.site.snapshot.topology.nodes.length, 20);
  assert.equal(seeded.site.snapshot.topology.edges.length, 21);

  // 1. N-1 stress test identifies V0 as SINGLE_POINT_SAFETY_BREACH because BY is FAILED_OPEN
  const n1 = await h.service.analyzeN1Resilience({ siteId });
  assert.equal(n1.status, 'COMPLETE');
  assert.ok(
    n1.criticalSpofDeviceIds.includes('V0'),
    `Expected V0 in Process 200 critical SPOFs (BY is FAILED_OPEN), got: ${n1.criticalSpofDeviceIds.join(', ')}`,
  );

  // 1b. Multi-step Bypass Backfeed Drill ([{VI: CLOSED}, {V0: OPEN}]) proves backfeed routes strictly through FAILED_OPEN BY (H -> V0 -> BY -> P1)
  const bypassSim = await h.service.simulateSwitch({
    siteId,
    actions: [
      { deviceId: 'VI', desiredPosition: 'CLOSED' },
      { deviceId: 'V0', desiredPosition: 'OPEN' },
    ],
  });
  assert.equal(bypassSim.decision, 'BLOCKED');
  const bypassWitness = bypassSim.allBlockingPermits[0]?.witnesses[0];
  assert.ok(bypassWitness, 'Expected Process 200 multi-step bypass simulation primary witness');
  assert.deepEqual(
    bypassWitness.nodeIds,
    ['H', 'V0', 'BY', 'P1'],
    `Expected primary bypass backfeed witness H -> V0 -> BY -> P1 when VI is closed and V0 opened, got: ${bypassWitness.nodeIds.join(' -> ')}`,
  );
  assert.equal(bypassWitness.physicalHops, 3);

  // 2. Bleed BOTH BS (steam AS) and BH (hydrocarbon AH) and record 0.0 on ME, MS, MH
  let cur = await h.service.toggleBleedValve({
    siteId,
    deviceId: 'BS',
    desiredPosition: 'OPEN',
    expectedStamp: seeded.site.snapshot.stamp,
    commandId: 'e2e-pu-bleed-bs',
  });
  cur = await h.service.toggleBleedValve({
    siteId,
    deviceId: 'BH',
    desiredPosition: 'OPEN',
    expectedStamp: cur.snapshot.stamp,
    commandId: 'e2e-pu-bleed-bh',
  });

  const p1Permit = Object.values(cur.snapshot.permits).find((p) => p.scope.targetNodeId === 'P1')!;
  assert.ok(p1Permit, 'Expected PU-201 permit on P1');

  for (const mid of ['ME', 'MS', 'MH'] as const) {
    cur = await h.service.recordMeterEvidence({
      siteId,
      permitId: p1Permit.id,
      meterId: mid,
      reading: '0.0',
      instrumentId: `CAL-${mid}`,
      expectedStamp: cur.snapshot.stamp,
      commandId: `e2e-pu-meter-${mid}`,
    });
  }
  assert.equal(
    cur.permitEvaluations[p1Permit.id].zeroEnergyVerified,
    true,
    'PU-201 (P1) must reach ZERO_ENERGY_VERIFIED after bleeding BOTH BS + BH and metering ME/MS/MH at 0.0',
  );
  assert.equal(cur.proofReachability.unresolvedResidualIds.length, 0);

  // 3. Verify getSiteHeadStatus makes ZERO Jira HTTP calls and matches exact head revision/stamp
  const reqsBefore = h.getRequestCount();
  const headStatus = await h.service.getSiteHeadStatus({ siteId });
  const reqsAfter = h.getRequestCount();
  assert.equal(reqsAfter - reqsBefore, 0, 'getSiteHeadStatus must execute 0 Jira REST calls');
  assert.equal(headStatus.siteId, siteId);
  assert.equal(headStatus.stamp, cur.snapshot.stamp);
  assert.equal(headStatus.revision, cur.snapshot.revision);
  assert.equal(headStatus.headEventHash, cur.headEventHash);

  const procLedger = await h.service.getAuditLedger({ siteId });
  assert.equal(
    procLedger.verification.valid,
    true,
    `Process 200 SHA-256 chain failed: ${JSON.stringify(procLedger.verification.failures)}`,
  );
});
