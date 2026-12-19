import assert from 'node:assert/strict';
import test from 'node:test';
import api from '@forge/api';

import * as ForgeEntry from '../src/index';
import { createSafetyActionHandlers } from '../src/actions/safetyActions';
import { GENESIS_HASH } from '../src/domain/zeroenergy/canonical';
import type {
  ResilienceReport,
  SiteSnapshot,
  SwitchingRunbook,
} from '../src/domain/zeroenergy/types';
import {
  createResolverDefinitions,
  NEEDS_AUTHENTICATION_ERR,
} from '../src/handlers/resolver';
import {
  ALL_RESOLVER_METHODS,
  MOONSHOT_RESOLVER_METHODS,
} from '../src/handlers/resolverContract';
import { JiraAdapter } from '../src/jira/jiraAdapter';
import type { JiraHttpRequest, JiraHttpResponse } from '../src/jira/jiraAdapter';
import {
  REDACTED_ISSUE_LABEL,
  REDACTED_WORKER_LABEL,
  redactResilienceReportForUser,
  redactSwitchingRunbookForUser,
} from '../src/services/redactionService';
import {
  SafetyCommandError,
  SafetyCommandService,
} from '../src/services/safetyCommandService';
import {
  SafetyStore,
  SafetyStoreError,
} from '../src/storage/safetyStore';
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

function makeFakeJira() {
  let seq = 100;
  let totalRequests = 0;
  const issuesById = new Map<string, FakeIssue>();
  const issuesByKey = new Map<string, FakeIssue>();
  let currentUser = { accountId: 'acc-judge-1', displayName: 'Judge Engineer' };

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

  return {
    driver,
    issuesById,
    issuesByKey,
    getRequestCount: () => totalRequests,
    setCurrentUser: (user: { accountId: string; displayName: string }) => {
      currentUser = user;
    },
  };
}

function makeAuthError(mode: 'name' | 'code' | 'cause' = 'name'): Error {
  if (mode === 'code') {
    const err = new Error('OAuth consent required') as Error & { code?: string };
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

function makeSampleResilienceReport(snapshot: SiteSnapshot): ResilienceReport {
  const dc101 = snapshot.permits['DC-101'];
  const dc103 = snapshot.permits['DC-103'];
  return {
    siteId: snapshot.siteId,
    status: 'COMPLETE',
    topologyHash: snapshot.topologyHash,
    snapshotRevision: snapshot.revision,
    evaluatedFaultCount: 18,
    durationMs: 11,
    criticalSpofDeviceIds: ['TB-1', 'QA'],
    spofBlackoutDeviceIds: ['QB'],
    defenseInDepthDeviceIds: ['VR'],
    breachedPermitCount: 2,
    blackoutLoadIds: ['R4'],
    worstWitnessPath: 'UPS-B -> TB-1 -> BA -> P-201',
    tier2nSummary: `R4: 0N_BLACKOUT (0/2 feeds). Affected: ${dc103?.issueKey ?? 'OPS-103'} (Maya Patel).`,
    loadSlaStatuses: [
      {
        loadNodeId: 'R4',
        label: 'AI GPU Rack R4',
        criticality: 10,
        totalFeedPorts: 2,
        energizedFeedPorts: 0,
        energizedPortIds: [],
        tier: '0N_BLACKOUT',
        singlePointOfFailureDeviceIds: ['QB'],
        recommendedRestorationDeviceIds: ['QB'],
        summary: `Rack R4 in 0N_BLACKOUT while ${dc103?.issueKey ?? 'OPS-103'} holds TB-1.`,
      },
    ],
    deviceImpacts: [
      {
        deviceId: 'TB-1',
        deviceLabel: 'Tie Breaker TB-1',
        nodeKind: 'TIE_BREAKER',
        faultMode: 'STUCK_CLOSED',
        classification: 'SINGLE_POINT_SAFETY_BREACH',
        breachedPermitIds: [dc101?.id ?? 'DC-101', dc103?.id ?? 'DC-103'],
        breachedIssueKeys: [dc101?.issueKey ?? 'OPS-101', dc103?.issueKey ?? 'OPS-103'],
        blackoutLoadIds: [],
        degradedLoadIds: [],
        rechargedResidualIds: ['A4'],
        witnesses: [],
        worstWitnessPath: 'UPS-B -> TB-1 -> BA -> P-201',
        mitigationRecommendation: `Lock upstream breaker on ${dc103?.issueKey ?? 'OPS-103'} owned by Maya Patel.`,
      },
    ],
    summary: `N-1 sweep found 2 single-point safety breaches exposing ${dc101?.issueKey ?? 'OPS-101'} and ${dc103?.issueKey ?? 'OPS-103'}.`,
  };
}

function makeSampleRunbook(snapshot: SiteSnapshot, targetNodeId: string): SwitchingRunbook {
  const dc103 = snapshot.permits['DC-103'];
  const step1 = {
    stepNumber: 1,
    phase: 'ISOLATE' as const,
    category: 'ISOLATE_SWITCH' as const,
    deviceId: 'QA',
    targetPosition: 'OPEN' as const,
    actionTitle: 'Open 480V Breaker QA',
    instruction: `Open and lock QA (shared with ${dc103?.issueKey ?? 'OPS-103'} / Maya Patel).`,
    oshaReference: 'OSHA 1910.147(d)(3)-(4)',
    intermediateProofStatus: 'VERIFIED_SAFE' as const,
    proofNote: 'Primary Bus A feed interrupted.',
    witnessPaths: [],
  };
  const step2 = {
    stepNumber: 2,
    phase: 'ISOLATE' as const,
    category: 'VENT_RESIDUAL' as const,
    deviceId: 'BV4',
    residualId: 'A4',
    targetPosition: 'OPEN' as const,
    actionTitle: 'Vent Bleed Valve BV4',
    instruction: 'Open BV4 to discharge A4 (185.0 PSI -> 0.0 PSI) after VS/VR are locked closed.',
    oshaReference: 'OSHA 1910.147(d)(5)',
    intermediateProofStatus: 'VERIFIED_SAFE' as const,
    proofNote: 'Zero upstream glycol source reaches A4.',
    witnessPaths: [],
  };
  const step3 = {
    stepNumber: 3,
    phase: 'ISOLATE' as const,
    category: 'VERIFY_ZERO_ENERGY' as const,
    meterId: 'ME',
    actionTitle: 'Verify 0.0 V on ME (Live-Dead-Live)',
    instruction: 'Perform NFPA 70E Live-Dead-Live check on ME.',
    oshaReference: 'OSHA 1910.147(d)(6) / NFPA 70E 120.5(7)',
    intermediateProofStatus: 'VERIFIED_SAFE' as const,
    proofNote: 'Calibrated zero-energy proof required.',
    witnessPaths: [],
    requiresLiveDeadLive: true,
  };
  const step4 = {
    stepNumber: 4,
    phase: 'RESTORE' as const,
    category: 'CLOSE_BLEED' as const,
    deviceId: 'BV4',
    targetPosition: 'CLOSED' as const,
    actionTitle: 'Close Bleed Valve BV4',
    instruction: 'Close BV4 BEFORE re-opening VS/VR.',
    oshaReference: 'OSHA 1910.147(e)(1)-(2)',
    intermediateProofStatus: 'VERIFIED_SAFE' as const,
    proofNote: 'Bleed secured prior to re-pressurization.',
    witnessPaths: [],
  };
  return {
    siteId: snapshot.siteId,
    targetNodeId,
    targetLabel: 'CDU Pump P-201',
    mode: 'BOTH',
    status: 'PROVEN',
    topologyHash: snapshot.topologyHash,
    snapshotRevision: snapshot.revision,
    steps: [step1, step2, step3, step4],
    isolationSteps: [step1, step2, step3],
    restorationSteps: [step4],
    blockingReasons: [`Shared contention with ${dc103?.issueKey ?? 'OPS-103'} (Maya Patel)`],
    requiredIsolatorIds: ['QA', 'TB-1', 'VS', 'VR'],
    requiredBleedIds: ['BV4'],
    requiredMeterIds: ['ME', 'MG'],
    summary: `Proven 4-step runbook for ${targetNodeId} accounting for ${dc103?.issueKey ?? 'OPS-103'}.`,
  };
}

async function setupHall4(injectMoonshotEngines = true) {
  const driver = new InMemoryKvsDriver();
  const store = new SafetyStore(driver);
  const fakeJira = makeFakeJira();
  const jira = new JiraAdapter(fakeJira.driver);
  let nowMs = Date.parse('2026-12-18T10:00:00.000Z');

  const service = new SafetyCommandService({
    store,
    jira,
    now: () => {
      nowMs += 1000;
      return new Date(nowMs);
    },
    ...(injectMoonshotEngines
      ? {
          engine: {
            analyzeN1Resilience: (snap) => makeSampleResilienceReport(snap),
            composeSwitchingRunbook: (snap, targetNodeId) =>
              makeSampleRunbook(snap, targetNodeId),
          },
        }
      : {}),
  });

  const seeded = await service.seedPresetSite({
    presetId: 'hall-4',
    projectKey: 'OPS',
  });
  const siteId = seeded.site.snapshot.siteId;
  const head = async () => (await store.getSiteHead(siteId))!;
  const cmd = async (commandId: string) => ({
    siteId,
    commandId,
    expectedStamp: (await head()).stamp,
  });
  // Physics decay gate: advance the deterministic clock past modeled stored-energy decay (A4 placard = 8 s).
  const advance = (ms: number) => {
    nowMs += ms;
  };

  return { driver, store, fakeJira, jira, service, seeded, siteId, head, cmd, advance };
}

test('Entry point exports all 14 manifest handlers & resolver wires all 9 MOONSHOT_RESOLVER_METHODS + microgrid-500', async () => {
  const all14 = [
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
    'analyzeN1ResilienceAction',
    'generateSwitchingRunbookAction',
  ] as const;

  for (const name of all14) {
    assert.equal(
      typeof (ForgeEntry as Record<string, unknown>)[name],
      'function',
      `index.ts must export ${name}`,
    );
  }
  // 19 core + 9 moonshot + 4 lifecycle (releaseEquipmentLock, acknowledgeEmergencyRemoval, reconcilePendingOutbox, inspectAuditForensics)
  assert.equal(Object.keys(ALL_RESOLVER_METHODS).length, 33);
  assert.equal(Object.keys(MOONSHOT_RESOLVER_METHODS).length, 9);

  const called: string[] = [];
  const stubService = Object.assign(new SafetyCommandService(), {
    seedPresetSite: async (req: { presetId: string }) => {
      called.push(`seed:${req.presetId}`);
      return { ok: true } as never;
    },
    getSiteHeadStatus: async () => {
      called.push('getSiteHeadStatus');
      return { ok: true } as never;
    },
    getReplayFrame: async () => {
      called.push('getReplayFrame');
      return { ok: true } as never;
    },
    analyzeN1Resilience: async () => {
      called.push('analyzeN1Resilience');
      return { ok: true } as never;
    },
    generateSwitchingRunbook: async () => {
      called.push('generateSwitchingRunbook');
      return { ok: true } as never;
    },
    operateUnlockedDevice: async () => {
      called.push('operateUnlockedDevice');
      return { ok: true } as never;
    },
    saveNodeLayout: async () => {
      called.push('saveNodeLayout');
      return { ok: true } as never;
    },
    reverifyPermitsForTopology: async () => {
      called.push('reverifyPermitsForTopology');
      return { ok: true } as never;
    },
    performShiftHandover: async () => {
      called.push('performShiftHandover');
      return { ok: true } as never;
    },
    emergencyRemoveLock: async () => {
      called.push('emergencyRemoveLock');
      return { ok: true } as never;
    },
  });

  const defs = createResolverDefinitions(stubService);
  const invoke = (fn: string, payload: unknown) =>
    defs({ call: { functionKey: fn, payload }, context: {} as never }) as Promise<{
      ok: boolean;
      code?: string;
    }>;

  const seedMicro = await invoke('seedPresetSite', {
    presetId: 'microgrid-500',
    projectKey: 'OPS',
  });
  assert.equal(seedMicro.ok, true);

  const payloads: Record<keyof typeof MOONSHOT_RESOLVER_METHODS, unknown> = {
    getSiteHeadStatus: { siteId: 's1' },
    getReplayFrame: { siteId: 's1', sequence: 1 },
    analyzeN1Resilience: { siteId: 's1' },
    generateSwitchingRunbook: { siteId: 's1', targetNodeId: 'P-201', mode: 'BOTH' },
    operateUnlockedDevice: {
      siteId: 's1',
      deviceId: 'QB',
      desiredPosition: 'CLOSED',
      expectedStamp: 'st-1',
      commandId: 'c1',
    },
    saveNodeLayout: {
      siteId: 's1',
      nodeLayouts: { 'P-201': { x: 400, y: 200 } },
      expectedStamp: 'st-1',
      commandId: 'c2',
    },
    reverifyPermitsForTopology: {
      siteId: 's1',
      expectedStamp: 'st-1',
      commandId: 'c3',
    },
    performShiftHandover: {
      siteId: 's1',
      permitId: 'DC-102',
      incomingAccountId: 'acc-bob',
      incomingDisplayName: 'Bob Rivera',
      handoverNotes: 'Night shift transfer',
      expectedStamp: 'st-1',
      commandId: 'c4',
    },
    emergencyRemoveLock: {
      siteId: 's1',
      permitId: 'DC-102',
      personalLockId: 'PL-1',
      verifiedOffSite: true,
      contactAttemptLog: 'Called mobile 2x, voicemail left',
      returnToWorkNotificationHold: true,
      witnessName: 'Supervisor Dana',
      expectedStamp: 'st-1',
      commandId: 'c5',
    },
  };

  for (const [method, payload] of Object.entries(payloads)) {
    const res = await invoke(method, payload);
    assert.equal(res.ok, true, `Expected ${method} to route cleanly`);
  }
  assert.equal(called.length, 10);
  assert.equal(called[0], 'seed:microgrid-500');

  // Validation failures return VALIDATION_ERROR cleanly
  const badSeq = await invoke('getReplayFrame', { siteId: 's1', sequence: 0 });
  assert.equal(badSeq.ok, false);
  assert.equal(badSeq.code, 'VALIDATION_ERROR');

  const badMode = await invoke('generateSwitchingRunbook', {
    siteId: 's1',
    targetNodeId: 'P-201',
    mode: 'INVALID',
  });
  assert.equal(badMode.ok, false);
  assert.equal(badMode.code, 'VALIDATION_ERROR');
});

test('Moonshot #1: getSiteHeadStatus (0 Jira calls), Time-Travel Replay scrubber, digest tamper CORRUPT_STORE, and 403 redaction + redacted audit flag', async () => {
  const { driver, store, fakeJira, service, siteId, cmd, advance } = await setupHall4();

  // 1. getSiteHeadStatus uses 1 entityGet and ZERO Jira calls
  const reqsBeforeHead = fakeJira.getRequestCount();
  const headStatus = await service.getSiteHeadStatus({ siteId });
  assert.equal(fakeJira.getRequestCount(), reqsBeforeHead);
  assert.equal(headStatus.siteId, siteId);
  assert.equal(headStatus.revision, 4);
  assert.equal(headStatus.headEventHash.length, 64);
  assert.equal(headStatus.topologyHash.length, 64);

  await assert.rejects(
    () => service.getSiteHeadStatus({ siteId: 'nonexistent-site' }),
    (err: unknown) => err instanceof SafetyCommandError && err.code === 'NOT_FOUND',
  );

  // 2. Build multi-step timeline: rev 1 (seed) -> rev 2 (bleed BV4) -> rev 3 (ME 0.0 + LDL) -> rev 4 (MG 0.0 -> VERIFIED) -> rev 5 (Close QB)
  await service.toggleBleedValve({ ...(await cmd('c-bleed')), deviceId: 'BV4', desiredPosition: 'OPEN' });
  advance(10_000);
  await service.recordMeterEvidence({
    ...(await cmd('c-me')),
    permitId: 'DC-102',
    meterId: 'ME',
    reading: '0.0',
    instrumentId: 'FLUKE-87V',
    liveDeadLiveCheck: {
      knownLiveSourceLabel: 'Bus B 480V Test Point',
      preTestLiveReading: '480.0',
      targetDeadReading: '0.0',
      postTestLiveReading: '480.0',
      unit: 'V',
    },
  });
  await service.recordMeterEvidence({
    ...(await cmd('c-mg')),
    permitId: 'DC-102',
    meterId: 'MG',
    reading: '0.0',
    instrumentId: 'ASHCROFT-1',
  });
  await service.operateUnlockedDevice({
    ...(await cmd('c-qb')),
    deviceId: 'QB',
    desiredPosition: 'CLOSED',
  });

  // Verify Live-Dead-Live stored cleanly on MeterEvidence
  const liveState = await service.getSiteState({ siteId });
  const meEvidence = liveState.snapshot.meters['ME'].at(-1)!;
  assert.equal(meEvidence.liveDeadLiveCheck?.knownLiveSourceLabel, 'Bus B 480V Test Point');
  assert.equal(meEvidence.liveDeadLiveCheck?.preTestLiveReading, '480.0');

  // Scrub Hall 4 seeded frame #4 -> post-seed #8 and verify historical reconstruction + deltas
  const f1 = await service.getReplayFrame({ siteId, sequence: 4 });
  assert.equal(f1.sequence, 4);
  assert.equal(f1.totalEvents, 8);
  assert.equal(f1.manifestVerified, true);
  assert.equal(f1.snapshot.observations['BV4'].position, 'CLOSED');
  assert.equal(f1.snapshot.residuals['A4'].energizedLatch, true);
  assert.equal(f1.permitEvaluations['DC-102'].effectiveState, 'ISOLATION_LOCKED');

  const f2 = await service.getReplayFrame({ siteId, sequence: 5 });
  assert.equal(f2.snapshot.observations['BV4'].position, 'OPEN');
  assert.ok(
    f2.delta.deviceChanges.some(
      (c) => c.deviceId === 'BV4' && c.beforePosition === 'CLOSED' && c.afterPosition === 'OPEN',
    ),
  );

  const f4 = await service.getReplayFrame({ siteId, sequence: 7 });
  assert.equal(f4.snapshot.residuals['A4'].energizedLatch, false);
  assert.equal(f4.permitEvaluations['DC-102'].effectiveState, 'ZERO_ENERGY_VERIFIED');
  assert.ok(
    f4.delta.permitStateChanges.some(
      (c) =>
        c.permitId === 'DC-102' &&
        c.beforeState === 'ISOLATION_LOCKED' &&
        c.afterState === 'ZERO_ENERGY_VERIFIED',
    ),
  );
  assert.ok(
    f4.delta.residualChanges.some(
      (c) => c.residualId === 'A4' && c.beforeEnergized === true && c.afterEnergized === false,
    ),
  );

  const f5 = await service.getReplayFrame({ siteId, sequence: 8 });
  assert.equal(f5.snapshot.observations['QB'].position, 'CLOSED');
  assert.ok(
    f5.delta.deviceChanges.some(
      (c) => c.deviceId === 'QB' && c.beforePosition === 'OPEN' && c.afterPosition === 'CLOSED',
    ),
  );

  // 3. Security Guardrail: restrict DC-103 NOW -> scrubbing historical frames & ledger MUST mask DC-103 & set redacted: true!
  const dc103IssueKey = liveState.snapshot.permits['DC-103'].issueKey;
  fakeJira.issuesByKey.get(dc103IssueKey)!.restricted = true;

  const redactedFrame1 = await service.getReplayFrame({ siteId, sequence: 1 });
  assert.equal(redactedFrame1.snapshot.permits['DC-103'].issueKey, REDACTED_ISSUE_LABEL);
  assert.equal(redactedFrame1.event.redacted, true);
  const redactedFrame4 = await service.getReplayFrame({ siteId, sequence: 4 });
  assert.equal(redactedFrame4.snapshot.permits['DC-103'].issueKey, REDACTED_ISSUE_LABEL);
  assert.equal(redactedFrame4.snapshot.personalLocks['PL-DC-103'].holderDisplayName, REDACTED_WORKER_LABEL);
  const frame4Serialized = JSON.stringify(redactedFrame4);
  assert.equal(frame4Serialized.includes(dc103IssueKey), false, 'Restricted issue key must not leak in replay');
  assert.equal(frame4Serialized.includes('Maya Patel'), false, 'Restricted worker must not leak in replay');

  const ledger = await service.getAuditLedger({ siteId });
  assert.equal(ledger.verification.valid, true);
  assert.equal(ledger.events[0].redacted, true, 'Event #1 referencing createdIssueKeys with restricted ticket must flag redacted: true');
  assert.equal(ledger.events[4].redacted, undefined, 'Unredacted event #5 (BV4 bleed) must NOT set redacted flag');

  // 4. Fail-closed digest tamper check on historical manifest / chunk partition -> CORRUPT_STORE!
  const ev2 = (await store.getEvent(siteId, 2))!;
  const mKey = `ze:site:${siteId}:manifest:${ev2.body.afterManifestHash}`;
  const origManifest = driver.inspectRawKey(mKey) as { chunkHashes: string[] };
  const cKey = `ze:site:${siteId}:chunk:${origManifest.chunkHashes[0]}`;
  const origChunk = driver.inspectRawKey(cKey);

  // Tamper chunk -> CORRUPT_STORE
  driver.overwriteRawKey(cKey, { schemaVersion: 1, kind: 'STATE_CHUNK', entries: [{ tampered: true }] });
  await assert.rejects(
    () => store.loadSnapshotByManifestHash(siteId, ev2.body.afterManifestHash),
    (err: unknown) => err instanceof SafetyStoreError && err.code === 'CORRUPT_STORE',
  );
  await assert.rejects(
    () => service.getReplayFrame({ siteId, sequence: 2 }),
    (err: unknown) => err instanceof SafetyStoreError && err.code === 'CORRUPT_STORE',
  );

  // Restore chunk, tamper manifest -> CORRUPT_STORE
  driver.overwriteRawKey(cKey, origChunk);
  driver.overwriteRawKey(mKey, { ...origManifest, revision: 999 });
  await assert.rejects(
    () => store.loadSnapshotByManifestHash(siteId, ev2.body.afterManifestHash),
    (err: unknown) => err instanceof SafetyStoreError && err.code === 'CORRUPT_STORE',
  );
});

test('Moonshots #2 & #3 Actions: analyze-n1-resilience and generate-switching-runbook enforce manifest outputs, auth rethrow, fail-closed, and 403 redaction', async () => {
  const { fakeJira, service, siteId, seeded } = await setupHall4(true);
  const actions = createSafetyActionHandlers(service);

  // 1. Success outputs match manifest non-null scalar schema
  const resOut = await actions.analyzeN1ResilienceAction({ siteId });
  assert.equal(resOut.status, 'COMPLETE');
  assert.equal(resOut.criticalSpofDeviceIds, 'TB-1, QA');
  assert.equal(resOut.breachedPermitCount, 2);
  assert.equal(resOut.blackoutLoadIds, 'R4');
  assert.equal(resOut.worstWitnessPath, 'UPS-B -> TB-1 -> BA -> P-201');
  assert.ok(resOut.tier2nStatus.includes('0N_BLACKOUT'));
  assert.equal(resOut.evaluatedFaultCount, 18);
  assert.equal(resOut.snapshotRevision, 4);

  const runOut = await actions.generateSwitchingRunbookAction({
    siteId,
    equipmentId: 'P-201',
    mode: 'BOTH',
  });
  assert.equal(runOut.status, 'PROVEN');
  assert.equal(runOut.stepCount, 4);
  assert.ok(runOut.orderedSteps.includes('1. [ISOLATE] Open 480V Breaker QA'));
  assert.equal(runOut.isolatorIds, 'QA, TB-1, VS, VR');
  assert.equal(runOut.bleedDeviceIds, 'BV4');
  assert.equal(runOut.requiredMeterIds, 'ME, MG');
  assert.equal(typeof runOut.blockingReason, 'string');
  assert.equal(runOut.snapshotRevision, 4);

  // 2. 403 Redaction preserves breachedPermitCount & witness paths while masking restricted issue & worker
  const dc103IssueKey = seeded.site.snapshot.permits['DC-103'].issueKey;
  fakeJira.issuesByKey.get(dc103IssueKey)!.restricted = true;

  const redactedRes = await actions.analyzeN1ResilienceAction({ siteId });
  assert.equal(redactedRes.breachedPermitCount, 2, 'Fail-closed breach count must stay exact');
  assert.equal(redactedRes.criticalSpofDeviceIds, 'TB-1, QA');
  const resJson = JSON.stringify(redactedRes);
  assert.equal(resJson.includes(dc103IssueKey), false, 'Restricted key must not leak in resilience action');
  assert.equal(resJson.includes('Maya Patel'), false, 'Restricted worker must not leak in resilience action');
  assert.ok(resJson.includes(REDACTED_ISSUE_LABEL));

  const redactedRun = await actions.generateSwitchingRunbookAction({
    siteId,
    equipmentId: 'P-201',
  });
  assert.equal(redactedRun.status, 'PROVEN');
  assert.equal(redactedRun.stepCount, 4);
  const runJson = JSON.stringify(redactedRun);
  assert.equal(runJson.includes(dc103IssueKey), false, 'Restricted key must not leak in runbook action');
  assert.equal(runJson.includes('Maya Patel'), false, 'Restricted worker must not leak in runbook action');

  // Direct redaction helpers work in 2-arg mode too
  const directRes = redactResilienceReportForUser(
    makeSampleResilienceReport(seeded.site.snapshot),
    {
      '10101': {
        issueId: '10101',
        issueKey: seeded.site.snapshot.permits['DC-101'].issueKey,
        summary: 'Bus A',
        statusName: 'In Progress',
        statusCategoryKey: 'indeterminate',
        accessible: true,
      },
    },
  );
  assert.equal(directRes.deviceImpacts[0].breachedRedactedCount, 1);
  assert.ok(directRes.deviceImpacts[0].breachedIssueKeys.includes(REDACTED_ISSUE_LABEL));

  const directRun = redactSwitchingRunbookForUser(
    makeSampleRunbook(seeded.site.snapshot, 'P-201'),
    {
      '10103': {
        issueId: '10103',
        issueKey: dc103IssueKey,
        summary: '',
        statusName: 'Restricted',
        statusCategoryKey: 'undefined',
        accessible: false,
      },
    },
  );
  assert.equal(JSON.stringify(directRun).includes(dc103IssueKey), false);

  // 3. Fail-closed on unknown explicit siteId / unknown equipmentId / invalid mode (zero nulls)
  const missingRes = await actions.analyzeN1ResilienceAction({ siteId: 'does-not-exist' });
  assert.equal(missingRes.status, 'INCOMPLETE');
  assert.equal(missingRes.breachedPermitCount, 0);
  assert.equal(missingRes.snapshotRevision, 0);

  const missingNodeRun = await actions.generateSwitchingRunbookAction({
    siteId,
    equipmentId: 'NO-SUCH-NODE',
  });
  assert.equal(missingNodeRun.status, 'UNKNOWN_UNVERIFIED');
  assert.equal(missingNodeRun.stepCount, 0);
  assert.equal(missingNodeRun.snapshotRevision, 0);

  const badModeRun = await actions.generateSwitchingRunbookAction({
    siteId,
    equipmentId: 'P-201',
    mode: 'BOGUS',
  });
  assert.equal(badModeRun.status, 'UNKNOWN_UNVERIFIED');
  assert.match(badModeRun.blockingReason, /Invalid mode/);

  // 4. Both actions MUST rethrow NEEDS_AUTHENTICATION_ERR
  for (const mode of ['name', 'code', 'cause'] as const) {
    const authSvc = Object.assign(new SafetyCommandService(), {
      resolveDefaultSiteId: async () => {
        throw makeAuthError(mode);
      },
    });
    const authActions = createSafetyActionHandlers(authSvc);
    await assert.rejects(() => authActions.analyzeN1ResilienceAction({}));
    await assert.rejects(() => authActions.generateSwitchingRunbookAction({ equipmentId: 'P-201' }));
  }
});

test('Moonshot #5 + P0/P1 Fixes: operateUnlockedDevice, saveNodeLayout, Set Unverified Hold, reverifyPermitsForTopology, and SAFE_RESTORATION draft apply', async () => {
  const { fakeJira, service, siteId, cmd } = await setupHall4();

  // 1. operateUnlockedDevice blocks locked TB-1 and allows safe unlocked QB!
  await assert.rejects(
    async () =>
      service.operateUnlockedDevice({
        ...(await cmd('op-tb1-blocked')),
        deviceId: 'TB-1',
        desiredPosition: 'CLOSED',
      }),
    (err: unknown) => err instanceof SafetyCommandError && err.code === 'GUARD_BLOCKED',
  );

  // Refuses operating bleed valve BV4 through operateUnlockedDevice (must use toggleBleedValve!)
  await assert.rejects(
    async () =>
      service.operateUnlockedDevice({
        ...(await cmd('op-bv4-bad')),
        deviceId: 'BV4',
        desiredPosition: 'OPEN',
      }),
    (err: unknown) => err instanceof SafetyCommandError && err.code === 'VALIDATION_ERROR',
  );

  // Allows closing safe unlocked QB -> commits SWITCH_OPERATED + idempotent retry replays!
  const qbCmd = await cmd('op-qb-close');
  const afterQb = await service.operateUnlockedDevice({
    ...qbCmd,
    deviceId: 'QB',
    desiredPosition: 'CLOSED',
  });
  assert.equal(afterQb.snapshot.observations['QB'].position, 'CLOSED');
  const qbReplay = await service.operateUnlockedDevice({
    ...qbCmd,
    deviceId: 'QB',
    desiredPosition: 'CLOSED',
  });
  assert.equal(qbReplay.snapshot.revision, afterQb.snapshot.revision);

  // Re-open QB safely so we can also test SAFE_RESTORATION draft execution!
  const afterReopen = await service.operateUnlockedDevice({
    ...(await cmd('op-qb-open')),
    deviceId: 'QB',
    desiredPosition: 'OPEN',
  });
  assert.equal(afterReopen.snapshot.observations['QB'].position, 'OPEN');

  // 2. SAFE_RESTORATION draft executes Close QB when applied + replays cleanly on idempotent retry!
  const stagedRestore = await service.stageRemediationDraft({
    siteId,
    remediationType: 'SAFE_RESTORATION',
    rationale: 'Keep TB-1 locked open; safely close QB to feed Rack R4.',
    confirmStage: true,
    payload: { actions: [{ deviceId: 'QB', desiredPosition: 'CLOSED' }] },
  });
  assert.equal(stagedRestore.staged, true);

  const applyDraftCmd = await cmd('apply-safe-restore');
  const appliedRestore = await service.dismissOrApplyDraft({
    ...applyDraftCmd,
    draftId: stagedRestore.draft!.id,
    action: 'APPLY',
  });
  assert.equal(appliedRestore.snapshot.observations['QB'].position, 'CLOSED');
  assert.equal(appliedRestore.stagedDrafts[0].status, 'APPLIED');

  // Idempotent retry on dismissOrApplyDraft MUST NOT throw "already APPLIED"!
  const replayedDraft = await service.dismissOrApplyDraft({
    ...applyDraftCmd,
    draftId: stagedRestore.draft!.id,
    action: 'APPLY',
  });
  assert.equal(replayedDraft.snapshot.revision, appliedRestore.snapshot.revision);

  // 3. saveNodeLayout preserves logical topologyHash & keeps DC-101/DC-103 ZERO_ENERGY_VERIFIED!
  const hashBeforeLayout = appliedRestore.snapshot.topologyHash;
  const afterLayout = await service.saveNodeLayout({
    ...(await cmd('save-layout')),
    nodeLayouts: { 'P-201': { x: 640, y: 310 }, R4: { x: 1020, y: 240 } },
    zoneBounds: { 'Z-COOL': { x: 400, y: 20, width: 420, height: 560 } },
  });
  assert.equal(afterLayout.snapshot.topologyHash, hashBeforeLayout);
  assert.equal(afterLayout.snapshot.topology.nodes.find((n) => n.id === 'P-201')!.layout.x, 640);
  assert.equal(afterLayout.permitEvaluations['DC-101'].zeroEnergyVerified, true);
  assert.equal(afterLayout.permitEvaluations['DC-103'].zeroEnergyVerified, true);

  // 4. P0 #8 item 4: Set Unverified Hold (`markVerified: false`) succeeds cleanly (NO VALIDATION_ERROR!)
  const unverifiedHold = await service.updateTopology({
    ...(await cmd('unverify-hold')),
    markVerified: false,
  });
  assert.equal(unverifiedHold.snapshot.topology.verified, false);
  assert.equal(unverifiedHold.permitEvaluations['DC-101'].zeroEnergyVerified, false);
  assert.equal(unverifiedHold.snapshot.permits['DC-101'].holds.includes('BACKFEED_BLOCKED'), false);

  // reverifyPermitsForTopology MUST refuse while topology is unverified
  await assert.rejects(
    async () =>
      service.reverifyPermitsForTopology({
        ...(await cmd('reverify-blocked-unverified')),
      }),
    (err: unknown) => err instanceof SafetyCommandError && err.code === 'GUARD_BLOCKED',
  );

  // 5. Structural edit adding an unrelated load node R5 on Bus B + Mark Verified + Audited Re-Baseline!
  const editedTopology = structuredClone(unverifiedHold.snapshot.topology);
  editedTopology.nodes.push({
    id: 'R5',
    label: 'Spare Rack R5',
    kind: 'RACK_LOAD',
    zoneIds: ['Z-POD'],
    ports: [{ id: 'b', carrier: 'ELECTRICAL_480V' }],
    transfers: [],
    sourcePorts: [],
    criticality: 2,
    layout: { x: 1080, y: 460 },
  });
  const afterStructEdit = await service.updateTopology({
    ...(await cmd('add-r5')),
    topology: editedTopology,
    markVerified: true,
  });
  assert.equal(afterStructEdit.snapshot.topology.verified, true);
  assert.equal(afterStructEdit.permitEvaluations['DC-101'].zeroEnergyVerified, false);
  assert.equal(afterStructEdit.snapshot.permits['DC-101'].holds.includes('BACKFEED_BLOCKED'), false);
  const dc101EpochBefore = afterStructEdit.snapshot.permits['DC-101'].isolationEpoch;

  const afterReverify = await service.reverifyPermitsForTopology({
    ...(await cmd('reverify-after-r5')),
    rationale: 'Added isolated spare Rack R5 on Bus B; Bus A & cooling cut-sets unchanged.',
  });
  assert.equal(afterReverify.snapshot.permits['DC-101'].topologyHash, afterReverify.snapshot.topologyHash);
  assert.equal(afterReverify.snapshot.permits['DC-101'].isolationEpoch, dc101EpochBefore);
  assert.equal(afterReverify.permitEvaluations['DC-101'].zeroEnergyVerified, true);
  assert.equal(afterReverify.permitEvaluations['DC-101'].effectiveState, 'WORK_ACTIVE');
  assert.equal(afterReverify.permitEvaluations['DC-103'].zeroEnergyVerified, true);

  // Jira entity property synced to rebaselined revision
  const dc101JiraProp = fakeJira.issuesById.get(afterReverify.snapshot.permits['DC-101'].jiraIssueId)!
    .properties['com.zeroenergy.permit'] as { snapshotRevision: number; permitState: string };
  assert.equal(dc101JiraProp.snapshotRevision, afterReverify.snapshot.revision);
  assert.equal(dc101JiraProp.permitState, 'WORK_ACTIVE');

  // 6. Structural edit adding a LIVE BACKFEED bypass (UA -> BA) MUST NOT be cleared by reverifyPermitsForTopology!
  const backfeedTopology = structuredClone(afterReverify.snapshot.topology);
  backfeedTopology.edges.push({
    id: 'E-BYPASS-HAZARD',
    from: { nodeId: 'UA', portId: 'e' },
    to: { nodeId: 'BA', portId: 'e' },
    type: 'ELECTRICAL_480V',
    carrier: 'ELECTRICAL_480V',
    direction: 'BOTH',
  });
  await service.updateTopology({
    ...(await cmd('add-backfeed-bypass')),
    topology: backfeedTopology,
    markVerified: true,
  });
  await assert.rejects(
    async () =>
      service.reverifyPermitsForTopology({
        ...(await cmd('reverify-must-block-backfeed')),
        permitIds: ['DC-101', 'DC-102', 'DC-103'],
      }),
    (err: unknown) => err instanceof SafetyCommandError && err.code === 'GUARD_BLOCKED',
  );
});

test('OSHA Guards: Bleed-Under-Pressure refusal, Atomic Zero-Gap Shift Handover (1910.147(f)(4)), and Absent-Worker Emergency Lock Removal (1910.147(e)(3))', async () => {
  const { service, siteId, cmd, fakeJira, advance } = await setupHall4();

  // 1. Bleed-Under-Pressure Guard: fault VS as FAILED_OPEN so CH4 glycol reaches A4 -> opening BV4 MUST BE REFUSED!
  await service.updateTopology({
    ...(await cmd('fault-vs-open')),
    faultInjection: { deviceId: 'VS', fault: 'FAILED_OPEN' },
  });
  await assert.rejects(
    async () =>
      service.toggleBleedValve({
        ...(await cmd('bleed-under-pressure')),
        deviceId: 'BV4',
        desiredPosition: 'OPEN',
      }),
    (err: unknown) =>
      err instanceof SafetyCommandError &&
      err.code === 'GUARD_BLOCKED' &&
      /OSHA 1910\.147\(d\)\(3\)-\(5\)/.test(err.message),
  );

  // Clear fault on VS, re-lock VS, bleed BV4, verify 0.0 on ME & MG, enter WORK_ACTIVE on DC-102
  await service.updateTopology({
    ...(await cmd('clear-vs')),
    faultInjection: { deviceId: 'VS', fault: 'NONE' },
  });
  await service.affixPersonalLock({
    ...(await cmd('relock-vs')),
    permitId: 'DC-102',
    deviceIds: ['VS'],
  });
  await service.toggleBleedValve({
    ...(await cmd('bleed-safe')),
    deviceId: 'BV4',
    desiredPosition: 'OPEN',
  });
  advance(10_000);
  await service.recordMeterEvidence({
    ...(await cmd('me-zero')),
    permitId: 'DC-102',
    meterId: 'ME',
    reading: '0.0',
    instrumentId: 'FLUKE-87V',
  });
  await service.recordMeterEvidence({
    ...(await cmd('mg-zero')),
    permitId: 'DC-102',
    meterId: 'MG',
    reading: '0.0',
    instrumentId: 'ASHCROFT-1',
  });
  const activeWork = await service.transitionPermitPhase({
    ...(await cmd('enter-work-active')),
    permitId: 'DC-102',
    targetPhase: 'WORK_ACTIVE',
  });
  assert.equal(activeWork.permitEvaluations['DC-102'].effectiveState, 'WORK_ACTIVE');
  assert.equal(activeWork.permitEvaluations['DC-102'].zeroEnergyVerified, true);

  // 2. OSHA 1910.147(f)(4) Atomic Zero-Gap Shift Handover while WORK_ACTIVE!
  // Self-handover refused
  await assert.rejects(
    async () =>
      service.performShiftHandover({
        ...(await cmd('ho-self')),
        permitId: 'DC-102',
        incomingAccountId: 'acc-judge-1',
        incomingDisplayName: 'Judge Engineer',
        handoverNotes: 'Invalid self handover',
      }),
    (err: unknown) => err instanceof SafetyCommandError && err.code === 'GUARD_BLOCKED',
  );

  // Valid atomic zero-gap handover from acc-judge-1 -> acc-bob (Bob Rivera)
  const afterHandover = await service.performShiftHandover({
    ...(await cmd('ho-bob')),
    permitId: 'DC-102',
    incomingAccountId: 'acc-bob',
    incomingDisplayName: 'Bob Rivera',
    incomingLockSerial: 'ZE-BOB-44',
    handoverNotes: 'Verified 0.0V/0.0PSI at shift change 18:00',
  });
  assert.equal(afterHandover.permitEvaluations['DC-102'].effectiveState, 'WORK_ACTIVE');
  assert.equal(afterHandover.permitEvaluations['DC-102'].zeroEnergyVerified, true);
  assert.equal(afterHandover.deviceLocks['TB-1'].lockCount, 3, 'Lock count never dropped below 3');
  assert.equal(afterHandover.deviceLocks['VS'].lockCount, 1, 'VS remained protected with Bob lock');
  const bobLock = Object.values(afterHandover.snapshot.personalLocks).find(
    (l) => !l.removedAt && l.holderAccountId === 'acc-bob',
  );
  assert.ok(bobLock, 'Incoming worker personal lock must be active');
  assert.equal(bobLock.serial, 'ZE-BOB-44');
  const outgoingLock = Object.values(afterHandover.snapshot.personalLocks).find(
    (l) => l.holderAccountId === 'acc-judge-1',
  );
  assert.equal(outgoingLock?.removedReason, 'SHIFT_HANDOVER');
  assert.equal(afterHandover.snapshot.permits['DC-102'].handoverHistory?.length, 1);
  assert.equal(afterHandover.snapshot.permits['DC-102'].handoverHistory?.[0].zeroGapProven, true);

  // 3. OSHA 1910.147(e)(3) Absent-Worker Emergency Lock Removal:
  // Refused while permit is WORK_ACTIVE!
  await assert.rejects(
    async () =>
      service.emergencyRemoveLock({
        ...(await cmd('e3-work-active')),
        permitId: 'DC-102',
        personalLockId: bobLock.id,
        verifiedOffSite: true,
        contactAttemptLog: 'Called mobile 3x',
        returnToWorkNotificationHold: true,
        witnessName: 'Safety Lead Sam',
      }),
    (err: unknown) =>
      err instanceof SafetyCommandError &&
      err.code === 'GUARD_BLOCKED' &&
      /WORK_ACTIVE/.test(err.message),
  );

  // Transition DC-102 to CLEARANCE_REQUESTED first
  await service.transitionPermitPhase({
    ...(await cmd('clearance-dc102')),
    permitId: 'DC-102',
    targetPhase: 'CLEARANCE_REQUESTED',
  });

  // Refused when any of the 3 statutory gates is incomplete!
  for (const badReq of [
    { verifiedOffSite: false, contactAttemptLog: 'Called 2x', witnessName: 'Sam', returnToWorkNotificationHold: true },
    { verifiedOffSite: true, contactAttemptLog: '   ', witnessName: 'Sam', returnToWorkNotificationHold: true },
    { verifiedOffSite: true, contactAttemptLog: 'Called 2x', witnessName: '', returnToWorkNotificationHold: true },
    { verifiedOffSite: true, contactAttemptLog: 'Called 2x', witnessName: 'Sam', returnToWorkNotificationHold: false },
  ]) {
    await assert.rejects(
      async () =>
        service.emergencyRemoveLock({
          ...(await cmd('e3-bad-gate')),
          permitId: 'DC-102',
          personalLockId: bobLock.id,
          ...badReq,
        }),
      (err: unknown) => err instanceof SafetyCommandError && err.code === 'GUARD_BLOCKED',
    );
  }

  // Succeeds when all 3 OSHA 1910.147(e)(3) gates pass!
  const afterE3 = await service.emergencyRemoveLock({
    ...(await cmd('e3-valid')),
    permitId: 'DC-102',
    personalLockId: bobLock.id,
    verifiedOffSite: true,
    contactAttemptLog: 'Called mobile 02:10, 02:20, badge exit verified at Gate B 01:05',
    returnToWorkNotificationHold: true,
    witnessName: 'Safety Lead Sam',
  });
  assert.equal(afterE3.snapshot.personalLocks[bobLock.id].removedReason, 'EMERGENCY_E3');
  assert.ok(afterE3.snapshot.personalLocks[bobLock.id].removedAt);
  assert.equal(afterE3.deviceLocks['TB-1'].lockCount, 2, 'Alice & Maya locks remain intact on TB-1');
  assert.equal(afterE3.snapshot.permits['DC-102'].emergencyRemovals?.length, 1);
  assert.equal(
    afterE3.snapshot.permits['DC-102'].emergencyRemovals?.[0].returnToWorkNotificationHold,
    true,
  );

  // Verify ledger records both SHIFT_HANDOVER_COMPLETED and EMERGENCY_LOCK_REMOVAL_E3 with valid SHA-256 chain
  const ledger = await service.getAuditLedger({ siteId });
  assert.equal(ledger.verification.valid, true);
  assert.ok(ledger.events.some((e) => e.body.eventType === 'SHIFT_HANDOVER_COMPLETED'));
  assert.ok(ledger.events.some((e) => e.body.eventType === 'EMERGENCY_LOCK_REMOVAL_E3'));

  // Verify Jira visibility check enforced on restricted permit
  const dc103Key = afterE3.snapshot.permits['DC-103'].issueKey;
  fakeJira.issuesByKey.get(dc103Key)!.restricted = true;
  await assert.rejects(
    async () =>
      service.emergencyRemoveLock({
        ...(await cmd('e3-forbidden')),
        permitId: 'DC-103',
        personalLockId: 'PL-DC-103',
        verifiedOffSite: true,
        contactAttemptLog: 'Tried phone',
        returnToWorkNotificationHold: true,
        witnessName: 'Sam',
      }),
    (err: unknown) => err instanceof SafetyCommandError && err.code === 'FORBIDDEN',
  );
});

test('Async Trigger skips asUser(), surfaces redacted activeDriftAlerts, seedPresetSite projects event #1 hash + microgrid-500, and canonical 5-tier lozenge parity', async (t) => {
  const { store, fakeJira, service, siteId, seeded, cmd, advance } = await setupHall4();

  // 1. seedPresetSite projected the seeded head event's (#4 for Hall 4) actual SHA-256 eventHash (NOT GENESIS_HASH!)
  const headEvent = (await store.getEvent(siteId, (await store.getSiteHead(siteId))!.revision))!;
  const dc101Id = seeded.site.snapshot.permits['DC-101'].jiraIssueId;
  const seededProp = fakeJira.issuesById.get(dc101Id)!.properties['com.zeroenergy.permit'] as {
    auditHash: string;
  };
  assert.notEqual(seededProp.auditHash, GENESIS_HASH);
  assert.equal(seededProp.auditHash, headEvent.eventHash);

  // 2. Canonical 5-tier resolveIssueContextStatus on live Hall 4 permits:
  const dc102Id = seeded.site.snapshot.permits['DC-102'].jiraIssueId;
  const dc104Id = seeded.site.snapshot.permits['DC-104'].jiraIssueId;
  // DC-101: WORK_ACTIVE + zeroEnergyVerified + 3 locks -> SHARED LOCK (3)
  assert.deepEqual((await service.resolveIssueContextStatus(dc101Id)).status.value, {
    label: 'SHARED LOCK (3)',
    type: 'new',
  });
  // DC-102: ISOLATION_LOCKED + all isolate locks affixed, unbled/unmetered -> UNVERIFIED (amber)
  assert.deepEqual((await service.resolveIssueContextStatus(dc102Id)).status.value, {
    label: 'UNVERIFIED',
    type: 'moved',
  });
  // DC-104: DRAFT -> ISOLATING (blue)
  assert.deepEqual((await service.resolveIssueContextStatus(dc104Id)).status.value, {
    label: 'ISOLATING',
    type: 'inprogress',
  });

  // 3. Async trigger commits DRIFT_DETECTED, uses asApp() JQL refresh ONLY (ZERO asUser() Jira calls!), and surfaces activeDriftAlerts!
  let appJqlCalls = 0;
  t.mock.method(api, 'asApp', () => ({
    requestJira: async () => {
      appJqlCalls += 1;
      return { ok: true, json: async () => ({ isLast: true, values: [] }) };
    },
  }));

  const asUserReqsBefore = fakeJira.getRequestCount();
  const driftRes = await service.handleIssueUpdatedTrigger({
    issue: {
      id: dc102Id,
      key: seeded.site.snapshot.permits['DC-102'].issueKey,
      fields: { status: { name: 'In Progress', statusCategory: { key: 'indeterminate' } } },
    },
  });
  assert.equal(driftRes.fastExited, false);
  assert.equal(driftRes.driftDetected, true);
  assert.equal(
    fakeJira.getRequestCount(),
    asUserReqsBefore,
    'Async trigger MUST perform ZERO asUser() Jira REST calls',
  );
  assert.ok(appJqlCalls >= 1, 'Async trigger should refresh JQL via asApp()');

  const viewWithDrift = await service.getSiteState({ siteId });
  assert.equal(viewWithDrift.activeDriftAlerts?.length, 1);
  assert.equal(viewWithDrift.activeDriftAlerts?.[0].permitId, 'DC-102');
  assert.equal(viewWithDrift.activeDriftAlerts?.[0].jiraStatusName, 'In Progress');

  // Redact activeDriftAlerts for 403 viewers!
  fakeJira.issuesById.get(dc102Id)!.restricted = true;
  const redactedDriftView = await service.getSiteState({ siteId });
  assert.equal(redactedDriftView.activeDriftAlerts?.length, 1);
  assert.equal(redactedDriftView.activeDriftAlerts?.[0].issueKey, REDACTED_ISSUE_LABEL);
  assert.equal(
    JSON.stringify(redactedDriftView.activeDriftAlerts).includes(
      seeded.site.snapshot.permits['DC-102'].issueKey,
    ),
    false,
  );
  fakeJira.issuesById.get(dc102Id)!.restricted = false;

  // Verify zero energy on DC-102 -> drift alert automatically resolves!
  await service.toggleBleedValve({ ...(await cmd('d-bleed')), deviceId: 'BV4', desiredPosition: 'OPEN' });
  advance(10_000);
  await service.recordMeterEvidence({
    ...(await cmd('d-me')),
    permitId: 'DC-102',
    meterId: 'ME',
    reading: '0.0',
    instrumentId: 'FLUKE-87V',
  });
  const afterResolved = await service.recordMeterEvidence({
    ...(await cmd('d-mg')),
    permitId: 'DC-102',
    meterId: 'MG',
    reading: '0.0',
    instrumentId: 'ASHCROFT-1',
  });
  assert.equal(afterResolved.activeDriftAlerts?.length, 0);

  // 4. seedPresetSite supports 'microgrid-500' cleanly!
  const seededMicro = await service.seedPresetSite({
    presetId: 'microgrid-500',
    projectKey: 'OPS',
  });
  assert.ok(seededMicro.site.snapshot.siteId.startsWith('microgrid-500-ops-'));
  assert.equal(seededMicro.site.snapshot.topology.id, 'microgrid-500');
});

test('Idempotency pre-checks on affixPersonalLock, optimizeSimops, updateTopology + Live-Dead-Live validation + reverify epoch bump', async () => {
  const { service, siteId, cmd } = await setupHall4();

  // 1. Live-Dead-Live validation rejects zero pre-test reading & unit mismatch
  await assert.rejects(
    async () =>
      service.recordMeterEvidence({
        ...(await cmd('ldl-zero-pre')),
        permitId: 'DC-102',
        meterId: 'ME',
        reading: '0.0',
        instrumentId: 'FLUKE-87V',
        liveDeadLiveCheck: {
          knownLiveSourceLabel: 'Bus B',
          preTestLiveReading: '0.0',
          targetDeadReading: '0.0',
          postTestLiveReading: '480.0',
          unit: 'V',
        },
      }),
    (err: unknown) => err instanceof SafetyCommandError && err.code === 'VALIDATION_ERROR',
  );
  await assert.rejects(
    async () =>
      service.recordMeterEvidence({
        ...(await cmd('ldl-wrong-unit')),
        permitId: 'DC-102',
        meterId: 'ME',
        reading: '0.0',
        instrumentId: 'FLUKE-87V',
        liveDeadLiveCheck: {
          knownLiveSourceLabel: 'Bus B',
          preTestLiveReading: '480.0',
          targetDeadReading: '0.0',
          postTestLiveReading: '480.0',
          unit: 'PSI',
        },
      }),
    (err: unknown) => err instanceof SafetyCommandError && err.code === 'VALIDATION_ERROR',
  );

  // 2. Idempotent retries on affixPersonalLock, optimizeSimops, updateTopology replay cleanly even with stale expectedStamp!
  const affixCmd = await cmd('idem-affix');
  const firstAffix = await service.affixPersonalLock({
    ...affixCmd,
    permitId: 'DC-102',
    deviceIds: ['TB-1'],
  });
  const replayAffix = await service.affixPersonalLock({
    ...affixCmd,
    permitId: 'DC-102',
    deviceIds: ['TB-1'],
  });
  assert.equal(replayAffix.snapshot.revision, firstAffix.snapshot.revision);

  const simopsCmd = await cmd('idem-simops');
  const firstSimops = await service.optimizeSimops({ ...simopsCmd, commit: true });
  const replaySimops = await service.optimizeSimops({ ...simopsCmd, commit: true });
  assert.equal(replaySimops.site?.snapshot.revision, firstSimops.site?.snapshot.revision);

  const unverifyCmd = await cmd('idem-unverify');
  const firstUnverify = await service.updateTopology({ ...unverifyCmd, markVerified: false });
  const replayUnverify = await service.updateTopology({ ...unverifyCmd, markVerified: false });
  assert.equal(replayUnverify.snapshot.revision, firstUnverify.snapshot.revision);

  // 3. Structural change adding a new port on DC-101's target node (BA) triggers isolationEpoch bump on reverifyPermitsForTopology!
  const topoWithNewPort = structuredClone(firstUnverify.snapshot.topology);
  const baNode = topoWithNewPort.nodes.find((n) => n.id === 'BA')!;
  baNode.ports.push({ id: 'aux', carrier: 'ELECTRICAL_480V' });
  const afterPortEdit = await service.updateTopology({
    ...(await cmd('add-ba-port')),
    topology: topoWithNewPort,
    markVerified: true,
  });
  const epochBefore = afterPortEdit.snapshot.permits['DC-101'].isolationEpoch;
  const afterReverify = await service.reverifyPermitsForTopology({
    ...(await cmd('reverify-epoch-bump')),
    permitIds: ['DC-101'],
  });
  assert.equal(afterReverify.snapshot.permits['DC-101'].topologyHash, afterReverify.snapshot.topologyHash);
  assert.equal(
    afterReverify.snapshot.permits['DC-101'].isolationEpoch,
    epochBefore + 1,
    'Scope/port change on target node must bump isolationEpoch to require fresh zero-energy verification',
  );
  assert.equal(afterReverify.permitEvaluations['DC-101'].zeroEnergyVerified, false);

  // Also verify evaluatePermitGateAction always returns non-null snapshotRevision
  const actions = createSafetyActionHandlers(service);
  const gate = await actions.evaluatePermitGateAction({
    issueKey: afterReverify.snapshot.permits['DC-101'].issueKey,
  });
  assert.equal(gate.snapshotRevision, afterReverify.snapshot.revision);
});
