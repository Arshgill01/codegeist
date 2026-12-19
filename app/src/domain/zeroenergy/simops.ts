import type {
  Hazard, Id, LockHoldoverEnvelope, SimopsAllocation, SimopsConflict, SimopsPlan, SiteSnapshot, ScheduledWork,
} from './types';

export interface SimopsOptions {
  maxBranches?: number;
}

const HAZARD_LABELS: Record<Hazard, string> = {
  HOT_WORK: 'hot work',
  LIVE_ELECTRICAL: 'live electrical work',
  PRESSURIZED_OPENING: 'pressurized opening',
  CONFINED_SPACE: 'confined space entry',
  OVERHEAD_LIFT: 'overhead lift',
};

export function humanHazard(hazard: Hazard): string {
  return Object.hasOwn(HAZARD_LABELS, hazard) ? HAZARD_LABELS[hazard] : String(hazard).toLowerCase().replaceAll('_', ' ');
}

function hazardOverlapReason([a, b]: [Hazard, Hazard]): string {
  const first = humanHazard(a);
  return `${first.charAt(0).toUpperCase()}${first.slice(1)} overlaps ${humanHazard(b)}`;
}

/**
 * Shared-isolator lock holdover: for every isolator required by ≥ 2 scheduled permits, the equipment lock must
 * stay applied across `[minStart, maxEnd]` of their windows. A permit finishing before the envelope closes
 * cannot restore through that isolator until the remaining holders clear (OSHA 1910.147(f)(3)).
 */
export function computeLockHoldoverEnvelopes(snapshot: SiteSnapshot, allocations: SimopsAllocation[]): LockHoldoverEnvelope[] {
  const windows = new Map(allocations.map(a => [a.permitId, a]));
  const holders = new Map<Id, Id[]>();
  for (const p of Object.values(snapshot.permits)) {
    if (p.phase === 'RESTORED' || !windows.has(p.id)) continue;
    const devices = new Set([...p.scope.mandatoryDeviceIds,
      ...p.isolationRequirements.filter(r => r.purpose === 'ISOLATE').map(r => r.deviceId)]);
    for (const d of devices) holders.set(d, [...(holders.get(d) ?? []), p.id]);
  }
  const key = (id: Id) => snapshot.permits[id].issueKey;
  return [...holders.entries()]
    .filter(([, permitIds]) => permitIds.length >= 2)
    .sort(([a], [b]) => a < b ? -1 : 1)
    .map(([deviceId, ids]) => {
      const permitIds = [...ids].sort();
      const minStartMinute = Math.min(...permitIds.map(id => windows.get(id)!.startMinute));
      const maxEndMinute = Math.max(...permitIds.map(id => windows.get(id)!.endMinute));
      const restorationConflicts = permitIds
        .filter(id => windows.get(id)!.endMinute < maxEndMinute)
        .map(id => {
          const restoreAtMinute = windows.get(id)!.endMinute;
          const heldBy = permitIds.filter(o => o !== id && windows.get(o)!.endMinute > restoreAtMinute);
          return {
            permitId: id, issueKey: key(id), restoreAtMinute, heldUntilMinute: maxEndMinute,
            waitMinutes: maxEndMinute - restoreAtMinute, heldByPermitIds: heldBy, heldByIssueKeys: heldBy.map(key),
            reason: `${key(id)} finishes at minute ${restoreAtMinute} but ${deviceId} stays locked by ${heldBy.map(key).join(', ')} until minute ${maxEndMinute}; restoration through ${deviceId} must hold over ${maxEndMinute - restoreAtMinute} min.`,
          };
        });
      return {
        deviceId, permitIds, issueKeys: permitIds.map(key), minStartMinute, maxEndMinute,
        holdMinutes: maxEndMinute - minStartMinute, restorationConflicts,
      };
    });
}

/** Turnaround envelope `[min release, max deadline]` across the site's permits (default 480..720). */
export function turnaroundEnvelope(snapshot: SiteSnapshot): { releaseMinute: number; deadlineMinute: number } {
  const permits = Object.values(snapshot.permits);
  if (!permits.length) return { releaseMinute: 480, deadlineMinute: 720 };
  return {
    releaseMinute: Math.min(...permits.map(p => p.schedule.releaseMinute)),
    deadlineMinute: Math.max(...permits.map(p => p.schedule.deadlineMinute)),
  };
}

type Pair = [number, number];

function spatial(a: ScheduledWork, b: ScheduledWork, snapshot: SiteSnapshot) {
  for (const x of a.zoneIds) for (const y of b.zoneIds) {
    const adjacent = snapshot.topology.zones.some(z => (z.id === x && z.adjacentZoneIds.includes(y)) ||
      (z.id === y && z.adjacentZoneIds.includes(x)));
    for (const h of a.hazards) for (const k of b.hazards) {
      if (x === y || (adjacent && (h !== k || h === 'OVERHEAD_LIFT'))) {
        return { zonePair: [x, y] as [Id, Id], hazardPair: [h, k] as [Hazard, Hazard] };
      }
    }
  }
}

function lexEarlier(a: number[], b: number[]) {
  const i = a.findIndex((v, i) => v !== b[i]);
  return i >= 0 && a[i] < b[i];
}

export function evaluateAndRepairSimops(
  snapshot: SiteSnapshot,
  options: SimopsOptions = {},
): SimopsPlan {
  const work: ScheduledWork[] = Object.keys(snapshot.permits).sort().map(id => {
    const p = snapshot.permits[id];
    return { permitId: id, issueKey: p.issueKey, summary: p.summary, zoneIds: p.scope.zoneIds,
      hazards: p.scope.hazards, ...p.schedule, fixedStart: p.schedule.fixedStart ??
        (['WORK_ACTIVE', 'CLEARANCE_REQUESTED', 'RESTORED'].includes(p.phase) ? p.schedule.proposedStart : undefined) };
  });
  const n = work.length;
  const duration = work.map(w => w.durationMinutes);
  const proposed = work.map(w => w.proposedStart);
  const initial = work.map(w => w.fixedStart ?? w.proposedStart);
  const makespan = (s: number[]) => n ? Math.max(...s.map((v, i) => v + duration[i])) : 0;
  function allocations(starts: number[]): SimopsAllocation[] {
    return work.map((w, i) => ({ permitId: w.permitId, issueKey: w.issueKey, startMinute: starts[i],
      endMinute: starts[i] + duration[i], proposedStartMinute: proposed[i], fixed: w.fixedStart !== undefined }));
  }
  const precedence: Pair[] = [];
  const exclusions: Pair[] = [];
  const initialConflicts: SimopsConflict[] = [];
  function pair(i: number, j: number) {
    return { permitA: work[i].permitId, issueKeyA: work[i].issueKey, permitB: work[j].permitId, issueKeyB: work[j].issueKey };
  }
  const overlaps = (s: number[], i: number, j: number) => s[i] < s[j] + duration[j] && s[j] < s[i] + duration[i];
  let invalid = false;
  for (const [i, w] of work.entries()) {
    const s = initial[i], end = s + duration[i];
    if (![s, end, proposed[i], duration[i], w.releaseMinute, w.deadlineMinute, w.deadlineMinute - duration[i]]
      .every(Number.isSafeInteger) || duration[i] <= 0 ||
      (snapshot.permits[w.permitId].phase === 'WORK_ACTIVE' && s !== proposed[i])) invalid = true;
    if (s < w.releaseMinute || end > w.deadlineMinute || duration[i] <= 0) {
      initialConflicts.push({ ...pair(i, i), kind: 'WINDOW_BOUND', reason: 'Outside available work window' });
    }
    for (const id of w.prerequisites) {
      const j = work.findIndex(other => other.permitId === id);
      if (j < 0) { invalid = true; continue; }
      precedence.push([j, i]);
      if (initial[j] + duration[j] > s) {
        initialConflicts.push({ ...pair(i, j), kind: 'PREREQUISITE', reason: work[j].issueKey + ' must finish first' });
      }
    }
    for (let j = 0; j < i; j++) {
      const conflict = spatial(w, work[j], snapshot);
      if (!conflict) continue;
      exclusions.push([i, j]);
      if (overlaps(initial, i, j)) {
        initialConflicts.push({ ...pair(i, j), kind: 'SPATIAL_HAZARD', ...conflict,
          overlapStartMinute: Math.max(s, initial[j]), overlapEndMinute: Math.min(end, initial[j] + duration[j]),
          reason: hazardOverlapReason(conflict.hazardPair) });
      }
    }
  }

  let examinedBranches = 0, incomplete = false;
  let best: number[] | undefined;
  let finish = Infinity, displacement = Infinity;
  function search(edges: Pair[], low: number[], high: number[]) {
    if (examinedBranches >= (options.maxBranches ?? 100000)) { incomplete = true; return; }
    examinedBranches++;
    const successors = work.map(() => [] as number[]);
    const indegree = work.map(() => 0);
    for (const [i, j] of edges) {
      successors[i].push(j);
      indegree[j]++;
    }
    const order = work.map((_, i) => i).filter(i => !indegree[i]);
    for (const i of order) {
      if (low[i] > high[i]) return;
      for (const j of successors[i]) {
        low[j] = Math.max(low[j], low[i] + duration[i]);
        if (--indegree[j] === 0) order.push(j);
      }
    }
    if (order.length !== n) return;
    const lowerFinish = makespan(low);
    if (lowerFinish > finish) return;
    // For this DAG, first resolve disjunctions that obstruct its earliest finish.
    // Keep the original deadlines in child branches: imposing a new order can raise that finish.
    const overlap = exclusions.find(([i, j]) => overlaps(low, i, j));
    if (overlap) {
      const [i, j] = overlap;
      search([...edges, [i, j]], [...low], [...high]);
      search([...edges, [j, i]], [...low], [...high]);
      return;
    }
    // Earliest is feasible. Constrain the secondary optimization to that makespan.
    for (const i of order.reverse()) {
      high[i] = Math.min(high[i], lowerFinish - duration[i]);
      for (const j of successors[i]) high[i] = Math.min(high[i], high[j] - duration[i]);
      if (low[i] > high[i]) return;
    }
    const starts = proposed.map((v, i) => Math.max(low[i], Math.min(high[i], v)));
    const cost = starts.reduce((sum, v, i) => sum + Math.abs(v - proposed[i]), 0);
    if (lowerFinish === finish && cost > displacement) return;
    const violation = edges.find(([i, j]) => starts[i] + duration[i] > starts[j]);
    if (violation) {
      // Every feasible integer assignment either moves i earlier or j later.
      const [i, j] = violation;
      const gap = starts[i] + duration[i] - starts[j];
      const split = starts[i] - Math.ceil(gap / 2);
      const earlier = [...high], later = [...low];
      earlier[i] = split;
      later[i] = split + 1;
      search(edges, [...low], earlier);
      search(edges, later, [...high]);
      return;
    }
    const clash = exclusions.find(([i, j]) => overlaps(starts, i, j));
    if (clash) {
      const [i, j] = clash;
      search([...edges, [i, j]], [...low], [...high]);
      search([...edges, [j, i]], [...low], [...high]);
      return;
    }
    if (!best || lowerFinish < finish || cost < displacement || (cost === displacement && lexEarlier(starts, best))) {
      best = starts;
      finish = lowerFinish;
      displacement = cost;
    }
  }
  if (!invalid) search(precedence, work.map(w => w.fixedStart === undefined ? w.releaseMinute : Math.max(w.releaseMinute, w.fixedStart)),
    work.map(w => Math.min(w.deadlineMinute - w.durationMinutes, w.fixedStart ?? Infinity)));
  const after = allocations(best ?? initial);
  return {
    status: best ? incomplete ? 'FEASIBLE_UNPROVEN' : 'OPTIMAL' : incomplete ? 'UNKNOWN' : 'INFEASIBLE',
    initialConflicts, repairedConflicts: best ? [] : initialConflicts, before: allocations(initial), after,
    initialMakespanMinutes: makespan(initial), optimalMakespanMinutes: best ? finish : makespan(initial),
    totalDisplacementMinutes: best ? displacement : 0, examinedBranches,
    lockHoldoverEnvelopes: computeLockHoldoverEnvelopes(snapshot, after),
  };
}
