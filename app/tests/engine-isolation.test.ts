import test from 'node:test';
import assert from 'node:assert/strict';
import { buildHall4Fixture, buildProcess200Fixture } from '../src/domain/zeroenergy/fixtures';
import { computeMinimumIsolation } from '../src/domain/zeroenergy/isolation';
import { computeDeviceLockSummary, validatePersonalLockRelease } from '../src/domain/zeroenergy/lockbox';
import { verifyIsolationCertificate } from '../src/domain/zeroenergy/mengerProof';
import { buildPermitEntityProperty, evaluateAllPermits, evaluatePermit } from '../src/domain/zeroenergy/permit';
import { evaluateReachability } from '../src/domain/zeroenergy/reachability';
import { computeTopologyHash } from '../src/domain/zeroenergy/topology';
import type { PortRef, SiteSnapshot, TopologyNode } from '../src/domain/zeroenergy/types';

const nowIso = '2026-12-18T09:15:00Z';
const options = { siteId: 'demo', projectKey: 'DC', currentUser: { accountId: 'me', displayName: 'User' }, nowIso };
const hall = () => buildHall4Fixture(options);
const residuals = (s: SiteSnapshot) => evaluateReachability(s, 'PROOF', { nowIso }).unresolvedResidualIds;
// Physics decay gate: BV4 opens 30 s before the "0.0" readings at `nowIso` (A4 placard requires 8 s of venting).
const openBleed = (s: SiteSnapshot) => {
  s.observations.BV4 = { ...s.observations.BV4, position: 'OPEN', observedAt: '2026-12-18T09:14:30Z' };
};
function meter(s: SiteSnapshot, id: string) {
  const m = s.topology.meters.find(m => m.id === id)!;
  const reading = { ...s.meters.MA[0], permitId: 'DC-102', id: 'test-' + id, meterId: id, unit: m.unit, procedureId: m.procedureId };
  s.meters[id] = [reading];
  return s.meters[id][0];
}

test('15. Upstream isolation cannot clear trapped pressure, nor can an open bleed alone', () => {
  const s = hall();
  assert.deepEqual(residuals(s), ['A4']);
  openBleed(s);
  assert.deepEqual(residuals(s), ['A4']);
  meter(s, 'MG');
  assert.deepEqual(residuals(s), []);
  s.observations.BV4.fault = 'STUCK_CLOSED';
  assert.deepEqual(residuals(s), ['A4']);
  s.observations.BV4.fault = 'NONE';
  s.topology.edges = s.topology.edges.filter(e => e.to.nodeId !== 'BV4');
  assert.deepEqual(residuals(s), ['A4']);
});

test('16. Verification requires exact, fresh, matching evidence with no later live reading', () => {
  const s = hall();
  s.observations.BV4.position = 'LOCKED_OPEN';
  for (const change of [{ reading: '0' }, { reading: '0.00' }, { reading: '0.1' }, { reading: '-0.0' },
    { topologyHash: 'old' }, { isolationEpoch: 0 }, { validUntil: nowIso }, { measuredAt: '2026-12-18T08:00:00Z' },
    { measuredAt: '2026-12-18T09:16:00Z' }, { unit: 'V' }, { procedureId: 'other' }]) {
    Object.assign(meter(s, 'MG'), change);
    assert.deepEqual(residuals(s), ['A4'], JSON.stringify(change));
  }
  const evidence = meter(s, 'MG');
  s.meters.MG.push({ ...evidence, id: 'live', reading: '35.2' });
  assert.deepEqual(residuals(s), ['A4']);
  meter(s, 'MG');
  s.residuals.A4.lastBledAt = '2026-12-18T09:15:01Z';
  assert.deepEqual(residuals(s), ['A4']);
  delete s.residuals.A4.lastBledAt;
  s.permits['DC-102'].isolationEpoch++;
  assert.deepEqual(residuals(s), ['A4']);
});

test('17. Primary recharge invalidates discharge even if the accumulator latch had been cleared', () => {
  const s = hall();
  openBleed(s);
  meter(s, 'MG');
  s.residuals.A4.energizedLatch = false;
  assert.deepEqual(residuals(s), []);
  s.observations.VR.position = 'OPEN';
  assert.deepEqual(residuals(s), ['A4']);
  assert.deepEqual(evaluatePermit(s, 'DC-102', options).effectiveState, 'BACKFEED_BLOCKED');
});

test('18. Isolation, zero verification, work, clearance and restoration require sequential guarded transitions', () => {
  const s = hall();
  const p = s.permits['DC-102'];
  const evaluate = () => evaluatePermit(s, p.id, options);
  assert.equal(evaluateAllPermits(s, options)['DC-101'].zeroEnergyVerified, true);
  assert.deepEqual(evaluate().missingMeterIds, ['ME', 'MG']);
  assert.equal(evaluate().canTransitionTo.ZERO_ENERGY_VERIFIED.allowed, false);
  meter(s, 'MG');
  meter(s, 'ME');
  assert.equal(evaluate().zeroEnergyVerified, false);
  openBleed(s);
  assert.equal(evaluate().canTransitionTo.ZERO_ENERGY_VERIFIED.allowed, true);
  assert.equal(evaluate().canTransitionTo.WORK_ACTIVE.allowed, false);
  p.scope.requiredMeterIds = ['MG'];
  assert.equal(evaluate().zeroEnergyVerified, false);
  p.scope.requiredMeterIds.push('ME');
  p.phase = 'ZERO_ENERGY_VERIFIED';
  assert.equal(evaluate().canTransitionTo.WORK_ACTIVE.allowed, true);
  const { gate, ...property } = buildPermitEntityProperty(s, evaluate(), 'audit', nowIso);
  assert.deepEqual(property, {
    schemaVersion: 1, siteId: 'demo', permitId: p.id, equipmentId: 'P-201', zoneId: 'Z-COOL',
    permitState: p.phase, zeroEnergyVerified: 'true', lockCount: 3, backfeedCount: 0,
    hasActiveHazard: 'false', snapshotRevision: 1, auditHash: 'audit', updatedAt: nowIso,
  });
  // `com.zeroenergy.permit.gate` read by the native ze-proof-gate workflow validator.
  assert.equal(gate?.workActiveAllowed, true);
  assert.equal(gate?.proofDigest, evaluate().certificate?.proofDigest);
  assert.equal(gate?.validUntilMs, Date.parse(nowIso) + 3600_000);
  assert.match(gate!.reason, /^ALLOW: DC-102 zero energy verified on P-201 \(3 personal lock\(s\), 0 backfeed path\(s\)/);
  p.phase = 'WORK_ACTIVE';
  p.holds.push('UNKNOWN_UNVERIFIED');
  assert.equal(evaluate().effectiveState, 'UNKNOWN_UNVERIFIED');
  assert.equal(evaluate().zeroEnergyVerified, false);
  assert.equal(p.phase, 'WORK_ACTIVE');
  p.holds = [];
  assert.equal(evaluate().canTransitionTo.CLEARANCE_REQUESTED.allowed, true);
  p.phase = 'CLEARANCE_REQUESTED';
  assert.equal(evaluate().canTransitionTo.RESTORED.allowed, false);
  assert.equal(validatePersonalLockRelease(s, p.id, 'alice').allowed, false);
  const release = validatePersonalLockRelease(s, p.id, 'me');
  assert.equal(release.allowed, true);
  for (const id of release.claimIds) s.claims[id].releasedAt = nowIso;
  for (const id of release.personalLockIds) s.personalLocks[id].removedAt = nowIso;
  assert.equal(evaluate().canTransitionTo.RESTORED.allowed, true);
  assert.equal(computeDeviceLockSummary(s, 'VS').canReleaseEquipmentLock, false);
  assert.equal(computeDeviceLockSummary(s, 'TB-1').lockCount, 2);
});

test('19. Shared protection is counted by distinct lock, preserving other claims on personal release', () => {
  const s = hall();
  const claim = Object.values(s.claims).find(c => c.permitId === 'DC-102' && s.equipmentLocks[c.equipmentLockId].deviceId === 'QA')!;
  s.claims.extra = { ...claim, id: 'extra', permitId: 'DC-101' };
  assert.equal(computeDeviceLockSummary(s, 'QA').lockCount, 3);
  const check = validatePersonalLockRelease(s, 'DC-102', 'me');
  assert.deepEqual(check.personalLockIds, []);
  assert.equal(check.claimIds.includes('extra'), false);
  assert.equal(check.claimIds.length, 4);
});

// Independent subset oracle. Relax the directed physical and local arcs to a fixed point.
// Distances are measured backwards on the uncut network; no engine graph helpers are used.
function oracle(s: SiteSnapshot, target: string) {
  const nodes = s.topology.nodes;
  const candidates = nodes.filter(n => n.device?.approvedIsolationDevice && n.device.lockable &&
    s.observations[n.id].fault === 'NONE' && !['UNKNOWN', 'FAILED_OPEN'].includes(s.observations[n.id].position))
    .map(n => n.id).sort();
  assert.ok(candidates.length <= 12);
  const key = (r: PortRef) => r.nodeId + '.' + r.portId;
  const arcs: [string, string, number, string][] = [];
  for (const e of s.topology.edges) {
    arcs.push([key(e.from), key(e.to), 1, '']);
    if (e.direction === 'BOTH') arcs.push([key(e.to), key(e.from), 1, '']);
  }
  for (const n of nodes) for (const t of n.transfers) {
    if (n.kind === 'BLEED_VALVE') continue;
    const a = n.id + '.' + t.from, b = n.id + '.' + t.to;
    arcs.push([a, b, 0, n.id]);
    if (t.direction === 'BOTH' || t.kind === 'CHECK') arcs.push([b, a, 0, n.id]);
  }
  const ports = (n: TopologyNode) => n.ports.map(p => n.id + '.' + p.id);
  const targets = ports(nodes.find(n => n.id === target)!);
  const dist = new Map(targets.map(k => [k, 0]));
  for (let i = 0; i < arcs.length; i++) for (const [a, b, w] of arcs) {
    const cost = (dist.get(b) ?? Infinity) + w;
    if (cost < (dist.get(a) ?? Infinity)) dist.set(a, cost);
  }
  function reach(cut: string[]) {
    const live = new Set(nodes.flatMap(n => n.sourcePorts.map(p => n.id + '.' + p)));
    let oldSize = 0;
    while (oldSize !== live.size) {
      oldSize = live.size;
      for (const [a, b, , id] of arcs) if (live.has(a) && !cut.includes(id)) live.add(b);
    }
    return live;
  }
  const initial = reach([]);
  const results: Array<{ ids: string[]; loss: number; redundancy: number; distance: number }> = [];
  for (let mask = 0; mask < 2 ** candidates.length; mask++) {
    const ids = candidates.filter((_, i) => mask & (1 << i));
    const live = reach(ids);
    if (targets.some(k => live.has(k))) continue;
    let loss = 0, redundancy = 0, distance = 0;
    for (const n of nodes) {
      if (ids.includes(n.id)) distance += Math.min(...ports(n).map(k => dist.get(k) ?? Infinity));
      if (n.id !== target && ports(n).some(k => initial.has(k)) && !ports(n).some(k => live.has(k))) loss += n.criticality;
      // Lost 2N redundancy: a fed load keeps some, but not all, of its baseline feeds.
      const fed = ports(n).filter(k => initial.has(k));
      const kept = fed.filter(k => live.has(k)).length;
      if (n.id !== target && (n.criticality > 0 || n.kind === 'RACK_LOAD') && kept > 0 && kept < fed.length) redundancy++;
    }
    results.push({ ids, loss, redundancy, distance });
  }
  // Lexicographic objective: (|cut|, blackout loss, lost 2N redundancy, proximity, device IDs).
  return results.sort((a, b) => a.ids.length - b.ids.length || a.loss - b.loss || a.redundancy - b.redundancy ||
    a.distance - b.distance || (a.ids.join(',') < b.ids.join(',') ? -1 : 1))[0]?.ids;
}

function compare(s: SiteSnapshot, target: string) {
  s.topologyHash = computeTopologyHash(s.topology);
  const expected = oracle(s, target);
  const plan = computeMinimumIsolation(s, target);
  assert.equal(plan.status, expected ? 'OPTIMAL' : 'CANNOT_ISOLATE');
  assert.ok(plan.optimalityProven);
  assert.deepEqual(plan.isolators.map(r => r.deviceId), expected ?? []);
  if (expected) {
    // Menger: the exhaustive optimum size equals the max number of eligible-device-disjoint paths, and the
    // proof-carrying certificate re-verifies independently from the topology alone.
    const verdict = verifyIsolationCertificate(s.topology, plan.certificate!);
    assert.equal(verdict.valid, true, verdict.reasons.join('; '));
    assert.equal(verdict.optimalityCertified, true);
    assert.equal(plan.certificate!.k, expected.length);
  }
  return plan;
}

test('20. Hall 4 subset optimum includes existing shared devices, bleed, meters and single-feed loss', () => {
  const plan = compare(hall(), 'P-201');
  assert.deepEqual(plan.existingSharedDeviceIds, ['QA', 'TB-1', 'VR', 'VS']);
  assert.deepEqual(plan.isolators.map(r => r.requiredPosition), ['OPEN', 'OPEN', 'CLOSED', 'CLOSED']);
  assert.deepEqual(plan.dischargeRequirements, [{ deviceId: 'BV4', requiredPosition: 'OPEN', purpose: 'DISSIPATE' }]);
  assert.deepEqual(plan.meterIds, ['ME', 'MG']);
  assert.deepEqual(plan.affectedLoadIds, []);
  assert.deepEqual(plan.lostRedundancyIds, ['R4']);
  const s = hall();
  s.topology.edges = s.topology.edges.filter(e => e.to.nodeId !== 'R4' || e.to.portId !== 'b');
  assert.deepEqual(compare(s, 'P-201').affectedLoadIds, ['R4']);
});

test('21. Process bypass defeats VI, reverse leakage requires VO, distance favors D1 over Q1', () => {
  const s = buildProcess200Fixture(options);
  const plan = compare(s, 'P1');
  assert.deepEqual(plan.isolators.map(r => r.deviceId), ['D1', 'V0', 'VO', 'VS', 'VSR']);
  assert.deepEqual(plan.meterIds, ['ME', 'MH', 'MS']);
  assert.deepEqual(plan.dischargeRequirements.map(r => r.deviceId), ['BH', 'BS']);
  s.observations.V0.position = 'FAILED_OPEN';
  assert.equal(compare(s, 'P1').status, 'CANNOT_ISOLATE');
});

test('22. Faults, search exhaustion and unverified inputs cannot produce a false optimum', () => {
  const s = hall();
  for (const maxCandidates of [0, 1, 2]) {
    const plan = computeMinimumIsolation(s, 'P-201', { maxCandidates });
    assert.equal(plan.status, 'SEARCH_INCOMPLETE');
    assert.equal(plan.optimalityProven, false);
  }
  s.observations['TB-1'].fault = 'STUCK_CLOSED';
  assert.deepEqual(compare(s, 'P-201').blockingWitnesses[0].nodeIds, ['UPS-B', 'TB-1', 'BA', 'P-201']);
  s.observations['TB-1'].fault = 'UNVERIFIED';
  assert.equal(computeMinimumIsolation(s, 'P-201').status, 'UNKNOWN_UNVERIFIED');
  s.topology.verified = false;
  assert.equal(computeMinimumIsolation(s, 'P-201').status, 'UNKNOWN_UNVERIFIED');
});

test('23. One physical device interrupts multiple independent switch transfers for one charge', () => {
  const s = hall();
  const qa = s.topology.nodes.find(n => n.id === 'QA')!;
  qa.ports.push({ id: 'i2', carrier: 'ELECTRICAL_480V' }, { id: 'o2', carrier: 'ELECTRICAL_480V' });
  qa.transfers.push({ ...qa.transfers[0], id: 'second', from: 'i2', to: 'o2' });
  for (const e of s.topology.edges) {
    if (e.to.nodeId === 'TB-1') e.to = { nodeId: 'QA', portId: 'i2' };
    if (e.from.nodeId === 'TB-1') e.from = { nodeId: 'QA', portId: 'o2' };
  }
  assert.deepEqual(compare(s, 'BA').isolators.map(r => r.deviceId), ['QA']);
});

test('24. Exhaustive subset oracle on 128 generated networks with tie paths and collateral loads', () => {
  const s = hall();
  const t = s.topology;
  t.nodes = t.nodes.filter(n => ['UA', 'R4', 'BA'].includes(n.id));
  t.residuals = [];
  t.meters = [];
  const template = hall().topology.nodes.find(n => n.id === 'QA')!;
  for (let i = 0; i < 6; i++) {
    const id = 'D' + i;
    t.nodes.push({ ...template, id, transfers: [{ ...template.transfers[0], id: 'T' + i }] });
    s.observations[id] = { ...s.observations.QB, deviceId: id };
  }
  for (let mask = 0; mask < 128; mask++) {
    t.edges = [];
    function link(from: string, to: string, inlet = 'i') {
      t.edges.push({ id: 'e' + t.edges.length, from: { nodeId: from, portId: from === 'UA' ? 'e' : 'o' },
        to: { nodeId: to, portId: inlet }, carrier: 'ELECTRICAL_480V', type: 'ELECTRICAL_480V', direction: 'FORWARD' });
    }
    link('UA', 'D0'); link('D0', 'D1'); link('D1', 'D2'); link('D2', 'BA', 'e');
    link('UA', 'D3'); link('D3', 'D4'); link('D4', 'D5'); link('D5', 'BA', 'e');
    if (mask & 1) link('D0', 'D4');
    if (mask & 2) link('D4', 'D1');
    if (mask & 4) link('D5', 'D0');
    if (mask & 8) link('D2', 'R4', 'a');
    if (mask & 16) link('D3', 'R4', 'b');
    if (mask & 32) link('D0', 'D5');
    if (mask & 64) link('D1', 'BA', 'e');
    compare(s, 'BA');
  }
});

test('One worker can leave active work only while another worker covers each released isolator on that permit', () => {
  const s = hall();
  const permitId = 'DC-101';
  assert.equal(validatePersonalLockRelease(s, permitId, 'alice').allowed, false);
  for (const device of ['QA', 'TB-1']) {
    const claim = s.claims['C-DC-102-' + device];
    const id = 'extra-' + device;
    s.claims[id] = { ...claim, id, permitId };
    const release = validatePersonalLockRelease(s, permitId, 'alice');
    assert.equal(release.allowed, device === 'TB-1');
    assert.equal(validatePersonalLockRelease(s, permitId, 'alice', ['QA']).allowed, true);
  }
});

test('Two permits sharing an instrument and epoch must each provide their own proof', () => {
  const s = hall();
  const other = structuredClone(s.permits['DC-101']);
  other.id = 'OTHER';
  other.jiraIssueId = other.issueKey = 'OPS-888';
  s.permits[other.id] = other;
  for (const claim of Object.values(s.claims).filter(c => c.permitId === 'DC-101')) {
    const id = 'other-' + claim.id;
    s.claims[id] = { ...claim, id, permitId: other.id };
  }
  assert.equal(evaluatePermit(s, 'DC-101', options).zeroEnergyVerified, true);
  assert.deepEqual(evaluatePermit(s, other.id, options).missingMeterIds, ['MA']);
  const evidence = { ...s.meters.MA[0], id: 'other-meter', permitId: other.id };
  s.meters.MA.push(evidence);
  assert.equal(evaluatePermit(s, other.id, options).zeroEnergyVerified, true);
  evidence.reading = '120.0';
  assert.equal(evaluatePermit(s, 'DC-101', options).zeroEnergyVerified, false);
});
