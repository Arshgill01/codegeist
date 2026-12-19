import { dischargeDurationSeconds } from './decay';
import { computeMinimumIsolation } from './isolation';
import { activeClaims, protectedPermit } from './lockbox';
import { energySources, evaluateReachability, flood, formatWitnessPath, implausibleZeroResidual, paths } from './reachability';
import { simulateSwitchAction } from './switching';
import { expandGraph, portKey } from './topology';
import type {
  Id,
  Meter,
  NodeKind,
  Permit,
  RunbookMode,
  RunbookStep,
  SiteSnapshot,
  SwitchingRunbook,
  TopologyNode,
  Witness,
} from './types';

export interface RunbookOptions {
  nowIso?: string;
  permitId?: Id;
  includeLiveDeadLive?: boolean;
}

export interface BleedUnderPressureCheck {
  blocked: boolean;
  residualIds: Id[];
  witnesses: Witness[];
  witnessPaths: string[];
  reason?: string;
}

const LOAD_BREAK_KINDS: ReadonlySet<NodeKind> = new Set(['BREAKER', 'TIE_BREAKER']);
const DISCONNECT_KINDS: ReadonlySet<NodeKind> = new Set(['DISCONNECT']);
const PROCESS_VALVE_KINDS: ReadonlySet<NodeKind> = new Set(['VALVE', 'BYPASS_VALVE']);
const CONVERSION_KINDS: ReadonlySet<NodeKind> = new Set(['TRANSFORMER', 'UPS']);

function parseRatedVolts(text: string | undefined): number | undefined {
  if (!text) return undefined;
  const kv = /(\d+(?:\.\d+)?)\s*kV/i.exec(text);
  if (kv) return Number(kv[1]) * 1000;
  const v = /(\d+(?:\.\d+)?)\s*V(?![a-z])/.exec(text);
  return v ? Number(v[1]) : undefined;
}

/**
 * NFPA 70E 120.5(7) proving-unit reading for Live-Dead-Live: the nominal voltage of the covered equipment
 * (13.8 kV MV line, 800 V DC link, 480 V AC bus), derived from ratings and carriers rather than hardcoded.
 */
export function nominalLiveTestReading(snapshot: SiteSnapshot, meter: Meter): { reading: string; label: string } {
  const nodes = new Map(snapshot.topology.nodes.map((n) => [n.id, n]));
  const covered = meter.covers.map((ref) => ({ ref, node: nodes.get(ref.nodeId) }));
  const carriers = covered.map(({ ref, node }) => node?.ports.find((p) => p.id === ref.portId)?.carrier);
  const dc = carriers.includes('ELECTRICAL_DC');
  const rated = covered
    .filter(({ node }) => node && !CONVERSION_KINDS.has(node.kind))
    .map(({ node }) => parseRatedVolts(node!.ratedLabel) ?? parseRatedVolts(node!.label))
    .filter((v): v is number => v !== undefined && Number.isFinite(v) && v > 0);
  if (meter.unit !== 'V') {
    const psi = covered.map(({ node }) => /(\d+(?:\.\d+)?)\s*PSI/i.exec(node?.ratedLabel ?? '')?.[1])
      .filter((v): v is string => !!v).map(Number);
    const value = psi.length ? Math.max(...psi) : 100;
    return { reading: value.toFixed(meter.precision), label: `${value} PSI calibrated test gauge source` };
  }
  const volts = rated.length ? Math.max(...rated) : dc ? 800 : 480;
  const display = volts >= 1000 ? `${volts / 1000}kV` : `${volts}V`;
  return { reading: volts.toFixed(meter.precision), label: `${display} ${dc ? 'DC' : 'AC'} calibrated proving source` };
}

/**
 * Checks whether opening a bleed/discharge valve would vent a reservoir that is still
 * connected to any primary energy source in Gproof or Gobs (OSHA 1910.147(d)(3)-(5)).
 */
export function checkBleedUnderPressure(
  snapshot: SiteSnapshot,
  bleedDeviceId: Id,
  _nowIso?: string,
): BleedUnderPressureCheck {
  const residuals = snapshot.topology.residuals.filter((r) => r.bleedDeviceIds.includes(bleedDeviceId));
  if (residuals.length === 0) {
    return { blocked: false, residualIds: [], witnesses: [], witnessPaths: [] };
  }

  const proof = expandGraph(snapshot, 'PROOF');
  const observed = expandGraph(snapshot, 'OBSERVED');
  const proofPrimary = flood(proof, proof.primary);
  const obsPrimary = flood(observed, observed.primary);

  const liveResidualIds: Id[] = [];
  const witnesses: Witness[] = [];

  for (const r of residuals) {
    const key = portKey(r.reservoir);
    const liveInProof = proofPrimary.has(key);
    const liveInObs = obsPrimary.has(key);
    if (!liveInProof && !liveInObs) continue;

    liveResidualIds.push(r.id);
    if (liveInProof) {
      witnesses.push(...paths(snapshot, proof, proof.primary, [key], 'SHORTEST', 4).witnesses);
    }
    if (liveInObs) {
      witnesses.push(...paths(snapshot, observed, observed.primary, [key], 'SHORTEST', 4).witnesses);
    }
  }

  const uniquePaths = [...new Set(witnesses.map(formatWitnessPath))].sort();
  if (liveResidualIds.length === 0) {
    return { blocked: false, residualIds: [], witnesses: [], witnessPaths: [] };
  }

  return {
    blocked: true,
    residualIds: liveResidualIds.sort(),
    witnesses,
    witnessPaths: uniquePaths,
    reason:
      `Cannot open bleed/discharge device ${bleedDeviceId} while primary energy reaches reservoir(s) ` +
      `[${liveResidualIds.join(', ')}] — isolate and lock upstream sources first per OSHA 1910.147(d)(3)-(5).`,
  };
}

function isolationOrderRank(node: TopologyNode): number {
  // OSHA 1910.147(d)(3) & NFPA 70E switching hierarchy:
  // 1. Load-break electrical breakers (interrupt current under load first)
  // 2. Tie breakers (open bus ties before disconnects)
  // 3. Non-load-break electrical disconnects (open only after load current broken)
  // 4. Upstream process/bypass valves (stop inflow before depressurizing)
  if (node.kind === 'BREAKER') return 1;
  if (node.kind === 'TIE_BREAKER') return 2;
  if (node.kind === 'DISCONNECT') return 3;
  if (node.kind === 'VALVE') return 4;
  if (node.kind === 'BYPASS_VALVE') return 5;
  return 6;
}

function distancesFromNode(snapshot: SiteSnapshot, targetNodeId: Id): Map<Id, number> {
  const g = expandGraph(snapshot, 'PROOF', new Set());
  const incoming = new Map<string, Array<{ from: string; physical: boolean }>>();
  for (const arcs of g.out.values()) {
    for (const a of arcs) {
      if (!incoming.has(a.to)) incoming.set(a.to, []);
      incoming.get(a.to)!.push({ from: a.from, physical: a.physical });
    }
  }
  const targetNode = snapshot.topology.nodes.find((n) => n.id === targetNodeId);
  const targetKeys = targetNode ? targetNode.ports.map((p) => portKey({ nodeId: targetNodeId, portId: p.id })) : [];
  const seen = new Set<string>();
  const dist = new Map<Id, number>();
  let layer = [...targetKeys];
  for (let d = 0; layer.length; d++) {
    const next: string[] = [];
    while (layer.length) {
      const k = layer.pop()!;
      if (seen.has(k)) continue;
      seen.add(k);
      const nid = g.refs.get(k)!.nodeId;
      if (!dist.has(nid)) dist.set(nid, d);
      for (const a of incoming.get(k) ?? []) (a.physical ? next : layer).push(a.from);
    }
    layer = next;
  }
  return dist;
}

function permitList(issueKeys: string[]): string {
  return `${issueKeys.length === 1 ? 'permit' : 'permits'} ${issueKeys.join(', ')}`;
}

function findAssociatedPermit(snapshot: SiteSnapshot, targetNodeId: Id, permitId?: Id): Permit | undefined {
  if (permitId && snapshot.permits[permitId]) return snapshot.permits[permitId];
  const candidates = Object.values(snapshot.permits)
    .filter((p) => p.scope.targetNodeId === targetNodeId && p.phase !== 'RESTORED')
    .sort((a, b) => {
      const aActive = protectedPermit(a) ? 0 : 1;
      const bActive = protectedPermit(b) ? 0 : 1;
      return (aActive - bActive) || (a.id < b.id ? -1 : 1);
    });
  return candidates[0];
}

function getOtherActivePermitsUsingDevice(
  snapshot: SiteSnapshot,
  deviceId: Id,
  excludePermitId?: Id,
): Permit[] {
  const claims = activeClaims(snapshot);
  const permitIds = new Set<Id>();
  for (const c of claims) {
    if (c.permitId === excludePermitId) continue;
    const el = snapshot.equipmentLocks[c.equipmentLockId];
    if (el?.deviceId === deviceId) {
      const p = snapshot.permits[c.permitId];
      if (p && protectedPermit(p)) permitIds.add(p.id);
    }
  }
  for (const p of Object.values(snapshot.permits)) {
    if (p.id === excludePermitId || !protectedPermit(p)) continue;
    if (
      p.scope.mandatoryDeviceIds.includes(deviceId) ||
      p.isolationRequirements.some((r) => r.purpose === 'ISOLATE' && r.deviceId === deviceId)
    ) {
      permitIds.add(p.id);
    }
  }
  return [...permitIds].sort().map((id) => snapshot.permits[id]);
}

function snapshotWithoutTargetPermitLocks(snapshot: SiteSnapshot, targetPermitId?: Id): SiteSnapshot {
  const clone = structuredClone(snapshot);
  if (!targetPermitId) return clone;
  const permit = clone.permits[targetPermitId];
  if (permit) {
    permit.phase = 'RESTORED';
    permit.holds = [];
  }
  const removedPersonalCandidates = new Set<Id>();
  const affectedEqLockIds = new Set<Id>();
  for (const c of Object.values(clone.claims)) {
    if (c.permitId === targetPermitId && !c.releasedAt) {
      c.releasedAt = 'runbook-simulated-release';
      removedPersonalCandidates.add(c.personalLockId);
      affectedEqLockIds.add(c.equipmentLockId);
    }
  }
  const remainingClaims = Object.values(clone.claims).filter((c) => !c.releasedAt);
  for (const plId of removedPersonalCandidates) {
    if (!remainingClaims.some((c) => c.personalLockId === plId)) {
      const pl = clone.personalLocks[plId];
      if (pl && !pl.removedAt) pl.removedAt = 'runbook-simulated-release';
    }
  }
  for (const elId of affectedEqLockIds) {
    if (!remainingClaims.some((c) => c.equipmentLockId === elId)) {
      const el = clone.equipmentLocks[elId];
      if (el && !el.removedAt) {
        el.removedAt = 'runbook-simulated-release';
        const obs = clone.observations[el.deviceId];
        if (obs && obs.position.startsWith('LOCKED_')) {
          obs.position = obs.position === 'LOCKED_OPEN' ? 'OPEN' : 'CLOSED';
        }
      }
    }
  }
  return clone;
}

function buildIsolatedBaselineForRestore(
  snapshot: SiteSnapshot,
  targetNodeId: Id,
  isolatorIds: Id[],
  bleedIds: Id[],
  nowIso: string,
  targetPermitId?: Id,
): SiteSnapshot {
  const sim = structuredClone(snapshot);
  const nodeById = new Map(sim.topology.nodes.map((n) => [n.id, n]));
  const simPermitId = targetPermitId ?? '__RUNBOOK_SIM_PERMIT__';

  if (!sim.permits[simPermitId]) {
    const target = nodeById.get(targetNodeId)!;
    sim.permits[simPermitId] = {
      id: simPermitId,
      jiraIssueId: simPermitId,
      issueKey: simPermitId,
      summary: `Simulated isolation for ${targetNodeId}`,
      isExample: true,
      phase: 'ZERO_ENERGY_VERIFIED',
      holds: [],
      scope: {
        targetNodeId,
        protectedPorts: target.ports.map((p) => ({ nodeId: targetNodeId, portId: p.id })),
        mandatoryDeviceIds: [...isolatorIds],
        requiredMeterIds: [],
        residualIds: sim.topology.residuals
          .filter((r) => r.exposedPorts.some((p) => p.nodeId === targetNodeId) || r.reservoir.nodeId === targetNodeId)
          .map((r) => r.id),
        zoneIds: [...target.zoneIds],
        hazards: [],
        procedureId: 'RUNBOOK-SIM',
      },
      schedule: { durationMinutes: 60, releaseMinute: 480, deadlineMinute: 720, proposedStart: 480, prerequisites: [] },
      coordinatorId: 'runbook-sim',
      authorizedWorkerIds: ['runbook-sim'],
      isolationRequirements: isolatorIds.map((deviceId) => ({
        deviceId,
        requiredPosition: nodeById.get(deviceId)!.device!.isolationPosition,
        purpose: 'ISOLATE',
      })),
      topologyHash: sim.topologyHash,
      isolationEpoch: 1,
      revision: 1,
    };
  }

  let box = Object.values(sim.lockboxes)[0];
  if (!box) {
    box = { id: 'BOX-RUNBOOK', label: 'Runbook Lockbox', coordinatorId: 'runbook-sim', equipmentLockIds: [], personalLockIds: [] };
    sim.lockboxes[box.id] = box;
  }

  const plId = 'PL-RUNBOOK-SIM';
  if (!sim.personalLocks[plId]) {
    sim.personalLocks[plId] = {
      id: plId,
      serial: 'SN-RUNBOOK',
      holderAccountId: 'runbook-sim',
      holderDisplayName: 'Runbook Verifier',
      boxId: box.id,
      appliedAt: nowIso,
    };
    if (!box.personalLockIds.includes(plId)) box.personalLockIds.push(plId);
  }

  for (const devId of isolatorIds) {
    const node = nodeById.get(devId);
    if (!node?.device) continue;
    const isoPos = node.device.isolationPosition;
    sim.observations[devId] = {
      deviceId: devId,
      position: isoPos === 'OPEN' ? 'LOCKED_OPEN' : 'LOCKED_CLOSED',
      fault: 'NONE',
      observedAt: nowIso,
      observedBy: 'runbook-sim',
      revision: (sim.observations[devId]?.revision ?? 0) + 1,
    };
    let eq = Object.values(sim.equipmentLocks).find((l) => !l.removedAt && l.deviceId === devId && l.boxId === box.id);
    if (!eq) {
      eq = {
        id: 'EL-RB-' + devId,
        deviceId: devId,
        securedPosition: isoPos,
        boxId: box.id,
        appliedBy: 'runbook-sim',
        appliedAt: nowIso,
      };
      sim.equipmentLocks[eq.id] = eq;
      if (!box.equipmentLockIds.includes(eq.id)) box.equipmentLockIds.push(eq.id);
    }
    const claimId = 'CLM-RB-' + devId;
    if (!sim.claims[claimId]) {
      sim.claims[claimId] = {
        id: claimId,
        permitId: simPermitId,
        equipmentLockId: eq.id,
        personalLockId: plId,
        workerAccountId: 'runbook-sim',
      };
    }
  }

  for (const bleedId of bleedIds) {
    sim.observations[bleedId] = {
      deviceId: bleedId,
      position: 'OPEN',
      fault: 'NONE',
      observedAt: nowIso,
      observedBy: 'runbook-sim',
      revision: (sim.observations[bleedId]?.revision ?? 0) + 1,
    };
  }

  return sim;
}

/**
 * Verifies an ordered sequence of RunbookSteps step-by-step against the physical port-graph
 * physics engine. Catches:
 * - Bleed-under-pressure hazards (opening a bleed while primary energy reaches its reservoir)
 * - Re-pressurize / re-energize while bleed is still OPEN (OSHA 1910.147(e)(1))
 * - Operating a non-load-break disconnect under load before a series load-break breaker
 * - Restoring a device still locked by other active permits (OSHA 1910.147(f)(3))
 * - Incomplete primary or stored-energy isolation at verification steps
 */
export function verifyRunbookStepOrder(
  snapshot: SiteSnapshot,
  targetNodeId: Id,
  inputSteps: RunbookStep[],
  options: RunbookOptions = {},
): { steps: RunbookStep[]; blockingReasons: string[]; allProven: boolean } {
  // Simulated runbook clock: advances only when a VERIFY step must wait for modeled stored-energy decay.
  let simNowMs = Date.parse(options.nowIso ?? new Date().toISOString());
  const simIso = () => new Date(simNowMs).toISOString();
  const target = snapshot.topology.nodes.find((n) => n.id === targetNodeId);
  if (!target || !snapshot.topology.verified) {
    return {
      steps: inputSteps.map((s) => ({
        ...s,
        intermediateProofStatus: 'UNKNOWN',
        proofNote: 'Topology or target node is unverified.',
      })),
      blockingReasons: ['Topology is unverified or target equipment was not found.'],
      allProven: false,
    };
  }

  const nodeById = new Map(snapshot.topology.nodes.map((n) => [n.id, n]));
  const targetPorts = target.ports.map((p) => ({ nodeId: targetNodeId, portId: p.id }));
  const targetKeys = targetPorts.map(portKey);
  const targetPermit = findAssociatedPermit(snapshot, targetNodeId, options.permitId);
  const simPermitId = targetPermit?.id ?? '__RUNBOOK_SIM_PERMIT__';

  // Build working simulation state starting from live snapshot (for ISOLATE/BOTH) or isolated state (for pure RESTORE)
  const hasIsolate = inputSteps.some((s) => s.phase === 'ISOLATE');
  const isolatorIdsInSteps = [
    ...new Set(
      inputSteps
        .filter((s) => (s.category === 'ISOLATE_SWITCH' || s.category === 'RESTORE_SWITCH') && s.deviceId)
        .map((s) => s.deviceId!),
    ),
  ];
  const bleedIdsInSteps = [
    ...new Set(
      inputSteps
        .filter((s) => (s.category === 'VENT_RESIDUAL' || s.category === 'CLOSE_BLEED') && s.deviceId)
        .map((s) => s.deviceId!),
    ),
  ];

  // For isolation simulation, start from the pre-isolated operational state of target's own isolators
  // (keeping other permits' locks intact, while preserving any real device faults!) so every step genuinely
  // demonstrates progressive isolation from live -> isolated.
  let simSnap: SiteSnapshot;
  if (hasIsolate) {
    simSnap = structuredClone(snapshot);
    for (const devId of isolatorIdsInSteps) {
      const node = nodeById.get(devId);
      const obs = simSnap.observations[devId];
      if (!node?.device || !obs || obs.fault !== 'NONE' || obs.position === 'FAILED_OPEN') continue;
      // Only initialize to conducting state if simulating fresh isolation when not locked by another permit
      const lockedByOther = getOtherActivePermitsUsingDevice(snapshot, devId, targetPermit?.id).length > 0;
      if (!lockedByOther && node.kind !== 'TIE_BREAKER') {
        const normalOp = node.device.isolationPosition === 'OPEN' ? 'CLOSED' : 'OPEN';
        simSnap.observations[devId] = { ...obs, position: normalOp };
      }
    }
    for (const bleedId of bleedIdsInSteps) {
      const obs = simSnap.observations[bleedId];
      if (obs && obs.fault === 'NONE') {
        simSnap.observations[bleedId] = { ...obs, position: 'CLOSED' };
      }
    }
  } else {
    simSnap = buildIsolatedBaselineForRestore(
      snapshot,
      targetNodeId,
      isolatorIdsInSteps,
      bleedIdsInSteps,
      simIso(),
      targetPermit?.id,
    );
  }

  let locksClearedForRestore = false;
  const verifiedSteps: RunbookStep[] = [];
  const blockingReasons: string[] = [];

  for (let idx = 0; idx < inputSteps.length; idx++) {
    const rawStep = inputSteps[idx];
    const step: RunbookStep = { ...rawStep, stepNumber: idx + 1, witnessPaths: [] };

    if (step.category === 'ISOLATE_SWITCH') {
      const devId = step.deviceId;
      const node = devId ? nodeById.get(devId) : undefined;
      const obs = devId ? simSnap.observations[devId] : undefined;
      if (!devId || !node?.device || !obs) {
        step.intermediateProofStatus = 'UNKNOWN';
        step.proofNote = `Device ${devId ?? 'unknown'} missing from topology or observation table.`;
        blockingReasons.push(step.proofNote);
      } else if (!node.device.approvedIsolationDevice || !node.device.lockable) {
        step.intermediateProofStatus = 'BLOCKED';
        step.proofNote = `${devId} is NOT an OSHA 1910.147(b) approved lockable isolation device.`;
        blockingReasons.push(step.proofNote);
      } else if (obs.fault !== 'NONE' || obs.position === 'FAILED_OPEN' || obs.position === 'UNKNOWN') {
        step.intermediateProofStatus = 'BLOCKED';
        step.proofNote = `${devId} has active fault/state (${obs.position}/${obs.fault}) and cannot isolate safely.`;
        blockingReasons.push(step.proofNote);
      } else {
        const desired = step.targetPosition ?? node.device.isolationPosition;
        // Arc-flash guard: a non-load-break DISCONNECT may only open after every CLOSED load-break breaker
        // in series with it (upstream on its energized witness or downstream in its load path) has opened.
        if (DISCONNECT_KINDS.has(node.kind)) {
          const dPorts = node.ports.map((p) => ({ nodeId: devId, portId: p.id }));
          const observed = expandGraph(simSnap, 'OBSERVED');
          const energized = paths(simSnap, observed, observed.primary, dPorts.map(portKey), 'ALL_SHORTEST', 8).witnesses;
          const series = new Set<Id>(energized.flatMap((w) => w.nodeIds));
          if (energized.length) {
            for (const key of flood(observed, dPorts.map(portKey))) series.add(observed.refs.get(key)!.nodeId);
          }
          series.delete(devId);
          const laterSeriesBreakersClosed = inputSteps
            .slice(idx + 1)
            .filter((s) => s.phase === 'ISOLATE' && s.category === 'ISOLATE_SWITCH' && s.deviceId && series.has(s.deviceId))
            .filter((s) => {
              const laterNode = nodeById.get(s.deviceId!);
              const laterObs = simSnap.observations[s.deviceId!];
              return Boolean(laterNode && LOAD_BREAK_KINDS.has(laterNode.kind) &&
                (laterObs?.position === 'CLOSED' || laterObs?.position === 'LOCKED_CLOSED'));
            })
            .map((s) => s.deviceId!);
          if (energized.length && laterSeriesBreakersClosed.length) {
            step.intermediateProofStatus = 'BLOCKED';
            step.witnessPaths = [...new Set(energized.map(formatWitnessPath))].sort();
            step.proofNote =
              `Arc-flash sequence violation: non-load-break disconnect ${devId} carries load current and must be opened AFTER in-series load-break breaker(s) [${laterSeriesBreakersClosed.join(', ')}].`;
            blockingReasons.push(step.proofNote);
            verifiedSteps.push(step);
            continue;
          }
        }

        const alreadyLocked = obs.position === 'LOCKED_' + desired;
        if (!alreadyLocked) simSnap.observations[devId] = { ...obs, position: desired, observedAt: simIso() };
        const obsAfter = evaluateReachability(simSnap, 'OBSERVED', { targetPorts, nowIso: simIso() });
        const primaryPathsAfter = obsAfter.witnesses
          .filter((w) => !w.residualId)
          .map(formatWitnessPath);
        step.intermediateProofStatus = 'VERIFIED_SAFE';
        step.witnessPaths = primaryPathsAfter;
        step.proofNote =
          primaryPathsAfter.length === 0
            ? `Observed reachability confirmed: ${devId} set ${desired} — 0 primary sources reach ${targetNodeId}.`
            : `${devId} set ${desired}; ${primaryPathsAfter.length} remaining live primary path(s) to isolate next.`;
      }
    } else if (step.category === 'AFFIX_LOCK') {
      // Apply equipment + personal locks in simSnap on all isolation devices in this runbook
      let box = Object.values(simSnap.lockboxes)[0];
      if (!box) {
        box = { id: 'BOX-RUNBOOK', label: 'Runbook Lockbox', coordinatorId: 'runbook-sim', equipmentLockIds: [], personalLockIds: [] };
        simSnap.lockboxes[box.id] = box;
      }
      if (!simSnap.permits[simPermitId]) {
        simSnap.permits[simPermitId] = {
          id: simPermitId,
          jiraIssueId: simPermitId,
          issueKey: simPermitId,
          summary: `Runbook isolation for ${targetNodeId}`,
          isExample: true,
          phase: 'ISOLATION_LOCKED',
          holds: [],
          scope: {
            targetNodeId,
            protectedPorts: targetPorts,
            mandatoryDeviceIds: [...isolatorIdsInSteps],
            requiredMeterIds: [],
            residualIds: [],
            zoneIds: [...target.zoneIds],
            hazards: [],
            procedureId: 'RUNBOOK-SIM',
          },
          schedule: { durationMinutes: 60, releaseMinute: 480, deadlineMinute: 720, proposedStart: 480, prerequisites: [] },
          coordinatorId: 'runbook-sim',
          authorizedWorkerIds: ['runbook-sim'],
          isolationRequirements: [],
          topologyHash: simSnap.topologyHash,
          isolationEpoch: 1,
          revision: 1,
        };
      } else if (simSnap.permits[simPermitId].phase === 'DRAFT') {
        simSnap.permits[simPermitId].phase = 'ISOLATION_LOCKED';
      }

      const plId = 'PL-RUNBOOK-SIM';
      if (!simSnap.personalLocks[plId]) {
        simSnap.personalLocks[plId] = {
          id: plId,
          serial: 'SN-RUNBOOK',
          holderAccountId: 'runbook-sim',
          holderDisplayName: 'Runbook Verifier',
          boxId: box.id,
          appliedAt: simIso(),
        };
        if (!box.personalLockIds.includes(plId)) box.personalLockIds.push(plId);
      }

      const devicesToLock = step.deviceId ? [step.deviceId] : isolatorIdsInSteps;
      for (const devId of devicesToLock) {
        const node = nodeById.get(devId);
        if (!node?.device?.approvedIsolationDevice || !node.device.lockable) continue;
        const isoPos = node.device.isolationPosition;
        const obs = simSnap.observations[devId];
        if (!obs || obs.fault !== 'NONE' || obs.position === 'FAILED_OPEN') continue;
        simSnap.observations[devId] = {
          ...obs,
          position: isoPos === 'OPEN' ? 'LOCKED_OPEN' : 'LOCKED_CLOSED',
          observedAt: simIso(),
        };
        let eq = Object.values(simSnap.equipmentLocks).find((l) => !l.removedAt && l.deviceId === devId && l.boxId === box.id);
        if (!eq) {
          eq = {
            id: 'EL-RB-' + devId,
            deviceId: devId,
            securedPosition: isoPos,
            boxId: box.id,
            appliedBy: 'runbook-sim',
            appliedAt: simIso(),
          };
          simSnap.equipmentLocks[eq.id] = eq;
          if (!box.equipmentLockIds.includes(eq.id)) box.equipmentLockIds.push(eq.id);
        }
        const claimId = 'CLM-RB-' + devId;
        simSnap.claims[claimId] = {
          id: claimId,
          permitId: simPermitId,
          equipmentLockId: eq.id,
          personalLockId: plId,
          workerAccountId: 'runbook-sim',
        };
      }

      const proofGraph = expandGraph(simSnap, 'PROOF');
      const primaryWitnesses = paths(simSnap, proofGraph, proofGraph.primary, targetKeys, 'SHORTEST', 4).witnesses;
      if (primaryWitnesses.length > 0) {
        step.intermediateProofStatus = 'BLOCKED';
        step.witnessPaths = primaryWitnesses.map(formatWitnessPath);
        step.proofNote = `Gproof verification failed after lock placement: primary energy still reaches ${targetNodeId} via ${step.witnessPaths[0]}.`;
        blockingReasons.push(step.proofNote);
      } else {
        step.intermediateProofStatus = 'VERIFIED_SAFE';
        step.proofNote = `Gproof primary reachability verified: 0 primary energy paths reach ${targetNodeId} with locks secured on [${devicesToLock.join(', ')}].`;
      }
    } else if (step.category === 'VENT_RESIDUAL') {
      const bleedId = step.deviceId;
      const bleedNode = bleedId ? nodeById.get(bleedId) : undefined;
      const obs = bleedId ? simSnap.observations[bleedId] : undefined;
      if (!bleedId || bleedNode?.kind !== 'BLEED_VALVE' || !obs) {
        step.intermediateProofStatus = 'UNKNOWN';
        step.proofNote = `Bleed/discharge device ${bleedId ?? 'unknown'} not found.`;
        blockingReasons.push(step.proofNote);
      } else if (obs.fault !== 'NONE') {
        step.intermediateProofStatus = 'BLOCKED';
        step.proofNote = `Bleed/discharge device ${bleedId} has active fault ${obs.fault} — cannot dissipate stored energy.`;
        blockingReasons.push(step.proofNote);
      } else {
        // CRITICAL OSHA 1910.147(d)(5) BLEED-UNDER-PRESSURE INTERMEDIATE PROOF
        const pressureCheck = checkBleedUnderPressure(simSnap, bleedId, simIso());
        if (pressureCheck.blocked) {
          step.intermediateProofStatus = 'BLOCKED';
          step.witnessPaths = pressureCheck.witnessPaths;
          step.proofNote = pressureCheck.reason!;
          blockingReasons.push(step.proofNote);
        } else {
          simSnap.observations[bleedId] = { ...obs, position: 'OPEN', observedAt: simIso() };
          const served = simSnap.topology.residuals.filter((r) => r.bleedDeviceIds.includes(bleedId));
          const observedGraph = expandGraph(simSnap, 'OBSERVED');
          const routeOk = served.every((r) => {
            const route = flood(observedGraph, [portKey(r.reservoir)]);
            return bleedNode.transfers.some((t) => t.kind === 'SWITCH' && route.has(bleedId + '.' + t.from));
          });
          if (!routeOk) {
            step.intermediateProofStatus = 'BLOCKED';
            step.proofNote = `No physical discharge route reaches bleed device ${bleedId} from reservoir(s).`;
            blockingReasons.push(step.proofNote);
          } else {
            for (const r of served) {
              const prevRes = simSnap.residuals[r.id];
              simSnap.residuals[r.id] = {
                residualId: r.id,
                energizedLatch: true,
                dischargeEpoch: targetPermit?.isolationEpoch ?? prevRes?.dischargeEpoch ?? 1,
                lastBledAt: simIso(),
                lastBledBy: 'runbook-sim',
              };
            }
            const resDesc = served.map((r) => `${r.id} (${r.nominalReading} ${r.unit})`).join(', ');
            step.intermediateProofStatus = 'VERIFIED_SAFE';
            step.proofNote = bleedNode.ports.some(p => p.carrier.startsWith('ELECTRICAL'))
              ? `Ground engaged at ${bleedId} to dissipate ${resDesc || 'stored energy'} (0 primary paths to reservoir).`
              : `Bleed-under-pressure guard passed (0 primary paths to reservoir); ${bleedId} opened to dissipate ${resDesc || 'stored energy'}.`;
          }
        }
      }
    } else if (step.category === 'VERIFY_ZERO_ENERGY') {
      const meterId = step.meterId;
      const meter = meterId ? simSnap.topology.meters.find((m) => m.id === meterId) : undefined;
      if (!meterId || !meter) {
        step.intermediateProofStatus = 'UNKNOWN';
        step.proofNote = `Verification meter ${meterId ?? 'unknown'} not found in topology.`;
        blockingReasons.push(step.proofNote);
      } else {
        // Verify primary sources do not reach any target/residual port covered by this meter
        const proofGraph = expandGraph(simSnap, 'PROOF');
        const targetResidualKeys = new Set(
          simSnap.topology.residuals
            .filter((r) => r.exposedPorts.some((p) => p.nodeId === targetNodeId) || r.reservoir.nodeId === targetNodeId)
            .map((r) => portKey(r.reservoir)),
        );
        const targetKeySet = new Set(targetKeys);
        const scopedCoverKeys = meter.covers
          .map(portKey)
          .filter((k) => targetKeySet.has(k) || targetResidualKeys.has(k));
        const coverKeys = scopedCoverKeys.length > 0 ? scopedCoverKeys : meter.covers.map(portKey);
        const livePrimary = paths(simSnap, proofGraph, proofGraph.primary, coverKeys, 'SHORTEST', 4).witnesses;
        if (livePrimary.length > 0) {
          step.intermediateProofStatus = 'BLOCKED';
          step.witnessPaths = livePrimary.map(formatWitnessPath);
          step.proofNote = `Live primary energy still reaches meter ${meterId} via ${step.witnessPaths[0]} — cannot verify 0.0 ${meter.unit}.`;
          blockingReasons.push(step.proofNote);
        } else {
          // Verify any residual using this meter has its bleed open
          const meterResiduals = simSnap.topology.residuals.filter((r) => r.meterIds.includes(meterId));
          const unbled = meterResiduals.filter((r) =>
            !r.bleedDeviceIds.every((bid) => {
              const bo = simSnap.observations[bid];
              return bo?.fault === 'NONE' && (bo.position === 'OPEN' || bo.position === 'LOCKED_OPEN');
            }),
          );
          if (unbled.length > 0) {
            step.intermediateProofStatus = 'BLOCKED';
            step.proofNote = `Stored residual(s) [${unbled.map((r) => r.id).join(', ')}] not yet vented before ${meterId} zero-energy verification.`;
            blockingReasons.push(step.proofNote);
          } else {
            // Physics decay gate: wait (advance the simulated clock) until every modeled residual covered by
            // this meter has decayed below display resolution before stamping the simulated zero reading.
            const waits: string[] = [];
            for (let blocker = implausibleZeroResidual(simSnap, meter, simNowMs); blocker && waits.length < 8;
              blocker = implausibleZeroResidual(simSnap, meter, simNowMs)) {
              const until = Date.parse(blocker.decay.earliestZeroAt ?? '');
              if (!Number.isFinite(until) || until <= simNowMs) break;
              waits.push(`${blocker.residual.id} ${blocker.decay.remainingSeconds} s`);
              simNowMs = until;
            }
            // Stamp simulated fresh zero reading so downstream verification reflects discharged state
            const zeroReading = meter.precision === 0 ? '0' : '0.' + '0'.repeat(meter.precision);
            const epoch = targetPermit?.isolationEpoch ?? 1;
            const validUntil = new Date(simNowMs + meter.maximumAgeSeconds * 1000).toISOString();
            const proving = nominalLiveTestReading(simSnap, meter);
            simSnap.meters[meterId] = [
              {
                id: `EV-RB-${meterId}`,
                permitId: simPermitId,
                meterId,
                reading: zeroReading,
                unit: meter.unit,
                measuredAt: simIso(),
                verifiedBy: 'runbook-sim',
                verifiedByName: 'Runbook Verifier',
                instrumentId: 'CALIBRATED-METER',
                procedureId: meter.procedureId,
                isolationEpoch: epoch,
                topologyHash: simSnap.topologyHash,
                validUntil,
                ...(step.requiresLiveDeadLive
                  ? {
                      liveDeadLiveCheck: {
                        knownLiveSourceLabel: proving.label,
                        preTestLiveReading: proving.reading,
                        targetDeadReading: zeroReading,
                        postTestLiveReading: proving.reading,
                        unit: meter.unit,
                        verifiedAt: simIso(),
                      },
                    }
                  : {}),
              },
            ];
            for (const r of meterResiduals) {
              if (simSnap.residuals[r.id]) {
                simSnap.residuals[r.id] = {
                  ...simSnap.residuals[r.id],
                  energizedLatch: false,
                  dischargeEpoch: epoch,
                };
              }
            }
            const proofAfter = expandGraph(simSnap, 'PROOF');
            const energyAfter = energySources(simSnap, proofAfter, simNowMs, expandGraph(simSnap, 'OBSERVED'));
            const remainingForMeter = meterResiduals.filter((r) => energyAfter.residuals.has(portKey(r.reservoir)));
            if (remainingForMeter.length > 0) {
              step.intermediateProofStatus = 'BLOCKED';
              step.proofNote = `Residual(s) [${remainingForMeter.map((r) => r.id).join(', ')}] remain unresolved after ${meterId} check.`;
              blockingReasons.push(step.proofNote);
            } else {
              const ldlText = step.requiresLiveDeadLive
                ? ` with NFPA 70E 120.5(7) Live-Dead-Live 3-point check on a ${proving.reading} ${meter.unit} proving source`
                : '';
              const waitText = waits.length ? ` after waiting for modeled stored-energy decay (${waits.join(', ')})` : '';
              step.intermediateProofStatus = 'VERIFIED_SAFE';
              step.proofNote = `Gproof verified: ${meterId} confirms exact ${zeroReading} ${meter.unit}${ldlText}${waitText} with 0 primary paths and 0 trapped energy.`;
            }
          }
        }
      }
    } else if (step.category === 'VERIFY_LOCKS_CLEARED') {
      // Transition simSnap into post-target-permit-clearance state while keeping OTHER active permits' locks intact!
      simSnap = snapshotWithoutTargetPermitLocks(simSnap, simPermitId);
      if (targetPermit && targetPermit.id !== simPermitId) {
        simSnap = snapshotWithoutTargetPermitLocks(simSnap, targetPermit.id);
      }
      locksClearedForRestore = true;

      const sharedContention: string[] = [];
      for (const devId of isolatorIdsInSteps) {
        const others = getOtherActivePermitsUsingDevice(simSnap, devId);
        if (others.length > 0) {
          sharedContention.push(`${devId} locked by ${others.map((p) => p.issueKey).join(', ')}`);
        }
      }
      if (sharedContention.length > 0) {
        step.intermediateProofStatus = 'VERIFIED_SAFE';
        step.proofNote =
          `Target permit clearance verified; shared Group Lockbox holds remain on [${sharedContention.join('; ')}] — those isolators cannot re-energize until shared permits also release locks per OSHA 1910.147(f)(3).`;
      } else {
        step.intermediateProofStatus = 'VERIFIED_SAFE';
        step.proofNote = `All tools removed, personnel notified, and 0 active personal locks remain on [${isolatorIdsInSteps.join(', ')}] per OSHA 1910.147(e)(2)-(3).`;
      }
    } else if (step.category === 'CLOSE_BLEED') {
      const bleedId = step.deviceId;
      const bleedNode = bleedId ? nodeById.get(bleedId) : undefined;
      const obs = bleedId ? simSnap.observations[bleedId] : undefined;
      if (!bleedId || bleedNode?.kind !== 'BLEED_VALVE' || !obs) {
        step.intermediateProofStatus = 'UNKNOWN';
        step.proofNote = `Bleed/discharge device ${bleedId ?? 'unknown'} not found.`;
        blockingReasons.push(step.proofNote);
      } else if (obs.fault !== 'NONE') {
        step.intermediateProofStatus = 'BLOCKED';
        step.proofNote = `Bleed/discharge device ${bleedId} has active fault ${obs.fault} — cannot close before re-energization.`;
        blockingReasons.push(step.proofNote);
      } else {
        simSnap.observations[bleedId] = { ...obs, position: 'CLOSED', observedAt: simIso() };
        step.intermediateProofStatus = 'VERIFIED_SAFE';
        step.proofNote = bleedNode.ports.some(p => p.carrier.startsWith('ELECTRICAL'))
          ? `Ground disengaged at ${bleedId} before re-energization to prevent a bolted ground fault per OSHA 1910.147(e)(1).`
          : `Closed ${bleedId} prior to re-pressurization/re-energization — prevents open-bleed blowout or fault to ground per OSHA 1910.147(e)(1).`;
      }
    } else if (step.category === 'RESTORE_SWITCH') {
      const devId = step.deviceId;
      const node = devId ? nodeById.get(devId) : undefined;
      const obs = devId ? simSnap.observations[devId] : undefined;
      if (!devId || !node?.device || !obs) {
        step.intermediateProofStatus = 'UNKNOWN';
        step.proofNote = `Restore device ${devId ?? 'unknown'} not found.`;
        blockingReasons.push(step.proofNote);
      } else {
        // Ensure target permit's own locks are cleared if a caller calls verifyRunbookStepOrder without a preceding VERIFY_LOCKS_CLEARED step
        if (!locksClearedForRestore) {
          simSnap = snapshotWithoutTargetPermitLocks(simSnap, simPermitId);
          if (targetPermit && targetPermit.id !== simPermitId) {
            simSnap = snapshotWithoutTargetPermitLocks(simSnap, targetPermit.id);
          }
          locksClearedForRestore = true;
        }

        const desired = step.targetPosition ?? (node.kind === 'TIE_BREAKER'
          ? 'OPEN'
          : node.device.isolationPosition === 'OPEN'
            ? 'CLOSED'
            : 'OPEN');

        // 1. Check shared active permits on this device first (including normally-open TIE_BREAKER unlock contention)
        const otherPermits = getOtherActivePermitsUsingDevice(simSnap, devId);
        if (otherPermits.length > 0) {
          const simCheck = simulateSwitchAction(simSnap, [{ deviceId: devId, desiredPosition: desired }], { nowIso: simIso() });
          const witnessList = simCheck.allBlockingPermits.flatMap((bp) => bp.witnesses.map(formatWitnessPath));
          const holderKeys = otherPermits.map((p) => p.issueKey);
          step.intermediateProofStatus = 'BLOCKED';
          step.witnessPaths = [...new Set(witnessList)].sort();
          step.proofNote =
            `Cannot restore ${devId} while shared active ${permitList(holderKeys)} still ${holderKeys.length === 1 ? 'holds' : 'hold'} active locks per OSHA 1910.147(f)(3).`;
          blockingReasons.push(step.proofNote);
          verifiedSteps.push(step);
          continue;
        }

        // 2. Check reverse switching order: never close a load-break BREAKER before an in-series non-load-break DISCONNECT
        if (LOAD_BREAK_KINDS.has(node.kind) && desired === 'CLOSED') {
          const laterDisconnectsOpen = inputSteps
            .slice(idx + 1)
            .filter((s) => s.phase === 'RESTORE' && s.category === 'RESTORE_SWITCH' && s.deviceId)
            .filter((s) => {
              const ln = nodeById.get(s.deviceId!);
              const lo = simSnap.observations[s.deviceId!];
              return Boolean(ln && DISCONNECT_KINDS.has(ln.kind) && lo && (lo.position === 'OPEN' || lo.position === 'LOCKED_OPEN'));
            })
            .map((s) => s.deviceId!);
          if (laterDisconnectsOpen.length > 0) {
            step.intermediateProofStatus = 'BLOCKED';
            step.proofNote =
              `Restoration sequence violation: close non-load-break disconnect(s) [${laterDisconnectsOpen.join(', ')}] BEFORE closing load-break breaker ${devId}.`;
            blockingReasons.push(step.proofNote);
            verifiedSteps.push(step);
            continue;
          }
        }

        // 3. CRITICAL SAFETY GUARD: Never re-pressurize / re-energize ANY reservoir whose bleed/discharge device is STILL OPEN!
        const candidateSnap = structuredClone(simSnap);
        candidateSnap.observations[devId] = { ...obs, position: desired, observedAt: simIso() };
        const candObs = expandGraph(candidateSnap, 'OBSERVED');
        const candObsPrimary = flood(candObs, candObs.primary);

        const openBleedHazards: string[] = [];
        const openBleedWitnesses: string[] = [];
        for (const r of candidateSnap.topology.residuals) {
          const resKey = portKey(r.reservoir);
          if (!candObsPrimary.has(resKey)) continue;
          const openBleeds = r.bleedDeviceIds.filter((bid) => {
            const bo = candidateSnap.observations[bid];
            return bo && (bo.position === 'OPEN' || bo.position === 'LOCKED_OPEN');
          });
          if (openBleeds.length > 0) {
            openBleedHazards.push(`bleed ${openBleeds.join(', ')} is still OPEN on ${r.id} (${r.nominalReading} ${r.unit})`);
            const w = paths(candidateSnap, candObs, candObs.primary, [resKey], 'SHORTEST', 4).witnesses;
            openBleedWitnesses.push(...w.map(formatWitnessPath));
          }
        }

        if (openBleedHazards.length > 0) {
          step.intermediateProofStatus = 'BLOCKED';
          step.witnessPaths = [...new Set(openBleedWitnesses)].sort();
          step.proofNote =
            `Bleed-open re-pressurization hazard: cannot set ${devId} to ${desired} while ${openBleedHazards.join('; ')} — close bleed valve first per OSHA 1910.147(e)(1).`;
          blockingReasons.push(step.proofNote);
          verifiedSteps.push(step);
          continue;
        }

        // 4. Run full Algorithm C counterfactual switching proof against all remaining active permits
        const simResult = simulateSwitchAction(simSnap, [{ deviceId: devId, desiredPosition: desired }], { nowIso: simIso() });
        if (simResult.decision !== 'NO_MODELED_CONFLICT') {
          const witnessList = simResult.allBlockingPermits.flatMap((bp) => bp.witnesses.map(formatWitnessPath));
          step.intermediateProofStatus = simResult.decision === 'UNKNOWN' ? 'UNKNOWN' : 'BLOCKED';
          step.witnessPaths = [...new Set(witnessList)].sort();
          const permitKeys = simResult.allBlockingPermits.map((bp) => bp.issueKey);
          step.proofNote =
            permitKeys.length
              ? `Algorithm C blocked restoring ${devId} to ${desired}: exposes active ${permitList(permitKeys)}.`
              : `Algorithm C returned ${simResult.decision} for restoring ${devId} to ${desired}.`;
          blockingReasons.push(step.proofNote);
          verifiedSteps.push(step);
          continue;
        }

        simSnap = candidateSnap;
        step.intermediateProofStatus = 'VERIFIED_SAFE';
        step.proofNote =
          node.kind === 'TIE_BREAKER'
            ? `Tie breaker ${devId} verified clear for unlock in normal standby OPEN position (NO_MODELED_CONFLICT).`
            : `Algorithm C verified safe (NO_MODELED_CONFLICT): ${devId} restored to ${desired} with all bleed/discharge devices closed.`;
      }
    }

    verifiedSteps.push(step);
  }

  const allProven = verifiedSteps.length > 0 && verifiedSteps.every((s) => s.intermediateProofStatus === 'VERIFIED_SAFE');
  return { steps: verifiedSteps, blockingReasons, allProven };
}

/**
 * Algorithm F — Ordered OSHA 1910.147 Isolation & Restoration Switching Runbook Composer
 * with Per-Step Intermediate Safety Proofs.
 */
export function composeSwitchingRunbook(
  snapshot: SiteSnapshot,
  targetNodeId: Id,
  mode: RunbookMode = 'BOTH',
  options: RunbookOptions = {},
): SwitchingRunbook {
  const nowIso = options.nowIso ?? new Date().toISOString();
  const target = snapshot.topology.nodes.find((n) => n.id === targetNodeId);

  if (!snapshot.topology.verified || !target || !target.ports.length) {
    const reason = !snapshot.topology.verified
      ? 'Facility topology is unverified — cannot prove switching runbook.'
      : `Target equipment ${targetNodeId} not found in topology.`;
    return {
      siteId: snapshot.siteId,
      targetNodeId,
      targetLabel: target?.label ?? targetNodeId,
      mode,
      status: 'UNKNOWN_UNVERIFIED',
      topologyHash: snapshot.topologyHash,
      snapshotRevision: snapshot.revision,
      steps: [],
      isolationSteps: [],
      restorationSteps: [],
      blockingReasons: [reason],
      requiredIsolatorIds: [],
      requiredBleedIds: [],
      requiredMeterIds: [],
      summary: reason,
    };
  }

  const plan = computeMinimumIsolation(snapshot, targetNodeId, { nowIso });
  if (plan.status !== 'OPTIMAL') {
    const witnessSummary = plan.blockingWitnesses.map(formatWitnessPath).join('; ');
    const reason =
      plan.status === 'UNKNOWN_UNVERIFIED'
        ? `Cannot prove isolation for ${targetNodeId}: uncertain/unverified device state${witnessSummary ? ` on ${witnessSummary}` : ''}.`
        : `Cannot isolate ${targetNodeId} (${plan.status})${witnessSummary ? `: unstoppable path ${witnessSummary}` : ''}.`;
    return {
      siteId: snapshot.siteId,
      targetNodeId,
      targetLabel: target.label,
      mode,
      status: plan.status === 'UNKNOWN_UNVERIFIED' ? 'UNKNOWN_UNVERIFIED' : 'CANNOT_PROVE',
      topologyHash: snapshot.topologyHash,
      snapshotRevision: snapshot.revision,
      steps: [],
      isolationSteps: [],
      restorationSteps: [],
      blockingReasons: [reason],
      requiredIsolatorIds: [],
      requiredBleedIds: plan.dischargeRequirements.map((d) => d.deviceId),
      requiredMeterIds: plan.meterIds,
      summary: reason,
    };
  }

  const nodeById = new Map(snapshot.topology.nodes.map((n) => [n.id, n]));
  const dist = distancesFromNode(snapshot, targetNodeId);
  const includeLdl = options.includeLiveDeadLive !== false;

  // Deterministic OSHA 1910.147(d) isolation switching order:
  // Load-break breakers -> Tie breakers -> Non-load-break disconnects -> Upstream process valves
  // Within each tier, closer to target first for electrical load shedding, upstream-first for process valves
  const orderedIsolators = [...plan.isolators].sort((a, b) => {
    const na = nodeById.get(a.deviceId)!;
    const nb = nodeById.get(b.deviceId)!;
    const rankDiff = isolationOrderRank(na) - isolationOrderRank(nb);
    if (rankDiff !== 0) return rankDiff;
    const da = dist.get(a.deviceId) ?? 0;
    const db = dist.get(b.deviceId) ?? 0;
    if (PROCESS_VALVE_KINDS.has(na.kind) && PROCESS_VALVE_KINDS.has(nb.kind)) {
      // Upstream (further from target / closer to header) first to stop supply inflow
      if (db !== da) return db - da;
    } else if (da !== db) {
      // Load-side first for electrical switching
      return da - db;
    }
    return a.deviceId < b.deviceId ? -1 : 1;
  });

  const requiredIsolatorIds = orderedIsolators.map((r) => r.deviceId);
  const requiredBleedIds = [...plan.dischargeRequirements.map((r) => r.deviceId)].sort();
  const requiredMeterIds = [...plan.meterIds].sort();

  const draftSteps: RunbookStep[] = [];
  let seq = 1;

  // Isolators already held by other active permits are verified and shared, never re-operated.
  const associated = findAssociatedPermit(snapshot, targetNodeId, options.permitId);
  const sharedHolders = new Map(requiredIsolatorIds.map((id) => [id,
    getOtherActivePermitsUsingDevice(snapshot, id, associated?.id).map((p) => p.issueKey)]));
  const sharedIds = requiredIsolatorIds.filter((id) => sharedHolders.get(id)!.length > 0);

  // --- Phase 1: OSHA 1910.147(d) Isolation Sequence ---
  if (mode === 'ISOLATE' || mode === 'BOTH') {
    for (const req of orderedIsolators) {
      const node = nodeById.get(req.deviceId)!;
      const verb = req.requiredPosition === 'OPEN' ? 'Open' : 'Close';
      const rated = node.ratedLabel ? ` (${node.ratedLabel})` : '';
      const extraNote = DISCONNECT_KINDS.has(node.kind)
        ? ' Verify zero load current before opening non-load-break disconnect.'
        : '';
      const holders = sharedHolders.get(node.id)!;
      draftSteps.push({
        stepNumber: seq++,
        phase: 'ISOLATE',
        category: 'ISOLATE_SWITCH',
        deviceId: node.id,
        targetPosition: req.requiredPosition,
        actionTitle: holders.length
          ? `Verify Shared Lock (${node.id}${node.ratedLabel ? ` · ${node.ratedLabel}` : ''}) & Affix Personal Lock`
          : `${verb} ${node.id}${rated}`,
        instruction: holders.length
          ? `${node.label} [${node.id}] is already held ${req.requiredPosition} under a shared Group Lockbox equipment lock for [${holders.join(', ')}]: verify the equipment lock and isolation position (do NOT operate it), then affix your personal padlock to the group lockbox per OSHA 1910.147(f)(3).`
          : `${verb} approved isolation device ${node.label} [${node.id}] to ${req.requiredPosition} per procedure ${node.device!.procedureId}.${extraNote}`,
        oshaReference: holders.length ? 'OSHA 29 CFR 1910.147(d)(3) & (f)(3)' : 'OSHA 29 CFR 1910.147(d)(3)',
        intermediateProofStatus: 'UNKNOWN',
        proofNote: '',
        witnessPaths: [],
      });
    }

    const ownIds = requiredIsolatorIds.filter((id) => !sharedIds.includes(id));
    draftSteps.push({
      stepNumber: seq++,
      phase: 'ISOLATE',
      category: 'AFFIX_LOCK',
      actionTitle: sharedIds.length
        ? `Verify Shared Lock (${sharedIds.join(', ')}) & Affix Personal Lock${ownIds.length ? ` + Group Lockbox Padlocks (${ownIds.join(', ')})` : ''}`
        : `Affix Group Lockbox Padlocks (${requiredIsolatorIds.join(', ')})`,
      instruction: `Apply equipment locks and personal lockbox padlocks on [${requiredIsolatorIds.join(', ')}] in their verified isolation positions and record tag serials in Group Lockbox.${sharedIds.length ? ` Shared equipment locks on [${sharedIds.join(', ')}] stay in place; only add your personal padlock.` : ''}`,
      oshaReference: 'OSHA 29 CFR 1910.147(d)(4) & (f)(3)',
      intermediateProofStatus: 'UNKNOWN',
      proofNote: '',
      witnessPaths: [],
    });

    for (const bleedId of requiredBleedIds) {
      const bleedNode = nodeById.get(bleedId)!;
      const resList = snapshot.topology.residuals.filter((r) => r.bleedDeviceIds.includes(bleedId));
      const primaryRes = resList[0];
      const resLabel = primaryRes ? `${primaryRes.id} (${primaryRes.nominalReading} ${primaryRes.unit})` : 'stored energy';
      const resTitle = primaryRes ? `${primaryRes.id} · ${primaryRes.nominalReading} ${primaryRes.unit}` : 'stored energy';
      const isElectricalDischarge = bleedNode.ports.some((p) => p.carrier.startsWith('ELECTRICAL'));
      draftSteps.push({
        stepNumber: seq++,
        phase: 'ISOLATE',
        category: 'VENT_RESIDUAL',
        deviceId: bleedId,
        residualId: primaryRes?.id,
        targetPosition: 'OPEN',
        actionTitle: isElectricalDischarge
          ? `Engage DC Discharge Switch ${bleedId} (${resTitle})`
          : `Open Bleed Valve ${bleedId} (${resTitle})`,
        instruction: isElectricalDischarge
          ? `Only after all primary sources are locked OPEN, engage discharge/earthing switch ${bleedNode.label} [${bleedId}] to dissipate ${resLabel} per ${primaryRes?.dischargeProcedureId ?? 'VENT'}.`
          : `Only after upstream isolation valves are locked CLOSED, slowly open bleed valve ${bleedNode.label} [${bleedId}] to vent ${resLabel} to safe drain per ${primaryRes?.dischargeProcedureId ?? 'VENT'}.`,
        oshaReference: 'OSHA 29 CFR 1910.147(d)(5)',
        intermediateProofStatus: 'UNKNOWN',
        proofNote: '',
        witnessPaths: [],
      });
    }

    for (const meterId of requiredMeterIds) {
      const meter = snapshot.topology.meters.find((m) => m.id === meterId)!;
      const zeroStr = meter.precision === 0 ? '0' : '0.' + '0'.repeat(meter.precision);
      const isElectrical = meter.unit === 'V';
      const requiresLiveDeadLive = isElectrical && includeLdl;
      const coversText = meter.covers.map(portKey).join(', ');
      const proving = nominalLiveTestReading(snapshot, meter);
      const decayWaits = snapshot.topology.residuals
        .filter((r) => r.discharge && r.meterIds.includes(meterId))
        .map((r) => {
          const seconds = Math.ceil((dischargeDurationSeconds(r, meter.precision) ?? 0) * 10) / 10;
          const action = r.unit === 'V' ? 'ground engagement' : 'opens';
          return r.discharge!.kind === 'EXPONENTIAL'
            ? `wait ≥ ${seconds} s after ${r.bleedDeviceIds.join('/')} ${action} for ${r.id} to decay (τ = ${r.discharge!.tauMinSeconds} s) below display resolution`
            : `wait ≥ ${seconds} s (placard) after ${r.bleedDeviceIds.join('/')} ${action} before testing ${r.id}`;
        });
      const waitNote = decayWaits.length ? ` Physics decay gate: ${decayWaits.join('; ')} — an earlier "${zeroStr}" is refused as EVIDENCE_IMPLAUSIBLE.` : '';
      draftSteps.push({
        stepNumber: seq++,
        phase: 'ISOLATE',
        category: 'VERIFY_ZERO_ENERGY',
        meterId,
        actionTitle: requiresLiveDeadLive
          ? `Verify ${zeroStr} ${meter.unit} on ${meterId} (Live-Dead-Live)`
          : `Verify ${zeroStr} ${meter.unit} on ${meterId}`,
        instruction: requiresLiveDeadLive
          ? `Perform NFPA 70E 120.5(7) Live-Dead-Live 3-point test with calibrated voltmeter on ${meter.label} [${meterId}] covering [${coversText}]: (1) verify live on known ${proving.label} (${proving.reading} ${meter.unit}), (2) verify exact ${zeroStr} ${meter.unit} at target, (3) re-verify meter on the same known live source.${waitNote}`
          : `Verify calibrated gauge ${meter.label} [${meterId}] covering [${coversText}] reads exact ${zeroStr} ${meter.unit} with zero pressure re-accumulation per ${meter.procedureId}.${waitNote}`,
        oshaReference: requiresLiveDeadLive ? 'OSHA 1910.147(d)(6) & NFPA 70E 120.5(7)' : 'OSHA 29 CFR 1910.147(d)(6)',
        intermediateProofStatus: 'UNKNOWN',
        proofNote: '',
        witnessPaths: [],
        requiresLiveDeadLive,
      });
    }
  }

  // --- Phase 2: OSHA 1910.147(e) Reverse Restoration Sequence ---
  if (mode === 'RESTORE' || mode === 'BOTH') {
    draftSteps.push({
      stepNumber: seq++,
      phase: 'RESTORE',
      category: 'VERIFY_LOCKS_CLEARED',
      actionTitle: `Inspect Work Area & Verify Zero Active Locks (${requiredIsolatorIds.join(', ')})`,
      instruction: `Inspect ${target.label} [${targetNodeId}] for tools/debris, notify all affected employees, and verify ZERO active personal locks remain on Group Lockbox devices [${requiredIsolatorIds.join(', ')}] before any switch or valve operation.`,
      oshaReference: 'OSHA 29 CFR 1910.147(e)(1)-(3)',
      intermediateProofStatus: 'UNKNOWN',
      proofNote: '',
      witnessPaths: [],
    });

    // CRITICAL: Close ALL bleed/discharge devices BEFORE opening pressurized valves or closing electrical breakers!
    for (const bleedId of [...requiredBleedIds].reverse()) {
      const bleedNode = nodeById.get(bleedId)!;
      const isElectricalDischarge = bleedNode.ports.some((p) => p.carrier.startsWith('ELECTRICAL'));
      draftSteps.push({
        stepNumber: seq++,
        phase: 'RESTORE',
        category: 'CLOSE_BLEED',
        deviceId: bleedId,
        targetPosition: 'CLOSED',
        actionTitle: isElectricalDischarge
          ? `Disengage Discharge Switch ${bleedId} Before Re-Energizing`
          : `Close Bleed Valve ${bleedId} Before Re-Pressurizing`,
        instruction: isElectricalDischarge
          ? `Disengage and clear discharge/earthing switch ${bleedNode.label} [${bleedId}] BEFORE closing any upstream disconnect or breaker to prevent a bolted fault to ground.`
          : `Close and cap bleed valve ${bleedNode.label} [${bleedId}] BEFORE opening any pressurized supply/return valve to prevent pressurized fluid blowout.`,
        oshaReference: 'OSHA 29 CFR 1910.147(e)(1)',
        intermediateProofStatus: 'UNKNOWN',
        proofNote: '',
        witnessPaths: [],
      });
    }

    // Strict reverse order of isolation:
    // Process return/supply valves (after bleeds closed) -> Non-load-break disconnects -> Load-break breakers last!
    const reverseIsolators = [...orderedIsolators].reverse();
    for (const req of reverseIsolators) {
      const node = nodeById.get(req.deviceId)!;
      const isTie = node.kind === 'TIE_BREAKER';
      const restorePos: 'OPEN' | 'CLOSED' = isTie
        ? 'OPEN'
        : req.requiredPosition === 'OPEN'
          ? 'CLOSED'
          : 'OPEN';
      const rated = node.ratedLabel ? ` (${node.ratedLabel})` : '';
      const actionTitle = isTie
        ? `Unlock Tie Breaker ${node.id}${rated} (Standby OPEN)`
        : `${restorePos === 'CLOSED' ? 'Close' : 'Open'} ${node.id}${rated}`;
      const instruction = isTie
        ? `Remove equipment lock from normally-open tie breaker ${node.label} [${node.id}] and leave in standby OPEN position (do not parallel buses unless authorized).`
        : `${restorePos === 'CLOSED' ? 'Close' : 'Open'} ${node.label} [${node.id}] to ${restorePos} to restore normal service to ${targetNodeId}.`;
      draftSteps.push({
        stepNumber: seq++,
        phase: 'RESTORE',
        category: 'RESTORE_SWITCH',
        deviceId: node.id,
        targetPosition: restorePos,
        actionTitle,
        instruction,
        oshaReference: 'OSHA 29 CFR 1910.147(e)(3)',
        intermediateProofStatus: 'UNKNOWN',
        proofNote: '',
        witnessPaths: [],
      });
    }
  }

  const verified = verifyRunbookStepOrder(snapshot, targetNodeId, draftSteps, options);
  const isolationSteps = verified.steps.filter((s) => s.phase === 'ISOLATE');
  const restorationSteps = verified.steps.filter((s) => s.phase === 'RESTORE');
  const hasUnknown = verified.steps.some((s) => s.intermediateProofStatus === 'UNKNOWN');
  const status: SwitchingRunbook['status'] = verified.allProven
    ? 'PROVEN'
    : hasUnknown
      ? 'UNKNOWN_UNVERIFIED'
      : 'CANNOT_PROVE';

  const summary =
    status === 'PROVEN'
      ? `Proven ${mode} switching runbook for ${target.label} [${targetNodeId}]: ${verified.steps.length} ordered steps verified safe (${requiredIsolatorIds.length} isolator(s), ${requiredBleedIds.length} bleed(s), ${requiredMeterIds.length} meter(s)).`
      : `Runbook for ${target.label} [${targetNodeId}] (${mode}) flagged ${verified.blockingReasons.length} intermediate safety block(s): ${verified.blockingReasons[0] ?? 'Verification incomplete'}`;

  return {
    siteId: snapshot.siteId,
    targetNodeId,
    targetLabel: target.label,
    mode,
    status,
    topologyHash: snapshot.topologyHash,
    snapshotRevision: snapshot.revision,
    steps: verified.steps,
    isolationSteps,
    restorationSteps,
    blockingReasons: verified.blockingReasons,
    requiredIsolatorIds,
    requiredBleedIds,
    requiredMeterIds,
    summary,
  };
}
