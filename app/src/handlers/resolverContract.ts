import type {
  AuditEventRecord,
  DeviceLockSummary,
  Hazard,
  Id,
  IsolationPlan,
  LedgerVerificationResult,
  NormalPhase,
  PermitEvaluation,
  ReachabilityResult,
  ServiceGoal,
  SimopsPlan,
  SimulationResult,
  SiteSnapshot,
  StagedRemediationDraft,
  SwitchAction,
  Topology,
} from '../domain/zeroenergy/types';

export interface CurrentUserInfo {
  accountId: string;
  displayName: string;
  avatarUrl?: string;
}

export interface CompatibleProjectInfo {
  id: string;
  key: string;
  name: string;
  style: string;
  issueTypeId: string;
  issueTypeName: string;
  supportsDueDate: boolean;
}

export interface SiteSummary {
  siteId: Id;
  name: string;
  projectKey: string;
  isExample: boolean;
  revision: number;
  permitCount: number;
  verifiedCount: number;
  activeLockCount: number;
  hazardCount: number;
  simopsConflictCount: number;
  headEventHash: string;
}

export interface JiraIssueLiveStatus {
  issueId: string;
  issueKey: string;
  summary: string;
  statusName: string;
  statusCategoryKey: string;
  dueDate?: string | null;
  accessible: boolean;
  errorCode?: 'NOT_FOUND' | 'FORBIDDEN';
}

export interface SiteViewPayload {
  snapshot: SiteSnapshot;
  observedReachability: ReachabilityResult;
  proofReachability: ReachabilityResult;
  permitEvaluations: Record<Id, PermitEvaluation>;
  deviceLocks: Record<Id, DeviceLockSummary>;
  simopsPlan: SimopsPlan;
  liveJiraIssues: Record<string, JiraIssueLiveStatus>;
  stagedDrafts: StagedRemediationDraft[];
  headEventHash: string;
  eventCount: number;
}

export interface BootstrapResponse {
  currentUser: CurrentUserInfo;
  sites: SiteSummary[];
  compatibleProjects: CompatibleProjectInfo[];
  filteredProjectNotes: string[];
  activeSite?: SiteViewPayload;
  boundPermitForIssue?: {
    siteId: Id;
    permitId: Id;
    evaluation: PermitEvaluation;
  };
}

export interface JiraSearchCandidate {
  issueId: string;
  issueKey: string;
  summary: string;
  projectKey: string;
  statusName: string;
}

export interface SeedPresetRequest {
  presetId: 'hall-4' | 'process-200';
  projectKey: string;
  issueTypeId?: string;
}

export interface SeedPresetResponse {
  site: SiteViewPayload;
  createdIssueKeys: string[];
  durationMs: number;
}

export interface CleanupSiteRequest {
  siteId: Id;
}

export interface CleanupSiteResponse {
  deletedIssueKeys: string[];
  unboundIssueKeys: string[];
  skippedIssueKeys: string[];
  durationMs: number;
}

export interface BindJiraIssueRequest {
  siteId: Id;
  issueKey: string;
  targetNodeId: Id;
  hazards: Hazard[];
  proposedStartMinute: number;
  durationMinutes: number;
}

export interface UnbindJiraIssueRequest {
  siteId: Id;
  permitId: Id;
}

export interface ComputeMinCutRequest {
  siteId: Id;
  equipmentId: Id;
}

export interface SimulateSwitchRequest {
  siteId: Id;
  actions: SwitchAction[];
  serviceGoal?: ServiceGoal;
}

export interface PersonalLockMutationRequest {
  siteId: Id;
  permitId: Id;
  deviceIds?: Id[];
  expectedStamp: string;
  commandId: Id;
}

export interface ToggleBleedValveRequest {
  siteId: Id;
  deviceId: Id;
  desiredPosition: 'OPEN' | 'CLOSED';
  expectedStamp: string;
  commandId: Id;
}

export interface RecordMeterEvidenceRequest {
  siteId: Id;
  permitId: Id;
  meterId: Id;
  reading: string;
  instrumentId: string;
  expectedStamp: string;
  commandId: Id;
}

export interface TransitionPermitRequest {
  siteId: Id;
  permitId: Id;
  targetPhase: NormalPhase;
  expectedStamp: string;
  commandId: Id;
}

export interface OptimizeSimopsRequest {
  siteId: Id;
  commit: boolean;
  expectedStamp?: string;
  commandId?: Id;
}

export interface UpdateTopologyRequest {
  siteId?: Id;
  projectKey?: string;
  topology?: Topology;
  csvText?: string;
  jsonText?: string;
  markVerified?: boolean;
  faultInjection?: {
    deviceId: Id;
    fault: 'NONE' | 'STUCK_CLOSED' | 'STUCK_OPEN' | 'FAILED_OPEN';
  };
  expectedStamp?: string;
  commandId: Id;
}

export interface ExportTopologyRequest {
  siteId: Id;
  format: 'json' | 'csv';
}

export interface ExportTopologyResponse {
  filename: string;
  mimeType: string;
  content: string;
}

export interface AuditLedgerResponse {
  siteId: Id;
  events: AuditEventRecord[];
  verification: LedgerVerificationResult;
}

export interface ResolveDraftRequest {
  siteId: Id;
  draftId: Id;
  action: 'APPLY' | 'DISMISS';
  expectedStamp: string;
  commandId: Id;
}

export interface ResolverErrorPayload {
  ok: false;
  code:
    | 'NEEDS_AUTHENTICATION'
    | 'STALE_SNAPSHOT'
    | 'VALIDATION_ERROR'
    | 'GUARD_BLOCKED'
    | 'NOT_FOUND'
    | 'FORBIDDEN'
    | 'RATE_LIMITED'
    | 'INTERNAL_ERROR';
  message: string;
  retryAfterSeconds?: number;
  details?: Record<string, unknown>;
}

export type ResolverResponse<T> = { ok: true; data: T } | ResolverErrorPayload;

export const RESOLVER_METHODS = {
  getBootstrap: 'getBootstrap',
  getSiteState: 'getSiteState',
  seedPresetSite: 'seedPresetSite',
  cleanupExampleSite: 'cleanupExampleSite',
  searchJiraIssues: 'searchJiraIssues',
  bindJiraIssue: 'bindJiraIssue',
  unbindJiraIssue: 'unbindJiraIssue',
  computeMinCut: 'computeMinCut',
  simulateSwitch: 'simulateSwitch',
  affixPersonalLock: 'affixPersonalLock',
  releasePersonalLock: 'releasePersonalLock',
  toggleBleedValve: 'toggleBleedValve',
  recordMeterEvidence: 'recordMeterEvidence',
  transitionPermitPhase: 'transitionPermitPhase',
  optimizeSimops: 'optimizeSimops',
  updateTopology: 'updateTopology',
  exportTopology: 'exportTopology',
  getAuditLedger: 'getAuditLedger',
  dismissOrApplyDraft: 'dismissOrApplyDraft',
} as const;

export type ResolverMethodName = (typeof RESOLVER_METHODS)[keyof typeof RESOLVER_METHODS];

export interface ResolverMethodMap {
  getBootstrap: { req: { projectKey?: string; issueKey?: string; siteId?: Id }; res: BootstrapResponse };
  getSiteState: { req: { siteId: Id }; res: SiteViewPayload };
  seedPresetSite: { req: SeedPresetRequest; res: SeedPresetResponse };
  cleanupExampleSite: { req: CleanupSiteRequest; res: CleanupSiteResponse };
  searchJiraIssues: { req: { query: string; projectKey?: string }; res: JiraSearchCandidate[] };
  bindJiraIssue: { req: BindJiraIssueRequest; res: SiteViewPayload };
  unbindJiraIssue: { req: UnbindJiraIssueRequest; res: SiteViewPayload };
  computeMinCut: { req: ComputeMinCutRequest; res: IsolationPlan };
  simulateSwitch: { req: SimulateSwitchRequest; res: SimulationResult };
  affixPersonalLock: { req: PersonalLockMutationRequest; res: SiteViewPayload };
  releasePersonalLock: { req: PersonalLockMutationRequest; res: SiteViewPayload };
  toggleBleedValve: { req: ToggleBleedValveRequest; res: SiteViewPayload };
  recordMeterEvidence: { req: RecordMeterEvidenceRequest; res: SiteViewPayload };
  transitionPermitPhase: { req: TransitionPermitRequest; res: SiteViewPayload };
  optimizeSimops: { req: OptimizeSimopsRequest; res: { plan: SimopsPlan; site?: SiteViewPayload; syncWarnings?: string[] } };
  updateTopology: { req: UpdateTopologyRequest; res: SiteViewPayload };
  exportTopology: { req: ExportTopologyRequest; res: ExportTopologyResponse };
  getAuditLedger: { req: { siteId: Id }; res: AuditLedgerResponse };
  dismissOrApplyDraft: { req: ResolveDraftRequest; res: SiteViewPayload };
}
