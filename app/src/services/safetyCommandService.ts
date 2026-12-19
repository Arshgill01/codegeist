import {
  GENESIS_HASH,
  hashCanonical,
  parseCanonicalDecimal,
} from '../domain/zeroenergy/canonical';
import {
  PRESET_PERMIT_BLUEPRINTS,
  buildHall4Fixture,
  buildHall4SeedTimeline,
  buildProcess200Fixture,
} from '../domain/zeroenergy/fixtures';
import type { PresetPermitBlueprint } from '../domain/zeroenergy/fixtures';
import { computeMinimumIsolation } from '../domain/zeroenergy/isolation';
import {
  activeClaims,
  requiredDevices,
  computeAllDeviceLocks,
  computeDeviceLockSummary,
  getDistinctActiveLockCountForPermit,
  pendingReturnToWorkHolds,
  validateEmergencyLockRemovalE3,
  validatePersonalLockRelease,
  validateShiftHandover,
} from '../domain/zeroenergy/lockbox';
import {
  buildPermitEntityProperty,
  evaluateAllPermits,
  evaluatePermit,
} from '../domain/zeroenergy/permit';
import {
  MICROGRID_500_PERMIT_BLUEPRINTS,
  buildMicrogrid500Fixture,
} from '../domain/zeroenergy/microgridFixture';
import { dischargeDurationSeconds } from '../domain/zeroenergy/decay';
import {
  evaluateReachability,
  flood,
  formatWitnessPath,
  freshZero,
  implausibleZeroResidual,
  invalidateExposedEvidence,
  residualDecayStatuses,
} from '../domain/zeroenergy/reachability';
import { analyzeN1Resilience } from '../domain/zeroenergy/resilience';
import { composeSwitchingRunbook } from '../domain/zeroenergy/runbook';
import { evaluateAndRepairSimops, turnaroundEnvelope } from '../domain/zeroenergy/simops';
import { simulateSwitchAction } from '../domain/zeroenergy/switching';
import {
  MAX_IMPORT_NODES,
  MAX_IMPORT_SWITCHES,
  computeTopologyHash,
  countTopologySwitches,
  expandGraph,
  parseTopologyCsv,
  parseTopologyJson,
  portKey,
  serializeTopologyCsv,
  serializeTopologyJson,
  validateTopology,
} from '../domain/zeroenergy/topology';
import type {
  AuditEventDelta,
  AuditEventRecord,
  DeviceLockSummary,
  EmergencyLockRemovalRecord,
  EquipmentLock,
  GroupLockbox,
  Id,
  IsolationPlan,
  JiraPermitEntityProperty,
  MeterEvidence,
  NormalPhase,
  Permit,
  PermitEvaluation,
  PermitEvidenceMilestone,
  PermitEvidenceReceipt,
  PermitState,
  PersonalLock,
  PresetId,
  ProtectionClaim,
  ReplayFrameDelta,
  ResilienceReport,
  ShiftHandoverRecord,
  SimopsPlan,
  SimulationResult,
  SiteSnapshot,
  StagedActionVerification,
  StagedRemediationDraft,
  SwitchAction,
  SwitchingRunbook,
  Topology,
  WorkflowGateStatus,
} from '../domain/zeroenergy/types';
import type {
  AcknowledgeEmergencyRemovalRequest,
  AnalyzeN1ResilienceRequest,
  AuditForensicsReport,
  AuditLedgerResponse,
  BindJiraIssueRequest,
  BootstrapResponse,
  CleanupSiteRequest,
  CleanupSiteResponse,
  CompatibleProjectsResponse,
  ComputeMinCutRequest,
  DriftAlertSummary,
  EmergencyRemoveLockRequest,
  ExportTopologyRequest,
  ExportTopologyResponse,
  GenerateSwitchingRunbookRequest,
  GetReplayFrameRequest,
  GetSiteHeadStatusRequest,
  InspectAuditForensicsRequest,
  JiraIssueLiveStatus,
  JiraSearchCandidate,
  OperateUnlockedDeviceRequest,
  OptimizeSimopsRequest,
  PerformShiftHandoverRequest,
  PersonalLockMutationRequest,
  ReconcileOutboxItemResult,
  ReconcilePendingOutboxRequest,
  ReconcilePendingOutboxResponse,
  RecordMeterEvidenceRequest,
  ReleaseEquipmentLockRequest,
  ReplayFramePayload,
  ResolveDraftRequest,
  ResolverErrorPayload,
  ReverifyPermitsForTopologyRequest,
  SaveNodeLayoutRequest,
  SeedPresetRequest,
  SeedPresetResponse,
  SimulateSwitchRequest,
  SiteHeadStatusResponse,
  SiteSummary,
  SiteViewPayload,
  ToggleBleedValveRequest,
  TransitionPermitRequest,
  UnbindJiraIssueRequest,
  UpdateTopologyRequest,
} from '../handlers/resolverContract';
import {
  JiraAdapter,
  JiraRateLimitError,
  defaultJiraAdapter,
  isForgeAuthChallenge,
} from '../jira/jiraAdapter';
import { projectAllPermitsToJira } from '../jira/jiraProjectionService';
import type { ProjectionResult } from '../jira/jiraProjectionService';
import { verifyAuditChain } from '../storage/auditLedger';
import { SafetyStore, SafetyStoreError, defaultSafetyStore } from '../storage/safetyStore';
import type { OutboxRecord, SiteHeadRecord, SiteJqlContribution } from '../storage/safetyStore';
import {
  REDACTED_ISSUE_LABEL,
  collectRestrictedIdentities,
  maskReferences,
  redactAuditEvents,
  redactDeviceLockSummaryForUser,
  redactResilienceReportForUser,
  redactSimopsPlan,
  redactSimulationForUser,
  redactSiteViewForUser,
  redactSwitchingRunbookForUser,
  sanitizeText,
} from './redactionService';

export interface PermitGateResult {
  gateDecision: 'ALLOW' | 'BLOCK' | 'UNKNOWN';
  permitState: PermitState;
  lockCount: number;
  backfeedCount: number;
  blockingReason: string;
  witnessPath: string;
  auditHash: string;
  snapshotRevision: number;
}

export interface GroupLockboxInspectionResult {
  siteId?: Id;
  devices: DeviceLockSummary[];
  summary: string;
  snapshotRevision: number;
}

export interface ListedSiteInfo {
  siteId: Id;
  name: string;
  presetId: string;
  projectKey: string;
  revision: number;
  activePermitCount: number;
  blockedPermitCount: number;
}

export interface MopAuditStepInput {
  deviceId: Id;
  desiredPosition: 'OPEN' | 'CLOSED';
  stepLabel?: string;
}

export interface MopAuditStepVerdict {
  stepIndex: number;
  deviceId: Id;
  desiredPosition: 'OPEN' | 'CLOSED';
  stepLabel?: string;
  verdict: 'PASS' | 'BLOCKED' | 'UNKNOWN';
  blockingPermitCount: number;
  blockingIssueKeys: string[];
  witnessPath: string;
  bleedBlowoutHazards: string[];
  lockConflictCount: number;
  decayNote?: string;
  summary: string;
}

export interface MopSequenceAuditResult {
  siteId: Id;
  verdict: 'PASS' | 'BLOCKED' | 'UNKNOWN';
  failedStepIndex: number;
  stepVerdicts: MopAuditStepVerdict[];
  witnessPath: string;
  blockingPermitCount: number;
  blockingIssueKeys: string[];
  safeAlternativeDeviceId: string;
  safeAlternativePath: string;
  summary: string;
  snapshotRevision: number;
}

export interface StageRemediationInput {
  siteId?: Id;
  issueKey?: string;
  remediationType: StagedRemediationDraft['remediationType'];
  rationale: string;
  confirmStage: boolean;
  payload?: Record<string, unknown>;
  /** Closed-loop Rovo/MCP proposal, re-verified server-side through `simulateSwitchAction` before staging. */
  switchProposal?: { deviceId: Id; desiredPosition: 'OPEN' | 'CLOSED'; restoreTargetNodeId?: Id };
}

export interface StageRemediationResult {
  staged: boolean;
  draft?: StagedRemediationDraft;
  reason?: string;
  verification?: StagedActionVerification;
}

export interface IssueContextLozengeStatus {
  status: {
    type: 'lozenge';
    value: {
      label: string;
      type: 'success' | 'removed' | 'new' | 'moved' | 'inprogress' | 'default';
    };
  };
}

export class SafetyCommandError extends Error {
  readonly code: ResolverErrorPayload['code'];
  readonly details?: Record<string, unknown>;
  constructor(
    code: ResolverErrorPayload['code'],
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'SafetyCommandError';
    this.code = code;
    this.details = details;
  }
}

export interface SafetyEngineDeps {
  computeTopologyHash: typeof computeTopologyHash;
  validateTopology: typeof validateTopology;
  parseTopologyJson: typeof parseTopologyJson;
  serializeTopologyJson: typeof serializeTopologyJson;
  parseTopologyCsv: typeof parseTopologyCsv;
  serializeTopologyCsv: typeof serializeTopologyCsv;
  evaluateReachability: typeof evaluateReachability;
  formatWitnessPath: typeof formatWitnessPath;
  computeMinimumIsolation: typeof computeMinimumIsolation;
  simulateSwitchAction: typeof simulateSwitchAction;
  evaluateAndRepairSimops: typeof evaluateAndRepairSimops;
  evaluatePermit: typeof evaluatePermit;
  evaluateAllPermits: typeof evaluateAllPermits;
  buildPermitEntityProperty: typeof buildPermitEntityProperty;
  computeDeviceLockSummary: typeof computeDeviceLockSummary;
  computeAllDeviceLocks: typeof computeAllDeviceLocks;
  validatePersonalLockRelease: typeof validatePersonalLockRelease;
  getDistinctActiveLockCountForPermit: typeof getDistinctActiveLockCountForPermit;
  buildHall4Fixture: typeof buildHall4Fixture;
  buildProcess200Fixture: typeof buildProcess200Fixture;
  buildMicrogrid500Fixture?: typeof buildMicrogrid500Fixture;
  analyzeN1Resilience?: typeof analyzeN1Resilience;
  composeSwitchingRunbook?: typeof composeSwitchingRunbook;
  presetPermitBlueprints: Record<'hall-4' | 'process-200', PresetPermitBlueprint[]> &
    Partial<Record<PresetId, PresetPermitBlueprint[]>>;
}

export interface SafetyCommandServiceDeps {
  store?: SafetyStore;
  jira?: JiraAdapter;
  engine?: Partial<SafetyEngineDeps>;
  now?: () => Date;
}

const DEFAULT_ENGINE_DEPS: SafetyEngineDeps = {
  computeTopologyHash,
  validateTopology,
  parseTopologyJson,
  serializeTopologyJson,
  parseTopologyCsv,
  serializeTopologyCsv,
  evaluateReachability,
  formatWitnessPath,
  computeMinimumIsolation,
  simulateSwitchAction,
  evaluateAndRepairSimops,
  evaluatePermit,
  evaluateAllPermits,
  buildPermitEntityProperty,
  computeDeviceLockSummary,
  computeAllDeviceLocks,
  validatePersonalLockRelease,
  getDistinctActiveLockCountForPermit,
  buildHall4Fixture,
  buildProcess200Fixture,
  buildMicrogrid500Fixture,
  analyzeN1Resilience,
  composeSwitchingRunbook,
  presetPermitBlueprints: PRESET_PERMIT_BLUEPRINTS,
};

function sanitizeSiteSlug(raw: string): string {
  const cleaned = raw.toLowerCase().replace(/[^a-z0-9_-]/g, '');
  return cleaned.length > 0 ? cleaned.slice(0, 20) : 'site';
}

function formatDueDateIso(anchorIso: string, endMinute: number): string {
  const anchorMs = Date.parse(anchorIso);
  const baseMs = Number.isFinite(anchorMs) ? anchorMs : Date.now();
  const targetDate = new Date(baseMs + endMinute * 60_000);
  return targetDate.toISOString().slice(0, 10);
}

function buildSiteJqlContributionFromEvaluations(
  snapshot: SiteSnapshot,
  evaluations: Record<Id, PermitEvaluation>,
  deviceLocks: Record<Id, DeviceLockSummary>,
  updatedAt: string,
): SiteJqlContribution {
  const permitIdToIssueId = new Map<Id, string>();
  for (const permit of Object.values(snapshot.permits)) {
    permitIdToIssueId.set(permit.id, permit.jiraIssueId);
  }

  const sharingLock: Record<Id, string[]> = {};
  for (const [deviceId, summary] of Object.entries(deviceLocks)) {
    const issueIds = new Set<string>();
    for (const lock of summary.activePersonalLocks) {
      for (const pid of lock.permitIds) {
        const jiraId = permitIdToIssueId.get(pid);
        if (jiraId) issueIds.add(jiraId);
      }
    }
    if (issueIds.size > 0) {
      sharingLock[deviceId] = [...issueIds].sort().slice(0, 900);
    }
  }

  const backfeedSet = new Set<string>();
  const unverifiedSet = new Set<string>();
  for (const ev of Object.values(evaluations)) {
    if (ev.backfeedCount > 0 || ev.effectiveState === 'BACKFEED_BLOCKED') {
      backfeedSet.add(ev.jiraIssueId);
    }
    if (
      !ev.zeroEnergyVerified &&
      (ev.effectiveState === 'DRAFT' ||
        ev.effectiveState === 'ISOLATION_LOCKED' ||
        ev.effectiveState === 'UNKNOWN_UNVERIFIED')
    ) {
      unverifiedSet.add(ev.jiraIssueId);
    }
  }

  return {
    sharingLock,
    backfeedHazard: [...backfeedSet].sort().slice(0, 900),
    unverifiedIsolation: [...unverifiedSet].sort().slice(0, 900),
    updatedAt,
  };
}

/** Receipt retry state persisted in `ze-outbox` (never in the authoritative snapshot). */
interface OutboxReceiptState {
  status: 'POSTED' | 'FAILED';
  milestone: PermitEvidenceMilestone;
  receiptId: string;
  permitId: Id;
  attempts: number;
  lastAttemptAt: string;
  commentId?: string;
  error?: string;
  receipt: PermitEvidenceReceipt;
}

const OUTBOX_RECONCILE_LIMIT = 50;
const awaitsJiraReconcile = (record: OutboxRecord) => record.status !== 'SYNCED';

const switchActionLabel = (actions: SwitchAction[]) =>
  actions.map((a) => `${a.desiredPosition === 'CLOSED' ? 'Close' : 'Open'} ${a.deviceId}`).join(' → ');

/** Deterministic statutory milestone receipt derived from the committed snapshot, evaluation and audit event. */
export function buildPermitEvidenceReceipt(
  snapshot: SiteSnapshot,
  evaluation: PermitEvaluation,
  event: AuditEventRecord,
  milestone: PermitEvidenceMilestone,
  notes: string[] = [],
): PermitEvidenceReceipt {
  const permit = snapshot.permits[evaluation.permitId];
  const residualMeters = snapshot.topology.residuals
    .filter((r) => permit.scope.residualIds.includes(r.id))
    .flatMap((r) => r.meterIds);
  const meterIds = [...new Set([...permit.scope.requiredMeterIds, ...residualMeters])].sort();
  const evidence = meterIds.flatMap((meterId) => {
    const scoped = (snapshot.meters[meterId] ?? []).filter((e) =>
      e.isolationEpoch === permit.isolationEpoch && 'permitId' in e && e.permitId === permit.id);
    const latest = scoped.sort((a, b) => (a.measuredAt < b.measuredAt ? -1 : a.measuredAt > b.measuredAt ? 1 : 0)).at(-1);
    return latest
      ? [{ meterId, reading: latest.reading, unit: latest.unit, measuredAt: latest.measuredAt, instrumentId: latest.instrumentId }]
      : [];
  });
  return {
    receiptId: `RCPT-${milestone}-${event.eventHash.slice(0, 16)}`,
    milestone,
    siteId: snapshot.siteId,
    permitId: permit.id,
    issueKey: permit.issueKey,
    targetNodeId: permit.scope.targetNodeId,
    actorDisplayName: event.body.actorDisplayName ?? event.body.actor,
    occurredAt: event.body.timestamp,
    eventSequence: event.sequence,
    eventHash: event.eventHash,
    previousHash: event.body.previousHash,
    snapshotRevision: snapshot.revision,
    topologyHash: snapshot.topologyHash,
    effectiveState: evaluation.effectiveState,
    zeroEnergyVerified: evaluation.zeroEnergyVerified,
    lockCount: evaluation.lockCount,
    proofDigest: evaluation.gate?.proofDigest ?? (evaluation.certificate?.sufficient ? evaluation.certificate.proofDigest : null),
    isolatorIds: [...new Set(permit.isolationRequirements.filter((r) => r.purpose === 'ISOLATE').map((r) => r.deviceId))].sort(),
    evidence,
    notes,
  };
}

function permitsAffectedByLocks(before: SiteSnapshot, next: SiteSnapshot, permitId: Id, deviceIds: Id[]) {
  const devices = new Set(deviceIds);
  const ids = new Set([permitId]);
  for (const permit of Object.values(next.permits)) {
    if (permit.isolationEpoch !== before.permits[permit.id].isolationEpoch ||
        requiredDevices(permit).some(id => devices.has(id))) ids.add(permit.id);
  }
  for (const claim of activeClaims(next)) {
    if (devices.has(next.equipmentLocks[claim.equipmentLockId].deviceId)) ids.add(claim.permitId);
  }
  return [...ids];
}

export class SafetyCommandService {
  private readonly store: SafetyStore;
  private readonly jira: JiraAdapter;
  private readonly engine: SafetyEngineDeps;
  private readonly now: () => Date;

  constructor(deps: SafetyCommandServiceDeps = {}) {
    this.store = deps.store ?? defaultSafetyStore;
    this.jira = deps.jira ?? defaultJiraAdapter;
    this.engine = {
      ...DEFAULT_ENGINE_DEPS,
      ...(deps.engine ?? {}),
    };
    this.now = deps.now ?? (() => new Date());
  }

  private nowIso(): string {
    return this.now().toISOString();
  }

  /**
   * Checks whether `commandId` was already committed before evaluating state-dependent guards,
   * guaranteeing true idempotent replay (or IDEMPOTENCY_CONFLICT) even after state transitions.
   */
  private async checkIdempotentReplay(
    siteId: Id,
    commandId: Id,
    requestHash: string,
  ): Promise<{ replayed: true; eventType: string; details?: Record<string, unknown> } | { replayed: false }> {
    const existing = await this.store.getCommandReceipt(siteId, commandId);
    if (!existing) return { replayed: false };
    if (existing.requestHash !== requestHash) {
      throw new SafetyStoreError(
        'IDEMPOTENCY_CONFLICT',
        `Command ${commandId} on site ${siteId} was already committed with a different payload hash`,
      );
    }
    return { replayed: true, eventType: existing.result.event.body.eventType, details: existing.result.event.body.details };
  }

  private async requirePermitAccess(permit: Permit): Promise<void> {
    const live = (await this.jira.bulkFetchLiveIssues([permit.jiraIssueId]))[permit.jiraIssueId];
    if (!live?.accessible || live.issueId !== permit.jiraIssueId) {
      throw new SafetyCommandError('FORBIDDEN', 'Jira issue is inaccessible or restricted.');
    }
  }

  private async refreshJql(): Promise<void> {
    try {
      await this.jira.refreshJqlPrecomputations(await this.store.getJqlIndex());
    } catch {
      // Jira cache refresh is best effort after the authoritative KVS commit.
    }
  }

  private async syncJqlAndProjections(
    snapshot: SiteSnapshot,
    head: SiteHeadRecord,
    commandId: Id,
    permitIds?: Id[],
    receipt?: PermitEvidenceReceipt,
  ): Promise<ProjectionResult[]> {
    const ts = this.nowIso();
    const evaluations = this.engine.evaluateAllPermits(snapshot, { nowIso: ts });
    const deviceLocks = this.engine.computeAllDeviceLocks(snapshot);

    const contrib = buildSiteJqlContributionFromEvaluations(snapshot, evaluations, deviceLocks, ts);
    await this.store.updateJqlIndexForSite(snapshot.siteId, contrib);
    await this.refreshJql();

    const projDeps = {
      evaluatePermitFn: this.engine.evaluatePermit,
      buildPropertyFn: this.engine.buildPermitEntityProperty,
    };

    const results = await projectAllPermitsToJira(this.jira, snapshot, head.eventHash, ts, projDeps, permitIds);
    const receiptOutcome = receipt
      ? await this.postEvidenceReceipt(snapshot.permits[receipt.permitId]?.jiraIssueId, receipt, ts, 1)
      : undefined;

    const hasConflict = results.some((r) => r.status === 'SYNC_CONFLICT');
    const hasFailure = results.some((r) => r.status === 'SYNC_FAILED') || receiptOutcome?.status === 'FAILED';
    const outboxStatus = hasConflict ? 'SYNC_CONFLICT' : hasFailure ? 'SYNC_FAILED' : 'SYNCED';

    await this.store.updateOutboxStatus(snapshot.siteId, commandId, outboxStatus, {
      projectionResults: results,
      syncedAt: ts,
      ...(receiptOutcome ? { receipt: receiptOutcome } : {}),
    });

    return results;
  }

  /**
   * Best-effort, non-blocking ADF evidence receipt (`asUser()`, existing `write:jira-work` scope). Failures never
   * roll back the authoritative KVS commit; they are recorded in `ze-outbox` for `reconcilePendingOutbox`.
   * Forge OAuth challenges are still rethrown so the user can grant consent and replay idempotently.
   */
  private async postEvidenceReceipt(
    jiraIssueId: string | undefined,
    receipt: PermitEvidenceReceipt,
    ts: string,
    attempt: number,
  ): Promise<OutboxReceiptState> {
    const base = { milestone: receipt.milestone, receiptId: receipt.receiptId, permitId: receipt.permitId, attempts: attempt, receipt };
    if (!jiraIssueId) return { ...base, status: 'FAILED', error: 'Permit no longer bound to a Jira issue.', lastAttemptAt: ts };
    try {
      const posted = await this.jira.postPermitEvidenceComment(jiraIssueId, receipt);
      return { ...base, status: 'POSTED', ...(posted.commentId ? { commentId: posted.commentId } : {}), lastAttemptAt: ts };
    } catch (err) {
      if (isForgeAuthChallenge(err)) throw err;
      return { ...base, status: 'FAILED', error: err instanceof Error ? err.message : String(err), lastAttemptAt: ts };
    }
  }

  private milestoneReceipt(
    snapshot: SiteSnapshot,
    permitId: Id,
    event: AuditEventRecord,
    milestone: PermitEvidenceMilestone,
    notes: string[] = [],
  ): PermitEvidenceReceipt | undefined {
    if (!snapshot.permits[permitId]) return undefined;
    const evaluation = this.engine.evaluatePermit(snapshot, permitId, { nowIso: event.body.timestamp });
    return buildPermitEvidenceReceipt(snapshot, evaluation, event, milestone, notes);
  }

  private computeActiveDriftAlerts(
    snapshot: SiteSnapshot,
    evaluations: Record<Id, PermitEvaluation>,
    events: AuditEventRecord[],
  ): DriftAlertSummary[] {
    const permitByKey = new Map(Object.values(snapshot.permits).map((p) => [p.issueKey, p]));
    const latestByIssueKey = new Map<string, DriftAlertSummary>();

    for (let i = events.length - 1; i >= 0; i -= 1) {
      const ev = events[i];
      if (ev.body.eventType !== 'DRIFT_DETECTED') continue;
      const issueKey = ev.body.issueKey;
      if (!issueKey || latestByIssueKey.has(issueKey)) continue;
      const permit = permitByKey.get(issueKey);
      if (!permit) continue;
      const evaluation = evaluations[permit.id];
      if (!evaluation) continue;

      const details = ev.body.details ?? {};
      const statusCategoryKey =
        typeof details.statusCategoryKey === 'string'
          ? details.statusCategoryKey.toLowerCase()
          : 'indeterminate';
      const stillDrifting =
        statusCategoryKey === 'done'
          ? evaluation.lockCount > 0 || evaluation.hasActiveHazard || permit.phase !== 'RESTORED'
          : !evaluation.zeroEnergyVerified || evaluation.hasActiveHazard;

      if (!stillDrifting) continue;

      latestByIssueKey.set(issueKey, {
        eventSequence: ev.sequence,
        eventHash: ev.eventHash,
        issueKey,
        permitId: permit.id,
        equipmentId: ev.body.equipmentId ?? permit.scope.targetNodeId,
        jiraStatusName: typeof details.statusName === 'string' ? details.statusName : undefined,
        effectiveState: evaluation.effectiveState,
        summary: ev.body.summary,
        detectedAt: ev.body.timestamp,
      });
    }

    return [...latestByIssueKey.values()];
  }

  private async buildSiteView(
    snapshot: SiteSnapshot,
    head: SiteHeadRecord,
    liveJiraIssuesOverride?: Record<string, JiraIssueLiveStatus>,
    options?: { nowIso?: string; recentEvents?: AuditEventRecord[] },
  ): Promise<SiteViewPayload> {
    const ts = options?.nowIso ?? this.nowIso();
    const observedReachability = this.engine.evaluateReachability(snapshot, 'OBSERVED', {
      nowIso: ts,
    });
    const proofReachability = this.engine.evaluateReachability(snapshot, 'PROOF', {
      nowIso: ts,
    });
    const rawPermitEvaluations = this.engine.evaluateAllPermits(snapshot, { nowIso: ts });
    const rawDeviceLocks = this.engine.computeAllDeviceLocks(snapshot);
    const rawSimopsPlan = this.engine.evaluateAndRepairSimops(snapshot);

    const permitIssueIds = Object.values(snapshot.permits).map((p) => p.jiraIssueId);
    const [liveJiraIssues, stagedDrafts, recentEvents] = await Promise.all([
      liveJiraIssuesOverride
        ? Promise.resolve(liveJiraIssuesOverride)
        : permitIssueIds.length > 0
          ? this.jira.bulkFetchLiveIssues(permitIssueIds)
          : Promise.resolve({} as Record<string, JiraIssueLiveStatus>),
      this.store.listStagedDrafts(snapshot.siteId),
      options?.recentEvents
        ? Promise.resolve(options.recentEvents)
        : head.revision > 0
          ? this.store.getRecentEvents(snapshot.siteId, 50)
          : Promise.resolve([] as AuditEventRecord[]),
    ]);

    const activeDriftAlerts = this.computeActiveDriftAlerts(
      snapshot,
      rawPermitEvaluations,
      recentEvents,
    );

    return redactSiteViewForUser({
      snapshot,
      observedReachability,
      proofReachability,
      permitEvaluations: rawPermitEvaluations,
      deviceLocks: rawDeviceLocks,
      simopsPlan: rawSimopsPlan,
      liveJiraIssues,
      stagedDrafts,
      headEventHash: head.eventHash,
      eventCount: head.revision,
      activeDriftAlerts,
      evaluatedAt: ts,
      residualDecay: residualDecayStatuses(snapshot, Date.parse(ts)),
    });
  }

  async listCompatibleProjects(): Promise<CompatibleProjectsResponse> {
    const discovery = await this.jira.discoverCompatibleProjects();
    return {
      compatibleProjects: discovery.projects,
      filteredProjectNotes: discovery.filteredNotes,
    };
  }

  private async requireSiteCoordinator(snapshot: SiteSnapshot, accountId: Id, actionLabel: string): Promise<void> {
    const coordinators = new Set<Id>();
    if (snapshot.coordinatorId) coordinators.add(snapshot.coordinatorId);
    for (const box of Object.values(snapshot.lockboxes)) {
      if (box.coordinatorId) coordinators.add(box.coordinatorId);
    }
    for (const permit of Object.values(snapshot.permits)) {
      if (permit.coordinatorId) coordinators.add(permit.coordinatorId);
    }
    if (coordinators.size === 0) {
      const firstEvent = await this.store.getEvent(snapshot.siteId, 1);
      if (firstEvent?.body.actor) coordinators.add(firstEvent.body.actor);
    }
    if (coordinators.size > 0 && !coordinators.has(accountId)) {
      throw new SafetyCommandError(
        'FORBIDDEN',
        `Only an authorized site coordinator may perform ${actionLabel} on ${snapshot.siteId}.`,
      );
    }
  }

  async getBootstrap(req: {
    projectKey?: string;
    issueKey?: string;
    siteId?: Id;
    includeProjects?: boolean;
  }): Promise<BootstrapResponse> {
    // 1. Fetch current user and site IDs first; defer 150-call project discovery unless requested or no sites exist.
    const [currentUser, siteIds] = await Promise.all([
      this.jira.getCurrentUser(),
      this.store.listSiteIds(),
    ]);
    const shouldDiscoverProjects =
      req.includeProjects === true || (req.includeProjects !== false && siteIds.length === 0);
    const discovery = shouldDiscoverProjects
      ? await this.jira.discoverCompatibleProjects()
      : { projects: [], filteredNotes: [] };

    const ts = this.nowIso();
    const sites: SiteSummary[] = [];
    const loadedById = new Map<Id, { snapshot: SiteSnapshot; head: SiteHeadRecord }>();

    // 2. Load each site once and compute lightweight summaries (skip Menger certificates & 100k-branch SIMOPS).
    const loadedEntries = await Promise.all(
      siteIds.map(async (sid) => ({ sid, loaded: await this.store.loadSiteSnapshot(sid) })),
    );
    for (const { sid, loaded } of loadedEntries) {
      if (!loaded) continue;
      loadedById.set(sid, loaded);
      const { snapshot, head } = loaded;
      const evals = this.engine.evaluateAllPermits(snapshot, { nowIso: ts, includeCertificate: false });
      const simops = this.engine.evaluateAndRepairSimops(snapshot, { maxBranches: 0 });
      const evalList = Object.values(evals);

      sites.push({
        siteId: snapshot.siteId,
        name: snapshot.topology.name,
        projectKey: snapshot.projectKey,
        isExample: snapshot.isExample,
        revision: head.revision,
        permitCount: Object.keys(snapshot.permits).length,
        verifiedCount: evalList.filter((e) => e.zeroEnergyVerified).length,
        activeLockCount: Object.values(snapshot.personalLocks).filter((l) => !l.removedAt).length,
        hazardCount: evalList.filter((e) => e.hasActiveHazard).length,
        simopsConflictCount: simops.initialConflicts.length,
        headEventHash: head.eventHash,
      });
    }

    let boundPermitForIssue: BootstrapResponse['boundPermitForIssue'];
    if (req.issueKey) {
      const binding =
        (await this.store.getIssueBindingByKey(req.issueKey)) ??
        (await this.store.getIssueBinding(req.issueKey));
      if (binding) {
        const loaded = loadedById.get(binding.siteId) ?? (await this.store.loadSiteSnapshot(binding.siteId));
        const live = (await this.jira.bulkFetchLiveIssues([binding.jiraIssueId]))[binding.jiraIssueId];
        if (live?.accessible && live.issueId === binding.jiraIssueId && loaded?.snapshot.permits[binding.permitId]) {
          const evaluation = this.engine.evaluatePermit(loaded.snapshot, binding.permitId, {
            nowIso: ts,
          });
          boundPermitForIssue = {
            siteId: binding.siteId,
            permitId: binding.permitId,
            evaluation,
          };
        }
      }
    }

    const activeSiteId =
      req.siteId ??
      boundPermitForIssue?.siteId ??
      (req.projectKey ? sites.find((s) => s.projectKey === req.projectKey)?.siteId : undefined) ??
      sites[0]?.siteId;

    // 3. Reuse the already-loaded active site snapshot instead of reloading it from KVS a second time.
    const activeLoaded = activeSiteId ? loadedById.get(activeSiteId) : undefined;
    const activeSite = activeLoaded
      ? await this.buildSiteView(activeLoaded.snapshot, activeLoaded.head)
      : undefined;

    return {
      currentUser,
      sites,
      compatibleProjects: discovery.projects,
      filteredProjectNotes: discovery.filteredNotes,
      activeSite,
      boundPermitForIssue,
    };
  }

  async getSiteState(req: { siteId: Id; includeOutbox?: boolean }): Promise<SiteViewPayload> {
    const loaded = await this.store.loadSiteSnapshot(req.siteId);
    if (!loaded) {
      throw new SafetyCommandError('NOT_FOUND', `Site ${req.siteId} not found`);
    }
    const view = await this.buildSiteView(loaded.snapshot, loaded.head);
    if (req.includeOutbox) {
      const listings = await this.store.listOutboxRecords(req.siteId, OUTBOX_RECONCILE_LIMIT);
      view.failedOutboxCount = listings.filter(({ record }) => awaitsJiraReconcile(record)).length;
    }
    return view;
  }

  async seedPresetSite(req: SeedPresetRequest): Promise<SeedPresetResponse> {
    const startMs = Date.now();
    if (
      req.presetId !== 'hall-4' &&
      req.presetId !== 'process-200' &&
      req.presetId !== 'microgrid-500'
    ) {
      throw new SafetyCommandError('VALIDATION_ERROR', `Unsupported presetId: ${String(req.presetId)}`);
    }
    if (!req.projectKey || !req.projectKey.trim()) {
      throw new SafetyCommandError('VALIDATION_ERROR', 'projectKey is required');
    }

    const currentUser = await this.jira.getCurrentUser();
    let issueTypeId = req.issueTypeId;
    let projectId: string | undefined;
    if (!issueTypeId) {
      const { projects } = await this.jira.discoverCompatibleProjects();
      const matched = projects.find((p) => p.key === req.projectKey);
      if (!matched) {
        throw new SafetyCommandError(
          'VALIDATION_ERROR',
          `Project ${req.projectKey} is not compatible or lacks required Jira permissions.`,
        );
      }
      issueTypeId = matched.issueTypeId;
      projectId = matched.id;
    }

    const ts = this.nowIso();
    const siteId = `${req.presetId}-${sanitizeSiteSlug(req.projectKey)}-${this.now().getTime().toString(36)}`;
    const buildFixture =
      req.presetId === 'hall-4'
        ? this.engine.buildHall4Fixture
        : req.presetId === 'process-200'
          ? this.engine.buildProcess200Fixture
          : (this.engine.buildMicrogrid500Fixture ?? buildMicrogrid500Fixture);

    const configuredBlueprints = this.engine.presetPermitBlueprints[req.presetId];
    const blueprints =
      configuredBlueprints && configuredBlueprints.length > 0
        ? configuredBlueprints
        : req.presetId === 'microgrid-500'
          ? MICROGRID_500_PERMIT_BLUEPRINTS
          : (configuredBlueprints ?? []);
    const previewSnapshot = buildFixture({
      siteId,
      projectKey: req.projectKey,
      currentUser: { accountId: currentUser.accountId, displayName: currentUser.displayName },
      nowIso: ts,
    });

    const previewEvals = this.engine.evaluateAllPermits(previewSnapshot, { nowIso: ts });
    const propertiesByPermitId: Record<string, JiraPermitEntityProperty> = {};
    for (const bp of blueprints) {
      const ev = previewEvals[bp.permitId];
      if (ev) {
        propertiesByPermitId[bp.permitId] = this.engine.buildPermitEntityProperty(
          previewSnapshot,
          ev,
          GENESIS_HASH,
          ts,
        );
      }
    }

    const created = await this.jira.createPresetIssues(
      req.projectKey,
      issueTypeId,
      blueprints,
      propertiesByPermitId,
    );

    const autoWire = req.autoWireWorkflowGate !== false;
    const workflowGateStatus: WorkflowGateStatus =
      autoWire && typeof this.jira.ensureWorkflowProofGate === 'function'
        ? await this.jira.ensureWorkflowProofGate({
            projectKey: req.projectKey,
            projectId,
            issueTypeId,
          })
        : {
            attached: false,
            mode: 'FALLBACK_DRIFT_ONLY',
            detail: autoWire
              ? 'Workflow gate auto-wiring unavailable on this Jira adapter; DRIFT_DETECTED monitoring remains active.'
              : 'Workflow gate auto-wiring disabled (autoWireWorkflowGate=false); DRIFT_DETECTED monitoring remains active.',
          };

    const useHall4Timeline =
      req.presetId === 'hall-4' && this.engine.buildHall4Fixture === buildHall4Fixture;
    let commitResult!: Awaited<ReturnType<SafetyStore['commitSiteCommand']>>;
    const seededEvents: AuditEventRecord[] = [];
    let finalSnapshot!: SiteSnapshot;

    if (useHall4Timeline) {
      const timeline = buildHall4SeedTimeline({
        siteId,
        projectKey: req.projectKey,
        currentUser: { accountId: currentUser.accountId, displayName: currentUser.displayName },
        jiraIssues: created,
        nowIso: ts,
      });
      let expectedStamp: string | undefined;
      for (let i = 0; i < timeline.length; i += 1) {
        const frame = timeline[i];
        const frameSnap: SiteSnapshot = {
          ...frame.snapshot,
          coordinatorId: currentUser.accountId,
          workflowGateStatus,
        };
        const cmdId = `seed-${siteId}-${frame.commandSuffix}`;
        commitResult = await this.store.commitSiteCommand({
          siteId,
          commandId: cmdId,
          requestHash: hashCanonical({ op: 'seedPresetSite', req, created, frame: i + 1 }),
          createInitial: i === 0,
          ...(i > 0 ? { expectedStamp } : {}),
          nextSnapshot: frameSnap,
          eventDraft: {
            siteId,
            actor: currentUser.accountId,
            actorDisplayName: currentUser.displayName,
            commandId: cmdId,
            eventType: frame.eventType,
            topologyHash: frameSnap.topologyHash,
            evidenceHashes: [],
            summary: frame.summary,
            details: frame.details,
            timestamp: frame.timestamp,
          },
          deferJqlIndex: true,
        });
        expectedStamp = commitResult.head.stamp;
        seededEvents.push(commitResult.event);
        finalSnapshot = frameSnap;
      }
    } else {
      finalSnapshot = {
        ...buildFixture({
          siteId,
          projectKey: req.projectKey,
          currentUser: { accountId: currentUser.accountId, displayName: currentUser.displayName },
          jiraIssues: created,
          nowIso: ts,
        }),
        coordinatorId: currentUser.accountId,
        workflowGateStatus,
      };

      const commandId = `seed-${siteId}`;
      commitResult = await this.store.commitSiteCommand({
        siteId,
        commandId,
        requestHash: hashCanonical({ op: 'seedPresetSite', req, created }),
        createInitial: true,
        nextSnapshot: finalSnapshot,
        eventDraft: {
          siteId,
          actor: currentUser.accountId,
          actorDisplayName: currentUser.displayName,
          commandId,
          eventType: 'SITE_SEEDED',
          topologyHash: finalSnapshot.topologyHash,
          evidenceHashes: [],
          summary: `Seeded ${req.presetId} preset with ${created.length} Jira permit(s) in ${req.projectKey}`,
          details: {
            presetId: req.presetId,
            projectKey: req.projectKey,
            createdIssueKeys: created.map((c) => c.issueKey),
          },
          timestamp: ts,
        },
        deferJqlIndex: true,
      });
      seededEvents.push(commitResult.event);
    }

    const loaded = (await this.store.loadSiteSnapshot(siteId)) ?? {
      snapshot: finalSnapshot,
      head: commitResult.head,
    };

    // Synchronously refresh JQL index with exact domain-computed lock & hazard sets.
    const evaluations = this.engine.evaluateAllPermits(loaded.snapshot, { nowIso: ts });
    const deviceLocks = this.engine.computeAllDeviceLocks(loaded.snapshot);
    await this.store.updateJqlIndexForSite(
      siteId,
      buildSiteJqlContributionFromEvaluations(loaded.snapshot, evaluations, deviceLocks, ts),
    );

    // Project the seeded head event's SHA-256 eventHash onto all seeded Jira permit properties (replacing GENESIS_HASH).
    if (!commitResult.replayed && Object.keys(loaded.snapshot.permits).length > 0) {
      await projectAllPermitsToJira(
        this.jira,
        loaded.snapshot,
        commitResult.head.eventHash,
        ts,
        {
          evaluatePermitFn: this.engine.evaluatePermit,
          buildPropertyFn: this.engine.buildPermitEntityProperty,
        },
      );
    }

    await this.refreshJql();

    // Build liveJiraIssues directly from created issues to keep seed strictly <6s.
    const liveJiraIssues: Record<string, JiraIssueLiveStatus> = {};
    for (const item of created) {
      const bp = blueprints.find((b) => b.permitId === item.permitId);
      liveJiraIssues[item.jiraIssueId] = {
        issueId: item.jiraIssueId,
        issueKey: item.issueKey,
        summary: bp?.summary ?? item.issueKey,
        statusName: 'To Do',
        statusCategoryKey: 'new',
        dueDate: null,
        accessible: true,
      };
    }

    const site = await this.buildSiteView(loaded.snapshot, loaded.head, liveJiraIssues, {
      recentEvents: seededEvents,
    });
    return {
      site,
      createdIssueKeys: created.map((c) => c.issueKey),
      durationMs: Date.now() - startMs,
      workflowGateStatus,
    };
  }

  async cleanupExampleSite(req: CleanupSiteRequest): Promise<CleanupSiteResponse> {
    const startMs = Date.now();
    const currentUser = await this.jira.getCurrentUser();
    const loaded = await this.store.loadSiteSnapshot(req.siteId);
    if (!loaded) {
      throw new SafetyCommandError('NOT_FOUND', `Site ${req.siteId} not found`);
    }

    await this.requireSiteCoordinator(loaded.snapshot, currentUser.accountId, 'example site cleanup');

    if (loaded.snapshot.isExample !== true) {
      throw new SafetyCommandError('FORBIDDEN', 'Cleanup is available only on example sites.');
    }
    const issues = Object.values(loaded.snapshot.permits).map((p) => ({
      jiraIssueId: p.jiraIssueId,
      issueKey: p.issueKey,
      isExample: p.isExample,
    }));

    const { deletedIssueKeys, unboundIssueKeys, skippedIssueKeys } =
      await this.jira.deleteOrUnbindIssues(issues);

    if (!skippedIssueKeys.length) {
      await this.store.deleteSiteData(req.siteId);
      await this.refreshJql();
    }

    return {
      deletedIssueKeys,
      unboundIssueKeys,
      skippedIssueKeys: skippedIssueKeys.map(() => REDACTED_ISSUE_LABEL),
      durationMs: Date.now() - startMs,
    };
  }

  async searchJiraIssues(req: {
    query: string;
    projectKey?: string;
  }): Promise<JiraSearchCandidate[]> {
    return this.jira.searchIssues(req.query, req.projectKey);
  }

  async bindJiraIssue(req: BindJiraIssueRequest): Promise<SiteViewPayload> {
    const currentUser = await this.jira.getCurrentUser();
    const loaded = await this.store.loadSiteSnapshot(req.siteId);
    if (!loaded) {
      throw new SafetyCommandError('NOT_FOUND', `Site ${req.siteId} not found`);
    }
    const { snapshot, head } = loaded;

    const targetNode = snapshot.topology.nodes.find((n) => n.id === req.targetNodeId);
    if (!targetNode) {
      throw new SafetyCommandError(
        'VALIDATION_ERROR',
        `Equipment node ${req.targetNodeId} not found in topology`,
      );
    }

    const live = await this.jira.getIssue(req.issueKey);
    if (!live.accessible) {
      throw new SafetyCommandError(
        live.errorCode === 'FORBIDDEN' ? 'FORBIDDEN' : 'NOT_FOUND',
        `Jira issue ${req.issueKey} is not accessible (${live.errorCode ?? 'NOT_FOUND'})`,
      );
    }

    const existingBinding = await this.store.getIssueBinding(live.issueId);
    if (existingBinding) {
      throw new SafetyCommandError(
        'VALIDATION_ERROR',
        `Jira issue ${live.issueKey} is already bound to permit ${existingBinding.permitId} in site ${existingBinding.siteId}`,
      );
    }

    const ts = this.nowIso();
    const minCut = this.engine.computeMinimumIsolation(snapshot, req.targetNodeId, { nowIso: ts });
    const protectedPorts = targetNode.ports.map((p) => ({ nodeId: targetNode.id, portId: p.id }));
    const protectedPortKeys = new Set(protectedPorts.map((p) => `${p.nodeId}:${p.portId}`));

    const matchingResidualIds = snapshot.topology.residuals
      .filter((r) =>
        r.exposedPorts.some((ep) => protectedPortKeys.has(`${ep.nodeId}:${ep.portId}`)) ||
        protectedPortKeys.has(`${r.reservoir.nodeId}:${r.reservoir.portId}`),
      )
      .map((r) => r.id);

    const requiredMeterIds =
      minCut.meterIds.length > 0
        ? [...minCut.meterIds]
        : snapshot.topology.meters
            .filter((m) =>
              m.covers.some((cp) => protectedPortKeys.has(`${cp.nodeId}:${cp.portId}`)),
            )
            .map((m) => m.id);

    const permitId = `PRM-${live.issueKey.replace(/[^A-Za-z0-9_-]/g, '-')}`;
    // Align the default window to the site's turnaround envelope (480..720) while always admitting the proposal.
    const envelope = turnaroundEnvelope(snapshot);
    const proposedStart = Math.max(0, Math.floor(req.proposedStartMinute));
    const durationMinutes = Math.max(15, Math.floor(req.durationMinutes));
    const newPermit: Permit = {
      id: permitId,
      jiraIssueId: live.issueId,
      issueKey: live.issueKey,
      summary: live.summary || live.issueKey,
      isExample: false,
      phase: 'DRAFT',
      holds: [],
      scope: {
        targetNodeId: req.targetNodeId,
        protectedPorts,
        mandatoryDeviceIds: minCut.isolators.map((i) => i.deviceId),
        requiredMeterIds,
        residualIds: matchingResidualIds,
        zoneIds: [...targetNode.zoneIds],
        hazards: [...req.hazards],
        procedureId: `PROC-${req.targetNodeId}`,
      },
      schedule: {
        durationMinutes,
        releaseMinute: Math.min(envelope.releaseMinute, proposedStart),
        deadlineMinute: Math.max(envelope.deadlineMinute, proposedStart + durationMinutes),
        proposedStart,
        prerequisites: [],
      },
      coordinatorId: currentUser.accountId,
      authorizedWorkerIds: [currentUser.accountId],
      isolationRequirements: [...minCut.isolators, ...minCut.dischargeRequirements],
      topologyHash: snapshot.topologyHash,
      isolationEpoch: Math.max(1, ...matchingResidualIds.map(id => snapshot.residuals[id]?.dischargeEpoch ?? 1)),
      revision: 1,
    };

    const nextSnapshot = structuredClone(snapshot);
    nextSnapshot.permits[permitId] = newPermit;

    const commandId = `bind-${live.issueId}-r${head.revision + 1}`;
    const commitResult = await this.store.commitSiteCommand({
      siteId: req.siteId,
      commandId,
      requestHash: hashCanonical({ op: 'bindJiraIssue', req, issueId: live.issueId }),
      expectedStamp: head.stamp,
      nextSnapshot,
      eventDraft: {
        siteId: req.siteId,
        actor: currentUser.accountId,
        actorDisplayName: currentUser.displayName,
        commandId,
        eventType: 'PERMIT_BOUND',
        issueKey: live.issueKey,
        equipmentId: req.targetNodeId,
        topologyHash: snapshot.topologyHash,
        evidenceHashes: [],
        summary: `Bound Jira issue ${live.issueKey} to equipment ${req.targetNodeId}`,
        details: { permitId, hazards: req.hazards },
        timestamp: ts,
      },
      bindPermitId: permitId,
      outboxPayload: { op: 'bindJiraIssue', permitIds: [permitId] },
      deferJqlIndex: true,
    });

    const latest = (await this.store.loadSiteSnapshot(req.siteId))!;
    if (!commitResult.replayed) {
      await this.syncJqlAndProjections(latest.snapshot, latest.head, commandId, [permitId]);
    }
    return this.buildSiteView(latest.snapshot, latest.head);
  }

  async unbindJiraIssue(req: UnbindJiraIssueRequest): Promise<SiteViewPayload> {
    const currentUser = await this.jira.getCurrentUser();
    const loaded = await this.store.loadSiteSnapshot(req.siteId);
    if (!loaded) {
      throw new SafetyCommandError('NOT_FOUND', `Site ${req.siteId} not found`);
    }
    const { snapshot, head } = loaded;
    const permit = snapshot.permits[req.permitId];
    if (!permit) {
      throw new SafetyCommandError('NOT_FOUND', `Permit ${req.permitId} not found`);
    }
    await this.requirePermitAccess(permit);

    const unreleasedClaims = Object.values(snapshot.claims).filter(
      (c) => c.permitId === permit.id && !c.releasedAt,
    );
    if (unreleasedClaims.length > 0) {
      throw new SafetyCommandError(
        'GUARD_BLOCKED',
        `Cannot unbind ${permit.issueKey} while ${unreleasedClaims.length} active personal lock claim(s) remain affixed. Release personal padlocks first.`,
      );
    }

    if (['WORK_ACTIVE', 'ISOLATION_LOCKED', 'ZERO_ENERGY_VERIFIED'].includes(permit.phase) ||
        Object.values(snapshot.permits).some(p => p.id !== permit.id && p.phase !== 'RESTORED' &&
          p.schedule.prerequisites.includes(permit.id))) {
      throw new SafetyCommandError('GUARD_BLOCKED', 'Cannot unbind a protected permit or a required prerequisite.');
    }

    const nextSnapshot = structuredClone(snapshot);
    delete nextSnapshot.permits[req.permitId];
    for (const other of Object.values(nextSnapshot.permits)) {
      other.schedule.prerequisites = other.schedule.prerequisites.filter(
        (pid) => pid !== req.permitId,
      );
    }

    const ts = this.nowIso();
    const commandId = `unbind-${permit.id}-r${head.revision + 1}`;
    const commitResult = await this.store.commitSiteCommand({
      siteId: req.siteId,
      commandId,
      requestHash: hashCanonical({ op: 'unbindJiraIssue', req }),
      expectedStamp: head.stamp,
      nextSnapshot,
      eventDraft: {
        siteId: req.siteId,
        actor: currentUser.accountId,
        actorDisplayName: currentUser.displayName,
        commandId,
        eventType: 'PERMIT_UNBOUND',
        issueKey: permit.issueKey,
        equipmentId: permit.scope.targetNodeId,
        topologyHash: snapshot.topologyHash,
        evidenceHashes: [],
        summary: `Unbound Jira issue ${permit.issueKey} from ${permit.scope.targetNodeId} (ticket preserved)`,
        timestamp: ts,
      },
    });

    if (!commitResult.replayed) {
      try {
        await this.jira.deleteIssueProperty(permit.jiraIssueId);
      } catch (err) {
        if (isForgeAuthChallenge(err)) throw err;
        // Non-fatal: Jira ticket stays intact even if property deletion fails.
      }
      const latest = (await this.store.loadSiteSnapshot(req.siteId))!;
      const evals = this.engine.evaluateAllPermits(latest.snapshot, { nowIso: ts });
      const locks = this.engine.computeAllDeviceLocks(latest.snapshot);
      await this.store.updateJqlIndexForSite(
        req.siteId,
        buildSiteJqlContributionFromEvaluations(latest.snapshot, evals, locks, ts),
      );
      await this.refreshJql();
      return this.buildSiteView(latest.snapshot, latest.head);
    }

    const latest = (await this.store.loadSiteSnapshot(req.siteId))!;
    return this.buildSiteView(latest.snapshot, latest.head);
  }

  async computeMinCut(req: ComputeMinCutRequest): Promise<IsolationPlan> {
    await this.jira.getCurrentUser();
    const loaded = await this.store.loadSiteSnapshot(req.siteId);
    if (!loaded) {
      throw new SafetyCommandError('NOT_FOUND', `Site ${req.siteId} not found`);
    }
    return this.engine.computeMinimumIsolation(loaded.snapshot, req.equipmentId, {
      nowIso: this.nowIso(),
      ...(req.minBarriers === 2 ? { minBarriers: 2 as const } : {}),
    });
  }

  async simulateSwitch(req: SimulateSwitchRequest): Promise<SimulationResult> {
    const loaded = await this.store.loadSiteSnapshot(req.siteId);
    if (!loaded) {
      throw new SafetyCommandError('NOT_FOUND', `Site ${req.siteId} not found`);
    }

    const raw = this.engine.simulateSwitchAction(loaded.snapshot, req.actions, {
      serviceGoal: req.serviceGoal,
      nowIso: this.nowIso(),
    });

    const issueIds = new Set<string>();
    for (const bp of [...raw.allBlockingPermits, ...raw.newlyExposedPermits]) {
      if (bp.jiraIssueId) issueIds.add(bp.jiraIssueId);
    }

    const liveIssues =
      issueIds.size > 0 ? await this.jira.bulkFetchLiveIssues([...issueIds]) : {};

    return redactSimulationForUser(raw, liveIssues);
  }

  async affixPersonalLock(req: PersonalLockMutationRequest): Promise<SiteViewPayload> {
    const currentUser = await this.jira.getCurrentUser();
    const requestHash = hashCanonical({
      op: 'affixPersonalLock',
      siteId: req.siteId,
      permitId: req.permitId,
      deviceIds: req.deviceIds ? [...new Set(req.deviceIds)].sort() : [],
      actor: currentUser.accountId,
    });
    const replay = await this.checkIdempotentReplay(req.siteId, req.commandId, requestHash);
    if (replay.replayed) {
      const latest = await this.store.loadSiteSnapshot(req.siteId);
      if (!latest) throw new SafetyCommandError('NOT_FOUND', `Site ${req.siteId} not found`);
      return this.buildSiteView(latest.snapshot, latest.head);
    }

    const loaded = await this.store.loadSiteSnapshot(req.siteId);
    if (!loaded) {
      throw new SafetyCommandError('NOT_FOUND', `Site ${req.siteId} not found`);
    }
    const { snapshot } = loaded;
    const permit = snapshot.permits[req.permitId];
    if (!permit) {
      throw new SafetyCommandError('NOT_FOUND', `Permit ${req.permitId} not found`);
    }
    await this.requirePermitAccess(permit);

    if (snapshot.isExample !== true && permit.authorizedWorkerIds.length &&
        permit.coordinatorId !== currentUser.accountId && !permit.authorizedWorkerIds.includes(currentUser.accountId)) {
      throw new SafetyCommandError('FORBIDDEN', 'Only authorized workers may affix a lock to this permit.');
    }

    // OSHA 1910.147(e)(3)(iii): a worker whose padlock was emergency-removed must be informed (and acknowledge)
    // before resuming work at this facility.
    const pendingHolds = pendingReturnToWorkHolds(snapshot, currentUser.accountId);
    if (pendingHolds.length) {
      throw new SafetyCommandError(
        'GUARD_BLOCKED',
        `OSHA 1910.147(e)(3)(iii) return-to-work hold: ${currentUser.displayName} must acknowledge emergency lock removal(s) [${pendingHolds.map((r) => r.id).join(', ')}] via acknowledgeEmergencyRemoval before affixing a new personal lock.`,
        { pendingRemovalIds: pendingHolds.map((r) => r.id) },
      );
    }

    const targetDeviceIds =
      req.deviceIds && req.deviceIds.length > 0
        ? [...new Set(req.deviceIds)]
        : permit.isolationRequirements
            .filter((r) => r.purpose === 'ISOLATE')
            .map((r) => r.deviceId);

    if (targetDeviceIds.length === 0) {
      throw new SafetyCommandError(
        'VALIDATION_ERROR',
        `No isolation devices specified for permit ${permit.issueKey}`,
      );
    }

    const nodeById = new Map(snapshot.topology.nodes.map((n) => [n.id, n]));
    for (const devId of targetDeviceIds) {
      const node = nodeById.get(devId);
      if (!node || !node.device || !node.device.lockable || !node.device.approvedIsolationDevice) {
        throw new SafetyCommandError(
          'GUARD_BLOCKED',
          `Device ${devId} is not an approved lockable isolation device`,
        );
      }
      const obs = snapshot.observations[devId];
      if (obs && (obs.fault !== 'NONE' || obs.position === 'FAILED_OPEN')) {
        throw new SafetyCommandError(
          'GUARD_BLOCKED',
          `Cannot affix lock to faulted device ${devId} (fault=${obs.fault}, position=${obs.position})`,
        );
      }
    }

    const ts = this.nowIso();
    const nextSnapshot = structuredClone(snapshot);
    const nextPermit = nextSnapshot.permits[req.permitId];

    // Use existing lockbox or initialize primary site lockbox.
    let lockbox: GroupLockbox | undefined = Object.values(nextSnapshot.lockboxes)[0];
    if (!lockbox) {
      lockbox = {
        id: `LB-${req.siteId}`,
        label: `${nextSnapshot.topology.name} Group Lockbox`,
        coordinatorId: nextPermit.coordinatorId,
        equipmentLockIds: [],
        personalLockIds: [],
      };
      nextSnapshot.lockboxes[lockbox.id] = lockbox;
    }

    // Reuse existing active personal lock for this worker in the group lockbox (deduplicated OSHA lockbox).
    let personalLock: PersonalLock | undefined = Object.values(nextSnapshot.personalLocks).find(
      (pl) =>
        !pl.removedAt &&
        pl.holderAccountId === currentUser.accountId &&
        pl.boxId === lockbox!.id,
    );
    if (!personalLock) {
      const serial = `ZE-${hashCanonical(`${req.siteId}:${currentUser.accountId}`).slice(0, 6).toUpperCase()}`;
      personalLock = {
        id: `PL-${currentUser.accountId}-${lockbox.id}`,
        serial,
        holderAccountId: currentUser.accountId,
        holderDisplayName: currentUser.displayName,
        boxId: lockbox.id,
        appliedAt: ts,
      };
      nextSnapshot.personalLocks[personalLock.id] = personalLock;
      if (!lockbox.personalLockIds.includes(personalLock.id)) {
        lockbox.personalLockIds.push(personalLock.id);
      }
    }

    const lockedDeviceIds: Id[] = [];
    for (const devId of targetDeviceIds) {
      const node = nodeById.get(devId)!;
      const isoPos = node.device!.isolationPosition;
      const lockedState = isoPos === 'OPEN' ? 'LOCKED_OPEN' : 'LOCKED_CLOSED';

      let eqLock: EquipmentLock | undefined = Object.values(nextSnapshot.equipmentLocks).find(
        (el) => !el.removedAt && el.deviceId === devId && el.boxId === lockbox!.id,
      );
      if (!eqLock) {
        eqLock = {
          id: `EQ-${devId}-${lockbox.id}`,
          deviceId: devId,
          securedPosition: isoPos,
          boxId: lockbox.id,
          appliedBy: currentUser.accountId,
          appliedAt: ts,
        };
        nextSnapshot.equipmentLocks[eqLock.id] = eqLock;
        if (!lockbox.equipmentLockIds.includes(eqLock.id)) {
          lockbox.equipmentLockIds.push(eqLock.id);
        }
      }

      const prevObs = nextSnapshot.observations[devId];
      nextSnapshot.observations[devId] = {
        deviceId: devId,
        position: lockedState,
        fault: prevObs?.fault ?? 'NONE',
        observedAt: ts,
        observedBy: currentUser.accountId,
        revision: (prevObs?.revision ?? 0) + 1,
      };

      const existingClaim = Object.values(nextSnapshot.claims).find(
        (c) =>
          !c.releasedAt &&
          c.permitId === nextPermit.id &&
          c.equipmentLockId === eqLock!.id &&
          c.personalLockId === personalLock!.id,
      );
      if (!existingClaim) {
        const claimId = `CLM-${nextPermit.id}-${eqLock.id}-${personalLock.id}`;
        const claim: ProtectionClaim = {
          id: claimId,
          permitId: nextPermit.id,
          equipmentLockId: eqLock.id,
          personalLockId: personalLock.id,
          workerAccountId: currentUser.accountId,
        };
        nextSnapshot.claims[claimId] = claim;
      }

      lockedDeviceIds.push(devId);
    }

    if (!nextPermit.authorizedWorkerIds.includes(currentUser.accountId)) {
      nextPermit.authorizedWorkerIds.push(currentUser.accountId);
    }

    // Advance DRAFT -> ISOLATION_LOCKED if all required isolators now have active claims.
    if (nextPermit.phase === 'DRAFT') {
      const requiredIsolators = nextPermit.isolationRequirements.filter(
        (r) => r.purpose === 'ISOLATE',
      );
      const allLocked = requiredIsolators.every((reqIso) =>
        Object.values(nextSnapshot.claims).some((c) => {
          if (c.permitId !== nextPermit.id || c.releasedAt) return false;
          const el = nextSnapshot.equipmentLocks[c.equipmentLockId];
          const pl = nextSnapshot.personalLocks[c.personalLockId];
          return Boolean(el && !el.removedAt && el.deviceId === reqIso.deviceId && pl && !pl.removedAt);
        }),
      );
      if (allLocked && requiredIsolators.length > 0) {
        nextPermit.phase = 'ISOLATION_LOCKED';
        nextPermit.revision += 1;
      }
    }

    invalidateExposedEvidence(snapshot, nextSnapshot, Date.parse(ts));
    const permitIds = permitsAffectedByLocks(snapshot, nextSnapshot, permit.id, lockedDeviceIds);
    const commitResult = await this.store.commitSiteCommand({
      siteId: req.siteId,
      commandId: req.commandId,
      requestHash,
      expectedStamp: req.expectedStamp,
      nextSnapshot,
      eventDraft: {
        siteId: req.siteId,
        actor: currentUser.accountId,
        actorDisplayName: currentUser.displayName,
        commandId: req.commandId,
        eventType: 'PADLOCK_AFFIXED',
        issueKey: nextPermit.issueKey,
        equipmentId: nextPermit.scope.targetNodeId,
        topologyHash: nextSnapshot.topologyHash,
        evidenceHashes: [hashCanonical({ personalLockId: personalLock.id, lockedDeviceIds })],
        summary: `${currentUser.displayName} affixed personal padlock ${personalLock.serial} for ${nextPermit.issueKey} on [${lockedDeviceIds.join(', ')}]`,
        details: { personalLockId: personalLock.id, deviceIds: lockedDeviceIds },
        timestamp: ts,
      },
      outboxPayload: { op: 'affixPersonalLock', permitIds },
      deferJqlIndex: true,
    });

    const latest = (await this.store.loadSiteSnapshot(req.siteId))!;
    if (!commitResult.replayed) {
      await this.syncJqlAndProjections(latest.snapshot, latest.head, req.commandId, permitIds);
    }
    return this.buildSiteView(latest.snapshot, latest.head);
  }

  async releasePersonalLock(req: PersonalLockMutationRequest): Promise<SiteViewPayload> {
    const currentUser = await this.jira.getCurrentUser();
    const requestHash = hashCanonical({
      op: 'releasePersonalLock',
      siteId: req.siteId,
      permitId: req.permitId,
      deviceIds: req.deviceIds ?? [],
      actor: currentUser.accountId,
    });
    const replay = await this.checkIdempotentReplay(req.siteId, req.commandId, requestHash);
    if (replay.replayed) {
      const latest = await this.store.loadSiteSnapshot(req.siteId);
      if (!latest) throw new SafetyCommandError('NOT_FOUND', `Site ${req.siteId} not found`);
      return this.buildSiteView(latest.snapshot, latest.head);
    }

    const loaded = await this.store.loadSiteSnapshot(req.siteId);
    if (!loaded) {
      throw new SafetyCommandError('NOT_FOUND', `Site ${req.siteId} not found`);
    }
    const { snapshot } = loaded;
    const permit = snapshot.permits[req.permitId];
    if (!permit) {
      throw new SafetyCommandError('NOT_FOUND', `Permit ${req.permitId} not found`);
    }
    await this.requirePermitAccess(permit);

    // OSHA 29 CFR 1910.147(e)(3): worker may release ONLY their own personal padlock.
    const releaseCheck = this.engine.validatePersonalLockRelease(
      snapshot,
      req.permitId,
      currentUser.accountId,
      req.deviceIds,
    );
    if (!releaseCheck.allowed) {
      throw new SafetyCommandError(
        'GUARD_BLOCKED',
        releaseCheck.reasons.join('; ') ||
          'Personal padlock release blocked by OSHA 1910.147(e)(3)',
        { reasons: releaseCheck.reasons },
      );
    }

    const ts = this.nowIso();
    const nextSnapshot = structuredClone(snapshot);
    const filterDeviceSet = req.deviceIds?.length ? new Set(req.deviceIds) : undefined;

    const releasedClaimIds: Id[] = [];
    const releasedDeviceIds: Id[] = [];
    for (const claimId of releaseCheck.claimIds) {
      const claim = nextSnapshot.claims[claimId];
      if (!claim || claim.releasedAt) continue;
      if (claim.workerAccountId !== currentUser.accountId) continue;
      if (filterDeviceSet) {
        const eqLock = nextSnapshot.equipmentLocks[claim.equipmentLockId];
        if (!eqLock || !filterDeviceSet.has(eqLock.deviceId)) continue;
      }
      claim.releasedAt = ts;
      releasedClaimIds.push(claimId);
      releasedDeviceIds.push(nextSnapshot.equipmentLocks[claim.equipmentLockId].deviceId);
    }

    if (releasedClaimIds.length === 0) {
      throw new SafetyCommandError(
        'GUARD_BLOCKED',
        `No active personal padlock claims owned by ${currentUser.displayName} matched for release on ${permit.issueKey}`,
      );
    }

    const removedPersonalLockIds: Id[] = [];
    for (const plId of releaseCheck.personalLockIds) {
      const pl = nextSnapshot.personalLocks[plId];
      if (!pl || pl.removedAt || pl.holderAccountId !== currentUser.accountId) continue;
      const stillReferencedElsewhere = Object.values(nextSnapshot.claims).some(
        (c) => !c.releasedAt && c.personalLockId === plId,
      );
      if (!stillReferencedElsewhere) {
        pl.removedAt = ts;
        removedPersonalLockIds.push(plId);
      }
    }

    invalidateExposedEvidence(snapshot, nextSnapshot, Date.parse(ts));
    const permitIds = permitsAffectedByLocks(snapshot, nextSnapshot, permit.id, releasedDeviceIds);
    const commitResult = await this.store.commitSiteCommand({
      siteId: req.siteId,
      commandId: req.commandId,
      requestHash,
      expectedStamp: req.expectedStamp,
      nextSnapshot,
      eventDraft: {
        siteId: req.siteId,
        actor: currentUser.accountId,
        actorDisplayName: currentUser.displayName,
        commandId: req.commandId,
        eventType: 'PADLOCK_RELEASED',
        issueKey: permit.issueKey,
        equipmentId: permit.scope.targetNodeId,
        topologyHash: nextSnapshot.topologyHash,
        evidenceHashes: [hashCanonical({ releasedClaimIds, removedPersonalLockIds })],
        summary: `${currentUser.displayName} released personal lock claim(s) for ${permit.issueKey}`,
        details: { releasedClaimIds, removedPersonalLockIds },
        timestamp: ts,
      },
      outboxPayload: { op: 'releasePersonalLock', permitIds },
      deferJqlIndex: true,
    });

    const latest = (await this.store.loadSiteSnapshot(req.siteId))!;
    if (!commitResult.replayed) {
      await this.syncJqlAndProjections(latest.snapshot, latest.head, req.commandId, permitIds);
    }
    return this.buildSiteView(latest.snapshot, latest.head);
  }

  async toggleBleedValve(req: ToggleBleedValveRequest): Promise<SiteViewPayload> {
    const currentUser = await this.jira.getCurrentUser();
    const requestHash = hashCanonical({
      op: 'toggleBleedValve',
      siteId: req.siteId,
      deviceId: req.deviceId,
      desiredPosition: req.desiredPosition,
      actor: currentUser.accountId,
    });
    const replay = await this.checkIdempotentReplay(req.siteId, req.commandId, requestHash);
    if (replay.replayed) {
      const latest = await this.store.loadSiteSnapshot(req.siteId);
      if (!latest) throw new SafetyCommandError('NOT_FOUND', `Site ${req.siteId} not found`);
      return this.buildSiteView(latest.snapshot, latest.head);
    }

    const loaded = await this.store.loadSiteSnapshot(req.siteId);
    if (!loaded) {
      throw new SafetyCommandError('NOT_FOUND', `Site ${req.siteId} not found`);
    }
    const { snapshot } = loaded;
    const node = snapshot.topology.nodes.find((n) => n.id === req.deviceId);
    if (!node || node.kind !== 'BLEED_VALVE') {
      throw new SafetyCommandError(
        'VALIDATION_ERROR',
        `Device ${req.deviceId} is not a bleed valve`,
      );
    }

    const currentObs = snapshot.observations[req.deviceId];
    if (currentObs && currentObs.fault !== 'NONE') {
      throw new SafetyCommandError(
        'GUARD_BLOCKED',
        `Bleed valve ${req.deviceId} has active fault ${currentObs.fault} and cannot be operated`,
      );
    }

    // OSHA 29 CFR 1910.147(d)(3)-(5) Bleed-Under-Pressure Guard:
    // Never open a bleed/discharge valve while any primary energy source reaches its reservoir in Gproof or Gobs.
    if (req.desiredPosition === 'OPEN') {
      const affectedResiduals = snapshot.topology.residuals.filter((r) =>
        r.bleedDeviceIds.includes(req.deviceId),
      );
      if (affectedResiduals.length > 0) {
        const gProof = expandGraph(snapshot, 'PROOF');
        const gObs = expandGraph(snapshot, 'OBSERVED');
        const proofPrimary = flood(gProof, gProof.primary);
        const obsPrimary = flood(gObs, gObs.primary);
        for (const residual of affectedResiduals) {
          const resKey = portKey(residual.reservoir);
          if (proofPrimary.has(resKey) || obsPrimary.has(resKey)) {
            throw new SafetyCommandError(
              'GUARD_BLOCKED',
              `Cannot open bleed valve ${req.deviceId} while primary energy reaches reservoir ${residual.id} — isolate upstream source first per OSHA 1910.147(d)(3)-(5).`,
              {
                deviceId: req.deviceId,
                residualId: residual.id,
                proofPrimaryReached: proofPrimary.has(resKey),
                observedPrimaryReached: obsPrimary.has(resKey),
              },
            );
          }
        }
      }
    }

    const ts = this.nowIso();
    const nextSnapshot = structuredClone(snapshot);
    nextSnapshot.observations[req.deviceId] = {
      deviceId: req.deviceId,
      position: req.desiredPosition,
      fault: 'NONE',
      observedAt: ts,
      observedBy: currentUser.accountId,
      revision: (currentObs?.revision ?? 0) + 1,
    };

    // Update affected residual bleed metadata — energizedLatch stays true until exact "0.0" meter proof!
    for (const residual of nextSnapshot.topology.residuals) {
      if (!residual.bleedDeviceIds.includes(req.deviceId)) continue;
      const existingState = nextSnapshot.residuals[residual.id] ?? {
        residualId: residual.id,
        energizedLatch: true,
        dischargeEpoch: 1,
      };
      if (req.desiredPosition === 'OPEN') {
        nextSnapshot.residuals[residual.id] = {
          ...existingState,
          lastBledAt: ts,
          lastBledBy: currentUser.accountId,
        };
      } else if (residual.reaccumulationPossible) {
        nextSnapshot.residuals[residual.id] = {
          ...existingState,
          energizedLatch: true,
        };
      }
    }

    invalidateExposedEvidence(snapshot, nextSnapshot, Date.parse(ts));
    const commitResult = await this.store.commitSiteCommand({
      siteId: req.siteId,
      commandId: req.commandId,
      requestHash,
      expectedStamp: req.expectedStamp,
      nextSnapshot,
      eventDraft: {
        siteId: req.siteId,
        actor: currentUser.accountId,
        actorDisplayName: currentUser.displayName,
        commandId: req.commandId,
        eventType: req.desiredPosition === 'OPEN' ? 'BLEED_VENTED' : 'BLEED_CLOSED',
        equipmentId: req.deviceId,
        topologyHash: nextSnapshot.topologyHash,
        evidenceHashes: [hashCanonical({ deviceId: req.deviceId, position: req.desiredPosition })],
        summary: `${currentUser.displayName} set bleed valve ${req.deviceId} to ${req.desiredPosition}`,
        details: { deviceId: req.deviceId, position: req.desiredPosition },
        timestamp: ts,
      },
      outboxPayload: { op: 'toggleBleedValve', deviceId: req.deviceId },
      deferJqlIndex: true,
    });

    const latest = (await this.store.loadSiteSnapshot(req.siteId))!;
    if (!commitResult.replayed) {
      await this.syncJqlAndProjections(latest.snapshot, latest.head, req.commandId);
    }
    return this.buildSiteView(latest.snapshot, latest.head);
  }

  async recordMeterEvidence(req: RecordMeterEvidenceRequest): Promise<SiteViewPayload> {
    const currentUser = await this.jira.getCurrentUser();
    const requestHash = hashCanonical({
      op: 'recordMeterEvidence',
      siteId: req.siteId,
      permitId: req.permitId,
      meterId: req.meterId,
      reading: req.reading,
      instrumentId: req.instrumentId,
      ...(req.liveDeadLiveCheck ? { liveDeadLiveCheck: req.liveDeadLiveCheck } : {}),
      actor: currentUser.accountId,
    });
    const replay = await this.checkIdempotentReplay(req.siteId, req.commandId, requestHash);
    if (replay.replayed) {
      if (replay.eventType === 'METER_LIVE_DETECTED') {
        throw new SafetyCommandError(
          'GUARD_BLOCKED',
          `Live energy previously detected on meter ${req.meterId} (${req.reading}). Zero-energy verification refused.`,
          { eventType: 'METER_LIVE_DETECTED', meterId: req.meterId, reading: req.reading },
        );
      }
      if (replay.eventType === 'EVIDENCE_IMPLAUSIBLE') {
        throw new SafetyCommandError(
          'EVIDENCE_IMPLAUSIBLE',
          String(replay.details?.explanation ?? `Zero reading on ${req.meterId} was physically implausible.`),
          { ...(replay.details ?? {}), eventType: 'EVIDENCE_IMPLAUSIBLE' },
        );
      }
      const latest = await this.store.loadSiteSnapshot(req.siteId);
      if (!latest) throw new SafetyCommandError('NOT_FOUND', `Site ${req.siteId} not found`);
      return this.buildSiteView(latest.snapshot, latest.head);
    }

    const loaded = await this.store.loadSiteSnapshot(req.siteId);
    if (!loaded) {
      throw new SafetyCommandError('NOT_FOUND', `Site ${req.siteId} not found`);
    }
    const { snapshot } = loaded;
    const permit = snapshot.permits[req.permitId];
    if (!permit) {
      throw new SafetyCommandError('NOT_FOUND', `Permit ${req.permitId} not found`);
    }
    await this.requirePermitAccess(permit);
    const meter = snapshot.topology.meters.find((m) => m.id === req.meterId);
    if (!meter) {
      throw new SafetyCommandError('VALIDATION_ERROR', `Meter ${req.meterId} not found in topology`);
    }

    if (!permit.scope.requiredMeterIds.includes(meter.id)) {
      throw new SafetyCommandError('VALIDATION_ERROR', 'Meter is outside this permit’s required scope.');
    }
    const parsed = parseCanonicalDecimal(req.reading, meter.precision);
    if (!parsed || parsed.negative) {
      throw new SafetyCommandError(
        'VALIDATION_ERROR',
        `Meter reading "${req.reading}" must be a non-negative canonical decimal with at most ${meter.precision} decimal place(s) (e.g. "0.0")`,
      );
    }

    if (parsed.isExactZero && (req.reading.startsWith('-') || parsed.fractionalPart.length !== meter.precision)) {
      throw new SafetyCommandError('VALIDATION_ERROR', `Zero must have exactly ${meter.precision} decimal places.`);
    }
    const ts = this.nowIso();
    const validUntil = new Date(this.now().getTime() + meter.maximumAgeSeconds * 1000).toISOString();
    let validatedLdl: MeterEvidence['liveDeadLiveCheck'];
    if (req.liveDeadLiveCheck) {
      const ldl = req.liveDeadLiveCheck;
      if (!ldl.knownLiveSourceLabel || !ldl.knownLiveSourceLabel.trim()) {
        throw new SafetyCommandError(
          'VALIDATION_ERROR',
          'liveDeadLiveCheck.knownLiveSourceLabel is required.',
        );
      }
      if (ldl.unit !== meter.unit) {
        throw new SafetyCommandError(
          'VALIDATION_ERROR',
          `liveDeadLiveCheck.unit (${ldl.unit}) must match meter unit (${meter.unit}).`,
        );
      }
      const pre = parseCanonicalDecimal(ldl.preTestLiveReading, meter.precision);
      const dead = parseCanonicalDecimal(ldl.targetDeadReading, meter.precision);
      const post = parseCanonicalDecimal(ldl.postTestLiveReading, meter.precision);
      if (!pre || pre.negative || pre.isExactZero || !post || post.negative || post.isExactZero) {
        throw new SafetyCommandError(
          'VALIDATION_ERROR',
          'NFPA 70E Live-Dead-Live check requires positive known-live pre-test and post-test readings.',
        );
      }
      if (!dead || dead.negative) {
        throw new SafetyCommandError(
          'VALIDATION_ERROR',
          'liveDeadLiveCheck.targetDeadReading must be a valid non-negative decimal reading.',
        );
      }
      validatedLdl = {
        knownLiveSourceLabel: ldl.knownLiveSourceLabel.trim(),
        preTestLiveReading: ldl.preTestLiveReading,
        targetDeadReading: ldl.targetDeadReading,
        postTestLiveReading: ldl.postTestLiveReading,
        unit: ldl.unit,
        verifiedAt: ldl.verifiedAt ?? ts,
      };
    }
    const evidence: MeterEvidence & { permitId: Id } = {
      permitId: permit.id,
      id: `MTR-${req.meterId}-${req.commandId}`,
      meterId: req.meterId,
      reading: req.reading,
      unit: meter.unit,
      measuredAt: ts,
      verifiedBy: currentUser.accountId,
      verifiedByName: currentUser.displayName,
      instrumentId: req.instrumentId,
      procedureId: meter.procedureId,
      isolationEpoch: permit.isolationEpoch,
      topologyHash: snapshot.topologyHash,
      validUntil,
      ...(validatedLdl ? { liveDeadLiveCheck: validatedLdl } : {}),
    };
    const evidenceHash = hashCanonical(evidence);

    // NON-ZERO READING (> 0): Log METER_LIVE_DETECTED to tamper-evident ledger and refuse verification!
    if (!parsed.isExactZero) {
      const liveSnapshot = structuredClone(snapshot);
      liveSnapshot.meters[req.meterId] = [...(liveSnapshot.meters[req.meterId] ?? []), evidence];
      invalidateExposedEvidence(snapshot, liveSnapshot, Date.parse(ts), meter.id);

      const commitResult = await this.store.commitSiteCommand({
        siteId: req.siteId,
        commandId: req.commandId,
        requestHash,
        expectedStamp: req.expectedStamp,
        nextSnapshot: liveSnapshot,
        eventDraft: {
          siteId: req.siteId,
          actor: currentUser.accountId,
          actorDisplayName: currentUser.displayName,
          commandId: req.commandId,
          eventType: 'METER_LIVE_DETECTED',
          issueKey: permit.issueKey,
          equipmentId: req.meterId,
          topologyHash: liveSnapshot.topologyHash,
          evidenceHashes: [evidenceHash],
          summary: `LIVE ENERGY DETECTED on ${meter.label}: ${req.reading} ${meter.unit} — zero-energy verification refused`,
          details: {
            meterId: req.meterId,
            reading: req.reading,
            unit: meter.unit,
            instrumentId: req.instrumentId,
          },
          timestamp: ts,
        },
        outboxPayload: { op: 'recordMeterEvidence', permitIds: Object.keys(snapshot.permits), liveDetected: true },
        deferJqlIndex: true,
      });

      if (!commitResult.replayed) {
        const latest = (await this.store.loadSiteSnapshot(req.siteId))!;
        await this.syncJqlAndProjections(latest.snapshot, latest.head, req.commandId);
      }

      throw new SafetyCommandError(
        'GUARD_BLOCKED',
        `Live energy detected on ${meter.label}: ${req.reading} ${meter.unit} (> 0). Zero-energy verification refused and logged to audit ledger.`,
        {
          eventType: 'METER_LIVE_DETECTED',
          meterId: req.meterId,
          reading: req.reading,
          unit: meter.unit,
        },
      );
    }

    const coveredResiduals = snapshot.topology.residuals.filter((r) =>
      r.meterIds.includes(req.meterId),
    );
    for (const residual of coveredResiduals) {
      const closedBleeds = residual.bleedDeviceIds.filter((bleedId) => {
        const obs = snapshot.observations[bleedId];
        return !obs || obs.position !== 'OPEN' || obs.fault !== 'NONE';
      });
      if (closedBleeds.length > 0) {
        throw new SafetyCommandError(
          'GUARD_BLOCKED',
          `Cannot verify zero energy on ${meter.label} while bleed valve(s) [${closedBleeds.join(', ')}] for ${residual.label} remain closed or faulted.`,
          { residualId: residual.id, closedBleeds },
        );
      }
    }

    // Physics-checked decay gate: an exact zero before modeled stored energy can have decayed below the meter's
    // display resolution is physically implausible — refuse it and append an audited EVIDENCE_IMPLAUSIBLE event.
    const implausible = implausibleZeroResidual(snapshot, meter, Date.parse(ts));
    if (implausible) {
      const { residual, decay, bleedOpenedAt } = implausible;
      const details = {
        meterId: req.meterId,
        reading: req.reading,
        unit: meter.unit,
        instrumentId: req.instrumentId,
        residualId: residual.id,
        dischargeKind: residual.discharge!.kind,
        bleedOpenedAt: new Date(bleedOpenedAt).toISOString(),
        earliestZeroAt: decay.earliestZeroAt,
        remainingSeconds: decay.remainingSeconds,
        modeledResidualValue: decay.modeledResidualValue,
        explanation: decay.explanation,
      };
      await this.store.commitSiteCommand({
        siteId: req.siteId,
        commandId: req.commandId,
        requestHash,
        expectedStamp: req.expectedStamp,
        nextSnapshot: structuredClone(snapshot),
        eventDraft: {
          siteId: req.siteId,
          actor: currentUser.accountId,
          actorDisplayName: currentUser.displayName,
          commandId: req.commandId,
          eventType: 'EVIDENCE_IMPLAUSIBLE',
          issueKey: permit.issueKey,
          equipmentId: req.meterId,
          topologyHash: snapshot.topologyHash,
          evidenceHashes: [evidenceHash],
          summary: `EVIDENCE IMPLAUSIBLE on ${meter.label}: "${req.reading}" ${meter.unit} refused — ${residual.id} still models ${decay.modeledResidualValue} ${residual.unit} (${decay.remainingSeconds} s until ${decay.earliestZeroAt})`,
          details,
          timestamp: ts,
        },
        deferJqlIndex: true,
      });
      throw new SafetyCommandError('EVIDENCE_IMPLAUSIBLE', decay.explanation, { eventType: 'EVIDENCE_IMPLAUSIBLE', ...details });
    }

    const nextSnapshot = structuredClone(snapshot);
    nextSnapshot.meters[req.meterId] = [...(nextSnapshot.meters[req.meterId] ?? []), evidence];

    for (const residual of coveredResiduals) {
      const state = nextSnapshot.residuals[residual.id];
      if (state && state.dischargeEpoch === permit.isolationEpoch && state.lastBledAt &&
          residual.meterIds.every(id => freshZero(nextSnapshot, id, permit.isolationEpoch,
            Date.parse(ts), Date.parse(state.lastBledAt!), permit.id))) {
        state.energizedLatch = false;
      }
    }

    const nextPermit = nextSnapshot.permits[permit.id];
    nextPermit.holds = nextPermit.holds.filter(h => h !== 'BACKFEED_BLOCKED');
    const evalAfter = this.engine.evaluatePermit(nextSnapshot, permit.id, { nowIso: ts });
    if (permit.holds.includes('BACKFEED_BLOCKED')) {
      if (evalAfter.backfeedWitnesses.length || permit.scope.residualIds.some(id => !snapshot.residuals[id]?.lastBledAt)) {
        throw new SafetyCommandError('GUARD_BLOCKED', 'Re-establish isolation and bleed before taking new readings.');
      }
      if (!evalAfter.zeroEnergyVerified && !evalAfter.canTransitionTo.ZERO_ENERGY_VERIFIED.allowed) {
        nextPermit.holds = permit.holds;
      }
    }
    if (
      nextSnapshot.permits[permit.id].phase === 'ISOLATION_LOCKED' &&
      evalAfter.canTransitionTo.ZERO_ENERGY_VERIFIED?.allowed
    ) {
      nextSnapshot.permits[permit.id].phase = 'ZERO_ENERGY_VERIFIED';
      nextSnapshot.permits[permit.id].revision += 1;
    }

    const commitResult = await this.store.commitSiteCommand({
      siteId: req.siteId,
      commandId: req.commandId,
      requestHash,
      expectedStamp: req.expectedStamp,
      nextSnapshot,
      eventDraft: {
        siteId: req.siteId,
        actor: currentUser.accountId,
        actorDisplayName: currentUser.displayName,
        commandId: req.commandId,
        eventType: 'METER_VERIFIED',
        issueKey: permit.issueKey,
        equipmentId: req.meterId,
        topologyHash: nextSnapshot.topologyHash,
        evidenceHashes: [evidenceHash],
        summary: `Verified ${req.reading} ${meter.unit} on ${meter.label} for ${permit.issueKey} (${req.instrumentId})`,
        details: {
          meterId: req.meterId,
          reading: req.reading,
          unit: meter.unit,
          instrumentId: req.instrumentId,
          ...(validatedLdl ? { liveDeadLiveCheck: validatedLdl } : {}),
        },
        timestamp: ts,
      },
      outboxPayload: { op: 'recordMeterEvidence', permitIds: Object.keys(snapshot.permits) },
      deferJqlIndex: true,
    });

    const latest = (await this.store.loadSiteSnapshot(req.siteId))!;
    if (!commitResult.replayed) {
      const becameVerified = permit.phase === 'ISOLATION_LOCKED' && latest.snapshot.permits[permit.id]?.phase === 'ZERO_ENERGY_VERIFIED';
      const receipt = becameVerified
        ? this.milestoneReceipt(latest.snapshot, permit.id, commitResult.event, 'ZERO_ENERGY_VERIFIED',
          [`Final verification meter ${req.meterId} (${req.instrumentId})`])
        : undefined;
      await this.syncJqlAndProjections(latest.snapshot, latest.head, req.commandId, undefined, receipt);
    }
    return this.buildSiteView(latest.snapshot, latest.head);
  }

  async transitionPermitPhase(req: TransitionPermitRequest): Promise<SiteViewPayload> {
    const currentUser = await this.jira.getCurrentUser();
    const requestHash = hashCanonical({
      op: 'transitionPermitPhase',
      siteId: req.siteId,
      permitId: req.permitId,
      targetPhase: req.targetPhase,
      actor: currentUser.accountId,
    });
    const replay = await this.checkIdempotentReplay(req.siteId, req.commandId, requestHash);
    if (replay.replayed) {
      const latest = await this.store.loadSiteSnapshot(req.siteId);
      if (!latest) throw new SafetyCommandError('NOT_FOUND', `Site ${req.siteId} not found`);
      return this.buildSiteView(latest.snapshot, latest.head);
    }

    const loaded = await this.store.loadSiteSnapshot(req.siteId);
    if (!loaded) {
      throw new SafetyCommandError('NOT_FOUND', `Site ${req.siteId} not found`);
    }
    const { snapshot } = loaded;
    const permit = snapshot.permits[req.permitId];
    if (!permit) {
      throw new SafetyCommandError('NOT_FOUND', `Permit ${req.permitId} not found`);
    }
    await this.requirePermitAccess(permit);

    const ts = this.nowIso();
    const evaluation = this.engine.evaluatePermit(snapshot, req.permitId, { nowIso: ts });
    const guard = evaluation.canTransitionTo[req.targetPhase];
    if (!guard || !guard.allowed) {
      throw new SafetyCommandError(
        'GUARD_BLOCKED',
        guard?.reasons?.join('; ') ||
          evaluation.blockingReasons.join('; ') ||
          `Transition from ${permit.phase} to ${req.targetPhase} blocked by OSHA 1910.147 guard`,
        {
          currentPhase: permit.phase,
          targetPhase: req.targetPhase,
          reasons: guard?.reasons ?? evaluation.blockingReasons,
        },
      );
    }

    const nextSnapshot = structuredClone(snapshot);
    nextSnapshot.permits[req.permitId].phase = req.targetPhase;
    nextSnapshot.permits[req.permitId].revision += 1;

    const commitResult = await this.store.commitSiteCommand({
      siteId: req.siteId,
      commandId: req.commandId,
      requestHash,
      expectedStamp: req.expectedStamp,
      nextSnapshot,
      eventDraft: {
        siteId: req.siteId,
        actor: currentUser.accountId,
        actorDisplayName: currentUser.displayName,
        commandId: req.commandId,
        eventType: 'PERMIT_PHASE_TRANSITIONED',
        issueKey: permit.issueKey,
        equipmentId: permit.scope.targetNodeId,
        topologyHash: nextSnapshot.topologyHash,
        evidenceHashes: [],
        summary: `Transitioned ${permit.issueKey} from ${permit.phase} to ${req.targetPhase}`,
        details: { fromPhase: permit.phase, toPhase: req.targetPhase },
        timestamp: ts,
      },
      outboxPayload: { op: 'transitionPermitPhase', permitIds: [permit.id] },
      deferJqlIndex: true,
    });

    const latest = (await this.store.loadSiteSnapshot(req.siteId))!;
    if (!commitResult.replayed) {
      const milestone = (['ZERO_ENERGY_VERIFIED', 'WORK_ACTIVE', 'RESTORED'] as const).find((p) => p === req.targetPhase);
      const receipt = milestone
        ? this.milestoneReceipt(latest.snapshot, permit.id, commitResult.event, milestone, [`Transitioned from ${permit.phase}`])
        : undefined;
      await this.syncJqlAndProjections(latest.snapshot, latest.head, req.commandId, [permit.id], receipt);
    }
    return this.buildSiteView(latest.snapshot, latest.head);
  }

  async optimizeSimops(
    req: OptimizeSimopsRequest,
    internalRequestHashOverride?: string,
  ): Promise<{ plan: SimopsPlan; site?: SiteViewPayload; syncWarnings?: string[] }> {
    let currentUserForCommit: { accountId: string; displayName: string } | undefined;
    let commitRequestHash: string | undefined;

    if (req.commit && req.commandId) {
      currentUserForCommit = await this.jira.getCurrentUser();
      commitRequestHash =
        internalRequestHashOverride ??
        hashCanonical({
          op: 'optimizeSimops',
          siteId: req.siteId,
          commit: true,
          actor: currentUserForCommit.accountId,
        });
      const replay = await this.checkIdempotentReplay(
        req.siteId,
        req.commandId,
        commitRequestHash,
      );
      if (replay.replayed) {
        const latest = await this.store.loadSiteSnapshot(req.siteId);
        if (!latest) throw new SafetyCommandError('NOT_FOUND', `Site ${req.siteId} not found`);
        const site = await this.buildSiteView(latest.snapshot, latest.head);
        return { plan: site.simopsPlan, site, syncWarnings: [] };
      }
    }

    const loaded = await this.store.loadSiteSnapshot(req.siteId);
    if (!loaded) {
      throw new SafetyCommandError('NOT_FOUND', `Site ${req.siteId} not found`);
    }
    const { snapshot, head } = loaded;
    const plan = this.engine.evaluateAndRepairSimops(snapshot);

    const live = await this.jira.bulkFetchLiveIssues(Object.values(snapshot.permits).map(p => p.jiraIssueId));
    const visiblePlan = redactSimopsPlan(plan, snapshot, live);
    if (!req.commit) {
      return { plan: visiblePlan };
    }

    const currentUser = currentUserForCommit ?? (await this.jira.getCurrentUser());
    await this.requireSiteCoordinator(snapshot, currentUser.accountId, 'SIMOPS schedule commit');

    if (plan.status !== 'OPTIMAL' && plan.status !== 'FEASIBLE_UNPROVEN') {
      throw new SafetyCommandError(
        'GUARD_BLOCKED',
        `Cannot commit SIMOPS schedule: solver returned ${plan.status}`,
      );
    }

    const ts = this.nowIso();
    const nextSnapshot = structuredClone(snapshot);
    const updatedAllocations: Array<{ jiraIssueId: string; endMinute: number }> = [];

    for (const alloc of plan.after) {
      const permit = nextSnapshot.permits[alloc.permitId];
      if (!permit || alloc.fixed) continue;
      if (permit.schedule.proposedStart !== alloc.startMinute) {
        if (!live[permit.jiraIssueId]?.accessible || live[permit.jiraIssueId].issueId !== permit.jiraIssueId) {
          throw new SafetyCommandError('FORBIDDEN', 'Cannot reschedule a restricted Jira issue.');
        }
        permit.schedule.proposedStart = alloc.startMinute;
        permit.revision += 1;
        updatedAllocations.push({
          jiraIssueId: permit.jiraIssueId,
          endMinute: alloc.endMinute,
        });
      }
    }

    const commandId = req.commandId ?? `simops-r${head.revision + 1}`;
    const expectedStamp = req.expectedStamp ?? head.stamp;
    const requestHash =
      commitRequestHash ??
      hashCanonical({
        op: 'optimizeSimops',
        siteId: req.siteId,
        commit: true,
        actor: currentUser.accountId,
      });

    const commitResult = await this.store.commitSiteCommand({
      siteId: req.siteId,
      commandId,
      requestHash,
      expectedStamp,
      nextSnapshot,
      eventDraft: {
        siteId: req.siteId,
        actor: currentUser.accountId,
        actorDisplayName: currentUser.displayName,
        commandId,
        eventType: 'SIMOPS_OPTIMIZED',
        topologyHash: nextSnapshot.topologyHash,
        evidenceHashes: [hashCanonical(plan.after)],
        summary: `Committed SIMOPS repair (${plan.initialConflicts.length} → ${plan.repairedConflicts.length} collisions, makespan ${plan.optimalMakespanMinutes}m)`,
        details: {
          initialConflicts: plan.initialConflicts.length,
          repairedConflicts: plan.repairedConflicts.length,
          optimalMakespanMinutes: plan.optimalMakespanMinutes,
        },
        timestamp: ts,
      },
      outboxPayload: { op: 'optimizeSimops' },
      deferJqlIndex: true,
    });

    const latest = (await this.store.loadSiteSnapshot(req.siteId))!;
    const syncWarnings: string[] = [];
    if (!commitResult.replayed) {
      const projections = await this.syncJqlAndProjections(latest.snapshot, latest.head, commandId);
      for (const result of projections) {
        if (result.status === 'SYNCED') continue;
        const visible = Object.values(live).some(issue => issue.accessible && issue.issueKey === result.issueKey);
        syncWarnings.push(`Jira property sync ${result.status} for ${visible ? result.issueKey : REDACTED_ISSUE_LABEL}.`);
      }

      const propertyWarnings = syncWarnings.length;
      for (const item of updatedAllocations) {
        try {
          const dueDate = formatDueDateIso(latest.snapshot.turnaroundAnchorIso, item.endMinute);
          await this.jira.updateIssueDueDate(item.jiraIssueId, dueDate);
        } catch (err) {
          if (isForgeAuthChallenge(err)) throw err;
          syncWarnings.push(`Jira due date sync failed for ${live[item.jiraIssueId].issueKey}.`);
        }
      }
      if (syncWarnings.length > propertyWarnings) {
        await this.store.updateOutboxStatus(req.siteId, commandId, 'SYNC_FAILED', { syncWarnings });
      }
    }

    const site = await this.buildSiteView(latest.snapshot, latest.head);
    return { plan: visiblePlan, site, syncWarnings };
  }

  async updateTopology(req: UpdateTopologyRequest): Promise<SiteViewPayload> {
    const currentUser = await this.jira.getCurrentUser();
    const ts = this.nowIso();

    // Branch A: Live fault injection on an existing site.
    if (req.faultInjection) {
      if (!req.siteId) {
        throw new SafetyCommandError('VALIDATION_ERROR', 'siteId is required for fault injection');
      }
      const faultRequestHash = hashCanonical({
        op: 'faultInjection',
        siteId: req.siteId,
        faultInjection: req.faultInjection,
        actor: currentUser.accountId,
      });
      const faultReplay = await this.checkIdempotentReplay(
        req.siteId,
        req.commandId,
        faultRequestHash,
      );
      if (faultReplay.replayed) {
        const latest = await this.store.loadSiteSnapshot(req.siteId);
        if (!latest) throw new SafetyCommandError('NOT_FOUND', `Site ${req.siteId} not found`);
        return this.buildSiteView(latest.snapshot, latest.head);
      }

      const loaded = await this.store.loadSiteSnapshot(req.siteId);
      if (!loaded) {
        throw new SafetyCommandError('NOT_FOUND', `Site ${req.siteId} not found`);
      }
      const { snapshot, head } = loaded;
      await this.requireSiteCoordinator(snapshot, currentUser.accountId, 'fault injection');
      const { deviceId, fault } = req.faultInjection;
      const node = snapshot.topology.nodes.find((n) => n.id === deviceId);
      if (!node?.device) {
        throw new SafetyCommandError('VALIDATION_ERROR', `Device ${deviceId} not found in topology`);
      }

      const nextSnapshot = structuredClone(snapshot);
      const prevObs = nextSnapshot.observations[deviceId];
      let nextPosition = prevObs?.position ?? 'CLOSED';
      let nextFault: 'NONE' | 'STUCK_CLOSED' | 'STUCK_OPEN' = 'NONE';

      if (fault === 'FAILED_OPEN') {
        nextPosition = 'FAILED_OPEN';
        nextFault = 'STUCK_OPEN';
      } else if (fault === 'STUCK_CLOSED') {
        nextPosition = 'CLOSED';
        nextFault = 'STUCK_CLOSED';
      } else if (fault === 'STUCK_OPEN') {
        nextPosition = 'OPEN';
        nextFault = 'STUCK_OPEN';
      } else {
        nextFault = 'NONE';
        if (nextPosition === 'FAILED_OPEN') {
          nextPosition = node.device?.isolationPosition === 'OPEN' ? 'CLOSED' : 'OPEN';
        }
      }

      nextSnapshot.observations[deviceId] = {
        deviceId,
        position: nextPosition,
        fault: nextFault,
        observedAt: ts,
        observedBy: currentUser.accountId,
        revision: (prevObs?.revision ?? 0) + 1,
      };

      invalidateExposedEvidence(snapshot, nextSnapshot, Date.parse(ts));
      const commitResult = await this.store.commitSiteCommand({
        siteId: req.siteId,
        commandId: req.commandId,
        requestHash: faultRequestHash,
        expectedStamp: req.expectedStamp ?? head.stamp,
        nextSnapshot,
        eventDraft: {
          siteId: req.siteId,
          actor: currentUser.accountId,
          actorDisplayName: currentUser.displayName,
          commandId: req.commandId,
          eventType: 'TOPOLOGY_UPDATED',
          equipmentId: deviceId,
          topologyHash: nextSnapshot.topologyHash,
          evidenceHashes: [hashCanonical({ deviceId, fault, nextPosition })],
          summary: `Updated device ${deviceId} fault state to ${fault}`,
          details: { deviceId, fault, position: nextPosition },
          timestamp: ts,
        },
        outboxPayload: { op: 'faultInjection', deviceId },
        deferJqlIndex: true,
      });

      const latest = (await this.store.loadSiteSnapshot(req.siteId))!;
      if (!commitResult.replayed) {
        await this.syncJqlAndProjections(latest.snapshot, latest.head, req.commandId);
      }
      return this.buildSiteView(latest.snapshot, latest.head);
    }

    const updateRequestHash = req.siteId
      ? hashCanonical({
          op: 'updateTopology',
          siteId: req.siteId,
          projectKey: req.projectKey ?? '',
          topology: req.topology ?? null,
          jsonText: req.jsonText ?? null,
          csvText: req.csvText ?? null,
          markVerified: req.markVerified ?? null,
          actor: currentUser.accountId,
        })
      : undefined;

    if (req.siteId && updateRequestHash) {
      const replay = await this.checkIdempotentReplay(req.siteId, req.commandId, updateRequestHash);
      if (replay.replayed) {
        const latest = await this.store.loadSiteSnapshot(req.siteId);
        if (!latest) throw new SafetyCommandError('NOT_FOUND', `Site ${req.siteId} not found`);
        return this.buildSiteView(latest.snapshot, latest.head);
      }
    }

    // Full edits and standalone verification both require a caller-supplied CAS stamp.
    const existingLoaded = req.siteId ? await this.store.loadSiteSnapshot(req.siteId) : undefined;
    if (existingLoaded) {
      await this.requireSiteCoordinator(existingLoaded.snapshot, currentUser.accountId, 'topology update');
    }
    if (existingLoaded && !req.expectedStamp) {
      throw new SafetyCommandError('STALE_SNAPSHOT', 'An expected stamp is required for an existing site.');
    }
    if (!existingLoaded && req.expectedStamp) {
      throw new SafetyCommandError('STALE_SNAPSHOT', 'The site no longer exists.');
    }
    let validation;
    const isImport = Boolean(req.jsonText || req.csvText);
    if (req.jsonText !== undefined) {
      validation = this.engine.parseTopologyJson(req.jsonText);
    } else if (req.csvText !== undefined) {
      validation = this.engine.parseTopologyCsv(req.csvText);
    } else if (req.topology !== undefined) {
      validation = this.engine.validateTopology(req.topology);
    } else if (req.markVerified !== undefined && existingLoaded) {
      validation = this.engine.validateTopology(existingLoaded.snapshot.topology);
    } else {
      throw new SafetyCommandError(
        'VALIDATION_ERROR',
        'Must supply topology, jsonText, csvText, markVerified, or faultInjection',
      );
    }

    if (!validation.ok) {
      throw new SafetyCommandError('VALIDATION_ERROR', validation.errors.join('; '), {
        errors: validation.errors,
      });
    }
    if (req.topology !== undefined || isImport) {
      if (validation.topology.nodes.length > MAX_IMPORT_NODES) {
        throw new SafetyCommandError(
          'VALIDATION_ERROR',
          `Topology exceeds maximum ${MAX_IMPORT_NODES} nodes (${validation.topology.nodes.length} supplied)`,
        );
      }
      const switchCount = countTopologySwitches(validation.topology);
      if (switchCount > MAX_IMPORT_SWITCHES) {
        throw new SafetyCommandError(
          'VALIDATION_ERROR',
          `Topology exceeds maximum ${MAX_IMPORT_SWITCHES} switch/valve devices (${switchCount} supplied)`,
        );
      }
    }

    const validatedTopology: Topology = {
      ...validation.topology,
      // Imported netlists always start unverified until explicitly reviewed.
      verified: isImport
        ? false
        : req.markVerified !== undefined
          ? Boolean(req.markVerified)
          : validation.topology.verified,
    };

    if (existingLoaded) {
      const { snapshot } = existingLoaded;
      const bumpedTopology: Topology = {
        ...validatedTopology,
        revision: snapshot.topology.revision + 1,
      };
      const newTopologyHash = this.engine.computeTopologyHash(bumpedTopology);
      const nextSnapshot = structuredClone(snapshot);
      nextSnapshot.topology = bumpedTopology;
      nextSnapshot.topologyHash = newTopologyHash;

      for (const node of bumpedTopology.nodes) {
        if (node.device && !nextSnapshot.observations[node.id]) {
          nextSnapshot.observations[node.id] = {
            deviceId: node.id,
            position: 'UNKNOWN',
            fault: 'NONE',
            observedAt: ts,
            observedBy: currentUser.accountId,
            revision: 1,
          };
        }
      }

      // Evaluate real physical exposure under the new topology while honoring existing active locks
      // so a topologyHash bump alone does not falsely stamp BACKFEED_BLOCKED onto unaffected permits.
      const exposureProbe = structuredClone(nextSnapshot);
      for (const p of Object.values(exposureProbe.permits)) {
        if (p.topologyHash === snapshot.topologyHash) {
          p.topologyHash = newTopologyHash;
        }
      }
      invalidateExposedEvidence(snapshot, exposureProbe, Date.parse(ts));
      for (const [pid, probePermit] of Object.entries(exposureProbe.permits)) {
        const target = nextSnapshot.permits[pid];
        if (!target) continue;
        target.isolationEpoch = probePermit.isolationEpoch;
        target.revision = probePermit.revision;
        target.holds = [...probePermit.holds];
      }
      nextSnapshot.residuals = exposureProbe.residuals;

      const requestHash =
        updateRequestHash ??
        hashCanonical({
          op: 'updateTopology',
          siteId: snapshot.siteId,
          topologyHash: newTopologyHash,
          isImport,
          actor: currentUser.accountId,
        });

      const commitResult = await this.store.commitSiteCommand({
        siteId: snapshot.siteId,
        commandId: req.commandId,
        requestHash,
        expectedStamp: req.expectedStamp,
        nextSnapshot,
        eventDraft: {
          siteId: snapshot.siteId,
          actor: currentUser.accountId,
          actorDisplayName: currentUser.displayName,
          commandId: req.commandId,
          eventType: 'TOPOLOGY_UPDATED',
          topologyHash: newTopologyHash,
          evidenceHashes: [newTopologyHash],
          summary: `${isImport ? 'Imported' : 'Updated'} topology "${bumpedTopology.name}" (rev ${bumpedTopology.revision}, verified=${String(bumpedTopology.verified)})`,
          details: { topologyRevision: bumpedTopology.revision, verified: bumpedTopology.verified },
          timestamp: ts,
        },
        outboxPayload: { op: 'updateTopology' },
        deferJqlIndex: true,
      });

      const latest = (await this.store.loadSiteSnapshot(snapshot.siteId))!;
      if (!commitResult.replayed) {
        await this.syncJqlAndProjections(latest.snapshot, latest.head, req.commandId);
      }
      return this.buildSiteView(latest.snapshot, latest.head);
    }

    // Create a brand-new custom site.
    const projectKey = req.projectKey?.trim() || 'CUSTOM';
    const siteId =
      req.siteId ??
      `custom-${sanitizeSiteSlug(validatedTopology.id)}-${this.now().getTime().toString(36)}`;
    const newTopologyHash = this.engine.computeTopologyHash(validatedTopology);
    const initialObservations: SiteSnapshot['observations'] = {};
    for (const node of validatedTopology.nodes) {
      if (node.device) {
        initialObservations[node.id] = {
          deviceId: node.id,
          position: node.device.isolationPosition === 'OPEN' ? 'CLOSED' : 'OPEN',
          fault: 'NONE',
          observedAt: ts,
          observedBy: currentUser.accountId,
          revision: 1,
        };
      }
    }
    const initialResiduals: SiteSnapshot['residuals'] = {};
    for (const res of validatedTopology.residuals) {
      initialResiduals[res.id] = {
        residualId: res.id,
        energizedLatch: true,
        dischargeEpoch: 1,
      };
    }

    const initialSnapshot: SiteSnapshot = {
      siteId,
      projectKey,
      isExample: false,
      revision: 1,
      stamp: '',
      topologyHash: newTopologyHash,
      topology: validatedTopology,
      observations: initialObservations,
      residuals: initialResiduals,
      meters: {},
      permits: {},
      lockboxes: {},
      equipmentLocks: {},
      personalLocks: {},
      claims: {},
      turnaroundAnchorIso: ts,
      coordinatorId: currentUser.accountId,
    };

    const requestHash =
      updateRequestHash ??
      hashCanonical({
        op: 'createCustomTopology',
        siteId,
        projectKey,
        topologyHash: newTopologyHash,
        actor: currentUser.accountId,
      });

    await this.store.commitSiteCommand({
      siteId,
      commandId: req.commandId,
      requestHash,
      createInitial: true,
      nextSnapshot: initialSnapshot,
      eventDraft: {
        siteId,
        actor: currentUser.accountId,
        actorDisplayName: currentUser.displayName,
        commandId: req.commandId,
        eventType: 'TOPOLOGY_UPDATED',
        topologyHash: newTopologyHash,
        evidenceHashes: [newTopologyHash],
        summary: `Created custom facility "${validatedTopology.name}" in ${projectKey}`,
        timestamp: ts,
      },
    });

    const latest = (await this.store.loadSiteSnapshot(siteId))!;
    return this.buildSiteView(latest.snapshot, latest.head);
  }

  async exportTopology(req: ExportTopologyRequest): Promise<ExportTopologyResponse> {
    const loaded = await this.store.loadSiteSnapshot(req.siteId);
    if (!loaded) {
      throw new SafetyCommandError('NOT_FOUND', `Site ${req.siteId} not found`);
    }
    const { topology } = loaded.snapshot;
    if (req.format === 'csv') {
      return {
        filename: `${topology.id}-rev${topology.revision}.csv`,
        mimeType: 'text/csv;charset=utf-8',
        content: this.engine.serializeTopologyCsv(topology),
      };
    }
    return {
      filename: `${topology.id}-rev${topology.revision}.json`,
      mimeType: 'application/json;charset=utf-8',
      content: this.engine.serializeTopologyJson(topology),
    };
  }

  async getAuditLedger(req: { siteId: Id }): Promise<AuditLedgerResponse> {
    const loaded = await this.store.loadSiteSnapshot(req.siteId);
    if (!loaded) {
      throw new SafetyCommandError('NOT_FOUND', `Site ${req.siteId} not found`);
    }
    const { snapshot, head } = loaded;
    const events = await this.store.getEvents(req.siteId);
    const verification = verifyAuditChain(events, head.eventHash);
    const keys = new Set<string>();
    for (const { body } of events) {
      if (body.issueKey) keys.add(body.issueKey);
      if (Array.isArray(body.details?.createdIssueKeys)) {
        for (const key of body.details.createdIssueKeys) if (typeof key === 'string') keys.add(key);
      }
    }
    // Use the immutable Jira ID for bound tickets, and check historical keys after unbinding.
    const byKey = new Map(Object.values(snapshot.permits).map(p => [p.issueKey, p.jiraIssueId]));
    const live = await this.jira.bulkFetchLiveIssues([...keys].map(key => byKey.get(key) ?? key));
    const restricted = [...keys].filter(key => {
      const id = byKey.get(key);
      const issue = live[id ?? key];
      return !issue?.accessible || (id ? issue.issueId !== id : issue.issueKey !== key);
    });
    const restrictedPermitIds = new Set(
      Object.values(snapshot.permits)
        .filter((p) => restricted.includes(p.issueKey))
        .map((p) => p.id),
    );
    const accessibleNames = new Set<string>();
    for (const c of Object.values(snapshot.claims)) {
      if (!restrictedPermitIds.has(c.permitId)) {
        const l = snapshot.personalLocks[c.personalLockId];
        if (l?.holderDisplayName) accessibleNames.add(l.holderDisplayName);
      }
    }
    const restrictedNames = [...new Set(
      Object.values(snapshot.claims)
        .filter((c) => restrictedPermitIds.has(c.permitId))
        .map((c) => snapshot.personalLocks[c.personalLockId]?.holderDisplayName)
        .filter((n): n is string => Boolean(n && !accessibleNames.has(n))),
    )];
    return {
      siteId: req.siteId,
      events: redactAuditEvents(events, restricted, restrictedNames),
      verification,
    };
  }

  private extractDraftSwitchActions(payload: Record<string, unknown>): SwitchAction[] {
    const actions: SwitchAction[] = [];
    if (Array.isArray(payload.actions)) {
      for (const item of payload.actions) {
        if (!item || typeof item !== 'object') continue;
        const rec = item as Record<string, unknown>;
        const deviceId = typeof rec.deviceId === 'string' ? rec.deviceId.trim() : '';
        const desiredPosition = rec.desiredPosition;
        if (deviceId && (desiredPosition === 'OPEN' || desiredPosition === 'CLOSED')) {
          actions.push({ deviceId, desiredPosition });
        }
      }
      return actions;
    }
    if (
      typeof payload.deviceId === 'string' &&
      payload.deviceId.trim() &&
      (payload.desiredPosition === 'OPEN' || payload.desiredPosition === 'CLOSED')
    ) {
      actions.push({
        deviceId: payload.deviceId.trim(),
        desiredPosition: payload.desiredPosition,
      });
    }
    return actions;
  }

  private async executeSafeSwitchActions(
    snapshot: SiteSnapshot,
    actions: SwitchAction[],
    currentUser: { accountId: string; displayName: string },
    commandId: Id,
    expectedStamp: string,
    requestHash: string,
    extraDetails?: Record<string, unknown>,
  ): Promise<SiteViewPayload> {
    if (actions.length === 0) {
      throw new SafetyCommandError('VALIDATION_ERROR', 'At least one switch action is required.');
    }

    const ts = this.nowIso();
    this.assertOperableActions(snapshot, actions);
    const simulation = this.engine.simulateSwitchAction(snapshot, actions, { nowIso: ts });
    if (simulation.decision !== 'NO_MODELED_CONFLICT') {
      // Live field operation must never re-pressurize an open bleed or energize an engaged earthing switch.
      const hazards = simulation.bleedBlowoutHazards ?? [];
      throw new SafetyCommandError(
        'GUARD_BLOCKED',
        hazards.length
          ? `Switch operation refused (${simulation.decision}): ${hazards.map((h) => h.summary).join(' ')}`
          : `Switch operation refused (${simulation.decision}): ${simulation.allBlockingPermits.length} blocking permit(s), ${simulation.conflictingLockIds.length} conflicting lock(s)`,
        {
          decision: simulation.decision,
          blockingPermitCount: simulation.allBlockingPermits.length,
          conflictingLockCount: simulation.conflictingLockIds.length,
          residualsRecharged: simulation.residualsRecharged,
          ...(hazards.length ? { bleedBlowoutHazards: hazards } : {}),
        },
      );
    }
    return this.commitSwitchOperation(snapshot, actions, simulation, currentUser, commandId, expectedStamp, requestHash, ts, extraDetails);
  }

  /** Field-operability preconditions shared by live operation and executable draft staging. */
  private assertOperableActions(snapshot: SiteSnapshot, actions: SwitchAction[]): void {
    const nodeById = new Map(snapshot.topology.nodes.map((n) => [n.id, n]));
    for (const action of actions) {
      const node = nodeById.get(action.deviceId);
      if (!node || !node.device || !node.transfers.some((t) => t.kind === 'SWITCH')) {
        throw new SafetyCommandError(
          'VALIDATION_ERROR',
          `Device ${action.deviceId} is not an operable switchable device`,
        );
      }
      if (node.kind === 'BLEED_VALVE') {
        throw new SafetyCommandError(
          'VALIDATION_ERROR',
          `Bleed valve ${action.deviceId} must be operated through toggleBleedValve`,
        );
      }
      const obs = snapshot.observations[action.deviceId];
      if (!obs || obs.fault !== 'NONE' || obs.position === 'FAILED_OPEN' || obs.position === 'UNKNOWN') {
        throw new SafetyCommandError(
          'GUARD_BLOCKED',
          `Cannot operate faulted or unverified device ${action.deviceId} (position=${obs?.position ?? 'MISSING'}, fault=${obs?.fault ?? 'MISSING'})`,
        );
      }
      if (obs.position === 'LOCKED_OPEN' || obs.position === 'LOCKED_CLOSED') {
        throw new SafetyCommandError(
          'GUARD_BLOCKED',
          `Cannot operate locked device ${action.deviceId} (${obs.position})`,
        );
      }
      const lockSummary = this.engine.computeDeviceLockSummary(snapshot, action.deviceId);
      if (lockSummary.lockCount > 0 || lockSummary.activePersonalLocks.length > 0) {
        throw new SafetyCommandError(
          'GUARD_BLOCKED',
          `Cannot operate ${action.deviceId}: ${lockSummary.lockCount} active personal padlock(s) remain affixed`,
          { deviceId: action.deviceId, lockCount: lockSummary.lockCount },
        );
      }
      const conflictingEqLock = Object.values(snapshot.equipmentLocks).find(
        (l) => !l.removedAt && l.deviceId === action.deviceId && l.securedPosition !== action.desiredPosition,
      );
      if (conflictingEqLock) {
        throw new SafetyCommandError(
          'GUARD_BLOCKED',
          `Cannot operate ${action.deviceId} to ${action.desiredPosition}: active equipment lock ${conflictingEqLock.id} holds it ${conflictingEqLock.securedPosition}`,
        );
      }
    }
  }

  private async commitSwitchOperation(
    snapshot: SiteSnapshot,
    actions: SwitchAction[],
    simulation: SimulationResult,
    currentUser: { accountId: string; displayName: string },
    commandId: Id,
    expectedStamp: string,
    requestHash: string,
    ts: string,
    extraDetails?: Record<string, unknown>,
  ): Promise<SiteViewPayload> {
    const nextSnapshot = structuredClone(snapshot);
    for (const action of actions) {
      const prevObs = nextSnapshot.observations[action.deviceId];
      nextSnapshot.observations[action.deviceId] = {
        deviceId: action.deviceId,
        position: action.desiredPosition,
        fault: 'NONE',
        observedAt: ts,
        observedBy: currentUser.accountId,
        revision: (prevObs?.revision ?? 0) + 1,
      };
    }

    invalidateExposedEvidence(snapshot, nextSnapshot, Date.parse(ts));
    const actionLabel = switchActionLabel(actions);

    const commitResult = await this.store.commitSiteCommand({
      siteId: snapshot.siteId,
      commandId,
      requestHash,
      expectedStamp,
      nextSnapshot,
      eventDraft: {
        siteId: snapshot.siteId,
        actor: currentUser.accountId,
        actorDisplayName: currentUser.displayName,
        commandId,
        eventType: 'SWITCH_OPERATED',
        equipmentId: actions[0].deviceId,
        topologyHash: nextSnapshot.topologyHash,
        evidenceHashes: [hashCanonical({ actions, decision: simulation.decision })],
        summary: `${currentUser.displayName} operated unlocked switch(es): ${actionLabel} (verified NO_MODELED_CONFLICT)`,
        details: {
          actions,
          ...(extraDetails ?? {}),
        },
        timestamp: ts,
      },
      outboxPayload: { op: 'operateUnlockedDevice', actions },
      deferJqlIndex: true,
    });

    const latest = (await this.store.loadSiteSnapshot(snapshot.siteId))!;
    if (!commitResult.replayed) {
      await this.syncJqlAndProjections(latest.snapshot, latest.head, commandId);
    }
    return this.buildSiteView(latest.snapshot, latest.head);
  }

  async dismissOrApplyDraft(req: ResolveDraftRequest): Promise<SiteViewPayload> {
    const currentUser = await this.jira.getCurrentUser();
    const requestHash = hashCanonical({
      op: 'dismissOrApplyDraft',
      siteId: req.siteId,
      draftId: req.draftId,
      action: req.action,
      actor: currentUser.accountId,
      confirmedActionCount: req.confirmedActionCount,
    });
    const replay = await this.checkIdempotentReplay(req.siteId, req.commandId, requestHash);
    if (replay.replayed) {
      const latest = await this.store.loadSiteSnapshot(req.siteId);
      if (!latest) throw new SafetyCommandError('NOT_FOUND', `Site ${req.siteId} not found`);
      return this.buildSiteView(latest.snapshot, latest.head);
    }

    const loaded = await this.store.loadSiteSnapshot(req.siteId);
    if (!loaded) {
      throw new SafetyCommandError('NOT_FOUND', `Site ${req.siteId} not found`);
    }
    await this.requireSiteCoordinator(
      loaded.snapshot,
      currentUser.accountId,
      req.action === 'APPLY' ? 'staged remediation application' : 'staged remediation dismissal',
    );
    const drafts = await this.store.listStagedDrafts(req.siteId);
    const draft = drafts.find((d) => d.id === req.draftId);
    if (!draft) {
      throw new SafetyCommandError('NOT_FOUND', `Staged draft ${req.draftId} not found`);
    }
    if (draft.status !== 'PENDING') {
      throw new SafetyCommandError(
        'VALIDATION_ERROR',
        `Staged draft ${req.draftId} is already ${draft.status}`,
      );
    }

    if (draft.issueKey) {
      const permit = Object.values(loaded.snapshot.permits).find(p => p.issueKey === draft.issueKey);
      if (!permit) throw new SafetyCommandError('FORBIDDEN', 'Draft issue is unavailable.');
      await this.requirePermitAccess(permit);
    }
    if (req.action === 'APPLY' && draft.remediationType === 'SIMOPS_REPAIR') {
      const pinnedTopHash = typeof draft.payload.stagedTopologyHash === 'string'
        ? draft.payload.stagedTopologyHash
        : undefined;
      const pinnedStateDigest = typeof draft.payload.stagedStateDigest === 'string'
        ? draft.payload.stagedStateDigest
        : undefined;
      const currentSimopsDigest = this.computeSimopsDraftStateDigest(loaded.snapshot);
      const staleByState = pinnedTopHash !== undefined && pinnedStateDigest !== undefined
        ? pinnedTopHash !== loaded.snapshot.topologyHash || pinnedStateDigest !== currentSimopsDigest
        : draft.payload.stagedRevision !== loaded.snapshot.revision;
      if (staleByState || req.expectedStamp !== loaded.head.stamp) {
        throw new SafetyCommandError('STALE_SNAPSHOT', 'The site has changed since this draft was staged.');
      }
      const { site } = await this.optimizeSimops(
        {
          siteId: req.siteId,
          commit: true,
          expectedStamp: req.expectedStamp,
          commandId: req.commandId,
        },
        requestHash,
      );
      await this.store.updateStagedDraftStatus(req.siteId, req.draftId, 'APPLIED');
      if (site) {
        const refreshed = await this.store.loadSiteSnapshot(req.siteId);
        if (refreshed) return this.buildSiteView(refreshed.snapshot, refreshed.head);
        return site;
      }
    }

    if (req.action === 'APPLY' && draft.remediationType === 'SAFE_RESTORATION') {
      const safeActions = this.extractDraftSwitchActions(draft.payload ?? {});
      if (safeActions.length > 0) {
        const pinnedTopHash = typeof draft.payload.stagedTopologyHash === 'string'
          ? draft.payload.stagedTopologyHash
          : undefined;
        const pinnedDeviceDigest = typeof draft.payload.stagedDeviceStateDigest === 'string'
          ? draft.payload.stagedDeviceStateDigest
          : undefined;
        const currentDeviceDigest = this.computeSafeRestoreDraftStateDigest(loaded.snapshot, safeActions);
        const staleByState = pinnedTopHash !== undefined && pinnedDeviceDigest !== undefined
          ? pinnedTopHash !== loaded.snapshot.topologyHash || pinnedDeviceDigest !== currentDeviceDigest
          : typeof draft.payload.stagedRevision === 'number' &&
            draft.payload.stagedRevision !== loaded.snapshot.revision;
        if (staleByState || req.expectedStamp !== loaded.head.stamp) {
          throw new SafetyCommandError(
            'STALE_SNAPSHOT',
            'The site has changed since this safe restoration draft was staged.',
          );
        }
        const attested = req.confirmedActionCount ?? (safeActions.length === 1 ? 1 : undefined);
        if (attested !== safeActions.length) {
          throw new SafetyCommandError(
            'GUARD_BLOCKED',
            `Draft ${draft.id} stages ${safeActions.length} field ${safeActions.length === 1 ? 'operation' : 'operations'} (${switchActionLabel(safeActions)}); attest each step individually — confirmedActionCount must equal ${safeActions.length} (received ${req.confirmedActionCount ?? 'none'}). No state was modified.`,
            { draftId: draft.id, actionCount: safeActions.length, confirmedActionCount: req.confirmedActionCount ?? null, actions: safeActions },
          );
        }
        await this.executeSafeSwitchActions(
          loaded.snapshot,
          safeActions,
          currentUser,
          req.commandId,
          req.expectedStamp,
          requestHash,
          { draftId: draft.id, remediationType: draft.remediationType, confirmedActionCount: safeActions.length },
        );
        await this.store.updateStagedDraftStatus(req.siteId, req.draftId, 'APPLIED');
        const refreshed = (await this.store.loadSiteSnapshot(req.siteId))!;
        return this.buildSiteView(refreshed.snapshot, refreshed.head);
      }
    }

    const ts = this.nowIso();
    const targetStatus = req.action === 'APPLY' ? 'APPLIED' : 'DISMISSED';
    const nextSnapshot = structuredClone(loaded.snapshot);

    await this.store.commitSiteCommand({
      siteId: req.siteId,
      commandId: req.commandId,
      requestHash,
      expectedStamp: req.expectedStamp,
      nextSnapshot,
      eventDraft: {
        siteId: req.siteId,
        actor: currentUser.accountId,
        actorDisplayName: currentUser.displayName,
        commandId: req.commandId,
        eventType: 'REMEDIATION_RESOLVED',
        issueKey: draft.issueKey,
        topologyHash: nextSnapshot.topologyHash,
        evidenceHashes: [hashCanonical({ draftId: draft.id, action: req.action })],
        summary: `${currentUser.displayName} ${targetStatus.toLowerCase()} staged remediation draft (${draft.remediationType})`,
        details: { draftId: draft.id, remediationType: draft.remediationType, action: req.action },
        timestamp: ts,
      },
    });

    await this.store.updateStagedDraftStatus(req.siteId, req.draftId, targetStatus);
    const latest = (await this.store.loadSiteSnapshot(req.siteId))!;
    return this.buildSiteView(latest.snapshot, latest.head);
  }

  private computeSimopsDraftStateDigest(snapshot: SiteSnapshot): string {
    return hashCanonical({
      observations: Object.values(snapshot.observations)
        .map((o) => [o.deviceId, o.position, o.fault])
        .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
      permits: Object.values(snapshot.permits)
        .map((p) => [p.id, p.phase, p.schedule.proposedStart, p.schedule.durationMinutes, p.schedule.fixedStart ?? null])
        .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    });
  }

  private computeSafeRestoreDraftStateDigest(snapshot: SiteSnapshot, actions: SwitchAction[]): string {
    return hashCanonical({
      targets: [...new Set(actions.map((a) => a.deviceId))].sort(),
      observations: Object.values(snapshot.observations)
        .map((o) => [o.deviceId, o.position, o.fault])
        .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
      locks: Object.values(snapshot.equipmentLocks)
        .filter((l) => !l.removedAt)
        .map((l) => [l.id, l.deviceId, l.securedPosition])
        .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    });
  }

  async resolveDefaultSiteId(preferredSiteId?: Id): Promise<Id | undefined> {
    if (preferredSiteId) {
      const trimmed = preferredSiteId.trim();
      if (!trimmed) return undefined;
      const head = await this.store.getSiteHead(trimmed);
      if (head) return trimmed;

      const ids = await this.store.listSiteIds();
      const lower = trimmed.toLowerCase();
      const aliasMap: Record<string, string> = {
        'hall 4': 'hall-4',
        hall4: 'hall-4',
        'process 200': 'process-200',
        'process-unit-200': 'process-200',
        'substation 500': 'microgrid-500',
        'substation-500': 'microgrid-500',
        microgrid: 'microgrid-500',
      };
      const normalized = aliasMap[lower] ?? lower;

      // Match by exact slug or preset prefix (e.g. "hall-4" -> "hall-4-ops-...", "microgrid-500" -> "microgrid-500-mg-...")
      const byPrefix = ids.find(
        (id) => id.toLowerCase() === normalized || id.toLowerCase().startsWith(`${normalized}-`),
      );
      if (byPrefix) return byPrefix;

      // Match by Jira projectKey across stored site heads
      const heads = await Promise.all(ids.map(async (id) => ({ id, head: await this.store.getSiteHead(id) })));
      const byProject = heads.find((entry) => entry.head?.projectKey?.toLowerCase() === lower);
      if (byProject) return byProject.id;

      return undefined;
    }
    const ids = await this.store.listSiteIds();
    return ids[0];
  }

  async listSites(opts?: { projectKey?: string }): Promise<ListedSiteInfo[]> {
    const [currentUser, siteIds] = await Promise.all([
      this.jira.getCurrentUser(),
      this.store.listSiteIds(),
    ]);
    if (siteIds.length === 0) return [];

    const loadedEntries = await Promise.all(
      siteIds.map(async (sid) => await this.store.loadSiteSnapshot(sid)),
    );
    const valid = loadedEntries.filter((e): e is NonNullable<typeof e> => Boolean(e));
    const filterKey = opts?.projectKey?.trim().toLowerCase();
    const filtered = filterKey
      ? valid.filter((e) => e.snapshot.projectKey.toLowerCase() === filterKey)
      : valid;
    if (filtered.length === 0) return [];

    // Check caller visibility in one batched Jira fetch across all permits in candidate sites.
    const allIssueIds = [
      ...new Set(
        filtered.flatMap((e) => Object.values(e.snapshot.permits).map((p) => p.jiraIssueId).filter(Boolean)),
      ),
    ];
    const liveIssues = allIssueIds.length > 0 ? await this.jira.bulkFetchLiveIssues(allIssueIds) : {};
    const ts = this.nowIso();

    const results: ListedSiteInfo[] = [];
    for (const { snapshot, head } of filtered) {
      const permits = Object.values(snapshot.permits);
      const isCoord =
        snapshot.coordinatorId === currentUser.accountId ||
        Object.values(snapshot.lockboxes).some((b) => b.coordinatorId === currentUser.accountId) ||
        permits.some((p) => p.coordinatorId === currentUser.accountId);
      const hasAccessiblePermit =
        permits.length === 0
          ? isCoord || snapshot.isExample
          : isCoord || permits.some((p) => liveIssues[p.jiraIssueId]?.accessible === true);
      if (!hasAccessiblePermit) continue;

      const evals = this.engine.evaluateAllPermits(snapshot, { nowIso: ts, includeCertificate: false });
      const evalList = Object.values(evals);
      const activePermitCount = permits.filter((p) => p.phase !== 'RESTORED').length;
      const blockedPermitCount = evalList.filter((e) => !e.zeroEnergyVerified || e.hasActiveHazard).length;

      results.push({
        siteId: snapshot.siteId,
        name: snapshot.topology.name,
        presetId: snapshot.topology.id,
        projectKey: snapshot.projectKey,
        revision: head.revision,
        activePermitCount,
        blockedPermitCount,
      });
    }

    return results;
  }

  async auditProposedMopSequence(input: {
    siteId?: Id;
    steps: MopAuditStepInput[];
    restoreTargetNodeId?: Id;
  }): Promise<MopSequenceAuditResult> {
    const resolvedSiteId = await this.resolveDefaultSiteId(input.siteId);
    if (!resolvedSiteId) {
      return {
        siteId: input.siteId ?? '',
        verdict: 'UNKNOWN',
        failedStepIndex: 1,
        stepVerdicts: [],
        witnessPath: '',
        blockingPermitCount: 0,
        blockingIssueKeys: [],
        safeAlternativeDeviceId: '',
        safeAlternativePath: '',
        summary: input.siteId
          ? `Requested site "${input.siteId}" not found.`
          : 'No active ZeroEnergy facility site found.',
        snapshotRevision: 0,
      };
    }

    const loaded = await this.store.loadSiteSnapshot(resolvedSiteId);
    if (!loaded) {
      return {
        siteId: resolvedSiteId,
        verdict: 'UNKNOWN',
        failedStepIndex: 1,
        stepVerdicts: [],
        witnessPath: '',
        blockingPermitCount: 0,
        blockingIssueKeys: [],
        safeAlternativeDeviceId: '',
        safeAlternativePath: '',
        summary: `Site ${resolvedSiteId} could not be loaded.`,
        snapshotRevision: 0,
      };
    }

    const { snapshot, head } = loaded;
    if (!input.steps.length || input.steps.length > 25) {
      return {
        siteId: resolvedSiteId,
        verdict: 'UNKNOWN',
        failedStepIndex: 1,
        stepVerdicts: [],
        witnessPath: '',
        blockingPermitCount: 0,
        blockingIssueKeys: [],
        safeAlternativeDeviceId: '',
        safeAlternativePath: '',
        summary: !input.steps.length
          ? 'MOP audit requires at least one switching or bleed step.'
          : 'MOP audit exceeds maximum 25 steps per invocation.',
        snapshotRevision: head.revision,
      };
    }

    if (!snapshot.topology.verified) {
      return {
        siteId: resolvedSiteId,
        verdict: 'UNKNOWN',
        failedStepIndex: 1,
        stepVerdicts: [],
        witnessPath: '',
        blockingPermitCount: 0,
        blockingIssueKeys: [],
        safeAlternativeDeviceId: '',
        safeAlternativePath: '',
        summary: `Site ${resolvedSiteId} topology is unverified — fail-closed UNKNOWN verdict.`,
        snapshotRevision: head.revision,
      };
    }

    const allIssueIds = Object.values(snapshot.permits)
      .map((p) => p.jiraIssueId)
      .filter(Boolean);
    const liveIssues = allIssueIds.length > 0 ? await this.jira.bulkFetchLiveIssues(allIssueIds) : {};

    const ts = this.nowIso();
    const workingSnapshot = structuredClone(snapshot);
    const stepVerdicts: MopAuditStepVerdict[] = [];
    const allBlockingPermitIds = new Set<string>();
    const allBlockingIssueKeys: string[] = [];
    let firstFailedStepIndex = 0;
    let firstWitnessPath = '';
    let hasBlocked = false;
    let hasUnknown = false;
    let safeAlternativeDeviceId = '';
    let safeAlternativePath = '';

    for (let idx = 0; idx < input.steps.length; idx += 1) {
      const step = input.steps[idx];
      const stepIndex = idx + 1;
      const node = workingSnapshot.topology.nodes.find((n) => n.id === step.deviceId);
      const isSwitchable = Boolean(node?.device && node.transfers.some((t) => t.kind === 'SWITCH'));

      if (!node || !isSwitchable) {
        hasUnknown = true;
        if (firstFailedStepIndex === 0) firstFailedStepIndex = stepIndex;
        stepVerdicts.push({
          stepIndex,
          deviceId: step.deviceId,
          desiredPosition: step.desiredPosition,
          ...(step.stepLabel ? { stepLabel: step.stepLabel } : {}),
          verdict: 'UNKNOWN',
          blockingPermitCount: 0,
          blockingIssueKeys: [],
          witnessPath: '',
          bleedBlowoutHazards: [],
          lockConflictCount: 0,
          summary: `Step ${stepIndex} (${step.desiredPosition} ${step.deviceId}): UNKNOWN — device not found or not a switchable isolator/bleed in ${snapshot.topology.id}.`,
        });
        continue;
      }

      const rawSim = this.engine.simulateSwitchAction(
        workingSnapshot,
        [{ deviceId: step.deviceId, desiredPosition: step.desiredPosition }],
        {
          nowIso: ts,
          serviceGoal: input.restoreTargetNodeId
            ? { targetNodeId: input.restoreTargetNodeId }
            : undefined,
        },
      );
      const sim = redactSimulationForUser(rawSim, liveIssues);

      const blockingPermits =
        sim.allBlockingPermits.length > 0 ? sim.allBlockingPermits : sim.newlyExposedPermits;
      const seenStepPermits = new Set<string>();
      const stepKeys: string[] = [];
      for (const bp of blockingPermits) {
        if (seenStepPermits.has(bp.permitId)) continue;
        seenStepPermits.add(bp.permitId);
        allBlockingPermitIds.add(bp.permitId);
        const label = bp.redacted ? REDACTED_ISSUE_LABEL : bp.issueKey;
        stepKeys.push(label);
        if (!allBlockingIssueKeys.includes(label)) {
          allBlockingIssueKeys.push(label);
        }
      }

      const primaryWitness =
        [...sim.newlyExposedPermits, ...sim.allBlockingPermits]
          .flatMap((p) => p.witnesses)
          .sort((a, b) => b.physicalHops - a.physicalHops)[0];
      const blowoutSummaries = (sim.bleedBlowoutHazards ?? []).map((h) => h.summary);
      const blowoutWitness = sim.bleedBlowoutHazards?.[0]?.witness.join(' -> ') ?? '';
      const permitWitness = primaryWitness ? primaryWitness.nodeIds.join(' -> ') : '';
      const stepWitnessPath =
        (node.kind === 'BLEED_VALVE' && blowoutWitness ? blowoutWitness : permitWitness) ||
        blowoutWitness;

      // Stored-energy decay verification note when opening a bleed / discharge valve
      let decayNote: string | undefined;
      if (node.kind === 'BLEED_VALVE' && step.desiredPosition === 'OPEN') {
        const ventedResiduals = workingSnapshot.topology.residuals.filter((r) =>
          r.bleedDeviceIds.includes(step.deviceId),
        );
        const notes: string[] = [];
        for (const r of ventedResiduals) {
          const meter = workingSnapshot.topology.meters.find((m) => r.meterIds.includes(m.id));
          const duration = dischargeDurationSeconds(r, meter?.precision ?? 1);
          if (duration !== null && duration > 0) {
            notes.push(
              r.discharge?.kind === 'PLACARD'
                ? `${r.id} requires ${Math.ceil(duration)} s venting (configurable demo placard) before 0.0 ${r.unit} meter verification`
                : `${r.id} requires ~${Math.ceil(duration)} s exponential bleed-down before 0.0 ${r.unit} meter verification`,
            );
          }
        }
        if (notes.length > 0) decayNote = notes.join('; ');
      }

      let stepVerdict: MopAuditStepVerdict['verdict'];
      if (sim.decision === 'NO_MODELED_CONFLICT') {
        stepVerdict = 'PASS';
        // Advance counterfactual working state so subsequent steps catch cumulative hazards (e.g. open-bleed blowout)!
        const prevObs = workingSnapshot.observations[step.deviceId];
        if (prevObs) {
          workingSnapshot.observations[step.deviceId] = {
            ...prevObs,
            position: step.desiredPosition,
            observedAt: ts,
          };
        }
        if (node.kind === 'BLEED_VALVE' && step.desiredPosition === 'OPEN') {
          for (const r of workingSnapshot.topology.residuals) {
            if (r.bleedDeviceIds.includes(step.deviceId) && workingSnapshot.residuals[r.id]) {
              workingSnapshot.residuals[r.id] = {
                ...workingSnapshot.residuals[r.id],
                lastBledAt: ts,
              };
            }
          }
        }
      } else if (sim.decision === 'BLOCKED') {
        stepVerdict = 'BLOCKED';
        hasBlocked = true;
        if (firstFailedStepIndex === 0) {
          firstFailedStepIndex = stepIndex;
          firstWitnessPath = stepWitnessPath;
        } else if (!firstWitnessPath && stepWitnessPath) {
          firstWitnessPath = stepWitnessPath;
        }
        const alt = sim.safeAlternative;
        if (
          !safeAlternativeDeviceId &&
          alt &&
          (alt.status === 'OPTIMAL' || alt.status === 'FEASIBLE_UNPROVEN') &&
          alt.actions.length > 0
        ) {
          safeAlternativeDeviceId = alt.actions.map((a) => a.deviceId).join(', ');
          safeAlternativePath = alt.energizedPathNodeIds.join(' -> ');
        }
      } else {
        stepVerdict = 'UNKNOWN';
        hasUnknown = true;
        if (firstFailedStepIndex === 0) firstFailedStepIndex = stepIndex;
      }

      const verb = step.desiredPosition === 'CLOSED' ? 'Close' : 'Open';
      const detailParts: string[] = [];
      if (seenStepPermits.size > 0) {
        detailParts.push(
          `exposes ${seenStepPermits.size} permit(s) [${stepKeys.join(', ')}]`,
        );
      }
      if (sim.conflictingLockIds.length > 0) {
        detailParts.push(`${sim.conflictingLockIds.length} lock conflict(s)`);
      }
      if (blowoutSummaries.length > 0) {
        detailParts.push(blowoutSummaries.join(' '));
      }
      if (stepWitnessPath && blowoutSummaries.length === 0) {
        detailParts.push(`witness: ${stepWitnessPath}`);
      }
      if (decayNote && stepVerdict === 'PASS') {
        detailParts.push(decayNote);
      }

      stepVerdicts.push({
        stepIndex,
        deviceId: step.deviceId,
        desiredPosition: step.desiredPosition,
        ...(step.stepLabel ? { stepLabel: step.stepLabel } : {}),
        verdict: stepVerdict,
        blockingPermitCount: seenStepPermits.size,
        blockingIssueKeys: stepKeys,
        witnessPath: stepWitnessPath,
        bleedBlowoutHazards: blowoutSummaries,
        lockConflictCount: sim.conflictingLockIds.length,
        ...(decayNote ? { decayNote } : {}),
        summary:
          stepVerdict === 'PASS'
            ? `Step ${stepIndex} (${verb} ${step.deviceId}): PASS${detailParts.length ? ` — ${detailParts.join('; ')}` : ' — no modeled conflict'}`
            : `Step ${stepIndex} (${verb} ${step.deviceId}): ${stepVerdict}${detailParts.length ? ` — ${detailParts.join('; ')}` : ''}`,
      });
    }

    const overallVerdict: MopSequenceAuditResult['verdict'] = hasBlocked
      ? 'BLOCKED'
      : hasUnknown
        ? 'UNKNOWN'
        : 'PASS';

    const failedSteps = stepVerdicts.filter((s) => s.verdict !== 'PASS');
    const summary =
      overallVerdict === 'PASS'
        ? `MOP PASS across all ${stepVerdicts.length} step(s) on ${snapshot.topology.name} (rev ${head.revision}) — 0 permit exposures, 0 blowout hazards.`
        : `MOP ${overallVerdict} at step #${firstFailedStepIndex} (${failedSteps.length}/${stepVerdicts.length} step(s) failed): ${failedSteps.map((s) => s.summary).join(' | ')}${safeAlternativeDeviceId ? ` Safe alternative: Close ${safeAlternativeDeviceId} (${safeAlternativePath}).` : ''}`;

    return {
      siteId: resolvedSiteId,
      verdict: overallVerdict,
      failedStepIndex: overallVerdict === 'PASS' ? 0 : firstFailedStepIndex,
      stepVerdicts,
      witnessPath: firstWitnessPath,
      blockingPermitCount: allBlockingPermitIds.size,
      blockingIssueKeys: allBlockingIssueKeys,
      safeAlternativeDeviceId,
      safeAlternativePath,
      summary,
      snapshotRevision: head.revision,
    };
  }

  async evaluatePermitGateByIssueKey(
    issueKey: string,
    requestedTransition?: NormalPhase,
  ): Promise<PermitGateResult> {
    const unavailableResult: PermitGateResult = {
      gateDecision: 'UNKNOWN',
      permitState: 'UNKNOWN_UNVERIFIED',
      lockCount: 0,
      backfeedCount: 0,
      blockingReason: 'Issue is not bound to an accessible ZeroEnergy permit or cannot be verified for the calling user.',
      witnessPath: '',
      auditHash: '',
      snapshotRevision: 0,
    };

    const binding =
      (await this.store.getIssueBindingByKey(issueKey)) ??
      (await this.store.getIssueBinding(issueKey));
    if (!binding) {
      return unavailableResult;
    }

    // Verify caller Jira visibility via asUser() (fail-closed on 403/404; always rethrow auth challenges).
    // Indistinguishable from unbound tickets so restricted issue existence/lock/backfeed counts never leak.
    const liveMap = await this.jira.bulkFetchLiveIssues([binding.jiraIssueId]);
    const live = liveMap[binding.jiraIssueId];
    if (!live?.accessible || live.issueId !== binding.jiraIssueId) {
      return unavailableResult;
    }

    const loaded = await this.store.loadSiteSnapshot(binding.siteId);
    if (!loaded || !loaded.snapshot.permits[binding.permitId]) {
      return {
        gateDecision: 'UNKNOWN',
        permitState: 'UNKNOWN_UNVERIFIED',
        lockCount: 0,
        backfeedCount: 0,
        blockingReason: `Bound permit ${binding.permitId} could not be loaded.`,
        witnessPath: '',
        auditHash: '',
        snapshotRevision: 0,
      };
    }

    const evaluation = this.engine.evaluatePermit(loaded.snapshot, binding.permitId, {
      nowIso: this.nowIso(),
    });

    let gateDecision: PermitGateResult['gateDecision'];
    let blockingReason = '';

    if (requestedTransition) {
      const transition = evaluation.canTransitionTo[requestedTransition];
      if (transition?.allowed) {
        gateDecision = 'ALLOW';
      } else if (evaluation.effectiveState === 'UNKNOWN_UNVERIFIED') {
        gateDecision = 'UNKNOWN';
        blockingReason =
          transition?.reasons?.join('; ') ||
          evaluation.blockingReasons.join('; ') ||
          'Unknown or unverified device state blocks transition.';
      } else {
        gateDecision = 'BLOCK';
        blockingReason =
          transition?.reasons?.join('; ') ||
          evaluation.blockingReasons.join('; ') ||
          `Transition to ${requestedTransition} is blocked.`;
      }
    } else if (evaluation.effectiveState === 'UNKNOWN_UNVERIFIED') {
      gateDecision = 'UNKNOWN';
      blockingReason =
        evaluation.blockingReasons.join('; ') || 'Unknown or unverified isolation state.';
    } else if (
      evaluation.zeroEnergyVerified &&
      !evaluation.hasActiveHazard &&
      evaluation.backfeedCount === 0
    ) {
      gateDecision = 'ALLOW';
    } else {
      gateDecision = 'BLOCK';
      blockingReason =
        evaluation.blockingReasons.join('; ') ||
        `Permit is in state ${evaluation.effectiveState} and has not achieved verified zero energy.`;
    }

    const witnessPath = evaluation.backfeedWitnesses[0]
      ? this.engine.formatWitnessPath(evaluation.backfeedWitnesses[0])
      : '';

    return {
      gateDecision,
      permitState: evaluation.effectiveState,
      lockCount: evaluation.lockCount,
      backfeedCount: evaluation.backfeedCount,
      blockingReason,
      witnessPath,
      auditHash: loaded.head.eventHash,
      snapshotRevision: loaded.head.revision,
    };
  }

  async inspectGroupLockbox(input: {
    siteId?: Id;
    deviceId?: Id;
    issueKey?: string;
  }): Promise<GroupLockboxInspectionResult> {
    const resolvedRequestedSiteId = input.siteId
      ? await this.resolveDefaultSiteId(input.siteId)
      : undefined;
    if (input.siteId && !resolvedRequestedSiteId) {
      return {
        devices: [],
        summary: input.issueKey
          ? 'Unknown or inaccessible issue or site for this lockbox.'
          : 'Requested site not found.',
        snapshotRevision: 0,
      };
    }
    let siteId = resolvedRequestedSiteId;
    let targetPermitId: Id | undefined;

    if (input.issueKey) {
      const binding =
        (await this.store.getIssueBindingByKey(input.issueKey)) ??
        (await this.store.getIssueBinding(input.issueKey));
      if (!binding || (siteId && binding.siteId !== siteId)) {
        return { devices: [], summary: 'Unknown or inaccessible issue or site for this lockbox.', snapshotRevision: 0 };
      }
      // Close restricted-ticket existence/site/isolator oracle before exposing siteId or device locks.
      const issueVisibility = (await this.jira.bulkFetchLiveIssues([binding.jiraIssueId]))[binding.jiraIssueId];
      if (!issueVisibility?.accessible || issueVisibility.issueId !== binding.jiraIssueId) {
        return { devices: [], summary: 'Unknown or inaccessible issue or site for this lockbox.', snapshotRevision: 0 };
      }
      siteId = binding.siteId;
      targetPermitId = binding.permitId;
    }
    siteId = await this.resolveDefaultSiteId(siteId);
    if (!siteId) {
      return {
        devices: [],
        summary: input.siteId ? 'Requested site not found.' : 'No active ZeroEnergy site found.',
        snapshotRevision: 0,
      };
    }

    const loaded = await this.store.loadSiteSnapshot(siteId);
    if (!loaded) {
      return {
        devices: [],
        summary: `Site ${siteId} not found.`,
        snapshotRevision: 0,
      };
    }

    const { snapshot, head } = loaded;
    if (input.deviceId && !snapshot.topology.nodes.some(n => n.id === input.deviceId && n.device)) {
      return { siteId, devices: [], summary: 'Device not found in topology.', snapshotRevision: head.revision };
    }
    const allDeviceLocks = this.engine.computeAllDeviceLocks(snapshot);

    let selected: DeviceLockSummary[];
    if (input.deviceId) {
      const single =
        allDeviceLocks[input.deviceId] ??
        this.engine.computeDeviceLockSummary(snapshot, input.deviceId);
      selected = single ? [single] : [];
    } else if (targetPermitId && snapshot.permits[targetPermitId]) {
      const permit = snapshot.permits[targetPermitId];
      const reqIds = new Set(permit.isolationRequirements.map((r) => r.deviceId));
      selected = Object.values(allDeviceLocks).filter(
        (d) => reqIds.has(d.deviceId) || d.activePermitIds.includes(targetPermitId!),
      );
    } else {
      selected = Object.values(allDeviceLocks).filter(
        (d) => d.lockCount > 0 || d.activePermitIds.length > 0,
      );
    }

    // Check caller visibility across all referenced permits and redact restricted entries.
    const referencedIssueIds = new Set<string>();
    for (const dev of selected) {
      for (const pid of dev.activePermitIds) {
        const p = snapshot.permits[pid];
        if (p?.jiraIssueId) referencedIssueIds.add(p.jiraIssueId);
      }
    }
    const liveIssues =
      referencedIssueIds.size > 0
        ? await this.jira.bulkFetchLiveIssues([...referencedIssueIds])
        : {};

    const redactedDevices = selected.map((d) => redactDeviceLockSummaryForUser(d, liveIssues));

    const summary =
      redactedDevices.length === 0
        ? 'No active Group Lockbox padlocks found for the requested scope.'
        : redactedDevices
            .map(
              (d) =>
                `${d.deviceId}: ${d.lockCount} personal lock(s) across [${d.activeIssueKeys.join(', ') || 'none'}] (${d.canReleaseEquipmentLock ? 'release eligible' : 'locked'})`,
            )
            .join('; ');

    return {
      siteId,
      devices: redactedDevices,
      summary,
      snapshotRevision: head.revision,
    };
  }

  async stageRemediationDraft(input: StageRemediationInput): Promise<StageRemediationResult> {
    if (input.confirmStage !== true) {
      return {
        staged: false,
        reason:
          'confirmStage must be true to stage a remediation draft. ZeroEnergy never mutates Jira or releases physical locks automatically.',
      };
    }

    let siteId = input.siteId;
    if (!siteId && input.issueKey) {
      const binding =
        (await this.store.getIssueBindingByKey(input.issueKey)) ??
        (await this.store.getIssueBinding(input.issueKey));
      siteId = binding?.siteId;
    }
    siteId = await this.resolveDefaultSiteId(siteId);
    if (!siteId) {
      return { staged: false, reason: 'No active ZeroEnergy site found.' };
    }

    const loaded = await this.store.loadSiteSnapshot(siteId);
    if (!loaded) {
      return { staged: false, reason: `Site ${siteId} not found.` };
    }

    if (input.issueKey) {
      const opaquePermitDenied = 'Permit not found or inaccessible for this site.';
      const permit = Object.values(loaded.snapshot.permits).find(p => p.issueKey === input.issueKey);
      if (!permit) return { staged: false, reason: opaquePermitDenied };
      try {
        await this.requirePermitAccess(permit);
      } catch (err) {
        if (isForgeAuthChallenge(err)) throw err;
        return { staged: false, reason: opaquePermitDenied };
      }
    }

    // Closed-loop staging: executable switch actions are re-verified server-side via simulateSwitchAction.
    const { actions: _untrustedActions, ...advisoryPayload } = input.payload ?? {};
    const proposed = input.switchProposal
      ? [{ deviceId: input.switchProposal.deviceId, desiredPosition: input.switchProposal.desiredPosition }]
      : this.extractDraftSwitchActions(input.payload ?? {});
    let executable: { actions: SwitchAction[]; verification: StagedActionVerification } | undefined;
    if (proposed.length) {
      if (input.remediationType !== 'SAFE_RESTORATION') {
        return { staged: false, reason: 'Executable switch actions may only be staged as SAFE_RESTORATION drafts.' };
      }
      const verified = this.verifyStagedSwitchActions(loaded.snapshot, proposed, input.switchProposal?.restoreTargetNodeId);
      if (!verified.ok) return { staged: false, reason: verified.reason, verification: verified.verification };
      executable = { actions: verified.actions, verification: verified.verification };
    }

    const currentUser = await this.jira.getCurrentUser();
    const ts = this.nowIso();
    const draftId = `draft-${this.now().getTime().toString(36)}-${hashCanonical({ input, ts, revision: loaded.head.revision }).slice(0, 8)}`;
    const draft: StagedRemediationDraft = {
      id: draftId,
      siteId,
      issueKey: input.issueKey,
      remediationType: input.remediationType,
      rationale: input.rationale,
      stagedBy: currentUser.accountId,
      stagedAt: ts,
      status: 'PENDING',
      payload: {
        ...advisoryPayload,
        ...(executable ? { actions: executable.actions, verification: executable.verification } : {}),
        snapshotRevision: loaded.head.revision,
        // Pin draft validity to topologyHash + relevant physical state rather than brittle raw head.revision.
        stagedRevision: loaded.snapshot.revision + 1,
        stagedTopologyHash: loaded.snapshot.topologyHash,
        ...(executable
          ? { stagedDeviceStateDigest: this.computeSafeRestoreDraftStateDigest(loaded.snapshot, executable.actions) }
          : input.remediationType === 'SIMOPS_REPAIR'
            ? { stagedStateDigest: this.computeSimopsDraftStateDigest(loaded.snapshot) }
            : {}),
        advisoryOnly: !executable,
      },
    };

    const commandId = `stage-${draftId}`;
    await this.store.commitSiteCommand({
      siteId,
      commandId,
      stagedDraft: draft,
      requestHash: hashCanonical({ op: 'stageRemediationDraft', draft }),
      expectedStamp: loaded.head.stamp,
      nextSnapshot: structuredClone(loaded.snapshot),
      eventDraft: {
        siteId,
        actor: currentUser.accountId,
        actorDisplayName: currentUser.displayName,
        commandId,
        eventType: 'REMEDIATION_STAGED',
        issueKey: input.issueKey,
        topologyHash: loaded.snapshot.topologyHash,
        evidenceHashes: [hashCanonical(draft)],
        summary: executable
          ? `Staged executable ${input.remediationType} draft (${switchActionLabel(executable.actions)}; ${executable.verification.mode}) for human sign-off (${input.issueKey ?? siteId})`
          : `Staged ${input.remediationType} draft for human review (${input.issueKey ?? siteId})`,
        details: {
          draftId,
          remediationType: input.remediationType,
          advisoryOnly: !executable,
          ...(executable ? { actions: executable.actions, verificationMode: executable.verification.mode } : {}),
        },
        timestamp: ts,
      },
    });

    return { staged: true, draft, ...(executable ? { verification: executable.verification } : {}) };
  }

  /**
   * Re-verifies a proposed switching action against every active permit and the bleed-blowout guard. A BLOCKED
   * request is replaced by the verified safe alternative toward `restoreTargetNodeId` when one exists; otherwise
   * staging is refused. Executable actions must also pass the live field-operability preconditions.
   */
  private verifyStagedSwitchActions(
    snapshot: SiteSnapshot,
    requested: SwitchAction[],
    restoreTargetNodeId?: Id,
  ): { ok: true; actions: SwitchAction[]; verification: StagedActionVerification } |
    { ok: false; reason: string; verification?: StagedActionVerification } {
    const ts = this.nowIso();
    if (restoreTargetNodeId && !snapshot.topology.nodes.some((n) => n.id === restoreTargetNodeId)) {
      return { ok: false, reason: `Unsafe staging refused: restore target ${restoreTargetNodeId} is not in the topology.` };
    }
    const sim = this.engine.simulateSwitchAction(snapshot, requested, {
      serviceGoal: restoreTargetNodeId ? { targetNodeId: restoreTargetNodeId } : undefined,
      nowIso: ts,
    });
    const witness = [...sim.newlyExposedPermits, ...sim.allBlockingPermits].flatMap((p) => p.witnesses)[0];
    const base: StagedActionVerification = {
      mode: 'REFUSED',
      requestedActions: requested,
      requestedDecision: sim.decision,
      ...(restoreTargetNodeId ? { restoreTargetNodeId } : {}),
      verifiedAt: ts,
      verifiedRevision: snapshot.revision,
      blockingPermitCount: new Set(sim.allBlockingPermits.map((p) => p.permitId)).size,
      ...(witness ? { witnessPath: witness.nodeIds.join(' → ') } : {}),
      ...(sim.bleedBlowoutHazards?.length ? { hazardSummaries: sim.bleedBlowoutHazards.map((h) => h.summary) } : {}),
    };
    let actions = requested;
    let mode: StagedActionVerification['mode'] = 'REQUESTED_ACTION_VERIFIED';
    if (sim.decision !== 'NO_MODELED_CONFLICT') {
      const alternative = sim.safeAlternative;
      if (!alternative || (alternative.status !== 'OPTIMAL' && alternative.status !== 'FEASIBLE_UNPROVEN') || !alternative.actions.length) {
        const why = base.hazardSummaries?.join(' ') ??
          `${base.blockingPermitCount} active permit(s) would be exposed${base.witnessPath ? ` via ${base.witnessPath}` : ''}`;
        return { ok: false, reason: `Unsafe staging refused (${sim.decision}): ${why}. No executable draft was stored.`, verification: base };
      }
      actions = alternative.actions;
      mode = 'SAFE_ALTERNATIVE_VERIFIED';
    }
    try {
      this.assertOperableActions(snapshot, actions);
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      return { ok: false, reason: `Unsafe staging refused: ${reason}`, verification: base };
    }
    const final = mode === 'REQUESTED_ACTION_VERIFIED' ? sim : this.engine.simulateSwitchAction(snapshot, actions, { nowIso: ts });
    if (final.decision !== 'NO_MODELED_CONFLICT') {
      return { ok: false, reason: `Unsafe staging refused: verified sequence re-simulated as ${final.decision}.`, verification: base };
    }
    const restoresTarget = restoreTargetNodeId
      ? final.newlyEnergized.some((p) => p.nodeId === restoreTargetNodeId)
      : undefined;
    return {
      ok: true,
      actions,
      verification: { ...base, mode, executableActions: actions, ...(restoresTarget !== undefined ? { restoresTarget } : {}) },
    };
  }

  async handleIssueUpdatedTrigger(event: {
    issue?: {
      id?: string;
      key?: string;
      fields?: { status?: { name?: string; statusCategory?: { key?: string } } };
    };
    changelog?: {
      items?: Array<{
        field?: string;
        fieldId?: string;
        fromString?: string | null;
        toString?: string | null;
      }>;
    };
  }): Promise<{ fastExited: boolean; driftDetected?: boolean }> {
    const issueId = event.issue?.id;
    if (!issueId) {
      return { fastExited: true };
    }

    // O(1) KVS fast-exit (<10ms) on every unbound Jira issue — zero Jira API calls or snapshot loads!
    const binding = await this.store.getIssueBinding(issueId);
    if (!binding) {
      return { fastExited: true };
    }

    // Ignore non-status issue updates (comments, due-date syncs, labels, assignee edits) to avoid DRIFT spam.
    if (Array.isArray(event.changelog?.items)) {
      const hasStatusChange = event.changelog.items.some(
        (item) =>
          item?.field?.toLowerCase() === 'status' ||
          item?.fieldId?.toLowerCase() === 'status',
      );
      if (!hasStatusChange) {
        return { fastExited: false, driftDetected: false };
      }
    }

    const statusCategoryKey = event.issue?.fields?.status?.statusCategory?.key?.toLowerCase();
    const statusName = event.issue?.fields?.status?.name ?? 'Unknown';
    if (statusCategoryKey !== 'indeterminate' && statusCategoryKey !== 'done') {
      return { fastExited: false, driftDetected: false };
    }

    let commitResult: Awaited<ReturnType<SafetyStore['commitSiteCommand']>> | undefined;
    let ts = this.nowIso();

    // Retry once on raced STALE_SNAPSHOT so a concurrent Studio mutation never silently drops a drift alarm.
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const loaded = await this.store.loadSiteSnapshot(binding.siteId);
      if (!loaded) {
        return { fastExited: false, driftDetected: false };
      }

      const permit = loaded.snapshot.permits[binding.permitId];
      if (!permit) {
        return { fastExited: false, driftDetected: false };
      }

      ts = this.nowIso();
      const evaluation = this.engine.evaluatePermit(loaded.snapshot, binding.permitId, { nowIso: ts });

      const driftOnInProgress =
        statusCategoryKey === 'indeterminate' &&
        (!evaluation.zeroEnergyVerified || evaluation.hasActiveHazard);
      const driftOnDone =
        statusCategoryKey === 'done' &&
        (evaluation.lockCount > 0 || evaluation.hasActiveHazard || permit.phase !== 'RESTORED');

      if (!driftOnInProgress && !driftOnDone) {
        return { fastExited: false, driftDetected: false };
      }

      // Deduplicate against an already-recorded identical active DRIFT_DETECTED alarm on this permit.
      const recentEvents = await this.store.getRecentEvents(binding.siteId, 20);
      const latestDrift = [...recentEvents]
        .reverse()
        .find((ev) => ev.body.eventType === 'DRIFT_DETECTED' && ev.body.issueKey === permit.issueKey);
      if (
        latestDrift &&
        latestDrift.body.details?.statusCategoryKey === statusCategoryKey &&
        latestDrift.body.details?.statusName === statusName &&
        latestDrift.body.details?.effectiveState === evaluation.effectiveState &&
        latestDrift.body.details?.lockCount === evaluation.lockCount
      ) {
        const permitMutatedAfterDrift = recentEvents.some(
          (ev) =>
            ev.sequence > latestDrift.sequence &&
            ev.body.eventType !== 'DRIFT_DETECTED' &&
            ev.body.eventType !== 'LAYOUT_UPDATED' &&
            ev.body.eventType !== 'REMEDIATION_STAGED',
        );
        if (!permitMutatedAfterDrift) {
          return { fastExited: false, driftDetected: false };
        }
      }

      const commandId = `drift-${issueId}-${loaded.head.revision + 1}-${hashCanonical({ statusCategoryKey, statusName, ts }).slice(0, 8)}`;
      const driftReason = driftOnDone
        ? `Jira issue ${permit.issueKey} moved to Done ("${statusName}") while ${evaluation.lockCount} active padlock(s) or phase ${permit.phase} remain unresolved.`
        : `Jira issue ${permit.issueKey} moved to In Progress ("${statusName}") before zero-energy verification (state=${evaluation.effectiveState}).`;

      try {
        commitResult = await this.store.commitSiteCommand({
          siteId: binding.siteId,
          commandId,
          requestHash: hashCanonical({ op: 'driftDetected', issueId, statusCategoryKey, statusName, rev: loaded.head.revision }),
          expectedStamp: loaded.head.stamp,
          nextSnapshot: structuredClone(loaded.snapshot),
          eventDraft: {
            siteId: binding.siteId,
            actor: 'system:jira-trigger',
            actorDisplayName: 'ZeroEnergy Drift Monitor',
            commandId,
            eventType: 'DRIFT_DETECTED',
            issueKey: permit.issueKey,
            equipmentId: permit.scope.targetNodeId,
            topologyHash: loaded.snapshot.topologyHash,
            evidenceHashes: [hashCanonical({ issueId, statusName, statusCategoryKey, evaluation })],
            summary: driftReason,
            details: {
              statusName,
              statusCategoryKey,
              effectiveState: evaluation.effectiveState,
              lockCount: evaluation.lockCount,
              zeroEnergyVerified: evaluation.zeroEnergyVerified,
            },
            timestamp: ts,
          },
        });
        break;
      } catch (err) {
        if (err instanceof SafetyStoreError && err.code === 'STALE_SNAPSHOT' && attempt === 0) {
          continue;
        }
        throw err;
      }
    }

    // Async Forge product triggers lack interactive asUser() OAuth context:
    // ONLY update KVS JQL index + refreshJql() (asApp()), NEVER call projectAllPermitsToJira() (asUser()).
    try {
      const latest = await this.store.loadSiteSnapshot(binding.siteId);
      if (latest && commitResult && !commitResult.replayed) {
        const latestEvals = this.engine.evaluateAllPermits(latest.snapshot, { nowIso: ts });
        const latestLocks = this.engine.computeAllDeviceLocks(latest.snapshot);
        const contrib = buildSiteJqlContributionFromEvaluations(
          latest.snapshot,
          latestEvals,
          latestLocks,
          ts,
        );
        await this.store.updateJqlIndexForSite(binding.siteId, contrib);
        await this.refreshJql();
      }
    } catch (err) {
      if (isForgeAuthChallenge(err) || err instanceof JiraRateLimitError) {
        // Trigger runs asynchronously outside interactive consent; never break Jira issue updates.
      }
    }

    return { fastExited: false, driftDetected: true };
  }

  async resolveIssueContextStatus(jiraIssueId: string): Promise<IssueContextLozengeStatus> {
    const binding =
      (await this.store.getIssueBinding(jiraIssueId)) ??
      (await this.store.getIssueBindingByKey(jiraIssueId));
    if (!binding) {
      return {
        status: {
          type: 'lozenge',
          value: { label: 'LOTO PERMIT', type: 'default' },
        },
      };
    }

    // Verify caller's asUser() access & propagate NEEDS_AUTHENTICATION_ERR before exposing permit state.
    const live = (await this.jira.bulkFetchLiveIssues([binding.jiraIssueId]))[binding.jiraIssueId];
    if (!live?.accessible || live.issueId !== binding.jiraIssueId) {
      return {
        status: {
          type: 'lozenge',
          value: { label: 'LOTO PERMIT', type: 'default' },
        },
      };
    }

    const loaded = await this.store.loadSiteSnapshot(binding.siteId);
    if (!loaded || !loaded.snapshot.permits[binding.permitId]) {
      return {
        status: {
          type: 'lozenge',
          value: { label: 'UNVERIFIED', type: 'moved' },
        },
      };
    }

    const { snapshot } = loaded;
    const permit = snapshot.permits[binding.permitId];
    const evaluation = this.engine.evaluatePermit(snapshot, binding.permitId, {
      nowIso: this.nowIso(),
    });

    // Canonical 5-tier issueContext lozenge precedence (aligned 1:1 with IssueContextView.tsx):
    // 1. effectiveState === 'BACKFEED_BLOCKED' || (protected phase && backfeedCount > 0) -> BACKFEED HAZARD (removed)
    const isProtectedPhase = permit.phase !== 'DRAFT' && permit.phase !== 'RESTORED';
    if (
      evaluation.effectiveState === 'BACKFEED_BLOCKED' ||
      (isProtectedPhase && evaluation.backfeedCount > 0)
    ) {
      return {
        status: {
          type: 'lozenge',
          value: { label: 'BACKFEED HAZARD', type: 'removed' },
        },
      };
    }

    // Compute distinct shared lock count across this permit's required isolators and permit claims.
    const deviceLocks = this.engine.computeAllDeviceLocks(snapshot);
    let maxSharedLockCount = 0;
    const reqDeviceIds = new Set<Id>([
      ...permit.scope.mandatoryDeviceIds,
      ...permit.isolationRequirements.map((r) => r.deviceId),
    ]);
    for (const devId of reqDeviceIds) {
      const dl = deviceLocks[devId];
      if (dl && dl.activePermitIds.length >= 2 && dl.lockCount >= 2) {
        if (dl.lockCount > maxSharedLockCount) {
          maxSharedLockCount = dl.lockCount;
        }
      }
    }
    const effectiveLockCount = Math.max(maxSharedLockCount, evaluation.lockCount);

    // 2. zeroEnergyVerified && effectiveLockCount >= 2 -> SHARED LOCK (N) (new)
    if (evaluation.zeroEnergyVerified && effectiveLockCount >= 2) {
      return {
        status: {
          type: 'lozenge',
          value: { label: `SHARED LOCK (${effectiveLockCount})`, type: 'new' },
        },
      };
    }

    // 3. zeroEnergyVerified -> ZERO ENERGY ✓ (success)
    if (evaluation.zeroEnergyVerified) {
      return {
        status: {
          type: 'lozenge',
          value: { label: 'ZERO ENERGY ✓', type: 'success' },
        },
      };
    }

    // 4. UNKNOWN_UNVERIFIED / unverified topology / (ISOLATION_LOCKED with all isolate locks applied) -> UNVERIFIED (moved)
    const missingIsolationLocks = evaluation.missingIsolators.filter((r) => r.purpose === 'ISOLATE');
    if (
      !snapshot.topology.verified ||
      evaluation.effectiveState === 'UNKNOWN_UNVERIFIED' ||
      (evaluation.effectiveState === 'ISOLATION_LOCKED' && missingIsolationLocks.length === 0)
    ) {
      return {
        status: {
          type: 'lozenge',
          value: { label: 'UNVERIFIED', type: 'moved' },
        },
      };
    }

    // 5. Default (DRAFT, CLEARANCE_REQUESTED, or ISOLATION_LOCKED missing isolation locks) -> ISOLATING (inprogress)
    return {
      status: {
        type: 'lozenge',
        value: { label: 'ISOLATING', type: 'inprogress' },
      },
    };
  }

  // --- Wave 1B Moonshot RPC / Action Methods ---

  async getSiteHeadStatus(req: GetSiteHeadStatusRequest): Promise<SiteHeadStatusResponse> {
    const head = await this.store.getSiteHead(req.siteId);
    if (!head) {
      throw new SafetyCommandError('NOT_FOUND', `Site ${req.siteId} not found`);
    }
    return {
      siteId: req.siteId,
      stamp: head.stamp,
      revision: head.revision,
      headEventHash: head.eventHash,
      topologyHash: head.topologyHash,
    };
  }

  private computeReplayDelta(
    beforeSnapshot: SiteSnapshot | undefined,
    beforeEvals: Record<Id, PermitEvaluation>,
    beforeLocks: Record<Id, DeviceLockSummary>,
    afterSnapshot: SiteSnapshot,
    afterEvals: Record<Id, PermitEvaluation>,
    afterLocks: Record<Id, DeviceLockSummary>,
  ): ReplayFrameDelta {
    const deviceChanges: ReplayFrameDelta['deviceChanges'] = [];
    const lockCountChanges: ReplayFrameDelta['lockCountChanges'] = [];
    const permitStateChanges: ReplayFrameDelta['permitStateChanges'] = [];
    const residualChanges: ReplayFrameDelta['residualChanges'] = [];
    const highlights: string[] = [];

    const allDeviceIds = [
      ...new Set([
        ...Object.keys(beforeSnapshot?.observations ?? {}),
        ...Object.keys(afterSnapshot.observations),
      ]),
    ].sort();

    for (const deviceId of allDeviceIds) {
      const bObs = beforeSnapshot?.observations[deviceId];
      const aObs = afterSnapshot.observations[deviceId];
      const beforePosition = bObs?.position ?? 'MISSING';
      const afterPosition = aObs?.position ?? 'MISSING';
      if (beforePosition !== afterPosition || bObs?.fault !== aObs?.fault) {
        deviceChanges.push({
          deviceId,
          beforePosition,
          afterPosition,
          ...(bObs?.fault ? { beforeFault: bObs.fault } : {}),
          ...(aObs?.fault ? { afterFault: aObs.fault } : {}),
        });
        if (beforeSnapshot) {
          highlights.push(`${deviceId}: ${beforePosition} → ${afterPosition}`);
        }
      }
    }

    const allLockDevices = [
      ...new Set([...Object.keys(beforeLocks), ...Object.keys(afterLocks)]),
    ].sort();
    for (const deviceId of allLockDevices) {
      const beforeCount = beforeLocks[deviceId]?.lockCount ?? 0;
      const afterCount = afterLocks[deviceId]?.lockCount ?? 0;
      if (beforeCount !== afterCount) {
        lockCountChanges.push({ deviceId, beforeCount, afterCount });
        if (beforeSnapshot) {
          const diff = afterCount - beforeCount;
          highlights.push(
            `${diff > 0 ? '+' : ''}${diff} padlock on ${deviceId} (${beforeCount} → ${afterCount})`,
          );
        }
      }
    }

    const allPermitIds = [
      ...new Set([
        ...Object.keys(beforeSnapshot?.permits ?? {}),
        ...Object.keys(afterSnapshot.permits),
      ]),
    ].sort();
    for (const permitId of allPermitIds) {
      const bPermit = beforeSnapshot?.permits[permitId];
      const aPermit = afterSnapshot.permits[permitId];
      const beforeState: PermitState | 'UNBOUND' = bPermit
        ? (beforeEvals[permitId]?.effectiveState ?? bPermit.phase)
        : 'UNBOUND';
      const afterState: PermitState | 'UNBOUND' = aPermit
        ? (afterEvals[permitId]?.effectiveState ?? aPermit.phase)
        : 'UNBOUND';
      if (beforeState !== afterState) {
        const issueKey = aPermit?.issueKey ?? bPermit?.issueKey ?? permitId;
        permitStateChanges.push({ permitId, issueKey, beforeState, afterState });
        if (beforeSnapshot) {
          highlights.push(`${issueKey}: ${beforeState} → ${afterState}`);
        }
      }
    }

    const residualMetaById = new Map(afterSnapshot.topology.residuals.map((r) => [r.id, r]));
    const allResidualIds = [
      ...new Set([
        ...Object.keys(beforeSnapshot?.residuals ?? {}),
        ...Object.keys(afterSnapshot.residuals),
      ]),
    ].sort();
    for (const residualId of allResidualIds) {
      const bRes = beforeSnapshot?.residuals[residualId];
      const aRes = afterSnapshot.residuals[residualId];
      const beforeEnergized = bRes ? bRes.energizedLatch : true;
      const afterEnergized = aRes ? aRes.energizedLatch : true;
      if (!beforeSnapshot || beforeEnergized !== afterEnergized) {
        const meta = residualMetaById.get(residualId);
        const nominal = meta ? `${meta.nominalReading} ${meta.unit}` : undefined;
        const zero = meta ? `0.0 ${meta.unit}` : undefined;
        const beforeReading = beforeEnergized ? nominal : zero;
        const afterReading = afterEnergized ? nominal : zero;
        if (beforeSnapshot) {
          residualChanges.push({
            residualId,
            beforeEnergized,
            afterEnergized,
            beforeReading,
            afterReading,
          });
          highlights.push(
            `${residualId}: ${beforeEnergized ? (nominal ?? 'ENERGIZED') : (zero ?? '0.0')} → ${afterEnergized ? (nominal ?? 'ENERGIZED') : `${zero ?? '0.0'} ✓`}`,
          );
        }
      }
    }

    if (!beforeSnapshot) {
      highlights.push(`Genesis snapshot rev ${afterSnapshot.revision} (${allPermitIds.length} permit(s))`);
    }

    return {
      deviceChanges,
      lockCountChanges,
      permitStateChanges,
      residualChanges,
      highlights,
    };
  }

  async getReplayFrame(req: GetReplayFrameRequest): Promise<ReplayFramePayload> {
    if (!Number.isSafeInteger(req.sequence) || req.sequence < 1) {
      throw new SafetyCommandError(
        'VALIDATION_ERROR',
        `Invalid replay sequence ${String(req.sequence)}; must be a positive integer.`,
      );
    }

    const head = await this.store.getSiteHead(req.siteId);
    if (!head) {
      throw new SafetyCommandError('NOT_FOUND', `Site ${req.siteId} not found`);
    }
    if (req.sequence > head.revision) {
      throw new SafetyCommandError(
        'NOT_FOUND',
        `Replay sequence ${req.sequence} exceeds latest revision ${head.revision} for site ${req.siteId}`,
      );
    }

    const event = await this.store.getEvent(req.siteId, req.sequence);
    if (!event) {
      throw new SafetyStoreError(
        'CORRUPT_STORE',
        `Missing audit event ${req.sequence} of ${head.revision} for site ${req.siteId}`,
      );
    }

    // Fail-closed digest verification on historical manifest, topology, and all state chunks.
    const afterSnapshot = await this.store.loadSnapshotByManifestHash(
      req.siteId,
      event.body.afterManifestHash,
    );

    const hasBefore =
      req.sequence > 1 &&
      Boolean(event.body.beforeManifestHash) &&
      event.body.beforeManifestHash !== GENESIS_HASH;
    const beforeSnapshot = hasBefore
      ? await this.store.loadSnapshotByManifestHash(req.siteId, event.body.beforeManifestHash)
      : undefined;

    const frameNowIso = event.body.timestamp;
    const rawAfterEvals = this.engine.evaluateAllPermits(afterSnapshot, { nowIso: frameNowIso });
    const rawAfterLocks = this.engine.computeAllDeviceLocks(afterSnapshot);
    const rawBeforeEvals = beforeSnapshot
      ? this.engine.evaluateAllPermits(beforeSnapshot, { nowIso: frameNowIso })
      : {};
    const rawBeforeLocks = beforeSnapshot ? this.engine.computeAllDeviceLocks(beforeSnapshot) : {};

    const rawDelta = this.computeReplayDelta(
      beforeSnapshot,
      rawBeforeEvals,
      rawBeforeLocks,
      afterSnapshot,
      rawAfterEvals,
      rawAfterLocks,
    );

    // Mandatory security guardrail: check caller's CURRENT asUser() Jira permissions across all permits & event keys!
    const allIssueIdsOrKeys = new Set<string>();
    const issueIdByKey = new Map<string, string>();
    for (const permit of [
      ...Object.values(afterSnapshot.permits),
      ...Object.values(beforeSnapshot?.permits ?? {}),
    ]) {
      allIssueIdsOrKeys.add(permit.jiraIssueId);
      issueIdByKey.set(permit.issueKey, permit.jiraIssueId);
    }
    if (event.body.issueKey) {
      allIssueIdsOrKeys.add(issueIdByKey.get(event.body.issueKey) ?? event.body.issueKey);
    }
    if (Array.isArray(event.body.details?.createdIssueKeys)) {
      for (const k of event.body.details.createdIssueKeys) {
        if (typeof k === 'string') {
          allIssueIdsOrKeys.add(issueIdByKey.get(k) ?? k);
        }
      }
    }

    const liveIssues =
      allIssueIdsOrKeys.size > 0
        ? await this.jira.bulkFetchLiveIssues([...allIssueIdsOrKeys])
        : {};

    const historicalHead: SiteHeadRecord = {
      stamp: afterSnapshot.stamp,
      revision: head.revision,
      manifestHash: event.body.afterManifestHash,
      eventHash: event.eventHash,
      topologyHash: afterSnapshot.topologyHash,
      projectKey: afterSnapshot.projectKey,
      isExample: afterSnapshot.isExample,
    };

    const redactedSiteView = await this.buildSiteView(
      afterSnapshot,
      historicalHead,
      liveIssues,
      { nowIso: frameNowIso, recentEvents: [event] },
    );

    const currentSnapshot =
      head.manifestHash !== event.body.afterManifestHash
        ? await this.store.loadSnapshotByManifestHash(req.siteId, head.manifestHash).catch(() => undefined)
        : undefined;
    const replaySnapshots = [
      afterSnapshot,
      ...(beforeSnapshot ? [beforeSnapshot] : []),
      ...(currentSnapshot ? [currentSnapshot] : []),
    ];

    // Collect every restricted Jira key & worker identity referenced across replay snapshots or event body.
    const candidateKeys = new Set<string>(issueIdByKey.keys());
    if (event.body.issueKey) candidateKeys.add(event.body.issueKey);
    if (Array.isArray(event.body.details?.createdIssueKeys)) {
      for (const k of event.body.details.createdIssueKeys) {
        if (typeof k === 'string') candidateKeys.add(k);
      }
    }
    const { restrictedKeys: snapshotRestrictedKeys, restrictedNames } = collectRestrictedIdentities(
      liveIssues,
      replaySnapshots,
    );
    const restrictedKeySet = new Set<string>(snapshotRestrictedKeys);
    for (const key of candidateKeys) {
      const id = issueIdByKey.get(key);
      const status = liveIssues[id ?? key];
      if (!status?.accessible || (id ? status.issueId !== id : status.issueKey !== key)) {
        restrictedKeySet.add(key);
      }
    }
    const restrictedKeys = [...restrictedKeySet];

    const [redactedEvent] = redactAuditEvents([event], restrictedKeys, restrictedNames);

    const redactedDelta: ReplayFrameDelta = {
      ...rawDelta,
      permitStateChanges: rawDelta.permitStateChanges.map((change) =>
        restrictedKeySet.has(change.issueKey)
          ? {
              ...change,
              permitId: maskReferences(change.permitId, restrictedKeys),
              issueKey: REDACTED_ISSUE_LABEL,
            }
          : change,
      ),
      highlights: rawDelta.highlights.map((text) =>
        sanitizeText(text, restrictedKeys, restrictedNames),
      ),
    };

    return {
      siteId: req.siteId,
      sequence: req.sequence,
      totalEvents: head.revision,
      event: redactedEvent,
      beforeManifestHash: event.body.beforeManifestHash,
      afterManifestHash: event.body.afterManifestHash,
      manifestVerified: true,
      snapshot: redactedSiteView.snapshot,
      observedReachability: redactedSiteView.observedReachability,
      proofReachability: redactedSiteView.proofReachability,
      permitEvaluations: redactedSiteView.permitEvaluations,
      deviceLocks: redactedSiteView.deviceLocks,
      simopsPlan: redactedSiteView.simopsPlan,
      delta: redactedDelta,
      liveJiraIssues: redactedSiteView.liveJiraIssues,
      stagedDrafts: redactedSiteView.stagedDrafts,
      headEventHash: event.eventHash,
      eventCount: head.revision,
      activeDriftAlerts: redactedSiteView.activeDriftAlerts,
    };
  }

  async analyzeN1Resilience(req: AnalyzeN1ResilienceRequest): Promise<ResilienceReport> {
    const loaded = await this.store.loadSiteSnapshot(req.siteId);
    if (!loaded) {
      throw new SafetyCommandError('NOT_FOUND', `Site ${req.siteId} not found`);
    }

    const analyzer = this.engine.analyzeN1Resilience ?? analyzeN1Resilience;
    const rawReport = analyzer(loaded.snapshot, {
      nowIso: this.nowIso(),
      includeDeviceIds: req.includeDeviceIds,
    });

    const permitIssueIds = Object.values(loaded.snapshot.permits).map((p) => p.jiraIssueId);
    const liveIssues =
      permitIssueIds.length > 0 ? await this.jira.bulkFetchLiveIssues(permitIssueIds) : {};

    return redactResilienceReportForUser(rawReport, liveIssues, loaded.snapshot);
  }

  async generateSwitchingRunbook(req: GenerateSwitchingRunbookRequest): Promise<SwitchingRunbook> {
    const loaded = await this.store.loadSiteSnapshot(req.siteId);
    if (!loaded) {
      throw new SafetyCommandError('NOT_FOUND', `Site ${req.siteId} not found`);
    }

    const targetNode = loaded.snapshot.topology.nodes.find((n) => n.id === req.targetNodeId);
    if (!targetNode) {
      throw new SafetyCommandError(
        'NOT_FOUND',
        `Equipment node ${req.targetNodeId} not found in site ${req.siteId}`,
      );
    }

    if (req.permitId) {
      const permit = loaded.snapshot.permits[req.permitId];
      if (!permit) {
        throw new SafetyCommandError('NOT_FOUND', `Permit ${req.permitId} not found`);
      }
      await this.requirePermitAccess(permit);
    }

    const composer = this.engine.composeSwitchingRunbook ?? composeSwitchingRunbook;
    const rawRunbook = composer(loaded.snapshot, req.targetNodeId, req.mode ?? 'BOTH', {
      nowIso: this.nowIso(),
      permitId: req.permitId,
      includeLiveDeadLive: true,
    });

    const permitIssueIds = Object.values(loaded.snapshot.permits).map((p) => p.jiraIssueId);
    const liveIssues =
      permitIssueIds.length > 0 ? await this.jira.bulkFetchLiveIssues(permitIssueIds) : {};

    return redactSwitchingRunbookForUser(rawRunbook, liveIssues, loaded.snapshot);
  }

  async operateUnlockedDevice(req: OperateUnlockedDeviceRequest): Promise<SiteViewPayload> {
    const currentUser = await this.jira.getCurrentUser();
    const requestHash = hashCanonical({
      op: 'operateUnlockedDevice',
      siteId: req.siteId,
      deviceId: req.deviceId,
      desiredPosition: req.desiredPosition,
      actor: currentUser.accountId,
    });
    const replay = await this.checkIdempotentReplay(req.siteId, req.commandId, requestHash);
    if (replay.replayed) {
      const latest = await this.store.loadSiteSnapshot(req.siteId);
      if (!latest) throw new SafetyCommandError('NOT_FOUND', `Site ${req.siteId} not found`);
      return this.buildSiteView(latest.snapshot, latest.head);
    }

    const loaded = await this.store.loadSiteSnapshot(req.siteId);
    if (!loaded) {
      throw new SafetyCommandError('NOT_FOUND', `Site ${req.siteId} not found`);
    }
    await this.requireSiteCoordinator(
      loaded.snapshot,
      currentUser.accountId,
      'unlocked switchgear operation',
    );

    return this.executeSafeSwitchActions(
      loaded.snapshot,
      [{ deviceId: req.deviceId, desiredPosition: req.desiredPosition }],
      currentUser,
      req.commandId,
      req.expectedStamp,
      requestHash,
    );
  }

  async saveNodeLayout(req: SaveNodeLayoutRequest): Promise<SiteViewPayload> {
    const currentUser = await this.jira.getCurrentUser();
    const requestHash = hashCanonical({
      op: 'saveNodeLayout',
      siteId: req.siteId,
      nodeLayouts: req.nodeLayouts,
      zoneBounds: req.zoneBounds ?? {},
      actor: currentUser.accountId,
    });
    const replay = await this.checkIdempotentReplay(req.siteId, req.commandId, requestHash);
    if (replay.replayed) {
      const latest = await this.store.loadSiteSnapshot(req.siteId);
      if (!latest) throw new SafetyCommandError('NOT_FOUND', `Site ${req.siteId} not found`);
      return this.buildSiteView(latest.snapshot, latest.head);
    }

    const loaded = await this.store.loadSiteSnapshot(req.siteId);
    if (!loaded) {
      throw new SafetyCommandError('NOT_FOUND', `Site ${req.siteId} not found`);
    }
    const { snapshot } = loaded;
    await this.requireSiteCoordinator(snapshot, currentUser.accountId, 'schematic layout update');
    const nextSnapshot = structuredClone(snapshot);
    const nodeById = new Map(nextSnapshot.topology.nodes.map((n) => [n.id, n]));
    const zoneById = new Map(nextSnapshot.topology.zones.map((z) => [z.id, z]));

    const movedNodeIds: Id[] = [];
    for (const [nodeId, coord] of Object.entries(req.nodeLayouts ?? {})) {
      const node = nodeById.get(nodeId);
      if (!node) {
        throw new SafetyCommandError(
          'VALIDATION_ERROR',
          `Node ${nodeId} not found in site ${req.siteId} topology`,
        );
      }
      if (!coord || !Number.isFinite(coord.x) || !Number.isFinite(coord.y)) {
        throw new SafetyCommandError(
          'VALIDATION_ERROR',
          `Invalid layout coordinates for node ${nodeId}`,
        );
      }
      node.layout = { x: Math.round(coord.x), y: Math.round(coord.y) };
      movedNodeIds.push(nodeId);
    }

    const movedZoneIds: Id[] = [];
    for (const [zoneId, bounds] of Object.entries(req.zoneBounds ?? {})) {
      const zone = zoneById.get(zoneId);
      if (!zone) {
        throw new SafetyCommandError(
          'VALIDATION_ERROR',
          `Zone ${zoneId} not found in site ${req.siteId} topology`,
        );
      }
      if (
        !bounds ||
        !Number.isFinite(bounds.x) ||
        !Number.isFinite(bounds.y) ||
        !Number.isFinite(bounds.width) ||
        !Number.isFinite(bounds.height) ||
        bounds.width <= 0 ||
        bounds.height <= 0
      ) {
        throw new SafetyCommandError(
          'VALIDATION_ERROR',
          `Invalid bounds for zone ${zoneId}`,
        );
      }
      zone.bounds = {
        x: Math.round(bounds.x),
        y: Math.round(bounds.y),
        width: Math.round(bounds.width),
        height: Math.round(bounds.height),
      };
      movedZoneIds.push(zoneId);
    }

    if (movedNodeIds.length === 0 && movedZoneIds.length === 0) {
      throw new SafetyCommandError(
        'VALIDATION_ERROR',
        'Must supply at least one nodeLayouts or zoneBounds update.',
      );
    }

    // Visual-only update: logical topologyHash MUST remain identical so active ZERO_ENERGY_VERIFIED permits stay intact.
    const logicalHash = this.engine.computeTopologyHash(nextSnapshot.topology);
    if (logicalHash !== snapshot.topologyHash) {
      throw new SafetyCommandError(
        'VALIDATION_ERROR',
        'Layout update unexpectedly altered logical topologyHash.',
      );
    }
    nextSnapshot.topologyHash = snapshot.topologyHash;

    const ts = this.nowIso();
    await this.store.commitSiteCommand({
      siteId: req.siteId,
      commandId: req.commandId,
      requestHash,
      expectedStamp: req.expectedStamp,
      nextSnapshot,
      eventDraft: {
        siteId: req.siteId,
        actor: currentUser.accountId,
        actorDisplayName: currentUser.displayName,
        commandId: req.commandId,
        eventType: 'LAYOUT_UPDATED',
        topologyHash: nextSnapshot.topologyHash,
        evidenceHashes: [hashCanonical({ nodeLayouts: req.nodeLayouts, zoneBounds: req.zoneBounds ?? {} })],
        summary: `${currentUser.displayName} updated schematic layout for ${movedNodeIds.length} node(s)${movedZoneIds.length > 0 ? ` and ${movedZoneIds.length} zone(s)` : ''} (logical topologyHash preserved)`,
        details: { movedNodeIds: movedNodeIds.sort(), movedZoneIds: movedZoneIds.sort() },
        timestamp: ts,
      },
    });

    const latest = (await this.store.loadSiteSnapshot(req.siteId))!;
    return this.buildSiteView(latest.snapshot, latest.head);
  }

  async reverifyPermitsForTopology(req: ReverifyPermitsForTopologyRequest): Promise<SiteViewPayload> {
    const currentUser = await this.jira.getCurrentUser();
    const sortedPermitIds = req.permitIds ? [...new Set(req.permitIds)].sort() : [];
    const requestHash = hashCanonical({
      op: 'reverifyPermitsForTopology',
      siteId: req.siteId,
      permitIds: sortedPermitIds,
      rationale: req.rationale ?? '',
      actor: currentUser.accountId,
    });
    const replay = await this.checkIdempotentReplay(req.siteId, req.commandId, requestHash);
    if (replay.replayed) {
      const latest = await this.store.loadSiteSnapshot(req.siteId);
      if (!latest) throw new SafetyCommandError('NOT_FOUND', `Site ${req.siteId} not found`);
      return this.buildSiteView(latest.snapshot, latest.head);
    }

    const loaded = await this.store.loadSiteSnapshot(req.siteId);
    if (!loaded) {
      throw new SafetyCommandError('NOT_FOUND', `Site ${req.siteId} not found`);
    }
    const { snapshot } = loaded;
    await this.requireSiteCoordinator(
      snapshot,
      currentUser.accountId,
      'permit topology re-baselining',
    );
    if (!snapshot.topology.verified) {
      throw new SafetyCommandError(
        'GUARD_BLOCKED',
        'Cannot re-baseline permits while facility topology is unverified — mark topology verified first.',
      );
    }

    const candidatePermits =
      sortedPermitIds.length > 0
        ? sortedPermitIds.map((pid) => {
            const p = snapshot.permits[pid];
            if (!p) throw new SafetyCommandError('NOT_FOUND', `Permit ${pid} not found`);
            return p;
          })
        : Object.values(snapshot.permits).filter((p) => p.phase !== 'RESTORED');

    if (candidatePermits.length === 0) {
      throw new SafetyCommandError('VALIDATION_ERROR', 'No active permits available to re-baseline.');
    }

    const liveMap = await this.jira.bulkFetchLiveIssues(candidatePermits.map((p) => p.jiraIssueId));
    for (const permit of candidatePermits) {
      const live = liveMap[permit.jiraIssueId];
      if (!live?.accessible || live.issueId !== permit.jiraIssueId) {
        throw new SafetyCommandError(
          'FORBIDDEN',
          'Cannot re-baseline permits containing a restricted Jira issue.',
        );
      }
    }

    const ts = this.nowIso();
    const nextSnapshot = structuredClone(snapshot);
    const nodeMap = new Map(nextSnapshot.topology.nodes.map((n) => [n.id, n]));
    const basePortRefs = new Set<string>();
    for (const node of nextSnapshot.topology.nodes) {
      for (const port of node.ports) {
        basePortRefs.add(`${node.id}.${port.id}`);
      }
    }

    const rebaselinedPermitIds: Id[] = [];
    const epochBumpedPermitIds: Id[] = [];
    const blockedPermitIds: Id[] = [];

    for (const origPermit of candidatePermits) {
      if (origPermit.phase === 'RESTORED') continue;
      const nextPermit = nextSnapshot.permits[origPermit.id];
      const targetNode = nodeMap.get(nextPermit.scope.targetNodeId);
      const protectedPortKeys = nextPermit.scope.protectedPorts.map(portKey);
      if (
        !targetNode ||
        protectedPortKeys.length === 0 ||
        protectedPortKeys.some((pk) => !basePortRefs.has(pk))
      ) {
        blockedPermitIds.push(origPermit.id);
        continue;
      }

      // Trial-rebind this permit to the verified topologyHash and evaluate against Gproof.
      const prevTopologyHash = nextPermit.topologyHash;
      const prevHolds = [...nextPermit.holds];
      nextPermit.topologyHash = nextSnapshot.topologyHash;
      nextPermit.holds = nextPermit.holds.filter((h) => h !== 'UNKNOWN_UNVERIFIED');

      const trialEval = this.engine.evaluatePermit(nextSnapshot, nextPermit.id, { nowIso: ts });
      const missingIsolateLocks = trialEval.missingIsolators.filter((r) => r.purpose === 'ISOLATE');
      const isProtected = nextPermit.phase !== 'DRAFT';

      if (
        trialEval.backfeedCount > 0 ||
        nextPermit.holds.includes('BACKFEED_BLOCKED') ||
        (isProtected && missingIsolateLocks.length > 0)
      ) {
        // Unsafe under the new topology — keep original topologyHash & holds intact!
        nextPermit.topologyHash = prevTopologyHash;
        nextPermit.holds = prevHolds;
        blockedPermitIds.push(origPermit.id);
        continue;
      }

      // Recompute Gproof AFTER updating nextPermit.topologyHash so locked valves/breakers on this permit are respected!
      const permitProofGraph = expandGraph(nextSnapshot, 'PROOF');
      // Check whether this permit's exposed residuals or mandatory isolator topology actually changed.
      const currentResidualIds = new Set(nextPermit.scope.residualIds);
      const exposedResidualsNow = new Set<Id>();
      for (const residual of nextSnapshot.topology.residuals) {
        const reached = flood(permitProofGraph, [portKey(residual.reservoir)]);
        if (
          protectedPortKeys.some((pk) => reached.has(pk)) ||
          residual.exposedPorts.some((ep) => protectedPortKeys.includes(portKey(ep)))
        ) {
          exposedResidualsNow.add(residual.id);
        }
      }
      const newResidualsAppeared = [...exposedResidualsNow].some((rid) => !currentResidualIds.has(rid));
      const existingPortIds = new Set(targetNode.ports.map((p) => p.id));
      const newTargetPortsAppeared = targetNode.ports.some(
        (p) => !nextPermit.scope.protectedPorts.some((pp) => pp.nodeId === targetNode.id && pp.portId === p.id),
      );
      const mandatoryCutMissingFromTopology = nextPermit.scope.mandatoryDeviceIds.some((devId) => {
        const n = nodeMap.get(devId);
        return !n || !n.device || !n.device.approvedIsolationDevice;
      });
      const cutOrScopeChanged =
        newResidualsAppeared ||
        newTargetPortsAppeared ||
        mandatoryCutMissingFromTopology ||
        nextPermit.scope.protectedPorts.some((pp) => pp.nodeId === targetNode.id && !existingPortIds.has(pp.portId));

      if (cutOrScopeChanged) {
        nextPermit.isolationEpoch += 1;
        nextPermit.scope.residualIds = [...new Set([...nextPermit.scope.residualIds, ...exposedResidualsNow])].sort();
        for (const rid of exposedResidualsNow) {
          if (!currentResidualIds.has(rid)) {
            nextSnapshot.residuals[rid] = {
              residualId: rid,
              energizedLatch: true,
              dischargeEpoch: nextPermit.isolationEpoch,
            };
          }
        }
        epochBumpedPermitIds.push(nextPermit.id);
      } else {
        // Permit's upstream cut-set and exposed ports/residuals are unchanged:
        // carry forward topologyHash on its valid current-epoch meter readings so unaffected verified permits stay verified!
        const permitMeterIds = new Set(nextPermit.scope.requiredMeterIds);
        for (const meterId of permitMeterIds) {
          const readings = nextSnapshot.meters[meterId];
          if (!readings) continue;
          for (const entry of readings) {
            const belongsToPermit =
              'permitId' in entry && entry.permitId !== undefined
                ? entry.permitId === nextPermit.id
                : true;
            if (
              belongsToPermit &&
              entry.isolationEpoch === nextPermit.isolationEpoch &&
              entry.topologyHash === prevTopologyHash
            ) {
              entry.topologyHash = nextSnapshot.topologyHash;
            }
          }
        }
      }

      nextPermit.revision += 1;
      rebaselinedPermitIds.push(nextPermit.id);
    }

    if (rebaselinedPermitIds.length === 0) {
      throw new SafetyCommandError(
        'GUARD_BLOCKED',
        `No permits could be safely re-baselined onto verified topology rev ${snapshot.topology.revision}; blocked permit(s): [${blockedPermitIds.join(', ')}]`,
        { blockedPermitIds },
      );
    }

    const commitResult = await this.store.commitSiteCommand({
      siteId: req.siteId,
      commandId: req.commandId,
      requestHash,
      expectedStamp: req.expectedStamp,
      nextSnapshot,
      eventDraft: {
        siteId: req.siteId,
        actor: currentUser.accountId,
        actorDisplayName: currentUser.displayName,
        commandId: req.commandId,
        eventType: 'TOPOLOGY_REBASELINED',
        topologyHash: nextSnapshot.topologyHash,
        evidenceHashes: [
          hashCanonical({
            topologyHash: nextSnapshot.topologyHash,
            rebaselinedPermitIds,
            epochBumpedPermitIds,
            blockedPermitIds,
          }),
        ],
        summary: `${currentUser.displayName} re-baselined ${rebaselinedPermitIds.length} permit(s) onto verified topology rev ${nextSnapshot.topology.revision}${epochBumpedPermitIds.length > 0 ? ` (${epochBumpedPermitIds.length} epoch-bumped)` : ''}${blockedPermitIds.length > 0 ? `; ${blockedPermitIds.length} remain blocked` : ''}`,
        details: {
          rebaselinedPermitIds,
          epochBumpedPermitIds,
          blockedPermitIds,
          rationale: req.rationale?.trim() || 'Audited topology re-baseline verification',
        },
        timestamp: ts,
      },
      outboxPayload: { op: 'reverifyPermitsForTopology', permitIds: rebaselinedPermitIds },
      deferJqlIndex: true,
    });

    const latest = (await this.store.loadSiteSnapshot(req.siteId))!;
    if (!commitResult.replayed) {
      await this.syncJqlAndProjections(
        latest.snapshot,
        latest.head,
        req.commandId,
        rebaselinedPermitIds,
      );
    }
    return this.buildSiteView(latest.snapshot, latest.head);
  }

  async performShiftHandover(req: PerformShiftHandoverRequest): Promise<SiteViewPayload> {
    const currentUser = await this.jira.getCurrentUser();
    const incomingAccountId = req.incomingAccountId?.trim() ?? '';
    const incomingDisplayName = req.incomingDisplayName?.trim() ?? '';
    const handoverNotes = req.handoverNotes?.trim() ?? '';

    if (!incomingAccountId || !incomingDisplayName) {
      throw new SafetyCommandError(
        'VALIDATION_ERROR',
        'incomingAccountId and incomingDisplayName are required for OSHA 1910.147(f)(4) shift handover.',
      );
    }

    const requestHash = hashCanonical({
      op: 'performShiftHandover',
      siteId: req.siteId,
      permitId: req.permitId,
      outgoingAccountId: currentUser.accountId,
      incomingAccountId,
      incomingDisplayName,
      incomingLockSerial: req.incomingLockSerial?.trim() ?? '',
      handoverNotes,
      deviceIds: req.deviceIds ? [...new Set(req.deviceIds)].sort() : [],
    });
    const replay = await this.checkIdempotentReplay(req.siteId, req.commandId, requestHash);
    if (replay.replayed) {
      const latest = await this.store.loadSiteSnapshot(req.siteId);
      if (!latest) throw new SafetyCommandError('NOT_FOUND', `Site ${req.siteId} not found`);
      return this.buildSiteView(latest.snapshot, latest.head);
    }

    const loaded = await this.store.loadSiteSnapshot(req.siteId);
    if (!loaded) {
      throw new SafetyCommandError('NOT_FOUND', `Site ${req.siteId} not found`);
    }
    const { snapshot, head } = loaded;
    const permit = snapshot.permits[req.permitId];
    if (!permit) {
      throw new SafetyCommandError('NOT_FOUND', `Permit ${req.permitId} not found`);
    }
    await this.requirePermitAccess(permit);

    // Single-source OSHA 1910.147(f)(4) enforcement (distinct incoming worker, active locked permit,
    // fault-free locked devices, and zero-gap continuity) lives in lockbox.ts.
    const handoverCheck = validateShiftHandover(snapshot, {
      permitId: permit.id,
      outgoingAccountId: currentUser.accountId,
      incomingAccountId,
      incomingDisplayName,
      deviceIds: req.deviceIds,
    });
    if (!handoverCheck.allowed) {
      throw new SafetyCommandError(
        'GUARD_BLOCKED',
        `OSHA 1910.147(f)(4) shift handover refused: ${handoverCheck.reasons.join('; ')}`,
        { reasons: handoverCheck.reasons },
      );
    }
    // The incoming worker affixes a personal lock, so the (e)(3)(iii) return-to-work hold applies to them too.
    const incomingHolds = pendingReturnToWorkHolds(snapshot, incomingAccountId);
    if (incomingHolds.length) {
      throw new SafetyCommandError(
        'GUARD_BLOCKED',
        `OSHA 1910.147(e)(3)(iii) return-to-work hold: ${incomingDisplayName} must acknowledge emergency lock removal(s) [${incomingHolds.map((r) => r.id).join(', ')}] before receiving a shift handover.`,
        { pendingRemovalIds: incomingHolds.map((r) => r.id) },
      );
    }

    const filterDeviceSet = req.deviceIds?.length ? new Set(req.deviceIds) : undefined;
    const outgoingClaims = activeClaims(snapshot).filter((c) => {
      if (c.permitId !== permit.id) return false;
      const pl = snapshot.personalLocks[c.personalLockId];
      if (!pl || pl.holderAccountId !== currentUser.accountId) return false;
      if (filterDeviceSet) {
        const el = snapshot.equipmentLocks[c.equipmentLockId];
        if (!el || !filterDeviceSet.has(el.deviceId)) return false;
      }
      return true;
    });

    if (outgoingClaims.length === 0) {
      throw new SafetyCommandError(
        'GUARD_BLOCKED',
        `Caller ${currentUser.displayName} holds no active personal lock claims on ${permit.issueKey} to hand over.`,
      );
    }

    const ts = this.nowIso();
    const nextSnapshot = structuredClone(snapshot);
    const nextPermit = nextSnapshot.permits[permit.id];
    const affectedDeviceIds = new Set<Id>();
    const outgoingPersonalLockIds = new Set<Id>();
    let incomingSerialUsed = '';

    // Step 1 (Atomic Zero-Gap OSHA 1910.147(f)(4) — Apply incoming lock FIRST: N -> N+1):
    for (const oc of outgoingClaims) {
      const eqLock = nextSnapshot.equipmentLocks[oc.equipmentLockId];
      if (!eqLock || eqLock.removedAt) continue;
      affectedDeviceIds.add(eqLock.deviceId);
      outgoingPersonalLockIds.add(oc.personalLockId);

      const lockbox = nextSnapshot.lockboxes[eqLock.boxId];
      let incomingLock = Object.values(nextSnapshot.personalLocks).find(
        (pl) => !pl.removedAt && pl.holderAccountId === incomingAccountId && pl.boxId === eqLock.boxId,
      );
      if (!incomingLock) {
        const serial =
          req.incomingLockSerial?.trim() ||
          `ZE-${hashCanonical(`${req.siteId}:${incomingAccountId}`).slice(0, 6).toUpperCase()}`;
        const baseId = `PL-${incomingAccountId}-${eqLock.boxId}`;
        const lockId = nextSnapshot.personalLocks[baseId] ? `${baseId}-r${head.revision + 1}` : baseId;
        incomingLock = {
          id: lockId,
          serial,
          holderAccountId: incomingAccountId,
          holderDisplayName: incomingDisplayName,
          boxId: eqLock.boxId,
          appliedAt: ts,
        };
        nextSnapshot.personalLocks[incomingLock.id] = incomingLock;
        if (lockbox && !lockbox.personalLockIds.includes(incomingLock.id)) {
          lockbox.personalLockIds.push(incomingLock.id);
        }
      }
      if (!incomingSerialUsed) incomingSerialUsed = incomingLock.serial;

      const existingIncomingClaim = Object.values(nextSnapshot.claims).find(
        (c) =>
          !c.releasedAt &&
          c.permitId === permit.id &&
          c.equipmentLockId === eqLock.id &&
          c.personalLockId === incomingLock!.id,
      );
      if (!existingIncomingClaim) {
        const baseClaimId = `CLM-${permit.id}-${eqLock.id}-${incomingLock.id}`;
        const claimId = nextSnapshot.claims[baseClaimId]
          ? `${baseClaimId}-r${head.revision + 1}`
          : baseClaimId;
        nextSnapshot.claims[claimId] = {
          id: claimId,
          permitId: permit.id,
          equipmentLockId: eqLock.id,
          personalLockId: incomingLock.id,
          workerAccountId: incomingAccountId,
        };
      }
    }

    // Verify mid-swap overlap before releasing outgoing worker's claims (lockCount never drops to 0).
    const deviceIdsList = [...affectedDeviceIds].sort();
    for (const devId of deviceIdsList) {
      const midSummary = this.engine.computeDeviceLockSummary(nextSnapshot, devId);
      if (midSummary.lockCount < 2) {
        throw new SafetyCommandError(
          'GUARD_BLOCKED',
          `Zero-gap handover overlap invariant failed on ${devId} (mid-swap lockCount=${midSummary.lockCount}).`,
        );
      }
    }

    // Step 2 (Release outgoing worker's claims SECOND: N+1 -> N):
    for (const oc of outgoingClaims) {
      const claim = nextSnapshot.claims[oc.id];
      if (claim && !claim.releasedAt) {
        claim.releasedAt = ts;
      }
    }
    for (const outPlId of outgoingPersonalLockIds) {
      const pl = nextSnapshot.personalLocks[outPlId];
      if (!pl || pl.removedAt) continue;
      const stillReferenced = Object.values(nextSnapshot.claims).some(
        (c) => !c.releasedAt && c.personalLockId === outPlId,
      );
      if (!stillReferenced) {
        pl.removedAt = ts;
        pl.removedReason = 'SHIFT_HANDOVER';
      }
    }

    // Step 3 (Verify post-swap zero-gap protection: lockCount >= 1 on every handed-over device):
    for (const devId of deviceIdsList) {
      const postSummary = this.engine.computeDeviceLockSummary(nextSnapshot, devId);
      if (postSummary.lockCount < 1) {
        throw new SafetyCommandError(
          'GUARD_BLOCKED',
          `Post-handover zero-gap protection failed on ${devId} (lockCount=${postSummary.lockCount}).`,
        );
      }
    }

    if (!nextPermit.authorizedWorkerIds.includes(incomingAccountId)) {
      nextPermit.authorizedWorkerIds.push(incomingAccountId);
    }

    const handoverRecord: ShiftHandoverRecord = {
      id: `HO-${permit.id}-${req.commandId}`,
      siteId: req.siteId,
      permitId: permit.id,
      issueKey: permit.issueKey,
      outgoingAccountId: currentUser.accountId,
      outgoingDisplayName: currentUser.displayName,
      incomingAccountId,
      incomingDisplayName,
      incomingLockSerial: incomingSerialUsed,
      deviceIds: deviceIdsList,
      handoverNotes,
      completedAt: ts,
      zeroGapProven: true,
    };
    nextPermit.handoverHistory = [...(nextPermit.handoverHistory ?? []), handoverRecord];
    nextPermit.revision += 1;

    const permitIds = permitsAffectedByLocks(snapshot, nextSnapshot, permit.id, deviceIdsList);
    const commitResult = await this.store.commitSiteCommand({
      siteId: req.siteId,
      commandId: req.commandId,
      requestHash,
      expectedStamp: req.expectedStamp,
      nextSnapshot,
      eventDraft: {
        siteId: req.siteId,
        actor: currentUser.accountId,
        actorDisplayName: currentUser.displayName,
        commandId: req.commandId,
        eventType: 'SHIFT_HANDOVER_COMPLETED',
        issueKey: permit.issueKey,
        equipmentId: permit.scope.targetNodeId,
        topologyHash: nextSnapshot.topologyHash,
        evidenceHashes: [hashCanonical(handoverRecord)],
        summary: `OSHA 1910.147(f)(4) zero-gap shift handover on ${permit.issueKey}: ${currentUser.displayName} → ${incomingDisplayName} (${incomingSerialUsed}) across [${deviceIdsList.join(', ')}]`,
        details: {
          handoverId: handoverRecord.id,
          outgoingAccountId: currentUser.accountId,
          incomingAccountId,
          incomingLockSerial: incomingSerialUsed,
          deviceIds: deviceIdsList,
          zeroGapProven: true,
        },
        timestamp: ts,
      },
      outboxPayload: { op: 'performShiftHandover', permitIds },
      deferJqlIndex: true,
    });

    const latest = (await this.store.loadSiteSnapshot(req.siteId))!;
    if (!commitResult.replayed) {
      const receipt = this.milestoneReceipt(latest.snapshot, permit.id, commitResult.event, 'SHIFT_HANDOVER_COMPLETED',
        [`${currentUser.displayName} → ${incomingDisplayName} (${incomingSerialUsed}) across [${deviceIdsList.join(', ')}]; zero-gap continuity proven`]);
      await this.syncJqlAndProjections(latest.snapshot, latest.head, req.commandId, permitIds, receipt);
    }
    return this.buildSiteView(latest.snapshot, latest.head);
  }

  async emergencyRemoveLock(req: EmergencyRemoveLockRequest): Promise<SiteViewPayload> {
    const currentUser = await this.jira.getCurrentUser();
    const requestHash = hashCanonical({
      op: 'emergencyRemoveLock',
      siteId: req.siteId,
      permitId: req.permitId,
      personalLockId: req.personalLockId,
      verifiedOffSite: req.verifiedOffSite,
      contactAttemptLog: req.contactAttemptLog ?? '',
      returnToWorkNotificationHold: req.returnToWorkNotificationHold,
      witnessName: req.witnessName ?? '',
      supervisorAccountId: currentUser.accountId,
    });
    const replay = await this.checkIdempotentReplay(req.siteId, req.commandId, requestHash);
    if (replay.replayed) {
      const latest = await this.store.loadSiteSnapshot(req.siteId);
      if (!latest) throw new SafetyCommandError('NOT_FOUND', `Site ${req.siteId} not found`);
      return this.buildSiteView(latest.snapshot, latest.head);
    }

    const loaded = await this.store.loadSiteSnapshot(req.siteId);
    if (!loaded) {
      throw new SafetyCommandError('NOT_FOUND', `Site ${req.siteId} not found`);
    }
    const { snapshot } = loaded;
    const permit = snapshot.permits[req.permitId];
    if (!permit) {
      throw new SafetyCommandError('NOT_FOUND', `Permit ${req.permitId} not found`);
    }
    await this.requirePermitAccess(permit);

    const targetLock = snapshot.personalLocks[req.personalLockId];
    if (!targetLock) {
      throw new SafetyCommandError('NOT_FOUND', `Personal lock ${req.personalLockId} not found`);
    }

    if (targetLock.holderAccountId !== currentUser.accountId && permit.coordinatorId !== currentUser.accountId) {
      await this.requireSiteCoordinator(snapshot, currentUser.accountId, 'OSHA 1910.147(e)(3) emergency lock removal');
    }

    // Single-source OSHA 29 CFR 1910.147(e)(3) statutory enforcement (WORK_ACTIVE refusal, self-removal block,
    // verified off-site, >= 10-char contact log, >= 2-char witness, return-to-work hold) lives in lockbox.ts.
    const e3Check = validateEmergencyLockRemovalE3(snapshot, {
      permitId: permit.id,
      targetLockId: targetLock.id,
      supervisorAccountId: currentUser.accountId,
      absentWorkerVerifiedOffSite: req.verifiedOffSite === true,
      contactAttemptLog: req.contactAttemptLog ?? '',
      witnessName: req.witnessName ?? '',
      returnToWorkNotificationHold: req.returnToWorkNotificationHold === true,
    });
    if (!e3Check.allowed) {
      throw new SafetyCommandError(
        'GUARD_BLOCKED',
        `OSHA 1910.147(e)(3) emergency lock removal refused on ${permit.issueKey}: ${e3Check.reasons.join('; ')}`,
        { reasons: e3Check.reasons },
      );
    }

    const matchingClaims = activeClaims(snapshot).filter(
      (c) => c.permitId === permit.id && c.personalLockId === targetLock.id,
    );

    const ts = this.nowIso();
    const nextSnapshot = structuredClone(snapshot);
    const releasedDeviceIds: Id[] = [];
    for (const c of matchingClaims) {
      const nextClaim = nextSnapshot.claims[c.id];
      if (nextClaim && !nextClaim.releasedAt) {
        nextClaim.releasedAt = ts;
        const eq = nextSnapshot.equipmentLocks[nextClaim.equipmentLockId];
        if (eq) releasedDeviceIds.push(eq.deviceId);
      }
    }

    const stillReferencedElsewhere = Object.values(nextSnapshot.claims).some(
      (c) => !c.releasedAt && c.personalLockId === targetLock.id,
    );
    if (!stillReferencedElsewhere) {
      const nextLock = nextSnapshot.personalLocks[targetLock.id];
      nextLock.removedAt = ts;
      nextLock.removedReason = 'EMERGENCY_E3';
    }

    const deviceIdsList = [...new Set(releasedDeviceIds)].sort();
    const removalRecord: EmergencyLockRemovalRecord = {
      id: `E3-${permit.id}-${req.commandId}`,
      siteId: req.siteId,
      permitId: permit.id,
      issueKey: permit.issueKey,
      removedPersonalLockId: targetLock.id,
      removedLockSerial: targetLock.serial,
      absentHolderAccountId: targetLock.holderAccountId,
      absentHolderDisplayName: targetLock.holderDisplayName,
      supervisorAccountId: currentUser.accountId,
      supervisorDisplayName: currentUser.displayName,
      witnessName: (req.witnessName ?? '').trim(),
      verifiedOffSite: true,
      contactAttemptLog: (req.contactAttemptLog ?? '').trim(),
      returnToWorkNotificationHold: true,
      deviceIds: deviceIdsList,
      removedAt: ts,
    };

    const nextPermit = nextSnapshot.permits[permit.id];
    nextPermit.emergencyRemovals = [...(nextPermit.emergencyRemovals ?? []), removalRecord];
    nextPermit.revision += 1;

    invalidateExposedEvidence(snapshot, nextSnapshot, Date.parse(ts));
    const permitIds = permitsAffectedByLocks(snapshot, nextSnapshot, permit.id, deviceIdsList);

    const commitResult = await this.store.commitSiteCommand({
      siteId: req.siteId,
      commandId: req.commandId,
      requestHash,
      expectedStamp: req.expectedStamp,
      nextSnapshot,
      eventDraft: {
        siteId: req.siteId,
        actor: currentUser.accountId,
        actorDisplayName: currentUser.displayName,
        commandId: req.commandId,
        eventType: 'EMERGENCY_LOCK_REMOVAL_E3',
        issueKey: permit.issueKey,
        equipmentId: permit.scope.targetNodeId,
        topologyHash: nextSnapshot.topologyHash,
        evidenceHashes: [hashCanonical(removalRecord)],
        summary: `OSHA 1910.147(e)(3) emergency lock removal of ${targetLock.serial} (${targetLock.holderDisplayName}) on ${permit.issueKey} by ${currentUser.displayName} (witness: ${removalRecord.witnessName}; return-to-work hold active)`,
        details: {
          removalId: removalRecord.id,
          removedPersonalLockId: targetLock.id,
          removedLockSerial: targetLock.serial,
          witnessName: removalRecord.witnessName,
          verifiedOffSite: true,
          returnToWorkNotificationHold: true,
          deviceIds: deviceIdsList,
        },
        timestamp: ts,
      },
      outboxPayload: { op: 'emergencyRemoveLock', permitIds },
      deferJqlIndex: true,
    });

    const latest = (await this.store.loadSiteSnapshot(req.siteId))!;
    if (!commitResult.replayed) {
      const receipt = this.milestoneReceipt(latest.snapshot, permit.id, commitResult.event, 'EMERGENCY_LOCK_REMOVAL_E3', [
        `Removed ${targetLock.serial} (absent holder notified before return — 1910.147(e)(3)(iii) hold ${removalRecord.id})`,
        `Witness: ${removalRecord.witnessName}`,
      ]);
      await this.syncJqlAndProjections(latest.snapshot, latest.head, req.commandId, permitIds, receipt);
    }
    return this.buildSiteView(latest.snapshot, latest.head);
  }

  /**
   * Coordinator RPC: removes the equipment lock(s) on `deviceId` once the Group Lockbox proves release safety
   * (`computeDeviceLockSummary(...).canReleaseEquipmentLock === true`: 0 personal locks, 0 active permits
   * requiring the device, Gproof preserved for every remaining permit). LOCKED_OPEN → OPEN / LOCKED_CLOSED → CLOSED.
   */
  async releaseEquipmentLock(req: ReleaseEquipmentLockRequest): Promise<SiteViewPayload> {
    const currentUser = await this.jira.getCurrentUser();
    const requestHash = hashCanonical({
      op: 'releaseEquipmentLock', siteId: req.siteId, deviceId: req.deviceId, actor: currentUser.accountId,
    });
    const replay = await this.checkIdempotentReplay(req.siteId, req.commandId, requestHash);
    if (replay.replayed) {
      const latest = await this.store.loadSiteSnapshot(req.siteId);
      if (!latest) throw new SafetyCommandError('NOT_FOUND', `Site ${req.siteId} not found`);
      return this.buildSiteView(latest.snapshot, latest.head);
    }

    const loaded = await this.store.loadSiteSnapshot(req.siteId);
    if (!loaded) {
      throw new SafetyCommandError('NOT_FOUND', `Site ${req.siteId} not found`);
    }
    const { snapshot } = loaded;
    const node = snapshot.topology.nodes.find((n) => n.id === req.deviceId);
    if (!node?.device) {
      throw new SafetyCommandError('VALIDATION_ERROR', `Device ${req.deviceId} is not a lockable device in this topology`);
    }
    const locks = Object.values(snapshot.equipmentLocks).filter((l) => !l.removedAt && l.deviceId === req.deviceId);
    if (!locks.length) {
      throw new SafetyCommandError('GUARD_BLOCKED', `Device ${req.deviceId} has no active equipment lock to release.`);
    }
    if (snapshot.isExample !== true && locks.some((l) => snapshot.lockboxes[l.boxId]?.coordinatorId !== currentUser.accountId)) {
      throw new SafetyCommandError('FORBIDDEN', 'Only the Group Lockbox coordinator may release equipment locks.');
    }
    const summary = this.engine.computeDeviceLockSummary(snapshot, req.deviceId);
    if (!summary.canReleaseEquipmentLock) {
      throw new SafetyCommandError(
        'GUARD_BLOCKED',
        `Equipment lock release refused on ${req.deviceId}: ${summary.releaseBlockReasons.join('; ') || 'Group Lockbox release proof failed'}`,
        { deviceId: req.deviceId, lockCount: summary.lockCount, activePermitCount: summary.activePermitIds.length },
      );
    }

    const ts = this.nowIso();
    const nextSnapshot = structuredClone(snapshot);
    for (const lock of locks) nextSnapshot.equipmentLocks[lock.id].removedAt = ts;
    const prevObs = nextSnapshot.observations[req.deviceId];
    const fromPosition = prevObs?.position ?? 'UNKNOWN';
    const toPosition = fromPosition === 'LOCKED_OPEN' ? 'OPEN' : fromPosition === 'LOCKED_CLOSED' ? 'CLOSED' : fromPosition;
    if (prevObs && toPosition !== fromPosition) {
      nextSnapshot.observations[req.deviceId] = {
        ...prevObs, position: toPosition, observedAt: ts, observedBy: currentUser.accountId, revision: prevObs.revision + 1,
      };
    }
    invalidateExposedEvidence(snapshot, nextSnapshot, Date.parse(ts));
    const permitIds = Object.values(nextSnapshot.permits)
      .filter((p) => requiredDevices(p).includes(req.deviceId) || p.isolationEpoch !== snapshot.permits[p.id]?.isolationEpoch)
      .map((p) => p.id);
    const lockIds = locks.map((l) => l.id).sort();
    const commitResult = await this.store.commitSiteCommand({
      siteId: req.siteId,
      commandId: req.commandId,
      requestHash,
      expectedStamp: req.expectedStamp,
      nextSnapshot,
      eventDraft: {
        siteId: req.siteId,
        actor: currentUser.accountId,
        actorDisplayName: currentUser.displayName,
        commandId: req.commandId,
        eventType: 'EQUIPMENT_LOCK_RELEASED',
        equipmentId: req.deviceId,
        topologyHash: nextSnapshot.topologyHash,
        evidenceHashes: [hashCanonical({ deviceId: req.deviceId, lockIds, fromPosition, toPosition })],
        summary: `${currentUser.displayName} released equipment lock(s) [${lockIds.join(', ')}] on ${req.deviceId} (${fromPosition} → ${toPosition}) after Group Lockbox release proof`,
        details: { deviceId: req.deviceId, equipmentLockIds: lockIds, fromPosition, toPosition, scope: 'EQUIPMENT_LOCK' },
        timestamp: ts,
      },
      outboxPayload: { op: 'releaseEquipmentLock', deviceId: req.deviceId, permitIds },
      deferJqlIndex: true,
    });

    const latest = (await this.store.loadSiteSnapshot(req.siteId))!;
    if (!commitResult.replayed) {
      await this.syncJqlAndProjections(latest.snapshot, latest.head, req.commandId, permitIds);
    }
    return this.buildSiteView(latest.snapshot, latest.head);
  }

  /** OSHA 1910.147(e)(3)(iii): the returning worker acknowledges an emergency removal, lifting the return-to-work hold. */
  async acknowledgeEmergencyRemoval(req: AcknowledgeEmergencyRemovalRequest): Promise<SiteViewPayload> {
    const currentUser = await this.jira.getCurrentUser();
    const requestHash = hashCanonical({
      op: 'acknowledgeEmergencyRemoval', siteId: req.siteId, removalId: req.removalId, actor: currentUser.accountId,
    });
    const replay = await this.checkIdempotentReplay(req.siteId, req.commandId, requestHash);
    if (replay.replayed) {
      const latest = await this.store.loadSiteSnapshot(req.siteId);
      if (!latest) throw new SafetyCommandError('NOT_FOUND', `Site ${req.siteId} not found`);
      return this.buildSiteView(latest.snapshot, latest.head);
    }

    const loaded = await this.store.loadSiteSnapshot(req.siteId);
    if (!loaded) {
      throw new SafetyCommandError('NOT_FOUND', `Site ${req.siteId} not found`);
    }
    const { snapshot } = loaded;
    const permit = Object.values(snapshot.permits).find((p) => (p.emergencyRemovals ?? []).some((r) => r.id === req.removalId));
    const record = permit?.emergencyRemovals?.find((r) => r.id === req.removalId);
    if (!permit || !record) {
      throw new SafetyCommandError('NOT_FOUND', `Emergency removal ${req.removalId} not found`);
    }
    await this.requirePermitAccess(permit);
    if (record.absentHolderAccountId !== currentUser.accountId) {
      throw new SafetyCommandError(
        'FORBIDDEN',
        'Only the worker whose padlock was removed may acknowledge the OSHA 1910.147(e)(3)(iii) return-to-work notice.',
      );
    }
    if (record.acknowledgedAt) {
      throw new SafetyCommandError('GUARD_BLOCKED', `Emergency removal ${record.id} was already acknowledged at ${record.acknowledgedAt}.`);
    }

    const ts = this.nowIso();
    const nextSnapshot = structuredClone(snapshot);
    const nextPermit = nextSnapshot.permits[permit.id];
    nextPermit.emergencyRemovals = (nextPermit.emergencyRemovals ?? []).map((r) =>
      r.id === record.id ? { ...r, acknowledgedAt: ts, acknowledgedBy: currentUser.accountId } : r);
    nextPermit.revision += 1;
    const commitResult = await this.store.commitSiteCommand({
      siteId: req.siteId,
      commandId: req.commandId,
      requestHash,
      expectedStamp: req.expectedStamp,
      nextSnapshot,
      eventDraft: {
        siteId: req.siteId,
        actor: currentUser.accountId,
        actorDisplayName: currentUser.displayName,
        commandId: req.commandId,
        eventType: 'EMERGENCY_REMOVAL_ACKNOWLEDGED',
        issueKey: permit.issueKey,
        equipmentId: permit.scope.targetNodeId,
        topologyHash: nextSnapshot.topologyHash,
        evidenceHashes: [hashCanonical({ removalId: record.id, acknowledgedAt: ts })],
        summary: `${currentUser.displayName} acknowledged OSHA 1910.147(e)(3)(iii) emergency removal ${record.id} of padlock ${record.removedLockSerial}; return-to-work hold lifted`,
        details: { removalId: record.id, removedLockSerial: record.removedLockSerial, acknowledgedBy: currentUser.accountId },
        timestamp: ts,
      },
      outboxPayload: { op: 'acknowledgeEmergencyRemoval', permitIds: [permit.id] },
      deferJqlIndex: true,
    });

    const latest = (await this.store.loadSiteSnapshot(req.siteId))!;
    if (!commitResult.replayed) {
      await this.syncJqlAndProjections(latest.snapshot, latest.head, req.commandId, [permit.id]);
    }
    return this.buildSiteView(latest.snapshot, latest.head);
  }

  /**
   * Self-healing `ze-outbox`: retries PENDING / SYNC_FAILED / SYNC_CONFLICT items against the CURRENT authoritative
   * snapshot (one batched live fetch for all affected permits) and re-posts failed ADF evidence receipts.
   */
  async reconcilePendingOutbox(req: ReconcilePendingOutboxRequest): Promise<ReconcilePendingOutboxResponse> {
    const loaded = await this.store.loadSiteSnapshot(req.siteId);
    if (!loaded) {
      throw new SafetyCommandError('NOT_FOUND', `Site ${req.siteId} not found`);
    }
    const { snapshot, head } = loaded;
    const listings = await this.store.listOutboxRecords(req.siteId, OUTBOX_RECONCILE_LIMIT);
    const pending = listings.filter(({ record }) => awaitsJiraReconcile(record));
    const ts = this.nowIso();
    const permitIdsFor = (payload: Record<string, unknown>) => {
      const ids = Array.isArray(payload.permitIds)
        ? payload.permitIds.filter((id): id is string => typeof id === 'string' && Boolean(snapshot.permits[id]))
        : Object.keys(snapshot.permits);
      return ids.length ? ids : Object.keys(snapshot.permits);
    };
    const unionPermitIds = [...new Set(pending.flatMap(({ record }) => permitIdsFor(record.payload)))].sort();
    if (pending.length) {
      // A sync interrupted after the authoritative commit also left the deferred JQL contribution stale.
      const evaluations = this.engine.evaluateAllPermits(snapshot, { nowIso: ts });
      const deviceLocks = this.engine.computeAllDeviceLocks(snapshot);
      await this.store.updateJqlIndexForSite(snapshot.siteId,
        buildSiteJqlContributionFromEvaluations(snapshot, evaluations, deviceLocks, ts));
      await this.refreshJql();
    }
    const results = unionPermitIds.length
      ? await projectAllPermitsToJira(this.jira, snapshot, head.eventHash, ts, {
        evaluatePermitFn: this.engine.evaluatePermit,
        buildPropertyFn: this.engine.buildPermitEntityProperty,
      }, unionPermitIds)
      : [];
    const byIssueKey = new Map(results.map((r) => [r.issueKey, r]));
    const liveIssues = unionPermitIds.length
      ? await this.jira.bulkFetchLiveIssues(unionPermitIds.map((id) => snapshot.permits[id].jiraIssueId))
      : {};
    const restricted = new Set(unionPermitIds
      .map((id) => snapshot.permits[id])
      .filter((p) => !liveIssues[p.jiraIssueId]?.accessible)
      .map((p) => p.issueKey));

    const items: ReconcileOutboxItemResult[] = [];
    for (const { commandId, record } of pending) {
      const permitIds = permitIdsFor(record.payload);
      const projected = permitIds.map((id) => byIssueKey.get(snapshot.permits[id].issueKey)).filter((r): r is ProjectionResult => !!r);
      const priorReceipt = record.payload.receipt as OutboxReceiptState | undefined;
      let receiptOutcome: OutboxReceiptState | undefined;
      if (priorReceipt?.status === 'FAILED' && priorReceipt.receipt) {
        receiptOutcome = await this.postEvidenceReceipt(
          snapshot.permits[priorReceipt.permitId]?.jiraIssueId, priorReceipt.receipt, ts, (priorReceipt.attempts ?? 1) + 1);
      }
      const conflict = projected.some((r) => r.status === 'SYNC_CONFLICT');
      const failed = projected.some((r) => r.status === 'SYNC_FAILED') || receiptOutcome?.status === 'FAILED';
      const status = conflict ? 'SYNC_CONFLICT' : failed ? 'SYNC_FAILED' : 'SYNCED';
      await this.store.updateOutboxStatus(req.siteId, commandId, status, {
        projectionResults: projected,
        reconciledAt: ts,
        reconciledRevision: snapshot.revision,
        ...(receiptOutcome ? { receipt: receiptOutcome } : {}),
      });
      const mask = (text: string) => sanitizeText(text, [...restricted], []);
      items.push({
        commandId,
        previousStatus: record.status as ReconcileOutboxItemResult['previousStatus'],
        status,
        permitCount: permitIds.length,
        receiptRetried: Boolean(receiptOutcome),
        receiptPosted: receiptOutcome?.status === 'POSTED',
        reasons: [
          ...projected.filter((r) => r.status !== 'SYNCED').map((r) => mask(`${r.issueKey}: ${r.reason ?? r.status}`)),
          ...(receiptOutcome?.status === 'FAILED' ? [mask(`Evidence receipt ${receiptOutcome.receiptId}: ${receiptOutcome.error ?? 'failed'}`)] : []),
        ],
      });
    }
    return {
      siteId: req.siteId,
      snapshotRevision: snapshot.revision,
      examinedCount: listings.length,
      retriedCount: pending.length,
      syncedCount: items.filter((i) => i.status === 'SYNCED').length,
      stillFailingCount: items.filter((i) => i.status !== 'SYNCED').length,
      items,
    };
  }

  /**
   * Read-only audit forensics: SHA-256 chain verification, active DRIFT_DETECTED alarms, and redacted recent
   * event deltas (device / lock / permit-state changes reconstructed from content-addressed manifests).
   */
  async inspectAuditForensics(req: InspectAuditForensicsRequest): Promise<AuditForensicsReport> {
    const resolvedRequestedSiteId = req.siteId
      ? await this.resolveDefaultSiteId(req.siteId)
      : undefined;
    if (req.siteId && !resolvedRequestedSiteId) {
      throw new SafetyCommandError(
        'NOT_FOUND',
        req.issueKey
          ? 'Requested issue is not bound to an accessible ZeroEnergy permit.'
          : `Site ${req.siteId} not found.`,
      );
    }
    let siteId = resolvedRequestedSiteId;
    if (req.issueKey) {
      const binding = (await this.store.getIssueBindingByKey(req.issueKey)) ?? (await this.store.getIssueBinding(req.issueKey));
      if (!binding || (siteId && binding.siteId !== siteId)) {
        throw new SafetyCommandError('NOT_FOUND', 'Requested issue is not bound to an accessible ZeroEnergy permit.');
      }
      // Close restricted-ticket audit forensics oracle: verify caller visibility before revealing events/deltas.
      const issueVisibility = (await this.jira.bulkFetchLiveIssues([binding.jiraIssueId]))[binding.jiraIssueId];
      if (!issueVisibility?.accessible || issueVisibility.issueId !== binding.jiraIssueId) {
        throw new SafetyCommandError('NOT_FOUND', 'Requested issue is not bound to an accessible ZeroEnergy permit.');
      }
      siteId = binding.siteId;
    }
    siteId = await this.resolveDefaultSiteId(siteId);
    if (!siteId) throw new SafetyCommandError('NOT_FOUND', 'No active ZeroEnergy site found.');
    const loaded = await this.store.loadSiteSnapshot(siteId);
    if (!loaded) throw new SafetyCommandError('NOT_FOUND', `Site ${siteId} not found`);
    const { snapshot, head } = loaded;
    const ts = this.nowIso();
    const maxEvents = Math.min(25, Math.max(1, Math.floor(req.maxEvents ?? 10)));
    const events = await this.store.getEvents(siteId);
    const verification = verifyAuditChain(events, head.eventHash);
    const evaluations = this.engine.evaluateAllPermits(snapshot, { nowIso: ts });
    const drift = this.computeActiveDriftAlerts(snapshot, evaluations, events)
      .filter((a) => !req.issueKey || a.issueKey === req.issueKey);

    const keys = new Set<string>();
    for (const { body } of events) {
      if (body.issueKey) keys.add(body.issueKey);
      if (Array.isArray(body.details?.createdIssueKeys)) {
        for (const key of body.details.createdIssueKeys) if (typeof key === 'string') keys.add(key);
      }
    }
    const byKey = new Map(Object.values(snapshot.permits).map((p) => [p.issueKey, p.jiraIssueId]));
    const live = keys.size ? await this.jira.bulkFetchLiveIssues([...keys].map((key) => byKey.get(key) ?? key)) : {};
    const restricted = [...keys].filter((key) => {
      const id = byKey.get(key);
      const issue = live[id ?? key];
      return !issue?.accessible || (id ? issue.issueId !== id : issue.issueKey !== key);
    });
    const restrictedSet = new Set(restricted);
    const restrictedPermitIds = new Set(
      Object.values(snapshot.permits)
        .filter((p) => restrictedSet.has(p.issueKey))
        .map((p) => p.id),
    );
    const accessibleNames = new Set<string>();
    for (const c of Object.values(snapshot.claims)) {
      if (!restrictedPermitIds.has(c.permitId)) {
        const l = snapshot.personalLocks[c.personalLockId];
        if (l?.holderDisplayName) accessibleNames.add(l.holderDisplayName);
      }
    }
    const restrictedNames = [...new Set(
      Object.values(snapshot.claims)
        .filter((c) => restrictedPermitIds.has(c.permitId))
        .map((c) => snapshot.personalLocks[c.personalLockId]?.holderDisplayName)
        .filter((n): n is string => Boolean(n && !accessibleNames.has(n))),
    )];
    const scoped = events.filter((e) => !req.issueKey || e.body.issueKey === req.issueKey);
    const recent = scoped.slice(-maxEvents);
    const recentEvents = redactAuditEvents(recent, restricted, restrictedNames);
    const mask = (text: string) => sanitizeText(text, restricted, restrictedNames);

    const deltaEvents = recent.slice(-Math.min(5, recent.length));
    const eventDeltas: AuditEventDelta[] = [];
    for (const ev of deltaEvents) {
      const redacted = !!ev.body.issueKey && restrictedSet.has(ev.body.issueKey);
      const [before, after] = await Promise.all([
        ev.body.beforeManifestHash && ev.body.beforeManifestHash !== GENESIS_HASH
          ? this.store.loadSnapshotByManifestHash(siteId, ev.body.beforeManifestHash).catch(() => undefined)
          : Promise.resolve(undefined),
        this.store.loadSnapshotByManifestHash(siteId, ev.body.afterManifestHash).catch(() => undefined),
      ]);
      const frameIso = ev.body.timestamp;
      const delta = after
        ? this.computeReplayDelta(
          before,
          before ? this.engine.evaluateAllPermits(before, { nowIso: frameIso }) : {},
          before ? this.engine.computeAllDeviceLocks(before) : {},
          after,
          this.engine.evaluateAllPermits(after, { nowIso: frameIso }),
          this.engine.computeAllDeviceLocks(after),
        )
        : undefined;
      eventDeltas.push({
        sequence: ev.sequence,
        eventType: ev.body.eventType,
        eventHash: ev.eventHash,
        timestamp: ev.body.timestamp,
        summary: redacted ? `${ev.body.eventType} on a restricted permit (${REDACTED_ISSUE_LABEL})` : mask(ev.body.summary),
        ...(ev.body.issueKey ? { issueKey: redacted ? REDACTED_ISSUE_LABEL : ev.body.issueKey } : {}),
        redacted,
        highlights: (delta?.highlights ?? []).map(mask),
        deviceChanges: delta?.deviceChanges ?? [],
        lockCountChanges: delta?.lockCountChanges ?? [],
        permitStateChanges: (delta?.permitStateChanges ?? []).map((c) => restrictedSet.has(c.issueKey)
          ? { ...c, permitId: REDACTED_ISSUE_LABEL, issueKey: REDACTED_ISSUE_LABEL }
          : c),
      });
    }
    const activeDriftAlerts = drift.map((a) => restrictedSet.has(a.issueKey)
      ? { ...a, issueKey: REDACTED_ISSUE_LABEL, permitId: REDACTED_ISSUE_LABEL, summary: `Drift detected on a restricted permit (${REDACTED_ISSUE_LABEL})`, jiraStatusName: undefined }
      : a);
    return {
      siteId,
      snapshotRevision: snapshot.revision,
      headEventHash: head.eventHash,
      verification,
      activeDriftAlerts,
      recentEvents,
      eventDeltas,
      summary: `SHA-256 audit chain ${verification.valid ? 'VALID' : 'BROKEN'} across ${verification.checkedCount} event(s); ${activeDriftAlerts.length} active DRIFT_DETECTED alarm(s); last ${eventDeltas.length} event delta(s) reconstructed.`,
    };
  }
}

export const defaultSafetyCommandService = new SafetyCommandService();
