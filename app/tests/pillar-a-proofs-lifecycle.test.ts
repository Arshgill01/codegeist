import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import * as ForgeEntry from '../src/index';
import { createSafetyActionHandlers } from '../src/actions/safetyActions';
import { hashCanonical } from '../src/domain/zeroenergy/canonical';
import { certifyIsolation, proofGraphParams } from '../src/domain/zeroenergy/certification';
import { dischargeDurationSeconds, evaluateResidualDecay, zeroDisplayEpsilon } from '../src/domain/zeroenergy/decay';
import { buildHall4Fixture, buildProcess200Fixture } from '../src/domain/zeroenergy/fixtures';
import { computeMinimumIsolation } from '../src/domain/zeroenergy/isolation';
import { pendingReturnToWorkHolds } from '../src/domain/zeroenergy/lockbox';
import {
  buildProofGraph,
  computeCertificateDigest,
  computeLogicalTopologyHashSync,
  maxDisjointPaths,
  verifyIsolationCertificate,
} from '../src/domain/zeroenergy/mengerProof';
import { buildMicrogrid500Fixture } from '../src/domain/zeroenergy/microgridFixture';
import { buildPermitEntityProperty, evaluatePermit } from '../src/domain/zeroenergy/permit';
import { hashCanonicalSync, sha256HexSync } from '../src/domain/zeroenergy/pureHash';
import { evaluateReachability, residualDecayStatuses } from '../src/domain/zeroenergy/reachability';
import { analyzeN1Resilience } from '../src/domain/zeroenergy/resilience';
import { composeSwitchingRunbook, nominalLiveTestReading, verifyRunbookStepOrder } from '../src/domain/zeroenergy/runbook';
import { evaluateAndRepairSimops, humanHazard, turnaroundEnvelope } from '../src/domain/zeroenergy/simops';
import { simulateSwitchAction } from '../src/domain/zeroenergy/switching';
import { computeTopologyHash, validateTopology } from '../src/domain/zeroenergy/topology';
import type {
  AuditEventDelta,
  BleedBlowoutHazard,
  Hazard,
  IsolationCertificate,
  JiraPermitEntityProperty,
  PermitEvidenceReceipt,
  PortRef,
  RunbookStep,
  SiteSnapshot,
} from '../src/domain/zeroenergy/types';
import { createResolverDefinitions } from '../src/handlers/resolver';
import { ALL_RESOLVER_METHODS, LIFECYCLE_RESOLVER_METHODS, RESOLVER_METHODS } from '../src/handlers/resolverContract';
import type { SimulateSwitchRequest, SiteViewPayload } from '../src/handlers/resolverContract';
import { buildPermitEvidenceAdf, JiraAdapter, RECEIPT_COMMENT_PROPERTY_KEY } from '../src/jira/jiraAdapter';
import type { JiraHttpRequest, JiraHttpResponse } from '../src/jira/jiraAdapter';
import { projectAllPermitsToJira } from '../src/jira/jiraProjectionService';
import { REDACTED_ISSUE_LABEL } from '../src/services/redactionService';
import { SafetyCommandError, SafetyCommandService } from '../src/services/safetyCommandService';
import { SafetyStore } from '../src/storage/safetyStore';
import { InMemoryKvsDriver } from './helpers/inMemoryKvsDriver';

// ---------------------------------------------------------------------------------------------------------------
// Shared fixtures & helpers
// ---------------------------------------------------------------------------------------------------------------

const nowIso = '2026-12-18T09:15:00Z';
// Bleeds open 30 s before "0.0" readings taken at `nowIso` (exceeds every modeled discharge window).
const ventedIso = '2026-12-18T09:14:30Z';
const opts = { siteId: 'pillar-a', projectKey: 'ZE', currentUser: { accountId: 'me', displayName: 'Jordan Lee' }, nowIso };
const plus = (iso: string, ms: number) => new Date(Date.parse(iso) + ms).toISOString();
const portsOf = (snap: SiteSnapshot, nodeId: string): PortRef[] =>
  snap.topology.nodes.find((n) => n.id === nodeId)!.ports.map((p) => ({ nodeId, portId: p.id }));

function vent(snap: SiteSnapshot, bleedId: string, residualId: string, at = ventedIso): void {
  snap.observations[bleedId] = { ...snap.observations[bleedId], position: 'OPEN', observedAt: at };
  snap.residuals[residualId].lastBledAt = at;
}

function zero(snap: SiteSnapshot, permitId: string, meterId: string, measuredAt = nowIso): void {
  const meter = snap.topology.meters.find((m) => m.id === meterId)!;
  snap.meters[meterId] = [
    ...(snap.meters[meterId] ?? []),
    {
      id: `EV-${permitId}-${meterId}-${measuredAt}`,
      permitId,
      meterId,
      reading: '0.0',
      unit: meter.unit,
      measuredAt,
      verifiedBy: 'me',
      verifiedByName: 'Jordan Lee',
      instrumentId: 'FLUKE-87V',
      procedureId: meter.procedureId,
      isolationEpoch: snap.permits[permitId].isolationEpoch,
      topologyHash: snap.topologyHash,
      validUntil: plus(measuredAt, meter.maximumAgeSeconds * 1000),
    },
  ];
}

/** Retires a permit and removes the equipment locks on `unlock` (LOCKED_X → X), leaving devices operable. */
function retire(snap: SiteSnapshot, permitId: string, unlock: string[]): void {
  delete snap.permits[permitId];
  for (const [id, claim] of Object.entries(snap.claims)) if (claim.permitId === permitId) delete snap.claims[id];
  for (const [id, lock] of Object.entries(snap.equipmentLocks)) if (unlock.includes(lock.deviceId)) delete snap.equipmentLocks[id];
  for (const id of unlock) {
    const o = snap.observations[id];
    snap.observations[id] = {
      ...o,
      position: o.position === 'LOCKED_OPEN' ? 'OPEN' : o.position === 'LOCKED_CLOSED' ? 'CLOSED' : o.position,
    };
  }
}

/** Two independent series breaker pairs UA → D0 → D1 → BA and UA → D2 → D3 → BA (DBB-feasible network). */
function dbbNetwork(): SiteSnapshot {
  const s = buildHall4Fixture(opts);
  const template = s.topology.nodes.find((n) => n.id === 'QA')!;
  s.topology.nodes = s.topology.nodes.filter((n) => ['UA', 'BA'].includes(n.id));
  s.topology.residuals = [];
  s.topology.meters = [];
  s.topology.edges = [];
  for (const id of ['D0', 'D1', 'D2', 'D3']) {
    s.topology.nodes.push({ ...structuredClone(template), id, label: 'Series Breaker ' + id, transfers: [{ ...template.transfers[0], id: 'T-' + id }] });
    s.observations[id] = { ...s.observations.QB, deviceId: id, position: 'CLOSED' };
  }
  const link = (from: string, fromPort: string, to: string, toPort: string) => s.topology.edges.push({
    id: 'e' + s.topology.edges.length, from: { nodeId: from, portId: fromPort }, to: { nodeId: to, portId: toPort },
    carrier: 'ELECTRICAL_480V', type: 'ELECTRICAL_480V', direction: 'FORWARD',
  });
  link('UA', 'e', 'D0', 'i'); link('D0', 'o', 'D1', 'i'); link('D1', 'o', 'BA', 'e');
  link('UA', 'e', 'D2', 'i'); link('D2', 'o', 'D3', 'i'); link('D3', 'o', 'BA', 'e');
  s.permits = {};
  s.claims = {};
  s.equipmentLocks = {};
  s.personalLocks = {};
  s.topologyHash = computeTopologyHash(s.topology);
  return s;
}

async function captureError(fn: () => Promise<unknown>): Promise<SafetyCommandError> {
  try {
    await fn();
  } catch (err) {
    assert.ok(err instanceof SafetyCommandError, `Expected SafetyCommandError, got ${String(err)}`);
    return err;
  }
  return assert.fail('Expected a SafetyCommandError to be thrown');
}

async function rejectsCode(fn: () => Promise<unknown>, code: string, pattern?: RegExp): Promise<SafetyCommandError> {
  const err = await captureError(fn);
  assert.equal(err.code, code, err.message);
  if (pattern) assert.match(err.message, pattern);
  return err;
}

function block(text: string, marker: string): string {
  const lines = text.split('\n');
  const start = lines.findIndex((l) => l === marker);
  assert.ok(start >= 0, `missing manifest line ${JSON.stringify(marker)}`);
  const indent = marker.length - marker.trimStart().length;
  const out: string[] = [];
  for (const line of lines.slice(start + 1)) {
    if (line.trim() && line.length - line.trimStart().length <= indent) break;
    out.push(line);
  }
  return out.join('\n');
}

const items = (text: string) => text.split('\n').map((l) => l.trim()).filter((l) => l.startsWith('- ')).map((l) => l.slice(2).trim());

type ResolverHandler = ReturnType<typeof createResolverDefinitions>;
async function invoke(handler: ResolverHandler, functionKey: string, payload: unknown) {
  return (await handler({ call: { functionKey, payload }, context: {} as never } as never)) as {
    ok: boolean;
    code?: string;
    message?: string;
    data?: unknown;
    details?: Record<string, unknown>;
  };
}

interface FakeIssue {
  id: string;
  key: string;
  summary: string;
  statusName: string;
  statusCategoryKey: string;
  dueDate: string | null;
  restricted?: boolean;
  properties: Record<string, unknown>;
  comments: Array<{ id: string; body: unknown; properties: Array<{ key: string; value: unknown }> }>;
}

/** Unmocked harness: real engine + SafetyStore over in-memory KVS + JiraAdapter over a fake Jira REST driver. */
function makeHarness() {
  let seq = 100;
  let commentSeq = 0;
  const issuesById = new Map<string, FakeIssue>();
  const issuesByKey = new Map<string, FakeIssue>();
  const flags = { failComments: false, failPropertyPut: false };
  const calls: Array<{ method: string; kind: string; ref?: string }> = [];
  const LEAD = { accountId: 'acc-lead', displayName: 'Jordan Vance' };
  let currentUser = LEAD;
  const json = (status: number, body: unknown): JiraHttpResponse => ({
    ok: status >= 200 && status < 300,
    status,
    statusText: String(status),
    headers: { get: () => null },
    json: async () => body,
    text: async () => JSON.stringify(body),
  });
  const find = (ref: string) => issuesById.get(ref) ?? issuesByKey.get(ref);

  const driver = async (req: JiraHttpRequest): Promise<JiraHttpResponse> => {
    const method = (req.method ?? 'GET').toUpperCase();
    const path = req.path;
    if (method === 'GET' && path === '/rest/api/3/myself') return json(200, currentUser);
    if (method === 'GET' && path.startsWith('/rest/api/3/project/search')) {
      return json(200, {
        values: [
          { id: '10001', key: 'OPS', name: 'Hall 4 Operations', style: 'company-managed' },
          { id: '10002', key: 'PU', name: 'Process Unit 200', style: 'team-managed' },
          { id: '10003', key: 'MG', name: 'Substation 500 Grid', style: 'company-managed' },
        ],
      });
    }
    if (method === 'GET' && path.startsWith('/rest/api/3/mypermissions')) {
      return json(200, {
        permissions: Object.fromEntries(
          ['BROWSE_PROJECTS', 'CREATE_ISSUES', 'EDIT_ISSUES', 'SCHEDULE_ISSUES', 'TRANSITION_ISSUES'].map((k) => [k, { havePermission: true }]),
        ),
      });
    }
    if (method === 'GET' && /^\/rest\/api\/3\/issue\/createmeta\/[^/]+\/issuetypes/.test(path)) {
      return path.includes('/issuetypes/10001')
        ? json(200, { fields: [{ fieldId: 'summary', required: true }, { fieldId: 'duedate', required: false }] })
        : json(200, { issueTypes: [{ id: '10001', name: 'Task', subtask: false }] });
    }
    if (method === 'POST' && path === '/rest/api/3/issue') {
      seq += 1;
      const body = JSON.parse(req.body ?? '{}') as {
        fields?: { project?: { key?: string }; summary?: string };
        properties?: Array<{ key: string; value: unknown }>;
      };
      const id = String(10000 + seq);
      const key = `${body.fields?.project?.key ?? 'OPS'}-${seq}`;
      const issue: FakeIssue = {
        id, key, summary: body.fields?.summary ?? 'Untitled', statusName: 'To Do', statusCategoryKey: 'new', dueDate: null,
        properties: Object.fromEntries((body.properties ?? []).map((p) => [p.key, p.value])), comments: [],
      };
      issuesById.set(id, issue);
      issuesByKey.set(key, issue);
      return json(201, { id, key });
    }
    if (method === 'POST' && path === '/rest/api/3/issue/bulkfetch') {
      calls.push({ method, kind: 'bulkfetch' });
      const body = JSON.parse(req.body ?? '{}') as { issueIdsOrKeys?: string[] };
      const issues = (body.issueIdsOrKeys ?? [])
        .map(find)
        .filter((i): i is FakeIssue => Boolean(i && !i.restricted))
        .map((i) => ({
          id: i.id,
          key: i.key,
          fields: {
            summary: i.summary, duedate: i.dueDate,
            status: { name: i.statusName, statusCategory: { key: i.statusCategoryKey } },
            comment: { total: i.comments.length }, subtasks: [], issuelinks: [],
          },
        }));
      return json(200, { issues });
    }
    if (path.startsWith('/rest/api/3/jql/function/computation')) return json(200, { values: [] });

    const commentMatch = path.match(/^\/rest\/api\/3\/issue\/([^/]+)\/comment$/);
    if (commentMatch && method === 'POST') {
      calls.push({ method, kind: 'comment', ref: commentMatch[1] });
      const issue = find(commentMatch[1]);
      if (!issue || issue.restricted) return json(404, { errorMessages: ['Not found'] });
      if (flags.failComments) return json(500, { errorMessages: ['Comment service unavailable'] });
      const body = JSON.parse(req.body ?? '{}') as { body: unknown; properties?: Array<{ key: string; value: unknown }> };
      commentSeq += 1;
      issue.comments.push({ id: String(commentSeq), body: body.body, properties: body.properties ?? [] });
      return json(201, { id: String(commentSeq) });
    }

    const propMatch = path.match(/^\/rest\/api\/3\/issue\/([^/]+)\/properties\/([^/?]+)$/);
    if (propMatch) {
      const [, ref, propKey] = propMatch;
      calls.push({ method, kind: 'property', ref });
      const issue = find(ref);
      if (!issue || issue.restricted) return json(404, { errorMessages: ['Not found'] });
      if (method === 'GET') {
        return propKey in issue.properties ? json(200, { key: propKey, value: issue.properties[propKey] }) : json(404, { errorMessages: ['No prop'] });
      }
      if (method === 'PUT') {
        if (flags.failPropertyPut) return json(500, { errorMessages: ['Property store unavailable'] });
        issue.properties[propKey] = JSON.parse(req.body ?? '{}');
        return json(200, {});
      }
      if (method === 'DELETE') {
        delete issue.properties[propKey];
        return json(204, {});
      }
    }

    const issueMatch = path.split('?')[0].match(/^\/rest\/api\/3\/issue\/([^/?]+)$/);
    if (issueMatch) {
      const issue = find(issueMatch[1]);
      if (!issue || issue.restricted) return json(404, { errorMessages: ['Not found'] });
      if (method === 'GET') {
        return json(200, {
          id: issue.id, key: issue.key,
          fields: {
            summary: issue.summary, duedate: issue.dueDate,
            status: { name: issue.statusName, statusCategory: { key: issue.statusCategoryKey } }, subtasks: [], issuelinks: [],
          },
        });
      }
      if (method === 'PUT') return json(204, {});
      if (method === 'DELETE') {
        issuesById.delete(issue.id);
        issuesByKey.delete(issue.key);
        return json(204, {});
      }
    }
    return json(404, { errorMessages: [`Unhandled route ${method} ${path}`] });
  };

  let nowMs = Date.parse('2026-12-18T08:00:00.000Z');
  const kvs = new InMemoryKvsDriver();
  const store = new SafetyStore(kvs);
  const jira = new JiraAdapter(driver);
  const service = new SafetyCommandService({ store, jira, now: () => new Date((nowMs += 1)) });
  const actions = createSafetyActionHandlers(service);

  const property = (issueId: string) => issuesById.get(issueId)!.properties['com.zeroenergy.permit'] as JiraPermitEntityProperty;
  const receipts = (issueId: string) => issuesById.get(issueId)!.comments.map((c) =>
    c.properties.find((p) => p.key === RECEIPT_COMMENT_PROPERTY_KEY)!.value as { receiptId: string; milestone: string });

  async function seed(presetId: 'hall-4' | 'process-200' | 'microgrid-500', projectKey: string) {
    const seeded = await service.seedPresetSite({ presetId, projectKey });
    const siteId = seeded.site.snapshot.siteId;
    const cmd = async (commandId: string) => ({ siteId, commandId, expectedStamp: (await store.getSiteHead(siteId))!.stamp });
    const key = (permitId: string) => seeded.site.snapshot.permits[permitId].issueKey;
    const issueId = (permitId: string) => seeded.site.snapshot.permits[permitId].jiraIssueId;
    return { seeded, siteId, cmd, key, issueId };
  }

  return {
    LEAD, kvs, store, jira, service, actions, issuesById, flags, calls, seed, property, receipts,
    tick: (ms: number) => { nowMs += ms; },
    setUser: (user: { accountId: string; displayName: string }) => { currentUser = user; },
    restrict: (issueId: string, restricted: boolean) => { issuesById.get(issueId)!.restricted = restricted; },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// A. Pure engine proofs (browser-safe modules + physics)
// ---------------------------------------------------------------------------------------------------------------

test('A1. pureHash: synchronous SHA-256 and canonical JSON match node:crypto byte-for-byte (browser-safe proof digests)', () => {
  const samples = ['', 'abc', 'ZeroEnergy ⚡ 1910.147(d)(6) — Ω', '🔒 LOTO 🔓', 'x'.repeat(55), 'y'.repeat(56), 'z'.repeat(64),
    'q'.repeat(1000), 'lone \ud800 surrogate', 'tail surrogate \udc00'];
  for (const s of samples) {
    assert.equal(sha256HexSync(s), createHash('sha256').update(s, 'utf8').digest('hex'), JSON.stringify(s));
  }
  const value = { b: [3, { y: 1, x: 'é', u: undefined }], a: null, c: 1.5, d: -0 };
  assert.equal(hashCanonicalSync(value), hashCanonical(value));
});

test('A2. Menger certificate: Hall 4 P-201 k = 4 eligible-device-disjoint paths certify {QA, TB-1, VR, VS} globally optimal, deterministically', () => {
  const hall = buildHall4Fixture(opts);
  assert.equal(computeLogicalTopologyHashSync(hall.topology), hall.topologyHash);
  assert.equal(computeLogicalTopologyHashSync(hall.topology), computeTopologyHash(hall.topology));

  const plan = computeMinimumIsolation(hall, 'P-201', { nowIso });
  const cert = plan.certificate!;
  assert.deepEqual(cert.cutDeviceIds, ['QA', 'TB-1', 'VR', 'VS']);
  assert.equal(cert.k, 4);
  assert.equal(cert.paths.length, 4);
  assert.equal(cert.sufficient, true);
  assert.equal(cert.lowerBoundVerified, true);
  assert.equal(cert.optimalityCertified, true);
  assert.match(cert.proofDigest, /^[0-9a-f]{64}$/);
  const used = cert.paths.flatMap((p) => p.deviceIds.filter((d) => cert.eligibleDeviceIds.includes(d)));
  assert.equal(new Set(used).size, used.length, 'no two certificate paths may share an eligible device');
  for (const p of cert.paths) assert.equal(p.nodeIds.at(-1), 'P-201');

  const verdict = verifyIsolationCertificate(hall.topology, cert);
  assert.deepEqual(
    [verdict.valid, verdict.digestMatches, verdict.topologyHashMatches, verdict.sufficient, verdict.lowerBoundVerified, verdict.optimalityCertified],
    [true, true, true, true, true, true],
    verdict.reasons.join('; '),
  );
  assert.equal(verdict.recomputedDigest, cert.proofDigest);

  // Determinism: identical digest from a fresh build and from a reversed topology.
  assert.equal(computeMinimumIsolation(buildHall4Fixture(opts), 'P-201', { nowIso }).certificate!.proofDigest, cert.proofDigest);
  const shuffled = buildHall4Fixture(opts);
  shuffled.topology.nodes.reverse();
  shuffled.topology.edges.reverse();
  shuffled.topology.meters.reverse();
  assert.equal(computeMinimumIsolation(shuffled, 'P-201', { nowIso }).certificate!.proofDigest, cert.proofDigest);

  // Max-flow (Edmonds–Karp) equals the min eligible-vertex cut.
  const graph = buildProofGraph(hall.topology, proofGraphParams(hall));
  assert.equal(maxDisjointPaths(graph, cert.targetPorts).k, 4);

  // The permit evaluation carries a certificate for the permit's own locked isolators.
  const permitCert = evaluatePermit(hall, 'DC-102', { nowIso }).certificate!;
  assert.deepEqual(permitCert.cutDeviceIds, ['QA', 'TB-1', 'VR', 'VS']);
  assert.equal(permitCert.optimalityCertified, true);
  assert.equal(verifyIsolationCertificate(hall.topology, permitCert).valid, true);
});

test('A2b. Another permit’s claims cannot supply isolation credit for a shared device', () => {
  const hall = buildHall4Fixture(opts);
  const id = 'DC-102';
  for (const [key, claim] of Object.entries(hall.claims)) {
    if (claim.permitId === id && hall.equipmentLocks[claim.equipmentLockId].deviceId === 'TB-1') delete hall.claims[key];
  }
  const cert = evaluatePermit(hall, id, { nowIso }).certificate!;
  assert.deepEqual(cert.cutDeviceIds, ['QA', 'VR', 'VS']);
  assert.equal(cert.sufficient, false);
  assert.ok(evaluatePermit(hall, 'DC-101', { nowIso }).certificate!.cutDeviceIds.includes('TB-1'));
});

test('A3. Menger verifier fails closed on forged digests, forged sufficiency, dropped/overlapping paths, non-isolating devices and topology drift', () => {
  const hall = buildHall4Fixture(opts);
  const cert = computeMinimumIsolation(hall, 'P-201', { nowIso }).certificate!;
  const reseal = (c: IsolationCertificate): IsolationCertificate => {
    const { proofDigest: _digest, ...core } = c;
    return { ...core, proofDigest: computeCertificateDigest(core) };
  };
  const rejected = (c: IsolationCertificate, pattern: RegExp, topology = hall.topology) => {
    const v = verifyIsolationCertificate(topology, c);
    assert.equal(v.valid, false);
    assert.equal(v.optimalityCertified, false);
    assert.ok(v.reasons.some((r) => pattern.test(r)), v.reasons.join(' | '));
    return v;
  };
  rejected({ ...cert, cutDeviceIds: ['QA', 'TB-1', 'VR'] }, /digest/i);
  rejected(reseal({ ...cert, cutDeviceIds: ['QA', 'TB-1', 'VR'] }), /sufficiency does not re-verify/);
  rejected(reseal({ ...cert, paths: cert.paths.slice(1) }), /carries 3 path/);
  rejected(reseal({ ...cert, paths: [cert.paths[0], cert.paths[0], ...cert.paths.slice(2)] }), /.+/);
  rejected(reseal({ ...cert, eligibleDeviceIds: [...cert.eligibleDeviceIds, 'P-201'].sort() }), /P-201 is not an approved lockable isolating device/);
  rejected({ ...cert, schema: 'zeroenergy.forged/v0' } as unknown as IsolationCertificate, /Unsupported certificate schema/);

  const drifted = structuredClone(hall.topology);
  drifted.edges.push({ ...drifted.edges[0], id: 'bypass', from: { nodeId: 'UA', portId: 'e' }, to: { nodeId: 'BA', portId: 'e' } });
  const v = rejected(cert, /topology hash/i, drifted);
  assert.equal(v.topologyHashMatches, false);
});

test('A4. Honest negative certificates: Process 200 check-valve leak witness and Hall 4 unbreakable STUCK_CLOSED tie path verify but never certify', () => {
  const proc = buildProcess200Fixture(opts);
  const leak = certifyIsolation(proc, portsOf(proc, 'P1'), ['D1', 'V0', 'VS', 'VSR'], 'P1');
  assert.equal(leak.sufficient, false);
  assert.equal(leak.optimalityCertified, false);
  assert.ok(leak.leakWitness?.includes('CV') && leak.leakWitness.includes('VO'), String(leak.leakWitness));
  const leakVerdict = verifyIsolationCertificate(proc.topology, leak);
  assert.equal(leakVerdict.valid, true, leakVerdict.reasons.join('; '));
  assert.equal(leakVerdict.sufficient, false);
  assert.equal(leakVerdict.optimalityCertified, false);

  const hall = buildHall4Fixture(opts);
  hall.observations['TB-1'].fault = 'STUCK_CLOSED';
  const unbreakable = certifyIsolation(hall, portsOf(hall, 'P-201'), undefined, 'P-201');
  assert.equal(unbreakable.k, null);
  assert.ok(unbreakable.unbreakableWitness?.includes('TB-1'));
  assert.equal(unbreakable.unbreakableWitness?.at(-1), 'P-201');
  assert.equal(unbreakable.optimalityCertified, false);
  assert.equal(verifyIsolationCertificate(hall.topology, unbreakable).valid, true);
  assert.equal(computeMinimumIsolation(hall, 'P-201', { nowIso }).status, 'CANNOT_ISOLATE');
});

test('A5. Exact k = 2 Double-Block-and-Bleed: series pairs prove DBB with |cut| = 2k; presets expose the unavoidable single barriers', () => {
  const s = dbbNetwork();
  const single = computeMinimumIsolation(s, 'BA', { nowIso });
  assert.equal(single.status, 'OPTIMAL');
  assert.deepEqual(single.isolators.map((i) => i.deviceId), ['D1', 'D3']);
  assert.equal(single.doubleBlockProven, false);

  const dbb = computeMinimumIsolation(s, 'BA', { nowIso, minBarriers: 2 });
  assert.equal(dbb.status, 'OPTIMAL');
  assert.equal(dbb.minBarriers, 2);
  assert.deepEqual(dbb.isolators.map((i) => i.deviceId), ['D0', 'D1', 'D2', 'D3']);
  assert.equal(dbb.doubleBlockProven, true);
  assert.deepEqual(dbb.unavoidableSingleBarriers, []);
  assert.equal(dbb.certificate!.minBarriers, 2);
  assert.equal(dbb.certificate!.k, 2);
  assert.equal(dbb.certificate!.optimalityCertified, true);
  const dbbVerdict = verifyIsolationCertificate(s.topology, dbb.certificate!);
  assert.equal(dbbVerdict.optimalityCertified, true, dbbVerdict.reasons.join('; '));

  const hall = computeMinimumIsolation(buildHall4Fixture(opts), 'P-201', { nowIso, minBarriers: 2 });
  assert.equal(hall.doubleBlockProven, false);
  assert.deepEqual(hall.isolators.map((i) => i.deviceId), ['QA', 'TB-1', 'VR', 'VS']);
  assert.deepEqual(hall.unavoidableSingleBarriers, ['QA', 'TB-1', 'VR', 'VS']);
  const proc = computeMinimumIsolation(buildProcess200Fixture(opts), 'P1', { nowIso, minBarriers: 2 });
  assert.equal(proc.doubleBlockProven, false);
  assert.deepEqual(proc.unavoidableSingleBarriers, ['BY=FAILED_OPEN', 'CV', 'V0', 'VO', 'VS', 'VSR']);
  const mg = buildMicrogrid500Fixture(opts);
  assert.deepEqual(computeMinimumIsolation(mg, 'PV-INV', { nowIso, minBarriers: 2 }).unavoidableSingleBarriers, ['CB-PV', 'DC-PV', 'PLC-ESTOP']);
  assert.deepEqual(computeMinimumIsolation(mg, 'MV-LINE', { nowIso, minBarriers: 2 }).unavoidableSingleBarriers, ['CB-BESS']);
});

test('A6. Observed-vs-proof divergence exposes check valve CV reverse leakage on Process 200 and stays silent on Hall 4', () => {
  const div = computeMinimumIsolation(buildProcess200Fixture(opts), 'P1', { nowIso }).observedVsProofDivergence!;
  assert.equal(div.diverges, true);
  assert.deepEqual(div.witnessPath, ['H', 'VO', 'CV', 'P1']);
  assert.deepEqual(div.differingDevices, ['CV']);
  assert.deepEqual(div.observedCutDeviceIds, ['D1', 'V0', 'VS', 'VSR']);
  assert.match(div.explanation, /check valve CV/);
  assert.match(div.explanation, /requires VO/);
  assert.equal(computeMinimumIsolation(buildHall4Fixture(opts), 'P-201', { nowIso }).observedVsProofDivergence?.diverges, false);
});

test('A7. Physics decay gate: CAP-DC RC discharge (τ = 1.5 s) and A4/AS/AH placards gate exact-zero plausibility with live countdowns', () => {
  const mg = buildMicrogrid500Fixture(opts);
  const cap = mg.topology.residuals.find((r) => r.id === 'CAP-DC')!;
  assert.deepEqual(cap.discharge, { kind: 'EXPONENTIAL', tauMinSeconds: 1.5, initialValue: 800 });
  assert.equal(zeroDisplayEpsilon(1), 0.05);
  assert.equal(zeroDisplayEpsilon(0), 0.5);
  assert.ok(Math.abs(dischargeDurationSeconds(cap, 1)! - 1.5 * Math.log(800 / 0.05)) < 1e-9);

  const t0 = Date.parse('2026-12-18T10:00:00.000Z');
  const early = evaluateResidualDecay(cap, t0, t0 + 3000, 1);
  assert.deepEqual(
    [early.attainable, early.modeledResidualValue, early.remainingSeconds, early.earliestZeroAt],
    [false, 108.3, 11.521, '2026-12-18T10:00:14.521Z'],
  );
  assert.match(early.explanation, /108\.3 V/);
  const late = evaluateResidualDecay(cap, t0, t0 + 15000, 1);
  assert.deepEqual([late.attainable, late.modeledResidualValue, late.remainingSeconds], [true, 0, 0]);
  const closed = evaluateResidualDecay(cap, null, t0 + 15000, 1);
  assert.deepEqual([closed.attainable, closed.earliestZeroAt, closed.modeledResidualValue], [false, null, 800]);

  const hall = buildHall4Fixture(opts);
  const a4 = hall.topology.residuals.find((r) => r.id === 'A4')!;
  assert.deepEqual(a4.discharge, { kind: 'PLACARD', waitSeconds: 8 });
  assert.equal(evaluateResidualDecay(a4, t0, t0 + 7999, 1).attainable, false);
  assert.equal(evaluateResidualDecay(a4, t0, t0 + 8000, 1).attainable, true);
  const { discharge: _model, ...noModel } = a4;
  assert.equal(evaluateResidualDecay(noModel, t0, t0, 1).attainable, true);
  const proc = buildProcess200Fixture(opts);
  assert.deepEqual(proc.topology.residuals.map((r) => [r.id, r.discharge]),
    [['AS', { kind: 'PLACARD', waitSeconds: 6 }], ['AH', { kind: 'PLACARD', waitSeconds: 6 }]]);

  // freshZero / reachability: a "0.0" taken before the placard elapses cannot clear A4; one taken after does.
  const opened = '2026-12-18T09:20:00.000Z';
  vent(hall, 'BV4', 'A4', opened);
  zero(hall, 'DC-102', 'MG', plus(opened, 3000));
  assert.deepEqual(evaluateReachability(hall, 'PROOF', { nowIso: plus(opened, 3000) }).unresolvedResidualIds, ['A4']);
  const [countdown] = residualDecayStatuses(hall, Date.parse(plus(opened, 3000)), ['A4']);
  assert.deepEqual(
    [countdown.residualId, countdown.dischargeKind, countdown.attainable, countdown.remainingSeconds, countdown.bleedOpenedAt],
    ['A4', 'PLACARD', false, 5, opened],
  );
  assert.equal(evaluatePermit(hall, 'DC-102', { nowIso: plus(opened, 3000) }).residualDecay?.[0]?.residualId, 'A4');
  zero(hall, 'DC-102', 'MG', plus(opened, 9000));
  assert.deepEqual(evaluateReachability(hall, 'PROOF', { nowIso: plus(opened, 9000) }).unresolvedResidualIds, []);
});

test('A8. OSHA 1910.147(d)(5)(ii): fresh evidence gates ENTRY to WORK_ACTIVE; active work never expires on the 60-minute clock unless a residual can re-accumulate', () => {
  const later = plus(nowIso, 2 * 3600_000);
  const hall = buildHall4Fixture(opts);
  for (const id of ['DC-101', 'DC-103']) {
    const ev = evaluatePermit(hall, id, { nowIso: later });
    assert.deepEqual(
      [ev.effectiveState, ev.zeroEnergyVerified, ev.hasActiveHazard, ev.evidenceSustained, ev.missingMeterIds],
      ['WORK_ACTIVE', true, false, true, []],
      id,
    );
    assert.equal(ev.gate?.workActiveAllowed, true);
    assert.equal(ev.gate?.validUntilMs, null);
  }

  const entry = buildHall4Fixture(opts);
  entry.permits['DC-101'].phase = 'ZERO_ENERGY_VERIFIED';
  const stale = evaluatePermit(entry, 'DC-101', { nowIso: later });
  assert.equal(stale.zeroEnergyVerified, false);
  assert.equal(stale.evidenceSustained, false);
  assert.deepEqual(stale.missingMeterIds, ['MA']);
  assert.equal(stale.canTransitionTo.WORK_ACTIVE.allowed, false);
  assert.equal(stale.gate?.workActiveAllowed, false);

  const work = buildHall4Fixture(opts);
  vent(work, 'BV4', 'A4');
  zero(work, 'DC-102', 'ME');
  zero(work, 'DC-102', 'MG');
  work.permits['DC-102'].phase = 'WORK_ACTIVE';
  assert.equal(evaluatePermit(work, 'DC-102', { nowIso }).zeroEnergyVerified, true);
  const expired = evaluatePermit(work, 'DC-102', { nowIso: later });
  assert.equal(expired.zeroEnergyVerified, false, 'A4 can re-accumulate, so expired evidence fails closed');
  assert.equal(expired.evidenceSustained, false);
  assert.equal(expired.gate?.workActiveAllowed, false);
  work.topology.residuals.find((r) => r.id === 'A4')!.reaccumulationPossible = false;
  const sustained = evaluatePermit(work, 'DC-102', { nowIso: later });
  assert.deepEqual([sustained.zeroEnergyVerified, sustained.evidenceSustained, sustained.gate?.validUntilMs], [true, true, null]);

  const prop = buildPermitEntityProperty(hall, evaluatePermit(hall, 'DC-102', { nowIso }), 'audit', nowIso);
  assert.equal(prop.gate?.workActiveAllowed, false);
  assert.match(prop.gate!.reason, /^Permit DC-102 is ISOLATION_LOCKED; WORK_ACTIVE requires ZERO_ENERGY_VERIFIED first/);
});

test('A9. Open-bleed blowout & bolted-ground guard: simulateSwitchAction refuses re-pressurizing BV4 and energizing engaged GND-DC, independent of permits', () => {
  const hall = buildHall4Fixture(opts);
  retire(hall, 'DC-102', ['VS', 'VR']);
  hall.observations.BV4 = { ...hall.observations.BV4, position: 'OPEN' };
  const blowout = simulateSwitchAction(hall, [{ deviceId: 'VR', desiredPosition: 'OPEN' }], { nowIso });
  assert.equal(blowout.decision, 'BLOCKED');
  assert.equal(blowout.allBlockingPermits.length, 0, 'refusal is independent of active permits');
  assert.deepEqual(blowout.bleedBlowoutHazards?.map((h) => [h.bleedDeviceId, h.residualId, h.carrier, h.witness]), [
    ['BV4', 'A4', 'PRESSURIZED_GLYCOL', ['CDU4', 'VR', 'P-201', 'A4', 'BV4']],
  ]);
  assert.match(blowout.bleedBlowoutHazards![0].summary, /^Pressurized blowout/);
  hall.observations.BV4 = { ...hall.observations.BV4, position: 'CLOSED' };
  assert.equal(simulateSwitchAction(hall, [{ deviceId: 'VR', desiredPosition: 'OPEN' }], { nowIso }).decision, 'NO_MODELED_CONFLICT');

  const mg = buildMicrogrid500Fixture(opts);
  retire(mg, 'MG-302', ['CB-PV', 'DC-PV']);
  mg.observations['GND-DC'] = { ...mg.observations['GND-DC'], position: 'OPEN' };
  const bolted = simulateSwitchAction(mg, [{ deviceId: 'CB-PV', desiredPosition: 'CLOSED' }], { nowIso });
  assert.equal(bolted.decision, 'BLOCKED');
  const [fault] = bolted.bleedBlowoutHazards!;
  assert.deepEqual([fault.bleedDeviceId, fault.residualId, fault.carrier, fault.witness.slice(-3)], ['GND-DC', 'CAP-DC', 'ELECTRICAL_DC', ['PV-INV', 'CAP-DC', 'GND-DC']]);
  assert.match(fault.summary, /^Bolted ground fault/);
  mg.observations['GND-DC'] = { ...mg.observations['GND-DC'], position: 'CLOSED' };
  assert.equal(simulateSwitchAction(mg, [{ deviceId: 'CB-PV', desiredPosition: 'CLOSED' }], { nowIso }).decision, 'NO_MODELED_CONFLICT');
});

test('A9b. An open BV4 blowout remains blocked after VR closes again', () => {
  const hall = buildHall4Fixture(opts);
  retire(hall, 'DC-102', ['VS', 'VR']);
  hall.observations.BV4.position = 'OPEN';
  const transient = simulateSwitchAction(hall, [
    { deviceId: 'VR', desiredPosition: 'OPEN' }, { deviceId: 'VR', desiredPosition: 'CLOSED' },
  ], { nowIso });
  assert.equal(transient.decision, 'BLOCKED');
  assert.deepEqual(transient.bleedBlowoutHazards?.map(h => h.witness), [['CDU4', 'VR', 'P-201', 'A4', 'BV4']]);
});

test('A9c. An engaged ground fault remains blocked after CB-PV opens again', () => {
  const mg = buildMicrogrid500Fixture(opts);
  retire(mg, 'MG-302', ['CB-PV', 'DC-PV']);
  mg.observations['GND-DC'].position = 'OPEN';
  const interrupted = simulateSwitchAction(mg, [
    { deviceId: 'CB-PV', desiredPosition: 'CLOSED' }, { deviceId: 'CB-PV', desiredPosition: 'OPEN' },
  ], { nowIso });
  assert.equal(interrupted.decision, 'BLOCKED');
  assert.deepEqual(interrupted.bleedBlowoutHazards?.map(h => h.witness), [
    ['BESS-DC', 'INV-1', 'BUS-480', 'CB-PV', 'PV-INV', 'CAP-DC', 'GND-DC'],
  ]);
});

test('A10. Runbook physics: shared-lock verification titles, rated Live-Dead-Live proving voltages, decay waits and port-derived in-series arc-flash guard', () => {
  const hall = composeSwitchingRunbook(buildHall4Fixture(opts), 'P-201', 'BOTH', { nowIso });
  const titles = hall.isolationSteps.map((s) => s.actionTitle);
  assert.match(titles[0], /^Verify Shared Lock \(QA\b.*\) & Affix Personal Lock$/);
  assert.match(titles[1], /^Verify Shared Lock \(TB-1\b.*\) & Affix Personal Lock$/);
  assert.ok(titles.some((t) => t.startsWith('Verify Shared Lock (QA, TB-1) & Affix Personal Lock')), titles.join(' | '));

  const mg = buildMicrogrid500Fixture(opts);
  assert.deepEqual(mg.topology.meters.map((m) => [m.id, nominalLiveTestReading(mg, m).reading]).sort(),
    [['M-13K', '13800.0'], ['M-480', '480.0'], ['M-DC', '800.0']]);
  assert.match(nominalLiveTestReading(mg, mg.topology.meters.find((m) => m.id === 'M-DC')!).label, /800V DC/);
  const mv = composeSwitchingRunbook(mg, 'MV-LINE', 'ISOLATE', { nowIso });
  assert.equal(mv.status, 'PROVEN');
  const m13k = mv.steps.find((s) => s.meterId === 'M-13K')!;
  assert.equal(m13k.requiresLiveDeadLive, true);
  assert.match(m13k.instruction, /13800\.0 V/);
  const pv = composeSwitchingRunbook(mg, 'PV-INV', 'BOTH', { nowIso });
  assert.match(pv.isolationSteps.find(s => s.deviceId === 'GND-DC')!.proofNote, /Ground engaged at GND-DC/);
  assert.match(pv.restorationSteps.find(s => s.deviceId === 'GND-DC')!.proofNote, /Ground disengaged at GND-DC/);
  assert.equal(pv.status, 'PROVEN');
  assert.match(pv.steps.find((s) => s.meterId === 'M-DC')!.proofNote, /800\.0 V proving source after waiting for modeled stored-energy decay/);
  assert.match(pv.steps.find((s) => s.meterId === 'M-480')!.proofNote, /480\.0 V proving source/);

  const step = (stepNumber: number, deviceId: string): RunbookStep => ({
    stepNumber, phase: 'ISOLATE', category: 'ISOLATE_SWITCH', deviceId, targetPosition: 'OPEN', actionTitle: 'Open ' + deviceId,
    instruction: '', oshaReference: '', intermediateProofStatus: 'UNKNOWN', proofNote: '', witnessPaths: [],
  });
  const proc = buildProcess200Fixture(opts);
  proc.observations.D1 = { ...proc.observations.D1, position: 'CLOSED' };
  delete proc.equipmentLocks['EL-D1'];
  for (const [id, claim] of Object.entries(proc.claims)) if (!proc.equipmentLocks[claim.equipmentLockId]) delete proc.claims[id];
  const unsafe = verifyRunbookStepOrder(proc, 'P1', [step(1, 'D1'), step(2, 'Q1')], { nowIso });
  assert.ok(unsafe.blockingReasons.some((r) => /Arc-flash sequence violation: non-load-break disconnect D1 .*\[Q1\]/.test(r)), unsafe.blockingReasons.join(' | '));
  const safe = verifyRunbookStepOrder(proc, 'P1', [step(1, 'Q1'), step(2, 'D1')], { nowIso });
  assert.equal(safe.blockingReasons.some((r) => /Arc-flash/.test(r)), false, safe.blockingReasons.join(' | '));
  // CB-PV is not in series with DC-PV (PLC-ESTOP open): opening DC-PV first is not an arc-flash violation.
  const pvSite = buildMicrogrid500Fixture(opts);
  retire(pvSite, 'MG-302', ['CB-PV', 'DC-PV']);
  pvSite.observations['CB-PV'] = { ...pvSite.observations['CB-PV'], position: 'CLOSED' };
  pvSite.observations['DC-PV'] = { ...pvSite.observations['DC-PV'], position: 'CLOSED' };
  const parallel = verifyRunbookStepOrder(pvSite, 'PV-INV', [step(1, 'DC-PV'), step(2, 'CB-PV')], { nowIso });
  assert.equal(parallel.allProven, true, parallel.blockingReasons.join(' | '));
});

test('A11. Extended N-1 (source/conversion outages, STUCK_CLOSED open valves), SIMOPS lock holdover envelopes, labels and discharge validation', () => {
  const proc = analyzeN1Resilience(buildProcess200Fixture(opts), { nowIso });
  assert.equal(proc.deviceImpacts.length, 12);
  assert.equal(proc.evaluatedFaultCount, 13, 'open inlet valve VI is swept for FAILED_OPEN and STUCK_CLOSED');
  assert.equal(proc.deviceImpacts.find((d) => d.deviceId === 'U')?.faultMode, 'SOURCE_OUTAGE');
  const hallDefault = analyzeN1Resilience(buildHall4Fixture(opts), { nowIso });
  assert.equal(hallDefault.evaluatedFaultCount, 10);
  assert.deepEqual(['UA', 'UB', 'UPS-A', 'UPS-B'].map((id) => hallDefault.deviceImpacts.find((d) => d.deviceId === id)?.faultMode),
    ['SOURCE_OUTAGE', 'SOURCE_OUTAGE', 'SOURCE_OUTAGE', 'SOURCE_OUTAGE']);

  // A critical, single-fed cooling pump: the open supply valve seizing shut is the worst credible fault.
  const cooling = buildHall4Fixture(opts);
  retire(cooling, 'DC-102', ['VS', 'VR']);
  cooling.observations.VS = { ...cooling.observations.VS, position: 'OPEN' };
  cooling.topology.nodes.find((n) => n.id === 'P-201')!.criticality = 8;
  const coolingReport = analyzeN1Resilience(cooling, { nowIso });
  assert.equal(coolingReport.evaluatedFaultCount, 11);
  const vs = coolingReport.deviceImpacts.find((d) => d.deviceId === 'VS')!;
  assert.deepEqual([vs.faultMode, vs.classification, vs.blackoutLoadIds], ['STUCK_CLOSED', 'SPOF_LOAD_BLACKOUT', ['P-201']]);

  const hall = buildHall4Fixture(opts);
  assert.deepEqual(turnaroundEnvelope(hall), { releaseMinute: 480, deadlineMinute: 720 });
  const plan = evaluateAndRepairSimops(hall);
  const envelopes = plan.lockHoldoverEnvelopes!;
  assert.deepEqual(envelopes.map((e) => [e.deviceId, e.permitIds, e.minStartMinute, e.maxEndMinute, e.holdMinutes]), [
    ['QA', ['DC-101', 'DC-102', 'DC-103'], 480, 660, 180],
    ['TB-1', ['DC-101', 'DC-102', 'DC-103'], 480, 660, 180],
  ]);
  assert.deepEqual(envelopes[1].restorationConflicts.map((c) => [c.permitId, c.restoreAtMinute, c.heldUntilMinute, c.waitMinutes, c.heldByPermitIds]), [
    ['DC-101', 600, 660, 60, ['DC-102']],
    ['DC-103', 600, 660, 60, ['DC-102']],
  ]);

  const label = (snap: SiteSnapshot, id: string) => snap.topology.nodes.find((n) => n.id === id)!.label;
  assert.deepEqual(['QA', 'QB', 'TB-1', 'BA', 'R4', 'P-201', 'VS', 'VR', 'A4', 'BV4', 'MG'].map((id) => label(hall, id)), [
    'Bus A Main Breaker', 'Bus B Reserve Breaker', 'Bus A–B Tie Breaker', '480V Busbar A', 'AI GPU Rack R4 (2N)',
    'CDU Primary Glycol Pump', 'Supply Header Valve', 'Return Header Valve', 'Glycol Accumulator A4', 'Accumulator Bleed Valve',
    'Loop Pressure Gauge',
  ]);
  const process = buildProcess200Fixture(opts);
  assert.deepEqual(['V0', 'VI', 'BY', 'VO', 'CV', 'BS', 'BH', 'P1'].map((id) => label(process, id)), [
    'Hydrocarbon Main Header Valve', 'Pump Inlet Isolation Valve', 'Hydrocarbon Bypass Valve', 'Discharge Isolation Valve',
    'Discharge Check Valve', 'Steam Bleed Valve', 'Hydrocarbon Bleed Valve', 'Jacketed Hydrocarbon Pump P1',
  ]);

  assert.equal(validateTopology(hall.topology).ok, true);
  for (const bad of [{ kind: 'PLACARD', waitSeconds: -1 }, { kind: 'EXPONENTIAL', tauMinSeconds: 0, initialValue: 800 },
    { kind: 'EXPONENTIAL', tauMinSeconds: 1.5, initialValue: -5 }, { kind: 'BOGUS' }]) {
    const t = structuredClone(hall.topology);
    (t.residuals[0] as { discharge?: unknown }).discharge = bad;
    const result = validateTopology(t);
    assert.equal(result.ok, false, JSON.stringify(bad));
    assert.match(result.ok ? '' : result.errors.join(' '), /discharge/i);
  }
});

// ---------------------------------------------------------------------------------------------------------------
// S. Unmocked service integration (real engine + SafetyStore + JiraAdapter over a fake Jira REST driver)
// ---------------------------------------------------------------------------------------------------------------

test('S1. Decay gate: premature 0.0 V on CAP-DC is refused (EVIDENCE_IMPLAUSIBLE), audited on the SHA-256 chain, replayed idempotently, and accepted after the RC decay', async () => {
  const h = makeHarness();
  const { siteId, cmd, issueId } = await h.seed('microgrid-500', 'MG');
  await h.service.toggleBleedValve({ ...(await cmd('vent-gnd')), deviceId: 'GND-DC', desiredPosition: 'OPEN' });
  const countdown = (await h.service.getSiteState({ siteId })).residualDecay?.find((s) => s.residualId === 'CAP-DC');
  assert.equal(countdown?.dischargeKind, 'EXPONENTIAL');
  assert.equal(countdown?.attainable, false);
  assert.ok(countdown!.remainingSeconds > 14 && countdown!.remainingSeconds <= 14.521, String(countdown?.remainingSeconds));

  const meterReq = (meterId: string) => ({ permitId: 'MG-302', meterId, reading: '0.0', instrumentId: 'FLUKE-1587' });
  await h.service.recordMeterEvidence({ ...(await cmd('m480')), ...meterReq('M-480') });
  h.tick(3000);
  const revisionBefore = (await h.store.getSiteHead(siteId))!.revision;
  const refusal = await rejectsCode(
    async () => h.service.recordMeterEvidence({ ...(await cmd('mdc-early')), ...meterReq('M-DC') }),
    'EVIDENCE_IMPLAUSIBLE',
    /CAP-DC exponential discharge/,
  );
  const details = refusal.details as { modeledResidualValue: number; remainingSeconds: number; bleedOpenedAt: string; residualId: string };
  assert.equal(details.residualId, 'CAP-DC');
  assert.ok(details.modeledResidualValue > 100 && details.modeledResidualValue < 115, String(details.modeledResidualValue));
  assert.ok(details.remainingSeconds > 11 && details.remainingSeconds < 11.6, String(details.remainingSeconds));

  const ledger = await h.service.getAuditLedger({ siteId });
  const event = ledger.events.at(-1)!;
  assert.equal(event.body.eventType, 'EVIDENCE_IMPLAUSIBLE');
  assert.equal(event.body.details?.modeledResidualValue, details.modeledResidualValue);
  assert.equal(event.body.details?.remainingSeconds, details.remainingSeconds);
  assert.equal(ledger.verification.valid, true);
  assert.equal((await h.store.getSiteHead(siteId))!.revision, revisionBefore + 1);
  const view = await h.service.getSiteState({ siteId });
  const cap = view.snapshot.topology.residuals.find((r) => r.id === 'CAP-DC')!;
  assert.equal(evaluateResidualDecay(cap, details.bleedOpenedAt, Date.parse(event.body.timestamp), 1).modeledResidualValue, details.modeledResidualValue);
  assert.deepEqual(view.snapshot.meters['M-DC'] ?? [], [], 'refused evidence is never stored');
  assert.equal(view.permitEvaluations['MG-302'].zeroEnergyVerified, false);

  // Idempotent replay of the refused command rethrows the same structured refusal without a new event.
  await rejectsCode(() => h.service.recordMeterEvidence({ siteId, commandId: 'mdc-early', expectedStamp: 'stale', ...meterReq('M-DC') }), 'EVIDENCE_IMPLAUSIBLE');
  assert.equal((await h.store.getSiteHead(siteId))!.revision, revisionBefore + 1);
  // The resolver surfaces the structured physics refusal.
  const resolver = createResolverDefinitions(h.service);
  const viaResolver = await invoke(resolver, RESOLVER_METHODS.recordMeterEvidence, { ...(await cmd('mdc-resolver')), ...meterReq('M-DC') });
  assert.equal(viaResolver.ok, false);
  assert.equal(viaResolver.code, 'EVIDENCE_IMPLAUSIBLE');
  assert.equal(viaResolver.details?.residualId, 'CAP-DC');

  h.tick(12_000);
  const accepted = await h.service.recordMeterEvidence({ ...(await cmd('mdc-late')), ...meterReq('M-DC') });
  assert.equal(accepted.permitEvaluations['MG-302'].zeroEnergyVerified, true);
  assert.equal(accepted.snapshot.permits['MG-302'].phase, 'ZERO_ENERGY_VERIFIED');
  assert.deepEqual(h.receipts(issueId('MG-302')).map((r) => r.milestone), ['ZERO_ENERGY_VERIFIED']);
  const adf = JSON.stringify(h.issuesById.get(issueId('MG-302'))!.comments[0].body);
  assert.match(adf, /ZeroEnergy Evidence Receipt — Zero Energy Verified/);
  assert.match(adf, /M-DC/);
  assert.equal((await h.service.getAuditLedger({ siteId })).verification.valid, true);
});

test('S2. Restoration lifecycle: gate projection, decay-gated verification, statutory receipts, RESTORED, releaseEquipmentLock, live blowout refusal and 60-minute non-expiry', async () => {
  const h = makeHarness();
  const { siteId, cmd, issueId } = await h.seed('hall-4', 'OPS');
  const gate = (permitId: string) => h.property(issueId(permitId)).gate!;
  assert.deepEqual([gate('DC-101').workActiveAllowed, gate('DC-101').validUntilMs], [true, null]);
  assert.match(gate('DC-101').proofDigest!, /^[0-9a-f]{64}$/);
  assert.equal(gate('DC-102').workActiveAllowed, false);
  assert.match(gate('DC-102').reason, /ISOLATION_LOCKED/);

  await rejectsCode(async () => h.service.releaseEquipmentLock({ ...(await cmd('rel-qa')), deviceId: 'QA' }), 'GUARD_BLOCKED', /Equipment lock release refused on QA/);
  await rejectsCode(async () => h.service.releaseEquipmentLock({ ...(await cmd('rel-qb')), deviceId: 'QB' }), 'GUARD_BLOCKED', /no active equipment lock/);
  await rejectsCode(async () => h.service.releaseEquipmentLock({ ...(await cmd('rel-ba')), deviceId: 'BA' }), 'VALIDATION_ERROR');

  const meter = (meterId: string) => ({ permitId: 'DC-102', meterId, reading: '0.0', instrumentId: meterId === 'ME' ? 'FLUKE-87V' : 'ASHCROFT-1' });
  await h.service.toggleBleedValve({ ...(await cmd('vent')), deviceId: 'BV4', desiredPosition: 'OPEN' });
  await h.service.recordMeterEvidence({ ...(await cmd('me')), ...meter('ME') });
  h.tick(2000);
  await rejectsCode(async () => h.service.recordMeterEvidence({ ...(await cmd('mg-early')), ...meter('MG') }), 'EVIDENCE_IMPLAUSIBLE', /A4 placard requires 8 s/);
  h.tick(8000);
  const verified = await h.service.recordMeterEvidence({ ...(await cmd('mg')), ...meter('MG') });
  assert.equal(verified.snapshot.permits['DC-102'].phase, 'ZERO_ENERGY_VERIFIED');
  assert.equal(gate('DC-102').workActiveAllowed, true);
  assert.equal(typeof gate('DC-102').validUntilMs, 'number');
  const work = await h.service.transitionPermitPhase({ ...(await cmd('work')), permitId: 'DC-102', targetPhase: 'WORK_ACTIVE' });
  assert.equal(work.permitEvaluations['DC-102'].effectiveState, 'WORK_ACTIVE');
  await h.service.transitionPermitPhase({ ...(await cmd('clear')), permitId: 'DC-102', targetPhase: 'CLEARANCE_REQUESTED' });
  await h.service.releasePersonalLock({ ...(await cmd('release')), permitId: 'DC-102' });
  await rejectsCode(async () => h.service.releaseEquipmentLock({ ...(await cmd('rel-vs-early')), deviceId: 'VS' }), 'GUARD_BLOCKED');
  const restored = await h.service.transitionPermitPhase({ ...(await cmd('restore')), permitId: 'DC-102', targetPhase: 'RESTORED' });
  assert.equal(restored.snapshot.permits['DC-102'].phase, 'RESTORED');
  assert.deepEqual(h.receipts(issueId('DC-102')).map((r) => r.milestone), ['ZERO_ENERGY_VERIFIED', 'WORK_ACTIVE', 'RESTORED']);

  const relVs = await h.service.releaseEquipmentLock({ ...(await cmd('rel-vs')), deviceId: 'VS' });
  assert.equal(relVs.snapshot.observations.VS.position, 'CLOSED');
  assert.ok(relVs.snapshot.equipmentLocks['EL-VS'].removedAt);
  assert.equal(relVs.deviceLocks.VS?.lockCount ?? 0, 0);
  const relEvent = (await h.service.getAuditLedger({ siteId })).events.at(-1)!;
  assert.equal(relEvent.body.eventType, 'EQUIPMENT_LOCK_RELEASED');
  assert.deepEqual(relEvent.body.details, { deviceId: 'VS', equipmentLockIds: ['EL-VS'], fromPosition: 'LOCKED_CLOSED', toPosition: 'CLOSED', scope: 'EQUIPMENT_LOCK' });
  const replay = await h.service.releaseEquipmentLock({ siteId, deviceId: 'VS', commandId: 'rel-vs', expectedStamp: 'stale' });
  assert.equal(replay.snapshot.revision, relVs.snapshot.revision);
  await rejectsCode(async () => h.service.releaseEquipmentLock({ ...(await cmd('rel-vs-again')), deviceId: 'VS' }), 'GUARD_BLOCKED', /no active equipment lock/);
  await h.service.releaseEquipmentLock({ ...(await cmd('rel-vr')), deviceId: 'VR' });
  await rejectsCode(async () => h.service.releaseEquipmentLock({ ...(await cmd('rel-qa-2')), deviceId: 'QA' }), 'GUARD_BLOCKED');

  // BV4 is still OPEN: re-pressurizing through VR is a pressurized blowout and must be refused live.
  const simulated = await h.actions.simulateSwitchActionHandler({ siteId, deviceId: 'VR', desiredPosition: 'OPEN' });
  assert.deepEqual([simulated.decision, simulated.blockingPermitCount, simulated.witnessPath], ['BLOCKED', 0, 'CDU4 -> VR -> P-201 -> A4 -> BV4']);
  const blowout = await rejectsCode(
    async () => h.service.operateUnlockedDevice({ ...(await cmd('vr-open')), deviceId: 'VR', desiredPosition: 'OPEN' }),
    'GUARD_BLOCKED',
    /Pressurized blowout/,
  );
  const hazards = blowout.details?.bleedBlowoutHazards as Array<{ bleedDeviceId: string; witness: string[] }>;
  assert.deepEqual(hazards.map((hz) => [hz.bleedDeviceId, hz.witness]), [['BV4', ['CDU4', 'VR', 'P-201', 'A4', 'BV4']]]);
  await h.service.toggleBleedValve({ ...(await cmd('close-bv4')), deviceId: 'BV4', desiredPosition: 'CLOSED' });
  const reopened = await h.service.operateUnlockedDevice({ ...(await cmd('vr-open-2')), deviceId: 'VR', desiredPosition: 'OPEN' });
  assert.equal(reopened.snapshot.observations.VR.position, 'OPEN');

  // 60-minute timebomb: DC-101 (no re-accumulating residual) is still WORK_ACTIVE and verified 2 h later.
  h.tick(2 * 3600_000);
  const later = await h.service.getSiteState({ siteId });
  const dc101 = later.permitEvaluations['DC-101'];
  assert.deepEqual([dc101.effectiveState, dc101.zeroEnergyVerified, dc101.hasActiveHazard, dc101.evidenceSustained], ['WORK_ACTIVE', true, false, true]);
  assert.match((await h.service.resolveIssueContextStatus(issueId('DC-101'))).status.value.label, /^SHARED LOCK/);
  assert.equal((await h.service.getAuditLedger({ siteId })).verification.valid, true);
});

test('S3. OSHA 1910.147(e)(3) single-source enforcement: self-E3 blocked, statutory gates, return-to-work hold blocks re-locking and handover until acknowledged', async () => {
  const h = makeHarness();
  const { siteId, cmd, issueId } = await h.seed('hall-4', 'OPS');
  const BOB = { accountId: 'acc-bob', displayName: 'Bob Okafor' };
  const handed = await h.service.performShiftHandover({
    ...(await cmd('ho-1')), permitId: 'DC-102', incomingAccountId: BOB.accountId, incomingDisplayName: BOB.displayName,
    incomingLockSerial: 'ZE-BOB-7', handoverNotes: 'Seal swap continues on night shift',
  });
  const bobLock = Object.values(handed.snapshot.personalLocks).find((pl) => !pl.removedAt && pl.holderAccountId === BOB.accountId)!;
  assert.equal(bobLock.serial, 'ZE-BOB-7');
  assert.deepEqual(h.receipts(issueId('DC-102')).map((r) => r.milestone), ['SHIFT_HANDOVER_COMPLETED']);

  const e3 = (commandId: string, overrides: Record<string, unknown> = {}) => async () => h.service.emergencyRemoveLock({
    ...(await cmd(commandId)), permitId: 'DC-102', personalLockId: bobLock.id, verifiedOffSite: true,
    contactAttemptLog: 'Called mobile x3, texted, radio page 06:10 (no answer)', returnToWorkNotificationHold: true,
    witnessName: 'Priya Nair (EHS Lead)', ...overrides,
  });
  h.setUser(BOB);
  await rejectsCode(e3('e3-self'), 'GUARD_BLOCKED', /own padlock/);
  h.setUser(h.LEAD);
  await rejectsCode(e3('e3-log', { contactAttemptLog: 'called' }), 'GUARD_BLOCKED', /contact attempt log \(>= 10 characters\)/);
  await rejectsCode(e3('e3-witness', { witnessName: 'X' }), 'GUARD_BLOCKED', /witness name is required/);
  await rejectsCode(e3('e3-offsite', { verifiedOffSite: false }), 'GUARD_BLOCKED', /Statutory Gate 1/);
  await rejectsCode(e3('e3-hold', { returnToWorkNotificationHold: false }), 'GUARD_BLOCKED', /Statutory Gate 3/);
  const removed = await e3('e3')();
  const record = removed.snapshot.permits['DC-102'].emergencyRemovals!.at(-1)!;
  assert.deepEqual([record.absentHolderAccountId, record.returnToWorkNotificationHold, record.acknowledgedAt], [BOB.accountId, true, undefined]);
  assert.deepEqual(pendingReturnToWorkHolds(removed.snapshot, BOB.accountId).map((r) => r.id), [record.id]);
  assert.deepEqual(h.receipts(issueId('DC-102')).map((r) => r.milestone), ['SHIFT_HANDOVER_COMPLETED', 'EMERGENCY_LOCK_REMOVAL_E3']);

  h.setUser(BOB);
  const held = await rejectsCode(async () => h.service.affixPersonalLock({ ...(await cmd('bob-affix')), permitId: 'DC-104', deviceIds: ['QB'] }), 'GUARD_BLOCKED', /return-to-work hold/);
  assert.deepEqual(held.details?.pendingRemovalIds, [record.id]);
  h.setUser(h.LEAD);
  await h.service.affixPersonalLock({ ...(await cmd('lead-relock')), permitId: 'DC-102' });
  await rejectsCode(async () => h.service.performShiftHandover({
    ...(await cmd('ho-2')), permitId: 'DC-102', incomingAccountId: BOB.accountId, incomingDisplayName: BOB.displayName,
    handoverNotes: 'Bob returning to seal swap',
  }), 'GUARD_BLOCKED', /return-to-work hold/);
  await rejectsCode(async () => h.service.acknowledgeEmergencyRemoval({ ...(await cmd('ack-lead')), removalId: record.id }), 'FORBIDDEN');

  h.setUser(BOB);
  await rejectsCode(async () => h.service.acknowledgeEmergencyRemoval({ ...(await cmd('ack-missing')), removalId: 'E3-missing' }), 'NOT_FOUND');
  const acked = await h.service.acknowledgeEmergencyRemoval({ ...(await cmd('ack')), removalId: record.id });
  const ackRecord = acked.snapshot.permits['DC-102'].emergencyRemovals!.find((r) => r.id === record.id)!;
  assert.ok(ackRecord.acknowledgedAt);
  assert.equal(ackRecord.acknowledgedBy, BOB.accountId);
  assert.equal(pendingReturnToWorkHolds(acked.snapshot, BOB.accountId).length, 0);
  assert.equal((await h.service.getAuditLedger({ siteId })).events.at(-1)!.body.eventType, 'EMERGENCY_REMOVAL_ACKNOWLEDGED');
  await rejectsCode(async () => h.service.acknowledgeEmergencyRemoval({ ...(await cmd('ack-again')), removalId: record.id }), 'GUARD_BLOCKED', /already acknowledged/);
  const relocked = await h.service.affixPersonalLock({ ...(await cmd('bob-affix-2')), permitId: 'DC-104', deviceIds: ['QB'] });
  assert.ok(Object.values(relocked.snapshot.personalLocks).some((pl) => !pl.removedAt && pl.holderAccountId === BOB.accountId));
  h.setUser(h.LEAD);
  const handedAgain = await h.service.performShiftHandover({
    ...(await cmd('ho-3')), permitId: 'DC-102', incomingAccountId: BOB.accountId, incomingDisplayName: BOB.displayName,
    handoverNotes: 'Return-to-work notice acknowledged',
  });
  assert.equal(handedAgain.snapshot.permits['DC-102'].handoverHistory?.length, 2);

  const resolver = createResolverDefinitions(h.service);
  const badAck = await invoke(resolver, LIFECYCLE_RESOLVER_METHODS.acknowledgeEmergencyRemoval, { siteId, expectedStamp: 'x', commandId: 'y' });
  assert.deepEqual([badAck.ok, badAck.code], [false, 'VALIDATION_ERROR']);
  assert.equal((await h.service.getAuditLedger({ siteId })).verification.valid, true);
});

test('S4. ADF evidence receipts are best-effort; reconcilePendingOutbox self-heals failed receipts and SYNC_FAILED projections with 403 redaction', async () => {
  const h = makeHarness();
  const { siteId, cmd, issueId, key } = await h.seed('hall-4', 'OPS');
  const meter = (meterId: string) => ({ permitId: 'DC-102', meterId, reading: '0.0', instrumentId: 'T-1' });
  await h.service.toggleBleedValve({ ...(await cmd('vent')), deviceId: 'BV4', desiredPosition: 'OPEN' });
  h.tick(10_000);
  await h.service.recordMeterEvidence({ ...(await cmd('me')), ...meter('ME') });
  h.flags.failComments = true;
  const verified = await h.service.recordMeterEvidence({ ...(await cmd('mg')), ...meter('MG') });
  assert.equal(verified.snapshot.permits['DC-102'].phase, 'ZERO_ENERGY_VERIFIED', 'authoritative commit survives a failed receipt');
  assert.equal(h.property(issueId('DC-102')).permitState, 'ZERO_ENERGY_VERIFIED');
  const failed = (await h.store.getOutboxRecord(siteId, 'mg'))!;
  const failedReceipt = failed.payload.receipt as { status: string; attempts: number; milestone: string; receiptId: string; receipt: PermitEvidenceReceipt };
  assert.equal(failed.status, 'SYNC_FAILED');
  assert.deepEqual([failedReceipt.status, failedReceipt.attempts, failedReceipt.milestone], ['FAILED', 1, 'ZERO_ENERGY_VERIFIED']);
  assert.equal(h.issuesById.get(issueId('DC-102'))!.comments.length, 0);

  h.flags.failComments = false;
  const healed = await h.service.reconcilePendingOutbox({ siteId });
  const item = healed.items.find((i) => i.commandId === 'mg')!;
  assert.deepEqual([item.previousStatus, item.status, item.receiptRetried, item.receiptPosted], ['SYNC_FAILED', 'SYNCED', true, true]);
  const [comment] = h.issuesById.get(issueId('DC-102'))!.comments;
  assert.deepEqual(comment.body, buildPermitEvidenceAdf(failedReceipt.receipt), 'retried receipt re-renders deterministically');
  assert.equal(h.receipts(issueId('DC-102'))[0].receiptId, failedReceipt.receiptId);
  const healedRecord = (await h.store.getOutboxRecord(siteId, 'mg'))!;
  assert.equal(healedRecord.status, 'SYNCED');
  assert.deepEqual([(healedRecord.payload.receipt as { status: string }).status, (healedRecord.payload.receipt as { attempts: number }).attempts], ['POSTED', 2]);
  const idle = await h.service.reconcilePendingOutbox({ siteId });
  assert.equal(idle.retriedCount, 0);
  assert.equal(h.issuesById.get(issueId('DC-102'))!.comments.length, 1);

  h.flags.failPropertyPut = true;
  await h.service.transitionPermitPhase({ ...(await cmd('work')), permitId: 'DC-102', targetPhase: 'WORK_ACTIVE' });
  assert.equal((await h.store.getOutboxRecord(siteId, 'work'))?.status, 'SYNC_FAILED');
  assert.equal(h.property(issueId('DC-102')).permitState, 'ZERO_ENERGY_VERIFIED', 'Jira lags while the property store is down');
  h.flags.failPropertyPut = false;
  h.restrict(issueId('DC-102'), true);
  const blocked = await h.service.reconcilePendingOutbox({ siteId });
  const workItem = blocked.items.find((i) => i.commandId === 'work')!;
  assert.equal(workItem.status, 'SYNC_FAILED');
  assert.ok(workItem.reasons.length > 0 && workItem.reasons.every((r) => r.includes(REDACTED_ISSUE_LABEL)), workItem.reasons.join(' | '));
  assert.equal(JSON.stringify(blocked).includes(key('DC-102')), false);
  h.restrict(issueId('DC-102'), false);
  const synced = await h.service.reconcilePendingOutbox({ siteId });
  assert.equal(synced.items.find((i) => i.commandId === 'work')?.status, 'SYNCED');
  assert.equal(h.property(issueId('DC-102')).permitState, 'WORK_ACTIVE');
  assert.equal(h.property(issueId('DC-102')).gate?.workActiveAllowed, true);
  assert.deepEqual(h.receipts(issueId('DC-102')).map((r) => r.milestone), ['ZERO_ENERGY_VERIFIED', 'WORK_ACTIVE']);

  const resolver = createResolverDefinitions(h.service);
  assert.equal((await invoke(resolver, LIFECYCLE_RESOLVER_METHODS.reconcilePendingOutbox, { siteId })).ok, true);
  const bad = await invoke(resolver, LIFECYCLE_RESOLVER_METHODS.reconcilePendingOutbox, {});
  assert.deepEqual([bad.ok, bad.code], [false, 'VALIDATION_ERROR']);
});

test('S5. Closed-loop Rovo/MCP staging: unsafe TB-1 refused, verified safe alternative QB staged executable, human sign-off executes live', async () => {
  const h = makeHarness();
  const { siteId, cmd } = await h.seed('hall-4', 'OPS');
  const base = { siteId, remediationType: 'SAFE_RESTORATION', rationale: 'Restore Rack R4 service', confirmStage: true };
  const draftsBefore = await h.store.listStagedDrafts(siteId);
  const refused = await h.actions.stageIsolationRemediationAction({ ...base, deviceId: 'TB-1', desiredPosition: 'CLOSED' });
  assert.deepEqual([refused.staged, refused.status, refused.executable, refused.verificationMode], [false, 'REJECTED', false, 'REFUSED']);
  assert.match(refused.reason, /^Unsafe staging refused \(BLOCKED\): 3 active permit\(s\) would be exposed via UPS-B → TB-1/);
  assert.deepEqual(await h.store.listStagedDrafts(siteId), draftsBefore, 'no executable draft stored on refusal');
  for (const bad of [{ deviceId: 'TB-1', desiredPosition: 'HALF' }, { desiredPosition: 'CLOSED' }, { restoreTargetNodeId: 'R4' },
    { remediationType: 'SIMOPS_REPAIR', deviceId: 'QB', desiredPosition: 'CLOSED' }]) {
    const r = await h.actions.stageIsolationRemediationAction({ ...base, ...bad });
    assert.equal(r.staged, false, JSON.stringify(bad));
  }

  const staged = await h.actions.stageIsolationRemediationAction({ ...base, deviceId: 'TB-1', desiredPosition: 'CLOSED', restoreTargetNodeId: 'R4' });
  assert.deepEqual(
    [staged.staged, staged.executable, staged.verificationMode, staged.actionSummary, staged.executableActionCount],
    [true, true, 'SAFE_ALTERNATIVE_VERIFIED', 'Close QB', 1],
  );
  assert.equal(staged.draft?.payload.advisoryOnly, false);
  assert.deepEqual(staged.draft?.payload.actions, [{ deviceId: 'QB', desiredPosition: 'CLOSED' }]);
  assert.equal(staged.verification?.restoresTarget, true);
  const head = (await h.store.getSiteHead(siteId))!;
  assert.equal(staged.snapshotRevision, head.revision);
  const applied = await h.service.dismissOrApplyDraft({ siteId, draftId: staged.draftId, action: 'APPLY', expectedStamp: head.stamp, commandId: 'apply-qb' });
  assert.equal(applied.snapshot.observations.QB.position, 'CLOSED');
  const switched = (await h.service.getAuditLedger({ siteId })).events.at(-1)!;
  assert.equal(switched.body.eventType, 'SWITCH_OPERATED');
  assert.equal(switched.body.details?.draftId, staged.draftId);

  const direct = await h.actions.stageIsolationRemediationAction({ ...base, deviceId: 'QB', desiredPosition: 'OPEN' });
  assert.deepEqual([direct.staged, direct.verificationMode, direct.actionSummary], [true, 'REQUESTED_ACTION_VERIFIED', 'Open QB']);
  const advisory = await h.actions.stageIsolationRemediationAction({ ...base, remediationType: 'ISOLATION_CHECKLIST' });
  assert.deepEqual([advisory.staged, advisory.executable, advisory.verificationMode], [true, false, 'ADVISORY_ONLY']);
  await h.service.toggleBleedValve({ ...(await cmd('vent')), deviceId: 'BV4', desiredPosition: 'OPEN' });
  await rejectsCode(async () => h.service.dismissOrApplyDraft({
    siteId, draftId: direct.draftId, action: 'APPLY', expectedStamp: (await h.store.getSiteHead(siteId))!.stamp, commandId: 'apply-stale',
  }), 'STALE_SNAPSHOT');
});

test('S6. inspect-audit-forensics: SHA-256 chain verification, DRIFT_DETECTED alarms, redacted event deltas and fail-closed tamper detection', async () => {
  const h = makeHarness();
  const { siteId, cmd, issueId, key } = await h.seed('hall-4', 'OPS');
  await h.service.toggleBleedValve({ ...(await cmd('vent')), deviceId: 'BV4', desiredPosition: 'OPEN' });
  await h.service.handleIssueUpdatedTrigger({
    issue: { id: issueId('DC-102'), key: key('DC-102'), fields: { status: { name: 'In Progress', statusCategory: { key: 'indeterminate' } } } },
  });
  const head = (await h.store.getSiteHead(siteId))!;
  const report = await h.actions.inspectAuditForensicsAction({ siteId });
  assert.deepEqual(
    [report.chainValid, report.checkedEventCount, report.headEventHash, report.snapshotRevision, report.failureSummary],
    [true, head.revision, head.eventHash, head.revision, ''],
  );
  assert.deepEqual([report.activeDriftAlarmCount, report.driftIssueKeys], [1, key('DC-102')]);
  assert.match(report.summary, /^SHA-256 audit chain VALID across \d+ event\(s\); 1 active DRIFT_DETECTED alarm/);
  const deltas = report.details.eventDeltas as AuditEventDelta[];
  const vented = deltas.find((d) => d.eventType === 'BLEED_VENTED')!;
  assert.deepEqual(vented.deviceChanges.filter((c) => c.deviceId === 'BV4').map((c) => [c.beforePosition, c.afterPosition]), [['CLOSED', 'OPEN']]);
  assert.match(report.recentEventSummary, /DRIFT_DETECTED/);

  h.restrict(issueId('DC-102'), true);
  const redacted = await h.actions.inspectAuditForensicsAction({ siteId });
  assert.deepEqual([redacted.activeDriftAlarmCount, redacted.driftIssueKeys], [1, REDACTED_ISSUE_LABEL]);
  assert.equal(JSON.stringify(redacted).includes(key('DC-102')), false);
  h.restrict(issueId('DC-102'), false);

  assert.equal((await h.service.inspectAuditForensics({ siteId, maxEvents: 2 })).recentEvents.length, 2);
  assert.equal((await h.actions.inspectAuditForensicsAction({ siteId, maxEvents: 0 })).chainValid, false);
  const scoped = await h.service.inspectAuditForensics({ issueKey: key('DC-102') });
  assert.equal(scoped.siteId, siteId);
  assert.ok(scoped.recentEvents.every((e) => e.body.issueKey === key('DC-102')));
  const resolver = createResolverDefinitions(h.service);
  assert.equal((await invoke(resolver, LIFECYCLE_RESOLVER_METHODS.inspectAuditForensics, { siteId, maxEvents: 3 })).ok, true);
  assert.equal((await invoke(resolver, LIFECYCLE_RESOLVER_METHODS.inspectAuditForensics, { siteId, maxEvents: 'many' })).code, 'VALIDATION_ERROR');

  const raw = h.kvs.inspectEntityKey('ze-event', `${siteId}:2`) as { body: Record<string, unknown> };
  h.kvs.overwriteEntityKey('ze-event', `${siteId}:2`, { ...raw, body: { ...raw.body, summary: 'forged entry' } });
  const tampered = await h.actions.inspectAuditForensicsAction({ siteId });
  assert.equal(tampered.chainValid, false);
  assert.match(tampered.failureSummary, /#2/);
  assert.match(tampered.summary, /BROKEN/);
});

test('S7. Manifest & contracts: 7 Jira-only OAuth scopes, 4 untouched entities, ze-proof-gate validator, Action #9 wired 1:1 across agent/skill/MCP/automation', () => {
  const manifest = readFileSync('manifest.yml', 'utf8');
  assert.deepEqual(items(block(manifest, '  scopes:')), ['read:jira-user', 'read:jira-work', 'write:jira-work', 'manage:jira-configuration', 'storage:app', 'read:app-data:jira', 'write:app-data:jira']);
  const storage = block(manifest, '    entities:');
  assert.deepEqual([...storage.matchAll(/- name: (\S+)/g)].map((m) => m[1]), ['ze-head', 'ze-event', 'ze-command', 'ze-outbox']);
  assert.deepEqual([...block(storage, '      - name: ze-outbox').matchAll(/^ {10}(\w+):$/gm)].map((m) => m[1]), ['stamp', 'status', 'payload']);

  const validator = block(manifest, '    - key: ze-proof-gate');
  assert.deepEqual(items(block(validator, '      projectTypes:')), ['company-managed', 'team-managed']);
  for (const fragment of ["issue.properties['com.zeroenergy.permit']", 'permit == null ? true', 'gate.workActiveAllowed != true', 'gate.validUntilMs']) {
    assert.ok(validator.includes(fragment), fragment);
  }

  const tool = 'inspect-audit-forensics';
  const agentActions = items(block(block(manifest, '  rovo:agent:'), '      actions:'));
  const skillTools = items(block(block(manifest, '  rovo:skill:'), '        tools:'));
  const mcpTools = items(block(block(manifest, '  rovo:mcp:'), '      tools:'));
  const automation = items(block(block(manifest, '  automation:actionProvider:'), '      actions:'));
  for (const list of [agentActions, skillTools, mcpTools, automation]) assert.ok(list.includes(tool));
  assert.equal(agentActions.length, 11);
  const allowedTools = readFileSync('skills/zeroenergy-loto-skill/SKILL.md', 'utf8').match(/^allowed-tools: (.+)$/m)![1].split(/\s+/);
  assert.deepEqual([...allowedTools].sort(), [...skillTools].sort(), 'allowed-tools must match dependencies.tools 1:1');
  assert.equal(allowedTools.length, skillTools.length);

  const forensics = block(manifest, '    - key: inspect-audit-forensics');
  for (const fragment of ['function: ze-act-forensics', 'actionVerb: GET', 'entityName: Forensics', 'outputDomain: zeroenergy']) {
    assert.ok(forensics.includes(fragment), fragment);
  }
  const functions = [...block(manifest, '  function:').matchAll(/- key: (\S+)\n\s+handler: index\.(\w+)/g)];
  assert.ok(functions.every(([, k]) => k.length <= 23), 'Forge function keys must be <= 23 characters');
  assert.deepEqual(functions.find(([, k]) => k === 'ze-act-forensics')?.[2], 'inspectAuditForensicsAction');
  for (const [, , handler] of functions) assert.equal(typeof (ForgeEntry as Record<string, unknown>)[handler], 'function', handler);

  const isolation = block(manifest, '    - key: compute-safe-isolation');
  for (const fragment of ['minBarriers:', 'proofDigest:', 'doubleBlockProven:', 'observedVsProofDivergence:']) assert.ok(isolation.includes(fragment), fragment);
  const stage = block(manifest, '    - key: stage-isolation-remediation');
  for (const fragment of ['deviceId:', 'desiredPosition:', 'restoreTargetNodeId:', 'executable:', 'verificationMode:', 'entityName: Remediation']) {
    assert.ok(stage.includes(fragment), fragment);
  }
  assert.ok(block(manifest, '    - key: inspect-group-lockbox').includes('entityName: Lockbox'));

  for (const method of Object.values(LIFECYCLE_RESOLVER_METHODS)) assert.ok(Object.values(ALL_RESOLVER_METHODS).includes(method), method);
  const mcpSkill = readFileSync('../skills/external-mcp-skill/SKILL.md', 'utf8');
  for (const t of mcpTools) assert.ok(mcpSkill.includes('`' + t + '`'), t);
});

test('S8. I/O pruning: one batched live fetch per projection run, no post-PUT re-read, identical writes skipped, no binding-map rewrites, single ze:jql-index write', async () => {
  const hall = buildHall4Fixture(opts);
  const counts = { bulk: 0, get: 0, set: 0 };
  const props = new Map<string, unknown>();
  const adapter = {
    async bulkFetchLiveIssues(ids: string[]) {
      counts.bulk += 1;
      return Object.fromEntries(ids.map((id) => [id, { issueId: id, issueKey: id, summary: '', statusName: 'To Do', statusCategoryKey: 'new', accessible: true }]));
    },
    async getIssueProperty(id: string) {
      counts.get += 1;
      return props.get(id);
    },
    async setIssueProperty(id: string, value: unknown) {
      counts.set += 1;
      props.set(id, value);
    },
  } as unknown as JiraAdapter;
  const first = await projectAllPermitsToJira(adapter, hall, 'audit-1', nowIso);
  assert.ok(first.every((r) => r.status === 'SYNCED'));
  assert.deepEqual(counts, { bulk: 1, get: 4, set: 4 });
  await projectAllPermitsToJira(adapter, hall, 'audit-1', nowIso);
  assert.deepEqual(counts, { bulk: 2, get: 8, set: 4 }, 'identical projections are skipped');

  const h = makeHarness();
  const { siteId, cmd } = await h.seed('hall-4', 'OPS');
  const writes: string[] = [];
  const rawSet = h.kvs.set.bind(h.kvs);
  h.kvs.set = (async (key: string, value: unknown, options?: Parameters<typeof rawSet>[2]) => {
    writes.push(key);
    return rawSet(key, value, options);
  }) as typeof h.kvs.set;
  h.calls.length = 0;
  await h.service.toggleBleedValve({ ...(await cmd('vent')), deviceId: 'BV4', desiredPosition: 'OPEN' });
  assert.equal(writes.filter((k) => k === 'ze:jql-index').length, 1, 'duplicate rebuildGlobalJqlIndex write removed');
  assert.deepEqual(writes.filter((k) => k.startsWith('ze:issue-map:') || k.startsWith('ze:issue-key:') || k.endsWith(':bindings')), []);
  const propertyOps = h.calls.filter((c) => c.kind === 'property');
  for (const ref of new Set(propertyOps.map((c) => c.ref))) {
    const ops = propertyOps.filter((c) => c.ref === ref).map((c) => c.method);
    assert.ok(['GET', 'GET,PUT'].includes(ops.join(',')), `${ref}: ${ops.join(',')} (no post-PUT re-read)`);
  }
  assert.ok(h.calls.filter((c) => c.kind === 'bulkfetch').length <= 2, 'one projection bulk fetch + one view redaction fetch');

  writes.length = 0;
  await h.service.unbindJiraIssue({ siteId, permitId: 'DC-104' });
  assert.ok(writes.some((k) => k.endsWith(':bindings')), 'binding changes still rewrite the maps');
});

test('S9. compute-safe-isolation & inspect-group-lockbox actions expose minBarriers, proofDigest, doubleBlockProven, divergence and lockbox aggregates', async () => {
  const h = makeHarness();
  const { siteId } = await h.seed('process-200', 'PU');
  const iso = await h.actions.computeSafeIsolationAction({ siteId, equipmentId: 'P1' });
  assert.deepEqual([iso.status, iso.isolatorIds, iso.optimalityProven, iso.doubleBlockProven], ['OPTIMAL', 'D1, V0, VO, VS, VSR', true, false]);
  assert.match(iso.proofDigest, /^[0-9a-f]{64}$/);
  assert.match(iso.observedVsProofDivergence, /check valve CV/);
  const dbb = await h.actions.computeSafeIsolationAction({ siteId, equipmentId: 'P1', minBarriers: 2 });
  assert.equal(dbb.doubleBlockProven, false);
  assert.deepEqual(dbb.details.unavoidableSingleBarriers, ['BY=FAILED_OPEN', 'CV', 'V0', 'VO', 'VS', 'VSR']);
  const invalid = await h.actions.computeSafeIsolationAction({ siteId, equipmentId: 'P1', minBarriers: 3 });
  assert.deepEqual([invalid.status, invalid.proofDigest, invalid.details.reason], ['UNKNOWN_UNVERIFIED', '', 'minBarriers must be 1 or 2.']);
  const resolver = createResolverDefinitions(h.service);
  const viaResolver = await invoke(resolver, RESOLVER_METHODS.computeMinCut, { siteId, equipmentId: 'P1', minBarriers: 2 });
  assert.equal(viaResolver.ok, true);
  assert.equal((viaResolver.data as { minBarriers?: number }).minBarriers, 2);
  assert.equal((await invoke(resolver, RESOLVER_METHODS.computeMinCut, { siteId, equipmentId: 'P1', minBarriers: 5 })).code, 'VALIDATION_ERROR');

  const hall = await h.seed('hall-4', 'OPS');
  const tie = await h.actions.inspectGroupLockboxAction({ siteId: hall.siteId, deviceId: 'TB-1' });
  assert.deepEqual([tie.deviceCount, tie.totalLockCount, tie.lockedDeviceIds, tie.releaseEligibleDeviceIds], [1, 3, 'TB-1', '']);
  // Site-wide scope lists every device holding padlocks or active permit claims.
  const all = await h.actions.inspectGroupLockboxAction({ siteId: hall.siteId });
  assert.equal(all.deviceCount, 4);
  assert.deepEqual(all.lockedDeviceIds.split(', ').sort(), ['QA', 'TB-1', 'VR', 'VS']);
  assert.equal(all.totalLockCount, 8);
  assert.equal(all.totalLockCount, all.devices.reduce((sum, d) => sum + d.lockCount, 0));
  assert.equal(all.releaseEligibleDeviceIds, '');
});

test('R1. Manifest truth: every automation:actionProvider action, incl. inspect-audit-forensics, mounts the zeroenergy-ui config form via zeroenergy-resolver', () => {
  const manifest = readFileSync('manifest.yml', 'utf8');
  const automation = items(block(block(manifest, '  automation:actionProvider:'), '      actions:'));
  assert.deepEqual(automation, [
    'list-sites', 'evaluate-permit-gate', 'compute-safe-isolation', 'simulate-switch-action',
    'audit-proposed-mop-sequence', 'optimize-simops-schedule',
    'analyze-n1-resilience', 'generate-switching-runbook', 'inspect-audit-forensics',
  ]);
  for (const key of automation) {
    const action = block(manifest, `    - key: ${key}`);
    assert.match(action, /^ {6}config:\n {8}resource: zeroenergy-ui$/m, `${key} config`);
    assert.match(action, /^ {6}resolver:\n {8}function: zeroenergy-resolver$/m, `${key} resolver`);
  }
  assert.equal(items(block(manifest, '  scopes:')).length, 7);
  assert.deepEqual([...block(manifest, '    entities:').matchAll(/- name: (\S+)/g)].map((m) => m[1]), ['ze-head', 'ze-event', 'ze-command', 'ze-outbox']);
});

test('R2. simulate-switch-action reports permit-independent open-bleed blowout & bolted-ground witnesses (witnessPath fallback + details.bleedBlowoutHazards)', async () => {
  const engineBacked = (site: SiteSnapshot) => createSafetyActionHandlers({
    resolveDefaultSiteId: async () => site.siteId,
    simulateSwitch: async (req: SimulateSwitchRequest) => simulateSwitchAction(site, req.actions, { nowIso, serviceGoal: req.serviceGoal }),
  } as unknown as SafetyCommandService);

  const hall = buildHall4Fixture(opts);
  retire(hall, 'DC-102', ['VS', 'VR']);
  hall.observations.BV4 = { ...hall.observations.BV4, position: 'OPEN' };
  const blowout = await engineBacked(hall).simulateSwitchActionHandler({ deviceId: 'VR', desiredPosition: 'OPEN' });
  assert.deepEqual(
    [blowout.decision, blowout.blockingPermitCount, blowout.blockingIssueKeys, blowout.witnessPath],
    ['BLOCKED', 0, '', 'CDU4 -> VR -> P-201 -> A4 -> BV4'],
  );
  const vented = blowout.details.bleedBlowoutHazards as BleedBlowoutHazard[];
  assert.deepEqual(vented.map((hz) => [hz.bleedDeviceId, hz.residualId, hz.carrier, hz.witness]), [
    ['BV4', 'A4', 'PRESSURIZED_GLYCOL', ['CDU4', 'VR', 'P-201', 'A4', 'BV4']],
  ]);
  assert.match(vented[0].summary, /^Pressurized blowout/);

  const mg = buildMicrogrid500Fixture(opts);
  retire(mg, 'MG-302', ['CB-PV', 'DC-PV']);
  mg.observations['GND-DC'] = { ...mg.observations['GND-DC'], position: 'OPEN' };
  const bolted = await engineBacked(mg).simulateSwitchActionHandler({ deviceId: 'CB-PV', desiredPosition: 'CLOSED' });
  assert.deepEqual(
    [bolted.decision, bolted.blockingPermitCount, bolted.witnessPath],
    ['BLOCKED', 0, 'BESS-DC -> INV-1 -> BUS-480 -> CB-PV -> PV-INV -> CAP-DC -> GND-DC'],
  );
  assert.match((bolted.details.bleedBlowoutHazards as BleedBlowoutHazard[])[0].summary, /^Bolted ground fault/);

  const backfeed = await engineBacked(buildHall4Fixture(opts)).simulateSwitchActionHandler({ deviceId: 'TB-1', desiredPosition: 'CLOSED' });
  assert.deepEqual([backfeed.blockingPermitCount, backfeed.witnessPath, backfeed.details.bleedBlowoutHazards], [3, 'UPS-B -> TB-1 -> BA -> P-201', []]);
  const safe = await engineBacked(buildHall4Fixture(opts)).simulateSwitchActionHandler({ deviceId: 'QB', desiredPosition: 'CLOSED' });
  assert.deepEqual([safe.decision, safe.witnessPath, safe.details.bleedBlowoutHazards], ['NO_MODELED_CONFLICT', '', []]);
});

test('R3. Outbox truth: a sync interrupted after the authoritative commit stays PENDING, raises failedOutboxCount, and reconcilePendingOutbox heals it', async () => {
  const h = makeHarness();
  const { siteId, cmd } = await h.seed('hall-4', 'OPS');
  assert.equal((await h.service.getSiteState({ siteId, includeOutbox: true })).failedOutboxCount, 0);

  const updateOutboxStatus = h.store.updateOutboxStatus.bind(h.store);
  h.store.updateOutboxStatus = async () => {
    throw new Error('Simulated Forge invocation timeout');
  };
  await assert.rejects(
    async () => h.service.toggleBleedValve({ ...(await cmd('vent-interrupted')), deviceId: 'BV4', desiredPosition: 'OPEN' }),
    /Simulated Forge invocation timeout/,
  );
  h.store.updateOutboxStatus = updateOutboxStatus;
  assert.equal((await h.store.getOutboxRecord(siteId, 'vent-interrupted'))?.status, 'PENDING');

  const stuck = await h.service.getSiteState({ siteId, includeOutbox: true });
  assert.equal(stuck.snapshot.observations.BV4.position, 'OPEN', 'the authoritative commit landed');
  assert.equal(stuck.failedOutboxCount, 1, 'a stuck PENDING record surfaces the Re-sync Jira indicator');
  assert.equal((await h.service.getSiteState({ siteId })).failedOutboxCount, undefined);
  const viaResolver = await invoke(createResolverDefinitions(h.service), RESOLVER_METHODS.getSiteState, { siteId, includeOutbox: true });
  assert.equal((viaResolver.data as SiteViewPayload).failedOutboxCount, 1);

  const healed = await h.service.reconcilePendingOutbox({ siteId });
  assert.deepEqual(healed.items.map((i) => [i.commandId, i.previousStatus, i.status]), [['vent-interrupted', 'PENDING', 'SYNCED']]);
  assert.equal((await h.store.getOutboxRecord(siteId, 'vent-interrupted'))?.status, 'SYNCED');
  assert.equal((await h.service.getSiteState({ siteId, includeOutbox: true })).failedOutboxCount, 0);
});

test('R4. Operator language: SIMOPS hazard overlaps read as sentences; runbook notes pluralize permits and titles never nest parentheses', () => {
  assert.deepEqual((['HOT_WORK', 'LIVE_ELECTRICAL', 'PRESSURIZED_OPENING', 'CONFINED_SPACE', 'OVERHEAD_LIFT'] as const).map(humanHazard),
    ['hot work', 'live electrical work', 'pressurized opening', 'confined space entry', 'overhead lift']);
  assert.deepEqual(['ARC_FLASH_ZONE', 'toString'].map((h) => humanHazard(h as Hazard)), ['arc flash zone', 'tostring']);
  const spatial = (snap: SiteSnapshot) =>
    evaluateAndRepairSimops(snap).initialConflicts.filter((c) => c.kind === 'SPATIAL_HAZARD').map((c) => c.reason);
  assert.deepEqual(spatial(buildHall4Fixture(opts)), ['Hot work overlaps pressurized opening']);
  assert.deepEqual(spatial(buildMicrogrid500Fixture(opts)), ['Hot work overlaps live electrical work', 'Hot work overlaps live electrical work']);

  const hall = composeSwitchingRunbook(buildHall4Fixture(opts), 'P-201', 'BOTH', { nowIso });
  assert.deepEqual(hall.blockingReasons, [
    'Cannot restore TB-1 while shared active permits DC-101, DC-103 still hold active locks per OSHA 1910.147(f)(3).',
    'Cannot restore QA while shared active permits DC-101, DC-103 still hold active locks per OSHA 1910.147(f)(3).',
  ]);
  assert.deepEqual(hall.isolationSteps.filter((s) => s.category === 'ISOLATE_SWITCH' || s.category === 'VENT_RESIDUAL').map((s) => s.actionTitle), [
    'Verify Shared Lock (QA · 480V CB) & Affix Personal Lock',
    'Verify Shared Lock (TB-1 · 480V TIE) & Affix Personal Lock',
    'Close VR (185 PSI VLV)',
    'Close VS (185 PSI VLV)',
    'Open Bleed Valve BV4 (A4 · 185.0 PSI)',
  ]);
  const microgrid = composeSwitchingRunbook(buildMicrogrid500Fixture(opts), 'PV-INV', 'BOTH', { nowIso });
  assert.ok(microgrid.steps.some((s) => s.actionTitle === 'Engage DC Discharge Switch GND-DC (CAP-DC · 800.0 V)'));
  for (const book of [hall, microgrid, composeSwitchingRunbook(buildProcess200Fixture(opts), 'P1', 'BOTH', { nowIso })]) {
    for (const s of book.steps) assert.doesNotMatch(s.actionTitle, /\([^()]*\(/, s.actionTitle);
    for (const reason of book.blockingReasons) assert.doesNotMatch(reason, /permit\(s\)/, reason);
  }

  const restoreStep = (deviceId: string, targetPosition: 'OPEN' | 'CLOSED'): RunbookStep => ({
    stepNumber: 1, phase: 'RESTORE', category: 'RESTORE_SWITCH', deviceId, targetPosition, actionTitle: 'Restore ' + deviceId,
    instruction: '', oshaReference: '', intermediateProofStatus: 'UNKNOWN', proofNote: '', witnessPaths: [],
  });
  const shared = buildHall4Fixture(opts);
  retire(shared, 'DC-101', []);
  retire(shared, 'DC-103', []);
  assert.deepEqual(verifyRunbookStepOrder(shared, 'BA', [restoreStep('TB-1', 'OPEN')], { nowIso }).blockingReasons, [
    'Cannot restore TB-1 while shared active permit DC-102 still holds active locks per OSHA 1910.147(f)(3).',
  ]);
  const exposed = buildHall4Fixture(opts);
  exposed.permits['DC-104'].phase = 'ISOLATION_LOCKED';
  assert.deepEqual(verifyRunbookStepOrder(exposed, 'BA', [restoreStep('QB', 'CLOSED')], { nowIso }).blockingReasons, [
    'Algorithm C blocked restoring QB to CLOSED: exposes active permit DC-104.',
  ]);
  exposed.permits['DC-105'] = { ...structuredClone(exposed.permits['DC-104']), id: 'DC-105', issueKey: 'DC-105', jiraIssueId: 'DC-105' };
  assert.deepEqual(verifyRunbookStepOrder(exposed, 'BA', [restoreStep('QB', 'CLOSED')], { nowIso }).blockingReasons, [
    'Algorithm C blocked restoring QB to CLOSED: exposes active permits DC-104, DC-105.',
  ]);
});

test('R5. Single-action safety: multi-step SAFE_RESTORATION drafts require confirmedActionCount === actions.length; 1-action CB-AUX stays executable end-to-end', async () => {
  const h = makeHarness();
  const mg = await h.seed('microgrid-500', 'MG');
  const single = await h.actions.stageIsolationRemediationAction({
    siteId: mg.siteId, remediationType: 'SAFE_RESTORATION', rationale: 'Restore CRIT-LOAD 2N via feeder B', confirmStage: true,
    deviceId: 'CB-AUX', desiredPosition: 'CLOSED',
  });
  assert.deepEqual(
    [single.staged, single.executable, single.executableActionCount, single.actionSummary, single.verificationMode],
    [true, true, 1, 'Close CB-AUX', 'REQUESTED_ACTION_VERIFIED'],
  );
  assert.match(single.reason, /a human must sign off \(Apply\) in ZeroEnergy Studio to execute it live\.$/);
  const restored = await h.service.dismissOrApplyDraft({ ...(await mg.cmd('apply-cb-aux')), draftId: single.draftId, action: 'APPLY' });
  assert.equal(restored.snapshot.observations['CB-AUX'].position, 'CLOSED');
  assert.equal(restored.stagedDrafts.find((d) => d.id === single.draftId)?.status, 'APPLIED');
  assert.deepEqual((await h.service.getAuditLedger({ siteId: mg.siteId })).events.at(-1)!.body.details, {
    actions: [{ deviceId: 'CB-AUX', desiredPosition: 'CLOSED' }], draftId: single.draftId, remediationType: 'SAFE_RESTORATION', confirmedActionCount: 1,
  });

  const pu = await h.seed('process-200', 'PU');
  const actions = [{ deviceId: 'Q1', desiredPosition: 'OPEN' as const }, { deviceId: 'VI', desiredPosition: 'CLOSED' as const }];
  const staged = await h.service.stageRemediationDraft({
    siteId: pu.siteId, remediationType: 'SAFE_RESTORATION', rationale: 'De-energize the MCC feeder and close the pump inlet', confirmStage: true,
    payload: { actions },
  });
  assert.deepEqual([staged.staged, staged.draft?.payload.advisoryOnly, staged.verification?.mode], [true, false, 'REQUESTED_ACTION_VERIFIED']);
  const draftId = staged.draft!.id;
  const multi = await createSafetyActionHandlers({ stageRemediationDraft: async () => staged } as unknown as SafetyCommandService)
    .stageIsolationRemediationAction({ siteId: pu.siteId, remediationType: 'SAFE_RESTORATION', rationale: 'Rovo view', confirmStage: true });
  assert.deepEqual([multi.executable, multi.executableActionCount, multi.actionSummary], [true, 2, 'Open Q1 -> Close VI']);
  assert.match(multi.reason, /individually attest all 2 steps \(confirmedActionCount = 2\)/);

  const headBefore = (await h.store.getSiteHead(pu.siteId))!;
  const apply = async (commandId: string, confirmedActionCount?: number) =>
    h.service.dismissOrApplyDraft({ ...(await pu.cmd(commandId)), draftId, action: 'APPLY', confirmedActionCount });
  const unattested = await rejectsCode(() => apply('apply-unattested'), 'GUARD_BLOCKED',
    /stages 2 field operations \(Open Q1 → Close VI\); attest each step individually — confirmedActionCount must equal 2 \(received none\)\. No state was modified\.$/);
  assert.deepEqual(unattested.details, { draftId, actionCount: 2, confirmedActionCount: null, actions });
  await rejectsCode(() => apply('apply-partial', 1), 'GUARD_BLOCKED', /confirmedActionCount must equal 2 \(received 1\)/);
  assert.equal((await h.store.getSiteHead(pu.siteId))!.stamp, headBefore.stamp, 'refusals never commit');
  assert.equal((await h.store.listStagedDrafts(pu.siteId)).find((d) => d.id === draftId)?.status, 'PENDING');

  const resolver = createResolverDefinitions(h.service);
  for (const bad of ['2', 0, 1.5, -2]) {
    const r = await invoke(resolver, RESOLVER_METHODS.dismissOrApplyDraft, { ...(await pu.cmd('apply-bad')), draftId, action: 'APPLY', confirmedActionCount: bad });
    assert.deepEqual([r.ok, r.code], [false, 'VALIDATION_ERROR'], JSON.stringify(bad));
  }
  const attested = await invoke(resolver, RESOLVER_METHODS.dismissOrApplyDraft, {
    ...(await pu.cmd('apply-attested')), draftId, action: 'APPLY', confirmedActionCount: 2,
  });
  assert.equal(attested.ok, true, attested.message);
  const view = attested.data as SiteViewPayload;
  assert.deepEqual([view.snapshot.observations.Q1.position, view.snapshot.observations.VI.position], ['OPEN', 'CLOSED']);
  assert.equal(view.stagedDrafts.find((d) => d.id === draftId)?.status, 'APPLIED');
  const switched = (await h.service.getAuditLedger({ siteId: pu.siteId })).events.at(-1)!;
  assert.deepEqual([switched.body.eventType, switched.body.details?.confirmedActionCount], ['SWITCH_OPERATED', 2]);
  const replay = await h.service.dismissOrApplyDraft({
    siteId: pu.siteId, draftId, action: 'APPLY', expectedStamp: 'stale', commandId: 'apply-attested', confirmedActionCount: 2,
  });
  assert.equal(replay.snapshot.revision, view.snapshot.revision);
});
