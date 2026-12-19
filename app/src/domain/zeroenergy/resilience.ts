import { protectedPermit } from './lockbox';
import { energySources, flood, formatWitnessPath, paths } from './reachability';
import { simulateSwitchAction } from './switching';
import { eligible, expandGraph, portKey } from './topology';
import type {
  DeviceFaultImpact,
  DeviceObservation,
  FaultResilienceClassification,
  Id,
  LoadRedundancyTier,
  LoadSlaStatus,
  NodeKind,
  ResilienceReport,
  SimulatedFaultKind,
  SiteSnapshot,
  TopologyNode,
  Witness,
} from './types';

export interface ResilienceOptions {
  nowIso?: string;
  includeDeviceIds?: Id[];
  maxWitnessesPerFault?: number;
}

const ELECTRICAL_SWITCH_KINDS: ReadonlySet<NodeKind> = new Set(['BREAKER', 'TIE_BREAKER', 'DISCONNECT']);
const PROCESS_VALVE_KINDS: ReadonlySet<NodeKind> = new Set(['VALVE', 'BYPASS_VALVE']);
const OUTAGE_KINDS: ReadonlySet<NodeKind> = new Set(['UTILITY_FEED', 'UPS', 'GENERATOR', 'TRANSFORMER']);

const CLASSIFICATION_RANK: Record<FaultResilienceClassification, number> = {
  SINGLE_POINT_SAFETY_BREACH: 3,
  SPOF_LOAD_BLACKOUT: 2,
  DEGRADED_REDUNDANCY: 1,
  DEFENSE_IN_DEPTH_OK: 0,
};

function loadTierForCounts(totalFeedPorts: number, energizedFeedPorts: number): LoadRedundancyTier {
  if (energizedFeedPorts <= 0) return '0N_BLACKOUT';
  if (totalFeedPorts >= 2 && energizedFeedPorts >= 2) return '2N_FULL';
  return 'N_DEGRADED';
}

function getCriticalLoadNodes(snapshot: SiteSnapshot, activeMaintainedNodeIds: Set<Id>): TopologyNode[] {
  return snapshot.topology.nodes
    .filter((n) => n.kind === 'RACK_LOAD' || (n.criticality >= 5 && !activeMaintainedNodeIds.has(n.id)))
    .sort((a, b) => (b.criticality - a.criticality) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

function getEnergizedPortIds(node: TopologyNode, liveKeys: Set<string>): Id[] {
  return node.ports
    .filter((p) => liveKeys.has(portKey({ nodeId: node.id, portId: p.id })))
    .map((p) => p.id)
    .sort();
}

function faultModesForDevice(node: TopologyNode, obs: DeviceObservation | undefined): SimulatedFaultKind[] {
  if (OUTAGE_KINDS.has(node.kind)) {
    return [
      ...(node.sourcePorts.length ? ['SOURCE_OUTAGE' as const] : []),
      ...(node.transfers.some((t) => t.kind === 'CONVERT') ? ['CONVERSION_OUTAGE' as const] : []),
    ];
  }
  if (ELECTRICAL_SWITCH_KINDS.has(node.kind)) {
    const pos = obs?.position ?? 'UNKNOWN';
    if (pos === 'CLOSED' || pos === 'LOCKED_CLOSED') {
      return ['STUCK_OPEN'];
    }
    return ['STUCK_CLOSED'];
  }
  if (PROCESS_VALVE_KINDS.has(node.kind)) {
    // A currently OPEN cooling/process valve can also seize shut, starving its downstream loads.
    return obs?.position === 'OPEN' ? ['FAILED_OPEN', 'STUCK_CLOSED'] : ['FAILED_OPEN'];
  }
  if (node.kind === 'CHECK_VALVE') {
    return ['REVERSE_LEAK'];
  }
  if (node.kind === 'BLEED_VALVE') {
    return ['STUCK_CLOSED'];
  }
  return [];
}

function applyFaultObservation(
  snapshot: SiteSnapshot,
  node: TopologyNode,
  faultMode: SimulatedFaultKind,
  nowIso: string,
): SiteSnapshot {
  if (faultMode === 'SOURCE_OUTAGE' || faultMode === 'CONVERSION_OUTAGE') {
    // Single-source outage stops supplying energy; conversion outage (inverter / transformer) stops conducting.
    const nodes = snapshot.topology.nodes.map((n) => n.id !== node.id ? n : faultMode === 'SOURCE_OUTAGE'
      ? { ...n, sourcePorts: [] }
      : { ...n, transfers: n.transfers.filter((t) => t.kind !== 'CONVERT') });
    return { ...snapshot, topology: { ...snapshot.topology, nodes } };
  }
  const prev = snapshot.observations[node.id];
  const base: DeviceObservation = prev
    ? { ...prev }
    : {
        deviceId: node.id,
        position: 'UNKNOWN',
        fault: 'NONE',
        observedAt: nowIso,
        observedBy: 'n1-resilience-analyzer',
        revision: 1,
      };

  let mutated: DeviceObservation;
  if (faultMode === 'STUCK_CLOSED') {
    mutated = PROCESS_VALVE_KINDS.has(node.kind)
      ? { ...base, position: 'CLOSED', fault: 'STUCK_CLOSED' }
      : { ...base, fault: 'STUCK_CLOSED' };
  } else if (faultMode === 'STUCK_OPEN') {
    mutated = { ...base, position: 'OPEN', fault: 'STUCK_OPEN' };
  } else if (faultMode === 'FAILED_OPEN') {
    mutated = { ...base, position: 'FAILED_OPEN', fault: 'NONE' };
  } else {
    // REVERSE_LEAK
    mutated = { ...base, fault: 'REVERSE_LEAK' };
  }

  return {
    ...snapshot,
    observations: {
      ...snapshot.observations,
      [node.id]: mutated,
    },
  };
}

function compareWitnessesWorstFirst(a: Witness, b: Witness): number {
  if (b.physicalHops !== a.physicalHops) return b.physicalHops - a.physicalHops;
  const pa = formatWitnessPath(a);
  const pb = formatWitnessPath(b);
  return pa < pb ? -1 : pa > pb ? 1 : 0;
}

function buildSafetyBreachMitigation(
  snapshot: SiteSnapshot,
  device: TopologyNode,
  faultedSnapshot: SiteSnapshot,
  breachedPermitIds: Id[],
  witnesses: Witness[],
  worstWitnessPath: string,
): string {
  const nodeById = new Map(snapshot.topology.nodes.map((n) => [n.id, n]));
  const breachedPorts = new Set<string>();
  for (const pid of breachedPermitIds) {
    const permit = snapshot.permits[pid];
    if (!permit) continue;
    for (const ref of permit.scope.protectedPorts) breachedPorts.add(portKey(ref));
  }

  // 1. Check for a faulted downstream/parallel valve on the witness path (e.g., Process 200 BY FAILED_OPEN)
  const faultedOnPath = new Set<Id>();
  for (const w of witnesses) {
    for (const nid of w.nodeIds) {
      if (nid === device.id) continue;
      const obs = snapshot.observations[nid];
      if (obs && (obs.position === 'FAILED_OPEN' || obs.fault !== 'NONE')) {
        faultedOnPath.add(nid);
      }
    }
  }

  // 2. Check for an unlocked eligible backup isolator on any breach witness path that blocks all breached ports
  const candidateBackups = new Set<Id>();
  for (const w of witnesses) {
    for (const nid of w.nodeIds) {
      if (nid === device.id) continue;
      const candidate = nodeById.get(nid);
      if (!candidate || !eligible(candidate, snapshot)) continue;
      const obs = snapshot.observations[nid];
      const lockedIso = 'LOCKED_' + candidate.device!.isolationPosition;
      if (obs?.position !== lockedIso) candidateBackups.add(nid);
    }
  }

  // Also test if locking any single unlocked eligible backup eliminates the primary breach under this N-1 fault
  const effectiveBackups: TopologyNode[] = [];
  for (const backupId of [...candidateBackups].sort()) {
    const candidate = nodeById.get(backupId)!;
    const g = expandGraph(faultedSnapshot, 'PROOF');
    const reached = flood(g, g.primary, new Set([backupId]));
    const stillExposed = [...breachedPorts].some((k) => reached.has(k));
    if (!stillExposed) effectiveBackups.push(candidate);
  }

  if (effectiveBackups.length > 0) {
    const backup = effectiveBackups[0];
    const pos = backup.device!.isolationPosition;
    return `Lock upstream ${backup.id} ${pos} to establish Double-Block defense-in-depth behind ${device.id}.`;
  }

  if (faultedOnPath.size > 0) {
    const faultedList = [...faultedOnPath].sort().join(', ');
    // Look for a healthy parallel isolator in the same carrier/zone (e.g., VI alongside faulted BY)
    const parallelHealthy = snapshot.topology.nodes
      .filter((n) => {
        if (n.id === device.id || faultedOnPath.has(n.id) || !eligible(n, snapshot)) return false;
        const obs = snapshot.observations[n.id];
        if (!obs || obs.position === 'LOCKED_' + n.device!.isolationPosition) return false;
        return snapshot.topology.edges.some(
          (e) => (e.from.nodeId === device.id && e.to.nodeId === n.id) || (e.to.nodeId === device.id && e.from.nodeId === n.id),
        );
      })
      .map((n) => n.id)
      .sort();
    if (parallelHealthy.length > 0) {
      return `Repair faulted ${faultedList} and lock ${parallelHealthy.join(', ')} in isolation position to restore Double-Block behind ${device.id}.`;
    }
    return `Repair faulted ${faultedList} on path ${worstWitnessPath} to restore redundant barrier behind ${device.id}.`;
  }

  // Check if an unapproved control-circuit device (like PLC-ESTOP) is sitting on the witness path
  const unapprovedOnPath = [...new Set(
    witnesses.flatMap((w) => w.nodeIds).filter((nid) => {
      const n = nodeById.get(nid);
      return Boolean(n && n.id !== device.id && n.device && !n.device.approvedIsolationDevice);
    }),
  )].sort();
  if (unapprovedOnPath.length > 0) {
    return `${unapprovedOnPath.join(', ')} is non-isolating control circuitry (OSHA 1910.147(b)); ${device.id} is a single barrier on ${worstWitnessPath} — install secondary lockable disconnect or physical grounding.`;
  }

  if (device.kind === 'BLEED_VALVE') {
    return `Verify continuous vent discharge on ${device.id} and monitor zero-energy gauges for stored-energy re-accumulation per OSHA 1910.147(d)(5).`;
  }

  if (device.kind === 'TIE_BREAKER') {
    return `Single-barrier tie breaker on ${worstWitnessPath}; enforce continuous Group Lockbox surveillance and voltage-presence monitoring per OSHA 1910.147(c)(4).`;
  }

  return `Single-barrier isolator on ${worstWitnessPath} with no secondary lockable isolator; enforce double verification, lockbox integrity check, or physical blind/disconnect.`;
}

function findSafeRestorationDevicesForLoad(
  snapshot: SiteSnapshot,
  load: TopologyNode,
  baselineEnergizedCount: number,
  nowIso: string,
): Id[] {
  if (baselineEnergizedCount >= load.ports.length) return [];

  // Fast single-switch check over unlocked eligible devices that can energize an additional feed port safely
  const unlockedCandidates = snapshot.topology.nodes
    .filter((n) => {
      if (!eligible(n, snapshot)) return false;
      const obs = snapshot.observations[n.id];
      if (!obs || obs.position.startsWith('LOCKED_')) return false;
      if (Object.values(snapshot.equipmentLocks).some((l) => !l.removedAt && l.deviceId === n.id)) return false;
      if (ELECTRICAL_SWITCH_KINDS.has(n.kind)) return obs.position === 'OPEN';
      if (PROCESS_VALVE_KINDS.has(n.kind)) return obs.position === 'CLOSED';
      return false;
    })
    .sort((a, b) => (a.id < b.id ? -1 : 1));

  const safeSingle: Id[] = [];
  for (const candidate of unlockedCandidates) {
    const desiredPosition = ELECTRICAL_SWITCH_KINDS.has(candidate.kind) ? 'CLOSED' : 'OPEN';
    const sim = simulateSwitchAction(snapshot, [{ deviceId: candidate.id, desiredPosition }], { nowIso });
    if (sim.decision !== 'NO_MODELED_CONFLICT') continue;
    const newlyLiveOnLoad = sim.newlyEnergized.filter((p) => p.nodeId === load.id);
    if (newlyLiveOnLoad.length > 0) {
      safeSingle.push(candidate.id);
    }
  }
  if (safeSingle.length > 0) return safeSingle;

  // Fallback to bounded multi-step BFS via simulateSwitchAction serviceGoal when no single switch suffices
  const lockedFallback = Object.values(snapshot.equipmentLocks).find((l) => !l.removedAt);
  if (lockedFallback && baselineEnergizedCount === 0) {
    const desired = lockedFallback.securedPosition === 'OPEN' ? 'CLOSED' : 'OPEN';
    const probe = simulateSwitchAction(
      snapshot,
      [{ deviceId: lockedFallback.deviceId, desiredPosition: desired }],
      {
        nowIso,
        serviceGoal: { targetNodeId: load.id, minEnergizedPorts: baselineEnergizedCount + 1 },
        maxStates: 512,
      },
    );
    if (probe.safeAlternative?.status === 'OPTIMAL' && probe.safeAlternative.actions.length > 0) {
      return probe.safeAlternative.actions.map((a) => a.deviceId);
    }
  }

  return [];
}

/**
 * Algorithm E — Automated N-1 Single-Point-of-Failure Stress Tester & Tier III/IV 2N SLA Analyzer.
 *
 * Sweeps realistic single-device N-1 faults across all operable switches, valves (FAILED_OPEN, plus
 * STUCK_CLOSED on currently-OPEN cooling/process valves), check valves, bleed devices, and single-source
 * (UTILITY_FEED / UPS / GENERATOR) or conversion (inverter UPS / TRANSFORMER) outages in deterministic
 * order, classifying each device strictly into:
 * - SINGLE_POINT_SAFETY_BREACH (breaks active permit isolation proof or re-exposes stored energy)
 * - SPOF_LOAD_BLACKOUT (drops a live critical load to 0N_BLACKOUT)
 * - DEGRADED_REDUNDANCY (degrades a 2N_FULL load to N_DEGRADED)
 * - DEFENSE_IN_DEPTH_OK (no permit breach and no critical load blackout/degradation)
 */
export function analyzeN1Resilience(
  snapshot: SiteSnapshot,
  options: ResilienceOptions = {},
): ResilienceReport {
  const t0 = performance.now();
  const nowIso = options.nowIso ?? new Date().toISOString();
  const now = Date.parse(nowIso);
  const maxWitnesses = options.maxWitnessesPerFault ?? 8;

  const activePermits = Object.values(snapshot.permits)
    .filter(protectedPermit)
    .sort((a, b) => (a.id < b.id ? -1 : 1));
  const activeMaintainedNodeIds = new Set<Id>(activePermits.map((p) => p.scope.targetNodeId));

  // Baseline reachability in both OBSERVED (live power / SLA) and PROOF (LOTO safety proof)
  const baseObs = expandGraph(snapshot, 'OBSERVED');
  const baseProof = expandGraph(snapshot, 'PROOF');
  const baseObsPrimary = flood(baseObs, baseObs.primary);
  const baseProofEnergy = energySources(snapshot, baseProof, now, baseObs);
  const baseProofStored = flood(baseProof, [...baseProofEnergy.residuals.keys()]);

  // Baseline critical load SLA statuses
  const criticalLoads = getCriticalLoadNodes(snapshot, activeMaintainedNodeIds);
  const baselineLoadEnergized = new Map<Id, Id[]>();
  const baselineLoadTier = new Map<Id, LoadRedundancyTier>();
  const loadRecommendedRestoration = new Map<Id, Id[]>();

  for (const load of criticalLoads) {
    const livePorts = getEnergizedPortIds(load, baseObsPrimary);
    baselineLoadEnergized.set(load.id, livePorts);
    baselineLoadTier.set(load.id, loadTierForCounts(load.ports.length, livePorts.length));
    loadRecommendedRestoration.set(
      load.id,
      findSafeRestorationDevicesForLoad(snapshot, load, livePorts.length, nowIso),
    );
  }

  // Select operable devices to sweep
  const includeFilter = options.includeDeviceIds ? new Set(options.includeDeviceIds) : undefined;
  const operableDevices = snapshot.topology.nodes
    .filter((n) => {
      if (includeFilter && !includeFilter.has(n.id)) return false;
      return Boolean(n.device) || n.kind === 'CHECK_VALVE' || OUTAGE_KINDS.has(n.kind);
    })
    .sort((a, b) => (a.id < b.id ? -1 : 1));

  const deviceImpacts: DeviceFaultImpact[] = [];
  const loadSpofMap = new Map<Id, Set<Id>>(criticalLoads.map((l) => [l.id, new Set()]));
  const distinctBreachedPermitIds = new Set<Id>();
  const n1BlackoutLoadSet = new Set<Id>();
  let evaluatedFaultCount = 0;

  for (const device of operableDevices) {
    const modes = faultModesForDevice(device, snapshot.observations[device.id]);
    if (modes.length === 0) continue;

    let worstImpact: DeviceFaultImpact | undefined;

    for (const faultMode of modes) {
      evaluatedFaultCount += 1;
      const faultedSnap = applyFaultObservation(snapshot, device, faultMode, nowIso);
      const faultObs = expandGraph(faultedSnap, 'OBSERVED');
      const faultProof = expandGraph(faultedSnap, 'PROOF');
      const faultObsPrimary = flood(faultObs, faultObs.primary);
      const faultProofEnergy = energySources(faultedSnap, faultProof, now, faultObs);
      const faultProofStored = flood(faultProof, [...faultProofEnergy.residuals.keys()]);

      // 1. Detect recharged / re-exposed residuals
      const rechargedResidualIds: Id[] = [];
      for (const r of snapshot.topology.residuals) {
        const resKey = portKey(r.reservoir);
        const primaryRecharged = faultProofEnergy.primary.has(resKey) && !baseProofEnergy.primary.has(resKey);
        const obsRecharged = faultObsPrimary.has(resKey) && !baseObsPrimary.has(resKey);
        const lostDischarge = faultProofEnergy.residuals.has(resKey) && !baseProofEnergy.residuals.has(resKey);
        if (primaryRecharged || obsRecharged || lostDischarge) {
          rechargedResidualIds.push(r.id);
        }
      }
      rechargedResidualIds.sort();

      // 2. Detect active permit breaches
      const breachedPermitIds: Id[] = [];
      const breachedIssueKeys: string[] = [];
      const faultWitnesses: Witness[] = [];

      for (const permit of activePermits) {
        const targets = permit.scope.protectedPorts.map(portKey);
        const newlyLiveProof = targets.some((k) => faultProofEnergy.primary.has(k) && !baseProofEnergy.primary.has(k));
        const newlyLiveObs = targets.some((k) => faultObsPrimary.has(k) && !baseObsPrimary.has(k));
        const newlyStored = targets.some((k) => faultProofStored.has(k) && !baseProofStored.has(k));
        const residualHit = permit.scope.residualIds.some((rid) => rechargedResidualIds.includes(rid));

        if (!newlyLiveProof && !newlyLiveObs && !newlyStored && !residualHit) continue;

        breachedPermitIds.push(permit.id);
        breachedIssueKeys.push(permit.issueKey);

        if (newlyLiveProof) {
          faultWitnesses.push(
            ...paths(faultedSnap, faultProof, faultProof.primary, targets, 'ALL_SHORTEST', maxWitnesses).witnesses,
          );
        } else if (newlyLiveObs) {
          faultWitnesses.push(
            ...paths(faultedSnap, faultObs, faultObs.primary, targets, 'ALL_SHORTEST', maxWitnesses).witnesses,
          );
        }
        if (newlyStored || residualHit) {
          faultWitnesses.push(
            ...paths(
              faultedSnap,
              faultProof,
              [...faultProofEnergy.residuals.keys()],
              targets,
              'SHORTEST',
              maxWitnesses,
              faultProofEnergy.residuals,
            ).witnesses,
          );
        }
      }

      // Deduplicate and sort witnesses deterministically (worst multi-hop first)
      const uniqueWitnessMap = new Map<string, Witness>();
      for (const w of faultWitnesses) {
        const key = `${w.source.nodeId}.${w.source.portId}->${w.target.nodeId}.${w.target.portId}:${w.nodeIds.join('>')}:${w.residualId ?? ''}`;
        if (!uniqueWitnessMap.has(key)) uniqueWitnessMap.set(key, w);
      }
      const witnesses = [...uniqueWitnessMap.values()].sort(compareWitnessesWorstFirst).slice(0, maxWitnesses);
      const worstWitnessPath = witnesses[0] ? formatWitnessPath(witnesses[0]) : '';

      // 3. Detect critical load blackout or redundancy degradation
      const blackoutLoadIds: Id[] = [];
      const degradedLoadIds: Id[] = [];

      for (const load of criticalLoads) {
        const basePorts = baselineLoadEnergized.get(load.id) ?? [];
        const baseTier = baselineLoadTier.get(load.id) ?? '0N_BLACKOUT';
        if (basePorts.length === 0) continue; // Already 0N at baseline; single fault did not drop it

        const afterPorts = getEnergizedPortIds(load, faultObsPrimary);
        const afterTier = loadTierForCounts(load.ports.length, afterPorts.length);
        if (afterPorts.length < basePorts.length) {
          if (afterTier === '0N_BLACKOUT') {
            blackoutLoadIds.push(load.id);
          } else if (baseTier === '2N_FULL' && afterTier === 'N_DEGRADED') {
            degradedLoadIds.push(load.id);
          }
        }
      }
      blackoutLoadIds.sort();
      degradedLoadIds.sort();

      // 4. Strictly classify this fault impact
      let classification: FaultResilienceClassification = 'DEFENSE_IN_DEPTH_OK';
      if (breachedPermitIds.length > 0) {
        classification = 'SINGLE_POINT_SAFETY_BREACH';
      } else if (blackoutLoadIds.length > 0) {
        classification = 'SPOF_LOAD_BLACKOUT';
      } else if (degradedLoadIds.length > 0) {
        classification = 'DEGRADED_REDUNDANCY';
      }

      // 5. Generate concrete deterministic mitigation recommendation
      let mitigationRecommendation: string;
      if (classification === 'SINGLE_POINT_SAFETY_BREACH') {
        mitigationRecommendation = buildSafetyBreachMitigation(
          snapshot,
          device,
          faultedSnap,
          breachedPermitIds,
          witnesses,
          worstWitnessPath,
        );
      } else if (classification === 'SPOF_LOAD_BLACKOUT') {
        const firstLoad = blackoutLoadIds[0];
        const restoreHints = loadRecommendedRestoration.get(firstLoad) ?? [];
        if (restoreHints.length > 0) {
          mitigationRecommendation = `Single-feed blackout risk for ${blackoutLoadIds.join(', ')} (N_DEGRADED → 0N_BLACKOUT); close ${restoreHints.join(', ')} to establish 2N redundancy.`;
        } else {
          mitigationRecommendation = `Single-feed blackout risk for ${blackoutLoadIds.join(', ')} (N_DEGRADED → 0N_BLACKOUT); restore alternate redundant feed once upstream maintenance clears.`;
        }
      } else if (classification === 'DEGRADED_REDUNDANCY') {
        mitigationRecommendation = `N-1 fault degrades ${degradedLoadIds.join(', ')} from 2N_FULL to N_DEGRADED; remaining independent feed keeps critical load online.`;
      } else {
        // Check if operating this unlocked device safely restores any 0N/N load
        const restoresLoad = criticalLoads.find((l) => (loadRecommendedRestoration.get(l.id) ?? []).includes(device.id));
        if (restoresLoad) {
          const curTier = baselineLoadTier.get(restoresLoad.id)!;
          const nextTier = loadTierForCounts(
            restoresLoad.ports.length,
            (baselineLoadEnergized.get(restoresLoad.id)?.length ?? 0) + 1,
          );
          const verb = ELECTRICAL_SWITCH_KINDS.has(device.kind) ? 'Close' : 'Open';
          mitigationRecommendation = `No permit breach under N-1 fault; ${verb.toLowerCase()} unlocked ${device.id} to restore ${restoresLoad.id} from ${curTier} to ${nextTier}.`;
        } else if (snapshot.observations[device.id]?.position === 'FAILED_OPEN') {
          mitigationRecommendation = `Device ${device.id} is already FAILED_OPEN; upstream locked barrier currently preserves isolation, but schedule valve repair to restore defense-in-depth.`;
        } else {
          mitigationRecommendation = `Defense-in-depth verified: single-device ${faultMode} on ${device.id} causes zero active permit breaches and zero critical load outages.`;
        }
      }

      const candidateImpact: DeviceFaultImpact = {
        deviceId: device.id,
        deviceLabel: device.label,
        nodeKind: device.kind,
        faultMode,
        classification,
        breachedPermitIds: breachedPermitIds.sort(),
        breachedIssueKeys: [...new Set(breachedIssueKeys)].sort(),
        blackoutLoadIds,
        degradedLoadIds,
        rechargedResidualIds,
        witnesses,
        worstWitnessPath,
        mitigationRecommendation,
      };

      if (
        !worstImpact ||
        CLASSIFICATION_RANK[candidateImpact.classification] > CLASSIFICATION_RANK[worstImpact.classification] ||
        (CLASSIFICATION_RANK[candidateImpact.classification] === CLASSIFICATION_RANK[worstImpact.classification] &&
          candidateImpact.breachedPermitIds.length > worstImpact.breachedPermitIds.length)
      ) {
        worstImpact = candidateImpact;
      }
    }

    if (worstImpact) {
      deviceImpacts.push(worstImpact);
      for (const pid of worstImpact.breachedPermitIds) distinctBreachedPermitIds.add(pid);
      for (const lid of worstImpact.blackoutLoadIds) {
        n1BlackoutLoadSet.add(lid);
        loadSpofMap.get(lid)?.add(device.id);
      }
    }
  }

  // Sort impacts by severity descending, then breached permits descending, then deviceId ascending
  deviceImpacts.sort((a, b) => {
    const rankDiff = CLASSIFICATION_RANK[b.classification] - CLASSIFICATION_RANK[a.classification];
    if (rankDiff !== 0) return rankDiff;
    const permitDiff = b.breachedPermitIds.length - a.breachedPermitIds.length;
    if (permitDiff !== 0) return permitDiff;
    return a.deviceId < b.deviceId ? -1 : a.deviceId > b.deviceId ? 1 : 0;
  });

  // Finalize LoadSlaStatus list
  const loadSlaStatuses: LoadSlaStatus[] = criticalLoads.map((load) => {
    const energizedPortIds = baselineLoadEnergized.get(load.id) ?? [];
    const tier = baselineLoadTier.get(load.id) ?? '0N_BLACKOUT';
    const spofs = [...(loadSpofMap.get(load.id) ?? [])].sort();
    const restoreIds = loadRecommendedRestoration.get(load.id) ?? [];
    if (tier === '0N_BLACKOUT') n1BlackoutLoadSet.add(load.id);

    let summary: string;
    if (tier === '0N_BLACKOUT') {
      summary = restoreIds.length > 0
        ? `${load.id} is in 0N_BLACKOUT (0/${load.ports.length} feeds live) — operate ${restoreIds.join(', ')} to restore N_DEGRADED service`
        : `${load.id} is in 0N_BLACKOUT (0/${load.ports.length} feeds live) — no unlocked safe restoration feed available`;
    } else if (tier === 'N_DEGRADED') {
      const spofText = spofs.length > 0 ? `SPOF: ${spofs.join(', ')}` : 'single active feed';
      const restoreText = restoreIds.length > 0 ? `; operate ${restoreIds.join(', ')} for 2N_FULL` : '';
      summary = `${load.id} is N_DEGRADED (${energizedPortIds.length}/${load.ports.length} feeds live; ${spofText}${restoreText})`;
    } else {
      summary = `${load.id} is 2N_FULL (${energizedPortIds.length}/${load.ports.length} independent feeds live)`;
    }

    return {
      loadNodeId: load.id,
      label: load.label,
      criticality: load.criticality,
      totalFeedPorts: load.ports.length,
      energizedFeedPorts: energizedPortIds.length,
      energizedPortIds,
      tier,
      singlePointOfFailureDeviceIds: spofs,
      recommendedRestorationDeviceIds: restoreIds,
      summary,
    };
  });

  const criticalSpofDeviceIds = deviceImpacts
    .filter((d) => d.classification === 'SINGLE_POINT_SAFETY_BREACH')
    .map((d) => d.deviceId)
    .sort();
  const spofBlackoutDeviceIds = deviceImpacts
    .filter((d) => d.classification === 'SPOF_LOAD_BLACKOUT')
    .map((d) => d.deviceId)
    .sort();
  const defenseInDepthDeviceIds = deviceImpacts
    .filter((d) => d.classification === 'DEFENSE_IN_DEPTH_OK')
    .map((d) => d.deviceId)
    .sort();

  const blackoutLoadIds = [...n1BlackoutLoadSet].sort();

  // Select overall worst witness path across all safety breach impacts
  // Prioritize breaches exposing WORK_ACTIVE permits (crew actively exposed), then total permits, then physical hops
  const breachWitnesses = deviceImpacts
    .filter((d) => d.classification === 'SINGLE_POINT_SAFETY_BREACH' && d.witnesses.length > 0)
    .flatMap((d) => {
      const workActiveCount = d.breachedPermitIds.filter(
        (pid) => snapshot.permits[pid]?.phase === 'WORK_ACTIVE',
      ).length;
      return d.witnesses.map((w) => ({
        workActiveCount,
        permitCount: d.breachedPermitIds.length,
        w,
      }));
    })
    .sort(
      (a, b) =>
        (b.workActiveCount - a.workActiveCount) ||
        (b.permitCount - a.permitCount) ||
        compareWitnessesWorstFirst(a.w, b.w),
    );
  const worstWitnessPath = breachWitnesses[0] ? formatWitnessPath(breachWitnesses[0].w) : '';

  const tier2nSummary =
    loadSlaStatuses.length > 0
      ? loadSlaStatuses.map((l) => l.summary).join(' | ')
      : 'No unprotected Tier III/IV critical loads modeled outside active maintenance scope.';

  const durationMs = Math.round((performance.now() - t0) * 100) / 100;
  const status: 'COMPLETE' | 'INCOMPLETE' =
    snapshot.topology.verified && baseObs.unknown.size === 0 ? 'COMPLETE' : 'INCOMPLETE';

  const summary =
    `Evaluated ${evaluatedFaultCount} N-1 fault scenarios in ${durationMs}ms: ` +
    `${criticalSpofDeviceIds.length} safety breach SPOF(s) [${criticalSpofDeviceIds.join(', ') || 'none'}] exposing ${distinctBreachedPermitIds.size} permit(s), ` +
    `${spofBlackoutDeviceIds.length} load blackout SPOF(s) [${spofBlackoutDeviceIds.join(', ') || 'none'}], ` +
    `${defenseInDepthDeviceIds.length} defense-in-depth safe device(s). ${tier2nSummary}`;

  return {
    siteId: snapshot.siteId,
    status,
    topologyHash: snapshot.topologyHash,
    snapshotRevision: snapshot.revision,
    evaluatedFaultCount,
    durationMs,
    criticalSpofDeviceIds,
    spofBlackoutDeviceIds,
    defenseInDepthDeviceIds,
    breachedPermitCount: distinctBreachedPermitIds.size,
    blackoutLoadIds,
    worstWitnessPath,
    tier2nSummary,
    loadSlaStatuses,
    deviceImpacts,
    summary,
  };
}
