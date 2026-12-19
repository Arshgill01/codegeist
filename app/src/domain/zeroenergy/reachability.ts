import { evaluateResidualDecay } from './decay';
import { expandGraph, portKey, type Arc, type PortGraph } from './topology';
import type {
  EvaluationMode, Id, Meter, PortRef, ReachabilityResult, Residual, ResidualDecayEvaluation, ResidualDecayStatus,
  SiteSnapshot, Witness, WitnessMode,
} from './types';

export interface ReachabilityOptions {
  witnessMode?: WitnessMode;
  targetPorts?: PortRef[];
  nowIso?: string;
  maxWitnesses?: number;
}

export interface FreshZeroOptions {
  /**
   * Skip the `maximumAgeSeconds` / `validUntil` freshness window. Used only for evidence that gated entry
   * into WORK_ACTIVE and cannot be invalidated by re-accumulation (OSHA 1910.147(d)(5)(ii)).
   */
  ignoreExpiry?: boolean;
}

/**
 * Instant the residual's full discharge route was observed open (every bleed fault-free and OPEN /
 * LOCKED_OPEN, combined with the recorded `lastBledAt`). Undefined while any bleed is closed or faulted.
 */
export function residualBleedOpenedAt(snapshot: SiteSnapshot, residual: Residual): number | undefined {
  if (!residual.bleedDeviceIds.length) return undefined;
  const times: number[] = [];
  for (const id of residual.bleedDeviceIds) {
    const o = snapshot.observations[id];
    if (!o || o.fault !== 'NONE' || (o.position !== 'OPEN' && o.position !== 'LOCKED_OPEN')) return undefined;
    times.push(Date.parse(o.observedAt));
  }
  const bled = snapshot.residuals[residual.id]?.lastBledAt;
  if (bled) times.push(Date.parse(bled));
  const opened = Math.max(...times);
  return Number.isFinite(opened) ? opened : undefined;
}

/**
 * Physics decay gate: the first modeled residual covered by `meter` for which an exact zero recorded at
 * `readingTimeMs` is physically implausible (still before its earliest attainable zero instant).
 */
export function implausibleZeroResidual(
  snapshot: SiteSnapshot,
  meter: Meter,
  readingTimeMs: number,
): { residual: Residual; decay: ResidualDecayEvaluation; bleedOpenedAt: number } | undefined {
  for (const residual of snapshot.topology.residuals) {
    if (!residual.discharge || !residual.meterIds.includes(meter.id)) continue;
    const bleedOpenedAt = residualBleedOpenedAt(snapshot, residual);
    if (bleedOpenedAt === undefined) continue;
    const decay = evaluateResidualDecay(residual, bleedOpenedAt, readingTimeMs, meter.precision);
    if (!decay.attainable) return { residual, decay, bleedOpenedAt };
  }
  return undefined;
}

/** Live decay countdown for residuals (all, or the given ids) at `now`. */
export function residualDecayStatuses(snapshot: SiteSnapshot, now: number, residualIds?: Iterable<Id>): ResidualDecayStatus[] {
  const wanted = residualIds ? new Set(residualIds) : undefined;
  return snapshot.topology.residuals
    .filter(r => !wanted || wanted.has(r.id))
    .map((r): ResidualDecayStatus => {
      const precision = Math.max(0, ...snapshot.topology.meters.filter(m => r.meterIds.includes(m.id)).map(m => m.precision));
      const opened = residualBleedOpenedAt(snapshot, r);
      return {
        residualId: r.id, unit: r.unit, nominalReading: r.nominalReading, dischargeKind: r.discharge?.kind ?? 'NONE',
        bleedOpenedAt: opened === undefined ? null : new Date(opened).toISOString(),
        ...evaluateResidualDecay(r, opened, now, precision),
      };
    })
    .sort((a, b) => a.residualId < b.residualId ? -1 : 1);
}

export function freshZero(
  snapshot: SiteSnapshot, meterId: Id, epoch: number, now: number, since = -Infinity, permitId?: Id,
  options: FreshZeroOptions = {},
) {
  const meter = snapshot.topology.meters.find(m => m.id === meterId);
  const readings = snapshot.meters[meterId] ?? [];
  if (!meter || !readings.length) return false;
  const scoped = readings.filter(e => e.isolationEpoch === epoch &&
    (!permitId || ('permitId' in e && e.permitId === permitId)));
  if (!scoped.length) return false;
  const time = Math.max(...scoped.map(e => Date.parse(e.measuredAt)));
  if (!(time <= now && time >= since)) return false;
  if (!options.ignoreExpiry && !(now - time <= meter.maximumAgeSeconds * 1000)) return false;
  // A live reading from any permit supersedes a zero, including at the same instant.
  // Bound allocation by the recorded input even on imported high-precision meters.
  if (!scoped.some(e => e.reading.length === (meter.precision ? meter.precision + 2 : 1))) return false;
  const expectedZero = meter.precision === 0 ? '0' : '0.' + '0'.repeat(meter.precision);
  if (readings.some(e => Date.parse(e.measuredAt) >= time && e.reading !== expectedZero)) return false;
  // A zero recorded before modeled stored energy could have decayed below display resolution is not evidence.
  if (implausibleZeroResidual(snapshot, meter, time)) return false;
  return scoped.filter(e => Date.parse(e.measuredAt) === time).every(e =>
    e.meterId === meterId && e.unit === meter.unit && e.procedureId === meter.procedureId &&
    e.reading === expectedZero && e.topologyHash === snapshot.topologyHash &&
    (options.ignoreExpiry || now < Date.parse(e.validUntil)));
}

export function flood(g: PortGraph, sources: string[], cut?: Set<Id>) {
  const reached = new Set(sources);
  for (const key of reached) {
    for (const a of g.out.get(key)!) {
      if (!a.switchId || !cut?.has(a.switchId)) reached.add(a.to);
    }
  }
  return reached;
}

export function energySources(snapshot: SiteSnapshot, g: PortGraph, now: number, actual?: PortGraph) {
  const primary = flood(g, g.primary);
  const residuals = new Map<string, Id>();
  // Route verification follows actual device positions, even in proof mode.
  const observed = actual ?? (snapshot.topology.residuals.length ? expandGraph(snapshot, 'OBSERVED') : g);
  for (const r of snapshot.topology.residuals) {
    const state = snapshot.residuals[r.id];
    const key = portKey(r.reservoir);
    const route = flood(observed, [key]);
    const since = Math.max(state?.lastBledAt ? Date.parse(state.lastBledAt) : -Infinity,
      ...r.bleedDeviceIds.map(id => Date.parse(snapshot.observations[id]?.observedAt)));
    const ready = snapshot.topology.verified && state?.residualId === r.id &&
      (state.dischargeEpoch === 1 || !!state.lastBledAt) &&
      r.bleedDeviceIds.length > 0 && r.bleedDeviceIds.every(id => {
        const o = snapshot.observations[id];
        return o?.fault === 'NONE' && (o.position === 'OPEN' || o.position === 'LOCKED_OPEN') &&
          snapshot.topology.nodes.some(n => n.id === id && n.kind === 'BLEED_VALVE' &&
            n.transfers.some(t => t.kind === 'SWITCH' && route.has(id + '.' + t.from)));
      }) && r.meterIds.length > 0 && r.meterIds.every(id =>
        freshZero(snapshot, id, state.dischargeEpoch, now, since, undefined, { ignoreExpiry: !r.reaccumulationPossible })) &&
      Object.values(snapshot.permits).every(p => p.phase === 'DRAFT' || p.phase === 'RESTORED' ||
        !p.scope.residualIds.includes(r.id) || p.isolationEpoch === state.dischargeEpoch);
    // Primary closure is a fixed point. Adding a reservoir already in it cannot extend it.
    if (!ready || primary.has(key)) residuals.set(key, r.id);
  }
  return { primary, residuals, sources: [...new Set([...g.primary, ...residuals.keys()])].sort() };
}

// Apply once to the pending snapshot so clearing a fault cannot resurrect old proof.
export function invalidateExposedEvidence(before: SiteSnapshot, next: SiteSnapshot, now: number, liveMeterId?: Id) {
  function exposure(site: SiteSnapshot) {
    const proof = expandGraph(site, 'PROOF');
    const observed = expandGraph(site, 'OBSERVED');
    const energy = energySources(site, proof, now, observed);
    return { primary: energy.primary, actual: flood(observed, observed.primary),
      stored: flood(proof, [...energy.residuals.keys()]) };
  }
  const prior = exposure(before);
  const current = exposure(next);
  const newlyLive = (key: string) => (current.primary.has(key) && !prior.primary.has(key)) ||
    (current.actual.has(key) && !prior.actual.has(key));
  const recharged = new Set<Id>();
  for (const r of next.topology.residuals) {
    const lostBleed = r.bleedDeviceIds.some(id => {
      const prev = before.observations[id], obs = next.observations[id];
      return prev?.fault === 'NONE' && ['OPEN', 'LOCKED_OPEN'].includes(prev.position) &&
        (obs?.fault !== 'NONE' || !['OPEN', 'LOCKED_OPEN'].includes(obs.position));
    });
    if (newlyLive(portKey(r.reservoir)) || lostBleed || (liveMeterId && r.meterIds.includes(liveMeterId))) {
      recharged.add(r.id);
    }
  }
  const affected = new Set<Id>();
  const permits = Object.values(next.permits).filter(p =>
    p.phase === 'ISOLATION_LOCKED' || p.phase === 'ZERO_ENERGY_VERIFIED' || p.phase === 'WORK_ACTIVE');
  for (const p of permits) {
    if (p.scope.protectedPorts.map(portKey).some(k => newlyLive(k) ||
        (current.stored.has(k) && !prior.stored.has(k))) ||
        (liveMeterId && p.scope.requiredMeterIds.includes(liveMeterId))) affected.add(p.id);
  }
  // A shared reservoir must be discharged again for every scope it protects.
  let changed = true;
  while (changed) {
    changed = false;
    for (const p of permits) {
      if (!affected.has(p.id) && !p.scope.residualIds.some(id => recharged.has(id))) continue;
      affected.add(p.id);
      for (const id of p.scope.residualIds) {
        if (!recharged.has(id)) { recharged.add(id); changed = true; }
      }
    }
  }
  for (const id of affected) {
    const permit = next.permits[id];
    permit.isolationEpoch++;
    permit.revision++;
    if (!permit.holds.includes('BACKFEED_BLOCKED')) permit.holds.push('BACKFEED_BLOCKED');
  }
  for (const id of recharged) {
    const owner = permits.find(p => p.scope.residualIds.includes(id));
    next.residuals[id] = { residualId: id, energizedLatch: true,
      dischargeEpoch: owner?.isolationEpoch ?? (before.residuals[id]?.dischargeEpoch ?? 0) + 1 };
  }
}

// First minimize physical length with 0-1 layers, then BFS on tight arcs only.
// Parent links always decrease total arc count, even through zero-cost cycles.
function shortestParents(g: PortGraph, sources: string[]) {
  const distance = new Map<string, number>();
  let layer = [...sources];
  for (let d = 0; layer.length; d++) {
    const next: string[] = [];
    while (layer.length) {
      const key = layer.pop()!;
      if (distance.has(key)) continue;
      distance.set(key, d);
      for (const a of g.out.get(key)!) (a.physical ? next : layer).push(a.to);
    }
    layer = next;
  }
  const parents = new Map<string, Arc[]>();
  const depth = new Map(sources.map(s => [s, 0]));
  const queue = [...sources];
  for (const key of queue) {
    const step = depth.get(key)! + 1;
    for (const a of g.out.get(key)!) {
      if (distance.get(key)! + Number(a.physical) !== distance.get(a.to)) continue;
      if (!depth.has(a.to)) {
        depth.set(a.to, step);
        parents.set(a.to, []);
        queue.push(a.to);
      }
      if (depth.get(a.to) === step) parents.get(a.to)!.push(a);
    }
  }
  return parents;
}

export function witness(snapshot: SiteSnapshot, g: PortGraph, source: string, arcs: Arc[], residualId?: Id): Witness {
  const physical = arcs.filter(a => a.physical);
  const nodeIds = [g.refs.get(source)!.nodeId, ...physical.map(a => g.refs.get(a.to)!.nodeId)];
  const target = arcs.at(-1)?.to ?? source;
  return {
    source: g.refs.get(source)!, target: g.refs.get(target)!, carrier: g.carriers.get(target)!,
    physicalEdgeIds: physical.map(a => a.id), transferIds: arcs.filter(a => !a.physical).map(a => a.id),
    nodeIds, uncertainDeviceIds: [...new Set(nodeIds.filter(id => g.unknown.has(id)))],
    ...(residualId ? { residualId } : {}), physicalHops: physical.length,
    topologyHash: snapshot.topologyHash, snapshotRevision: snapshot.revision,
  };
}

export function paths(
  snapshot: SiteSnapshot, graph: PortGraph, sources: string[], targets: string[],
  mode: WitnessMode = 'SHORTEST', max = Infinity, residuals = new Map<string, Id>(),
) {
  const parents = mode === 'ALL_SIMPLE' ? new Map<string, Arc[]>() : shortestParents(graph, sources);
  if (mode === 'ALL_SIMPLE') {
    for (const key of [...flood(graph, sources)].sort()) {
      for (const a of graph.out.get(key)!) {
        if (!parents.has(a.to)) parents.set(a.to, []);
        parents.get(a.to)!.push(a);
      }
    }
  }
  const roots = new Set(sources);
  const witnesses: Witness[] = [];
  for (const target of [...new Set(targets)].sort()) {
    const visited = new Set([target]);
    const reversed: Arc[] = [];
    const stack = [{ key: target, index: 0 }];
    while (stack.length) {
      const frame = stack.at(-1)!;
      if (frame.index === 0 && roots.has(frame.key)) {
        if (witnesses.length >= max) return { witnesses, witnessEnumerationComplete: false };
        witnesses.push(witness(snapshot, graph, frame.key, [...reversed].reverse(), residuals.get(frame.key)));
        if (mode === 'SHORTEST') break;
      }
      const arc = parents.get(frame.key)?.[frame.index++];
      if (!arc) {
        stack.pop();
        visited.delete(frame.key);
        reversed.pop();
      } else if (!visited.has(arc.from)) {
        visited.add(arc.from);
        reversed.push(arc);
        stack.push({ key: arc.from, index: 0 });
      }
    }
  }
  return { witnesses, witnessEnumerationComplete: true };
}

export function evaluateReachability(
  snapshot: SiteSnapshot,
  mode: EvaluationMode,
  options: ReachabilityOptions = {},
): ReachabilityResult {
  const g = expandGraph(snapshot, mode);
  const now = Date.parse(options.nowIso ?? new Date().toISOString());
  const { sources, residuals } = energySources(snapshot, g, now, mode === 'OBSERVED' ? g : undefined);
  const keys = [...flood(g, sources)].sort();
  const energizedPorts = keys.map(k => g.refs.get(k)!);
  const targets = options.targetPorts?.map(portKey) ?? keys;
  const edges = keys.flatMap(k => g.out.get(k)!.filter(a => a.physical).map(a => a.id));
  return {
    mode, status: snapshot.topology.verified && targets.every(t => g.refs.has(t)) ? 'COMPLETE' : 'INCOMPLETE',
    energizedPorts, energizedNodeIds: [...new Set(energizedPorts.map(p => p.nodeId))].sort(),
    energizedEdgeIds: [...new Set(edges)].sort(), unknownDeviceIds: [...g.unknown].sort(),
    unresolvedResidualIds: [...residuals.values()].sort(),
    ...paths(snapshot, g, sources, targets, options.witnessMode, options.maxWitnesses, residuals),
  };
}

export function formatWitnessPath(witness: Witness): string {
  return witness.nodeIds.join(' → ');
}
