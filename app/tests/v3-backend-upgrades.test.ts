import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { createSafetyActionHandlers, parseProposedMopSteps } from '../src/actions/safetyActions';
import * as ForgeEntry from '../src/index';
import {
  HALL4_DC102_VENDOR_MOP_PROSE,
  buildHall4Fixture,
  buildProcess200Fixture,
} from '../src/domain/zeroenergy/fixtures';
import { buildMicrogrid500Fixture } from '../src/domain/zeroenergy/microgridFixture';
import { computeMinimumIsolation } from '../src/domain/zeroenergy/isolation';
import { evaluateResidualDecay } from '../src/domain/zeroenergy/decay';
import { analyzeN1Resilience } from '../src/domain/zeroenergy/resilience';
import { simulateSwitchAction } from '../src/domain/zeroenergy/switching';
import {
  MAX_IMPORT_NODES,
  MAX_IMPORT_SWITCHES,
  parseTopologyJson,
} from '../src/domain/zeroenergy/topology';
import type { Topology } from '../src/domain/zeroenergy/types';
import {
  JiraAdapter,
  RECEIPT_COMMENT_PROPERTY_KEY,
  buildPermitEvidenceAdf,
  isZeroEnergyReceiptComment,
  type JiraHttpRequest,
  type JiraHttpResponse,
} from '../src/jira/jiraAdapter';
import {
  REDACTED_ISSUE_LABEL,
  REDACTED_WORKER_LABEL,
  redactDeviceLockSummaryForUser,
  redactSiteViewForUser,
  sanitizeText,
} from '../src/services/redactionService';
import { SafetyCommandError, SafetyCommandService } from '../src/services/safetyCommandService';
import { MAX_TRACKED_COMMANDS, SafetyStore } from '../src/storage/safetyStore';
import { InMemoryKvsDriver } from './helpers/inMemoryKvsDriver';
import { createResolverDefinitions } from '../src/handlers/resolver';
import { LIFECYCLE_RESOLVER_METHODS, RESOLVER_METHODS } from '../src/handlers/resolverContract';
import { createIssueUpdatedTriggerHandler } from '../src/handlers/issueTrigger';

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
 * forbids JavaScript's `.getTime()` and `.toISOString()` methods (neither exists on Jira
 * Expressions' Date type) while supporting `new Date()`, `new Date(ms)`, and relational comparisons (`<=`).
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
    toISOString(): never {
      throw new TypeError('Jira Expressions Date does not implement .toISOString()');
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

test('CP1.1 ze-proof-gate Jira Expression forbids .getTime()/.toISOString() and evaluates all gate states cleanly', () => {
  const manifest = readFileSync('manifest.yml', 'utf8');
  assert.equal(
    /\.getTime\s*\(/.test(manifest),
    false,
    'manifest.yml Jira Expressions must never call .getTime() (unsupported in Jira Expressions)',
  );
  assert.equal(
    /\.toISOString\s*\(/.test(manifest),
    false,
    'manifest.yml Jira Expressions must never call .toISOString() (unsupported in Jira Expressions)',
  );

  const expr = extractZeProofGateExpression(manifest);
  assert.ok(expr.includes('new Date(gate.validUntilMs) <= new Date()'));
  assert.ok(expr.includes("(gate.validUntilIso || 'expired')"));
  assert.ok(expr.includes("(gate.reason || 'open ZeroEnergy Studio')"));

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
            validUntilIso: null,
          },
        },
      },
    },
    nowMs,
  );
  assert.equal(draftResult, 'ZeroEnergy BLOCK: Residual A4 still pressurized at 185.0 PSI');

  // 2b. Bound permit with null reason -> never interpolates "null"
  const nullReasonResult = evalJiraExpressionStrict(
    expr,
    {
      properties: {
        'com.zeroenergy.permit': {
          gate: {
            workActiveAllowed: false,
            reason: null,
            validUntilMs: null,
            validUntilIso: null,
          },
        },
      },
    },
    nowMs,
  );
  assert.equal(nullReasonResult, 'ZeroEnergy BLOCK: open ZeroEnergy Studio');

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
            validUntilIso: new Date(nowMs + 15 * 60 * 1000).toISOString(),
          },
        },
      },
    },
    nowMs,
  );
  assert.equal(verifiedUnexpired, true);

  // 4. Bound ZERO_ENERGY_VERIFIED permit (expired) -> blocked with projected validUntilIso (no .toISOString() call!)
  const expiredAtMs = nowMs - 60 * 1000;
  const expiredAtIso = new Date(expiredAtMs).toISOString();
  const verifiedExpired = evalJiraExpressionStrict(
    expr,
    {
      properties: {
        'com.zeroenergy.permit': {
          gate: {
            workActiveAllowed: true,
            reason: 'Verified zero energy',
            validUntilMs: expiredAtMs,
            validUntilIso: expiredAtIso,
          },
        },
      },
    },
    nowMs,
  );
  assert.equal(
    verifiedExpired,
    `ZeroEnergy BLOCK: zero-energy evidence expired at ${expiredAtIso} - re-verify meters before WORK_ACTIVE.`,
  );

  // 4b. Bound expired permit without validUntilIso (legacy projected property) -> falls back to 'expired' cleanly
  const verifiedExpiredLegacy = evalJiraExpressionStrict(
    expr,
    {
      properties: {
        'com.zeroenergy.permit': {
          gate: {
            workActiveAllowed: true,
            reason: 'Verified zero energy',
            validUntilMs: expiredAtMs,
            validUntilIso: null,
          },
        },
      },
    },
    nowMs,
  );
  assert.equal(
    verifiedExpiredLegacy,
    'ZeroEnergy BLOCK: zero-energy evidence expired at expired - re-verify meters before WORK_ACTIVE.',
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
              { id: '21', name: 'Complete', type: 'DIRECTED', toStatusReference: 'st-done', validators: existingValidators },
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

  // Regression for live Forge KVS Replay -> NOW bug: seed frames #1-#4 create ze-command
  // entries without ze-outbox records; listOutboxRecords & getSiteState(includeOutbox:true)
  // must tolerate missing outbox entities instead of throwing on batchGet failedKeys.
  const outboxRecords = await adminStore.listOutboxRecords(adminRes.site.snapshot.siteId, 50);
  assert.deepEqual(outboxRecords, []);
  const liveAfterReplay = await adminService.getSiteState({
    siteId: adminRes.site.snapshot.siteId,
    includeOutbox: true,
  });
  assert.equal(liveAfterReplay.snapshot.revision, 4);
  assert.equal(adminRes.workflowGateStatus?.workflowName, 'OPS LOTO Workflow');
  assert.deepEqual(adminRes.workflowGateStatus?.transitionNames, ['Start Work', 'Complete']);
  assert.equal(adminMock.getWorkflowUpdateCount(), 1);
  assert.deepEqual(adminRes.site.snapshot.workflowGateStatus, adminRes.workflowGateStatus);

  // Verify snapshot reload preserves workflowGateStatus
  const reloaded = await adminStore.loadSiteSnapshot(adminRes.site.snapshot.siteId);
  assert.deepEqual(reloaded?.snapshot.workflowGateStatus, adminRes.workflowGateStatus);

  // Verify the validator was attached onto In Progress ("Start Work") and Done ("Complete"), NOT Create,
  // using exact Jira Cloud v3 OpenAPI forge:expression-validator parameters (`key`, `config`, `id`, `disabled`, `tag`).
  const updateBody = adminMock.getLastUpdatedWorkflowBody() as {
    workflows: Array<Record<string, unknown> & { transitions: Array<{ name: string; validators: Array<{ ruleKey: string; parameters?: Record<string, string> }> }> }>;
  };
  assert.equal('name' in updateBody.workflows[0], false, 'Read-only workflow.name must be stripped');
  assert.equal('isEditable' in updateBody.workflows[0], false, 'Read-only workflow.isEditable must be stripped');
  const transitions = updateBody.workflows[0].transitions;
  assert.equal(transitions.find((t) => t.name === 'Create')!.validators.length, 0);
  for (const gatedName of ['Start Work', 'Complete']) {
    const gatedValidators = transitions.find((t) => t.name === gatedName)!.validators;
    assert.equal(gatedValidators.length, 1);
    assert.equal(gatedValidators[0].ruleKey, 'forge:expression-validator');
    assert.ok(gatedValidators[0].parameters?.key?.includes('ze-proof-gate'));
    assert.equal(gatedValidators[0].parameters?.config, '{}');
    assert.equal(gatedValidators[0].parameters?.disabled, 'false');
    assert.equal(gatedValidators[0].parameters?.tag, '');
    assert.ok((gatedValidators[0].parameters?.id ?? '').length >= 10);
  }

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

// =============================================================================
// Checkpoint 2 Tests — Bootstrap Storm, 4-Frame Replay, Substation 500, Hardening
// =============================================================================

test('CP2.1 getBootstrap skips project discovery when sites exist, avoids double-loading activeSite, and exposes lazy listCompatibleProjects RPC', async () => {
  const discoveryPaths: string[] = [];
  const base = makeWorkflowAwareFakeJira({ mode: 'NON_ADMIN_403' });
  const origRequest = base.jira['driver'];
  const trackingJira = new JiraAdapter(async (req) => {
    if (
      req.path.startsWith('/rest/api/3/project/search') ||
      req.path.startsWith('/rest/api/3/mypermissions') ||
      req.path.startsWith('/rest/api/3/issue/createmeta')
    ) {
      discoveryPaths.push(req.path);
    }
    return origRequest(req);
  });

  const kvs = new InMemoryKvsDriver();
  const store = new SafetyStore(kvs);
  let loadCount = 0;
  const origLoad = store.loadSiteSnapshot.bind(store);
  store.loadSiteSnapshot = async (sid) => {
    loadCount += 1;
    return origLoad(sid);
  };

  const service = new SafetyCommandService({ jira: trackingJira, store });

  // 1. With 0 sites, getBootstrap auto-discovers projects for 1-click onboarding
  const emptyBoot = await service.getBootstrap({});
  assert.equal(emptyBoot.sites.length, 0);
  assert.equal(emptyBoot.compatibleProjects.length, 1);
  assert.ok(discoveryPaths.length >= 3);

  // Seed 2 sites (Hall 4 + Substation 500)
  const s1 = await service.seedPresetSite({ presetId: 'hall-4', projectKey: 'OPS', issueTypeId: '10001' });
  await service.seedPresetSite({ presetId: 'microgrid-500', projectKey: 'OPS', issueTypeId: '10001' });

  // 2. With sites present, default getBootstrap performs ZERO project discovery calls and loads each site ONCE (no activeSite reload!)
  discoveryPaths.length = 0;
  loadCount = 0;
  const fastBoot = await service.getBootstrap({ siteId: s1.site.snapshot.siteId });
  assert.equal(discoveryPaths.length, 0, 'getBootstrap must NOT run discoverCompatibleProjects when sites exist');
  assert.equal(fastBoot.compatibleProjects.length, 0);
  assert.equal(fastBoot.sites.length, 2);
  assert.equal(fastBoot.activeSite?.snapshot.siteId, s1.site.snapshot.siteId);
  assert.equal(loadCount, 2, 'getBootstrap must load each of the 2 sites exactly once (no duplicate activeSite reload)');

  // 3. Explicit includeProjects: true or lazy listCompatibleProjects RPC fetches projects on demand
  const resolver = createResolverDefinitions(service) as unknown as (
    req: unknown,
  ) => Promise<{ ok: boolean; data?: { compatibleProjects: unknown[] } }>;
  const lazyRes = await resolver({
    call: { functionKey: LIFECYCLE_RESOLVER_METHODS.listCompatibleProjects, payload: {} },
    context: {},
  });
  assert.equal(lazyRes.ok, true);
  assert.equal(lazyRes.data?.compatibleProjects.length, 1);
  assert.ok(discoveryPaths.length >= 3);
});

test('CP2.2 Hall 4 seeds 4 realistic SHA-256 hash-chained replay frames (#1-#4) animating baseline -> locks -> padlocks -> verified', async () => {
  const mock = makeWorkflowAwareFakeJira({ mode: 'NON_ADMIN_403' });
  const store = new SafetyStore(new InMemoryKvsDriver());
  const service = new SafetyCommandService({ jira: mock.jira, store });

  const seeded = await service.seedPresetSite({ presetId: 'hall-4', projectKey: 'OPS' });
  const siteId = seeded.site.snapshot.siteId;

  assert.equal(seeded.site.eventCount, 4);
  const ledger = await service.getAuditLedger({ siteId });
  assert.equal(ledger.events.length, 4);
  assert.equal(ledger.verification.valid, true);

  const [f1, f2, f3, f4] = await Promise.all([
    service.getReplayFrame({ siteId, sequence: 1 }),
    service.getReplayFrame({ siteId, sequence: 2 }),
    service.getReplayFrame({ siteId, sequence: 3 }),
    service.getReplayFrame({ siteId, sequence: 4 }),
  ]);

  // Frame #1: baseline energized, 0 locks, all permits DRAFT
  assert.equal(f1.snapshot.observations.QA.position, 'CLOSED');
  assert.equal(f1.snapshot.observations.VS.position, 'OPEN');
  assert.equal(Object.keys(f1.snapshot.equipmentLocks).length, 0);
  assert.equal(Object.keys(f1.snapshot.personalLocks).length, 0);
  assert.equal(f1.snapshot.permits['DC-101'].phase, 'DRAFT');

  // Frame #2: QA, TB-1, VS, VR locked open/closed in BOX-1
  assert.equal(f2.snapshot.observations.QA.position, 'LOCKED_OPEN');
  assert.equal(f2.snapshot.observations.VS.position, 'LOCKED_CLOSED');
  assert.equal(Object.keys(f2.snapshot.equipmentLocks).length, 4);
  assert.equal(Object.keys(f2.snapshot.personalLocks).length, 0);

  // Frame #3: Crew A/B/C personal padlocks affixed -> DC-101/102/103 ISOLATION_LOCKED, no meters yet
  assert.equal(Object.keys(f3.snapshot.personalLocks).length, 3);
  assert.equal(f3.snapshot.permits['DC-101'].phase, 'ISOLATION_LOCKED');
  assert.equal(f3.snapshot.permits['DC-103'].phase, 'ISOLATION_LOCKED');
  assert.equal(f3.snapshot.meters.MA.length, 0);

  // Frame #4: MA/MD 0.0 V verified -> DC-101 & DC-103 WORK_ACTIVE; A4 185.0 PSI trapped on DC-102
  assert.equal(f4.snapshot.permits['DC-101'].phase, 'WORK_ACTIVE');
  assert.equal(f4.snapshot.permits['DC-103'].phase, 'WORK_ACTIVE');
  assert.equal(f4.snapshot.permits['DC-102'].phase, 'ISOLATION_LOCKED');
  assert.equal(f4.snapshot.residuals.A4.energizedLatch, true);
  assert.equal(f4.snapshot.meters.MA.length, 1);
});

test('CP2.3 Substation 500 cites OSHA 29 CFR 1910.269 with DS-13K LOCKED_OPEN + defense-in-depth, and demo placards are clearly annotated', () => {
  const nowIso = '2026-12-19T12:00:00.000Z';
  const mg = buildMicrogrid500Fixture({
    siteId: 'mg-test',
    projectKey: 'MG',
    currentUser: { accountId: 'acc-1', displayName: 'Ops Lead' },
    nowIso,
  });
  assert.match(mg.topology.name, /OSHA 29 CFR 1910\.269/);
  assert.match(mg.permits['MG-301'].summary, /1910\.269/);
  assert.equal(mg.observations['DS-13K'].position, 'LOCKED_OPEN');
  assert.ok(mg.equipmentLocks['EL-DS-13K'], 'DS-13K must have an active equipment lock on MG-301');
  assert.ok(
    mg.permits['MG-301'].isolationRequirements.some((r) => r.deviceId === 'DS-13K'),
    'MG-301 must require visible air disconnect DS-13K',
  );

  const resilience = analyzeN1Resilience(mg, { nowIso });
  assert.ok(resilience.defenseInDepthDeviceIds.includes('DS-13K'));
  assert.ok(resilience.defenseInDepthDeviceIds.includes('CB-13K'));

  const hall = buildHall4Fixture({
    siteId: 'h4-test',
    projectKey: 'OPS',
    currentUser: { accountId: 'acc-1', displayName: 'Ops Lead' },
    nowIso,
  });
  const a4 = hall.topology.residuals.find((r) => r.id === 'A4')!;
  const decay = evaluateResidualDecay(a4, nowIso, Date.parse(nowIso) + 2000, 1);
  assert.match(decay.explanation, /configurable demo placard/i);
});

test('CP2.4 Word-boundary redaction avoids substring corruption (P-2 vs P-201, Al vs ALLOW), fixes shared PersonalLock over-redaction, and scrubs restricted jiraIssueId/scope', () => {
  // 1. Word-boundary sanitization never corrupts equipment IDs or status words
  assert.equal(sanitizeText('Pump P-201 permit P-2 ALLOW by Al', ['P-2'], ['Al']),
    `Pump P-201 permit ${REDACTED_ISSUE_LABEL} ALLOW by ${REDACTED_WORKER_LABEL}`);

  // 2. Shared PersonalLock across visible DC-102 + restricted DC-999 keeps holder visible on DC-102 while scrubbing DC-999
  const nowIso = '2026-12-19T12:00:00.000Z';
  const snap = buildHall4Fixture({
    siteId: 'hall-redact',
    projectKey: 'OPS',
    currentUser: { accountId: 'acc-al', displayName: 'Al' },
    nowIso,
  });
  snap.permits['DC-102'].issueKey = 'OPS-102';
  snap.permits['DC-102'].jiraIssueId = '99102';
  snap.permits['DC-103'].issueKey = 'P-2';
  snap.permits['DC-103'].jiraIssueId = '99103';
  // Share PL-DC-102 (held by 'Al') onto restricted permit DC-103 as well
  snap.claims['C-SHARED-TEST'] = {
    id: 'C-SHARED-TEST',
    permitId: 'DC-103',
    equipmentLockId: 'EL-TB-1',
    personalLockId: 'PL-DC-102',
    workerAccountId: 'acc-al',
  };

  const liveJiraIssues = {
    [snap.permits['DC-101'].jiraIssueId]: { issueId: snap.permits['DC-101'].jiraIssueId, issueKey: 'DC-101', summary: 'Bus A', statusName: 'To Do', statusCategoryKey: 'new', accessible: true },
    '99102': { issueId: '99102', issueKey: 'OPS-102', summary: 'Pump P-201', statusName: 'To Do', statusCategoryKey: 'new', accessible: true },
    '99103': { issueId: '99103', issueKey: 'P-2', summary: 'Secret Permit', statusName: 'Restricted', statusCategoryKey: 'undefined', accessible: false, errorCode: 'FORBIDDEN' as const },
    [snap.permits['DC-104'].jiraIssueId]: { issueId: snap.permits['DC-104'].jiraIssueId, issueKey: 'DC-104', summary: 'Hot work', statusName: 'To Do', statusCategoryKey: 'new', accessible: true },
  };

  const rawView = {
    snapshot: snap,
    observedReachability: { mode: 'OBSERVED' as const, status: 'COMPLETE' as const, energizedPorts: [], energizedNodeIds: [], energizedEdgeIds: [], witnesses: [], unresolvedResidualIds: [], unknownDeviceIds: [], witnessEnumerationComplete: true },
    proofReachability: { mode: 'PROOF' as const, status: 'COMPLETE' as const, energizedPorts: [], energizedNodeIds: [], energizedEdgeIds: [], witnesses: [], unresolvedResidualIds: [], unknownDeviceIds: [], witnessEnumerationComplete: true },
    permitEvaluations: {
      'DC-103': {
        permitId: 'DC-103', jiraIssueId: '99103', issueKey: 'P-2', effectiveState: 'WORK_ACTIVE' as const,
        zeroEnergyVerified: true, lockCount: 3, backfeedCount: 0, hasActiveHazard: false,
        missingIsolators: [], unresolvedResidualIds: [], missingMeterIds: [], backfeedWitnesses: [],
        blockingReasons: ['Secret reason mentioning P-2 on P-201'],
        canTransitionTo: {} as never,
        gate: { workActiveAllowed: true, reason: 'ALLOW: P-2 on PDA', validUntilMs: null, validUntilIso: null, proofDigest: null },
      },
    },
    deviceLocks: {
      'TB-1': {
        deviceId: 'TB-1', equipmentLockIds: ['EL-TB-1'], lockCount: 3,
        activePermitIds: ['DC-101', 'DC-102', 'DC-103'],
        activeIssueKeys: ['DC-101', 'OPS-102', 'P-2'],
        activePersonalLocks: [
          { lockId: 'PL-DC-102', serial: 'SN-DC-102', holderAccountId: 'acc-al', holderDisplayName: 'Al', permitIds: ['DC-102', 'DC-103'], issueKeys: ['OPS-102', 'P-2'] },
        ],
        canReleaseEquipmentLock: false,
        releaseBlockReasons: ['Locked by Al on OPS-102 and P-2 (ALLOW=false)'],
      },
    },
    simopsPlan: {
      status: 'OPTIMAL' as const,
      before: [],
      after: [],
      initialConflicts: [],
      repairedConflicts: [],
      initialMakespanMinutes: 0,
      optimalMakespanMinutes: 0,
      totalDisplacementMinutes: 0,
      examinedBranches: 0,
    },
    liveJiraIssues,
    stagedDrafts: [],
    headEventHash: 'h1',
    eventCount: 1,
  };

  const redacted = redactSiteViewForUser(rawView);
  // Shared PersonalLock stays visible as 'Al' (NOT over-redacted!), while P-2 is masked
  assert.equal(redacted.snapshot.personalLocks['PL-DC-102'].holderDisplayName, 'Al');
  assert.equal(redacted.snapshot.personalLocks['PL-DC-102'].holderAccountId, 'acc-al');
  assert.equal(redacted.deviceLocks['TB-1'].activePersonalLocks[0].holderDisplayName, 'Al');
  assert.deepEqual(redacted.deviceLocks['TB-1'].activePersonalLocks[0].issueKeys, ['OPS-102', REDACTED_ISSUE_LABEL]);
  // Restricted permit's jiraIssueId and scope metadata are scrubbed
  assert.notEqual(redacted.snapshot.permits['DC-103'].jiraIssueId, '99103');
  assert.equal(redacted.snapshot.permits['DC-103'].scope.targetNodeId, 'restricted');
  assert.deepEqual(redacted.snapshot.permits['DC-103'].scope.zoneIds, []);
  assert.equal(redacted.permitEvaluations['DC-103'].jiraIssueId, redacted.snapshot.permits['DC-103'].jiraIssueId);
  assert.equal(redacted.permitEvaluations['DC-103'].gate?.reason, 'ALLOW (restricted permit)');
  // P-201 equipment ID and ALLOW were NOT corrupted by masking P-2 or Al!
  assert.ok(redacted.snapshot.topology.nodes.some((n) => n.id === 'P-201'));
  const devSummary = redactDeviceLockSummaryForUser(rawView.deviceLocks['TB-1'], liveJiraIssues);
  assert.match(devSummary.releaseBlockReasons[0], /ALLOW=false/);
  assert.equal(devSummary.releaseBlockReasons[0].includes('P-2'), false);
});

test('CP2.5 All 3 restricted-ticket existence/metadata oracles (evaluatePermitGate, inspectGroupLockbox, inspectAuditForensics) are indistinguishable from unbound keys', async () => {
  const base = makeWorkflowAwareFakeJira({ mode: 'NON_ADMIN_403' });
  const restrictedIds = new Set<string>();
  const origDriver = base.jira['driver'];
  const jira = new JiraAdapter(async (req) => {
    if (req.method === 'POST' && req.path === '/rest/api/3/issue/bulkfetch') {
      const body = JSON.parse(req.body ?? '{}') as { issueIdsOrKeys?: string[] };
      const origRes = await origDriver(req);
      const data = (await origRes.json()) as { issues: Array<{ id: string; key: string }>; issueErrors: unknown[] };
      const filtered = data.issues.filter((i) => !restrictedIds.has(i.id) && !restrictedIds.has(i.key));
      const errors = (body.issueIdsOrKeys ?? [])
        .filter((k) => restrictedIds.has(k))
        .map((k) => ({ issueIdOrKey: k, status: 403 }));
      return {
        ...origRes,
        json: async () => ({ issues: filtered, issueErrors: errors }),
        text: async () => JSON.stringify({ issues: filtered, issueErrors: errors }),
      };
    }
    return origDriver(req);
  });

  const store = new SafetyStore(new InMemoryKvsDriver());
  const service = new SafetyCommandService({ jira, store });
  const seeded = await service.seedPresetSite({ presetId: 'hall-4', projectKey: 'OPS' });
  const dc103 = seeded.site.snapshot.permits['DC-103'];
  restrictedIds.add(dc103.jiraIssueId);
  restrictedIds.add(dc103.issueKey);

  // Oracle 1: evaluatePermitGateByIssueKey
  const gateRestricted = await service.evaluatePermitGateByIssueKey(dc103.issueKey);
  const gateUnbound = await service.evaluatePermitGateByIssueKey('OPS-99999');
  assert.deepEqual(gateRestricted, gateUnbound);
  assert.equal(gateRestricted.gateDecision, 'UNKNOWN');
  assert.equal(gateRestricted.lockCount, 0);
  assert.equal(gateRestricted.backfeedCount, 0);

  // Oracle 2: inspectGroupLockbox({ issueKey })
  const lbRestricted = await service.inspectGroupLockbox({ issueKey: dc103.issueKey });
  const lbUnbound = await service.inspectGroupLockbox({ issueKey: 'OPS-99999' });
  assert.deepEqual(lbRestricted, lbUnbound);
  assert.equal(lbRestricted.siteId, undefined);
  assert.deepEqual(lbRestricted.devices, []);

  // Oracle 3: inspectAuditForensics({ issueKey })
  await assert.rejects(
    () => service.inspectAuditForensics({ issueKey: dc103.issueKey }),
    (err: unknown) => err instanceof SafetyCommandError && err.code === 'NOT_FOUND',
  );
  await assert.rejects(
    () => service.inspectAuditForensics({ issueKey: 'OPS-99999' }),
    (err: unknown) => err instanceof SafetyCommandError && err.code === 'NOT_FOUND',
  );
});

test('CP2.6 Site coordinator RBAC blocks non-coordinators on updateTopology, faultInjection, and emergencyRemoveLock while allowing the seed creator', async () => {
  let activeUser = { accountId: 'acc-coord-1', displayName: 'Site Coordinator' };
  const base = makeWorkflowAwareFakeJira({ mode: 'NON_ADMIN_403' });
  const origDriver = base.jira['driver'];
  const jira = new JiraAdapter(async (req) => {
    if (req.method === 'GET' && req.path === '/rest/api/3/myself') {
      return {
        ok: true, status: 200, statusText: '200', headers: { get: () => null },
        json: async () => activeUser, text: async () => JSON.stringify(activeUser),
      };
    }
    return origDriver(req);
  });

  const store = new SafetyStore(new InMemoryKvsDriver());
  const service = new SafetyCommandService({ jira, store });
  const seeded = await service.seedPresetSite({ presetId: 'hall-4', projectKey: 'OPS' });
  const siteId = seeded.site.snapshot.siteId;
  const cmd = async (id: string) => ({ siteId, commandId: id, expectedStamp: (await store.getSiteHead(siteId))!.stamp });

  // Switch to an unprivileged viewer (NOT coordinator)
  activeUser = { accountId: 'acc-viewer-2', displayName: 'Random Viewer' };

  await assert.rejects(
    async () => service.updateTopology({ ...(await cmd('non-coord-fault')), faultInjection: { deviceId: 'VS', fault: 'FAILED_OPEN' } }),
    (err: unknown) => err instanceof SafetyCommandError && err.code === 'FORBIDDEN',
  );
  await assert.rejects(
    async () => service.updateTopology({ ...(await cmd('non-coord-verify')), markVerified: false }),
    (err: unknown) => err instanceof SafetyCommandError && err.code === 'FORBIDDEN',
  );
  await assert.rejects(
    async () => service.emergencyRemoveLock({
      ...(await cmd('non-coord-e3')),
      permitId: 'DC-102',
      personalLockId: 'PL-DC-102',
      verifiedOffSite: true,
      contactAttemptLog: 'Called worker 3 times, confirmed off-site',
      returnToWorkNotificationHold: true,
      witnessName: 'Witness Name',
    }),
    (err: unknown) => err instanceof SafetyCommandError && err.code === 'FORBIDDEN',
  );

  // Switch back to coordinator -> faultInjection succeeds cleanly
  activeUser = { accountId: 'acc-coord-1', displayName: 'Site Coordinator' };
  const afterFault = await service.updateTopology({
    ...(await cmd('coord-fault')),
    faultInjection: { deviceId: 'VS', fault: 'FAILED_OPEN' },
  });
  assert.equal(afterFault.snapshot.observations.VS.position, 'FAILED_OPEN');
});

test('CP2.7 issueUpdatedTrigger inspects event.changelog + deduplicates DRIFT_DETECTED, and staged drafts survive layout/draft/drift revision bumps', async () => {
  const mock = makeWorkflowAwareFakeJira({ mode: 'NON_ADMIN_403' });
  const store = new SafetyStore(new InMemoryKvsDriver());
  const service = new SafetyCommandService({ jira: mock.jira, store });
  const trigger = createIssueUpdatedTriggerHandler(service);

  const seeded = await service.seedPresetSite({ presetId: 'hall-4', projectKey: 'OPS' });
  const siteId = seeded.site.snapshot.siteId;
  const dc102 = seeded.site.snapshot.permits['DC-102'];

  // Stage an executable SAFE_RESTORATION draft (Close QB)
  const staged = await service.stageRemediationDraft({
    siteId,
    remediationType: 'SAFE_RESTORATION',
    rationale: 'Restore Rack R4 via Reserve Bus B',
    confirmStage: true,
    switchProposal: { deviceId: 'QB', desiredPosition: 'CLOSED', restoreTargetNodeId: 'R4' },
  });
  assert.equal(staged.staged, true);

  // 1. Non-status changelog edit (comment / duedate) must NOT fire DRIFT_DETECTED
  const revBeforeNonStatus = (await store.getSiteHead(siteId))!.revision;
  const nonStatusRes = await trigger({
    issue: { id: dc102.jiraIssueId, key: dc102.issueKey, fields: { status: { name: 'In Progress', statusCategory: { key: 'indeterminate' } } } },
    changelog: { items: [{ field: 'duedate', fromString: null, toString: '2026-12-20' }] },
  });
  assert.equal(nonStatusRes.driftDetected, false);
  assert.equal((await store.getSiteHead(siteId))!.revision, revBeforeNonStatus);

  // 2. Actual status change changelog -> fires 1 DRIFT_DETECTED; duplicate repeat -> deduplicated!
  const driftRes1 = await trigger({
    issue: { id: dc102.jiraIssueId, key: dc102.issueKey, fields: { status: { name: 'In Progress', statusCategory: { key: 'indeterminate' } } } },
    changelog: { items: [{ field: 'status', fromString: 'To Do', toString: 'In Progress' }] },
  });
  assert.equal(driftRes1.driftDetected, true);
  const revAfterDrift1 = (await store.getSiteHead(siteId))!.revision;
  assert.equal(revAfterDrift1, revBeforeNonStatus + 1);

  const driftRes2 = await trigger({
    issue: { id: dc102.jiraIssueId, key: dc102.issueKey, fields: { status: { name: 'In Progress', statusCategory: { key: 'indeterminate' } } } },
    changelog: { items: [{ field: 'status', fromString: 'To Do', toString: 'In Progress' }] },
  });
  assert.equal(driftRes2.driftDetected, false, 'Identical duplicate DRIFT_DETECTED must be suppressed');
  assert.equal((await store.getSiteHead(siteId))!.revision, revAfterDrift1);

  // 3. saveNodeLayout + DRIFT_DETECTED bumped head.revision, yet earlier staged SAFE_RESTORATION draft STILL applies cleanly!
  await service.saveNodeLayout({
    siteId,
    nodeLayouts: { R4: { x: 1110, y: 320 } },
    expectedStamp: (await store.getSiteHead(siteId))!.stamp,
    commandId: 'layout-bump',
  });
  const latestHead = (await store.getSiteHead(siteId))!;
  assert.ok(latestHead.revision > (staged.draft!.payload.stagedRevision as number));

  const applied = await service.dismissOrApplyDraft({
    siteId,
    draftId: staged.draft!.id,
    action: 'APPLY',
    expectedStamp: latestHead.stamp,
    commandId: 'apply-after-layout-and-drift',
  });
  assert.equal(applied.snapshot.observations.QB.position, 'CLOSED');
});

test('CP2.8 Custom topology import caps (<= 60 nodes, <= 24 switches) and bounded solver queues fail closed with SEARCH_INCOMPLETE', () => {
  const base = buildProcess200Fixture({
    siteId: 'cap-test',
    projectKey: 'OPS',
    currentUser: { accountId: 'acc-1', displayName: 'Ops' },
    nowIso: '2026-12-19T12:00:00.000Z',
  });

  // 1. 61-node topology rejected on import
  const tooManyNodes: Topology = structuredClone(base.topology);
  const zoneId = tooManyNodes.zones[0].id;
  while (tooManyNodes.nodes.length <= MAX_IMPORT_NODES) {
    const idx = tooManyNodes.nodes.length + 1;
    tooManyNodes.nodes.push({
      id: `N${idx}`,
      label: `Extra Node ${idx}`,
      kind: 'BUS',
      zoneIds: [zoneId],
      ports: [{ id: 'e', carrier: 'ELECTRICAL_480V' }],
      transfers: [],
      sourcePorts: [],
      criticality: 0,
      layout: { x: 100, y: 100 },
    });
  }
  const nodeCapRes = parseTopologyJson(JSON.stringify(tooManyNodes));
  assert.equal(nodeCapRes.ok, false);
  if (!nodeCapRes.ok) assert.match(nodeCapRes.errors.join(' '), /60 nodes/);

  // 2. 25-switch topology rejected on import
  const tooManySwitches: Topology = structuredClone(base.topology);
  let swIdx = 0;
  while (
    tooManySwitches.nodes.filter((n) => Boolean(n.device) && n.transfers.some((t) => t.kind === 'SWITCH')).length <=
    MAX_IMPORT_SWITCHES
  ) {
    swIdx += 1;
    tooManySwitches.nodes.push({
      id: `SWX${swIdx}`,
      label: `Extra Switch ${swIdx}`,
      kind: 'BREAKER',
      zoneIds: [zoneId],
      ports: [
        { id: 'i', carrier: 'ELECTRICAL_480V' },
        { id: 'o', carrier: 'ELECTRICAL_480V' },
      ],
      transfers: [{ id: `TSWX${swIdx}`, from: 'i', to: 'o', direction: 'BOTH', kind: 'SWITCH' }],
      sourcePorts: [],
      criticality: 0,
      layout: { x: 100, y: 100 },
      device: {
        lockable: true,
        approvedIsolationDevice: true,
        isolationPosition: 'OPEN',
        procedureId: `ISO-SWX${swIdx}`,
      },
    });
  }
  const swCapRes = parseTopologyJson(JSON.stringify(tooManySwitches));
  assert.equal(swCapRes.ok, false);
  if (!swCapRes.ok) assert.match(swCapRes.errors.join(' '), /24 switch/);

  // 3. Bounded isolation B&B & switching BFS fail closed with SEARCH_INCOMPLETE
  const incompleteIso = computeMinimumIsolation(base, 'P1', { maxCandidates: 2 });
  assert.equal(incompleteIso.status, 'SEARCH_INCOMPLETE');
  assert.equal(incompleteIso.optimalityProven, false);

  const hall = buildHall4Fixture({
    siteId: 'h4-bfs',
    projectKey: 'OPS',
    currentUser: { accountId: 'acc-1', displayName: 'Ops' },
    nowIso: '2026-12-19T12:00:00.000Z',
  });
  const incompleteSim = simulateSwitchAction(hall, [{ deviceId: 'TB-1', desiredPosition: 'CLOSED' }], {
    serviceGoal: { targetNodeId: 'R4' },
    maxStates: 1,
    nowIso: '2026-12-19T12:00:00.000Z',
  });
  assert.equal(incompleteSim.safeAlternative?.status, 'SEARCH_INCOMPLETE');
});

test('CP2.9 KVS deleteSiteData garbage-collects top/chunk/manifest blobs, commands ring-buffer stays <= 500, and InMemoryKvsDriver is excluded from app/src/', async () => {
  // 1. InMemoryKvsDriver must not exist in production app/src/storage/safetyStore.ts
  const storeSource = readFileSync('src/storage/safetyStore.ts', 'utf8');
  assert.equal(storeSource.includes('InMemoryKvsDriver'), false, 'InMemoryKvsDriver must not be bundled in app/src/');

  // 2. deleteSiteData garbage-collects ALL top:*, chunk:*, manifest:*, blobs, commands keys!
  const kvs = new InMemoryKvsDriver();
  const store = new SafetyStore(kvs);
  const mock = makeWorkflowAwareFakeJira({ mode: 'NON_ADMIN_403' });
  const service = new SafetyCommandService({ jira: mock.jira, store });
  const seeded = await service.seedPresetSite({ presetId: 'hall-4', projectKey: 'OPS' });
  const siteId = seeded.site.snapshot.siteId;

  await service.toggleBleedValve({
    siteId,
    deviceId: 'BV4',
    desiredPosition: 'OPEN',
    expectedStamp: (await store.getSiteHead(siteId))!.stamp,
    commandId: 'gc-bleed',
  });
  const beforeDeleteKeys = kvs.listRawKeys(`ze:site:${siteId}:`);
  assert.ok(beforeDeleteKeys.some((k) => k.includes(':top:')));
  assert.ok(beforeDeleteKeys.some((k) => k.includes(':chunk:')));
  assert.ok(beforeDeleteKeys.some((k) => k.includes(':manifest:')));

  await store.deleteSiteData(siteId);
  const afterDeleteKeys = kvs.listRawKeys(`ze:site:${siteId}:`);
  assert.deepEqual(afterDeleteKeys, [], 'deleteSiteData must leave ZERO orphaned top/chunk/manifest/aux keys');

  // 3. Command tracking ring-buffer caps ze:site:{id}:commands at MAX_TRACKED_COMMANDS (500)
  const ringKvs = new InMemoryKvsDriver();
  const ringStore = new SafetyStore(ringKvs);
  const ringSiteId = 'ring-site';
  const snap = buildHall4Fixture({
    siteId: ringSiteId,
    projectKey: 'OPS',
    currentUser: { accountId: 'acc-1', displayName: 'Ops' },
    nowIso: '2026-12-19T12:00:00.000Z',
  });
  let prevStamp: string | undefined;
  const totalCommits = MAX_TRACKED_COMMANDS + 10;
  for (let i = 0; i < totalCommits; i += 1) {
    const res = await ringStore.commitSiteCommand({
      siteId: ringSiteId,
      commandId: `ring-cmd-${i}`,
      requestHash: `hash-${i}`,
      createInitial: i === 0,
      ...(i > 0 ? { expectedStamp: prevStamp } : {}),
      nextSnapshot: snap,
      eventDraft: {
        siteId: ringSiteId,
        actor: 'acc-1',
        commandId: `ring-cmd-${i}`,
        eventType: 'LAYOUT_UPDATED',
        topologyHash: snap.topologyHash,
        evidenceHashes: [],
        summary: `Step ${i}`,
        timestamp: '2026-12-19T12:00:00.000Z',
      },
      deferJqlIndex: true,
    });
    prevStamp = res.head.stamp;
  }
  const tracked = ringKvs.inspectRawKey(`ze:site:${ringSiteId}:commands`) as string[];
  assert.equal(tracked.length, MAX_TRACKED_COMMANDS);
  assert.equal(tracked[0], 'ring-cmd-10');
  assert.equal(tracked.at(-1), `ring-cmd-${totalCommits - 1}`);
  // Evicted command receipt is cleaned up
  assert.equal(ringKvs.inspectEntityKey('ze-command', `${ringSiteId}:ring-cmd-0`), undefined);
});

// =============================================================================
// Checkpoint 3 Tests — Action #10 list-sites, Action #11 audit-proposed-mop-sequence, testMcpTool
// =============================================================================

test('CP3.1 Manifest, functions, Rovo agent/skill/MCP, Automation (9 actions), and external MCP skill wire all 11 tools 1:1', () => {
  const manifest = readFileSync('manifest.yml', 'utf8');
  const extractList = (sectionHeader: string, keyHeader: string) => {
    const start = manifest.indexOf(sectionHeader);
    assert.ok(start >= 0, `Missing ${sectionHeader}`);
    const sub = manifest.slice(start);
    const listStart = sub.indexOf(keyHeader);
    assert.ok(listStart >= 0, `Missing ${keyHeader} in ${sectionHeader}`);
    const after = sub.slice(listStart + keyHeader.length);
    const lines: string[] = [];
    for (const line of after.split('\n').slice(1)) {
      const m = line.match(/^\s+-\s+([a-z0-9-]+)\s*$/);
      if (m) lines.push(m[1]);
      else if (line.trim() !== '') break;
    }
    return lines;
  };

  const agentActions = extractList('  rovo:agent:', '      actions:');
  const skillTools = extractList('  rovo:skill:', '        tools:');
  const mcpTools = extractList('  rovo:mcp:', '      tools:');
  const automationActions = extractList('  automation:actionProvider:', '      actions:');

  assert.equal(agentActions.length, 11);
  assert.deepEqual(skillTools, agentActions);
  assert.deepEqual(mcpTools, agentActions);
  assert.equal(automationActions.length, 9);
  for (const key of ['list-sites', 'audit-proposed-mop-sequence']) {
    assert.ok(agentActions.includes(key), `${key} in agent`);
    assert.ok(mcpTools.includes(key), `${key} in mcp`);
    assert.ok(automationActions.includes(key), `${key} in automation`);
  }

  // Every Forge function key <= 23 chars and exported from src/index.ts
  const fnSection = manifest.slice(manifest.indexOf('  function:'));
  const fnMatches = [...fnSection.matchAll(/- key: (\S+)\n\s+handler: index\.(\w+)/g)];
  assert.equal(fnMatches.length, 17);
  for (const [, key, handler] of fnMatches) {
    assert.ok(key.length <= 23, `Function key "${key}" exceeds 23-char Forge limit`);
    assert.equal(typeof (ForgeEntry as Record<string, unknown>)[handler], 'function', `Missing export ${handler}`);
  }

  // Rovo SKILL.md allowed-tools matches rovo:skill dependencies.tools 1:1
  const rovoSkill = readFileSync('skills/zeroenergy-loto-skill/SKILL.md', 'utf8');
  const allowedTools = rovoSkill.match(/^allowed-tools:\s*(.+)$/m)![1].trim().split(/\s+/);
  assert.deepEqual([...allowedTools].sort(), [...skillTools].sort());

  // External MCP SKILL.md documents all 11 tools
  const extSkill = readFileSync('../skills/external-mcp-skill/SKILL.md', 'utf8');
  for (const t of mcpTools) {
    assert.ok(extSkill.includes('`' + t + '`'), `external-mcp-skill missing ${t}`);
  }
});

test('CP3.2 list-sites discovers all seeded sites with presetId, projectKey, revision, and active/blocked permit counts', async () => {
  const mock = makeWorkflowAwareFakeJira({ mode: 'NON_ADMIN_403' });
  const store = new SafetyStore(new InMemoryKvsDriver());
  const service = new SafetyCommandService({ jira: mock.jira, store });
  const actions = createSafetyActionHandlers(service);

  // Empty tenant returns siteCount 0 cleanly
  const empty = await actions.listSitesAction({});
  assert.equal(empty.siteCount, 0);
  assert.equal(empty.defaultSiteId, '');
  assert.equal(empty.sitesJson, '[]');

  const h4 = await service.seedPresetSite({ presetId: 'hall-4', projectKey: 'OPS', issueTypeId: '10001' });
  const p2 = await service.seedPresetSite({ presetId: 'process-200', projectKey: 'OPS', issueTypeId: '10001' });
  const mg = await service.seedPresetSite({ presetId: 'microgrid-500', projectKey: 'OPS', issueTypeId: '10001' });

  const listed = await actions.listSitesAction({});
  assert.equal(listed.siteCount, 3);
  assert.ok(listed.sites.some((s) => s.siteId === h4.site.snapshot.siteId && s.presetId === 'hall-4' && s.revision === 4 && s.activePermitCount === 4));
  assert.ok(listed.sites.some((s) => s.siteId === p2.site.snapshot.siteId && s.presetId === 'process-200' && s.activePermitCount === 3));
  assert.ok(listed.sites.some((s) => s.siteId === mg.site.snapshot.siteId && s.presetId === 'microgrid-500' && s.activePermitCount === 3));
  assert.deepEqual(JSON.parse(listed.sitesJson).length, 3);

  // Filter by nonexistent projectKey returns 0 cleanly
  const none = await actions.listSitesAction({ projectKey: 'OTHER' });
  assert.equal(none.siteCount, 0);
});

test('CP3.3 resolveDefaultSiteId matches exact ID, presetId prefix, friendly alias, and projectKey while failing closed on unknown IDs', async () => {
  const mock = makeWorkflowAwareFakeJira({ mode: 'NON_ADMIN_403' });
  const store = new SafetyStore(new InMemoryKvsDriver());
  const service = new SafetyCommandService({ jira: mock.jira, store });

  const h4 = await service.seedPresetSite({ presetId: 'hall-4', projectKey: 'OPS', issueTypeId: '10001' });
  const mg = await service.seedPresetSite({ presetId: 'microgrid-500', projectKey: 'OPS', issueTypeId: '10001' });

  assert.equal(await service.resolveDefaultSiteId(h4.site.snapshot.siteId), h4.site.snapshot.siteId);
  assert.equal(await service.resolveDefaultSiteId('hall-4'), h4.site.snapshot.siteId);
  assert.equal(await service.resolveDefaultSiteId('microgrid-500'), mg.site.snapshot.siteId);
  assert.equal(await service.resolveDefaultSiteId('substation-500'), mg.site.snapshot.siteId);
  assert.equal(await service.resolveDefaultSiteId('OPS'), h4.site.snapshot.siteId);
  assert.equal(await service.resolveDefaultSiteId('nonexistent-site'), undefined);
});

test('CP3.4 Hall 4 DC-102 seeds realistic 6-step flawed Vendor MOP prose into permit & Jira description and scrubs it on 403 redaction', async () => {
  let capturedDescriptions: string[] = [];
  const base = makeWorkflowAwareFakeJira({ mode: 'NON_ADMIN_403' });
  const origDriver = base.jira['driver'];
  const jira = new JiraAdapter(async (req) => {
    if (req.method === 'POST' && req.path === '/rest/api/3/issue') {
      const body = JSON.parse(req.body ?? '{}') as { fields?: { description?: unknown } };
      capturedDescriptions.push(JSON.stringify(body.fields?.description ?? {}));
    }
    return origDriver(req);
  });
  const service = new SafetyCommandService({ jira, store: new SafetyStore(new InMemoryKvsDriver()) });
  const seeded = await service.seedPresetSite({ presetId: 'hall-4', projectKey: 'OPS', issueTypeId: '10001' });

  const dc102 = seeded.site.snapshot.permits['DC-102'];
  assert.equal(dc102.vendorMopProse, HALL4_DC102_VENDOR_MOP_PROSE);
  assert.match(dc102.vendorMopProse ?? '', /Step 3.*TB-1/);
  assert.match(dc102.vendorMopProse ?? '', /Step 4.*BV4/);
  assert.ok(capturedDescriptions.some((d) => d.includes('MOP-H4-201-REV2') && d.includes('TB-1') && d.includes('BV4')));

  // Redacting DC-102 scrubs vendorMopProse completely
  const restrictedView = redactSiteViewForUser({
    ...seeded.site,
    liveJiraIssues: {
      ...seeded.site.liveJiraIssues,
      [dc102.jiraIssueId]: { ...seeded.site.liveJiraIssues[dc102.jiraIssueId], accessible: false, errorCode: 'FORBIDDEN' },
    },
  });
  assert.equal(restrictedView.snapshot.permits['DC-102'].vendorMopProse, undefined);
});

test('CP3.5 audit-proposed-mop-sequence catches BOTH lethal Hall 4 DC-102 Vendor MOP errors (TB-1 backfeed + VR open-bleed blowout) and proves safe QB alternative', async () => {
  const mock = makeWorkflowAwareFakeJira({ mode: 'NON_ADMIN_403' });
  const service = new SafetyCommandService({ jira: mock.jira, store: new SafetyStore(new InMemoryKvsDriver()) });
  const actions = createSafetyActionHandlers(service);
  const seeded = await service.seedPresetSite({ presetId: 'hall-4', projectKey: 'OPS', issueTypeId: '10001' });

  const audit = await actions.auditProposedMopSequenceAction({
    siteId: 'hall-4',
    stepsJson: JSON.stringify([
      { deviceId: 'BV4', desiredPosition: 'OPEN', stepLabel: 'Vent glycol accumulator A4' },
      { deviceId: 'TB-1', desiredPosition: 'CLOSED', stepLabel: 'Shortcut close TB-1 for Rack R4' },
      { deviceId: 'VR', desiredPosition: 'OPEN', stepLabel: 'Crack VR while BV4 is open' },
    ]),
    restoreTargetNodeId: 'R4',
  });

  assert.equal(audit.verdict, 'BLOCKED');
  assert.equal(audit.failedStepIndex, 2);
  assert.equal(audit.blockingPermitCount, 3);
  assert.equal(audit.witnessPath, 'UPS-B -> TB-1 -> BA -> P-201');
  assert.equal(audit.safeAlternativeDeviceId, 'QB');
  assert.equal(audit.safeAlternativePath, 'UPS-B -> QB -> BB -> PDB -> R4');
  assert.equal(audit.snapshotRevision, seeded.site.snapshot.revision);

  const steps = JSON.parse(audit.stepVerdicts) as Array<{
    stepIndex: number;
    deviceId: string;
    verdict: string;
    decayNote?: string;
    bleedBlowoutHazards?: string[];
  }>;
  assert.equal(steps.length, 3);
  assert.equal(steps[0].verdict, 'PASS');
  assert.match(steps[0].decayNote ?? '', /A4.*8 s.*configurable demo placard/i);
  assert.equal(steps[1].verdict, 'BLOCKED');
  assert.equal(steps[2].verdict, 'BLOCKED');
  assert.ok(
    (steps[2].bleedBlowoutHazards ?? []).some((h) => /Pressurized blowout.*BV4/i.test(h)),
    'Step 3 (OPEN VR after OPEN BV4) must catch cumulative pressurized glycol blowout!',
  );
});

test('CP3.6 audit-proposed-mop-sequence returns PASS on a verified safe sequence without mutating stored site state', async () => {
  const mock = makeWorkflowAwareFakeJira({ mode: 'NON_ADMIN_403' });
  const store = new SafetyStore(new InMemoryKvsDriver());
  const service = new SafetyCommandService({ jira: mock.jira, store });
  const actions = createSafetyActionHandlers(service);
  const seeded = await service.seedPresetSite({ presetId: 'hall-4', projectKey: 'OPS', issueTypeId: '10001' });
  const siteId = seeded.site.snapshot.siteId;

  const audit = await actions.auditProposedMopSequenceAction({
    siteId,
    stepsJson: JSON.stringify([
      { deviceId: 'BV4', desiredPosition: 'OPEN' },
      { deviceId: 'QB', desiredPosition: 'CLOSED' },
    ]),
  });
  assert.equal(audit.verdict, 'PASS');
  assert.equal(audit.failedStepIndex, 0);
  assert.equal(audit.blockingPermitCount, 0);
  assert.equal(audit.blockingIssueKeys, '');

  // Confirm 100% read-only: KVS state unchanged!
  const after = (await store.loadSiteSnapshot(siteId))!;
  assert.equal(after.snapshot.observations.BV4.position, 'CLOSED');
  assert.equal(after.snapshot.observations.QB.position, 'OPEN');
});

test('CP3.7 parseProposedMopSteps parses newline, semicolon, numbered, and colon-delimited prose sequences', () => {
  const prose = parseProposedMopSteps('1. Open BV4\n2. Close TB-1; 3. Crack VR');
  assert.equal(prose.ok, true);
  if (prose.ok) {
    assert.deepEqual(
      prose.steps.map((s) => [s.deviceId, s.desiredPosition]),
      [['BV4', 'OPEN'], ['TB-1', 'CLOSED'], ['VR', 'OPEN']],
    );
  }

  const colon = parseProposedMopSteps('TB-1:CLOSED; BV4=OPEN');
  assert.equal(colon.ok, true);
  if (colon.ok) {
    assert.deepEqual(
      colon.steps.map((s) => [s.deviceId, s.desiredPosition]),
      [['TB-1', 'CLOSED'], ['BV4', 'OPEN']],
    );
  }
});

test('CP3.8 audit-proposed-mop-sequence redacts 403-restricted ticket keys & worker names while preserving exact counts and witnesses', async () => {
  const base = makeWorkflowAwareFakeJira({ mode: 'NON_ADMIN_403' });
  const restrictedIds = new Set<string>();
  const origDriver = base.jira['driver'];
  const jira = new JiraAdapter(async (req) => {
    if (req.method === 'POST' && req.path === '/rest/api/3/issue/bulkfetch') {
      const body = JSON.parse(req.body ?? '{}') as { issueIdsOrKeys?: string[] };
      const origRes = await origDriver(req);
      const data = (await origRes.json()) as { issues: Array<{ id: string; key: string }> };
      const filtered = data.issues.filter((i) => !restrictedIds.has(i.id) && !restrictedIds.has(i.key));
      const errors = (body.issueIdsOrKeys ?? [])
        .filter((k) => restrictedIds.has(k))
        .map((k) => ({ issueIdOrKey: k, status: 403 }));
      return {
        ...origRes,
        json: async () => ({ issues: filtered, issueErrors: errors }),
        text: async () => JSON.stringify({ issues: filtered, issueErrors: errors }),
      };
    }
    return origDriver(req);
  });

  const service = new SafetyCommandService({ jira, store: new SafetyStore(new InMemoryKvsDriver()) });
  const actions = createSafetyActionHandlers(service);
  const seeded = await service.seedPresetSite({ presetId: 'hall-4', projectKey: 'OPS', issueTypeId: '10001' });
  const dc103 = seeded.site.snapshot.permits['DC-103'];
  restrictedIds.add(dc103.jiraIssueId);
  restrictedIds.add(dc103.issueKey);

  const audit = await actions.auditProposedMopSequenceAction({
    siteId: seeded.site.snapshot.siteId,
    stepsJson: 'CLOSE TB-1',
    restoreTargetNodeId: 'R4',
  });
  assert.equal(audit.verdict, 'BLOCKED');
  assert.equal(audit.blockingPermitCount, 3);
  assert.ok(audit.blockingIssueKeys.includes(REDACTED_ISSUE_LABEL));
  const serialized = JSON.stringify(audit);
  assert.equal(serialized.includes(dc103.issueKey), false, 'Restricted issueKey must not leak in MOP audit');
  assert.equal(serialized.includes('Maya Patel'), false, 'Restricted worker must not leak in MOP audit');
});

test('CP3.9 audit-proposed-mop-sequence catches permit-independent open-bleed blowout when cracking BV4 under live upstream pressure', async () => {
  const mock = makeWorkflowAwareFakeJira({ mode: 'NON_ADMIN_403' });
  const store = new SafetyStore(new InMemoryKvsDriver());
  const service = new SafetyCommandService({ jira: mock.jira, store });
  const actions = createSafetyActionHandlers(service);
  const seeded = await service.seedPresetSite({ presetId: 'hall-4', projectKey: 'OPS', issueTypeId: '10001' });
  const siteId = seeded.site.snapshot.siteId;

  // Inject FAILED_OPEN on VS so live chilled glycol reaches P-201/A4, then audit cracking BV4!
  await service.updateTopology({
    siteId,
    expectedStamp: (await store.getSiteHead(siteId))!.stamp,
    commandId: 'fault-vs-open',
    faultInjection: { deviceId: 'VS', fault: 'FAILED_OPEN' },
  });

  const audit = await actions.auditProposedMopSequenceAction({
    siteId,
    stepsJson: 'OPEN BV4',
  });
  assert.equal(audit.verdict, 'BLOCKED');
  assert.equal(audit.failedStepIndex, 1);
  assert.match(audit.witnessPath, /CH4 -> VS -> P-201 -> A4 -> BV4/);
  assert.match(audit.summary, /Pressurized blowout/i);
});

test('CP3.10 audit-proposed-mop-sequence fails closed (UNKNOWN) on malformed JSON, empty/oversized steps, unknown device, or missing site', async () => {
  const mock = makeWorkflowAwareFakeJira({ mode: 'NON_ADMIN_403' });
  const service = new SafetyCommandService({ jira: mock.jira, store: new SafetyStore(new InMemoryKvsDriver()) });
  const actions = createSafetyActionHandlers(service);
  const seeded = await service.seedPresetSite({ presetId: 'hall-4', projectKey: 'OPS', issueTypeId: '10001' });
  const siteId = seeded.site.snapshot.siteId;

  for (const bad of [
    { siteId, stepsJson: '' },
    { siteId, stepsJson: '[not valid json' },
    { siteId, stepsJson: '[]' },
    { siteId, stepsJson: 'INVALID_SYNTAX_LINE' },
    { siteId, stepsJson: JSON.stringify(Array.from({ length: 26 }, () => ({ deviceId: 'QB', desiredPosition: 'CLOSED' }))) },
    { siteId, stepsJson: 'CLOSE NONEXISTENT-DEV' },
    { siteId: 'no-such-site', stepsJson: 'CLOSE QB' },
  ]) {
    const res = await actions.auditProposedMopSequenceAction(bad);
    assert.equal(res.verdict, 'UNKNOWN', `Expected UNKNOWN for ${JSON.stringify(bad)}`);
    assert.ok(res.failedStepIndex >= 1);
  }
});

test('CP3.11 audit-proposed-mop-sequence targets Substation 500 via fuzzy siteId="microgrid-500" and catches 4-hop step-up backfeed', async () => {
  const mock = makeWorkflowAwareFakeJira({ mode: 'NON_ADMIN_403' });
  const service = new SafetyCommandService({ jira: mock.jira, store: new SafetyStore(new InMemoryKvsDriver()) });
  const actions = createSafetyActionHandlers(service);
  await service.seedPresetSite({ presetId: 'hall-4', projectKey: 'OPS', issueTypeId: '10001' });
  await service.seedPresetSite({ presetId: 'microgrid-500', projectKey: 'OPS', issueTypeId: '10001' });

  const audit = await actions.auditProposedMopSequenceAction({
    siteId: 'microgrid-500',
    stepsJson: 'CLOSE CB-BESS',
    restoreTargetNodeId: 'CRIT-LOAD',
  });
  assert.equal(audit.verdict, 'BLOCKED');
  assert.equal(audit.failedStepIndex, 1);
  assert.equal(audit.blockingPermitCount, 1);
  assert.equal(audit.witnessPath, 'BESS-DC -> INV-1 -> CB-BESS -> XFMR-1 -> MV-LINE');
});

test('CP3.12 list-sites and audit-proposed-mop-sequence always rethrow NEEDS_AUTHENTICATION_ERR', async () => {
  const authErr = Object.assign(new Error('OAuth consent required'), { name: 'NEEDS_AUTHENTICATION_ERR' });
  const authService = {
    listSites: async () => { throw authErr; },
    auditProposedMopSequence: async () => { throw authErr; },
  } as unknown as SafetyCommandService;
  const actions = createSafetyActionHandlers(authService);

  await assert.rejects(() => actions.listSitesAction({}), { name: 'NEEDS_AUTHENTICATION_ERR' });
  await assert.rejects(
    () => actions.auditProposedMopSequenceAction({ stepsJson: 'CLOSE TB-1' }),
    { name: 'NEEDS_AUTHENTICATION_ERR' },
  );
});

test('CP3.13 testMcpTool RPC dispatches all 10 read-only GET MCP tools directly for Live MCP Contract Tester', async () => {
  const mock = makeWorkflowAwareFakeJira({ mode: 'NON_ADMIN_403' });
  const service = new SafetyCommandService({ jira: mock.jira, store: new SafetyStore(new InMemoryKvsDriver()) });
  const seeded = await service.seedPresetSite({ presetId: 'hall-4', projectKey: 'OPS', issueTypeId: '10001' });
  const siteId = seeded.site.snapshot.siteId;
  const dc102Key = seeded.site.snapshot.permits['DC-102'].issueKey;

  const resolver = createResolverDefinitions(service) as unknown as (
    req: unknown,
  ) => Promise<{ ok: boolean; code?: string; data?: { toolKey: string; actionVerb: string; durationMs: number; output: Record<string, unknown> } }>;

  const cases: Array<{ toolKey: string; inputs: Record<string, unknown>; check: (out: Record<string, unknown>) => void }> = [
    { toolKey: 'list-sites', inputs: {}, check: (o) => assert.equal(o.siteCount, 1) },
    { toolKey: 'compute-safe-isolation', inputs: { siteId, equipmentId: 'P-201' }, check: (o) => assert.equal(o.status, 'OPTIMAL') },
    { toolKey: 'simulate-switch-action', inputs: { siteId, deviceId: 'TB-1', desiredPosition: 'CLOSED', restoreTargetNodeId: 'R4' }, check: (o) => assert.equal(o.decision, 'BLOCKED') },
    { toolKey: 'evaluate-permit-gate', inputs: { issueKey: dc102Key }, check: (o) => assert.equal(o.gateDecision, 'BLOCK') },
    { toolKey: 'inspect-group-lockbox', inputs: { siteId, deviceId: 'TB-1' }, check: (o) => assert.equal(o.totalLockCount, 3) },
    { toolKey: 'optimize-simops-schedule', inputs: { siteId }, check: (o) => assert.equal(o.status, 'OPTIMAL') },
    { toolKey: 'analyze-n1-resilience', inputs: { siteId }, check: (o) => assert.equal(o.status, 'COMPLETE') },
    { toolKey: 'generate-switching-runbook', inputs: { siteId, equipmentId: 'P-201', mode: 'ISOLATE' }, check: (o) => assert.equal(o.status, 'PROVEN') },
    { toolKey: 'inspect-audit-forensics', inputs: { siteId }, check: (o) => assert.equal(o.chainValid, true) },
    { toolKey: 'audit-proposed-mop-sequence', inputs: { siteId, stepsJson: 'OPEN BV4; CLOSE TB-1; OPEN VR', restoreTargetNodeId: 'R4' }, check: (o) => assert.equal(o.verdict, 'BLOCKED') },
  ];

  for (const c of cases) {
    const res = await resolver({
      call: { functionKey: LIFECYCLE_RESOLVER_METHODS.testMcpTool, payload: { toolKey: c.toolKey, inputs: c.inputs } },
      context: {},
    });
    assert.equal(res.ok, true, `testMcpTool failed for ${c.toolKey}`);
    assert.equal(res.data?.toolKey, c.toolKey);
    assert.equal(res.data?.actionVerb, 'GET');
    assert.equal(typeof res.data?.durationMs, 'number');
    c.check(res.data!.output);
  }
});

test('CP3.14 testMcpTool strictly refuses CREATE action stage-isolation-remediation and unknown tools with VALIDATION_ERROR', async () => {
  const mock = makeWorkflowAwareFakeJira({ mode: 'NON_ADMIN_403' });
  const service = new SafetyCommandService({ jira: mock.jira, store: new SafetyStore(new InMemoryKvsDriver()) });
  const resolver = createResolverDefinitions(service) as unknown as (
    req: unknown,
  ) => Promise<{ ok: boolean; code?: string; message?: string }>;

  for (const badTool of ['stage-isolation-remediation', 'nonexistent-tool', '']) {
    const res = await resolver({
      call: { functionKey: LIFECYCLE_RESOLVER_METHODS.testMcpTool, payload: { toolKey: badTool, inputs: {} } },
      context: {},
    });
    assert.equal(res.ok, false);
    assert.equal(res.code, 'VALIDATION_ERROR');
  }
});
