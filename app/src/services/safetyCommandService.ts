import {
  GENESIS_HASH,
  hashCanonical,
  parseCanonicalDecimal,
} from '../domain/zeroenergy/canonical';
import {
  PRESET_PERMIT_BLUEPRINTS,
  buildHall4Fixture,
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
  validatePersonalLockRelease,
} from '../domain/zeroenergy/lockbox';
import {
  buildPermitEntityProperty,
  evaluateAllPermits,
  evaluatePermit,
} from '../domain/zeroenergy/permit';
import { buildMicrogrid500Fixture } from '../domain/zeroenergy/microgridFixture';
import { evaluateReachability, formatWitnessPath, freshZero, invalidateExposedEvidence } from '../domain/zeroenergy/reachability';
import { analyzeN1Resilience } from '../domain/zeroenergy/resilience';
import { composeSwitchingRunbook } from '../domain/zeroenergy/runbook';
import { evaluateAndRepairSimops } from '../domain/zeroenergy/simops';
import { simulateSwitchAction } from '../domain/zeroenergy/switching';
import {
  computeTopologyHash,
  parseTopologyCsv,
  parseTopologyJson,
  serializeTopologyCsv,
  serializeTopologyJson,
  validateTopology,
} from '../domain/zeroenergy/topology';
import type {
  DeviceLockSummary,
  EquipmentLock,
  GroupLockbox,
  Id,
  IsolationPlan,
  JiraPermitEntityProperty,
  MeterEvidence,
  NormalPhase,
  Permit,
  PermitEvaluation,
  PermitState,
  PersonalLock,
  PresetId,
  ProtectionClaim,
  ResilienceReport,
  SimopsPlan,
  SimulationResult,
  SiteSnapshot,
  StagedRemediationDraft,
  SwitchingRunbook,
  Topology,
} from '../domain/zeroenergy/types';
import type {
  AnalyzeN1ResilienceRequest,
  AuditLedgerResponse,
  BindJiraIssueRequest,
  BootstrapResponse,
  CleanupSiteRequest,
  CleanupSiteResponse,
  ComputeMinCutRequest,
  EmergencyRemoveLockRequest,
  ExportTopologyRequest,
  ExportTopologyResponse,
  GenerateSwitchingRunbookRequest,
  GetReplayFrameRequest,
  GetSiteHeadStatusRequest,
  JiraIssueLiveStatus,
  JiraSearchCandidate,
  OperateUnlockedDeviceRequest,
  OptimizeSimopsRequest,
  PerformShiftHandoverRequest,
  PersonalLockMutationRequest,
  RecordMeterEvidenceRequest,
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
import type { SiteHeadRecord, SiteJqlContribution } from '../storage/safetyStore';
import {
  REDACTED_ISSUE_LABEL,
  redactAuditEvents,
  redactSiteViewForUser,
  redactSimopsPlan,
  redactDeviceLockSummaryForUser,
  redactSimulationForUser,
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

export interface StageRemediationInput {
  siteId?: Id;
  issueKey?: string;
  remediationType: StagedRemediationDraft['remediationType'];
  rationale: string;
  confirmStage: boolean;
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
  ): Promise<{ replayed: true; eventType: string } | { replayed: false }> {
    const existing = await this.store.getCommandReceipt(siteId, commandId);
    if (!existing) return { replayed: false };
    if (existing.requestHash !== requestHash) {
      throw new SafetyStoreError(
        'IDEMPOTENCY_CONFLICT',
        `Command ${commandId} on site ${siteId} was already committed with a different payload hash`,
      );
    }
    return { replayed: true, eventType: existing.result.event.body.eventType };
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

    const hasConflict = results.some((r) => r.status === 'SYNC_CONFLICT');
    const hasFailure = results.some((r) => r.status === 'SYNC_FAILED');
    const outboxStatus = hasConflict ? 'SYNC_CONFLICT' : hasFailure ? 'SYNC_FAILED' : 'SYNCED';

    await this.store.updateOutboxStatus(snapshot.siteId, commandId, outboxStatus, {
      projectionResults: results,
      syncedAt: ts,
    });

    return results;
  }

  private async buildSiteView(
    snapshot: SiteSnapshot,
    head: SiteHeadRecord,
    liveJiraIssuesOverride?: Record<string, JiraIssueLiveStatus>,
  ): Promise<SiteViewPayload> {
    const ts = this.nowIso();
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
    const liveJiraIssues =
      liveJiraIssuesOverride ??
      (permitIssueIds.length > 0 ? await this.jira.bulkFetchLiveIssues(permitIssueIds) : {});

    return redactSiteViewForUser({
      snapshot, observedReachability, proofReachability,
      permitEvaluations: rawPermitEvaluations, deviceLocks: rawDeviceLocks, simopsPlan: rawSimopsPlan,
      liveJiraIssues, stagedDrafts: await this.store.listStagedDrafts(snapshot.siteId),
      headEventHash: head.eventHash, eventCount: head.revision,
    });
  }

  async getBootstrap(req: {
    projectKey?: string;
    issueKey?: string;
    siteId?: Id;
  }): Promise<BootstrapResponse> {
    const [currentUser, discovery, siteIds] = await Promise.all([
      this.jira.getCurrentUser(),
      this.jira.discoverCompatibleProjects(),
      this.store.listSiteIds(),
    ]);

    const ts = this.nowIso();
    const sites: SiteSummary[] = [];

    for (const sid of siteIds) {
      const loaded = await this.store.loadSiteSnapshot(sid);
      if (!loaded) continue;
      const { snapshot, head } = loaded;
      const evals = this.engine.evaluateAllPermits(snapshot, { nowIso: ts });
      const simops = this.engine.evaluateAndRepairSimops(snapshot);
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
        const loaded = await this.store.loadSiteSnapshot(binding.siteId);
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

    const activeSite = activeSiteId ? await this.getSiteState({ siteId: activeSiteId }) : undefined;

    return {
      currentUser,
      sites,
      compatibleProjects: discovery.projects,
      filteredProjectNotes: discovery.filteredNotes,
      activeSite,
      boundPermitForIssue,
    };
  }

  async getSiteState(req: { siteId: Id }): Promise<SiteViewPayload> {
    const loaded = await this.store.loadSiteSnapshot(req.siteId);
    if (!loaded) {
      throw new SafetyCommandError('NOT_FOUND', `Site ${req.siteId} not found`);
    }
    return this.buildSiteView(loaded.snapshot, loaded.head);
  }

  async seedPresetSite(req: SeedPresetRequest): Promise<SeedPresetResponse> {
    const startMs = Date.now();
    if (req.presetId !== 'hall-4' && req.presetId !== 'process-200') {
      throw new SafetyCommandError('VALIDATION_ERROR', `Unsupported presetId: ${String(req.presetId)}`);
    }
    if (!req.projectKey || !req.projectKey.trim()) {
      throw new SafetyCommandError('VALIDATION_ERROR', 'projectKey is required');
    }

    const currentUser = await this.jira.getCurrentUser();
    let issueTypeId = req.issueTypeId;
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
    }

    const ts = this.nowIso();
    const siteId = `${req.presetId}-${sanitizeSiteSlug(req.projectKey)}-${this.now().getTime().toString(36)}`;
    const buildFixture =
      req.presetId === 'hall-4' ? this.engine.buildHall4Fixture : this.engine.buildProcess200Fixture;

    const blueprints = this.engine.presetPermitBlueprints[req.presetId] ?? [];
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

    const finalSnapshot = buildFixture({
      siteId,
      projectKey: req.projectKey,
      currentUser: { accountId: currentUser.accountId, displayName: currentUser.displayName },
      jiraIssues: created,
      nowIso: ts,
    });

    const commandId = `seed-${siteId}`;
    const commitResult = await this.store.commitSiteCommand({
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
    });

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

    const site = await this.buildSiteView(loaded.snapshot, loaded.head, liveJiraIssues);
    return {
      site,
      createdIssueKeys: created.map((c) => c.issueKey),
      durationMs: Date.now() - startMs,
    };
  }

  async cleanupExampleSite(req: CleanupSiteRequest): Promise<CleanupSiteResponse> {
    const startMs = Date.now();
    const loaded = await this.store.loadSiteSnapshot(req.siteId);
    if (!loaded) {
      throw new SafetyCommandError('NOT_FOUND', `Site ${req.siteId} not found`);
    }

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
        durationMinutes: Math.max(15, Math.floor(req.durationMinutes)),
        releaseMinute: 0,
        deadlineMinute: Math.max(480, Math.floor(req.proposedStartMinute + req.durationMinutes + 180)),
        proposedStart: Math.max(0, Math.floor(req.proposedStartMinute)),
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
    const loaded = await this.store.loadSiteSnapshot(req.siteId);
    if (!loaded) {
      throw new SafetyCommandError('NOT_FOUND', `Site ${req.siteId} not found`);
    }
    return this.engine.computeMinimumIsolation(loaded.snapshot, req.equipmentId, {
      nowIso: this.nowIso(),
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

    const requestHash = hashCanonical({
      op: 'affixPersonalLock',
      siteId: req.siteId,
      permitId: req.permitId,
      deviceIds: targetDeviceIds,
      actor: currentUser.accountId,
    });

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
        },
        timestamp: ts,
      },
      outboxPayload: { op: 'recordMeterEvidence', permitIds: Object.keys(snapshot.permits) },
    });

    const latest = (await this.store.loadSiteSnapshot(req.siteId))!;
    if (!commitResult.replayed) {
      await this.syncJqlAndProjections(latest.snapshot, latest.head, req.commandId);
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
    });

    const latest = (await this.store.loadSiteSnapshot(req.siteId))!;
    if (!commitResult.replayed) {
      await this.syncJqlAndProjections(latest.snapshot, latest.head, req.commandId, [permit.id]);
    }
    return this.buildSiteView(latest.snapshot, latest.head);
  }

  async optimizeSimops(
    req: OptimizeSimopsRequest,
  ): Promise<{ plan: SimopsPlan; site?: SiteViewPayload; syncWarnings?: string[] }> {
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

    if (plan.status !== 'OPTIMAL' && plan.status !== 'FEASIBLE_UNPROVEN') {
      throw new SafetyCommandError(
        'GUARD_BLOCKED',
        `Cannot commit SIMOPS schedule: solver returned ${plan.status}`,
      );
    }

    const currentUser = await this.jira.getCurrentUser();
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
    const requestHash = hashCanonical({
      op: 'optimizeSimops',
      siteId: req.siteId,
      after: plan.after,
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
      const loaded = await this.store.loadSiteSnapshot(req.siteId);
      if (!loaded) {
        throw new SafetyCommandError('NOT_FOUND', `Site ${req.siteId} not found`);
      }
      const { snapshot, head } = loaded;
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

      const requestHash = hashCanonical({
        op: 'faultInjection',
        siteId: req.siteId,
        faultInjection: req.faultInjection,
        actor: currentUser.accountId,
      });

      invalidateExposedEvidence(snapshot, nextSnapshot, Date.parse(ts));
      const commitResult = await this.store.commitSiteCommand({
        siteId: req.siteId,
        commandId: req.commandId,
        requestHash,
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
      });

      const latest = (await this.store.loadSiteSnapshot(req.siteId))!;
      if (!commitResult.replayed) {
        await this.syncJqlAndProjections(latest.snapshot, latest.head, req.commandId);
      }
      return this.buildSiteView(latest.snapshot, latest.head);
    }

    // Full edits and standalone verification both require a caller-supplied CAS stamp.
    const existingLoaded = req.siteId ? await this.store.loadSiteSnapshot(req.siteId) : undefined;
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
    } else if (req.markVerified && existingLoaded) {
      validation = this.engine.validateTopology(existingLoaded.snapshot.topology);
    } else {
      throw new SafetyCommandError(
        'VALIDATION_ERROR',
        'Must supply topology, jsonText, csvText, or faultInjection',
      );
    }

    if (!validation.ok) {
      throw new SafetyCommandError('VALIDATION_ERROR', validation.errors.join('; '), {
        errors: validation.errors,
      });
    }

    const validatedTopology: Topology = {
      ...validation.topology,
      // Imported netlists always start unverified until explicitly reviewed.
      verified: isImport ? false : req.markVerified === true ? true : validation.topology.verified,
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

      invalidateExposedEvidence(snapshot, nextSnapshot, Date.parse(ts));
      const requestHash = hashCanonical({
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
    };

    const requestHash = hashCanonical({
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
    return {
      siteId: req.siteId,
      events: redactAuditEvents(events, restricted),
      verification,
    };
  }

  async dismissOrApplyDraft(req: ResolveDraftRequest): Promise<SiteViewPayload> {
    const currentUser = await this.jira.getCurrentUser();
    const loaded = await this.store.loadSiteSnapshot(req.siteId);
    if (!loaded) {
      throw new SafetyCommandError('NOT_FOUND', `Site ${req.siteId} not found`);
    }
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
      if (draft.payload.stagedRevision !== loaded.snapshot.revision || req.expectedStamp !== loaded.head.stamp) {
        throw new SafetyCommandError('STALE_SNAPSHOT', 'The site has changed since this draft was staged.');
      }
      const { site } = await this.optimizeSimops({
        siteId: req.siteId,
        commit: true,
        expectedStamp: req.expectedStamp,
        commandId: req.commandId,
      });
      await this.store.updateStagedDraftStatus(req.siteId, req.draftId, 'APPLIED');
      if (site) {
        const refreshed = await this.store.loadSiteSnapshot(req.siteId);
        if (refreshed) return this.buildSiteView(refreshed.snapshot, refreshed.head);
        return site;
      }
    }

    const ts = this.nowIso();
    const targetStatus = req.action === 'APPLY' ? 'APPLIED' : 'DISMISSED';
    const nextSnapshot = structuredClone(loaded.snapshot);

    await this.store.commitSiteCommand({
      siteId: req.siteId,
      commandId: req.commandId,
      requestHash: hashCanonical({
        op: 'dismissOrApplyDraft',
        siteId: req.siteId,
        draftId: req.draftId,
        action: req.action,
        actor: currentUser.accountId,
      }),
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

  async resolveDefaultSiteId(preferredSiteId?: Id): Promise<Id | undefined> {
    if (preferredSiteId) {
      const head = await this.store.getSiteHead(preferredSiteId);
      return head ? preferredSiteId : undefined;
    }
    const ids = await this.store.listSiteIds();
    return ids[0];
  }

  async evaluatePermitGateByIssueKey(
    issueKey: string,
    requestedTransition?: NormalPhase,
  ): Promise<PermitGateResult> {
    const binding =
      (await this.store.getIssueBindingByKey(issueKey)) ??
      (await this.store.getIssueBinding(issueKey));
    if (!binding) {
      return {
        gateDecision: 'UNKNOWN',
        permitState: 'UNKNOWN_UNVERIFIED',
        lockCount: 0,
        backfeedCount: 0,
        blockingReason: 'Issue is not bound to any ZeroEnergy permit.',
        witnessPath: '',
        auditHash: '',
        snapshotRevision: 0,
      };
    }

    // Verify caller Jira visibility via asUser() (fail-closed on 403/404; always rethrow auth challenges).
    const liveMap = await this.jira.bulkFetchLiveIssues([binding.jiraIssueId]);
    const live = liveMap[binding.jiraIssueId];
    if (!live?.accessible || live.issueId !== binding.jiraIssueId) {
      const restricted = await this.store.loadSiteSnapshot(binding.siteId);
      const evaluation = restricted?.snapshot.permits[binding.permitId]
        ? this.engine.evaluatePermit(restricted.snapshot, binding.permitId, { nowIso: this.nowIso() }) : undefined;
      return {
        gateDecision: 'BLOCK',
        permitState: 'UNKNOWN_UNVERIFIED',
        lockCount: evaluation?.lockCount ?? 0,
        backfeedCount: evaluation?.backfeedCount ?? 0,
        blockingReason: 'Jira issue is inaccessible or restricted for the calling user.',
        witnessPath: '',
        auditHash: '',
        snapshotRevision: 0,
      };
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
    let siteId = input.siteId;
    let targetPermitId: Id | undefined;

    if (input.issueKey) {
      const binding =
        (await this.store.getIssueBindingByKey(input.issueKey)) ??
        (await this.store.getIssueBinding(input.issueKey));
      if (!binding || (siteId && binding.siteId !== siteId)) {
        return { devices: [], summary: 'Unknown issue or site for this lockbox.', snapshotRevision: 0 };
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

  async stageRemediationDraft(input: StageRemediationInput): Promise<{
    staged: boolean;
    draft?: StagedRemediationDraft;
    reason?: string;
  }> {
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
      const permit = Object.values(loaded.snapshot.permits).find(p => p.issueKey === input.issueKey);
      if (!permit) return { staged: false, reason: 'No matching permit for this site.' };
      await this.requirePermitAccess(permit);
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
        snapshotRevision: loaded.head.revision,
        // The staging event advances the authoritative revision in the same transaction.
        stagedRevision: loaded.snapshot.revision + 1,
        advisoryOnly: true,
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
        summary: `Staged ${input.remediationType} draft for human review (${input.issueKey ?? siteId})`,
        details: { draftId, remediationType: input.remediationType },
        timestamp: ts,
      },
    });

    return { staged: true, draft };
  }

  async handleIssueUpdatedTrigger(event: {
    issue?: {
      id?: string;
      key?: string;
      fields?: { status?: { name?: string; statusCategory?: { key?: string } } };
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

    const statusCategoryKey = event.issue?.fields?.status?.statusCategory?.key?.toLowerCase();
    const statusName = event.issue?.fields?.status?.name ?? 'Unknown';
    if (statusCategoryKey !== 'indeterminate' && statusCategoryKey !== 'done') {
      return { fastExited: false, driftDetected: false };
    }

    const loaded = await this.store.loadSiteSnapshot(binding.siteId);
    if (!loaded) {
      return { fastExited: false, driftDetected: false };
    }

    const permit = loaded.snapshot.permits[binding.permitId];
    if (!permit) {
      return { fastExited: false, driftDetected: false };
    }

    const ts = this.nowIso();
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

    const commandId = `drift-${issueId}-${loaded.head.revision + 1}-${hashCanonical({ statusCategoryKey, statusName, ts }).slice(0, 8)}`;
    const driftReason = driftOnDone
      ? `Jira issue ${permit.issueKey} moved to Done ("${statusName}") while ${evaluation.lockCount} active padlock(s) or phase ${permit.phase} remain unresolved.`
      : `Jira issue ${permit.issueKey} moved to In Progress ("${statusName}") before zero-energy verification (state=${evaluation.effectiveState}).`;

    const commitResult = await this.store.commitSiteCommand({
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
      outboxPayload: { op: 'driftDetected', permitIds: [permit.id] },
    });

    // Best-effort refresh of com.zeroenergy.permit projection (ignore errors so Jira transitions never fail).
    try {
      const latest = await this.store.loadSiteSnapshot(binding.siteId);
      if (latest && !commitResult.replayed) {
        await this.syncJqlAndProjections(latest.snapshot, latest.head, commandId, [permit.id]);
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

    if (evaluation.effectiveState === 'BACKFEED_BLOCKED' || evaluation.backfeedCount > 0) {
      return {
        status: {
          type: 'lozenge',
          value: { label: 'BACKFEED HAZARD', type: 'removed' },
        },
      };
    }

    if (evaluation.effectiveState === 'UNKNOWN_UNVERIFIED') {
      return {
        status: {
          type: 'lozenge',
          value: { label: 'UNVERIFIED', type: 'moved' },
        },
      };
    }

    // Check for multi-permit Group Lockbox contention across this permit's isolators.
    const deviceLocks = this.engine.computeAllDeviceLocks(snapshot);
    let maxSharedLockCount = 0;
    for (const reqIso of permit.isolationRequirements) {
      const dl = deviceLocks[reqIso.deviceId];
      if (dl && dl.activePermitIds.length >= 2 && dl.lockCount >= 2) {
        if (dl.lockCount > maxSharedLockCount) {
          maxSharedLockCount = dl.lockCount;
        }
      }
    }
    if (maxSharedLockCount >= 2) {
      return {
        status: {
          type: 'lozenge',
          value: { label: `SHARED LOCK (${maxSharedLockCount})`, type: 'new' },
        },
      };
    }

    if (evaluation.zeroEnergyVerified) {
      return {
        status: {
          type: 'lozenge',
          value: { label: 'ZERO ENERGY ✓', type: 'success' },
        },
      };
    }

    if (
      evaluation.effectiveState === 'ISOLATION_LOCKED' ||
      evaluation.effectiveState === 'CLEARANCE_REQUESTED'
    ) {
      return {
        status: {
          type: 'lozenge',
          value: { label: 'ISOLATING', type: 'inprogress' },
        },
      };
    }

    return {
      status: {
        type: 'lozenge',
        value: { label: 'UNVERIFIED', type: 'moved' },
      },
    };
  }

  // --- Wave 0 Typed Stub Declarations for Moonshot RPC / Action Methods (Implemented in Wave 1B) ---

  async getSiteHeadStatus(_req: GetSiteHeadStatusRequest): Promise<SiteHeadStatusResponse> {
    throw new SafetyCommandError('INTERNAL_ERROR', 'getSiteHeadStatus pending Wave 1 implementation.');
  }

  async getReplayFrame(_req: GetReplayFrameRequest): Promise<ReplayFramePayload> {
    throw new SafetyCommandError('INTERNAL_ERROR', 'getReplayFrame pending Wave 1 implementation.');
  }

  async analyzeN1Resilience(_req: AnalyzeN1ResilienceRequest): Promise<ResilienceReport> {
    throw new SafetyCommandError('INTERNAL_ERROR', 'analyzeN1Resilience pending Wave 1 implementation.');
  }

  async generateSwitchingRunbook(_req: GenerateSwitchingRunbookRequest): Promise<SwitchingRunbook> {
    throw new SafetyCommandError('INTERNAL_ERROR', 'generateSwitchingRunbook pending Wave 1 implementation.');
  }

  async operateUnlockedDevice(_req: OperateUnlockedDeviceRequest): Promise<SiteViewPayload> {
    throw new SafetyCommandError('INTERNAL_ERROR', 'operateUnlockedDevice pending Wave 1 implementation.');
  }

  async saveNodeLayout(_req: SaveNodeLayoutRequest): Promise<SiteViewPayload> {
    throw new SafetyCommandError('INTERNAL_ERROR', 'saveNodeLayout pending Wave 1 implementation.');
  }

  async reverifyPermitsForTopology(_req: ReverifyPermitsForTopologyRequest): Promise<SiteViewPayload> {
    throw new SafetyCommandError('INTERNAL_ERROR', 'reverifyPermitsForTopology pending Wave 1 implementation.');
  }

  async performShiftHandover(_req: PerformShiftHandoverRequest): Promise<SiteViewPayload> {
    throw new SafetyCommandError('INTERNAL_ERROR', 'performShiftHandover pending Wave 1 implementation.');
  }

  async emergencyRemoveLock(_req: EmergencyRemoveLockRequest): Promise<SiteViewPayload> {
    throw new SafetyCommandError('INTERNAL_ERROR', 'emergencyRemoveLock pending Wave 1 implementation.');
  }
}

export const defaultSafetyCommandService = new SafetyCommandService();
