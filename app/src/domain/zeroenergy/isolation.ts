import { eligible, expandGraph, portKey, secured, type Arc, type PortGraph } from './topology';
import { flood, paths } from './reachability';
import type { Id, IsolationPlan, SiteSnapshot } from './types';

export interface IsolationOptions {
  maxCandidates?: number;
  nowIso?: string;
}

function distances(g: PortGraph, targets: string[]) {
  const incoming = new Map<string, Arc[]>();
  for (const arcs of g.out.values()) {
    for (const a of arcs) {
      if (!incoming.has(a.to)) incoming.set(a.to, []);
      incoming.get(a.to)!.push(a);
    }
  }
  const seen = new Set<string>();
  const result = new Map<Id, number>();
  let layer = [...targets];
  for (let d = 0; layer.length; d++) {
    const next: string[] = [];
    while (layer.length) {
      const key = layer.pop()!;
      if (seen.has(key)) continue;
      seen.add(key);
      const id = g.refs.get(key)!.nodeId;
      if (!result.has(id)) result.set(id, d);
      for (const a of incoming.get(key) ?? []) (a.physical ? next : layer).push(a.from);
    }
    layer = next;
  }
  return result;
}

interface Solution {
  ids: Id[];
  loss: number;
  distance: number;
  affected: Id[];
  redundancy: Id[];
}

function better(a: Solution, b: Solution) {
  return (a.ids.length - b.ids.length || a.loss - b.loss || a.distance - b.distance ||
    (a.ids.join(',') < b.ids.join(',') ? -1 : 1)) < 0;
}

export function computeMinimumIsolation(
  snapshot: SiteSnapshot,
  targetNodeId: Id,
  options: IsolationOptions = {},
): IsolationPlan {
  const t = snapshot.topology;
  const target = t.nodes.find(n => n.id === targetNodeId);
  const residuals = t.residuals.filter(r => r.reservoir.nodeId === targetNodeId ||
    r.exposedPorts.some(p => p.nodeId === targetNodeId));
  const bleeds = [...new Set(residuals.flatMap(r => r.bleedDeviceIds))].sort();
  const meters = t.meters.filter(m => m.covers.some(p => p.nodeId === targetNodeId)).map(m => m.id);
  const plan: IsolationPlan = {
    status: 'UNKNOWN_UNVERIFIED', targetNodeId, isolators: [],
    dischargeRequirements: bleeds.map(deviceId => ({ deviceId, purpose: 'DISSIPATE', requiredPosition: 'OPEN' })),
    meterIds: [...new Set([...meters, ...residuals.flatMap(r => r.meterIds)])].sort(),
    existingSharedDeviceIds: [], affectedLoadIds: [], lostRedundancyIds: [], blockingWitnesses: [],
    examinedCandidates: 0, optimalityProven: false, topologyHash: snapshot.topologyHash, snapshotRevision: snapshot.revision,
  };
  if (!t.verified || !target?.ports.length) return plan;
  const g = expandGraph(snapshot, 'PROOF', new Set());
  const targets = target.ports.map(p => portKey({ nodeId: targetNodeId, portId: p.id }));
  const distance = distances(g, targets);
  const devices = new Map(t.nodes.filter(n => eligible(n, snapshot)).map(n => [n.id, n]));
  const bits = new Map([...devices.keys()].sort().map((id, i) => [id, 1n << BigInt(i)]));
  const baseline = flood(g, g.primary);
  const loads = t.nodes.filter(n => n.id !== targetNodeId && (n.criticality > 0 || n.kind === 'RACK_LOAD'))
    .map(n => ({ n, inputs: n.ports.map(p => n.id + '.' + p.id).filter(k => baseline.has(k)) }))
    .filter(l => l.inputs.length);
  function score(cut: Set<Id>): Solution {
    const ids = [...cut].sort();
    const reached = flood(g, g.primary, cut);
    let loss = 0;
    const affected: Id[] = [], redundancy: Id[] = [];
    for (const { n, inputs } of loads) {
      const live = inputs.filter(k => reached.has(k)).length;
      if (!live) {
        loss += n.criticality;
        affected.push(n.id);
      } else if (live < inputs.length) redundancy.push(n.id);
    }
    return { ids, loss, distance: ids.reduce((sum, id) => sum + distance.get(id)!, 0),
      affected: affected.sort(), redundancy: redundancy.sort() };
  }

  let best: Solution | undefined;
  let incomplete = false;
  const seen = new Set<bigint>();
  const cut = new Set<Id>();
  function visit(mask: bigint) {
    if (incomplete || seen.has(mask) || (best && cut.size > best.ids.length)) return;
    if (plan.examinedCandidates >= (options.maxCandidates ?? 100000)) { incomplete = true; return; }
    seen.add(mask);
    plan.examinedCandidates++;
    const graph = { ...g, out: new Map([...g.out].map(([key, arcs]) =>
      [key, arcs.filter(a => !a.switchId || !cut.has(a.switchId))])) };
    const [path] = paths(snapshot, graph, graph.primary, targets, 'SHORTEST', 1).witnesses;
    if (!path) {
      const candidate = score(cut);
      if (!best || better(candidate, best)) best = candidate;
      return;
    }
    if (best && cut.size >= best.ids.length) return;
    // Every feasible extension must cut at least one switch transfer on this path.
    const choices = [...new Set(path.nodeIds.filter(id => devices.has(id) && !cut.has(id) &&
      devices.get(id)!.transfers.some(a => a.kind === 'SWITCH' && path.transferIds.includes(a.id))))].sort();
    if (!choices.length) {
      plan.blockingWitnesses = [path];
      return;
    }
    for (const id of choices) {
      cut.add(id);
      visit(mask | bits.get(id)!);
      cut.delete(id);
    }
  }
  visit(0n);
  if (incomplete) return { ...plan, status: 'SEARCH_INCOMPLETE' };
  if (!best) {
    if (plan.blockingWitnesses.some(w => w.uncertainDeviceIds.length)) return plan;
    return { ...plan, status: 'CANNOT_ISOLATE', optimalityProven: true };
  }
  return {
    ...plan, status: 'OPTIMAL', optimalityProven: true, blockingWitnesses: [],
    isolators: best.ids.map(deviceId => ({
      deviceId, requiredPosition: devices.get(deviceId)!.device!.isolationPosition, purpose: 'ISOLATE',
    })),
    affectedLoadIds: best.affected, lostRedundancyIds: best.redundancy,
    existingSharedDeviceIds: best.ids.filter(id => secured(snapshot, devices.get(id)!)),
  };
}
