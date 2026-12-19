import assert from 'node:assert/strict';
import test from 'node:test';
import api from '@forge/api';
import { readFileSync } from 'node:fs';
import { computeDeviceLockSummary } from '../src/domain/zeroenergy/lockbox';
import { REDACTED_ISSUE_LABEL, REDACTED_WORKER_LABEL } from '../src/services/redactionService';
import { createSafetyActionHandlers } from '../src/actions/safetyActions';
import { createIssueContextStatusHandler } from '../src/handlers/issueContextStatus';
import { createIssueUpdatedTriggerHandler } from '../src/handlers/issueTrigger';
import { createJqlSharingLockHandler } from '../src/handlers/jqlFunctions';
import { JiraAdapter } from '../src/jira/jiraAdapter';
import type { JiraHttpRequest, JiraHttpResponse } from '../src/jira/jiraAdapter';
import { SafetyCommandService } from '../src/services/safetyCommandService';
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
  commentCount?: number;
  subtasks: unknown[];
  issuelinks: unknown[];
  properties: Record<string, unknown>;
}

function makeFakeJiraDriver() {
  let seq = 100;
  const issuesById = new Map<string, FakeIssue>();
  const issuesByKey = new Map<string, FakeIssue>();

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
    const method = (req.method ?? 'GET').toUpperCase();
    const path = req.path;

    if (method === 'GET' && path === '/rest/api/3/myself') {
      return jsonResp(200, { accountId: 'acc-judge-1', displayName: 'Judge Engineer' });
    }

    if (method === 'GET' && path.startsWith('/rest/api/3/project/search')) {
      return jsonResp(200, {
        values: [{ id: '10001', key: 'OPS', name: 'Operations', style: 'next-gen' }],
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

    if (method === 'GET' && path.startsWith('/rest/api/3/issue/createmeta/OPS/issuetypes')) {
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
        fields?: { summary?: string };
        properties?: Array<{ key: string; value: unknown }>;
      };
      const id = String(10000 + seq);
      const key = `OPS-${seq}`;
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
        subtasks: [],
        issuelinks: [],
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
            comment: { total: i.commentCount ?? 0 },
            subtasks: i.subtasks,
            issuelinks: i.issuelinks,
          },
        }));
      return jsonResp(200, { issues: found });
    }

    const propMatch = path.match(/^\/rest\/api\/3\/issue\/([^/]+)\/properties\/([^/?]+)$/);
    if (propMatch) {
      const [, ref, propKey] = propMatch;
      const issue = issuesById.get(ref) ?? issuesByKey.get(ref);
      if (!issue) return jsonResp(404, { errorMessages: ['Not found'] });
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
      if (!issue) return jsonResp(404, { errorMessages: ['Not found'] });
      if (method === 'GET') {
        return jsonResp(200, {
          id: issue.id,
          key: issue.key,
          fields: {
            summary: issue.summary,
            duedate: issue.dueDate,
            status: { name: issue.statusName, statusCategory: { key: issue.statusCategoryKey } },
            subtasks: issue.subtasks,
            issuelinks: issue.issuelinks,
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

    return jsonResp(404, { errorMessages: [`Unhandled mock route ${method} ${path}`] });
  };

  return { driver, issuesById, issuesByKey, jsonResp };
}

test('Full E2E Backend Integration (Wave 1A + 1B + 1C): Seed Hall 4 -> Min-Cut -> Bleed & 0.0 Meter -> Lockbox Contention -> Backfeed + Safe QB -> SIMOPS -> JQL -> Trigger -> Ledger -> Cleanup', async () => {
  const kvsDriver = new InMemoryKvsDriver();
  const store = new SafetyStore(kvsDriver);
  const fakeJira = makeFakeJiraDriver();
  const jira = new JiraAdapter(fakeJira.driver);
  let nowMs = Date.parse('2026-12-18T10:00:00Z');
  const service = new SafetyCommandService({
    store,
    jira,
    now: () => {
      nowMs += 1000;
      return new Date(nowMs);
    },
  });
  const actions = createSafetyActionHandlers(service);
  const jqlSharingLock = createJqlSharingLockHandler(store);
  const ctxStatus = createIssueContextStatusHandler(service);
  const trigger = createIssueUpdatedTriggerHandler(service);

  // 1. Seed Hall 4 preset (4 real Jira permits with inline properties)
  const seeded = await service.seedPresetSite({
    presetId: 'hall-4',
    projectKey: 'OPS',
  });
  assert.equal(seeded.createdIssueKeys.length, 4);
  const siteId = seeded.site.snapshot.siteId;
  let stamp = seeded.site.snapshot.stamp;

  const dc102 = seeded.site.snapshot.permits['DC-102'];
  assert.ok(dc102, 'DC-102 permit exists');
  assert.equal(seeded.site.permitEvaluations['DC-102'].effectiveState, 'ISOLATION_LOCKED');
  assert.equal(seeded.site.permitEvaluations['DC-102'].zeroEnergyVerified, false);

  // 2. Verify jira:issueContext dynamic lozenge on DC-102 (unverified -> moved/UNVERIFIED or SHARED LOCK)
  const lozengeBefore = await ctxStatus({ extension: { issue: { id: dc102.jiraIssueId } } });
  assert.ok(['UNVERIFIED', 'ISOLATING', 'SHARED LOCK (3)'].includes(lozengeBefore.status.value.label));

  // 3. Compute Min-Cut via shared Rovo/MCP/Automation action
  const minCutAction = await actions.computeSafeIsolationAction({ siteId, equipmentId: 'P-201' });
  assert.equal(minCutAction.status, 'OPTIMAL');
  assert.equal(minCutAction.optimalityProven, true);
  assert.equal(minCutAction.isolatorIds.split(',').map((s) => s.trim()).sort().join(','), 'QA,TB-1,VR,VS');
  assert.equal(minCutAction.bleedDeviceIds.trim(), 'BV4');
  assert.equal(minCutAction.requiredMeterIds.split(',').map((s) => s.trim()).sort().join(','), 'ME,MG');

  // 4. Live non-zero meter reading rejected with GUARD_BLOCKED + logged as METER_LIVE_DETECTED
  await assert.rejects(
    () =>
      service.recordMeterEvidence({
        siteId,
        permitId: 'DC-102',
        meterId: 'MG',
        reading: '185.0',
        instrumentId: 'FLUKE-P1',
        expectedStamp: stamp,
        commandId: 'cmd-live-meter',
      }),
    (err: unknown) => (err as { code?: string })?.code === 'GUARD_BLOCKED',
  );
  const afterLive = await service.getSiteState({ siteId });
  stamp = afterLive.snapshot.stamp;
  assert.equal(afterLive.permitEvaluations['DC-102'].zeroEnergyVerified, false);

  // 5. Vent bleed valve BV4 + record exact 0.0 V (ME) and 0.0 PSI (MG) -> transition to ZERO_ENERGY_VERIFIED
  const afterBleed = await service.toggleBleedValve({
    siteId,
    deviceId: 'BV4',
    desiredPosition: 'OPEN',
    expectedStamp: stamp,
    commandId: 'cmd-bleed-bv4',
  });
  stamp = afterBleed.snapshot.stamp;
  // Physics decay gate: the A4 placard requires 8 s of venting before "0.0" PSI is physically plausible.
  nowMs += 10_000;

  const afterME = await service.recordMeterEvidence({
    siteId,
    permitId: 'DC-102',
    meterId: 'ME',
    reading: '0.0',
    instrumentId: 'FLUKE-87V',
    expectedStamp: stamp,
    commandId: 'cmd-meter-me',
  });
  stamp = afterME.snapshot.stamp;

  const afterMG = await service.recordMeterEvidence({
    siteId,
    permitId: 'DC-102',
    meterId: 'MG',
    reading: '0.0',
    instrumentId: 'FLUKE-P1',
    expectedStamp: stamp,
    commandId: 'cmd-meter-mg',
  });
  stamp = afterMG.snapshot.stamp;

  assert.equal(afterMG.permitEvaluations['DC-102'].zeroEnergyVerified, true);
  assert.equal(afterMG.permitEvaluations['DC-102'].effectiveState, 'ZERO_ENERGY_VERIFIED');

  const afterWorkActive = await service.transitionPermitPhase({
    siteId,
    permitId: 'DC-102',
    targetPhase: 'WORK_ACTIVE',
    expectedStamp: stamp,
    commandId: 'cmd-work-active-dc102',
  });
  stamp = afterWorkActive.snapshot.stamp;
  assert.equal(afterWorkActive.permitEvaluations['DC-102'].effectiveState, 'WORK_ACTIVE');

  // 6. Simulate closing TB-1 with Restore R4 goal via shared action -> BLOCKED + 3-hop witness + Safe QB!
  const simAction = await actions.simulateSwitchActionHandler({
    siteId,
    deviceId: 'TB-1',
    desiredPosition: 'CLOSED',
    restoreTargetNodeId: 'R4',
  });
  assert.equal(simAction.decision, 'BLOCKED');
  assert.equal(simAction.blockingPermitCount, 3);
  assert.equal(simAction.witnessPath, 'UPS-B -> TB-1 -> BA -> P-201');
  assert.equal(simAction.alternativeDeviceId, 'QB');
  assert.match(simAction.alternativePath, /UPS-B.*QB.*BB.*PDB.*R4/);

  // 7. Work must stop before the last worker can relinquish any required isolator.
  await assert.rejects(service.releasePersonalLock({
    siteId, permitId: 'DC-102', expectedStamp: stamp, commandId: 'premature-release', deviceIds: ['VS'],
  }), { code: 'GUARD_BLOCKED', message: /CLEARANCE_REQUESTED/ });
  const clearance = await service.transitionPermitPhase({
    siteId, permitId: 'DC-102', targetPhase: 'CLEARANCE_REQUESTED', expectedStamp: stamp, commandId: 'clearance',
  });
  stamp = clearance.snapshot.stamp;
  const afterRelease = await service.releasePersonalLock({
    siteId,
    permitId: 'DC-102',
    expectedStamp: stamp,
    commandId: 'cmd-release-dc102',
  });
  stamp = afterRelease.snapshot.stamp;
  assert.equal(afterRelease.deviceLocks['TB-1'].lockCount, 2);
  assert.equal(afterRelease.deviceLocks['TB-1'].canReleaseEquipmentLock, false);

  for (const permitId of ['DC-101', 'DC-102', 'DC-103']) {
    const issue = fakeJira.issuesById.get(afterRelease.snapshot.permits[permitId].jiraIssueId)!;
    const property = issue.properties['com.zeroenergy.permit'] as { lockCount: number; snapshotRevision: number };
    assert.equal(property.lockCount, 2);
    assert.equal(property.snapshotRevision, afterRelease.snapshot.revision);
  }
  const close = (deviceId: string) => actions.simulateSwitchActionHandler({ siteId, deviceId, desiredPosition: 'CLOSED' });
  assert.equal((await close('QB')).decision, 'NO_MODELED_CONFLICT');
  assert.equal((await close('TB-1')).decision, 'BLOCKED');
  assert.equal((await close('TB-1')).blockingPermitCount, 2);

  // 8. Native JQL function zeroEnergySharingLock("TB-1") reflects remaining 2 locked permits!
  const jqlRes = await jqlSharingLock({ clause: { operator: 'in', arguments: ['TB-1'] } });
  assert.ok('jql' in jqlRes && jqlRes.jql.startsWith('id in ('));
  const returnedIds = jqlRes.jql.match(/\d+/g) ?? [];
  assert.equal(returnedIds.length, 2);

  // 9. SIMOPS detect + repair + commit shifts DC-104 cleanly to 11:00-12:00 (0 conflicts)
  const simopsAction = await actions.optimizeSimopsScheduleAction({ siteId });
  assert.equal(simopsAction.status, 'OPTIMAL');
  assert.equal(simopsAction.initialConflictCount, 2);
  assert.equal(simopsAction.repairedConflictCount, 0);

  const simopsCommit = await service.optimizeSimops({
    siteId,
    commit: true,
    expectedStamp: stamp,
    commandId: 'cmd-simops-commit',
  });
  assert.ok(simopsCommit.site);
  assert.deepEqual(simopsCommit.syncWarnings, []);
  stamp = simopsCommit.site.snapshot.stamp;
  assert.equal(simopsCommit.site.snapshot.permits['DC-104'].schedule.proposedStart, 660); // 11:00

  // 10. Trigger fast-exits on unbound issue in <10ms
  const t0 = performance.now();
  await trigger({ issue: { id: '999999', key: 'UNBOUND-1' } });
  assert.ok(performance.now() - t0 < 10);

  // 11. Audit ledger verifies full SHA-256 chain end-to-end across all committed commands!
  const ledger = await service.getAuditLedger({ siteId });
  assert.equal(ledger.verification.valid, true);
  assert.ok(ledger.events.length >= 7);

  // 12. Cleanup deletes all 4 unmodified example issues and clears KVS
  const cleanup = await service.cleanupExampleSite({ siteId });
  assert.equal(cleanup.deletedIssueKeys.length, 4);
  assert.equal(fakeJira.issuesById.size, 0);
});

async function setup(presetId: 'hall-4' | 'process-200' = 'hall-4') {
  const driver = new InMemoryKvsDriver();
  const store = new SafetyStore(driver);
  const fake = makeFakeJiraDriver();
  const jira = new JiraAdapter(fake.driver);
  let now = Date.parse('2026-12-18T10:00:00Z');
  const service = new SafetyCommandService({ store, jira, now: () => new Date(now += 1000) });
  const { site } = await service.seedPresetSite({ projectKey: 'OPS', presetId });
  const { siteId } = site.snapshot;
  const actions = createSafetyActionHandlers(service);
  const command = async (commandId: string) => ({
    siteId, commandId, expectedStamp: (await store.getSiteHead(siteId))!.stamp,
  });
  const meter = async (commandId: string, meterId: string, reading = '0.0', permitId = 'DC-102') =>
    service.recordMeterEvidence({ ...await command(commandId), meterId, reading, permitId, instrumentId: 'T1' });
  // Physics decay gate: the A4 placard requires 8 s of venting before a "0.0" PSI reading is plausible.
  const advance = (ms: number) => { now += ms; };
  const bleed = async (commandId: string, desiredPosition: 'OPEN' | 'CLOSED' = 'OPEN') => {
    const view = await service.toggleBleedValve({ ...await command(commandId), desiredPosition, deviceId: 'BV4' });
    if (desiredPosition === 'OPEN') advance(10_000);
    return view;
  };
  return { actions, command, meter, bleed, advance, service, driver, store, jira, fake, site, siteId };
}

test('Fault, re-isolation and bleed closure retire all previous evidence without dropping active lock obligations', async () => {
  const { service, command, meter, bleed, siteId } = await setup();
  const permitId = 'DC-102';
  await bleed('vent');
  await meter('electrical', 'ME');
  await meter('pressure', 'MG');
  const work = await service.transitionPermitPhase({ ...await command('work'), permitId, targetPhase: 'WORK_ACTIVE' });
  assert.equal(work.permitEvaluations[permitId].zeroEnergyVerified, true);
  const fault = async (fault: 'STUCK_CLOSED' | 'NONE') => service.updateTopology({
    ...await command(fault), faultInjection: { deviceId: 'TB-1', fault },
  });
  const exposed = await fault('STUCK_CLOSED');
  for (const id of ['DC-101', permitId, 'DC-103']) {
    assert.equal(exposed.snapshot.permits[id].isolationEpoch, 2);
    assert.equal(exposed.permitEvaluations[id].effectiveState, 'BACKFEED_BLOCKED');
    assert.equal(exposed.permitEvaluations[id].zeroEnergyVerified, false);
  }
  assert.deepEqual(exposed.snapshot.residuals.A4, { residualId: 'A4', energizedLatch: true, dischargeEpoch: 2 });
  assert.equal(exposed.snapshot.permits[permitId].phase, 'WORK_ACTIVE');
  await assert.rejects(service.releasePersonalLock({ ...await command('release'), permitId }), { code: 'GUARD_BLOCKED' });
  await assert.rejects(meter('during-fault', 'ME'), { code: 'GUARD_BLOCKED' });
  const cleared = await fault('NONE');
  assert.equal(cleared.permitEvaluations[permitId].zeroEnergyVerified, false);
  const isolated = await service.affixPersonalLock({ ...await command('relock'), deviceIds: ['TB-1'], permitId });
  assert.equal(isolated.permitEvaluations[permitId].backfeedCount, 0);
  assert.equal(isolated.permitEvaluations[permitId].zeroEnergyVerified, false);
  await assert.rejects(meter('before-vent', 'MG'), { code: 'GUARD_BLOCKED' });
  await bleed('fresh-vent');
  const partial = await meter('fresh-pressure', 'MG');
  assert.deepEqual(partial.permitEvaluations[permitId].missingMeterIds, ['ME']);
  assert.equal(partial.permitEvaluations[permitId].zeroEnergyVerified, false);
  const verified = await meter('fresh-voltage', 'ME');
  assert.equal(verified.permitEvaluations[permitId].zeroEnergyVerified, true);
  assert.equal(verified.permitEvaluations['DC-101'].zeroEnergyVerified, false);
  assert.equal(verified.snapshot.residuals.A4.energizedLatch, false);
  const closed = await bleed('close-vent', 'CLOSED');
  assert.equal(closed.snapshot.permits[permitId].isolationEpoch, 3);
  assert.equal(closed.snapshot.residuals.A4.lastBledAt, undefined);
  assert.equal((await bleed('reopen')).permitEvaluations[permitId].zeroEnergyVerified, false);
  const edit = structuredClone(closed.snapshot.topology);
  edit.edges.push({ ...edit.edges[0], id: 'bypass', from: { nodeId: 'UA', portId: 'e' }, to: { nodeId: 'BA', portId: 'e' } });
  const edited = await service.updateTopology({ ...await command('bypass'), topology: edit });
  assert.equal(edited.snapshot.permits[permitId].isolationEpoch, 4);
  assert.equal(edited.snapshot.residuals.A4.dischargeEpoch, 4);
  assert.equal((await service.getAuditLedger({ siteId })).verification.valid, true);
});

test('Required meters and isolators are fixture-specific, out-of-scope readings and incorrect zero precision cannot commit', async () => {
  const { site, service, siteId, meter, store } = await setup();
  const { permits } = site.snapshot;
  assert.deepEqual(['DC-101', 'DC-102', 'DC-103'].map(id => permits[id].scope.requiredMeterIds), [['MA'], ['ME', 'MG'], ['MD']]);
  assert.deepEqual(permits['DC-102'].scope.mandatoryDeviceIds, ['QA', 'TB-1', 'VS', 'VR']);
  for (const other of ['MA', 'MD']) await assert.rejects(meter(other, other), { code: 'VALIDATION_ERROR' });
  for (const reading of ['0', '0.00', '-0.0']) await assert.rejects(meter('wrong', 'ME', reading), { code: 'VALIDATION_ERROR' });
  assert.equal((await store.getSiteHead(siteId))!.revision, 4);
  assert.equal((await service.getSiteState({ siteId })).permitEvaluations['DC-101'].zeroEnergyVerified, true);
  const process = await setup('process-200');
  assert.deepEqual(process.site.snapshot.permits['PU-201'].scope.mandatoryDeviceIds, ['D1', 'VS', 'VSR', 'V0', 'VO']);
  for (const p of Object.values(process.site.snapshot.permits)) {
    assert.deepEqual(p.scope.mandatoryDeviceIds, p.isolationRequirements.map(r => r.deviceId));
    assert.ok(p.scope.mandatoryDeviceIds.length && !p.scope.mandatoryDeviceIds.includes('TB-1'));
  }
  await assert.rejects(process.service.unbindJiraIssue({ siteId: process.siteId, permitId: 'PU-202' }), { code: 'GUARD_BLOCKED' });
});

test('Jira visibility is checked before each write, and restricted identities stay out of views, plans, actions and audit', async () => {
  const { fake, service, site, siteId, store, actions, command } = await setup();
  const permitId = 'DC-103';
  const issueKey = site.snapshot.permits[permitId].issueKey;
  const draft = await service.stageRemediationDraft({
    siteId, issueKey, remediationType: 'SIMOPS_REPAIR', rationale: 'Maya Patel — private work', confirmStage: true,
  });
  assert.equal(draft.staged, true);
  fake.issuesByKey.get(issueKey)!.restricted = true;
  const req = { ...await command('denied'), permitId };
  for (const write of [
    () => service.affixPersonalLock(req), () => service.releasePersonalLock(req), () => service.unbindJiraIssue(req),
    () => service.recordMeterEvidence({ ...req, meterId: 'MD', reading: '0.0', instrumentId: 'T1' }),
    () => service.transitionPermitPhase({ ...req, targetPhase: 'CLEARANCE_REQUESTED' }),
    () => service.dismissOrApplyDraft({ ...req, action: 'APPLY', draftId: draft.draft!.id }),
  ]) await assert.rejects(write(), { code: 'FORBIDDEN' });
  assert.equal((await store.getSiteHead(siteId))!.stamp, req.expectedStamp);
  const bootstrap = await service.getBootstrap({ siteId, issueKey });
  assert.equal(bootstrap.boundPermitForIssue, undefined);
  const state = bootstrap.activeSite!;
  assert.equal(state.snapshot.permits[permitId].summary, REDACTED_ISSUE_LABEL);
  assert.equal(state.snapshot.personalLocks['PL-DC-103'].holderDisplayName, REDACTED_WORKER_LABEL);
  assert.equal(state.snapshot.claims['C-DC-103-QA'].workerAccountId, 'restricted');
  assert.equal(state.snapshot.meters.MD[0].verifiedByName, REDACTED_WORKER_LABEL);
  assert.equal(state.stagedDrafts[0].rationale, REDACTED_ISSUE_LABEL);
  const ledger = await service.getAuditLedger({ siteId });
  assert.equal(ledger.verification.valid, true);
  assert.equal(ledger.events.at(-1)!.body.actorDisplayName, REDACTED_WORKER_LABEL);
  assert.equal(ledger.events.at(-1)!.body.details, undefined);
  const lockbox = await actions.inspectGroupLockboxAction({ siteId, deviceId: 'TB-1' });
  assert.equal(lockbox.devices[0].lockCount, 3);
  const gate = await actions.evaluatePermitGateAction({ issueKey });
  assert.equal(gate.gateDecision, 'UNKNOWN');
  assert.equal(gate.lockCount, 0);
  const simulated = await actions.simulateSwitchActionHandler({ siteId, deviceId: 'TB-1', desiredPosition: 'CLOSED' });
  assert.equal(simulated.decision, 'BLOCKED');
  assert.equal(simulated.blockingPermitCount, 3);
  const preview = await service.optimizeSimops({ siteId, commit: false });
  const schedule = await actions.optimizeSimopsScheduleAction({ siteId });
  const committed = await service.optimizeSimops({ ...await command('commit'), commit: true });
  assert.ok(committed.syncWarnings?.some(w => w.includes(REDACTED_ISSUE_LABEL)));
  for (const response of [bootstrap, ledger, lockbox, gate, simulated, preview, schedule, committed]) {
    const serialized = JSON.stringify(response);
    for (const token of [issueKey, 'Maya Patel', 'PDU-A Input Feeder Maintenance', 'private work']) {
      assert.equal(serialized.includes(token), false, 'Leaked ' + token);
    }
  }
});

test('Unknown sites and non-devices fail closed even with an existing site and a valid issue', async () => {
  const { service, site, siteId, actions } = await setup();
  assert.equal(await service.resolveDefaultSiteId(), siteId);
  assert.equal(await service.resolveDefaultSiteId('missing'), undefined);
  assert.equal((await actions.optimizeSimopsScheduleAction({ siteId: 'missing' })).status, 'UNKNOWN');
  assert.equal((await actions.computeSafeIsolationAction({ siteId: 'missing', equipmentId: 'P-201' })).status, 'UNKNOWN_UNVERIFIED');
  assert.equal((await actions.simulateSwitchActionHandler({ siteId: 'missing', deviceId: 'QB', desiredPosition: 'CLOSED' })).decision, 'UNKNOWN');
  const missing = await actions.inspectGroupLockboxAction({ siteId: 'missing', issueKey: 'OPS-101' });
  assert.deepEqual(missing.devices, []);
  for (const deviceId of ['missing', 'BA']) {
    const summary = computeDeviceLockSummary(site.snapshot, deviceId);
    assert.equal(summary.canReleaseEquipmentLock, false);
    assert.deepEqual(summary.releaseBlockReasons, ['Device not found in topology']);
    const inspection = await actions.inspectGroupLockboxAction({ siteId, deviceId });
    assert.deepEqual(inspection.devices, []);
    assert.match(inspection.summary, /not found/i);
    assert.equal((await actions.simulateSwitchActionHandler({ siteId, deviceId, desiredPosition: 'CLOSED' })).decision, 'UNKNOWN');
  }
});

test('Imported custom sites require standalone CAS verification, prohibit overwrite, cleanup and unauthorized lock enrollment', async () => {
  const { service, site, jira, store, advance, siteId: example } = await setup();
  const siteId = 'custom';
  const topology = structuredClone(site.snapshot.topology);
  topology.meters.find(m => m.id === 'ME')!.precision = 0;
  topology.meters.find(m => m.id === 'MG')!.precision = 2;
  const imported = await service.updateTopology({ siteId, jsonText: JSON.stringify(topology), commandId: 'import' });
  assert.equal(imported.snapshot.topology.verified, false);
  await assert.rejects(service.updateTopology({ siteId, topology, commandId: 'overwrite' }), { code: 'STALE_SNAPSHOT' });
  for (const expectedStamp of [undefined, 'old']) {
    await assert.rejects(service.updateTopology({ siteId, markVerified: true, expectedStamp, commandId: 'stale' }), { code: 'STALE_SNAPSHOT' });
  }
  const verified = await service.updateTopology({ siteId, markVerified: true, expectedStamp: imported.snapshot.stamp, commandId: 'verify' });
  assert.equal(verified.snapshot.topology.verified, true);
  assert.equal(verified.snapshot.revision, 2);
  await assert.rejects(service.cleanupExampleSite({ siteId }), { code: 'FORBIDDEN' });
  assert.equal((await store.getSiteHead(siteId))!.revision, 2);
  await service.unbindJiraIssue({ siteId: example, permitId: 'DC-104' });
  const bound = await service.bindJiraIssue({
    siteId, issueKey: 'OPS-104', targetNodeId: 'P-201', durationMinutes: 60, proposedStartMinute: 480, hazards: [],
  });
  const permitId = 'PRM-OPS-104';
  const lock = { siteId, permitId, expectedStamp: bound.snapshot.stamp, commandId: 'affix' };
  const getUser = jira.getCurrentUser.bind(jira);
  jira.getCurrentUser = async () => ({ accountId: 'outsider', displayName: 'Outsider' });
  await assert.rejects(service.affixPersonalLock(lock), { code: 'FORBIDDEN' });
  jira.getCurrentUser = getUser;
  const locked = await service.affixPersonalLock(lock);
  const bled = await service.toggleBleedValve({
    siteId, deviceId: 'BV4', desiredPosition: 'OPEN', expectedStamp: locked.snapshot.stamp, commandId: 'vent',
  });
  advance(10_000);
  const read = (meterId: string, reading: string, expectedStamp: string) => service.recordMeterEvidence({
    siteId, permitId, meterId, reading, instrumentId: 'T1', expectedStamp, commandId: 'read-' + meterId,
  });
  await assert.rejects(read('ME', '0.0', bled.snapshot.stamp), { code: 'VALIDATION_ERROR' });
  const electrical = await read('ME', '0', bled.snapshot.stamp);
  await assert.rejects(read('MG', '0.0', electrical.snapshot.stamp), { code: 'VALIDATION_ERROR' });
  const zero = await read('MG', '0.00', electrical.snapshot.stamp);
  assert.equal(zero.permitEvaluations[permitId].zeroEnergyVerified, true);
  await service.releasePersonalLock({ siteId, permitId, commandId: 'release', expectedStamp: zero.snapshot.stamp });
  await assert.rejects(service.unbindJiraIssue({ siteId, permitId }), { code: 'GUARD_BLOCKED' });
});

test('Cross-site binds reserve one global Jira ID and roll back a failed transaction before retry', async () => {
  const { service, store, driver, site, siteId } = await setup();
  const { jiraIssueId, issueKey } = site.snapshot.permits['DC-104'];
  await service.unbindJiraIssue({ siteId, permitId: 'DC-104' });
  await service.updateTopology({ siteId: 'other', commandId: 'create', topology: site.snapshot.topology });
  const bind = (siteId: string) => service.bindJiraIssue({
    siteId, issueKey, targetNodeId: 'P-201', hazards: [], durationMinutes: 60, proposedStartMinute: 480,
  });
  driver.failNextTransaction();
  await assert.rejects(bind(siteId), /Simulated crash/);
  assert.equal(await store.getIssueBinding(jiraIssueId), undefined);
  const race = await Promise.allSettled([bind(siteId), bind('other')]);
  assert.equal(race.filter(result => result.status === 'fulfilled').length, 1);
  const binding = (await store.getIssueBinding(jiraIssueId))!;
  assert.equal((await store.getIssueBindingByKey(issueKey))?.siteId, binding.siteId);
  for (const id of [siteId, 'other']) {
    const { snapshot } = (await store.loadSiteSnapshot(id))!;
    assert.equal(!!snapshot.permits[binding.permitId], id === binding.siteId);
  }
});

test('Draft and audit commit atomically, fresh SIMOPS applies, failed and stale applications stay pending', async () => {
  const { service, store, driver, siteId, command, bleed } = await setup();
  const stage = () => service.stageRemediationDraft({
    siteId, remediationType: 'SIMOPS_REPAIR', rationale: 'Avoid overlap', confirmStage: true,
  });
  driver.failNextTransaction();
  await assert.rejects(stage(), /Simulated crash/);
  assert.deepEqual(await store.listStagedDrafts(siteId), []);
  assert.equal((await store.getEvents(siteId)).length, 4);
  const { draft } = await stage();
  const apply = async (draftId: string) => service.dismissOrApplyDraft({
    ...await command('apply-' + draftId), draftId, action: 'APPLY',
  });
  assert.equal(draft!.payload.stagedRevision, (await store.getSiteHead(siteId))!.revision);
  driver.failNextTransaction();
  await assert.rejects(apply(draft!.id), /Simulated crash/);
  assert.equal((await store.listStagedDrafts(siteId))[0].status, 'PENDING');
  const applied = await apply(draft!.id);
  assert.equal(applied.stagedDrafts[0].status, 'APPLIED');
  assert.equal(applied.snapshot.permits['DC-104'].schedule.proposedStart, 660);
  const stale = await stage();
  await bleed('intervening');
  await assert.rejects(apply(stale.draft!.id), { code: 'STALE_SNAPSHOT' });
  assert.equal((await store.listStagedDrafts(siteId))[0].status, 'PENDING');
});

test('Audit retrieval rejects failed batch keys even if present, and rejects missing events', async () => {
  const { store, driver, siteId } = await setup();
  const batch = driver.batchGet.bind(driver);
  driver.batchGet = async function<T>(items: Parameters<typeof batch>[0]) {
    const result = await batch<T>(items);
    result.failedKeys.push({ ...items[0], error: { code: 'READ_FAILED', message: 'unavailable' } });
    return result;
  };
  await assert.rejects(store.getEvents(siteId), { code: 'CORRUPT_STORE' });
  driver.batchGet = batch;
  driver.deleteEntityKey('ze-event', siteId + ':1');
  await assert.rejects(store.getEvents(siteId), { code: 'CORRUPT_STORE' });
});

test('Cleanup preserves edited, commented, linked and parent examples, and keeps the site if a ticket was skipped', async () => {
  const { fake, service, siteId, store } = await setup();
  const issues = [...fake.issuesById.values()];
  assert.ok(issues.every(issue => issue.summary.startsWith('[ZeroEnergy Example]')));
  issues[0].summary = 'Reassigned by operator';
  issues[1].commentCount = 1;
  issues[2].issuelinks = [{}];
  issues[3].subtasks = [{}];
  issues[3].restricted = true;
  const partial = await service.cleanupExampleSite({ siteId });
  assert.equal(partial.skippedIssueKeys.length, 1);
  assert.equal(partial.unboundIssueKeys.length, 3);
  assert.ok(await store.getSiteHead(siteId));
  issues[3].restricted = false;
  const complete = await service.cleanupExampleSite({ siteId });
  assert.equal(complete.unboundIssueKeys.length, 4);
  assert.equal(fake.issuesById.size, 4);
  assert.ok(issues.every(issue => !issue.properties['com.zeroenergy.permit']));
  assert.equal(await store.getSiteHead(siteId), undefined);
});

test('Partial preset creation waits for late successes and removes every newly created ticket before rejecting', async () => {
  const fake = makeFakeJiraDriver();
  let calls = 0;
  const jira = new JiraAdapter(async req => {
    if (req.method === 'POST' && req.path === '/rest/api/3/issue') {
      if (++calls === 2) return fake.jsonResp(400, { message: 'Rejected' });
      await Promise.resolve();
    }
    return fake.driver(req);
  });
  const store = new SafetyStore(new InMemoryKvsDriver());
  const service = new SafetyCommandService({ jira, store });
  await assert.rejects(service.seedPresetSite({ presetId: 'hall-4', projectKey: 'OPS' }), { status: 400 });
  assert.equal(calls, 4);
  assert.equal(fake.issuesById.size, 0);
  assert.deepEqual(await store.listSiteIds(), []);
});

test('SIMOPS commit reports property and due-date failures while keeping the authoritative repair', async () => {
  const { jira, service, command } = await setup();
  jira.setIssueProperty = async () => { throw new Error('Forbidden'); };
  jira.updateIssueDueDate = async () => { throw new Error('Forbidden'); };
  const result = await service.optimizeSimops({ ...await command('repair'), commit: true });
  assert.equal(result.site!.snapshot.permits['DC-104'].schedule.proposedStart, 660);
  assert.equal(result.syncWarnings?.filter(w => /property/.test(w)).length, 4);
  assert.ok(result.syncWarnings?.some(w => /due date.*OPS-104/.test(w)));
});

test('App auth refreshes Jira JQL pages only, preserving negation, matching live shared-lock membership and tolerating failure', async t => {
  const { service, siteId, command, jira, store } = await setup();
  const paths: string[] = [];
  const values: { id: string; value: string }[] = [];
  const requestJira = async (route: { value: string }, options: { method: string; body: string }) => {
    paths.push(options.method + ' ' + route.value);
    if (options.method === 'POST') {
      values.push(...JSON.parse(options.body).values);
      return { ok: true };
    }
    const isLast = route.value.endsWith('startAt=1');
    return { ok: true, json: async () => ({ isLast, values: [{
      id: isLast ? 'other' : 'tie', functionName: 'zeroEnergySharingLock',
      operator: isLast ? 'not in' : 'in', arguments: ['TB-1'],
    }] }) };
  };
  t.mock.method(api, 'asApp', () => ({ requestJira }));
  await service.releasePersonalLock({ ...await command('release'), permitId: 'DC-102' });
  assert.deepEqual(paths, [
    'GET /rest/api/3/jql/function/computation?startAt=0', 'POST /rest/api/3/jql/function/computation',
    'GET /rest/api/3/jql/function/computation?startAt=1', 'POST /rest/api/3/jql/function/computation',
  ]);
  assert.deepEqual(values, [{ id: 'tie', value: 'id in (10101, 10103)' }, { id: 'other', value: 'id not in (10101, 10103)' }]);
  t.mock.method(api, 'asApp', () => { throw new Error('Unregistered'); });
  await jira.refreshJqlPrecomputations(await store.getJqlIndex());
  assert.equal((await service.getSiteState({ siteId })).deviceLocks['TB-1'].lockCount, 2);
});

test('Every configured Automation action declares the Custom UI resolver', () => {
  const manifest = readFileSync('manifest.yml', 'utf8');
  for (const key of ['compute-safe-isolation', 'simulate-switch-action', 'evaluate-permit-gate', 'optimize-simops-schedule']) {
    const action = manifest.split('    - key: ' + key + '\n')[1].split('\n    - key:')[0];
    assert.match(action, /config:\n        resource: zeroenergy-ui/);
    assert.match(action, /resolver:\n        function: zeroenergy-resolver/);
  }
});

test('Permit and lock identifiers cannot expose a restricted Jira key embedded by binding', async () => {
  const { service, fake, siteId, command, actions } = await setup();
  const issueKey = 'OPS-104';
  await service.unbindJiraIssue({ siteId, permitId: 'DC-104' });
  await service.bindJiraIssue({
    siteId, issueKey, targetNodeId: 'P-201', hazards: [], durationMinutes: 30, proposedStartMinute: 480,
  });
  await service.affixPersonalLock({ ...await command('affix'), permitId: 'PRM-OPS-104' });
  fake.issuesByKey.get(issueKey)!.restricted = true;
  const state = await service.getSiteState({ siteId });
  const simulation = await actions.simulateSwitchActionHandler({ siteId, deviceId: 'TB-1', desiredPosition: 'CLOSED' });
  assert.equal(simulation.blockingPermitCount, 4);
  assert.equal(state.deviceLocks['TB-1'].lockCount, 3);
  for (const result of [state, simulation, await service.getAuditLedger({ siteId }),
    await actions.inspectGroupLockboxAction({ siteId }), await actions.optimizeSimopsScheduleAction({ siteId })]) {
    assert.equal(JSON.stringify(result).includes(issueKey), false);
  }
});
