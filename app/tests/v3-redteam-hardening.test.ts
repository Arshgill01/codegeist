import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { NeedsAuthenticationError } from '@forge/api';

import {
  createSafetyActionHandlers,
  unwrapActionInput,
} from '../src/actions/safetyActions';
import { buildHall4Fixture } from '../src/domain/zeroenergy/fixtures';
import { buildPermitEntityProperty, evaluatePermit } from '../src/domain/zeroenergy/permit';
import { createIssueContextStatusHandler } from '../src/handlers/issueContextStatus';
import { JiraAdapter } from '../src/jira/jiraAdapter';
import {
  REDACTED_ISSUE_LABEL,
  REDACTED_WORKER_LABEL,
  maskReferences,
  sanitizeText,
} from '../src/services/redactionService';
import { SafetyCommandError, SafetyCommandService } from '../src/services/safetyCommandService';
import { SafetyStore } from '../src/storage/safetyStore';
import { InMemoryKvsDriver } from './helpers/inMemoryKvsDriver';

function extractZeProofGateExpression(manifestText: string): string {
  const start = manifestText.indexOf('    - key: ze-proof-gate');
  assert.ok(start >= 0, 'ze-proof-gate validator must exist in manifest.yml');
  const slice = manifestText.slice(start);
  const exprMatch = slice.match(/      expression: >-\n((?:        .+\n)+)/);
  assert.ok(exprMatch?.[1], 'ze-proof-gate expression block must exist');
  return exprMatch[1]
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .join('\n');
}

function evalStrictJiraExpression(
  expression: string,
  issue: { properties: Record<string, unknown> },
  nowMs: number,
): unknown {
  class JiraExprDate {
    private readonly ms: number;
    constructor(value?: number | string) {
      if (value === undefined) {
        this.ms = nowMs;
      } else if (typeof value === 'number') {
        if (!Number.isFinite(value)) throw new Error('Invalid Date number');
        this.ms = value;
      } else {
        const parsed = Date.parse(value);
        if (!Number.isFinite(parsed)) throw new Error('Invalid Date string');
        this.ms = parsed;
      }
    }
    valueOf(): number {
      return this.ms;
    }
    getTime(): never {
      throw new TypeError('Jira Expressions Date has no method getTime');
    }
    toISOString(): never {
      throw new TypeError('Jira Expressions Date has no method toISOString');
    }
  }

  const lines = expression.split('\n').map((s) => s.trim()).filter(Boolean);
  const decls: string[] = [];
  const tail: string[] = [];
  for (const line of lines) {
    if (line.startsWith('let ') && tail.length === 0) decls.push(line);
    else tail.push(line);
  }
  const fn = new Function('issue', 'Date', `'use strict';\n${decls.join('\n')}\nreturn (${tail.join(' ')});`);
  return fn(issue, JiraExprDate);
}

interface MockIssueRecord {
  id: string;
  key: string;
  summary: string;
  props: Record<string, unknown>;
}

function makeHardeningHarness(opts?: {
  currentUser?: { accountId: string; displayName: string };
  customKeys?: string[];
}) {
  let seq = 100;
  const customKeys = [...(opts?.customKeys ?? [])];
  const state = {
    needsAuth: false,
    currentUser: opts?.currentUser ?? { accountId: 'acc-coord', displayName: 'Coord Lead' },
    forbiddenIds: new Set<string>(),
    forbiddenKeys: new Set<string>(),
    issues: new Map<string, MockIssueRecord>(),
  };

  const json = (status: number, body: unknown) => ({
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

  const jira = new JiraAdapter(async (req) => {
    if (state.needsAuth) {
      throw new NeedsAuthenticationError('NEEDS_AUTHENTICATION_ERR: consent required', 'jira');
    }
    const method = (req.method ?? 'GET').toUpperCase();
    const path = req.path;

    if (method === 'GET' && path === '/rest/api/3/myself') {
      return json(200, state.currentUser);
    }
    if (method === 'GET' && path.startsWith('/rest/api/3/project/search')) {
      return json(200, {
        values: [{ id: '10001', key: 'OPS', name: 'Ops', style: 'classic' }],
      });
    }
    if (method === 'GET' && path === '/rest/api/3/project/OPS') {
      return json(200, { id: '10001', key: 'OPS', name: 'Ops', style: 'classic' });
    }
    if (method === 'GET' && path.startsWith('/rest/api/3/mypermissions')) {
      return json(200, {
        permissions: {
          BROWSE_PROJECTS: { havePermission: true },
          CREATE_ISSUES: { havePermission: true },
          EDIT_ISSUES: { havePermission: true },
          SCHEDULE_ISSUES: { havePermission: true },
          TRANSITION_ISSUES: { havePermission: true },
        },
      });
    }
    if (method === 'GET' && path === '/rest/api/3/issue/createmeta/OPS/issuetypes') {
      return json(200, { issueTypes: [{ id: '10001', name: 'Task', subtask: false }] });
    }
    if (method === 'GET' && path === '/rest/api/3/issue/createmeta/OPS/issuetypes/10001') {
      return json(200, {
        fields: [
          { fieldId: 'summary', required: true },
          { fieldId: 'duedate', required: false },
        ],
      });
    }
    if (method === 'POST' && path === '/rest/api/3/workflows') {
      return json(403, {});
    }
    if (method === 'POST' && path === '/rest/api/3/issue') {
      seq += 1;
      const body = JSON.parse(req.body ?? '{}') as {
        fields?: { summary?: string };
        properties?: Array<{ key: string; value: unknown }>;
      };
      const id = String(20000 + seq);
      const key = customKeys.shift() ?? `OPS-${seq}`;
      const props: Record<string, unknown> = {};
      for (const prop of body.properties ?? []) props[prop.key] = prop.value;
      state.issues.set(id, { id, key, summary: body.fields?.summary ?? key, props });
      return json(201, { id, key });
    }
    if (method === 'POST' && path === '/rest/api/3/issue/bulkfetch') {
      const body = JSON.parse(req.body ?? '{}') as { issueIdsOrKeys?: string[] };
      const found = (body.issueIdsOrKeys ?? [])
        .map((ref) => state.issues.get(ref) ?? [...state.issues.values()].find((i) => i.key === ref))
        .filter((i): i is MockIssueRecord => Boolean(i) && !state.forbiddenIds.has(i!.id) && !state.forbiddenKeys.has(i!.key));
      return json(200, {
        issues: found.map((i) => ({
          id: i.id,
          key: i.key,
          fields: {
            summary: i.summary,
            status: { name: 'To Do', statusCategory: { key: 'new' } },
            duedate: null,
          },
        })),
        issueErrors: [],
      });
    }
    const single = path.match(/^\/rest\/api\/3\/issue\/([^/?]+)$/);
    if (single && method === 'GET') {
      const ref = decodeURIComponent(single[1]);
      const issue = state.issues.get(ref) ?? [...state.issues.values()].find((i) => i.key === ref);
      if (!issue) return json(404, {});
      if (state.forbiddenIds.has(issue.id) || state.forbiddenKeys.has(issue.key)) return json(403, {});
      return json(200, {
        id: issue.id,
        key: issue.key,
        fields: { summary: issue.summary, status: { name: 'To Do', statusCategory: { key: 'new' } } },
      });
    }
    if (single && method === 'DELETE') {
      const ref = decodeURIComponent(single[1]);
      state.issues.delete(ref);
      return json(204, {});
    }
    if (path.includes('/properties/')) {
      const [, id, key] = path.match(/^\/rest\/api\/3\/issue\/([^/]+)\/properties\/(.+)$/) ?? [];
      const issue = state.issues.get(id) ?? [...state.issues.values()].find((i) => i.key === id);
      if (!issue) return json(404, {});
      if (state.forbiddenIds.has(issue.id) || state.forbiddenKeys.has(issue.key)) return json(403, {});
      if (method === 'GET') {
        return key in issue.props ? json(200, { key, value: issue.props[key] }) : json(404, {});
      }
      if (method === 'PUT') {
        issue.props[key] = JSON.parse(req.body ?? 'null');
        return json(200, {});
      }
      if (method === 'DELETE') {
        delete issue.props[key];
        return json(204, {});
      }
    }
    if (path.includes('/comment')) return json(201, { id: 'c1' });
    return json(404, {});
  });

  const store = new SafetyStore(new InMemoryKvsDriver());
  const service = new SafetyCommandService({ jira, store });
  const actions = createSafetyActionHandlers(service);
  return { state, jira, store, service, actions };
}

test('ZE-P0-1 & ZE-P2-1: PermitWorkGate projects validUntilIso and ze-proof-gate evaluates without .toISOString()/.getTime() or null text', () => {
  const nowIso = '2026-12-19T12:00:00.000Z';
  const nowMs = Date.parse(nowIso);
  const snap = buildHall4Fixture({
    siteId: 'hall-4-test',
    projectKey: 'OPS',
    currentUser: { accountId: 'acc-1', displayName: 'Coord' },
    nowIso,
  });

  // Transition DC-101 to ZERO_ENERGY_VERIFIED (not yet WORK_ACTIVE -> validUntilMs/validUntilIso set)
  snap.permits['DC-101'].phase = 'ZERO_ENERGY_VERIFIED';
  const evVerified = evaluatePermit(snap, 'DC-101', { nowIso });
  const propVerified = buildPermitEntityProperty(snap, evVerified, 'hash-1', nowIso);
  const expectedExpiryMs = nowMs + 3600_000;
  const expectedExpiryIso = new Date(expectedExpiryMs).toISOString();

  assert.equal(evVerified.gate?.workActiveAllowed, true);
  assert.equal(evVerified.gate?.validUntilMs, expectedExpiryMs);
  assert.equal(evVerified.gate?.validUntilIso, expectedExpiryIso);
  assert.equal(propVerified.gate?.validUntilIso, expectedExpiryIso);

  // Blocked permit projects validUntilMs: null and validUntilIso: null
  const evBlocked = evaluatePermit(snap, 'DC-102', { nowIso });
  assert.equal(evBlocked.gate?.workActiveAllowed, false);
  assert.equal(evBlocked.gate?.validUntilMs, null);
  assert.equal(evBlocked.gate?.validUntilIso, null);

  // Evaluate manifest ze-proof-gate against projected property at unexpired, exact-expiry, and expired timestamps
  const manifest = readFileSync('manifest.yml', 'utf8');
  const expr = extractZeProofGateExpression(manifest);
  assert.equal(/\.toISOString\s*\(/.test(expr), false);
  assert.equal(/\.getTime\s*\(/.test(expr), false);

  assert.equal(
    evalStrictJiraExpression(expr, { properties: { 'com.zeroenergy.permit': propVerified } }, nowMs),
    true,
  );
  assert.equal(
    evalStrictJiraExpression(expr, { properties: { 'com.zeroenergy.permit': propVerified } }, expectedExpiryMs),
    `ZeroEnergy BLOCK: zero-energy evidence expired at ${expectedExpiryIso} - re-verify meters before WORK_ACTIVE.`,
  );
  assert.equal(
    evalStrictJiraExpression(expr, { properties: { 'com.zeroenergy.permit': propVerified } }, expectedExpiryMs + 60_000),
    `ZeroEnergy BLOCK: zero-energy evidence expired at ${expectedExpiryIso} - re-verify meters before WORK_ACTIVE.`,
  );

  // Null reason & null validUntilIso fallback never interpolate "null"
  const blockedNullReason = evalStrictJiraExpression(
    expr,
    { properties: { 'com.zeroenergy.permit': { gate: { workActiveAllowed: false, reason: null, validUntilMs: null, validUntilIso: null } } } },
    nowMs,
  );
  assert.equal(blockedNullReason, 'ZeroEnergy BLOCK: open ZeroEnergy Studio');
  assert.equal(String(blockedNullReason).includes('null'), false);
});

test('ZE-P1-1: getReplayFrame preserves accessible P-201 and scrubs restricted worker name "Al" across all frames', async () => {
  const h = makeHardeningHarness({
    customKeys: ['P-201', 'P-2', 'OPS-103', 'OPS-104'],
    currentUser: { accountId: 'acc-al', displayName: 'Al' },
  });
  const seeded = await h.service.seedPresetSite({
    presetId: 'hall-4',
    projectKey: 'OPS',
    autoWireWorkflowGate: false,
  });
  const siteId = seeded.site.snapshot.siteId;

  // Hand over DC-102 (P-2) lock to a restricted worker named "Al"
  const headPre = (await h.store.getSiteHead(siteId))!;
  await h.service.performShiftHandover({
    siteId,
    permitId: 'DC-102',
    incomingAccountId: 'acc-worker-al',
    incomingDisplayName: 'Al',
    handoverNotes: 'Handover P-2 on pump P-201 to Al',
    expectedStamp: headPre.stamp,
    commandId: 'handover-al',
  });

  // Switch caller to restricted viewer who gets 403 on P-2
  const p2Issue = [...h.state.issues.values()].find((i) => i.key === 'P-2')!;
  h.state.currentUser = { accountId: 'acc-viewer', displayName: 'Viewer' };
  h.state.forbiddenIds.add(p2Issue.id);
  h.state.forbiddenKeys.add('P-2');

  for (const sequence of [1, 2, 3, 4, 5]) {
    const frame = await h.service.getReplayFrame({ siteId, sequence });
    const text = JSON.stringify(frame);
    assert.equal(/(?<![A-Za-z0-9_-])P-2(?![A-Za-z0-9_-])/.test(text), false, `frame #${sequence} leaked P-2`);
    assert.equal(text.includes(p2Issue.id), false, `frame #${sequence} leaked jiraIssueId`);
    assert.equal(text.includes('[Restricted Permit]01'), false, `frame #${sequence} corrupted P-201`);
    assert.equal(text.includes('restricted-101'), false, `frame #${sequence} corrupted P-201 via alias`);
    assert.equal(/(?<![A-Za-z0-9_-])Al(?![A-Za-z0-9_-])/.test(text), false, `frame #${sequence} leaked restricted worker "Al"`);
    if (sequence >= 3) {
      assert.ok(text.includes('P-201'), `frame #${sequence} must preserve accessible P-201`);
    }
  }
});

test('ZE-P1-2: stageRemediationDraft and stage-isolation-remediation close the 403 restricted-permit existence oracle', async () => {
  const h = makeHardeningHarness({ customKeys: ['P-201', 'P-2', 'OPS-103', 'OPS-104'] });
  const seeded = await h.service.seedPresetSite({
    presetId: 'hall-4',
    projectKey: 'OPS',
    autoWireWorkflowGate: false,
  });
  const siteId = seeded.site.snapshot.siteId;
  const p2Issue = [...h.state.issues.values()].find((i) => i.key === 'P-2')!;
  h.state.forbiddenIds.add(p2Issue.id);
  h.state.forbiddenKeys.add('P-2');

  // Service-level parity (with siteId and without siteId)
  const svcRestricted = await h.service.stageRemediationDraft({
    siteId,
    issueKey: 'P-2',
    remediationType: 'ISOLATION_CHECKLIST',
    rationale: 'Oracle probe',
    confirmStage: true,
  });
  const svcMissing = await h.service.stageRemediationDraft({
    siteId,
    issueKey: 'ZZZ-999',
    remediationType: 'ISOLATION_CHECKLIST',
    rationale: 'Oracle probe',
    confirmStage: true,
  });
  assert.deepEqual(svcRestricted, svcMissing);
  assert.equal(svcRestricted.staged, false);

  const svcRestrictedNoSite = await h.service.stageRemediationDraft({
    issueKey: 'P-2',
    remediationType: 'ISOLATION_CHECKLIST',
    rationale: 'Oracle probe',
    confirmStage: true,
  });
  const svcMissingNoSite = await h.service.stageRemediationDraft({
    issueKey: 'ZZZ-999',
    remediationType: 'ISOLATION_CHECKLIST',
    rationale: 'Oracle probe',
    confirmStage: true,
  });
  assert.deepEqual(svcRestrictedNoSite, svcMissingNoSite);

  // Action-level parity
  const actRestricted = await h.actions.stageIsolationRemediationAction({
    siteId,
    issueKey: 'P-2',
    remediationType: 'ISOLATION_CHECKLIST',
    rationale: 'Oracle probe',
    confirmStage: true,
  });
  const actMissing = await h.actions.stageIsolationRemediationAction({
    siteId,
    issueKey: 'ZZZ-999',
    remediationType: 'ISOLATION_CHECKLIST',
    rationale: 'Oracle probe',
    confirmStage: true,
  });
  assert.deepEqual(actRestricted, actMissing);
  assert.equal(actRestricted.staged, false);

  // Auth challenge is still rethrown (never masked as opaque denial)
  h.state.needsAuth = true;
  await assert.rejects(
    () =>
      h.actions.stageIsolationRemediationAction({
        siteId,
        issueKey: 'P-2',
        remediationType: 'ISOLATION_CHECKLIST',
        rationale: 'Auth probe',
        confirmStage: true,
      }),
    (err: unknown) => err instanceof NeedsAuthenticationError,
  );
});

test('ZE-P1-3: requireSiteCoordinator blocks non-coordinators on all 6 remaining mutating/destructive RPCs while allowing coordinator', async () => {
  const h = makeHardeningHarness({
    currentUser: { accountId: 'acc-coord', displayName: 'Coord Lead' },
  });
  const seeded = await h.service.seedPresetSite({
    presetId: 'hall-4',
    projectKey: 'OPS',
    autoWireWorkflowGate: false,
  });
  const siteId = seeded.site.snapshot.siteId;

  const staged = await h.service.stageRemediationDraft({
    siteId,
    remediationType: 'SAFE_RESTORATION',
    rationale: 'Close QB for R4',
    confirmStage: true,
    switchProposal: { deviceId: 'QB', desiredPosition: 'CLOSED', restoreTargetNodeId: 'R4' },
  });
  assert.equal(staged.staged, true);

  // Switch to non-coordinator user
  h.state.currentUser = { accountId: 'acc-non-coord', displayName: 'Viewer' };

  const stamp = () => h.store.getSiteHead(siteId).then((head) => head!.stamp);

  // Read-only SIMOPS preview remains allowed for non-coordinators
  const preview = await h.service.optimizeSimops({ siteId, commit: false });
  assert.equal(preview.plan.status, 'OPTIMAL');

  const blockedCalls: Array<[string, () => Promise<unknown>]> = [
    ['cleanupExampleSite', () => h.service.cleanupExampleSite({ siteId })],
    [
      'dismissOrApplyDraft(DISMISS)',
      async () =>
        h.service.dismissOrApplyDraft({
          siteId,
          draftId: staged.draft!.id,
          action: 'DISMISS',
          expectedStamp: await stamp(),
          commandId: 'rbac-dismiss',
        }),
    ],
    [
      'dismissOrApplyDraft(APPLY)',
      async () =>
        h.service.dismissOrApplyDraft({
          siteId,
          draftId: staged.draft!.id,
          action: 'APPLY',
          expectedStamp: await stamp(),
          commandId: 'rbac-apply',
        }),
    ],
    [
      'optimizeSimops(commit=true)',
      async () =>
        h.service.optimizeSimops({
          siteId,
          commit: true,
          expectedStamp: await stamp(),
          commandId: 'rbac-simops-commit',
        }),
    ],
    [
      'reverifyPermitsForTopology',
      async () =>
        h.service.reverifyPermitsForTopology({
          siteId,
          expectedStamp: await stamp(),
          commandId: 'rbac-reverify',
        }),
    ],
    [
      'operateUnlockedDevice',
      async () =>
        h.service.operateUnlockedDevice({
          siteId,
          deviceId: 'QB',
          desiredPosition: 'CLOSED',
          expectedStamp: await stamp(),
          commandId: 'rbac-operate',
        }),
    ],
    [
      'saveNodeLayout',
      async () =>
        h.service.saveNodeLayout({
          siteId,
          nodeLayouts: { QA: { x: 10, y: 20 } },
          expectedStamp: await stamp(),
          commandId: 'rbac-layout',
        }),
    ],
  ];

  for (const [label, fn] of blockedCalls) {
    await assert.rejects(
      fn,
      (err: unknown) => err instanceof SafetyCommandError && err.code === 'FORBIDDEN',
      `Expected FORBIDDEN for non-coordinator on ${label}`,
    );
  }

  // Switch back to seed creator (coordinator) — mutations succeed cleanly
  h.state.currentUser = { accountId: 'acc-coord', displayName: 'Coord Lead' };
  const afterLayout = await h.service.saveNodeLayout({
    siteId,
    nodeLayouts: { QA: { x: 111, y: 222 } },
    expectedStamp: await stamp(),
    commandId: 'coord-layout',
  });
  assert.equal(afterLayout.snapshot.topology.nodes.find((n) => n.id === 'QA')?.layout.x, 111);

  const afterOperate = await h.service.operateUnlockedDevice({
    siteId,
    deviceId: 'QB',
    desiredPosition: 'CLOSED',
    expectedStamp: await stamp(),
    commandId: 'coord-operate',
  });
  assert.equal(afterOperate.snapshot.observations['QB'].position, 'CLOSED');
});

test('ZE-P1-4 (Part 1): unwrapActionInput and all 11 Rovo/MCP actions unwrap flat, { inputs }, { payload }, and nested envelopes', async () => {
  // Direct helper unit checks
  assert.deepEqual(unwrapActionInput(undefined), {});
  assert.deepEqual(unwrapActionInput(null), {});
  assert.deepEqual(unwrapActionInput('str'), {});
  assert.deepEqual(unwrapActionInput([1, 2]), {});
  const nested = unwrapActionInput({
    payload: { inputs: { siteId: 'hall-4', equipmentId: 'P-201' } },
    context: { jira: { issueKey: 'OPS-101' } },
  });
  assert.equal(nested.siteId, 'hall-4');
  assert.equal(nested.equipmentId, 'P-201');
  assert.equal(nested.context?.jira?.issueKey, 'OPS-101');

  const h = makeHardeningHarness();
  const seeded = await h.service.seedPresetSite({
    presetId: 'hall-4',
    projectKey: 'OPS',
    autoWireWorkflowGate: false,
  });
  const siteId = seeded.site.snapshot.siteId;
  const issueKey = seeded.createdIssueKeys[0];

  const cases: Array<{
    name: string;
    fn: (input: Record<string, unknown>) => Promise<unknown>;
    args: Record<string, unknown>;
    check: (out: Record<string, unknown>) => boolean;
  }> = [
    {
      name: 'list-sites',
      fn: (x) => h.actions.listSitesAction(x),
      args: { projectKey: 'OPS' },
      check: (o) => o.siteCount === 1,
    },
    {
      name: 'compute-safe-isolation',
      fn: (x) => h.actions.computeSafeIsolationAction(x),
      args: { siteId, equipmentId: 'P-201' },
      check: (o) => o.status === 'OPTIMAL',
    },
    {
      name: 'simulate-switch-action',
      fn: (x) => h.actions.simulateSwitchActionHandler(x),
      args: { siteId, deviceId: 'TB-1', desiredPosition: 'CLOSED', restoreTargetNodeId: 'R4' },
      check: (o) => o.decision === 'BLOCKED',
    },
    {
      name: 'audit-proposed-mop-sequence',
      fn: (x) => h.actions.auditProposedMopSequenceAction(x),
      args: { siteId, stepsJson: 'CLOSE TB-1', restoreTargetNodeId: 'R4' },
      check: (o) => o.verdict === 'BLOCKED',
    },
    {
      name: 'evaluate-permit-gate',
      fn: (x) => h.actions.evaluatePermitGateAction(x),
      args: { issueKey },
      check: (o) => o.gateDecision === 'ALLOW' || o.gateDecision === 'BLOCK',
    },
    {
      name: 'inspect-group-lockbox',
      fn: (x) => h.actions.inspectGroupLockboxAction(x),
      args: { siteId, deviceId: 'TB-1' },
      check: (o) => o.deviceCount === 1,
    },
    {
      name: 'optimize-simops-schedule',
      fn: (x) => h.actions.optimizeSimopsScheduleAction(x),
      args: { siteId },
      check: (o) => o.status === 'OPTIMAL',
    },
    {
      name: 'stage-isolation-remediation',
      fn: (x) => h.actions.stageIsolationRemediationAction(x),
      args: {
        siteId,
        remediationType: 'SAFE_RESTORATION',
        rationale: 'Close QB',
        confirmStage: true,
        deviceId: 'QB',
        desiredPosition: 'CLOSED',
      },
      check: (o) => o.staged === true,
    },
    {
      name: 'analyze-n1-resilience',
      fn: (x) => h.actions.analyzeN1ResilienceAction(x),
      args: { siteId },
      check: (o) => o.status === 'COMPLETE',
    },
    {
      name: 'generate-switching-runbook',
      fn: (x) => h.actions.generateSwitchingRunbookAction(x),
      args: { siteId, equipmentId: 'P-201' },
      check: (o) => typeof o.stepCount === 'number' && o.stepCount > 0,
    },
    {
      name: 'inspect-audit-forensics',
      fn: (x) => h.actions.inspectAuditForensicsAction(x),
      args: { siteId },
      check: (o) => o.chainValid === true && typeof o.checkedEventCount === 'number' && o.checkedEventCount >= 4,
    },
  ];

  for (const c of cases) {
    for (const [envName, wrapped] of [
      ['flat', c.args],
      ['inputs', { inputs: c.args }],
      ['payload', { payload: c.args }],
      ['payload.inputs', { payload: { inputs: c.args } }],
    ] as const) {
      const out = (await c.fn(wrapped)) as Record<string, unknown>;
      assert.equal(c.check(out), true, `${c.name} failed for ${envName} envelope: ${JSON.stringify(out)}`);
    }
  }
});

test('ZE-P1-4 (Part 2): Optional-parameter actions honor filters inside { inputs } and { payload } envelopes', async () => {
  const h = makeHardeningHarness();
  await h.service.seedPresetSite({
    presetId: 'hall-4',
    projectKey: 'OPS',
    autoWireWorkflowGate: false,
  });

  for (const wrap of [(x: Record<string, unknown>) => ({ inputs: x }), (x: Record<string, unknown>) => ({ payload: x })]) {
    const listed = await h.actions.listSitesAction(wrap({ projectKey: 'NONEXIST' }));
    assert.equal(listed.siteCount, 0);

    const simops = await h.actions.optimizeSimopsScheduleAction(wrap({ siteId: 'NONEXIST_SITE' }));
    assert.equal(simops.status, 'UNKNOWN');

    const n1 = await h.actions.analyzeN1ResilienceAction(wrap({ siteId: 'NONEXIST_SITE' }));
    assert.equal(n1.status, 'INCOMPLETE');

    const forensics = await h.actions.inspectAuditForensicsAction(wrap({ siteId: 'NONEXIST_SITE' }));
    assert.equal(forensics.chainValid, false);
  }
});

test('ZE-P1-5: All 9 site-scoped actions resolve fuzzy siteId aliases ("Hall 4", "hall-4", "OPS", "microgrid-500")', async () => {
  const h = makeHardeningHarness();
  const hall4 = await h.service.seedPresetSite({
    presetId: 'hall-4',
    projectKey: 'OPS',
    autoWireWorkflowGate: false,
  });
  await h.service.seedPresetSite({
    presetId: 'microgrid-500',
    projectKey: 'OPS',
    autoWireWorkflowGate: false,
  });
  const hall4IssueKey = hall4.createdIssueKeys[0];

  for (const fuzzy of ['Hall 4', 'hall-4', 'OPS']) {
    assert.equal((await h.actions.computeSafeIsolationAction({ siteId: fuzzy, equipmentId: 'P-201' })).status, 'OPTIMAL');
    assert.equal((await h.actions.simulateSwitchActionHandler({ siteId: fuzzy, deviceId: 'TB-1', desiredPosition: 'CLOSED' })).decision, 'BLOCKED');
    assert.equal((await h.actions.auditProposedMopSequenceAction({ siteId: fuzzy, stepsJson: 'CLOSE TB-1' })).verdict, 'BLOCKED');
    assert.equal((await h.actions.inspectGroupLockboxAction({ siteId: fuzzy, deviceId: 'TB-1' })).deviceCount, 1);
    assert.equal((await h.actions.optimizeSimopsScheduleAction({ siteId: fuzzy })).status, 'OPTIMAL');
    assert.equal((await h.actions.analyzeN1ResilienceAction({ siteId: fuzzy })).status, 'COMPLETE');
    assert.ok((await h.actions.generateSwitchingRunbookAction({ siteId: fuzzy, equipmentId: 'P-201' })).stepCount > 0);
    assert.equal((await h.actions.inspectAuditForensicsAction({ siteId: fuzzy })).chainValid, true);
    assert.equal((await h.actions.inspectAuditForensicsAction({ siteId: fuzzy, issueKey: hall4IssueKey })).chainValid, true);
    assert.equal(
      (await h.actions.stageIsolationRemediationAction({
        siteId: fuzzy,
        remediationType: 'ISOLATION_CHECKLIST',
        rationale: `Fuzzy ${fuzzy}`,
        confirmStage: true,
      })).staged,
      true,
    );
  }

  // Fuzzy alias targeting Substation 500 across previously strict actions
  assert.equal((await h.actions.analyzeN1ResilienceAction({ siteId: 'Substation 500' })).status, 'COMPLETE');
  assert.equal((await h.actions.inspectAuditForensicsAction({ siteId: 'microgrid-500' })).chainValid, true);
  assert.ok((await h.actions.generateSwitchingRunbookAction({ siteId: 'microgrid-500', equipmentId: 'MV-LINE' })).stepCount > 0);
});

test('ZE-P2-2: Redaction word-boundary lookaround preserves hyphenated tokens while masking standalone and embedded system IDs', () => {
  // Hyphenated tokens X-P-2, P-2-A, Al-1, P-201 must NEVER be corrupted
  const clean = sanitizeText(
    'Device X-P-2, panel P-2-A, tag Al-1, pump P-201, permit P-2 by Al',
    ['P-2'],
    ['Al'],
  );
  assert.equal(
    clean,
    `Device X-P-2, panel P-2-A, tag Al-1, pump P-201, permit ${REDACTED_ISSUE_LABEL} by ${REDACTED_WORKER_LABEL}`,
  );

  // maskReferences preserves hyphenated non-system IDs while masking PRM-/PL-/CLM-/C-/SN-/EV-/HO-/E3-/WORK-
  const masked = maskReferences(
    {
      safe: ['X-P-2', 'P-2-A', 'P-201', 'PRM-P-201'],
      embedded: [
        'PRM-P-2',
        'PL-P-2',
        'SN-P-2',
        'C-P-2-QA',
        'CLM-PRM-P-2-EL-TB-1-PL-u1-LB1',
        'EV-P-2-M1',
        'HO-P-2-cmd1',
        'E3-P-2-cmd2',
        'WORK-P-2',
        'permit:PRM-P-2',
        'P-2',
      ],
    },
    ['P-2'],
  );
  assert.deepEqual(masked.safe, ['X-P-2', 'P-2-A', 'P-201', 'PRM-P-201']);
  for (const val of masked.embedded) {
    assert.equal(val.includes('P-2'), false, `Embedded ID ${val} still exposed restricted key P-2`);
    assert.ok(val.includes('restricted-1'), `Embedded ID ${val} should contain restricted-1 alias`);
  }
});

test('ZE-P2-3: computeMinCut, all 11 actions, and issueContextStatusHandler propagate NEEDS_AUTHENTICATION_ERR', async () => {
  const h = makeHardeningHarness();
  const seeded = await h.service.seedPresetSite({
    presetId: 'hall-4',
    projectKey: 'OPS',
    autoWireWorkflowGate: false,
  });
  const siteId = seeded.site.snapshot.siteId;
  const issueKey = seeded.createdIssueKeys[0];
  const issueId = [...h.state.issues.keys()][0];
  const ctxHandler = createIssueContextStatusHandler(h.service);

  h.state.needsAuth = true;

  await assert.rejects(
    () => h.service.computeMinCut({ siteId, equipmentId: 'P-201' }),
    (err: unknown) => err instanceof NeedsAuthenticationError,
  );

  const actionCalls: Array<[string, () => Promise<unknown>]> = [
    ['list-sites', () => h.actions.listSitesAction({ projectKey: 'OPS' })],
    ['compute-safe-isolation', () => h.actions.computeSafeIsolationAction({ siteId, equipmentId: 'P-201' })],
    ['simulate-switch-action', () => h.actions.simulateSwitchActionHandler({ siteId, deviceId: 'TB-1', desiredPosition: 'CLOSED' })],
    ['audit-proposed-mop-sequence', () => h.actions.auditProposedMopSequenceAction({ siteId, stepsJson: 'CLOSE TB-1' })],
    ['evaluate-permit-gate', () => h.actions.evaluatePermitGateAction({ issueKey })],
    ['inspect-group-lockbox', () => h.actions.inspectGroupLockboxAction({ siteId, deviceId: 'TB-1' })],
    ['optimize-simops-schedule', () => h.actions.optimizeSimopsScheduleAction({ siteId })],
    [
      'stage-isolation-remediation',
      () =>
        h.actions.stageIsolationRemediationAction({
          siteId,
          remediationType: 'SAFE_RESTORATION',
          rationale: 'Close QB',
          confirmStage: true,
          deviceId: 'QB',
          desiredPosition: 'CLOSED',
        }),
    ],
    ['analyze-n1-resilience', () => h.actions.analyzeN1ResilienceAction({ siteId })],
    ['generate-switching-runbook', () => h.actions.generateSwitchingRunbookAction({ siteId, equipmentId: 'P-201' })],
    ['inspect-audit-forensics', () => h.actions.inspectAuditForensicsAction({ siteId })],
    ['issueContextStatusHandler', () => ctxHandler({ issueId })],
  ];

  for (const [name, fn] of actionCalls) {
    await assert.rejects(
      fn,
      (err: unknown) => err instanceof NeedsAuthenticationError,
      `${name} must rethrow NeedsAuthenticationError`,
    );
  }
});

test('Defense-in-depth: resolveIssueContextStatus fails closed identically for 403-restricted and unbound issues', async () => {
  const h = makeHardeningHarness();
  await h.service.seedPresetSite({
    presetId: 'hall-4',
    projectKey: 'OPS',
    autoWireWorkflowGate: false,
  });
  const restrictedId = [...h.state.issues.keys()][0];
  h.state.forbiddenIds.add(restrictedId);

  const ctxHandler = createIssueContextStatusHandler(h.service);
  const restrictedLozenge = await ctxHandler({ issueId: restrictedId });
  const unboundLozenge = await ctxHandler({ issueId: '999999' });
  assert.deepEqual(restrictedLozenge, unboundLozenge);
  assert.deepEqual(restrictedLozenge.status.value, { label: 'LOTO PERMIT', type: 'default' });
});
