import { activeClaims, protectedPermit, requiredDevices } from './lockbox';
import { evaluatePermit } from './permit';
import { energySources, flood, paths } from './reachability';
import { evaluateAndRepairSimops } from './simops';
import { eligible, expandGraph, portKey, secured, type PortGraph } from './topology';
import type {
  BleedBlowoutHazard, BlockingPermit, Id, SafeRestorationSequence, ServiceGoal, SimulationResult, SiteSnapshot, SwitchAction,
} from './types';

/**
 * Permit-independent physics guard: primary energy (observed graph, after switching) reaching an OPEN /
 * LOCKED_OPEN bleed valve — directly or through a residual reservoir it vents — means a pressurized
 * blowout (fluid carriers) or a bolted fault into an engaged earthing / discharge switch (electrical).
 */
export function detectBleedBlowoutHazards(site: SiteSnapshot, graph: PortGraph): BleedBlowoutHazard[] {
  const live = flood(graph, graph.primary);
  const hazards: BleedBlowoutHazard[] = [];
  for (const n of site.topology.nodes) {
    if (n.kind !== 'BLEED_VALVE') continue;
    const o = site.observations[n.id];
    if (!o || (o.position !== 'OPEN' && o.position !== 'LOCKED_OPEN')) continue;
    const residual = site.topology.residuals.find(r => r.bleedDeviceIds.includes(n.id));
    const inlets = n.transfers.filter(t => t.kind === 'SWITCH').map(t => n.id + '.' + t.from);
    const reservoir = residual ? portKey(residual.reservoir) : undefined;
    const hit = inlets.find(k => live.has(k)) ?? (reservoir && live.has(reservoir) ? reservoir : undefined);
    if (!hit) continue;
    const carrier = graph.carriers.get(hit) ?? n.ports[0].carrier;
    const [path] = paths(site, graph, graph.primary, [hit]).witnesses;
    const witness = path ? [...path.nodeIds, ...(path.nodeIds.at(-1) === n.id ? [] : [n.id])] : [n.id];
    const stored = residual ? ` (${residual.id} ${residual.nominalReading} ${residual.unit})` : '';
    hazards.push({
      bleedDeviceId: n.id, ...(residual ? { residualId: residual.id } : {}), carrier, witness,
      summary: carrier.startsWith('ELECTRICAL')
        ? `Bolted ground fault: primary ${carrier} energy would drive into engaged earthing/discharge switch ${n.id}${stored} via ${witness.join(' → ')} — disengage ${n.id} before re-energizing (OSHA 1910.147(e)(1)).`
        : `Pressurized blowout: primary ${carrier} would re-pressurize open bleed ${n.id}${stored} via ${witness.join(' → ')} — close ${n.id} before re-pressurizing (OSHA 1910.147(e)(1)).`,
    });
  }
  return hazards;
}

export interface SimulationOptions {
  serviceGoal?: ServiceGoal;
  nowIso?: string;
  maxStates?: number;
}

function inspect(s: SiteSnapshot, now: number) {
  const graph = expandGraph(s, 'OBSERVED');
  const proof = expandGraph(s, 'PROOF');
  const energy = energySources(s, graph, now, graph);
  const proofEnergy = energySources(s, proof, now, graph);
  const stored = flood(proof, [...proofEnergy.residuals.keys()]);
  return { graph, proof, energy, proofEnergy, stored, live: flood(graph, energy.sources) };
}

function addedSources(g: PortGraph, sources: string[], before: ReturnType<typeof inspect>) {
  const added = new Set<string>();
  for (const key of sources) {
    const prior = before.energy.sources.includes(key) ? flood(before.graph, [key]) : new Set<string>();
    for (const dest of flood(g, [key])) if (before.live.has(dest) && !prior.has(dest)) added.add(dest);
  }
  return added;
}

function exposedWork(site: SiteSnapshot) {
  const claimed = new Set(activeClaims(site).map(c => c.permitId));
  return Object.values(site.permits).filter(p => protectedPermit(p) &&
    (p.phase !== 'CLEARANCE_REQUESTED' || claimed.has(p.id)));
}

function alternative(
  initial: SiteSnapshot, goal: ServiceGoal, nowIso: string, max: number,
): SafeRestorationSequence {
  const unavailable = (incomplete: boolean): SafeRestorationSequence => ({
    status: incomplete ? 'SEARCH_INCOMPLETE' : 'INFEASIBLE', actions: [], energizedPathNodeIds: [], energizedEdgeIds: [],
    summary: incomplete ? 'Safe sequence search incomplete' : 'No verified safe sequence',
  });
  const permitted = exposedWork(initial);
  // Switching does not change work windows. Check the active schedule once, excluding proposed work.
  const schedule = evaluateAndRepairSimops(initial, { maxBranches: 0 });
  const active = new Set(permitted.map(p => p.id));
  if (!initial.topology.verified || expandGraph(initial, 'OBSERVED').unknown.size ||
      schedule.initialConflicts.some(c => active.has(c.permitA) && active.has(c.permitB))) return unavailable(false);
  for (const p of permitted) {
    const evaluation = evaluatePermit(initial, p.id, { nowIso });
    if (evaluation.effectiveState !== p.phase || evaluation.missingIsolators.some(r => r.purpose === 'ISOLATE')) {
      return unavailable(false);
    }
  }
  const devices = initial.topology.nodes.filter(n => eligible(n, initial) &&
    !initial.observations[n.id].position.startsWith('LOCKED_') &&
    !Object.values(initial.equipmentLocks).some(l => !l.removedAt && l.deviceId === n.id) &&
    !permitted.some(p => requiredDevices(p).includes(n.id))).map(n => n.id).sort();
  const targets = initial.topology.nodes.find(n => n.id === goal.targetNodeId)?.ports
    .filter(p => !goal.requiredPortIds || goal.requiredPortIds.includes(p.id)).map(p => goal.targetNodeId + '.' + p.id) ?? [];
  const min = goal.minEnergizedPorts ?? goal.requiredPortIds?.length ?? 1;
  if (!Number.isSafeInteger(min) || min <= 0 || min > targets.length) return unavailable(false);
  const key = (s: SiteSnapshot) => devices.map(id => s.observations[id].position === 'OPEN' ? '0' : '1').join('');
  const queue = [{ site: initial, actions: [] as SwitchAction[] }];
  const seen = new Set([key(initial)]);
  const maxQueue = Math.min(Math.max(max * 4, 64), 8000);
  for (let i = 0; i < queue.length; i++) {
    if (i >= max) return unavailable(true);
    const { site, actions } = queue[i];
    const graph = expandGraph(site, 'OBSERVED');
    const live = flood(graph, graph.primary);
    const energized = targets.filter(k => live.has(k));
    if (energized.length >= min) {
      const [path] = paths(site, graph, graph.primary, energized).witnesses.sort((a, b) => a.physicalHops - b.physicalHops);
      return { status: 'OPTIMAL', actions, energizedPathNodeIds: path.nodeIds, energizedEdgeIds: path.physicalEdgeIds,
        summary: actions.map(a => (a.desiredPosition === 'OPEN' ? 'Open ' : 'Close ') + a.deviceId).join(' → ') || 'Service already available' };
    }
    for (const deviceId of devices) {
      const o = site.observations[deviceId];
      const action: SwitchAction = { deviceId, desiredPosition: o.position === 'OPEN' ? 'CLOSED' : 'OPEN' };
      const next = { ...site, observations: { ...site.observations, [deviceId]: { ...o, position: action.desiredPosition } } };
      const k = key(next);
      if (seen.has(k)) continue;
      if (simulateSwitchAction(site, [action], { nowIso }).decision !== 'NO_MODELED_CONFLICT') continue;
      seen.add(k);
      if (queue.length >= maxQueue) return unavailable(true);
      queue.push({ site: next, actions: [...actions, action] });
    }
  }
  return unavailable(false);
}

export function simulateSwitchAction(
  snapshot: SiteSnapshot,
  actions: SwitchAction[],
  options: SimulationOptions = {},
): SimulationResult {
  const nowIso = options.nowIso ?? new Date().toISOString();
  const now = Date.parse(nowIso);
  const site = { ...snapshot, observations: { ...snapshot.observations }, residuals: { ...snapshot.residuals } };
  const before = inspect(site, now);
  let current = before;
  let unknown = !site.topology.verified || !!before.graph.unknown.size || !actions.length;
  let blocked = false;
  const conflicts = new Set<Id>(), recharged = new Set<Id>();
  const blockers = new Map<Id, BlockingPermit>(), exposed = new Map<Id, BlockingPermit>();
  const hazards = new Map<Id, BleedBlowoutHazard>();
  function checkDischargeRoutes() {
    for (const hazard of detectBleedBlowoutHazards(site, current.graph)) {
      blocked = true;
      if (!hazards.has(hazard.bleedDeviceId)) hazards.set(hazard.bleedDeviceId, hazard);
    }
  }
  const claims = activeClaims(site);
  const permits = exposedWork(site).sort((a, b) => a.id < b.id ? -1 : 1);
  for (const { deviceId, desiredPosition } of actions) {
    const n = site.topology.nodes.find(n => n.id === deviceId);
    const o = site.observations[deviceId];
    if (!o || !n?.device || !n.transfers.some(a => a.kind === 'SWITCH') ||
        !['OPEN', 'CLOSED'].includes(desiredPosition)) { unknown = true; continue; }
    const changing = o.position !== desiredPosition && o.position !== 'LOCKED_' + desiredPosition;
    const locks = Object.values(site.equipmentLocks).filter(l => l.deviceId === deviceId && !l.removedAt && l.securedPosition !== desiredPosition);
    for (const lock of locks) {
      conflicts.add(lock.id);
      for (const c of claims) if (c.equipmentLockId === lock.id) conflicts.add(c.personalLockId);
    }
    if (locks.length || (changing && o.position.startsWith('LOCKED_'))) blocked = true;
    if (o.fault !== 'NONE' || o.position === 'FAILED_OPEN') unknown = true;
    else if (changing) site.observations[deviceId] = { ...o, position: desiredPosition, observedAt: nowIso };
    const prior = current;
    current = inspect(site, now);
    checkDischargeRoutes();
    for (const r of site.topology.residuals) {
      const k = portKey(r.reservoir);
      if (!prior.energy.primary.has(k) && current.energy.primary.has(k)) {
        recharged.add(r.id);
        const state = site.residuals[r.id];
        if (state) site.residuals[r.id] = { ...state, energizedLatch: true, dischargeEpoch: state.dischargeEpoch + 1 };
      }
    }
    for (const p of permits) {
      const targets = p.scope.protectedPorts.map(portKey);
      if (p.topologyHash !== site.topologyHash || !targets.length || targets.some(k => !current.graph.refs.has(k))) unknown = true;
      const reasons: string[] = [];
      const observedWitnesses = paths(site, current.graph, current.graph.primary, targets).witnesses;
      const proofWitnesses = paths(site, current.proof, current.proof.primary, targets).witnesses;
      const witnessKey = (w: typeof observedWitnesses[number]) =>
        `${w.source.nodeId}.${w.source.portId}->${w.nodeIds.join('>')}.${w.target.portId}`;
      const seenWitnessKeys = new Set(observedWitnesses.map(witnessKey));
      const witnesses = [
        ...observedWitnesses,
        ...proofWitnesses.filter((w) => !seenWitnessKeys.has(witnessKey(w))),
      ];
      const newlyLive = targets.some(k => (current.proofEnergy.primary.has(k) && !prior.proofEnergy.primary.has(k)) ||
        (current.energy.primary.has(k) && !prior.energy.primary.has(k)));
      if (witnesses.length) reasons.push('Primary path to protected work');
      const lostDischarge = targets.some(k => current.stored.has(k) && !prior.stored.has(k)) ||
        p.scope.residualIds.some(id => {
          const r = site.topology.residuals.find(r => r.id === id);
          return r && (recharged.has(id) || (current.proofEnergy.residuals.has(portKey(r.reservoir)) &&
            !prior.proofEnergy.residuals.has(portKey(r.reservoir))));
        });
      if (lostDischarge) {
        reasons.push('Residual energy reintroduced');
        witnesses.push(...paths(site, current.proof, [...current.proofEnergy.residuals.keys()], targets,
          'SHORTEST', Infinity, current.proofEnergy.residuals).witnesses);
      }
      witnesses.sort((a, b) => b.physicalHops - a.physicalHops);
      if (changing && requiredDevices(p).includes(deviceId)) reasons.push('Required device ' + deviceId);
      if (p.holds.length) reasons.push(...p.holds);
      for (const r of p.isolationRequirements) {
        const device = site.topology.nodes.find(n => n.id === r.deviceId);
        if (r.purpose === 'ISOLATE' && (!device || !secured(site, device))) reasons.push('Missing lock on ' + r.deviceId);
      }
      if (!reasons.length) continue;
      const personal = claims.filter(c => c.permitId === p.id).map(c => site.personalLocks[c.personalLockId]);
      const item: BlockingPermit = {
        permitId: p.id, jiraIssueId: p.jiraIssueId, issueKey: p.issueKey, witnesses, reasons,
        lockIds: [...new Set(personal.map(l => l.id))].sort(),
        holderAccountIds: [...new Set(personal.map(l => l.holderAccountId))].sort(),
        holderDisplayNames: [...new Set(personal.map(l => l.holderDisplayName))].sort(),
      };
      const previous = blockers.get(p.id);
      if (!previous || (witnesses[0]?.physicalHops ?? -1) > (previous.witnesses[0]?.physicalHops ?? -1)) {
        blockers.set(p.id, item);
      }
      if (newlyLive || lostDischarge) exposed.set(p.id, item);
    }
  }
  if (current === before) checkDischargeRoutes();
  const bleedBlowoutHazards = [...hazards.values()];
  const decision = blocked || blockers.size ? 'BLOCKED' : unknown ? 'UNKNOWN' : 'NO_MODELED_CONFLICT';
  const refs = (keys: Iterable<string>) => [...keys].sort().map(k => current.graph.refs.get(k)!);
  return {
    decision, requestedActions: actions.map(a => ({ ...a })), snapshotRevision: snapshot.revision,
    newlyEnergized: refs([...current.live].filter(k => !before.live.has(k))),
    newlyDeenergized: refs([...before.live].filter(k => !current.live.has(k))),
    newlyAddedSourcePorts: refs(addedSources(current.graph, current.energy.sources, before)),
    newlyExposedPermits: [...exposed.values()],
    allBlockingPermits: [...blockers.values()].sort((a, b) =>
      (b.witnesses[0]?.physicalHops ?? -1) - (a.witnesses[0]?.physicalHops ?? -1)),
    residualsRecharged: [...recharged].sort(), conflictingLockIds: [...conflicts].sort(),
    ...(bleedBlowoutHazards.length ? { bleedBlowoutHazards } : {}),
    ...(decision === 'BLOCKED' && options.serviceGoal ? {
      safeAlternative: alternative(snapshot, options.serviceGoal, nowIso, options.maxStates ?? 2000),
    } : {}),
  };
}
