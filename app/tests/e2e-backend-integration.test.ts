import assert from 'node:assert/strict';
import test from 'node:test';
import { createSafetyActionHandlers } from '../src/actions/safetyActions';
import { createIssueContextStatusHandler } from '../src/handlers/issueContextStatus';
import { createIssueUpdatedTriggerHandler } from '../src/handlers/issueTrigger';
import { createJqlSharingLockHandler } from '../src/handlers/jqlFunctions';
import { JiraAdapter } from '../src/jira/jiraAdapter';
import type { JiraHttpRequest, JiraHttpResponse } from '../src/jira/jiraAdapter';
import { SafetyCommandService } from '../src/services/safetyCommandService';
import { InMemoryKvsDriver, SafetyStore } from '../src/storage/safetyStore';

interface FakeIssue {
  id: string;
  key: string;
  summary: string;
  statusName: string;
  statusCategoryKey: string;
  dueDate: string | null;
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
        .filter((x): x is FakeIssue => Boolean(x))
        .map((i) => ({
          id: i.id,
          key: i.key,
          fields: {
            summary: i.summary,
            duedate: i.dueDate,
            status: { name: i.statusName, statusCategory: { key: i.statusCategoryKey } },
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

    const issueMatch = path.match(/^\/rest\/api\/3\/issue\/([^/?]+)$/);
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

  return { driver, issuesById, issuesByKey };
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
  assert.match(simAction.witnessPath, /UPS-B.*TB-1.*BA/);
  assert.equal(simAction.alternativeDeviceId, 'QB');
  assert.match(simAction.alternativePath, /UPS-B.*QB.*BB.*PDB.*R4/);

  // 7. Personal lock release by current user on DC-102 (3 -> 2 locks on TB-1, still blocked!)
  const afterRelease = await service.releasePersonalLock({
    siteId,
    permitId: 'DC-102',
    expectedStamp: stamp,
    commandId: 'cmd-release-dc102',
  });
  stamp = afterRelease.snapshot.stamp;
  assert.equal(afterRelease.deviceLocks['TB-1'].lockCount, 2);
  assert.equal(afterRelease.deviceLocks['TB-1'].canReleaseEquipmentLock, false);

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
