import { parseCanonicalDecimal } from './validation';
import { certifyIsolation, currentStateDivergence } from './certification';
import { activeClaims, getDistinctActiveLockCountForPermit, protectedPermit } from './lockbox';
import { energySources, flood, freshZero, paths, residualDecayStatuses } from './reachability';
import { expandGraph, portKey, secured } from './topology';
import type {
  Id, IsolationRequirement, JiraPermitEntityProperty, LiveDeadLiveCheck, NormalPhase, Permit, PermitEvaluation,
  PermitWorkGate, SiteSnapshot,
} from './types';

export interface LiveDeadLiveValidationResult {
  valid: boolean;
  reasons: string[];
}

/**
 * Validates optional NFPA 70E 120.5(7) Live-Dead-Live 3-point instrument verification metadata.
 * When attached to MeterEvidence, both pre-test and post-test known-live readings must be strictly
 * positive canonical decimals and the target-dead reading must be exact zero at meter precision.
 */
export function validateLiveDeadLiveCheck(
  check: LiveDeadLiveCheck,
  expectedUnit: 'V' | 'PSI',
  precision: number,
): LiveDeadLiveValidationResult {
  const reasons: string[] = [];
  if (!check.knownLiveSourceLabel || !check.knownLiveSourceLabel.trim()) {
    reasons.push('Known live source label is required for Live-Dead-Live verification.');
  }
  if (check.unit !== expectedUnit) {
    reasons.push(`Live-Dead-Live unit ${check.unit} does not match meter unit ${expectedUnit}.`);
  }
  const pre = parseCanonicalDecimal(check.preTestLiveReading);
  if (!pre || pre.negative || pre.isExactZero) {
    reasons.push(`Pre-test live reading "${check.preTestLiveReading}" must be a positive live value.`);
  }
  const expectedZero = precision === 0 ? '0' : '0.' + '0'.repeat(precision);
  if (check.targetDeadReading !== expectedZero) {
    reasons.push(`Target dead reading "${check.targetDeadReading}" must match exact zero "${expectedZero}".`);
  }
  const post = parseCanonicalDecimal(check.postTestLiveReading);
  if (!post || post.negative || post.isExactZero) {
    reasons.push(`Post-test live reading "${check.postTestLiveReading}" must be a positive live value.`);
  }
  return { valid: reasons.length === 0, reasons };
}

export interface PermitEvalOptions {
  nowIso?: string;
  /** When false, skips Menger max-flow certificate & divergence computation for lightweight site summaries. */
  includeCertificate?: boolean;
}

const phases: NormalPhase[] = [
  'DRAFT', 'ISOLATION_LOCKED', 'ZERO_ENERGY_VERIFIED', 'WORK_ACTIVE', 'CLEARANCE_REQUESTED', 'RESTORED',
];

/** Earliest expiry (ms) of the latest permit-scoped zero reading across `meterIds`, or null without readings. */
function evidenceExpiryMs(snapshot: SiteSnapshot, p: Permit, meterIds: Id[]): number | null {
  let expiry: number | null = null;
  for (const id of meterIds) {
    const meter = snapshot.topology.meters.find(m => m.id === id);
    const scoped = (snapshot.meters[id] ?? []).filter(e => e.isolationEpoch === p.isolationEpoch &&
      'permitId' in e && e.permitId === p.id);
    if (!meter || !scoped.length) continue;
    const latest = Math.max(...scoped.map(e => Date.parse(e.measuredAt)));
    for (const e of scoped.filter(e => Date.parse(e.measuredAt) === latest)) {
      const until = Math.min(Date.parse(e.validUntil), latest + meter.maximumAgeSeconds * 1000);
      if (Number.isFinite(until)) expiry = expiry === null ? until : Math.min(expiry, until);
    }
  }
  return expiry;
}

function workGate(
  p: Permit, evaluation: Omit<PermitEvaluation, 'gate'>, validUntilMs: number | null, proofDigest: string | null,
): PermitWorkGate {
  const verifiedPhase = p.phase === 'ZERO_ENERGY_VERIFIED' || p.phase === 'WORK_ACTIVE';
  const workActiveAllowed = verifiedPhase && evaluation.zeroEnergyVerified && !evaluation.hasActiveHazard;
  if (workActiveAllowed) {
    const validUntilIso = validUntilMs !== null ? new Date(validUntilMs).toISOString() : null;
    const proof = proofDigest ? `, Menger isolation proof ${proofDigest.slice(0, 16)}` : '';
    const validity = validUntilIso !== null
      ? `; zero-energy evidence valid until ${validUntilIso}`
      : evaluation.evidenceSustained ? '; WORK_ACTIVE evidence sustained (no re-accumulating residual)' : '';
    return {
      workActiveAllowed,
      reason: `ALLOW: ${p.issueKey} zero energy verified on ${p.scope.targetNodeId} (${evaluation.lockCount} personal lock(s), ${evaluation.backfeedCount} backfeed path(s)${proof})${validity}.`,
      validUntilMs,
      validUntilIso,
      proofDigest,
    };
  }
  const reasons = [
    ...(verifiedPhase ? [] : [`Permit ${p.issueKey} is ${evaluation.effectiveState}; WORK_ACTIVE requires ZERO_ENERGY_VERIFIED first`]),
    ...evaluation.blockingReasons,
  ];
  return {
    workActiveAllowed,
    reason: [...new Set(reasons)].join('; ') || `Permit state ${evaluation.effectiveState} blocks WORK_ACTIVE`,
    validUntilMs: null,
    validUntilIso: null,
    proofDigest,
  };
}

export function permitIsolation(snapshot: SiteSnapshot, p: Permit) {
  const t = snapshot.topology;
  const requirements: IsolationRequirement[] = [...p.isolationRequirements];
  for (const deviceId of p.scope.mandatoryDeviceIds) {
    if (!requirements.some(r => r.deviceId === deviceId)) {
      const device = t.nodes.find(n => n.id === deviceId)?.device;
      requirements.push({ deviceId, purpose: 'ISOLATE', requiredPosition: device?.isolationPosition ?? 'OPEN' });
    }
  }
  const creditedCut = [...new Set(requirements.filter(r => r.purpose === 'ISOLATE').map(r => r.deviceId))]
    .filter(id => { const n = t.nodes.find(n => n.id === id); return !!n && secured(snapshot, n, p.id); }).sort();
  return { requirements, creditedCut };
}

export function evaluatePermit(
  snapshot: SiteSnapshot,
  permitId: Id,
  options: PermitEvalOptions = {},
): PermitEvaluation {
  const p = snapshot.permits[permitId];
  if (!p) throw new Error('Unknown permit ' + permitId);
  const now = Date.parse(options.nowIso ?? new Date().toISOString());
  const t = snapshot.topology;
  const g = expandGraph(snapshot, 'PROOF');
  const { residuals } = energySources(snapshot, g, now);
  const targets = p.scope.protectedPorts.map(portKey);
  const { witnesses } = paths(snapshot, g, g.primary, targets);
  const { requirements, creditedCut } = permitIsolation(snapshot, p);
  const missingIsolators = requirements.filter(r => {
    const n = t.nodes.find(n => n.id === r.deviceId);
    const o = snapshot.observations[r.deviceId];
    if (r.purpose === 'DISSIPATE') return n?.kind !== 'BLEED_VALVE' || o?.fault !== 'NONE' ||
      (o.position !== 'OPEN' && o.position !== 'LOCKED_OPEN');
    return !n || n.device?.isolationPosition !== r.requiredPosition || !secured(snapshot, n, permitId);
  });
  const residualIds = new Set(p.scope.residualIds);
  for (const r of t.residuals) {
    const exposed = flood(g, [portKey(r.reservoir)]);
    if (targets.some(k => exposed.has(k)) || r.exposedPorts.some(port => targets.includes(portKey(port)))) {
      residualIds.add(r.id);
    }
  }
  const unresolvedResidualIds = [...residualIds].filter(id => {
    const r = t.residuals.find(r => r.id === id);
    return !r || residuals.has(portKey(r.reservoir)) || snapshot.residuals[id]?.dischargeEpoch !== p.isolationEpoch;
  }).sort();
  const meterIds = new Set(p.scope.requiredMeterIds);
  for (const r of t.residuals) if (residualIds.has(r.id)) for (const id of r.meterIds) meterIds.add(id);
  // OSHA 1910.147(d)(5)(ii): fresh evidence gates ENTRY into WORK_ACTIVE. Once work is active (or clearing),
  // elapsed validity alone cannot void the proof unless an attached residual can re-accumulate.
  const evidenceSustained = (p.phase === 'WORK_ACTIVE' || p.phase === 'CLEARANCE_REQUESTED') &&
    [...residualIds].every(id => t.residuals.find(r => r.id === id)?.reaccumulationPossible === false);
  const failedLiveDeadLiveMeterIds: Id[] = [];
  const missingMeterIds = [...meterIds].filter(id => {
    if (!freshZero(snapshot, id, p.isolationEpoch, now, -Infinity, p.id, { ignoreExpiry: evidenceSustained })) return true;
    const meter = t.meters.find(m => m.id === id);
    const scoped = (snapshot.meters[id] ?? []).filter(e => e.isolationEpoch === p.isolationEpoch &&
      'permitId' in e && e.permitId === p.id);
    if (meter && scoped.length) {
      const latestTime = Math.max(...scoped.map(e => Date.parse(e.measuredAt)));
      const latestEntries = scoped.filter(e => Date.parse(e.measuredAt) === latestTime);
      const invalidLdl = latestEntries.some(e =>
        e.liveDeadLiveCheck !== undefined && !validateLiveDeadLiveCheck(e.liveDeadLiveCheck, meter.unit, meter.precision).valid);
      if (invalidLdl) {
        failedLiveDeadLiveMeterIds.push(id);
        return true;
      }
    }
    return false;
  }).sort();
  const lockCount = getDistinctActiveLockCountForPermit(snapshot, permitId);
  const active = protectedPermit(p);
  const backfeed = p.holds.includes('BACKFEED_BLOCKED') || (active && witnesses.length > 0);
  const unknown = p.holds.includes('UNKNOWN_UNVERIFIED') || !t.verified || p.topologyHash !== snapshot.topologyHash ||
    !targets.length || targets.some(k => !g.refs.has(k)) || !t.nodes.some(n => n.id === p.scope.targetNodeId);
  const isolationReasons: string[] = [];
  if (unknown) isolationReasons.push('Topology or work scope is unverified');
  if (witnesses.length || backfeed) isolationReasons.push('Primary energy path or backfeed hold');
  const missing = missingIsolators.filter(r => r.purpose === 'ISOLATE');
  if (missing.length) isolationReasons.push('Missing isolation locks on ' + missing.map(r => r.deviceId).join(', '));
  const blockingReasons = [...isolationReasons];
  if (missingIsolators.length > missing.length) blockingReasons.push('Discharge route unavailable');
  if (unresolvedResidualIds.length) blockingReasons.push('Stored energy at ' + unresolvedResidualIds.join(', '));
  if (targets.some(k => !t.meters.some(m => meterIds.has(m.id) && m.covers.some(ref => portKey(ref) === k)))) {
    blockingReasons.push('Missing meter coverage for protected ports');
  }
  if (failedLiveDeadLiveMeterIds.length) {
    blockingReasons.push('Failed NFPA 70E Live-Dead-Live instrument check on ' + failedLiveDeadLiveMeterIds.sort().join(', '));
  }
  if (missingMeterIds.length) blockingReasons.push('Missing fresh zero readings from ' + missingMeterIds.join(', '));
  const zeroEnergyVerified = active && !blockingReasons.length;
  const lostVerification = (p.phase === 'WORK_ACTIVE' || p.phase === 'ZERO_ENERGY_VERIFIED') && !zeroEnergyVerified;
  const effectiveState = backfeed ? 'BACKFEED_BLOCKED' : unknown || lostVerification ? 'UNKNOWN_UNVERIFIED' : p.phase;
  const canTransitionTo = {} as PermitEvaluation['canTransitionTo'];
  for (const phase of phases) {
    const reasons: string[] = [];
    if (phases.indexOf(phase) !== phases.indexOf(p.phase) + 1) {
      reasons.push('Invalid transition from ' + p.phase + ' to ' + phase);
    } else if (phase === 'ISOLATION_LOCKED') {
      reasons.push(...isolationReasons);
    } else if (phase === 'ZERO_ENERGY_VERIFIED' || phase === 'WORK_ACTIVE') {
      reasons.push(...blockingReasons);
    } else if (phase === 'RESTORED') {
      if (activeClaims(snapshot).some(c => c.permitId === permitId)) reasons.push('Release personal claims first');
      if (p.holds.length || unknown) reasons.push('Resolve verification holds first');
    }
    canTransitionTo[phase] = { allowed: reasons.length === 0, reasons };
  }
  const scopeResolvable = t.verified && targets.length > 0 && targets.every(k => g.refs.has(k));
  const includeCert = options.includeCertificate !== false;
  const certificate = includeCert && active && scopeResolvable
    ? certifyIsolation(snapshot, p.scope.protectedPorts, creditedCut, 'permit:' + p.id) : undefined;
  const evaluation: Omit<PermitEvaluation, 'gate'> = {
    permitId, jiraIssueId: p.jiraIssueId, issueKey: p.issueKey, effectiveState, zeroEnergyVerified,
    lockCount, backfeedCount: witnesses.length, hasActiveHazard: backfeed || unknown || (active && !zeroEnergyVerified),
    missingIsolators, unresolvedResidualIds, missingMeterIds, backfeedWitnesses: witnesses, blockingReasons, canTransitionTo,
    evidenceSustained,
    ...(certificate ? { certificate } : {}),
    ...(includeCert && scopeResolvable ? { observedVsProofDivergence: currentStateDivergence(snapshot, p.scope.protectedPorts) } : {}),
    residualDecay: residualDecayStatuses(snapshot, now, residualIds),
  };
  const validUntilMs = evidenceSustained ? null : evidenceExpiryMs(snapshot, p, [...meterIds]);
  const gate = workGate(p, evaluation, validUntilMs, certificate?.sufficient ? certificate.proofDigest : null);
  return { ...evaluation, gate };
}

export function evaluateAllPermits(
  snapshot: SiteSnapshot,
  options: PermitEvalOptions = {},
): Record<Id, PermitEvaluation> {
  const nowIso = options.nowIso ?? new Date().toISOString();
  const includeCertificate = options.includeCertificate;
  return Object.fromEntries(
    Object.keys(snapshot.permits).sort().map(id => [id, evaluatePermit(snapshot, id, { nowIso, includeCertificate })]),
  );
}

export function buildPermitEntityProperty(
  snapshot: SiteSnapshot,
  evaluation: PermitEvaluation,
  auditHash: string,
  nowIso: string,
): JiraPermitEntityProperty {
  const p = snapshot.permits[evaluation.permitId];
  return {
    schemaVersion: 1, siteId: snapshot.siteId, permitId: p.id, equipmentId: p.scope.targetNodeId,
    zoneId: p.scope.zoneIds[0], permitState: evaluation.effectiveState,
    zeroEnergyVerified: evaluation.zeroEnergyVerified ? 'true' : 'false',
    lockCount: evaluation.lockCount, backfeedCount: evaluation.backfeedCount,
    hasActiveHazard: evaluation.hasActiveHazard ? 'true' : 'false',
    snapshotRevision: snapshot.revision, auditHash, updatedAt: nowIso,
    gate: evaluation.gate ?? {
      workActiveAllowed: false, reason: 'Permit gate unavailable — re-evaluate in ZeroEnergy Studio.', validUntilMs: null, validUntilIso: null, proofDigest: null,
    },
  };
}
