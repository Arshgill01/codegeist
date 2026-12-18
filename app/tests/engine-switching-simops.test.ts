import test from 'node:test';
import assert from 'node:assert/strict';
import { buildHall4Fixture, buildProcess200Fixture } from '../src/domain/zeroenergy/fixtures';
import { simulateSwitchAction } from '../src/domain/zeroenergy/switching';
import { evaluateAndRepairSimops } from '../src/domain/zeroenergy/simops';
import type { Hazard, SiteSnapshot } from '../src/domain/zeroenergy/types';

const options = { siteId: 'demo', projectKey: 'DC', currentUser: { accountId: 'me', displayName: 'User' } };
const hall = () => buildHall4Fixture(options);
const tie = { deviceId: 'TB-1', desiredPosition: 'CLOSED' as const };
const goal = { serviceGoal: { targetNodeId: 'R4' } };

test('25. Forced tie closure is immutable and exposes every shared permit with a primary witness', () => {
  const s = hall();
  const copy = structuredClone(s);
  const result = simulateSwitchAction(s, [tie], goal);
  assert.deepEqual(s, copy);
  assert.equal(result.decision, 'BLOCKED');
  assert.ok(result.conflictingLockIds.includes('EL-TB-1'));
  assert.deepEqual(result.newlyExposedPermits.map(p => p.issueKey), ['DC-101', 'DC-102', 'DC-103']);
  assert.deepEqual(result.allBlockingPermits.map(p => p.issueKey), ['DC-102', 'DC-103', 'DC-101']);
  const pump = result.newlyExposedPermits[1];
  assert.deepEqual(pump.holderDisplayNames, ['User']);
  assert.deepEqual(pump.witnesses[0].nodeIds, ['UPS-B', 'TB-1', 'BA', 'P-201']);
  assert.equal(pump.witnesses[0].physicalHops, 3);
  assert.ok(result.newlyEnergized.some(p => p.nodeId === 'P-201' && p.portId === 'e'));
});

test('26. BFS restores Rack 4 via QB, honors exact port goals, locks and search limits', () => {
  const s = hall();
  const alt = simulateSwitchAction(s, [tie], goal).safeAlternative!;
  assert.equal(alt.status, 'OPTIMAL');
  assert.deepEqual(alt.actions, [{ deviceId: 'QB', desiredPosition: 'CLOSED' }]);
  assert.deepEqual(alt.energizedPathNodeIds, ['UPS-B', 'QB', 'BB', 'PDB', 'R4']);
  assert.equal(alt.energizedEdgeIds.length, 4);
  const safe = simulateSwitchAction(s, alt.actions);
  assert.equal(safe.decision, 'NO_MODELED_CONFLICT');
  assert.ok(safe.newlyEnergized.some(p => p.nodeId === 'R4' && p.portId === 'b'));
  assert.equal(simulateSwitchAction(s, [tie], { serviceGoal: { targetNodeId: 'R4', requiredPortIds: ['a'] } })
    .safeAlternative?.status, 'INFEASIBLE');
  assert.equal(simulateSwitchAction(s, [tie], { ...goal, maxStates: 0 }).safeAlternative?.status, 'SEARCH_INCOMPLETE');
  const multi = hall();
  const qb = multi.topology.nodes.find(n => n.id === 'QB')!;
  multi.topology.nodes.push({ ...qb, id: 'QC', transfers: [{ ...qb.transfers[0], id: 'T-QC' }] });
  multi.observations.QC = { ...multi.observations.QB, deviceId: 'QC' };
  const feed = multi.topology.edges.find(e => e.to.nodeId === 'BB')!;
  feed.to = { nodeId: 'QC', portId: 'i' };
  multi.topology.edges.push({ ...feed, id: 'last', from: { nodeId: 'QC', portId: 'o' }, to: { nodeId: 'BB', portId: 'e' } });
  const sequence = simulateSwitchAction(multi, [tie], goal).safeAlternative!;
  assert.deepEqual(sequence.actions.map(a => a.deviceId), ['QB', 'QC']);
  assert.equal(simulateSwitchAction(multi, sequence.actions).decision, 'NO_MODELED_CONFLICT');
  multi.permits['DC-101'].scope.hazards = ['HOT_WORK'];
  assert.equal(simulateSwitchAction(multi, [tie], goal).safeAlternative?.status, 'INFEASIBLE');
  s.observations.QB.fault = 'STUCK_OPEN';
  assert.equal(simulateSwitchAction(s, [tie], goal).safeAlternative?.status, 'INFEASIBLE');
  s.topology.verified = false;
  assert.equal(simulateSwitchAction(s, alt.actions).decision, 'UNKNOWN');
});

test('27. Intermediate violations and residual recharge survive subsequent restoration of the switch', () => {
  const s = hall();
  const result = simulateSwitchAction(s, [tie, { deviceId: 'TB-1', desiredPosition: 'OPEN' }]);
  assert.equal(result.decision, 'BLOCKED');
  assert.equal(result.newlyExposedPermits.length, 3);
  assert.deepEqual(result.newlyEnergized, []);
  const r = simulateSwitchAction(s, [{ deviceId: 'VS', desiredPosition: 'OPEN' }, { deviceId: 'VS', desiredPosition: 'CLOSED' }]);
  assert.deepEqual(r.residualsRecharged, ['A4']);
  assert.equal(r.decision, 'BLOCKED');
  const process = buildProcess200Fixture(options);
  const reverse = simulateSwitchAction(process, [{ deviceId: 'VO', desiredPosition: 'OPEN' }]);
  assert.equal(reverse.decision, 'BLOCKED');
  assert.deepEqual(reverse.newlyExposedPermits[0].witnesses[0].nodeIds, ['H', 'VO', 'CV', 'P1']);
  assert.equal(simulateSwitchAction(process, [{ deviceId: 'BY', desiredPosition: 'CLOSED' }]).decision, 'UNKNOWN');
});

test('28. Provenance distinguishes an additional source on a live bus from energization and outage', () => {
  const s = hall();
  s.observations.QA.position = 'CLOSED';
  const result = simulateSwitchAction(s, [tie]);
  assert.ok(result.newlyAddedSourcePorts.some(p => p.nodeId === 'BA'));
  assert.ok(!result.newlyEnergized.some(p => p.nodeId === 'BA'));
  s.observations.QB.position = 'CLOSED';
  const outage = simulateSwitchAction(s, [{ deviceId: 'QB', desiredPosition: 'OPEN' }]);
  assert.ok(outage.newlyDeenergized.some(p => p.nodeId === 'R4' && p.portId === 'b'));
  assert.equal(simulateSwitchAction(hall(), [{ deviceId: 'none', desiredPosition: 'OPEN' }]).decision, 'UNKNOWN');
});

test('29. Half-open windows, zone symmetry, identical hazards and overhead lifts', () => {
  const s = hall();
  const a = s.permits['DC-102'], b = s.permits['DC-104'];
  s.permits = { [a.id]: a, [b.id]: b };
  b.schedule.prerequisites = [];
  b.schedule.proposedStart = 660;
  const conflicts = () => evaluateAndRepairSimops(s).initialConflicts.length;
  assert.equal(conflicts(), 0);
  b.schedule.proposedStart--;
  assert.equal(conflicts(), 1);
  b.scope.hazards = a.scope.hazards;
  assert.equal(conflicts(), 0);
  a.scope.hazards = b.scope.hazards = ['OVERHEAD_LIFT'];
  assert.equal(conflicts(), 1);
  b.scope.zoneIds = ['Z-COOL'];
  assert.equal(conflicts(), 1);
  a.scope.zoneIds = ['Z-SWGR'];
  b.scope.zoneIds = ['Z-POD'];
  assert.equal(conflicts(), 0);
});

test('30. Hall 4 repairs exactly two conflicts to 11:00–12:00 with fixed work preserved', () => {
  const s = hall();
  const before = structuredClone(s);
  const plan = evaluateAndRepairSimops(s);
  assert.deepEqual(s, before);
  assert.equal(plan.status, 'OPTIMAL');
  assert.deepEqual(plan.initialConflicts.map(c => c.kind).sort(), ['PREREQUISITE', 'SPATIAL_HAZARD']);
  assert.deepEqual(plan.repairedConflicts, []);
  assert.deepEqual(plan.after.map(a => [a.startMinute, a.endMinute]), [[480, 600], [540, 660], [480, 600], [660, 720]]);
  assert.equal(plan.totalDisplacementMinutes, 90);
  assert.deepEqual(plan.after.slice(0, 3), plan.before.slice(0, 3));
});

test('31. Prerequisite cycles, impossible fixed or active windows and invalid minutes fail closed', () => {
  for (const mutate of [
    (s: SiteSnapshot) => s.permits['DC-103'].schedule.prerequisites.push('DC-104'),
    (s: SiteSnapshot) => s.permits['DC-104'].schedule.fixedStart = 570,
    (s: SiteSnapshot) => s.permits['DC-104'].phase = 'WORK_ACTIVE',
    (s: SiteSnapshot) => s.permits['DC-104'].schedule.durationMinutes = 0.5,
    (s: SiteSnapshot) => s.permits['DC-104'].schedule.prerequisites.push('unknown'),
    (s: SiteSnapshot) => s.permits['DC-104'].schedule.deadlineMinute = Number.MAX_SAFE_INTEGER + 1,
  ]) {
    const s = hall();
    mutate(s);
    assert.equal(evaluateAndRepairSimops(s).status, 'INFEASIBLE');
  }
  assert.equal(evaluateAndRepairSimops(hall(), { maxBranches: 0 }).status, 'UNKNOWN');
});

function bruteForce(s: SiteSnapshot) {
  const jobs = Object.values(s.permits);
  const starts: number[] = [];
  let best: number[] | undefined;
  function place(i: number) {
    if (i === jobs.length) {
      const end = Math.max(...jobs.map((p, j) => starts[j] + p.schedule.durationMinutes));
      const cost = jobs.reduce((sum, p, j) => sum + Math.abs(p.schedule.proposedStart - starts[j]), 0);
      const score = [end, cost, ...starts];
      const first = best && score.findIndex((v, k) => v !== best![k]);
      if (!best || (first !== undefined && first >= 0 && score[first] < best[first])) best = score;
      return;
    }
    const { schedule: w, scope } = jobs[i];
    for (let k = w.releaseMinute; k + w.durationMinutes <= w.deadlineMinute; k++) {
      if (w.fixedStart !== undefined && k !== w.fixedStart) continue;
      const blocked = jobs.slice(0, i).some((p, j) => {
        const end = starts[j] + p.schedule.durationMinutes;
        if (w.prerequisites.includes(p.id) && end > k) return true;
        const hazard = p.scope.hazards[0], other = scope.hazards[0];
        const conflict = p.scope.zoneIds[0] === scope.zoneIds[0] || hazard !== other || hazard === 'OVERHEAD_LIFT';
        return conflict && k < end && starts[j] < k + w.durationMinutes;
      });
      if (blocked) continue;
      starts[i] = k;
      place(i + 1);
    }
  }
  place(0);
  return best;
}

test('32. Exact makespan, displacement and lexicographic starts match 500 small-horizon enumeration oracles', () => {
  const s = hall();
  let seed = 8080;
  function random(n: number) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor(seed * n / 2 ** 32);
  }
  const hazards: Hazard[] = ['HOT_WORK', 'PRESSURIZED_OPENING', 'OVERHEAD_LIFT'];
  for (let run = 0; run < 500; run++) {
    const jobs = Object.values(s.permits);
    for (const [i, p] of jobs.entries()) {
      p.phase = 'DRAFT';
      p.scope.hazards = [hazards[random(3)]];
      p.scope.zoneIds = [random(2) ? 'Z-COOL' : 'Z-POD'];
      p.schedule = { durationMinutes: 1 + random(2), releaseMinute: random(3), deadlineMinute: 6 + random(3),
        proposedStart: random(8), prerequisites: i && !random(3) ? [jobs[random(i)].id] : [],
        ...(!random(8) ? { fixedStart: random(6) } : {}) };
    }
    const expected = bruteForce(s);
    const actual = evaluateAndRepairSimops(s);
    assert.equal(actual.status, expected ? 'OPTIMAL' : 'INFEASIBLE', 'run ' + run);
    if (expected) assert.deepEqual([actual.optimalMakespanMinutes, actual.totalDisplacementMinutes,
      ...actual.after.map(a => a.startMinute)], expected, 'run ' + run);
  }
});
