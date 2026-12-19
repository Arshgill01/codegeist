import type {
  AuditEventDelta,
  AuditEventRecord,
  DeviceLockSummary,
  Hazard,
  Id,
  IsolationPlan,
  LayoutCoord,
  LedgerVerificationResult,
  LiveDeadLiveCheck,
  NormalPhase,
  PermitEvaluation,
  PresetId,
  ReachabilityResult,
  ReplayFrame,
  ResidualDecayStatus,
  ResilienceReport,
  RunbookMode,
  ServiceGoal,
  SimopsPlan,
  SimulationResult,
  SiteSnapshot,
  StagedRemediationDraft,
  SwitchAction,
  SwitchingRunbook,
  Topology,
  WorkflowGateStatus,
} from '../domain/zeroenergy/types';

export type { PresetId, WorkflowGateStatus };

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

export interface DriftAlertSummary {
  eventSequence: number;
  eventHash: string;
  issueKey: string;
  permitId?: Id;
  equipmentId?: Id;
  jiraStatusName?: string;
  effectiveState?: string;
  summary: string;
  detectedAt: string;
}

export interface SiteViewPayload {
  failedOutboxCount?: number;
  evaluatedAt?: string;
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
  activeDriftAlerts?: DriftAlertSummary[];
  /** Live physics decay countdown for every modeled stored-energy residual (evaluated at view time). */
  residualDecay?: ResidualDecayStatus[];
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

export interface CompatibleProjectsResponse {
  compatibleProjects: CompatibleProjectInfo[];
  filteredProjectNotes: string[];
}

export type ReadOnlyMcpToolKey =
  | 'list-sites'
  | 'compute-safe-isolation'
  | 'simulate-switch-action'
  | 'evaluate-permit-gate'
  | 'inspect-group-lockbox'
  | 'optimize-simops-schedule'
  | 'analyze-n1-resilience'
  | 'generate-switching-runbook'
  | 'inspect-audit-forensics'
  | 'audit-proposed-mop-sequence';

export interface TestMcpToolRequest {
  toolKey: ReadOnlyMcpToolKey;
  inputs?: Record<string, unknown>;
}

export interface TestMcpToolResponse {
  toolKey: ReadOnlyMcpToolKey;
  actionVerb: 'GET';
  durationMs: number;
  output: Record<string, unknown>;
}

export interface JiraSearchCandidate {
  issueId: string;
  issueKey: string;
  summary: string;
  projectKey: string;
  statusName: string;
}

export interface SeedPresetRequest {
  presetId: PresetId;
  projectKey: string;
  issueTypeId?: string;
  /** Attempt to auto-attach `ze-proof-gate` onto the project's In Progress transitions (defaults to true). */
  autoWireWorkflowGate?: boolean;
}

export interface SeedPresetResponse {
  site: SiteViewPayload;
  createdIssueKeys: string[];
  durationMs: number;
  workflowGateStatus?: WorkflowGateStatus;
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
  /** 2 requests an exact Double-Block-and-Bleed (k=2) cut. */
  minBarriers?: 1 | 2;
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
  liveDeadLiveCheck?: LiveDeadLiveCheck;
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
  confirmedActionCount?: number;
}

// --- Wave 0 Frozen Moonshot RPC Contracts ---

export interface GetSiteHeadStatusRequest {
  siteId: Id;
}

export interface SiteHeadStatusResponse {
  siteId: Id;
  stamp: string;
  revision: number;
  headEventHash: string;
  topologyHash: string;
}

export interface GetReplayFrameRequest {
  siteId: Id;
  sequence: number;
}

export interface ReplayFramePayload extends ReplayFrame {
  liveJiraIssues: Record<string, JiraIssueLiveStatus>;
  stagedDrafts: StagedRemediationDraft[];
  headEventHash: string;
  eventCount: number;
  activeDriftAlerts?: DriftAlertSummary[];
}

export interface AnalyzeN1ResilienceRequest {
  siteId: Id;
  includeDeviceIds?: Id[];
}

export interface GenerateSwitchingRunbookRequest {
  siteId: Id;
  targetNodeId: Id;
  mode?: RunbookMode;
  permitId?: Id;
}

export interface OperateUnlockedDeviceRequest {
  siteId: Id;
  deviceId: Id;
  desiredPosition: 'OPEN' | 'CLOSED';
  expectedStamp: string;
  commandId: Id;
}

export interface SaveNodeLayoutRequest {
  siteId: Id;
  nodeLayouts: Record<Id, LayoutCoord>;
  zoneBounds?: Record<Id, { x: number; y: number; width: number; height: number }>;
  expectedStamp: string;
  commandId: Id;
}

export interface ReverifyPermitsForTopologyRequest {
  siteId: Id;
  permitIds?: Id[];
  rationale?: string;
  expectedStamp: string;
  commandId: Id;
}

export interface PerformShiftHandoverRequest {
  siteId: Id;
  permitId: Id;
  incomingAccountId: Id;
  incomingDisplayName: string;
  incomingLockSerial?: string;
  handoverNotes: string;
  deviceIds?: Id[];
  expectedStamp: string;
  commandId: Id;
}

export interface EmergencyRemoveLockRequest {
  siteId: Id;
  permitId: Id;
  personalLockId: Id;
  verifiedOffSite: boolean;
  contactAttemptLog: string;
  returnToWorkNotificationHold: boolean;
  witnessName: string;
  expectedStamp: string;
  commandId: Id;
}

// --- Pillar A Lifecycle, Physics & Closed-Loop Contracts ---

/** Coordinator RPC: removes an equipment lock once `computeDeviceLockSummary(...).canReleaseEquipmentLock === true`. */
export interface ReleaseEquipmentLockRequest {
  siteId: Id;
  deviceId: Id;
  expectedStamp: string;
  commandId: Id;
}

/** OSHA 1910.147(e)(3)(iii): the returning (absent) worker acknowledges an emergency lock removal. */
export interface AcknowledgeEmergencyRemovalRequest {
  siteId: Id;
  removalId: Id;
  expectedStamp: string;
  commandId: Id;
}

export interface ReconcilePendingOutboxRequest {
  siteId: Id;
}

export interface ReconcileOutboxItemResult {
  commandId: Id;
  previousStatus: 'PENDING' | 'SYNC_FAILED' | 'SYNC_CONFLICT';
  status: 'SYNCED' | 'SYNC_FAILED' | 'SYNC_CONFLICT';
  permitCount: number;
  receiptRetried: boolean;
  receiptPosted: boolean;
  reasons: string[];
}

export interface ReconcilePendingOutboxResponse {
  siteId: Id;
  snapshotRevision: number;
  examinedCount: number;
  retriedCount: number;
  syncedCount: number;
  stillFailingCount: number;
  items: ReconcileOutboxItemResult[];
}

export interface InspectAuditForensicsRequest {
  siteId?: Id;
  issueKey?: string;
  maxEvents?: number;
}

export interface AuditForensicsReport {
  siteId: Id;
  snapshotRevision: number;
  headEventHash: string;
  verification: LedgerVerificationResult;
  activeDriftAlerts: DriftAlertSummary[];
  recentEvents: AuditEventRecord[];
  eventDeltas: AuditEventDelta[];
  summary: string;
}

export interface ResolverErrorPayload {
  ok: false;
  code:
    | 'NEEDS_AUTHENTICATION'
    | 'STALE_SNAPSHOT'
    | 'VALIDATION_ERROR'
    | 'GUARD_BLOCKED'
    | 'EVIDENCE_IMPLAUSIBLE'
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

export const MOONSHOT_RESOLVER_METHODS = {
  getSiteHeadStatus: 'getSiteHeadStatus',
  getReplayFrame: 'getReplayFrame',
  analyzeN1Resilience: 'analyzeN1Resilience',
  generateSwitchingRunbook: 'generateSwitchingRunbook',
  operateUnlockedDevice: 'operateUnlockedDevice',
  saveNodeLayout: 'saveNodeLayout',
  reverifyPermitsForTopology: 'reverifyPermitsForTopology',
  performShiftHandover: 'performShiftHandover',
  emergencyRemoveLock: 'emergencyRemoveLock',
} as const;

export const LIFECYCLE_RESOLVER_METHODS = {
  releaseEquipmentLock: 'releaseEquipmentLock',
  acknowledgeEmergencyRemoval: 'acknowledgeEmergencyRemoval',
  reconcilePendingOutbox: 'reconcilePendingOutbox',
  inspectAuditForensics: 'inspectAuditForensics',
  listCompatibleProjects: 'listCompatibleProjects',
  testMcpTool: 'testMcpTool',
} as const;

export const ALL_RESOLVER_METHODS = {
  ...RESOLVER_METHODS,
  ...MOONSHOT_RESOLVER_METHODS,
  ...LIFECYCLE_RESOLVER_METHODS,
} as const;

export type CoreResolverMethodName = (typeof RESOLVER_METHODS)[keyof typeof RESOLVER_METHODS];
export type MoonshotResolverMethodName =
  (typeof MOONSHOT_RESOLVER_METHODS)[keyof typeof MOONSHOT_RESOLVER_METHODS];
export type LifecycleResolverMethodName =
  (typeof LIFECYCLE_RESOLVER_METHODS)[keyof typeof LIFECYCLE_RESOLVER_METHODS];
export type ResolverMethodName = keyof ResolverMethodMap;

export interface ResolverMethodMap {
  getBootstrap: {
    req: { projectKey?: string; issueKey?: string; siteId?: Id; includeProjects?: boolean };
    res: BootstrapResponse;
  };
  listCompatibleProjects: { req: Record<string, never>; res: CompatibleProjectsResponse };
  testMcpTool: { req: TestMcpToolRequest; res: TestMcpToolResponse };
  getSiteState: { req: { siteId: Id; includeOutbox?: boolean }; res: SiteViewPayload };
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
  getSiteHeadStatus: { req: GetSiteHeadStatusRequest; res: SiteHeadStatusResponse };
  getReplayFrame: { req: GetReplayFrameRequest; res: ReplayFramePayload };
  analyzeN1Resilience: { req: AnalyzeN1ResilienceRequest; res: ResilienceReport };
  generateSwitchingRunbook: { req: GenerateSwitchingRunbookRequest; res: SwitchingRunbook };
  operateUnlockedDevice: { req: OperateUnlockedDeviceRequest; res: SiteViewPayload };
  saveNodeLayout: { req: SaveNodeLayoutRequest; res: SiteViewPayload };
  reverifyPermitsForTopology: { req: ReverifyPermitsForTopologyRequest; res: SiteViewPayload };
  performShiftHandover: { req: PerformShiftHandoverRequest; res: SiteViewPayload };
  emergencyRemoveLock: { req: EmergencyRemoveLockRequest; res: SiteViewPayload };
  releaseEquipmentLock: { req: ReleaseEquipmentLockRequest; res: SiteViewPayload };
  acknowledgeEmergencyRemoval: { req: AcknowledgeEmergencyRemovalRequest; res: SiteViewPayload };
  reconcilePendingOutbox: { req: ReconcilePendingOutboxRequest; res: ReconcilePendingOutboxResponse };
  inspectAuditForensics: { req: InspectAuditForensicsRequest; res: AuditForensicsReport };
}
