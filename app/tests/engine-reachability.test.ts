import test from 'node:test';
import assert from 'node:assert/strict';
import { buildHall4Fixture, buildProcess200Fixture } from '../src/domain/zeroenergy/fixtures';
import { evaluateReachability, formatWitnessPath } from '../src/domain/zeroenergy/reachability';
import {
  parseTopologyCsv, parseTopologyJson, serializeTopologyCsv, serializeTopologyJson, validateTopology,
} from '../src/domain/zeroenergy/topology';
import type { PortRef, SiteSnapshot, Topology } from '../src/domain/zeroenergy/types';

const options = { siteId: 'demo', projectKey: 'DC', currentUser: { accountId: 'me', displayName: 'User' } };
const hall = () => buildHall4Fixture(options);
const port = (nodeId: string, portId = 'e') => ({ nodeId, portId });
function live(site: SiteSnapshot, target: PortRef, proof = false) {
  return evaluateReachability(site, proof ? 'PROOF' : 'OBSERVED', { targetPorts: [target] }).witnesses[0];
}

test('1. Presets keep their cardinalities, typed coverage, coordinates and unverified import boundary', () => {
  for (const [s, nodes, edges, permits] of [[hall(), 24, 23, 4], [buildProcess200Fixture(options), 20, 21, 3]] as const) {
    const t = s.topology;
    assert.deepEqual([t.nodes.length, t.edges.length, t.zones.length, Object.keys(s.permits).length], [nodes, edges, 3, permits]);
    for (const n of t.nodes) {
      const b = t.zones.find(z => z.id === n.zoneIds[0])!.bounds;
      assert.ok(n.layout.x >= b.x + 32 && n.layout.x <= b.x + b.width - 32 && n.layout.y >= b.y + 32 && n.layout.y <= b.y + b.height - 32);
      for (const m of t.nodes) if (n !== m) assert.ok(Math.hypot(n.layout.x - m.layout.x, n.layout.y - m.layout.y) >= 90);
    }
    t.name += ', "Unit"\r\nΔ';
    const expected = { ok: true, topology: { ...t, verified: false } };
    assert.deepEqual(parseTopologyJson(serializeTopologyJson(t)), expected);
    assert.deepEqual(parseTopologyCsv(serializeTopologyCsv(t)), expected);
    assert.ok(t.verified);
  }
});

test('2. Import rejects malformed, oversized or forged topology and nested records atomically', () => {
  const t = hall().topology;
  const mutations: Array<(t: Topology) => void> = [
    t => Object.assign(t, { claims: {} }), t => Object.assign(t.nodes[0].ports[0], { extra: 0 }),
    t => t.nodes.push(t.nodes[0]), t => t.nodes[0].id = 'x.y', t => t.edges[0].from.portId = 'absent',
    t => t.edges[0].carrier = 'HYDROCARBON', t => t.zones[0].adjacentZoneIds = [],
    t => t.nodes[0].device = t.nodes.find(n => n.id === 'QA')!.device,
    t => t.nodes.find(n => n.id === 'BA')!.device = t.nodes.find(n => n.id === 'QA')!.device,
    t => t.residuals[0].meterIds = ['none'], t => t.meters[0].covers[0].nodeId = 'none',
    t => t.name = 'λ'.repeat(100000),
  ];
  for (const mutate of mutations) {
    const copy = structuredClone(t);
    mutate(copy);
    assert.equal(validateTopology(copy).ok, false, String(mutate));
  }
  const csv = serializeTopologyCsv(t);
  for (const bad of [csv.slice(0, -4), csv.replace('NODE,UA', 'NODE,UB'), csv + 'bad', csv.replace('META', 'LOCK'),
    csv.replace(',"{', ',""x{'), csv.replace('record', 'records')]) assert.equal(parseTopologyCsv(bad).ok, false);
  assert.equal(parseTopologyJson('{').ok, false);
});

test('3. Electrical open stops observations but proof requires an active verified claim', () => {
  const s = hall();
  assert.equal(live(s, port('BB')), undefined);
  assert.ok(live(s, port('BB'), true));
  assert.equal(live(s, port('BA'), true), undefined);
  s.claims = {};
  assert.ok(live(s, port('BA'), true));
  assert.equal(live(s, port('BA')), undefined);
  s.observations.QA.position = 'FAILED_OPEN';
  assert.equal(live(s, port('BA')), undefined);
  s.observations.QA.fault = 'STUCK_CLOSED';
  assert.ok(live(s, port('BA')));
});

test('4. Process valves transmit open and failed-open flow, never credit leaking seats', () => {
  const s = buildProcess200Fixture(options);
  const inlet = port('BY', 'o');
  assert.equal(live(s, inlet), undefined);
  s.observations.V0.position = 'OPEN';
  assert.ok(live(s, inlet));
  s.observations.V0.position = 'CLOSED';
  assert.equal(live(s, inlet), undefined);
  s.observations.V0.fault = 'LEAKING';
  assert.ok(live(s, inlet));
});

test('5. A healthy check valve has a conservative reverse path only in proof', () => {
  const s = buildProcess200Fixture(options);
  s.observations.VO.position = 'OPEN';
  const outlet = port('P1', 'ho');
  assert.equal(live(s, outlet), undefined);
  const w = live(s, outlet, true);
  assert.deepEqual(w.source, port('H', 'r'));
  assert.equal(formatWitnessPath(w), 'H → VO → CV → P1');
  s.observations.CV.fault = 'REVERSE_LEAK';
  assert.ok(live(s, outlet));
});

test('6. Unknown observations conduct conservatively and flag uncertainty', () => {
  const s = hall();
  s.observations.QA.position = 'UNKNOWN';
  assert.deepEqual(live(s, port('BA')).uncertainDeviceIds, ['QA']);
  delete s.observations.QA;
  assert.deepEqual(live(s, port('BA'), true).uncertainDeviceIds, ['QA']);
});

test('7. Pump carriers and independent rack feeds never cross', () => {
  const s = hall();
  assert.ok(live(s, port('P-201', 'g')));
  assert.equal(live(s, port('P-201')), undefined);
  s.observations.QB.position = 'CLOSED';
  assert.ok(live(s, port('R4', 'b')));
  assert.equal(live(s, port('R4', 'a')), undefined);
});

test('8. Backfeed witness counts physical edges only and terminates on bidirectional cycles', () => {
  const s = hall();
  s.observations['TB-1'].position = 'CLOSED';
  const w = live(s, port('P-201'), true);
  assert.equal(formatWitnessPath(w), 'UPS-B → TB-1 → BA → P-201');
  assert.equal(w.physicalHops, 3);
  assert.deepEqual(w.transferIds, ['T-TB-1']);
});

test('9. Enumeration order is independent of input array order, even for equal cost paths', () => {
  const s = hall();
  s.observations['TB-1'].position = s.observations.QA.position = 'CLOSED';
  const solve = () => evaluateReachability(s, 'PROOF', { targetPorts: [port('BA')], witnessMode: 'ALL_SHORTEST' });
  const a = solve();
  assert.equal(a.witnesses.length, 2);
  s.topology.nodes.reverse();
  s.topology.edges.reverse();
  for (const n of s.topology.nodes) { n.ports.reverse(); n.transfers.reverse(); }
  assert.deepEqual(solve(), a);
  assert.deepEqual(live(s, port('BA'), true), a.witnesses[0]);
});

test('10. Simple paths include longer alternatives, pagination cannot hide energized ports', () => {
  const s = hall();
  s.observations.QA.position = 'CLOSED';
  const opts = { targetPorts: [port('BA')], witnessMode: 'ALL_SIMPLE' as const };
  const all = evaluateReachability(s, 'PROOF', opts);
  assert.deepEqual(all.witnesses.map(w => w.physicalHops).sort(), [2, 3]);
  const truncated = evaluateReachability(s, 'PROOF', { ...opts, maxWitnesses: 0 });
  assert.equal(truncated.witnessEnumerationComplete, false);
  assert.deepEqual(truncated.energizedPorts, all.energizedPorts);
  assert.deepEqual(truncated.energizedEdgeIds, all.energizedEdgeIds);
});

test('11. Only an explicit conversion can carry a feed into a different carrier', () => {
  const s = hall();
  const n = s.topology.nodes.find(n => n.id === 'UPS-A')!;
  n.ports.push({ id: 'dc', carrier: 'ELECTRICAL_DC' });
  assert.equal(live(s, port(n.id, 'dc')), undefined);
  const transfer = { id: 'rectifier', from: 'e', to: 'dc', direction: 'FORWARD', kind: 'CONVERT' } as const;
  n.transfers.push(transfer);
  assert.equal(live(s, port(n.id, 'dc')).physicalHops, 0);
  n.transfers[0] = { ...transfer, kind: 'PASS' };
  assert.equal(validateTopology(s.topology).ok, false);
});

test('12. Removing an observed isolation never shrinks reachability', () => {
  for (const id of ['QA', 'QB', 'TB-1', 'VR', 'VS']) {
    const s = hall();
    const a = evaluateReachability(s, 'OBSERVED');
    s.observations[id].position = 'UNKNOWN';
    const b = evaluateReachability(s, 'OBSERVED');
    assert.ok(a.energizedNodeIds.every(n => b.energizedNodeIds.includes(n)));
    assert.ok(a.energizedEdgeIds.every(e => b.energizedEdgeIds.includes(e)));
  }
});

// Enumerate every simple path independently, with a four-bit per-path visited set.
function compareGraph(site: SiteSnapshot, mask: number, paired: boolean, source: number) {
  const refs = Array.from({ length: 4 }, (_, i) => port('N' + (paired ? i >> 1 : i), 'p' + i));
  const t = site.topology;
  t.nodes = [];
  t.edges = [];
  const neighbors: number[][] = [[], [], [], []];
  for (let i = 0; i < 4; i++) {
    const { nodeId: id, portId } = refs[i];
    if (!paired || i % 2 === 0) t.nodes.push({ id, label: id, zoneIds: ['Z'], layout: { x: i, y: 0 },
      ports: [], transfers: [], kind: 'BUS', criticality: 0, sourcePorts: [] });
    const n = t.nodes.at(-1)!;
    n.ports.push({ id: portId, carrier: 'ELECTRICAL_480V' });
    if (i === source) n.sourcePorts.push(portId);
    for (let j = 0; j < 4; j++) {
      if (i === j) continue;
      const present = mask & 1;
      mask >>= 1;
      if (!present) continue;
      neighbors[i].push(j);
      const arc = { id: 'a' + i + j, direction: 'FORWARD' as const };
      if (id === refs[j].nodeId) n.transfers.push({ ...arc, from: portId, to: refs[j].portId, kind: 'PASS' });
      else t.edges.push({ ...arc, from: refs[i], to: refs[j], carrier: 'ELECTRICAL_480V', type: 'ELECTRICAL_480V' });
    }
  }
  const cost = Array(4).fill(Infinity), counts = Array(4).fill(0);
  function walk(i: number, visited: number, rank: number) {
    if (rank < cost[i]) { cost[i] = rank; counts[i] = 0; }
    if (rank === cost[i]) counts[i]++;
    for (const j of neighbors[i]) {
      if (visited & (1 << j)) continue;
      walk(j, visited | (1 << j), rank + (refs[i].nodeId === refs[j].nodeId ? 1 : 11));
    }
  }
  walk(source, 1 << source, 0);
  const r = evaluateReachability(site, 'OBSERVED', { witnessMode: 'ALL_SHORTEST' });
  assert.equal(r.energizedPorts.length, cost.filter(Number.isFinite).length);
  for (const w of r.witnesses) {
    const index = Number(w.target.portId[1]);
    assert.equal(w.physicalHops * 11 + w.transferIds.length, cost[index]);
    counts[index]--;
  }
  assert.deepEqual(counts, [0, 0, 0, 0]);
}

test('13. Exhaustive four-vertex oracle over all 4096 directed graphs', () => {
  const s = hall();
  s.topology.residuals = [];
  for (let mask = 0; mask < 4096; mask++) compareGraph(s, mask, false, 0);
});

test('14. 10,000 seeded mixed zero-cost and physical arc graphs match simple-path oracle', () => {
  const s = hall();
  s.topology.residuals = [];
  let seed = 20261218;
  for (let i = 0; i < 10000; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    compareGraph(s, seed >>> 20, true, seed & 3);
  }
});
