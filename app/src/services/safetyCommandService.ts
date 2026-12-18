import type {
  DeviceLockSummary,
  Id,
  IsolationPlan,
  NormalPhase,
  PermitState,
  SimopsPlan,
  SimulationResult,
  StagedRemediationDraft,
} from '../domain/zeroenergy/types';
import type {
  AuditLedgerResponse,
  BindJiraIssueRequest,
  BootstrapResponse,
  CleanupSiteRequest,
  CleanupSiteResponse,
  ComputeMinCutRequest,
  ExportTopologyRequest,
  ExportTopologyResponse,
  JiraSearchCandidate,
  OptimizeSimopsRequest,
  PersonalLockMutationRequest,
  RecordMeterEvidenceRequest,
  ResolveDraftRequest,
  SeedPresetRequest,
  SeedPresetResponse,
  SimulateSwitchRequest,
  SiteViewPayload,
  ToggleBleedValveRequest,
  TransitionPermitRequest,
  UnbindJiraIssueRequest,
  UpdateTopologyRequest,
} from '../handlers/resolverContract';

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

export class SafetyCommandService {
  async getBootstrap(_req: { projectKey?: string; issueKey?: string; siteId?: Id }): Promise<BootstrapResponse> {
    throw new Error('Not implemented: Wave 1B');
  }
  async getSiteState(_req: { siteId: Id }): Promise<SiteViewPayload> {
    throw new Error('Not implemented: Wave 1B');
  }
  async seedPresetSite(_req: SeedPresetRequest): Promise<SeedPresetResponse> {
    throw new Error('Not implemented: Wave 1B');
  }
  async cleanupExampleSite(_req: CleanupSiteRequest): Promise<CleanupSiteResponse> {
    throw new Error('Not implemented: Wave 1B');
  }
  async searchJiraIssues(_req: { query: string; projectKey?: string }): Promise<JiraSearchCandidate[]> {
    throw new Error('Not implemented: Wave 1B');
  }
  async bindJiraIssue(_req: BindJiraIssueRequest): Promise<SiteViewPayload> {
    throw new Error('Not implemented: Wave 1B');
  }
  async unbindJiraIssue(_req: UnbindJiraIssueRequest): Promise<SiteViewPayload> {
    throw new Error('Not implemented: Wave 1B');
  }
  async computeMinCut(_req: ComputeMinCutRequest): Promise<IsolationPlan> {
    throw new Error('Not implemented: Wave 1B');
  }
  async simulateSwitch(_req: SimulateSwitchRequest): Promise<SimulationResult> {
    throw new Error('Not implemented: Wave 1B');
  }
  async affixPersonalLock(_req: PersonalLockMutationRequest): Promise<SiteViewPayload> {
    throw new Error('Not implemented: Wave 1B');
  }
  async releasePersonalLock(_req: PersonalLockMutationRequest): Promise<SiteViewPayload> {
    throw new Error('Not implemented: Wave 1B');
  }
  async toggleBleedValve(_req: ToggleBleedValveRequest): Promise<SiteViewPayload> {
    throw new Error('Not implemented: Wave 1B');
  }
  async recordMeterEvidence(_req: RecordMeterEvidenceRequest): Promise<SiteViewPayload> {
    throw new Error('Not implemented: Wave 1B');
  }
  async transitionPermitPhase(_req: TransitionPermitRequest): Promise<SiteViewPayload> {
    throw new Error('Not implemented: Wave 1B');
  }
  async optimizeSimops(_req: OptimizeSimopsRequest): Promise<{ plan: SimopsPlan; site?: SiteViewPayload }> {
    throw new Error('Not implemented: Wave 1B');
  }
  async updateTopology(_req: UpdateTopologyRequest): Promise<SiteViewPayload> {
    throw new Error('Not implemented: Wave 1B');
  }
  async exportTopology(_req: ExportTopologyRequest): Promise<ExportTopologyResponse> {
    throw new Error('Not implemented: Wave 1B');
  }
  async getAuditLedger(_req: { siteId: Id }): Promise<AuditLedgerResponse> {
    throw new Error('Not implemented: Wave 1B');
  }
  async dismissOrApplyDraft(_req: ResolveDraftRequest): Promise<SiteViewPayload> {
    throw new Error('Not implemented: Wave 1B');
  }
  async resolveDefaultSiteId(_preferredSiteId?: Id): Promise<Id | undefined> {
    throw new Error('Not implemented: Wave 1B');
  }
  async evaluatePermitGateByIssueKey(
    _issueKey: string,
    _requestedTransition?: NormalPhase,
  ): Promise<PermitGateResult> {
    throw new Error('Not implemented: Wave 1B');
  }
  async inspectGroupLockbox(_input: {
    siteId?: Id;
    deviceId?: Id;
    issueKey?: string;
  }): Promise<GroupLockboxInspectionResult> {
    throw new Error('Not implemented: Wave 1B');
  }
  async stageRemediationDraft(_input: StageRemediationInput): Promise<{
    staged: boolean;
    draft?: StagedRemediationDraft;
    reason?: string;
  }> {
    throw new Error('Not implemented: Wave 1B');
  }
  async handleIssueUpdatedTrigger(_event: {
    issue?: { id?: string; key?: string; fields?: { status?: { name?: string; statusCategory?: { key?: string } } } };
  }): Promise<{ fastExited: boolean; driftDetected?: boolean }> {
    throw new Error('Not implemented: Wave 1B');
  }
  async resolveIssueContextStatus(_jiraIssueId: string): Promise<IssueContextLozengeStatus> {
    throw new Error('Not implemented: Wave 1B');
  }
}

export const defaultSafetyCommandService = new SafetyCommandService();
