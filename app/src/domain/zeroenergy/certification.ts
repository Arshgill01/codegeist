import {
  buildIsolationCertificate,
  buildProofGraph,
  nodePath,
  proofLeakPath,
  type ProofGraph,
} from './mengerProof';
import { eligible, expandGraph, observedConducts, portKey, secured, type Arc, type PortGraph } from './topology';
import type {
  Id,
  IsolationCertificate,
  ObservedVsProofDivergence,
  PortRef,
  ProofGraphParams,
  SiteSnapshot,
} from './types';

/** Snapshot-derived Gproof assumptions (eligible cut candidates and non-conducting bleed devices). */
export function proofGraphParams(snapshot: SiteSnapshot): ProofGraphParams {
  const nodes = snapshot.topology.nodes;
  return {
    eligibleDeviceIds: nodes.filter(n => eligible(n, snapshot)).map(n => n.id).sort(),
    blockedDeviceIds: nodes.filter(n => n.kind === 'BLEED_VALVE' && n.transfers.some(t => t.kind === 'SWITCH') &&
      !observedConducts(n, snapshot)).map(n => n.id).sort(),
  };
}

export function certifyIsolation(
  snapshot: SiteSnapshot,
  targetPorts: PortRef[],
  cutDeviceIds: Id[] | undefined,
  subject: string,
  minBarriers: 1 | 2 = 1,
): IsolationCertificate {
  return buildIsolationCertificate(snapshot.topology, targetPorts, cutDeviceIds, {
    ...proofGraphParams(snapshot),
    subject,
    topologyHash: snapshot.topologyHash,
    snapshotRevision: snapshot.revision,
    minBarriers,
  });
}

function bfsArcs(g: PortGraph, targets: Set<string>): Arc[] | undefined {
  const parent = new Map<string, Arc>();
  const seen = new Set(g.primary);
  const queue = [...g.primary];
  for (let i = 0; i < queue.length; i++) {
    const key = queue[i];
    if (targets.has(key)) {
      const arcs: Arc[] = [];
      for (let k = key; parent.has(k); k = parent.get(k)!.from) arcs.push(parent.get(k)!);
      return arcs.reverse();
    }
    for (const a of g.out.get(key) ?? []) {
      if (!seen.has(a.to)) {
        seen.add(a.to);
        parent.set(a.to, a);
        queue.push(a.to);
      }
    }
  }
  return undefined;
}

function arcNodePath(g: PortGraph, arcs: Arc[]): Id[] {
  if (!arcs.length) return [];
  return nodePath([arcs[0].from, ...arcs.map(a => a.to)].map(k => portKey(g.refs.get(k)!)));
}

const arcNode = (graph: PortGraph, arc: Arc): Id => graph.refs.get(arc.from)!.nodeId;

/**
 * Current-state divergence between live observed telemetry (Gobs) and proof-level isolation (Gproof) for the
 * given protected ports. Differing devices are the transfers on the proof witness that Gobs treats as barriers
 * (unlocked open breakers, closed-but-unlocked valves, or check valves traversed against their flow arrow).
 */
export function currentStateDivergence(snapshot: SiteSnapshot, targetPorts: PortRef[]): ObservedVsProofDivergence {
  const targets = new Set(targetPorts.map(portKey));
  const observed = expandGraph(snapshot, 'OBSERVED');
  const proof = expandGraph(snapshot, 'PROOF');
  const observedPath = bfsArcs(observed, targets);
  const proofPath = bfsArcs(proof, targets);
  const observedIsolated = !observedPath;
  const proofIsolated = !proofPath;
  const observedArcs = new Set([...observed.out.values()].flat().map(a => `${a.from}>${a.to}#${a.id}`));
  const differing = proofPath
    ? [...new Set(proofPath.filter(a => !a.physical && !observedArcs.has(`${a.from}>${a.to}#${a.id}`))
      .map(a => arcNode(proof, a)))].sort()
    : [];
  const witnessPath = proofPath ? arcNodePath(proof, proofPath) : [];
  const diverges = observedIsolated !== proofIsolated;
  const nodes = new Map(snapshot.topology.nodes.map(n => [n.id, n]));
  const describe = (id: Id) => {
    const n = nodes.get(id);
    if (n?.kind === 'CHECK_VALVE') return `check valve ${id} (zero reverse-flow isolation credit)`;
    return `${id} (${snapshot.observations[id]?.position ?? 'UNKNOWN'}, ${n && secured(snapshot, n) ? 'locked' : 'no lock credit'})`;
  };
  const explanation = !diverges
    ? observedIsolated
      ? 'Observed telemetry and Gproof agree: no primary energy path reaches the protected ports.'
      : `Observed telemetry and Gproof agree: primary energy reaches the protected ports via ${witnessPath.join(' → ')}.`
    : observedIsolated
      ? `Observed telemetry shows the protected ports dead, but Gproof grants no isolation credit to ${differing.map(describe).join(', ') || 'unverified devices'}: credible witness ${witnessPath.join(' → ')}.`
      : 'Observed telemetry shows live energy that Gproof considers isolated — re-verify field device states.';
  return { diverges, observedIsolated, proofIsolated, differingDevices: differing, explanation, witnessPath };
}

function healthyCheckValves(snapshot: SiteSnapshot): Id[] {
  return snapshot.topology.nodes.filter(n => {
    if (n.kind !== 'CHECK_VALVE' && !n.transfers.some(t => t.kind === 'CHECK')) return false;
    const o = snapshot.observations[n.id];
    return !!o && o.position !== 'UNKNOWN' && o.fault === 'NONE';
  }).map(n => n.id).sort();
}

function hopsMissingIn(observed: ProofGraph, walk: string[]): Id[] {
  const missing = new Set<Id>();
  for (let i = 0; i + 1 < walk.length; i++) {
    if (!(observed.out.get(walk[i]) ?? []).some(a => a.to === walk[i + 1])) missing.add(walk[i].slice(0, walk[i].indexOf('.')));
  }
  return [...missing].sort();
}

/**
 * Structural divergence for an isolation plan: the subset of the proof cut that observed telemetry would deem
 * sufficient (healthy check valves credited as forward-only barriers) versus Gproof, where check valves earn
 * zero isolation credit. On Process Unit 200 this exposes the `CV` reverse-leakage path that forces `VO`.
 */
export function planDivergence(
  snapshot: SiteSnapshot,
  targetNodeId: Id,
  targetPorts: PortRef[],
  proofCutIds: Id[],
): ObservedVsProofDivergence {
  const params = proofGraphParams(snapshot);
  const targets = targetPorts.map(portKey).sort();
  const proof = buildProofGraph(snapshot.topology, params);
  const observed = buildProofGraph(snapshot.topology, { ...params, forwardOnlyCheckValveIds: healthyCheckValves(snapshot) });
  const observedCut = new Set(proofCutIds);
  for (const id of [...proofCutIds].sort()) {
    observedCut.delete(id);
    if (proofLeakPath(observed, targets, observedCut)) observedCut.add(id);
  }
  const observedCutIds = [...observedCut].sort();
  const observedIsolated = !proofLeakPath(observed, targets, observedCut);
  const leak = proofLeakPath(proof, targets, observedCut);
  const proofIsolated = !leak;
  const omitted = proofCutIds.filter(id => !observedCut.has(id)).sort();
  const differingDevices = leak ? hopsMissingIn(observed, leak) : [];
  const witnessPath = leak ? nodePath(leak) : [];
  const diverges = observedIsolated && !proofIsolated;
  const explanation = diverges
    ? `Observed telemetry credits ${differingDevices.map(id => 'check valve ' + id).join(', ')} as a reverse-flow barrier, so {${observedCutIds.join(', ')}} (${observedCutIds.length} device(s)) appears to isolate ${targetNodeId}. Gproof grants check valves zero isolation credit: reverse-leakage witness ${witnessPath.join(' → ')} requires ${omitted.join(', ')}, giving the proof cut {${[...proofCutIds].sort().join(', ')}} (${proofCutIds.length} device(s)).`
    : `Observed telemetry and Gproof require the same ${proofCutIds.length}-device cut for ${targetNodeId}; no check-valve credit divergence.`;
  return {
    diverges, observedIsolated, proofIsolated, differingDevices, explanation, witnessPath,
    observedCutDeviceIds: observedCutIds,
  };
}
