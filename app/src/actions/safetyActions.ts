import { isValidId } from '../domain/zeroenergy/canonical';
import type {
  BlockingPermit,
  DeviceLockSummary,
  NormalPhase,
  RunbookMode,
  SimopsAllocation,
  StagedActionVerification,
  StagedRemediationDraft,
  SwitchAction,
  Witness,
} from '../domain/zeroenergy/types';
import { isAuthChallengeError } from '../handlers/resolver';
import { REDACTED_ISSUE_LABEL } from '../services/redactionService';
import {
  defaultSafetyCommandService,
  type SafetyCommandService,
} from '../services/safetyCommandService';

const VALID_NORMAL_PHASES = new Set<NormalPhase>([
  'DRAFT',
  'ISOLATION_LOCKED',
  'ZERO_ENERGY_VERIFIED',
  'WORK_ACTIVE',
  'CLEARANCE_REQUESTED',
  'RESTORED',
]);

const VALID_REMEDIATION_TYPES = new Set<StagedRemediationDraft['remediationType']>([
  'SAFE_RESTORATION',
  'SIMOPS_REPAIR',
  'ISOLATION_CHECKLIST',
]);

const VALID_RUNBOOK_MODES = new Set<RunbookMode>(['ISOLATE', 'RESTORE', 'BOTH']);

const ISSUE_KEY_REGEX = /^[A-Za-z][A-Za-z0-9_]*-\d+$/;
const MAX_RATIONALE_LENGTH = 4000;

export interface ActionPayloadBase {
  context?: {
    jira?: {
      issueKey?: unknown;
      issueId?: unknown;
      projectKey?: unknown;
    };
  };
}

export interface ComputeSafeIsolationActionOutput {
  status: string;
  isolatorIds: string;
  bleedDeviceIds: string;
  requiredMeterIds: string;
  affectedLoadIds: string;
  optimalityProven: boolean;
  snapshotRevision: number;
  proofDigest: string;
  doubleBlockProven: boolean;
  observedVsProofDivergence: string;
  details: Record<string, unknown>;
}

export interface SimulateSwitchActionOutput {
  decision: string;
  blockingPermitCount: number;
  blockingIssueKeys: string;
  witnessPath: string;
  alternativeDeviceId: string;
  alternativePath: string;
  snapshotRevision: number;
  details: Record<string, unknown>;
}

export interface EvaluatePermitGateActionOutput {
  gateDecision: string;
  permitState: string;
  lockCount: number;
  backfeedCount: number;
  blockingReason: string;
  witnessPath: string;
  auditHash: string;
  snapshotRevision: number;
}

export interface InspectGroupLockboxActionOutput {
  siteId: string;
  devices: DeviceLockSummary[];
  summary: string;
  deviceCount: number;
  totalLockCount: number;
  lockedDeviceIds: string;
  releaseEligibleDeviceIds: string;
  snapshotRevision: number;
}

export interface OptimizeSimopsScheduleActionOutput {
  status: string;
  initialConflictCount: number;
  repairedConflictCount: number;
  optimalMakespanMinutes: number;
  summary: string;
  before: SimopsAllocation[];
  after: SimopsAllocation[];
}

export interface StageIsolationRemediationActionOutput {
  staged: boolean;
  draftId: string;
  status: string;
  reason: string;
  executable: boolean;
  executableActionCount: number;
  actionSummary: string;
  verificationMode: string;
  snapshotRevision: number;
  draft?: StagedRemediationDraft;
  verification?: StagedActionVerification;
}

export interface InspectAuditForensicsActionOutput {
  siteId: string;
  chainValid: boolean;
  checkedEventCount: number;
  headEventHash: string;
  activeDriftAlarmCount: number;
  driftIssueKeys: string;
  failureSummary: string;
  recentEventSummary: string;
  summary: string;
  snapshotRevision: number;
  details: Record<string, unknown>;
}

export interface AnalyzeN1ResilienceActionOutput {
  status: string;
  criticalSpofDeviceIds: string;
  breachedPermitCount: number;
  blackoutLoadIds: string;
  worstWitnessPath: string;
  tier2nStatus: string;
  evaluatedFaultCount: number;
  snapshotRevision: number;
  details: Record<string, unknown>;
}

export interface GenerateSwitchingRunbookActionOutput {
  status: string;
  stepCount: number;
  orderedSteps: string;
  isolatorIds: string;
  bleedDeviceIds: string;
  requiredMeterIds: string;
  blockingReason: string;
  snapshotRevision: number;
  details: Record<string, unknown>;
}

function readOptionalString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined;
}

function readContextIssueKey(payload?: ActionPayloadBase): string | undefined {
  return readOptionalString(payload?.context?.jira?.issueKey);
}

function ensureString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function ensureNumber(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function ensureBoolean(value: unknown, fallback = false): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function joinUniqueStrings(items: unknown): string {
  if (!Array.isArray(items)) return '';
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    if (typeof item === 'string' && item.length > 0 && !seen.has(item)) {
      seen.add(item);
      out.push(item);
    }
  }
  return out.join(', ');
}

function formatWitnessPath(witness?: Witness): string {
  if (!witness || !Array.isArray(witness.nodeIds) || witness.nodeIds.length === 0) {
    return '';
  }
  return witness.nodeIds.join(' -> ');
}

function pickPrimaryWitness(permits: BlockingPermit[]): Witness | undefined {
  let best: Witness | undefined;
  for (const permit of permits) {
    if (!Array.isArray(permit.witnesses)) continue;
    for (const witness of permit.witnesses) {
      if (!best || witness.physicalHops > best.physicalHops) {
        best = witness;
      }
    }
  }
  return best;
}

function deduplicateBlockingPermits(permits: BlockingPermit[]): BlockingPermit[] {
  const seen = new Set<string>();
  const out: BlockingPermit[] = [];
  for (const permit of permits) {
    if (!permit || seen.has(permit.permitId)) continue;
    seen.add(permit.permitId);
    out.push(permit);
  }
  return out;
}

export function createSafetyActionHandlers(
  service: SafetyCommandService = defaultSafetyCommandService,
) {
  async function computeSafeIsolationAction(
    payload?: ActionPayloadBase & { siteId?: unknown; equipmentId?: unknown; minBarriers?: unknown },
  ): Promise<ComputeSafeIsolationActionOutput> {
    const requestedSiteId = readOptionalString(payload?.siteId);
    const equipmentId = readOptionalString(payload?.equipmentId);
    const rawBarriers = payload?.minBarriers;
    const minBarriers = rawBarriers === 2 || rawBarriers === '2' ? 2 : 1;

    const failClosed = (reason: string): ComputeSafeIsolationActionOutput => ({
      status: 'UNKNOWN_UNVERIFIED',
      isolatorIds: '',
      bleedDeviceIds: '',
      requiredMeterIds: '',
      affectedLoadIds: '',
      optimalityProven: false,
      snapshotRevision: 0,
      proofDigest: '',
      doubleBlockProven: false,
      observedVsProofDivergence: '',
      details: {
        siteId: requestedSiteId ?? '',
        equipmentId: equipmentId ?? '',
        minBarriers,
        reason,
      },
    });

    if (!equipmentId || !isValidId(equipmentId)) {
      return failClosed('Missing or invalid equipmentId.');
    }
    if (rawBarriers !== undefined && rawBarriers !== null && rawBarriers !== '' &&
        ![1, 2, '1', '2'].includes(rawBarriers as number | string)) {
      return failClosed('minBarriers must be 1 or 2.');
    }

    try {
      const siteId = await service.resolveDefaultSiteId(requestedSiteId);
      if (!siteId) {
        return failClosed(requestedSiteId ? 'Requested site not found.' : 'No active ZeroEnergy facility site found.');
      }

      const plan = await service.computeMinCut({ siteId, equipmentId, ...(minBarriers === 2 ? { minBarriers: 2 as const } : {}) });
      const certificate = plan.certificate;
      const divergence = plan.observedVsProofDivergence;
      return {
        status: ensureString(plan.status, 'UNKNOWN_UNVERIFIED'),
        isolatorIds: joinUniqueStrings(plan.isolators?.map((item) => item.deviceId)),
        bleedDeviceIds: joinUniqueStrings(plan.dischargeRequirements?.map((item) => item.deviceId)),
        requiredMeterIds: joinUniqueStrings(plan.meterIds),
        affectedLoadIds: joinUniqueStrings(plan.affectedLoadIds),
        optimalityProven: ensureBoolean(plan.optimalityProven, false),
        snapshotRevision: ensureNumber(plan.snapshotRevision, 0),
        proofDigest: certificate?.sufficient ? ensureString(certificate.proofDigest, '') : '',
        doubleBlockProven: ensureBoolean(plan.doubleBlockProven, false),
        observedVsProofDivergence: divergence?.diverges ? ensureString(divergence.explanation, '') : '',
        details: {
          minBarriers,
          unavoidableSingleBarriers: Array.isArray(plan.unavoidableSingleBarriers) ? plan.unavoidableSingleBarriers : [],
          certificate: certificate ?? null,
          observedVsProofDivergence: divergence ?? null,
          siteId,
          targetNodeId: ensureString(plan.targetNodeId, equipmentId),
          isolators: Array.isArray(plan.isolators) ? plan.isolators : [],
          dischargeRequirements: Array.isArray(plan.dischargeRequirements)
            ? plan.dischargeRequirements
            : [],
          existingSharedDeviceIds: Array.isArray(plan.existingSharedDeviceIds)
            ? plan.existingSharedDeviceIds
            : [],
          lostRedundancyIds: Array.isArray(plan.lostRedundancyIds) ? plan.lostRedundancyIds : [],
          blockingWitnessPaths: Array.isArray(plan.blockingWitnesses)
            ? plan.blockingWitnesses.map(formatWitnessPath).filter(Boolean)
            : [],
          examinedCandidates: ensureNumber(plan.examinedCandidates, 0),
          topologyHash: ensureString(plan.topologyHash, ''),
        },
      };
    } catch (err) {
      if (isAuthChallengeError(err)) {
        throw err;
      }
      return failClosed('Isolation evidence is unavailable.');
    }
  }

  async function simulateSwitchActionHandler(
    payload?: ActionPayloadBase & {
      siteId?: unknown;
      deviceId?: unknown;
      desiredPosition?: unknown;
      restoreTargetNodeId?: unknown;
    },
  ): Promise<SimulateSwitchActionOutput> {
    const requestedSiteId = readOptionalString(payload?.siteId);
    const deviceId = readOptionalString(payload?.deviceId);
    const rawPosition = readOptionalString(payload?.desiredPosition)?.toUpperCase();
    const restoreTargetNodeId = readOptionalString(payload?.restoreTargetNodeId);

    const failClosed = (reason: string): SimulateSwitchActionOutput => ({
      decision: 'UNKNOWN',
      blockingPermitCount: 0,
      blockingIssueKeys: '',
      witnessPath: '',
      alternativeDeviceId: '',
      alternativePath: '',
      snapshotRevision: 0,
      details: {
        siteId: requestedSiteId ?? '',
        deviceId: deviceId ?? '',
        desiredPosition: rawPosition ?? '',
        restoreTargetNodeId: restoreTargetNodeId ?? '',
        reason,
      },
    });

    if (!deviceId || !isValidId(deviceId)) {
      return failClosed('Missing or invalid deviceId.');
    }
    if (rawPosition !== 'OPEN' && rawPosition !== 'CLOSED') {
      return failClosed('desiredPosition must be OPEN or CLOSED.');
    }
    if (restoreTargetNodeId && !isValidId(restoreTargetNodeId)) {
      return failClosed('Invalid restoreTargetNodeId.');
    }

    try {
      const siteId = await service.resolveDefaultSiteId(requestedSiteId);
      if (!siteId) {
        return failClosed(requestedSiteId ? 'Requested site not found.' : 'No active ZeroEnergy facility site found.');
      }

      const sim = await service.simulateSwitch({
        siteId,
        actions: [{ deviceId, desiredPosition: rawPosition }],
        serviceGoal: restoreTargetNodeId ? { targetNodeId: restoreTargetNodeId } : undefined,
      });

      const rawBlockingPermits =
        Array.isArray(sim.allBlockingPermits) && sim.allBlockingPermits.length > 0
          ? sim.allBlockingPermits
          : Array.isArray(sim.newlyExposedPermits)
            ? sim.newlyExposedPermits
            : [];
      const blockingPermits = deduplicateBlockingPermits(rawBlockingPermits);

      const blockingIssueKeys = blockingPermits
        .map((permit) =>
          permit.redacted ? REDACTED_ISSUE_LABEL : ensureString(permit.issueKey, REDACTED_ISSUE_LABEL),
        )
        .join(', ');

      const primaryWitness =
        pickPrimaryWitness(Array.isArray(sim.newlyExposedPermits) ? sim.newlyExposedPermits : []) ??
        pickPrimaryWitness(blockingPermits);
      const bleedBlowoutHazards = Array.isArray(sim.bleedBlowoutHazards) ? sim.bleedBlowoutHazards : [];

      const safeAlternative = sim.safeAlternative;
      const hasFeasibleAlternative =
        safeAlternative !== undefined &&
        (safeAlternative.status === 'OPTIMAL' || safeAlternative.status === 'FEASIBLE_UNPROVEN') &&
        Array.isArray(safeAlternative.actions) &&
        safeAlternative.actions.length > 0;

      const alternativeDeviceId = hasFeasibleAlternative
        ? joinUniqueStrings(safeAlternative.actions.map((action) => action.deviceId))
        : '';

      const alternativePath =
        hasFeasibleAlternative && Array.isArray(safeAlternative.energizedPathNodeIds)
          ? safeAlternative.energizedPathNodeIds.join(' -> ')
          : '';

      return {
        decision: ensureString(sim.decision, 'UNKNOWN'),
        blockingPermitCount: blockingPermits.length,
        blockingIssueKeys,
        witnessPath: formatWitnessPath(primaryWitness) || (bleedBlowoutHazards[0]?.witness ?? []).join(' -> '),
        alternativeDeviceId,
        alternativePath,
        snapshotRevision: ensureNumber(sim.snapshotRevision, 0),
        details: {
          siteId,
          deviceId,
          desiredPosition: rawPosition,
          restoreTargetNodeId: restoreTargetNodeId ?? '',
          conflictingLockIds: Array.isArray(sim.conflictingLockIds) ? sim.conflictingLockIds : [],
          residualsRecharged: Array.isArray(sim.residualsRecharged) ? sim.residualsRecharged : [],
          newlyEnergizedCount: Array.isArray(sim.newlyEnergized) ? sim.newlyEnergized.length : 0,
          newlyDeenergizedCount: Array.isArray(sim.newlyDeenergized) ? sim.newlyDeenergized.length : 0,
          blockingPermits: blockingPermits.map((permit) => ({
            issueKey: permit.redacted ? REDACTED_ISSUE_LABEL : permit.issueKey,
            redacted: Boolean(permit.redacted),
            reasons: permit.redacted ? [REDACTED_ISSUE_LABEL] : Array.isArray(permit.reasons) ? permit.reasons : [],
            witnessPaths: Array.isArray(permit.witnesses)
              ? permit.witnesses.map(formatWitnessPath).filter(Boolean)
              : [],
          })),
          bleedBlowoutHazards,
          safeAlternative: safeAlternative ?? null,
        },
      };
    } catch (err) {
      if (isAuthChallengeError(err)) {
        throw err;
      }
      return failClosed('Switch simulation is unavailable.');
    }
  }

  async function evaluatePermitGateAction(
    payload?: ActionPayloadBase & { issueKey?: unknown; requestedTransition?: unknown },
  ): Promise<EvaluatePermitGateActionOutput> {
    const issueKey = readOptionalString(payload?.issueKey) ?? readContextIssueKey(payload);
    const rawTransition = readOptionalString(payload?.requestedTransition)?.toUpperCase();

    const failClosed = (blockingReason: string): EvaluatePermitGateActionOutput => ({
      gateDecision: 'UNKNOWN',
      permitState: 'UNKNOWN_UNVERIFIED',
      lockCount: 0,
      backfeedCount: 0,
      blockingReason,
      witnessPath: '',
      auditHash: '',
      snapshotRevision: 0,
    });

    if (!issueKey || !ISSUE_KEY_REGEX.test(issueKey)) {
      return failClosed('Missing or invalid Jira issueKey (expected format such as OPS-102).');
    }

    let requestedTransition: NormalPhase | undefined;
    if (rawTransition !== undefined) {
      if (!VALID_NORMAL_PHASES.has(rawTransition as NormalPhase)) {
        return failClosed(`Invalid requestedTransition "${rawTransition}".`);
      }
      requestedTransition = rawTransition as NormalPhase;
    }

    try {
      const gate = await service.evaluatePermitGateByIssueKey(
        issueKey.toUpperCase(),
        requestedTransition,
      );
      return {
        gateDecision: ensureString(gate.gateDecision, 'UNKNOWN'),
        permitState: ensureString(gate.permitState, 'UNKNOWN_UNVERIFIED'),
        lockCount: ensureNumber(gate.lockCount, 0),
        backfeedCount: ensureNumber(gate.backfeedCount, 0),
        blockingReason: ensureString(gate.blockingReason, ''),
        witnessPath: ensureString(gate.witnessPath, ''),
        auditHash: ensureString(gate.auditHash, ''),
        snapshotRevision: ensureNumber(gate.snapshotRevision, 0),
      };
    } catch (err) {
      if (isAuthChallengeError(err)) {
        throw err;
      }
      return failClosed('Permit is inaccessible or unavailable.');
    }
  }

  async function inspectGroupLockboxAction(
    payload?: ActionPayloadBase & { siteId?: unknown; deviceId?: unknown; issueKey?: unknown },
  ): Promise<InspectGroupLockboxActionOutput> {
    const requestedSiteId = readOptionalString(payload?.siteId);
    const deviceId = readOptionalString(payload?.deviceId);
    const explicitIssueKey = readOptionalString(payload?.issueKey);
    const issueKey =
      explicitIssueKey ?? (!deviceId && !requestedSiteId ? readContextIssueKey(payload) : undefined);

    const output = (siteId: string, devices: DeviceLockSummary[], summary: string, snapshotRevision: number): InspectGroupLockboxActionOutput => ({
      siteId,
      devices,
      summary,
      deviceCount: devices.length,
      totalLockCount: devices.reduce((sum, d) => sum + ensureNumber(d.lockCount, 0), 0),
      lockedDeviceIds: joinUniqueStrings(devices.filter((d) => d.lockCount > 0).map((d) => d.deviceId)),
      releaseEligibleDeviceIds: joinUniqueStrings(devices.filter((d) => d.canReleaseEquipmentLock).map((d) => d.deviceId)),
      snapshotRevision,
    });

    if (deviceId && !isValidId(deviceId)) {
      return output(requestedSiteId ?? '', [], 'Invalid deviceId.', 0);
    }

    if (issueKey && !ISSUE_KEY_REGEX.test(issueKey)) {
      return output(requestedSiteId ?? '', [], 'Invalid Jira issueKey.', 0);
    }

    try {
      let resolvedSiteId = requestedSiteId;
      if (!resolvedSiteId && !issueKey) {
        resolvedSiteId = await service.resolveDefaultSiteId(undefined);
        if (!resolvedSiteId) {
          return output('', [], 'No active ZeroEnergy facility site found.', 0);
        }
      }

      const result = await service.inspectGroupLockbox({
        siteId: resolvedSiteId,
        deviceId,
        issueKey: issueKey?.toUpperCase(),
      });

      return output(
        ensureString(result.siteId ?? resolvedSiteId, ''),
        Array.isArray(result.devices) ? result.devices : [],
        ensureString(result.summary, 'No Group Lockbox devices matched the query.'),
        ensureNumber(result.snapshotRevision, 0),
      );
    } catch (err) {
      if (isAuthChallengeError(err)) {
        throw err;
      }
      return output(requestedSiteId ?? '', [], 'Unable to inspect Group Lockbox.', 0);
    }
  }

  async function optimizeSimopsScheduleAction(
    payload?: ActionPayloadBase & { siteId?: unknown },
  ): Promise<OptimizeSimopsScheduleActionOutput> {
    const requestedSiteId = readOptionalString(payload?.siteId);

    const failClosed = (summary: string): OptimizeSimopsScheduleActionOutput => ({
      status: 'UNKNOWN',
      initialConflictCount: 0,
      repairedConflictCount: 0,
      optimalMakespanMinutes: 0,
      summary,
      before: [],
      after: [],
    });

    try {
      const siteId = await service.resolveDefaultSiteId(requestedSiteId);
      if (!siteId) {
        return failClosed(requestedSiteId ? 'Requested site not found.' : 'No active ZeroEnergy facility site found.');
      }

      const { plan } = await service.optimizeSimops({ siteId, commit: false });
      const before = Array.isArray(plan.before) ? plan.before : [];
      const after = Array.isArray(plan.after) ? plan.after : [];
      const initialConflictCount = Array.isArray(plan.initialConflicts)
        ? plan.initialConflicts.length
        : 0;
      const repairedConflictCount = Array.isArray(plan.repairedConflicts)
        ? plan.repairedConflicts.length
        : 0;
      const optimalMakespanMinutes = ensureNumber(plan.optimalMakespanMinutes, 0);

      const movedNotes: string[] = [];
      const beforeByPermit = new Map(before.map((item) => [item.permitId, item]));
      for (const item of after) {
        const prev = beforeByPermit.get(item.permitId);
        if (prev && prev.startMinute !== item.startMinute) {
          movedNotes.push(`${item.issueKey} (${prev.startMinute}m -> ${item.startMinute}m)`);
        }
      }

      const movedSummary =
        movedNotes.length > 0 ? ` Moved: ${movedNotes.join(', ')}.` : ' No permit windows moved.';
      const status = ensureString(plan.status, 'UNKNOWN');
      const summary = `SIMOPS ${status}: conflicts ${initialConflictCount} -> ${repairedConflictCount}, optimal makespan ${optimalMakespanMinutes} min.${movedSummary}`;

      return {
        status,
        initialConflictCount,
        repairedConflictCount,
        optimalMakespanMinutes,
        summary,
        before,
        after,
      };
    } catch (err) {
      if (isAuthChallengeError(err)) {
        throw err;
      }
      return failClosed('Unable to compute SIMOPS schedule.');
    }
  }

  async function stageIsolationRemediationAction(
    payload?: ActionPayloadBase & {
      siteId?: unknown;
      issueKey?: unknown;
      remediationType?: unknown;
      rationale?: unknown;
      confirmStage?: unknown;
      deviceId?: unknown;
      desiredPosition?: unknown;
      restoreTargetNodeId?: unknown;
    },
  ): Promise<StageIsolationRemediationActionOutput> {
    const rejected = (reason: string, verification?: StagedActionVerification): StageIsolationRemediationActionOutput => ({
      staged: false,
      draftId: '',
      status: 'REJECTED',
      reason,
      executable: false,
      executableActionCount: 0,
      actionSummary: '',
      verificationMode: verification?.mode ?? '',
      snapshotRevision: ensureNumber(verification?.verifiedRevision, 0),
      ...(verification ? { verification } : {}),
    });

    if (payload?.confirmStage !== true) {
      return rejected(
        'Confirmation required: confirmStage must be explicitly boolean true to stage a remediation draft. No state was modified.',
      );
    }

    const rawType = readOptionalString(payload?.remediationType)?.toUpperCase();
    if (!rawType || !VALID_REMEDIATION_TYPES.has(rawType as StagedRemediationDraft['remediationType'])) {
      return rejected('Invalid remediationType. Allowed values: SAFE_RESTORATION, SIMOPS_REPAIR, ISOLATION_CHECKLIST.');
    }

    const rationale = readOptionalString(payload?.rationale);
    if (!rationale || rationale.length > MAX_RATIONALE_LENGTH) {
      return rejected(`rationale is required and must be 1-${MAX_RATIONALE_LENGTH} characters.`);
    }

    const requestedSiteId = readOptionalString(payload?.siteId);
    if (requestedSiteId && !isValidId(requestedSiteId)) {
      return rejected('Invalid siteId.');
    }

    const issueKey = readOptionalString(payload?.issueKey) ?? readContextIssueKey(payload);
    if (issueKey && !ISSUE_KEY_REGEX.test(issueKey)) {
      return rejected('Invalid Jira issueKey.');
    }

    // Optional closed-loop switching proposal (re-verified server-side before an executable draft is stored).
    const deviceId = readOptionalString(payload?.deviceId);
    const desiredPosition = readOptionalString(payload?.desiredPosition)?.toUpperCase();
    const restoreTargetNodeId = readOptionalString(payload?.restoreTargetNodeId);
    if ((deviceId || desiredPosition || restoreTargetNodeId) && rawType !== 'SAFE_RESTORATION') {
      return rejected('deviceId / desiredPosition / restoreTargetNodeId are only valid for SAFE_RESTORATION drafts.');
    }
    if ((deviceId || desiredPosition) && (!deviceId || !isValidId(deviceId))) {
      return rejected('Missing or invalid deviceId for the proposed switching action.');
    }
    if (deviceId && desiredPosition !== 'OPEN' && desiredPosition !== 'CLOSED') {
      return rejected('desiredPosition must be OPEN or CLOSED.');
    }
    if (restoreTargetNodeId && (!isValidId(restoreTargetNodeId) || !deviceId)) {
      return rejected('restoreTargetNodeId requires a valid deviceId and desiredPosition proposal.');
    }

    try {
      const siteId =
        requestedSiteId ??
        (issueKey ? undefined : await service.resolveDefaultSiteId(undefined));
      if (!siteId && !issueKey) {
        return rejected('No active ZeroEnergy facility site or Jira issueKey specified.');
      }

      const result = await service.stageRemediationDraft({
        siteId,
        issueKey: issueKey?.toUpperCase(),
        remediationType: rawType as StagedRemediationDraft['remediationType'],
        rationale,
        confirmStage: true,
        ...(deviceId && (desiredPosition === 'OPEN' || desiredPosition === 'CLOSED')
          ? { switchProposal: { deviceId, desiredPosition, ...(restoreTargetNodeId ? { restoreTargetNodeId } : {}) } }
          : {}),
      });

      if (!result.staged) {
        return rejected(ensureString(result.reason, 'Unable to stage remediation draft.'), result.verification);
      }
      const actions = Array.isArray(result.draft?.payload?.actions) ? (result.draft!.payload.actions as SwitchAction[]) : [];
      const executable = result.draft?.payload?.advisoryOnly === false && actions.length > 0;
      const signOff = actions.length > 1
        ? `a human must individually attest all ${actions.length} steps (confirmedActionCount = ${actions.length}) when signing off in ZeroEnergy Studio`
        : 'a human must sign off (Apply) in ZeroEnergy Studio';
      return {
        staged: true,
        draftId: ensureString(result.draft?.id, ''),
        status: ensureString(result.draft?.status, 'PENDING'),
        reason: ensureString(
          result.reason,
          executable
            ? `Executable SAFE_RESTORATION draft re-verified by Algorithm C and staged; ${signOff} to execute it live.`
            : 'Remediation draft staged for human review in ZeroEnergy Studio (no Jira tickets or physical locks modified).',
        ),
        executable,
        executableActionCount: executable ? actions.length : 0,
        actionSummary: executable
          ? actions.map((a) => `${a.desiredPosition === 'CLOSED' ? 'Close' : 'Open'} ${a.deviceId}`).join(' -> ')
          : '',
        verificationMode: result.verification?.mode ?? (executable ? 'REQUESTED_ACTION_VERIFIED' : 'ADVISORY_ONLY'),
        snapshotRevision: ensureNumber(result.draft?.payload?.stagedRevision, 0),
        ...(result.draft ? { draft: result.draft } : {}),
        ...(result.verification ? { verification: result.verification } : {}),
      };
    } catch (err) {
      if (isAuthChallengeError(err)) {
        throw err;
      }
      return rejected('Unable to stage remediation for the requested scope.');
    }
  }

  async function inspectAuditForensicsAction(
    payload?: ActionPayloadBase & { siteId?: unknown; issueKey?: unknown; maxEvents?: unknown },
  ): Promise<InspectAuditForensicsActionOutput> {
    const requestedSiteId = readOptionalString(payload?.siteId);
    const explicitIssueKey = readOptionalString(payload?.issueKey);
    const issueKey = explicitIssueKey ?? (!requestedSiteId ? readContextIssueKey(payload) : undefined);
    const rawMax = typeof payload?.maxEvents === 'string' ? Number(payload.maxEvents) : payload?.maxEvents;
    const failClosed = (summary: string): InspectAuditForensicsActionOutput => ({
      siteId: requestedSiteId ?? '',
      chainValid: false,
      checkedEventCount: 0,
      headEventHash: '',
      activeDriftAlarmCount: 0,
      driftIssueKeys: '',
      failureSummary: summary,
      recentEventSummary: '',
      summary,
      snapshotRevision: 0,
      details: { reason: summary },
    });

    if (requestedSiteId && !isValidId(requestedSiteId)) return failClosed('Invalid siteId.');
    if (issueKey && !ISSUE_KEY_REGEX.test(issueKey)) return failClosed('Invalid Jira issueKey.');
    if (rawMax !== undefined && (typeof rawMax !== 'number' || !Number.isFinite(rawMax) || rawMax < 1)) {
      return failClosed('maxEvents must be a positive integer.');
    }

    try {
      const report = await service.inspectAuditForensics({
        siteId: requestedSiteId,
        issueKey: issueKey?.toUpperCase(),
        ...(typeof rawMax === 'number' ? { maxEvents: rawMax } : {}),
      });
      return {
        siteId: report.siteId,
        chainValid: report.verification.valid,
        checkedEventCount: report.verification.checkedCount,
        headEventHash: report.headEventHash,
        activeDriftAlarmCount: report.activeDriftAlerts.length,
        driftIssueKeys: joinUniqueStrings(report.activeDriftAlerts.map((a) => a.issueKey)),
        failureSummary: report.verification.failures.map((f) => `#${f.sequence}: ${f.reason}`).join('; '),
        recentEventSummary: report.eventDeltas
          .map((d) => `#${d.sequence} ${d.eventType}: ${d.summary}`)
          .join(' | '),
        summary: report.summary,
        snapshotRevision: report.snapshotRevision,
        details: {
          verification: report.verification,
          activeDriftAlerts: report.activeDriftAlerts,
          eventDeltas: report.eventDeltas,
          recentEvents: report.recentEvents.map((e) => ({
            sequence: e.sequence,
            eventHash: e.eventHash,
            eventType: e.body.eventType,
            issueKey: e.body.issueKey ?? '',
            summary: e.body.summary,
            timestamp: e.body.timestamp,
            redacted: Boolean(e.redacted),
          })),
        },
      };
    } catch (err) {
      if (isAuthChallengeError(err)) {
        throw err;
      }
      return failClosed('Audit forensics are unavailable for the requested scope.');
    }
  }

  async function analyzeN1ResilienceAction(
    payload?: ActionPayloadBase & { siteId?: unknown },
  ): Promise<AnalyzeN1ResilienceActionOutput> {
    const requestedSiteId = readOptionalString(payload?.siteId);

    const failClosed = (reason: string): AnalyzeN1ResilienceActionOutput => ({
      status: 'INCOMPLETE',
      criticalSpofDeviceIds: '',
      breachedPermitCount: 0,
      blackoutLoadIds: '',
      worstWitnessPath: '',
      tier2nStatus: reason,
      evaluatedFaultCount: 0,
      snapshotRevision: 0,
      details: {
        siteId: requestedSiteId ?? '',
        reason,
      },
    });

    if (requestedSiteId && !isValidId(requestedSiteId)) {
      return failClosed('Invalid siteId.');
    }

    try {
      const siteId = await service.resolveDefaultSiteId(requestedSiteId);
      if (!siteId) {
        return failClosed(
          requestedSiteId ? 'Requested site not found.' : 'No active ZeroEnergy facility site found.',
        );
      }

      const report = await service.analyzeN1Resilience({ siteId });
      return {
        status: ensureString(report.status, 'INCOMPLETE'),
        criticalSpofDeviceIds: joinUniqueStrings(report.criticalSpofDeviceIds),
        breachedPermitCount: ensureNumber(report.breachedPermitCount, 0),
        blackoutLoadIds: joinUniqueStrings(report.blackoutLoadIds),
        worstWitnessPath: ensureString(report.worstWitnessPath, ''),
        tier2nStatus: ensureString(report.tier2nSummary, ''),
        evaluatedFaultCount: ensureNumber(report.evaluatedFaultCount, 0),
        snapshotRevision: ensureNumber(report.snapshotRevision, 0),
        details: {
          siteId,
          topologyHash: ensureString(report.topologyHash, ''),
          durationMs: ensureNumber(report.durationMs, 0),
          spofBlackoutDeviceIds: Array.isArray(report.spofBlackoutDeviceIds)
            ? report.spofBlackoutDeviceIds
            : [],
          defenseInDepthDeviceIds: Array.isArray(report.defenseInDepthDeviceIds)
            ? report.defenseInDepthDeviceIds
            : [],
          loadSlaStatuses: Array.isArray(report.loadSlaStatuses) ? report.loadSlaStatuses : [],
          deviceImpacts: Array.isArray(report.deviceImpacts) ? report.deviceImpacts : [],
          summary: ensureString(report.summary, ''),
        },
      };
    } catch (err) {
      if (isAuthChallengeError(err)) {
        throw err;
      }
      return failClosed('N-1 fault resilience analysis is unavailable.');
    }
  }

  async function generateSwitchingRunbookAction(
    payload?: ActionPayloadBase & {
      siteId?: unknown;
      equipmentId?: unknown;
      mode?: unknown;
    },
  ): Promise<GenerateSwitchingRunbookActionOutput> {
    const requestedSiteId = readOptionalString(payload?.siteId);
    const equipmentId = readOptionalString(payload?.equipmentId);
    const rawMode = readOptionalString(payload?.mode)?.toUpperCase();

    const failClosed = (blockingReason: string): GenerateSwitchingRunbookActionOutput => ({
      status: 'UNKNOWN_UNVERIFIED',
      stepCount: 0,
      orderedSteps: '',
      isolatorIds: '',
      bleedDeviceIds: '',
      requiredMeterIds: '',
      blockingReason,
      snapshotRevision: 0,
      details: {
        siteId: requestedSiteId ?? '',
        equipmentId: equipmentId ?? '',
        mode: rawMode ?? 'BOTH',
        blockingReason,
      },
    });

    if (requestedSiteId && !isValidId(requestedSiteId)) {
      return failClosed('Invalid siteId.');
    }
    if (!equipmentId || !isValidId(equipmentId)) {
      return failClosed('Missing or invalid equipmentId.');
    }

    let mode: RunbookMode = 'BOTH';
    if (rawMode !== undefined) {
      if (!VALID_RUNBOOK_MODES.has(rawMode as RunbookMode)) {
        return failClosed(`Invalid mode "${rawMode}". Allowed values: ISOLATE, RESTORE, BOTH.`);
      }
      mode = rawMode as RunbookMode;
    }

    try {
      const siteId = await service.resolveDefaultSiteId(requestedSiteId);
      if (!siteId) {
        return failClosed(
          requestedSiteId ? 'Requested site not found.' : 'No active ZeroEnergy facility site found.',
        );
      }

      const runbook = await service.generateSwitchingRunbook({
        siteId,
        targetNodeId: equipmentId,
        mode,
      });

      const steps = Array.isArray(runbook.steps) ? runbook.steps : [];
      const orderedSteps = steps
        .map(
          (step) =>
            `${step.stepNumber}. [${step.phase}] ${step.actionTitle} (${step.intermediateProofStatus})`,
        )
        .join('; ');
      const blockingReason = Array.isArray(runbook.blockingReasons)
        ? runbook.blockingReasons.filter((r): r is string => typeof r === 'string' && r.length > 0).join('; ')
        : '';

      return {
        status: ensureString(runbook.status, 'UNKNOWN_UNVERIFIED'),
        stepCount: steps.length,
        orderedSteps,
        isolatorIds: joinUniqueStrings(runbook.requiredIsolatorIds),
        bleedDeviceIds: joinUniqueStrings(runbook.requiredBleedIds),
        requiredMeterIds: joinUniqueStrings(runbook.requiredMeterIds),
        blockingReason,
        snapshotRevision: ensureNumber(runbook.snapshotRevision, 0),
        details: {
          siteId,
          targetNodeId: ensureString(runbook.targetNodeId, equipmentId),
          targetLabel: ensureString(runbook.targetLabel, equipmentId),
          mode: ensureString(runbook.mode, mode),
          topologyHash: ensureString(runbook.topologyHash, ''),
          steps,
          isolationSteps: Array.isArray(runbook.isolationSteps) ? runbook.isolationSteps : [],
          restorationSteps: Array.isArray(runbook.restorationSteps) ? runbook.restorationSteps : [],
          summary: ensureString(runbook.summary, ''),
        },
      };
    } catch (err) {
      if (isAuthChallengeError(err)) {
        throw err;
      }
      return failClosed('Switching runbook generation is unavailable.');
    }
  }

  return {
    computeSafeIsolationAction,
    simulateSwitchActionHandler,
    evaluatePermitGateAction,
    inspectGroupLockboxAction,
    optimizeSimopsScheduleAction,
    stageIsolationRemediationAction,
    analyzeN1ResilienceAction,
    generateSwitchingRunbookAction,
    inspectAuditForensicsAction,
  };
}

const defaultActions = createSafetyActionHandlers();

export const computeSafeIsolationAction = defaultActions.computeSafeIsolationAction;
export const simulateSwitchActionHandler = defaultActions.simulateSwitchActionHandler;
export const evaluatePermitGateAction = defaultActions.evaluatePermitGateAction;
export const inspectGroupLockboxAction = defaultActions.inspectGroupLockboxAction;
export const optimizeSimopsScheduleAction = defaultActions.optimizeSimopsScheduleAction;
export const stageIsolationRemediationAction = defaultActions.stageIsolationRemediationAction;
export const analyzeN1ResilienceAction = defaultActions.analyzeN1ResilienceAction;
export const generateSwitchingRunbookAction = defaultActions.generateSwitchingRunbookAction;
export const inspectAuditForensicsAction = defaultActions.inspectAuditForensicsAction;
