import { certifyIsolation, planDivergence } from './certification';
import { eligible, expandGraph, portKey, secured, type Arc, type PortGraph } from './topology';
import { flood, paths } from './reachability';
import type { Id, IsolationPlan, SiteSnapshot, TopologyNode, Witness } from './types';

export interface IsolationOptions {
  maxCandidates?: number;
  nowIso?: string;
  /** 2 = exact Double-Block-and-Bleed: every primary path must cross ≥ 2 isolators of the cut. */
  minBarriers?: 1 | 2;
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

// Lexicographic objective: (|cut|, critical blackout loss, lost 2N redundancy, proximity, device IDs).
function better(a: Solution, b: Solution) {
  return (a.ids.length - b.ids.length || a.loss - b.loss || a.redundancy.length - b.redundancy.length ||
    a.distance - b.distance || (a.ids.join(',') < b.ids.join(',') ? -1 : 1)) < 0;
}

function without(g: PortGraph, removed: Set<Id>): PortGraph {
  return { ...g, out: new Map([...g.out].map(([key, arcs]) => [key, arcs.filter(a => !a.switchId || !removed.has(a.switchId))])) };
}

function describeNonIsolating(snapshot: SiteSnapshot, n: TopologyNode): string {
  const o = snapshot.observations[n.id];
  if (!o) return n.id + '=UNKNOWN';
  if (o.fault !== 'NONE') return n.id + '=' + o.fault;
  if (o.position === 'FAILED_OPEN' || o.position === 'UNKNOWN') return n.id + '=' + o.position;
  return n.id;
}

export function computeMinimumIsolation(
  snapshot: SiteSnapshot,
  targetNodeId: Id,
  options: IsolationOptions = {},
): IsolationPlan {
  const t = snapshot.topology;
  const target = t.nodes.find(n => n.id === targetNodeId);
  const minBarriers = options.minBarriers === 2 ? 2 : 1;
  const targetRefs = target?.ports.map(p => ({ nodeId: targetNodeId, portId: p.id })) ?? [];
  const targets = targetRefs.map(portKey);
  const g = t.verified && target?.ports.length ? expandGraph(snapshot, 'PROOF', new Set()) : undefined;
  // Residuals reachable from their reservoir in Gproof given the cut (matching permit.ts exposure).
  function residualScope(cut: Set<Id>) {
    const residuals = t.residuals.filter(r => r.reservoir.nodeId === targetNodeId ||
      r.exposedPorts.some(p => p.nodeId === targetNodeId) ||
      (g && g.refs.has(portKey(r.reservoir)) && [...flood(g, [portKey(r.reservoir)], cut)].some(k => targets.includes(k))));
    const meters = t.meters.filter(m => m.covers.some(p => p.nodeId === targetNodeId)).map(m => m.id);
    return {
      dischargeRequirements: [...new Set(residuals.flatMap(r => r.bleedDeviceIds))].sort()
        .map(deviceId => ({ deviceId, purpose: 'DISSIPATE' as const, requiredPosition: 'OPEN' as const })),
      meterIds: [...new Set([...meters, ...residuals.flatMap(r => r.meterIds)])].sort(),
    };
  }
  const plan: IsolationPlan = {
    status: 'UNKNOWN_UNVERIFIED', targetNodeId, isolators: [], ...residualScope(new Set()),
    existingSharedDeviceIds: [], affectedLoadIds: [], lostRedundancyIds: [], blockingWitnesses: [],
    examinedCandidates: 0, optimalityProven: false, topologyHash: snapshot.topologyHash, snapshotRevision: snapshot.revision,
    minBarriers,
  };
  if (!g || !target) return plan;
  const distance = distances(g, targets);
  const devices = new Map(t.nodes.filter(n => eligible(n, snapshot)).map(n => [n.id, n]));
  const bits = new Map([...devices.keys()].sort().map((id, i) => [id, 1n << BigInt(i)]));
  const baseline = flood(g, g.primary);
  const loads = t.nodes.filter(n => n.id !== targetNodeId && (n.criticality > 0 || n.kind === 'RACK_LOAD'))
    .map(n => ({ n, inputs: n.ports.map(p => n.id + '.' + p.id).filter(k => baseline.has(k)) }))
    .filter(l => l.inputs.length);
  function score(cut: Set<Id>): Solution {
    const ids = [...cut].sort();
    const reached = flood(g!, g!.primary, cut);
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
  const witnessAvoiding = (removed: Set<Id>): Witness | undefined => {
    const graph = without(g, removed);
    return paths(snapshot, graph, graph.primary, targets, 'SHORTEST', 1).witnesses[0];
  };
  const choicesOn = (path: Witness, cut: Set<Id>) => [...new Set(path.nodeIds.filter(id => devices.has(id) && !cut.has(id) &&
    devices.get(id)!.transfers.some(a => a.kind === 'SWITCH' && path.transferIds.includes(a.id))))].sort();
  const maxCandidates = options.maxCandidates ?? 100000;

  // Exact branch-and-bound over cut-sets. For k = 1 every feasible extension must cut a switch on the
  // current witness; for k = 2 a witness crossing exactly one barrier d forces a second device on it.
  function search(k: 1 | 2) {
    let best: Solution | undefined;
    let incomplete = false;
    let blocking: Witness[] = [];
    const seen = new Set<bigint>();
    const cut = new Set<Id>();
    function visit(mask: bigint) {
      if (incomplete || seen.has(mask) || (best && cut.size > best.ids.length)) return;
      if (plan.examinedCandidates >= maxCandidates) { incomplete = true; return; }
      seen.add(mask);
      plan.examinedCandidates++;
      let path = witnessAvoiding(cut);
      if (!path && k === 2) {
        for (const d of [...cut].sort()) {
          const reduced = new Set(cut);
          reduced.delete(d);
          path = witnessAvoiding(reduced);
          if (path) break;
        }
      }
      if (!path) {
        const candidate = score(cut);
        if (!best || better(candidate, best)) best = candidate;
        return;
      }
      if (best && cut.size >= best.ids.length) return;
      const choices = choicesOn(path, cut);
      if (!choices.length) {
        blocking = [path];
        return;
      }
      for (const id of choices) {
        cut.add(id);
        visit(mask | bits.get(id)!);
        cut.delete(id);
      }
    }
    visit(0n);
    return { best: best as Solution | undefined, incomplete, blocking };
  }

  // Exact single-barrier analysis: d is unavoidable iff some primary path crosses d and no other isolator.
  const allDevices = new Set(devices.keys());
  const unavoidable = new Set<string>();
  for (const d of [...devices.keys()].sort()) {
    const others = new Set(allDevices);
    others.delete(d);
    const path = witnessAvoiding(others);
    if (!path) continue;
    unavoidable.add(d);
    for (const id of path.nodeIds) {
      const n = t.nodes.find(n => n.id === id);
      if (n && id !== d && !devices.has(id) && n.device && n.kind !== 'BLEED_VALVE') unavoidable.add(describeNonIsolating(snapshot, n));
    }
  }
  const unbreakable = witnessAvoiding(allDevices);
  const doubleBlockFeasible = !unbreakable && unavoidable.size === 0;

  const single = search(1);
  plan.blockingWitnesses = single.blocking;
  const dbb = minBarriers === 2 && doubleBlockFeasible && !single.incomplete ? search(2) : undefined;
  if (single.incomplete || dbb?.incomplete) return { ...plan, status: 'SEARCH_INCOMPLETE' };
  const best = dbb?.best ?? single.best;
  if (!best) {
    if (plan.blockingWitnesses.some(w => w.uncertainDeviceIds.length)) return plan;
    return { ...plan, status: 'CANNOT_ISOLATE', optimalityProven: true, doubleBlockProven: false,
      unavoidableSingleBarriers: [...unavoidable].sort() };
  }
  const cutSet = new Set(best.ids);
  const doubleBlockProven = best.ids.length > 0 && best.ids.every(d => {
    const reduced = new Set(cutSet);
    reduced.delete(d);
    return !witnessAvoiding(reduced);
  });
  return {
    ...plan, ...residualScope(cutSet), status: 'OPTIMAL', optimalityProven: true, blockingWitnesses: [],
    isolators: best.ids.map(deviceId => ({
      deviceId, requiredPosition: devices.get(deviceId)!.device!.isolationPosition, purpose: 'ISOLATE',
    })),
    affectedLoadIds: best.affected, lostRedundancyIds: best.redundancy,
    existingSharedDeviceIds: best.ids.filter(id => secured(snapshot, devices.get(id)!)),
    doubleBlockProven,
    unavoidableSingleBarriers: [...unavoidable].sort(),
    certificate: certifyIsolation(snapshot, targetRefs, best.ids, 'plan:' + targetNodeId, dbb?.best ? 2 : 1),
    observedVsProofDivergence: planDivergence(snapshot, targetNodeId, targetRefs, best.ids),
  };
}
