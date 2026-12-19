// Proof-carrying Menger isolation certificates.
//
// Pure TypeScript (no Node / Forge imports): the Custom UI can import this module directly and
// re-verify any certificate issued by the backend, producing the identical SHA-256 proof digest.
//
// Gproof semantics (mirrors `expandGraph(snapshot, 'PROOF', cut)`):
// - every SWITCH transfer conducts unless its device is in the cut, except `blockedDeviceIds`
//   (non-conducting bleed valves) which never conduct;
// - check valves conduct in both directions (zero isolation credit);
// - PASS / CONVERT transfers and physical edges follow their declared direction.
// The max-flow network splits every eligible device into `in → out` with capacity 1 (all other
// arcs unbounded), so the max flow `k` equals the maximum number of eligible-device-disjoint
// source→target paths, which by Menger's theorem equals the minimum isolating cut size.
import { canonicalJson, sha256HexSync } from './pureHash';
import type {
  CertificatePath,
  Id,
  IsolationCertificate,
  IsolationCertificateVerification,
  PortRef,
  ProofGraphParams,
  Topology,
} from './types';

export const CERTIFICATE_SCHEMA = 'zeroenergy.menger-isolation-certificate/v1' as const;
export const CERTIFICATE_ALGORITHM = 'NODE_SPLIT_EDMONDS_KARP' as const;

export interface ProofArc {
  from: string;
  to: string;
  id: string;
  deviceId?: Id;
}

export interface ProofGraph {
  out: Map<string, ProofArc[]>;
  sources: string[];
  eligible: Set<Id>;
  switchDevices: Set<Id>;
}

export interface CertificateOptions extends ProofGraphParams {
  subject?: string;
  topologyHash?: string | null;
  snapshotRevision?: number | null;
  minBarriers?: 1 | 2;
}

export interface DisjointPathResult {
  k: number | null;
  paths: CertificatePath[];
  minCut: Id[];
  unbreakableWitness?: Id[];
}

const refKey = (ref: PortRef) => ref.nodeId + '.' + ref.portId;
const nodeOf = (portKey: string) => portKey.slice(0, portKey.indexOf('.'));
const sorted = (ids: Iterable<string>) => [...new Set(ids)].sort();

export function parsePortKey(portKey: string): PortRef {
  const dot = portKey.indexOf('.');
  return { nodeId: portKey.slice(0, dot), portId: portKey.slice(dot + 1) };
}

/** Collapses a port-key walk into the equipment-level node path used by witnesses (`A → B → C`). */
export function nodePath(portKeys: string[]): Id[] {
  const out: Id[] = [];
  for (const key of portKeys) {
    const id = nodeOf(key);
    if (out[out.length - 1] !== id) out.push(id);
  }
  return out;
}

export function topologySourcePorts(topology: Topology): string[] {
  return sorted(topology.nodes.flatMap((n) => n.sourcePorts.map((portId) => n.id + '.' + portId)));
}

/** Logical topology hash (layout & zone bounds excluded), identical to backend `computeTopologyHash`. */
export function computeLogicalTopologyHashSync(topology: Topology): string {
  return sha256HexSync(canonicalJson({
    ...topology,
    nodes: topology.nodes.map(({ layout: _layout, ...logicalNode }) => logicalNode),
    zones: topology.zones.map(({ bounds: _bounds, ...logicalZone }) => logicalZone),
  }));
}

export function buildProofGraph(topology: Topology, params: ProofGraphParams): ProofGraph {
  const out = new Map<string, ProofArc[]>();
  const blocked = new Set(params.blockedDeviceIds ?? []);
  const forwardOnly = new Set(params.forwardOnlyCheckValveIds ?? []);
  const switchDevices = new Set<Id>();
  for (const n of topology.nodes) for (const p of n.ports) out.set(n.id + '.' + p.id, []);
  const add = (from: string, to: string, id: string, deviceId?: Id) => {
    const arcs = out.get(from);
    if (arcs && out.has(to)) arcs.push(deviceId ? { from, to, id, deviceId } : { from, to, id });
  };
  for (const n of topology.nodes) {
    for (const t of n.transfers) {
      const check = t.kind === 'CHECK' || n.kind === 'CHECK_VALVE';
      const switched = t.kind === 'SWITCH' && !check;
      if (switched) switchDevices.add(n.id);
      if (switched && blocked.has(n.id)) continue;
      const a = n.id + '.' + t.from;
      const b = n.id + '.' + t.to;
      const both = check ? !forwardOnly.has(n.id) : t.direction === 'BOTH' || n.kind === 'TIE_BREAKER';
      add(a, b, t.id, switched ? n.id : undefined);
      if (both) add(b, a, t.id, switched ? n.id : undefined);
    }
  }
  for (const e of topology.edges) {
    add(refKey(e.from), refKey(e.to), e.id);
    if (e.direction === 'BOTH') add(refKey(e.to), refKey(e.from), e.id);
  }
  for (const arcs of out.values()) {
    arcs.sort((x, y) => x.id < y.id ? -1 : x.id > y.id ? 1 : x.to < y.to ? -1 : x.to > y.to ? 1 : 0);
  }
  const sourceKeys = params.sourcePorts ? params.sourcePorts.map(refKey) : topologySourcePorts(topology);
  return {
    out,
    sources: sorted(sourceKeys).filter((k) => out.has(k)),
    eligible: new Set(params.eligibleDeviceIds.filter((id) => switchDevices.has(id))),
    switchDevices,
  };
}

/** BFS from `starts`, skipping switch arcs of devices in `cut`; returns the reached set and BFS parents. */
export function reachProof(graph: ProofGraph, starts: string[], cut: ReadonlySet<Id>) {
  const reached = new Set(starts);
  const parent = new Map<string, ProofArc>();
  const queue = [...starts];
  for (let i = 0; i < queue.length; i++) {
    for (const a of graph.out.get(queue[i]) ?? []) {
      if (a.deviceId && cut.has(a.deviceId)) continue;
      if (!reached.has(a.to)) {
        reached.add(a.to);
        parent.set(a.to, a);
        queue.push(a.to);
      }
    }
  }
  return { reached, parent };
}

/** Shortest port walk from any source to the first reachable target with `cut` removed, if one exists. */
export function proofLeakPath(graph: ProofGraph, targets: string[], cut: ReadonlySet<Id>): string[] | undefined {
  const { reached, parent } = reachProof(graph, graph.sources, cut);
  const hit = [...targets].sort().find((t) => reached.has(t));
  if (!hit) return undefined;
  const walk = [hit];
  for (let k = hit; parent.has(k); ) {
    k = parent.get(k)!.from;
    walk.push(k);
  }
  return walk.reverse();
}

interface NetEdge {
  to: number;
  cap: number;
  flow: number;
  kind: 'SRC' | 'SNK' | 'PORT' | 'DEV_IN' | 'DEVICE' | 'DEV_OUT';
  port?: string;
  deviceId?: Id;
}

const INF = 1_000_000_000;

/**
 * Deterministic node-split Edmonds–Karp: maximum eligible-device-disjoint source→target paths,
 * their flow decomposition, and the corresponding minimum vertex cut.
 */
export function maxDisjointPaths(graph: ProofGraph, targets: string[]): DisjointPathResult {
  const targetKeys = sorted(targets).filter((t) => graph.out.has(t));
  const unbreakable = proofLeakPath(graph, targetKeys, graph.eligible);
  if (unbreakable) return { k: null, paths: [], minCut: [], unbreakableWitness: nodePath(unbreakable) };

  const index = new Map<string, number>();
  const adj: number[][] = [[], []];
  const edges: NetEdge[] = [];
  const vertex = (name: string) => {
    let v = index.get(name);
    if (v === undefined) {
      v = adj.length;
      index.set(name, v);
      adj.push([]);
    }
    return v;
  };
  const link = (u: number, v: number, cap: number, meta: Omit<NetEdge, 'to' | 'cap' | 'flow'>) => {
    adj[u].push(edges.length);
    edges.push({ to: v, cap, flow: 0, ...meta });
    adj[v].push(edges.length);
    edges.push({ to: u, cap: 0, flow: 0, kind: meta.kind });
  };
  const ports = [...graph.out.keys()].sort();
  for (const p of ports) vertex('p:' + p);
  for (const d of [...graph.eligible].sort()) {
    link(vertex('in:' + d), vertex('out:' + d), 1, { kind: 'DEVICE', deviceId: d });
  }
  for (const p of graph.sources) link(0, vertex('p:' + p), INF, { kind: 'SRC', port: p });
  for (const p of ports) {
    for (const a of graph.out.get(p)!) {
      if (a.deviceId && graph.eligible.has(a.deviceId)) {
        link(vertex('p:' + a.from), vertex('in:' + a.deviceId), INF, { kind: 'DEV_IN', port: a.from });
        link(vertex('out:' + a.deviceId), vertex('p:' + a.to), INF, { kind: 'DEV_OUT', port: a.to });
      } else {
        link(vertex('p:' + a.from), vertex('p:' + a.to), INF, { kind: 'PORT', port: a.to });
      }
    }
  }
  for (const t of targetKeys) link(vertex('p:' + t), 1, INF, { kind: 'SNK', port: t });

  const residual = (e: number) => edges[e].cap - edges[e].flow;
  const maxRounds = graph.eligible.size + 1;
  let k = 0;
  for (let round = 0; round <= maxRounds; round++) {
    const via = new Array<number>(adj.length).fill(-1);
    const seen = new Array<boolean>(adj.length).fill(false);
    seen[0] = true;
    const queue = [0];
    for (let i = 0; i < queue.length && !seen[1]; i++) {
      for (const e of adj[queue[i]]) {
        const v = edges[e].to;
        if (!seen[v] && residual(e) > 0) {
          seen[v] = true;
          via[v] = e;
          queue.push(v);
        }
      }
    }
    if (!seen[1]) break;
    if (round === maxRounds) return { k: null, paths: [], minCut: [] };
    for (let v = 1; v !== 0; ) {
      const e = via[v];
      edges[e].flow += 1;
      edges[e ^ 1].flow -= 1;
      v = edges[e ^ 1].to;
    }
    k++;
  }

  // Minimum vertex cut: eligible devices whose `in` is residual-reachable from S but `out` is not.
  const reachable = new Array<boolean>(adj.length).fill(false);
  reachable[0] = true;
  const queue = [0];
  for (let i = 0; i < queue.length; i++) {
    for (const e of adj[queue[i]]) {
      const v = edges[e].to;
      if (!reachable[v] && residual(e) > 0) {
        reachable[v] = true;
        queue.push(v);
      }
    }
  }
  const minCut = [...graph.eligible].filter((d) => reachable[index.get('in:' + d)!] && !reachable[index.get('out:' + d)!]).sort();

  // Flow decomposition into k simple paths (cycles cancelled deterministically).
  const paths: CertificatePath[] = [];
  for (let n = 0; n < k; n++) {
    const walk: number[] = [];
    const position = new Map<number, number>([[0, 0]]);
    let v = 0;
    let guard = 0;
    while (v !== 1 && guard++ < edges.length * 2) {
      const e = adj[v].find((idx) => idx % 2 === 0 && edges[idx].flow > 0);
      if (e === undefined) break;
      const next = edges[e].to;
      if (position.has(next)) {
        const start = position.get(next)!;
        for (const cyc of walk.splice(start)) {
          edges[cyc].flow -= 1;
          edges[cyc ^ 1].flow += 1;
          position.delete(edges[cyc].to);
        }
        position.set(next, start);
        edges[e].flow -= 1;
        edges[e ^ 1].flow += 1;
        v = next;
        continue;
      }
      walk.push(e);
      position.set(next, walk.length);
      v = next;
    }
    if (v !== 1) break;
    const portKeys: string[] = [];
    const deviceIds: Id[] = [];
    for (const e of walk) {
      const edge = edges[e];
      edge.flow -= 1;
      edges[e ^ 1].flow += 1;
      if (edge.kind === 'SRC' || edge.kind === 'PORT' || edge.kind === 'DEV_OUT') portKeys.push(edge.port!);
      if (edge.kind === 'DEVICE') deviceIds.push(edge.deviceId!);
    }
    paths.push({ portKeys, nodeIds: nodePath(portKeys), deviceIds: sorted(deviceIds) });
  }
  paths.sort((a, b) => canonicalJson(a.portKeys) < canonicalJson(b.portKeys) ? -1 : 1);
  return { k, paths, minCut };
}

/** m-fold sufficiency: the cut (and, for m = 2, the cut minus any single barrier) leaves no target reachable. */
export function checkCutSufficiency(graph: ProofGraph, targets: string[], cut: Id[], minBarriers: 1 | 2) {
  const cutSet = new Set(cut);
  const leak = proofLeakPath(graph, targets, cutSet);
  if (leak) return { sufficient: false, leakWitness: nodePath(leak) };
  if (minBarriers === 2) {
    for (const d of [...cutSet].sort()) {
      const reduced = new Set(cutSet);
      reduced.delete(d);
      const single = proofLeakPath(graph, targets, reduced);
      if (single) return { sufficient: false, leakWitness: nodePath(single) };
    }
  }
  return { sufficient: true as const, leakWitness: undefined };
}

/** Validates every certificate path against Gproof and recomputes the eligible devices each must traverse. */
export function verifyCertificatePaths(graph: ProofGraph, targets: string[], paths: CertificatePath[]) {
  const reasons: string[] = [];
  const sources = new Set(graph.sources);
  const targetSet = new Set(targets);
  const used = new Set<Id>();
  paths.forEach((path, i) => {
    const keys = path.portKeys;
    if (!keys.length || !sources.has(keys[0]) || !targetSet.has(keys[keys.length - 1])) {
      reasons.push(`Path ${i + 1} does not run from a primary source port to a protected target port.`);
      return;
    }
    const devices = new Set<Id>();
    for (let j = 0; j + 1 < keys.length; j++) {
      const arcs = (graph.out.get(keys[j]) ?? []).filter((a) => a.to === keys[j + 1]);
      if (!arcs.length) {
        reasons.push(`Path ${i + 1} hop ${keys[j]} → ${keys[j + 1]} is not an arc of Gproof.`);
        return;
      }
      const forced = arcs.every((a) => a.deviceId && graph.eligible.has(a.deviceId) && a.deviceId === arcs[0].deviceId);
      if (forced) devices.add(arcs[0].deviceId!);
    }
    const recomputed = sorted(devices);
    if (!recomputed.length) reasons.push(`Path ${i + 1} traverses no eligible isolating device.`);
    if (canonicalJson(recomputed) !== canonicalJson(sorted(path.deviceIds))) {
      reasons.push(`Path ${i + 1} declares devices [${path.deviceIds.join(', ')}] but traverses [${recomputed.join(', ')}].`);
    }
    for (const d of recomputed) {
      if (used.has(d)) reasons.push(`Eligible device ${d} is shared by two certificate paths (not disjoint).`);
      used.add(d);
    }
  });
  return { valid: reasons.length === 0, reasons };
}

function certificateCore(cert: Omit<IsolationCertificate, 'proofDigest'>) {
  const { proofDigest: _digest, ...core } = cert as IsolationCertificate;
  return core;
}

export function computeCertificateDigest(cert: Omit<IsolationCertificate, 'proofDigest'>): string {
  return sha256HexSync(canonicalJson(certificateCore(cert)));
}

/**
 * Issues a deterministic Menger isolation certificate for `cutDeviceIds` (defaults to the computed minimum cut):
 * (a) sufficiency in `Gproof \ cut`, (b) `k` verified eligible-device-disjoint paths (lower bound),
 * (c) `|cut| === minBarriers·k` certifies global optimality. Any failed check fails closed.
 */
export function buildIsolationCertificate(
  topology: Topology,
  targetPorts: PortRef[],
  cutDeviceIds: Id[] | undefined,
  options: CertificateOptions,
): IsolationCertificate {
  const minBarriers = options.minBarriers === 2 ? 2 : 1;
  const graph = buildProofGraph(topology, { ...options, forwardOnlyCheckValveIds: [] });
  const targets = sorted(targetPorts.map(refKey)).filter((t) => graph.out.has(t));
  const flow = maxDisjointPaths(graph, targets);
  const cut = sorted(cutDeviceIds ?? flow.minCut);
  const cutEligible = cut.every((d) => graph.eligible.has(d));
  const sufficiency = targets.length && cutEligible
    ? checkCutSufficiency(graph, targets, cut, minBarriers)
    : { sufficient: false, leakWitness: undefined };
  const pathCheck = flow.k === null ? { valid: false } : verifyCertificatePaths(graph, targets, flow.paths);
  const lowerBoundVerified = flow.k !== null && pathCheck.valid && flow.paths.length === flow.k;
  const core: Omit<IsolationCertificate, 'proofDigest'> = {
    schema: CERTIFICATE_SCHEMA,
    algorithm: CERTIFICATE_ALGORITHM,
    subject: options.subject ?? 'isolation',
    topologyId: topology.id,
    topologyHash: options.topologyHash ?? null,
    snapshotRevision: options.snapshotRevision ?? null,
    minBarriers,
    sourcePorts: graph.sources,
    targetPorts: targets,
    eligibleDeviceIds: sorted(graph.eligible),
    blockedDeviceIds: sorted(options.blockedDeviceIds ?? []),
    cutDeviceIds: cut,
    k: flow.k,
    paths: flow.paths,
    sufficient: sufficiency.sufficient,
    lowerBoundVerified,
    optimalityCertified: sufficiency.sufficient && lowerBoundVerified && cut.length === minBarriers * (flow.k ?? -1),
    ...(flow.unbreakableWitness ? { unbreakableWitness: flow.unbreakableWitness } : {}),
    ...(sufficiency.leakWitness ? { leakWitness: sufficiency.leakWitness } : {}),
  };
  return { ...core, proofDigest: computeCertificateDigest(core) };
}

/**
 * Linear-time independent verification of a certificate against the topology alone. Re-derives Gproof,
 * re-checks sufficiency, path validity and disjointness, optimality, the topology hash and the SHA-256
 * proof digest. Every failure fails closed (`valid: false`, `optimalityCertified: false`).
 */
export function verifyIsolationCertificate(
  topology: Topology,
  certificate: IsolationCertificate,
): IsolationCertificateVerification {
  const reasons: string[] = [];
  const fail = (recomputedDigest = ''): IsolationCertificateVerification => ({
    valid: false, digestMatches: false, topologyHashMatches: null, sufficient: false, lowerBoundVerified: false,
    optimalityCertified: false, recomputedDigest, reasons,
  });
  try {
    if (certificate?.schema !== CERTIFICATE_SCHEMA || certificate.algorithm !== CERTIFICATE_ALGORITHM) {
      reasons.push('Unsupported certificate schema or algorithm.');
      return fail();
    }
    const recomputedDigest = computeCertificateDigest(certificate);
    const digestMatches = recomputedDigest === certificate.proofDigest;
    if (!digestMatches) reasons.push('Proof digest does not match the canonical certificate contents.');
    const nodes = new Map(topology.nodes.map((n) => [n.id, n]));
    for (const id of certificate.eligibleDeviceIds) {
      const n = nodes.get(id);
      const switchable = n?.transfers.some((t) => t.kind === 'SWITCH') && n.kind !== 'CHECK_VALVE';
      if (!n?.device?.approvedIsolationDevice || !n.device.lockable || !switchable) {
        reasons.push(`${id} is not an approved lockable isolating device in this topology.`);
      }
    }
    for (const id of certificate.blockedDeviceIds) {
      if (nodes.get(id)?.kind !== 'BLEED_VALVE') reasons.push(`${id} cannot be credited as a non-conducting bleed device.`);
    }
    if (canonicalJson(certificate.sourcePorts) !== canonicalJson(topologySourcePorts(topology))) {
      reasons.push('Certificate source ports differ from the topology primary energy sources.');
    }
    const graph = buildProofGraph(topology, {
      eligibleDeviceIds: certificate.eligibleDeviceIds,
      blockedDeviceIds: certificate.blockedDeviceIds,
    });
    const targets = sorted(certificate.targetPorts);
    if (!targets.length || targets.some((t) => !graph.out.has(t))) reasons.push('Certificate target ports are missing from the topology.');
    const cut = sorted(certificate.cutDeviceIds);
    if (cut.some((d) => !graph.eligible.has(d))) reasons.push('Cut contains a device outside the eligible isolating set.');
    const minBarriers = certificate.minBarriers === 2 ? 2 : 1;
    const sufficiency = reasons.length ? { sufficient: false } : checkCutSufficiency(graph, targets, cut, minBarriers);
    let lowerBoundVerified = false;
    if (certificate.k === null) {
      const unbreakable = proofLeakPath(graph, targets, graph.eligible);
      if (!unbreakable) reasons.push('Certificate claims an unbreakable path but none exists in Gproof.');
    } else {
      const pathCheck = verifyCertificatePaths(graph, targets, certificate.paths);
      reasons.push(...pathCheck.reasons);
      if (certificate.paths.length !== certificate.k) reasons.push(`Certificate declares k = ${certificate.k} but carries ${certificate.paths.length} path(s).`);
      lowerBoundVerified = pathCheck.valid && certificate.paths.length === certificate.k;
    }
    const optimalityCertified = sufficiency.sufficient && lowerBoundVerified && certificate.k !== null &&
      cut.length === minBarriers * certificate.k;
    let topologyHashMatches: boolean | null = null;
    if (certificate.topologyHash) {
      topologyHashMatches = computeLogicalTopologyHashSync(topology) === certificate.topologyHash;
      if (!topologyHashMatches) reasons.push('Certificate topology hash does not match the supplied topology.');
    }
    if (certificate.sufficient !== sufficiency.sufficient) reasons.push('Claimed sufficiency does not re-verify.');
    if (certificate.lowerBoundVerified !== lowerBoundVerified) reasons.push('Claimed Menger lower bound does not re-verify.');
    if (certificate.optimalityCertified !== optimalityCertified) reasons.push('Claimed global optimality does not re-verify.');
    const valid = digestMatches && topologyHashMatches !== false && reasons.length === 0;
    return {
      valid,
      digestMatches,
      topologyHashMatches,
      sufficient: valid && sufficiency.sufficient,
      lowerBoundVerified: valid && lowerBoundVerified,
      optimalityCertified: valid && optimalityCertified,
      recomputedDigest,
      reasons,
    };
  } catch (error) {
    reasons.push('Certificate verification failed: ' + (error instanceof Error ? error.message : String(error)));
    return fail();
  }
}

/** Minimum eligible-vertex cut in an arbitrary proof/observed-semantics graph (null when unbreakable). */
export function minimumVertexCut(graph: ProofGraph, targets: string[]): { k: number | null; cut: Id[]; unbreakableWitness?: Id[] } {
  const flow = maxDisjointPaths(graph, targets);
  return { k: flow.k, cut: flow.minCut, ...(flow.unbreakableWitness ? { unbreakableWitness: flow.unbreakableWitness } : {}) };
}
