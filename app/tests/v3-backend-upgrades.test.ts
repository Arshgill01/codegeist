import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import {
  JiraAdapter,
  RECEIPT_COMMENT_PROPERTY_KEY,
  buildPermitEvidenceAdf,
  isZeroEnergyReceiptComment,
  type JiraHttpRequest,
  type JiraHttpResponse,
} from '../src/jira/jiraAdapter';
import { SafetyCommandService } from '../src/services/safetyCommandService';
import { InMemoryKvsDriver, SafetyStore } from '../src/storage/safetyStore';
import { createResolverDefinitions } from '../src/handlers/resolver';
import { RESOLVER_METHODS } from '../src/handlers/resolverContract';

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

/**
 * Evaluates a Jira Expression using a strict Jira-Expression Date shim that intentionally
 * forbids JavaScript's `.getTime()` method (which does not exist on Jira Expressions' Date type)
 * while supporting `new Date()`, `new Date(ms)`, `.toISOString()`, and relational comparisons (`<=`).
 */
function evalJiraExpressionStrict(
  expression: string,
  issue: { properties: Record<string, unknown> },
  nowMs: number,
): unknown {
  class JiraExprDate {
    private readonly ms: number;
    constructor(value?: number | string) {
      this.ms = value === undefined ? nowMs : typeof value === 'number' ? value : Date.parse(value);
    }
    toISOString(): string {
      return new Date(this.ms).toISOString();
    }
    valueOf(): number {
      return this.ms;
    }
    getTime(): never {
      throw new TypeError('Jira Expressions Date does not implement .getTime()');
    }
  }

  // Jira Expressions allow `let a = ...; let b = ...; <finalExpr>` without explicit `return`.
  const statements = expression
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean);
  const decls: string[] = [];
  const tail: string[] = [];
  for (const line of statements) {
    if (line.startsWith('let ') && tail.length === 0) {
      decls.push(line);
    } else {
      tail.push(line);
    }
  }
  const body = `${decls.join('\n')}\nreturn (${tail.join(' ')});`;
  const fn = new Function('issue', 'Date', body);
  return fn(issue, JiraExprDate);
}

test('CP1.1 ze-proof-gate Jira Expression forbids .getTime() and evaluates all 4 gate states cleanly', () => {
  const manifest = readFileSync('manifest.yml', 'utf8');
  assert.equal(
    /\.getTime\s*\(/.test(manifest),
    false,
    'manifest.yml Jira Expressions must never call .getTime() (unsupported in Jira Expressions)',
  );

  const expr = extractZeProofGateExpression(manifest);
  assert.ok(expr.includes('new Date(gate.validUntilMs) <= new Date()'));

  const nowMs = Date.parse('2026-12-19T12:00:00.000Z');

  // 1. Unbound Jira issue (no com.zeroenergy.permit property) -> allowed
  assert.equal(evalJiraExpressionStrict(expr, { properties: {} }, nowMs), true);

  // 2. Bound DRAFT permit -> blocked with reason
  const draftResult = evalJiraExpressionStrict(
    expr,
    {
      properties: {
        'com.zeroenergy.permit': {
          gate: {
            workActiveAllowed: false,
            reason: 'Residual A4 still pressurized at 185.0 PSI',
            validUntilMs: null,
          },
        },
      },
    },
    nowMs,
  );
  assert.equal(draftResult, 'ZeroEnergy BLOCK: Residual A4 still pressurized at 185.0 PSI');

  // 3. Bound ZERO_ENERGY_VERIFIED permit (unexpired) -> allowed (previously crashed on .getTime()!)
  const verifiedUnexpired = evalJiraExpressionStrict(
    expr,
    {
      properties: {
        'com.zeroenergy.permit': {
          gate: {
            workActiveAllowed: true,
            reason: 'Verified zero energy',
            validUntilMs: nowMs + 15 * 60 * 1000,
          },
        },
      },
    },
    nowMs,
  );
  assert.equal(verifiedUnexpired, true);

  // 4. Bound ZERO_ENERGY_VERIFIED permit (expired) -> blocked with ISO timestamp
  const expiredAtMs = nowMs - 60 * 1000;
  const verifiedExpired = evalJiraExpressionStrict(
    expr,
    {
      properties: {
        'com.zeroenergy.permit': {
          gate: {
            workActiveAllowed: true,
            reason: 'Verified zero energy',
            validUntilMs: expiredAtMs,
          },
        },
      },
    },
    nowMs,
  );
  assert.equal(
    verifiedExpired,
    `ZeroEnergy BLOCK: zero-energy evidence expired at ${new Date(expiredAtMs).toISOString()} - re-verify meters before WORK_ACTIVE.`,
  );

  // 5. Bound issue missing projected gate object -> fail closed
  const missingGate = evalJiraExpressionStrict(
    expr,
    { properties: { 'com.zeroenergy.permit': { permitState: 'DRAFT' } } },
    nowMs,
  );
  assert.match(String(missingGate), /^ZeroEnergy BLOCK: permit gate not yet projected/);
});

interface MockWorkflowConfig {
  mode: 'UNWIRED_ADMIN' | 'ALREADY_WIRED' | 'NON_ADMIN_403' | 'UPDATE_409';
}

function makeWorkflowAwareFakeJira(config: MockWorkflowConfig) {
  let seq = 100;
  let workflowUpdateCount = 0;
  let lastUpdatedWorkflowBody: unknown;
  const issuesById = new Map<
    string,
    {
      id: string;
      key: string;
      summary: string;
      properties: Record<string, unknown>;
      comments: Array<{ id: string; body: unknown; properties: Array<{ key: string; value: unknown }> }>;
      subtasks: unknown[];
      issuelinks: unknown[];
    }
  >();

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
      return jsonResp(200, { accountId: 'acc-admin-1', displayName: 'Facility Admin' });
    }
    if (method === 'GET' && path.startsWith('/rest/api/3/project/search')) {
      return jsonResp(200, {
        values: [{ id: '10001', key: 'OPS', name: 'Operations', style: 'classic' }],
      });
    }
    if (method === 'GET' && path === '/rest/api/3/project/OPS') {
      return jsonResp(200, { id: '10001', key: 'OPS', name: 'Operations', style: 'classic' });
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
    if (method === 'GET' && path === '/rest/api/3/issue/createmeta/OPS/issuetypes') {
      return jsonResp(200, { issueTypes: [{ id: '10001', name: 'Task', subtask: false }] });
    }
    if (method === 'GET' && path === '/rest/api/3/issue/createmeta/OPS/issuetypes/10001') {
      return jsonResp(200, {
        fields: [
          { fieldId: 'summary', required: true },
          { fieldId: 'duedate', required: false },
        ],
      });
    }

    if (method === 'POST' && path === '/rest/api/3/workflows') {
      if (config.mode === 'NON_ADMIN_403') {
        return jsonResp(403, { errorMessages: ['Jira Administrator permission required'] });
      }
      const existingValidators =
        config.mode === 'ALREADY_WIRED'
          ? [
              {
                ruleKey: 'forge:expression-validator',
                parameters: {
                  appKey: 'ari:cloud:ecosystem::extension/3cb16b03-18e1-4c7d-b278-2c47a0098622/env-prod/static/ze-proof-gate',
                },
              },
            ]
          : [];
      return jsonResp(200, {
        statuses: [
          { id: '1', statusReference: 'st-todo', name: 'To Do', statusCategory: 'TODO' },
          { id: '3', statusReference: 'st-ip', name: 'In Progress', statusCategory: 'IN_PROGRESS' },
          { id: '5', statusReference: 'st-done', name: 'Done', statusCategory: 'DONE' },
        ],
        workflows: [
          {
            id: 'wf-ops-1',
            name: 'OPS LOTO Workflow',
            version: { id: 'v1', versionNumber: 1 },
            statuses: [
              { statusReference: 'st-todo' },
              { statusReference: 'st-ip' },
              { statusReference: 'st-done' },
            ],
            transitions: [
              { id: '1', name: 'Create', type: 'INITIAL', toStatusReference: 'st-todo', validators: [] },
              {
                id: '11',
                name: 'Start Work',
                type: 'DIRECTED',
                toStatusReference: 'st-ip',
                validators: existingValidators,
              },
              { id: '21', name: 'Complete', type: 'DIRECTED', toStatusReference: 'st-done', validators: [] },
            ],
          },
        ],
      });
    }

    if (method === 'GET' && path.startsWith('/rest/api/3/workflows/capabilities')) {
      return jsonResp(200, {
        forgeRules: [
          {
            id: 'ari:cloud:ecosystem::extension/3cb16b03-18e1-4c7d-b278-2c47a0098622/env-prod/static/ze-proof-gate',
            ruleKey: 'forge:expression-validator',
            name: 'ZeroEnergy Zero-Energy Proof Gate',
            parameters: {
              appKey: 'ari:cloud:ecosystem::extension/3cb16b03-18e1-4c7d-b278-2c47a0098622/env-prod/static/ze-proof-gate',
            },
          },
        ],
      });
    }

    if (method === 'POST' && path === '/rest/api/3/workflows/update') {
      workflowUpdateCount += 1;
      lastUpdatedWorkflowBody = JSON.parse(req.body ?? '{}');
      if (config.mode === 'UPDATE_409') {
        return jsonResp(409, { errorMessages: ['Workflow locked by scheme'] });
      }
      return jsonResp(200, { workflows: [{ id: 'wf-ops-1' }] });
    }

    if (method === 'POST' && path === '/rest/api/3/issue') {
      seq += 1;
      const body = JSON.parse(req.body ?? '{}') as {
        fields?: { summary?: string };
        properties?: Array<{ key: string; value: unknown }>;
      };
      const id = String(20000 + seq);
      const key = `OPS-${seq}`;
      const properties: Record<string, unknown> = {};
      for (const p of body.properties ?? []) properties[p.key] = p.value;
      issuesById.set(id, { id, key, summary: body.fields?.summary ?? key, properties, comments: [], subtasks: [], issuelinks: [] });
      return jsonResp(201, { id, key });
    }

    if (method === 'POST' && path === '/rest/api/3/issue/bulkfetch') {
      const body = JSON.parse(req.body ?? '{}') as { issueIdsOrKeys?: string[] };
      const issues = (body.issueIdsOrKeys ?? [])
        .map((ref) => issuesById.get(ref) ?? [...issuesById.values()].find((i) => i.key === ref))
        .filter((x): x is NonNullable<typeof x> => Boolean(x))
        .map((i) => ({
          id: i.id,
          key: i.key,
          fields: {
            summary: i.summary,
            status: { name: 'To Do', statusCategory: { key: 'new' } },
            duedate: null,
            subtasks: i.subtasks,
            issuelinks: i.issuelinks,
            comment: { total: i.comments.length },
          },
        }));
      return jsonResp(200, { issues, issueErrors: [] });
    }

    const commentMatch = path.match(/^\/rest\/api\/3\/issue\/([^/]+)\/comment(?:\?.*)?$/);
    if (commentMatch) {
      const issue = issuesById.get(commentMatch[1]) ?? [...issuesById.values()].find((i) => i.key === commentMatch[1]);
      if (!issue) return jsonResp(404, {});
      if (method === 'POST') {
        const body = JSON.parse(req.body ?? '{}') as {
          body: unknown;
          properties?: Array<{ key: string; value: unknown }>;
        };
        const cid = String(issue.comments.length + 1);
        issue.comments.push({ id: cid, body: body.body, properties: body.properties ?? [] });
        return jsonResp(201, { id: cid });
      }
      if (method === 'GET') {
        return jsonResp(200, { total: issue.comments.length, comments: issue.comments });
      }
    }

    const propMatch = path.match(/^\/rest\/api\/3\/issue\/([^/]+)\/properties\/(.+)$/);
    if (propMatch) {
      const issue = issuesById.get(propMatch[1]) ?? [...issuesById.values()].find((i) => i.key === propMatch[1]);
      if (!issue) return jsonResp(404, {});
      if (method === 'GET') {
        if (!(propMatch[2] in issue.properties)) return jsonResp(404, {});
        return jsonResp(200, { key: propMatch[2], value: issue.properties[propMatch[2]] });
      }
      if (method === 'PUT') {
        issue.properties[propMatch[2]] = JSON.parse(req.body ?? 'null');
        return jsonResp(200, {});
      }
      if (method === 'DELETE') {
        delete issue.properties[propMatch[2]];
        return jsonResp(204, {});
      }
    }

    const issueMatch = path.match(/^\/rest\/api\/3\/issue\/([^/?]+)$/);
    if (issueMatch && method === 'DELETE') {
      issuesById.delete(issueMatch[1]);
      return jsonResp(204, {});
    }

    return jsonResp(404, { message: `Unhandled ${method} ${path}` });
  };

  return {
    jira: new JiraAdapter(driver),
    issuesById,
    getWorkflowUpdateCount: () => workflowUpdateCount,
    getLastUpdatedWorkflowBody: () => lastUpdatedWorkflowBody,
  };
}

test('CP1.2 seedPresetSite auto-wires ze-proof-gate for Jira Admins, detects EXISTING, and falls back non-fatally for non-admins', async () => {
  // 1. Admin on unwired workflow -> AUTO_WIRED and persisted in SiteSnapshot
  const adminMock = makeWorkflowAwareFakeJira({ mode: 'UNWIRED_ADMIN' });
  const adminStore = new SafetyStore(new InMemoryKvsDriver());
  const adminService = new SafetyCommandService({ jira: adminMock.jira, store: adminStore });
  const adminRes = await adminService.seedPresetSite({ presetId: 'hall-4', projectKey: 'OPS' });

  assert.equal(adminRes.workflowGateStatus?.attached, true);
  assert.equal(adminRes.workflowGateStatus?.mode, 'AUTO_WIRED');
  assert.equal(adminRes.workflowGateStatus?.workflowName, 'OPS LOTO Workflow');
  assert.deepEqual(adminRes.workflowGateStatus?.transitionNames, ['Start Work']);
  assert.equal(adminMock.getWorkflowUpdateCount(), 1);
  assert.deepEqual(adminRes.site.snapshot.workflowGateStatus, adminRes.workflowGateStatus);

  // Verify snapshot reload preserves workflowGateStatus
  const reloaded = await adminStore.loadSiteSnapshot(adminRes.site.snapshot.siteId);
  assert.deepEqual(reloaded?.snapshot.workflowGateStatus, adminRes.workflowGateStatus);

  // Verify the validator was attached ONLY onto the In Progress transition ("Start Work"), not Create/Complete
  const updateBody = adminMock.getLastUpdatedWorkflowBody() as {
    workflows: Array<{ transitions: Array<{ name: string; validators: Array<{ ruleKey: string; parameters?: Record<string, string> }> }> }>;
  };
  const transitions = updateBody.workflows[0].transitions;
  assert.equal(transitions.find((t) => t.name === 'Create')!.validators.length, 0);
  assert.equal(transitions.find((t) => t.name === 'Complete')!.validators.length, 0);
  const startWorkValidators = transitions.find((t) => t.name === 'Start Work')!.validators;
  assert.equal(startWorkValidators.length, 1);
  assert.equal(startWorkValidators[0].ruleKey, 'forge:expression-validator');
  assert.ok(startWorkValidators[0].parameters?.appKey?.includes('ze-proof-gate'));

  // 2. Already-wired workflow -> EXISTING (zero unnecessary updates)
  const existingMock = makeWorkflowAwareFakeJira({ mode: 'ALREADY_WIRED' });
  const existingService = new SafetyCommandService({
    jira: existingMock.jira,
    store: new SafetyStore(new InMemoryKvsDriver()),
  });
  const existingRes = await existingService.seedPresetSite({ presetId: 'hall-4', projectKey: 'OPS' });
  assert.equal(existingRes.workflowGateStatus?.attached, true);
  assert.equal(existingRes.workflowGateStatus?.mode, 'EXISTING');
  assert.equal(existingMock.getWorkflowUpdateCount(), 0);

  // 3. Non-admin 403 -> clean non-fatal FALLBACK_DRIFT_ONLY
  const nonAdminMock = makeWorkflowAwareFakeJira({ mode: 'NON_ADMIN_403' });
  const nonAdminService = new SafetyCommandService({
    jira: nonAdminMock.jira,
    store: new SafetyStore(new InMemoryKvsDriver()),
  });
  const nonAdminRes = await nonAdminService.seedPresetSite({ presetId: 'hall-4', projectKey: 'OPS' });
  assert.equal(nonAdminRes.createdIssueKeys.length, 4);
  assert.equal(nonAdminRes.workflowGateStatus?.attached, false);
  assert.equal(nonAdminRes.workflowGateStatus?.mode, 'FALLBACK_DRIFT_ONLY');
  assert.match(nonAdminRes.workflowGateStatus?.detail ?? '', /DRIFT_DETECTED/);

  // 4. Explicit opt-out via resolver autoWireWorkflowGate: false -> skips workflow endpoints completely
  const optOutMock = makeWorkflowAwareFakeJira({ mode: 'UNWIRED_ADMIN' });
  const optOutService = new SafetyCommandService({
    jira: optOutMock.jira,
    store: new SafetyStore(new InMemoryKvsDriver()),
  });
  const resolver = createResolverDefinitions(optOutService) as unknown as (
    req: unknown,
  ) => Promise<{ ok: boolean; data?: { workflowGateStatus?: { mode: string } } }>;
  const optOutResp = await resolver({
    call: {
      functionKey: RESOLVER_METHODS.seedPresetSite,
      payload: { presetId: 'hall-4', projectKey: 'OPS', autoWireWorkflowGate: false },
    },
    context: {},
  });
  assert.equal(optOutResp.ok, true);
  assert.equal(optOutResp.data?.workflowGateStatus?.mode, 'FALLBACK_DRIFT_ONLY');
  assert.equal(optOutMock.getWorkflowUpdateCount(), 0);
});

test('CP1.3 Reset Demo Site cleanly deletes [ZeroEnergy Example] tickets containing only ZeroEnergy ADF receipts while preserving human-commented tickets', async () => {
  const sampleReceipt = {
    receiptId: 'rec-test-1',
    siteId: 'hall-4-ops-test',
    milestone: 'ZERO_ENERGY_VERIFIED' as const,
    issueKey: 'OPS-102',
    permitId: 'DC-102',
    targetNodeId: 'P-201',
    effectiveState: 'ZERO_ENERGY_VERIFIED' as const,
    lockCount: 3,
    zeroEnergyVerified: true,
    actorAccountId: 'acc-admin-1',
    actorDisplayName: 'Facility Admin',
    occurredAt: '2026-12-19T12:00:00.000Z',
    isolatorIds: ['VS', 'VR'],
    evidence: [],
    proofDigest: 'sha256-proof-test',
    eventSequence: 2,
    eventHash: 'abc123',
    previousHash: '000000',
    snapshotRevision: 2,
    topologyHash: 'top-1',
    notes: [],
  };

  assert.equal(
    isZeroEnergyReceiptComment({
      id: '1',
      body: { type: 'doc', version: 1, content: [] },
      properties: [{ key: RECEIPT_COMMENT_PROPERTY_KEY, value: { receiptId: 'rec-test-1', milestone: 'ZERO_ENERGY_VERIFIED' } }],
    }),
    true,
  );
  assert.equal(
    isZeroEnergyReceiptComment({
      id: '2',
      body: buildPermitEvidenceAdf(sampleReceipt),
      properties: [],
    }),
    true,
  );
  assert.equal(
    isZeroEnergyReceiptComment({
      id: '3',
      body: { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Wait for night shift electrician.' }] }] },
      properties: [],
    }),
    false,
  );

  // Full cleanup flow: 4 seeded example issues:
  // - issue 0: 0 comments -> deleted
  // - issue 1: 1 ZeroEnergy receipt (with property) -> deleted
  // - issue 2: 1 ZeroEnergy receipt (ADF heading+footer without property) -> deleted
  // - issue 3: 1 ZeroEnergy receipt + 1 human comment -> PRESERVED & UNBOUND!
  const mock = makeWorkflowAwareFakeJira({ mode: 'NON_ADMIN_403' });
  const store = new SafetyStore(new InMemoryKvsDriver());
  const service = new SafetyCommandService({ jira: mock.jira, store });
  const seeded = await service.seedPresetSite({ presetId: 'hall-4', projectKey: 'OPS' });
  const siteId = seeded.site.snapshot.siteId;

  const issues = [...mock.issuesById.values()];
  assert.equal(issues.length, 4);

  // Post a real ZeroEnergy receipt comment on issue 1
  await mock.jira.postPermitEvidenceComment(issues[1].id, sampleReceipt);
  // Add an ADF-only ZeroEnergy receipt comment (no property) on issue 2
  issues[2].comments.push({ id: '99', body: buildPermitEvidenceAdf(sampleReceipt), properties: [] });
  // Add a ZeroEnergy receipt + a human comment on issue 3
  await mock.jira.postPermitEvidenceComment(issues[3].id, sampleReceipt);
  issues[3].comments.push({
    id: '100',
    body: {
      type: 'doc',
      version: 1,
      content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Human operator note: keep ticket for shift review.' }] }],
    },
    properties: [],
  });

  const cleanup = await service.cleanupExampleSite({ siteId });
  assert.equal(cleanup.deletedIssueKeys.length, 3, 'Receipt-only example tickets must be deleted cleanly');
  assert.equal(cleanup.unboundIssueKeys.length, 1, 'Human-commented ticket must be preserved & unbound');
  assert.equal(cleanup.unboundIssueKeys[0], issues[3].key);
  assert.equal(cleanup.skippedIssueKeys.length, 0);
  assert.equal(mock.issuesById.size, 1);
  assert.ok(mock.issuesById.has(issues[3].id));
  assert.equal(issues[3].properties['com.zeroenergy.permit'], undefined);
  assert.equal(await store.getSiteHead(siteId), undefined);
});
