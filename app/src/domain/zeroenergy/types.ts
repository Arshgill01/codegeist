export type Id = string;

export type PresetId = 'hall-4' | 'process-200' | 'microgrid-500';

export type NodeKind =
  | 'UTILITY_FEED'
  | 'GENERATOR'
  | 'UPS'
  | 'TRANSFORMER'
  | 'BUS'
  | 'BREAKER'
  | 'TIE_BREAKER'
  | 'DISCONNECT'
  | 'PDU'
  | 'RACK_LOAD'
  | 'CHILLER'
  | 'CDU'
  | 'PUMP'
  | 'VALVE'
  | 'CHECK_VALVE'
  | 'BYPASS_VALVE'
  | 'ACCUMULATOR'
  | 'BLEED_VALVE'
  | 'METER_POINT'
  | 'EQUIPMENT';

export type Carrier =
  | 'ELECTRICAL_480V'
  | 'ELECTRICAL_DC'
  | 'PRESSURIZED_GLYCOL'
  | 'PRESSURIZED_STEAM'
  | 'HYDROCARBON';

export type EdgeType = Carrier | 'STORED_RESIDUAL';

export type SwitchState =
  | 'OPEN'
  | 'CLOSED'
  | 'LOCKED_OPEN'
  | 'LOCKED_CLOSED'
  | 'FAILED_OPEN'
  | 'UNKNOWN';

export type Fault =
  | 'NONE'
  | 'STUCK_CLOSED'
  | 'STUCK_OPEN'
  | 'LEAKING'
  | 'REVERSE_LEAK'
  | 'UNVERIFIED';

export type Hazard =
  | 'HOT_WORK'
  | 'LIVE_ELECTRICAL'
  | 'PRESSURIZED_OPENING'
  | 'CONFINED_SPACE'
  | 'OVERHEAD_LIFT';

export interface Port {
  id: Id;
  carrier: Carrier;
}

export interface PortRef {
  nodeId: Id;
  portId: Id;
}

export interface Transfer {
  id: Id;
  from: Id;
  to: Id;
  direction: 'FORWARD' | 'BOTH';
  kind: 'PASS' | 'SWITCH' | 'CONVERT' | 'CHECK';
}

export interface DeviceSpec {
  lockable: boolean;
  isolationPosition: 'OPEN' | 'CLOSED';
  approvedIsolationDevice: boolean;
  procedureId: Id;
}

export interface LayoutCoord {
  x: number;
  y: number;
}

export interface TopologyNode {
  id: Id;
  label: string;
  ratedLabel?: string;
  kind: NodeKind;
  zoneIds: Id[];
  ports: Port[];
  transfers: Transfer[];
  device?: DeviceSpec;
  sourcePorts: Id[];
  criticality: number;
  layout: LayoutCoord;
}

export interface TopologyEdge {
  id: Id;
  from: PortRef;
  to: PortRef;
  type: EdgeType;
  carrier: Carrier;
  direction: 'FORWARD' | 'BOTH';
}

export interface Residual {
  id: Id;
  label: string;
  reservoir: PortRef;
  exposedPorts: PortRef[];
  bleedDeviceIds: Id[];
  meterIds: Id[];
  nominalReading: string;
  unit: 'V' | 'PSI';
  dischargeProcedureId: Id;
  reaccumulationPossible: boolean;
}

export interface Meter {
  id: Id;
  nodeId: Id;
  label: string;
  covers: PortRef[];
  unit: 'V' | 'PSI';
  precision: number;
  procedureId: Id;
  maximumAgeSeconds: number;
}

export interface Zone {
  id: Id;
  label: string;
  adjacentZoneIds: Id[];
  bounds: { x: number; y: number; width: number; height: number };
}

export interface Topology {
  schemaVersion: 1;
  id: Id;
  name: string;
  revision: number;
  verified: boolean;
  nodes: TopologyNode[];
  edges: TopologyEdge[];
  zones: Zone[];
  residuals: Residual[];
  meters: Meter[];
}

export interface DeviceObservation {
  deviceId: Id;
  position: SwitchState;
  fault: Fault;
  observedAt: string;
  observedBy: Id;
  revision: number;
}

export interface LiveDeadLiveCheck {
  knownLiveSourceLabel: string;
  preTestLiveReading: string;
  targetDeadReading: string;
  postTestLiveReading: string;
  unit: 'V' | 'PSI';
  verifiedAt?: string;
}

export interface MeterEvidence {
  id: Id;
  permitId?: Id;
  meterId: Id;
  reading: string;
  unit: 'V' | 'PSI';
  measuredAt: string;
  verifiedBy: Id;
  verifiedByName?: string;
  instrumentId: Id;
  procedureId: Id;
  isolationEpoch: number;
  topologyHash: string;
  validUntil: string;
  liveDeadLiveCheck?: LiveDeadLiveCheck;
}

export interface ResidualState {
  residualId: Id;
  energizedLatch: boolean;
  dischargeEpoch: number;
  lastBledAt?: string;
  lastBledBy?: Id;
}

export interface IsolationRequirement {
  deviceId: Id;
  requiredPosition: 'OPEN' | 'CLOSED';
  purpose: 'ISOLATE' | 'DISSIPATE';
}

export interface WorkScope {
  targetNodeId: Id;
  protectedPorts: PortRef[];
  mandatoryDeviceIds: Id[];
  requiredMeterIds: Id[];
  residualIds: Id[];
  zoneIds: Id[];
  hazards: Hazard[];
  procedureId: Id;
}

export type NormalPhase =
  | 'DRAFT'
  | 'ISOLATION_LOCKED'
  | 'ZERO_ENERGY_VERIFIED'
  | 'WORK_ACTIVE'
  | 'CLEARANCE_REQUESTED'
  | 'RESTORED';

export type HoldType = 'BACKFEED_BLOCKED' | 'UNKNOWN_UNVERIFIED';
export type PermitState = NormalPhase | HoldType;

export interface ScheduledWindow {
  durationMinutes: number;
  releaseMinute: number;
  deadlineMinute: number;
  proposedStart: number;
  fixedStart?: number;
  prerequisites: Id[];
}

export interface Permit {
  id: Id;
  jiraIssueId: string;
  issueKey: string;
  summary: string;
  isExample: boolean;
  phase: NormalPhase;
  holds: HoldType[];
  scope: WorkScope;
  schedule: ScheduledWindow;
  coordinatorId: Id;
  authorizedWorkerIds: Id[];
  isolationRequirements: IsolationRequirement[];
  topologyHash: string;
  isolationEpoch: number;
  revision: number;
  handoverHistory?: ShiftHandoverRecord[];
  emergencyRemovals?: EmergencyLockRemovalRecord[];
}

export interface EquipmentLock {
  id: Id;
  deviceId: Id;
  securedPosition: 'OPEN' | 'CLOSED';
  boxId: Id;
  appliedBy: Id;
  appliedAt: string;
  removedAt?: string;
}

export interface PersonalLock {
  id: Id;
  serial: string;
  holderAccountId: Id;
  holderDisplayName: string;
  boxId: Id;
  appliedAt: string;
  removedAt?: string;
  removedReason?: 'NORMAL_RELEASE' | 'SHIFT_HANDOVER' | 'EMERGENCY_E3';
}

export interface ProtectionClaim {
  id: Id;
  permitId: Id;
  equipmentLockId: Id;
  personalLockId: Id;
  workerAccountId: Id;
  releasedAt?: string;
}

export interface GroupLockbox {
  id: Id;
  label: string;
  coordinatorId: Id;
  equipmentLockIds: Id[];
  personalLockIds: Id[];
}

export interface StagedRemediationDraft {
  id: Id;
  siteId: Id;
  issueKey?: string;
  remediationType: 'SAFE_RESTORATION' | 'SIMOPS_REPAIR' | 'ISOLATION_CHECKLIST';
  rationale: string;
  stagedBy: Id;
  stagedAt: string;
  status: 'PENDING' | 'APPLIED' | 'DISMISSED';
  payload: Record<string, unknown>;
}

export interface SiteSnapshot {
  siteId: Id;
  projectKey: string;
  isExample: boolean;
  revision: number;
  stamp: string;
  topologyHash: string;
  topology: Topology;
  observations: Record<Id, DeviceObservation>;
  residuals: Record<Id, ResidualState>;
  meters: Record<Id, MeterEvidence[]>;
  permits: Record<Id, Permit>;
  lockboxes: Record<Id, GroupLockbox>;
  equipmentLocks: Record<Id, EquipmentLock>;
  personalLocks: Record<Id, PersonalLock>;
  claims: Record<Id, ProtectionClaim>;
  turnaroundAnchorIso: string;
}

// --- Algorithm A: Reachability & Witnesses ---

export type EvaluationMode = 'OBSERVED' | 'PROOF';
export type WitnessMode = 'SHORTEST' | 'ALL_SHORTEST' | 'ALL_SIMPLE';

export interface Witness {
  source: PortRef;
  target: PortRef;
  carrier: Carrier;
  physicalEdgeIds: Id[];
  transferIds: Id[];
  nodeIds: Id[];
  uncertainDeviceIds: Id[];
  residualId?: Id;
  physicalHops: number;
  topologyHash: string;
  snapshotRevision: number;
}

export interface ReachabilityResult {
  mode: EvaluationMode;
  status: 'COMPLETE' | 'INCOMPLETE';
  energizedPorts: PortRef[];
  energizedNodeIds: Id[];
  energizedEdgeIds: Id[];
  witnesses: Witness[];
  unresolvedResidualIds: Id[];
  unknownDeviceIds: Id[];
  witnessEnumerationComplete: boolean;
}

// --- Algorithm B: Exact Minimum Isolating Cut-Set ---

export interface IsolationPlan {
  status: 'OPTIMAL' | 'CANNOT_ISOLATE' | 'UNKNOWN_UNVERIFIED' | 'SEARCH_INCOMPLETE';
  targetNodeId: Id;
  isolators: IsolationRequirement[];
  dischargeRequirements: IsolationRequirement[];
  meterIds: Id[];
  existingSharedDeviceIds: Id[];
  affectedLoadIds: Id[];
  lostRedundancyIds: Id[];
  blockingWitnesses: Witness[];
  examinedCandidates: number;
  optimalityProven: boolean;
  topologyHash: string;
  snapshotRevision: number;
}

// --- Algorithm C: Counterfactual Switching & Safe Restoration ---

export interface SwitchAction {
  deviceId: Id;
  desiredPosition: 'OPEN' | 'CLOSED';
}

export interface ServiceGoal {
  targetNodeId: Id;
  requiredPortIds?: Id[];
  minEnergizedPorts?: number;
}

export interface BlockingPermit {
  permitId: Id;
  jiraIssueId: string;
  issueKey: string;
  redacted?: boolean;
  lockIds: Id[];
  holderAccountIds: Id[];
  holderDisplayNames: string[];
  witnesses: Witness[];
  reasons: string[];
}

export interface SafeRestorationSequence {
  status: 'OPTIMAL' | 'FEASIBLE_UNPROVEN' | 'INFEASIBLE' | 'SEARCH_INCOMPLETE';
  actions: SwitchAction[];
  energizedPathNodeIds: Id[];
  energizedEdgeIds: Id[];
  summary: string;
}

export interface SimulationResult {
  decision: 'BLOCKED' | 'NO_MODELED_CONFLICT' | 'UNKNOWN';
  requestedActions: SwitchAction[];
  newlyEnergized: PortRef[];
  newlyDeenergized: PortRef[];
  newlyAddedSourcePorts: PortRef[];
  newlyExposedPermits: BlockingPermit[];
  allBlockingPermits: BlockingPermit[];
  residualsRecharged: Id[];
  conflictingLockIds: Id[];
  safeAlternative?: SafeRestorationSequence;
  snapshotRevision: number;
}

// --- Algorithm D: Spatial-Temporal SIMOPS ---

export interface ScheduledWork {
  permitId: Id;
  issueKey: string;
  summary: string;
  zoneIds: Id[];
  hazards: Hazard[];
  durationMinutes: number;
  releaseMinute: number;
  deadlineMinute: number;
  proposedStart: number;
  fixedStart?: number;
  prerequisites: Id[];
}

export interface SimopsConflict {
  permitA: Id;
  permitB: Id;
  issueKeyA: string;
  issueKeyB: string;
  kind: 'SPATIAL_HAZARD' | 'PREREQUISITE' | 'WINDOW_BOUND';
  overlapStartMinute?: number;
  overlapEndMinute?: number;
  zonePair?: [Id, Id];
  hazardPair?: [Hazard, Hazard];
  reason: string;
}

export interface SimopsAllocation {
  permitId: Id;
  issueKey: string;
  startMinute: number;
  endMinute: number;
  proposedStartMinute: number;
  fixed: boolean;
}

export interface SimopsPlan {
  status: 'OPTIMAL' | 'FEASIBLE_UNPROVEN' | 'INFEASIBLE' | 'UNKNOWN';
  initialConflicts: SimopsConflict[];
  repairedConflicts: SimopsConflict[];
  before: SimopsAllocation[];
  after: SimopsAllocation[];
  initialMakespanMinutes: number;
  optimalMakespanMinutes: number;
  totalDisplacementMinutes: number;
  examinedBranches: number;
}

// --- Group Lockbox & Permit Evaluation ---

export interface DeviceLockSummary {
  deviceId: Id;
  lockCount: number;
  activePermitIds: Id[];
  activeIssueKeys: string[];
  activePersonalLocks: Array<{
    lockId: Id;
    serial: string;
    holderAccountId: Id;
    holderDisplayName: string;
    permitIds: Id[];
    issueKeys: string[];
  }>;
  canReleaseEquipmentLock: boolean;
  releaseBlockReasons: string[];
}

export interface PermitEvaluation {
  permitId: Id;
  jiraIssueId: string;
  issueKey: string;
  effectiveState: PermitState;
  zeroEnergyVerified: boolean;
  lockCount: number;
  backfeedCount: number;
  hasActiveHazard: boolean;
  missingIsolators: IsolationRequirement[];
  unresolvedResidualIds: Id[];
  missingMeterIds: Id[];
  backfeedWitnesses: Witness[];
  blockingReasons: string[];
  canTransitionTo: Record<NormalPhase, { allowed: boolean; reasons: string[] }>;
}

// --- Storage, Command & Tamper-Evident Audit Ledger ---

export interface SafetyCommand<TPayload = unknown> {
  commandId: Id;
  siteId: Id;
  expectedStamp: string;
  expectedTopologyHash: string;
  requestedAt: string;
  payload: TPayload;
}

export type AuditEventType =
  | 'SITE_SEEDED'
  | 'PERMIT_BOUND'
  | 'PERMIT_UNBOUND'
  | 'PADLOCK_AFFIXED'
  | 'PADLOCK_RELEASED'
  | 'BLEED_VENTED'
  | 'BLEED_CLOSED'
  | 'METER_VERIFIED'
  | 'METER_LIVE_DETECTED'
  | 'PERMIT_PHASE_TRANSITIONED'
  | 'REENERGIZE_REFUSED'
  | 'SIMOPS_OPTIMIZED'
  | 'TOPOLOGY_UPDATED'
  | 'DRIFT_DETECTED'
  | 'REMEDIATION_STAGED'
  | 'REMEDIATION_RESOLVED'
  | 'SWITCH_OPERATED'
  | 'SHIFT_HANDOVER_COMPLETED'
  | 'EMERGENCY_LOCK_REMOVAL_E3'
  | 'TOPOLOGY_REBASELINED'
  | 'LAYOUT_UPDATED';

export interface AuditEventBody {
  siteId: Id;
  sequence: number;
  previousHash: string;
  actor: Id;
  actorDisplayName?: string;
  commandId: Id;
  eventType: AuditEventType;
  issueKey?: string;
  equipmentId?: Id;
  beforeManifestHash: string;
  afterManifestHash: string;
  topologyHash: string;
  evidenceHashes: string[];
  summary: string;
  details?: Record<string, unknown>;
  timestamp: string;
}

export interface AuditEventRecord {
  stamp: string;
  sequence: number;
  previousHash: string;
  eventHash: string;
  body: AuditEventBody;
  redacted?: boolean;
}

export interface LedgerVerificationResult {
  valid: boolean;
  checkedCount: number;
  headEventHash: string;
  genesisHash: string;
  failures: Array<{ sequence: number; reason: string }>;
}

export interface JiraPermitEntityProperty {
  schemaVersion: 1;
  siteId: Id;
  permitId: Id;
  equipmentId: Id;
  zoneId: Id;
  permitState: PermitState;
  zeroEnergyVerified: 'true' | 'false';
  lockCount: number;
  backfeedCount: number;
  hasActiveHazard: 'true' | 'false';
  snapshotRevision: number;
  auditHash: string;
  updatedAt: string;
}

// --- Moonshot #1: Cryptographic Time-Travel SCADA Replay ---

export interface ReplayFrameDelta {
  deviceChanges: Array<{
    deviceId: Id;
    beforePosition: SwitchState | 'MISSING';
    afterPosition: SwitchState | 'MISSING';
    beforeFault?: Fault;
    afterFault?: Fault;
  }>;
  lockCountChanges: Array<{
    deviceId: Id;
    beforeCount: number;
    afterCount: number;
  }>;
  permitStateChanges: Array<{
    permitId: Id;
    issueKey: string;
    beforeState: PermitState | 'UNBOUND';
    afterState: PermitState | 'UNBOUND';
  }>;
  residualChanges: Array<{
    residualId: Id;
    beforeEnergized: boolean;
    afterEnergized: boolean;
    beforeReading?: string;
    afterReading?: string;
  }>;
  highlights: string[];
}

export interface ReplayFrame {
  siteId: Id;
  sequence: number;
  totalEvents: number;
  event: AuditEventRecord;
  beforeManifestHash: string;
  afterManifestHash: string;
  manifestVerified: boolean;
  snapshot: SiteSnapshot;
  observedReachability: ReachabilityResult;
  proofReachability: ReachabilityResult;
  permitEvaluations: Record<Id, PermitEvaluation>;
  deviceLocks: Record<Id, DeviceLockSummary>;
  simopsPlan: SimopsPlan;
  delta: ReplayFrameDelta;
}

// --- Moonshot #2: Automated N-1 Single-Point-of-Failure & 2N SLA Analyzer ---

export type LoadRedundancyTier = '2N_FULL' | 'N_DEGRADED' | '0N_BLACKOUT';

export type FaultResilienceClassification =
  | 'SINGLE_POINT_SAFETY_BREACH'
  | 'SPOF_LOAD_BLACKOUT'
  | 'DEGRADED_REDUNDANCY'
  | 'DEFENSE_IN_DEPTH_OK';

export type SimulatedFaultKind = 'STUCK_CLOSED' | 'FAILED_OPEN' | 'REVERSE_LEAK' | 'STUCK_OPEN';

export interface LoadSlaStatus {
  loadNodeId: Id;
  label: string;
  criticality: number;
  totalFeedPorts: number;
  energizedFeedPorts: number;
  energizedPortIds: Id[];
  tier: LoadRedundancyTier;
  singlePointOfFailureDeviceIds: Id[];
  recommendedRestorationDeviceIds: Id[];
  summary: string;
}

export interface DeviceFaultImpact {
  deviceId: Id;
  deviceLabel: string;
  nodeKind: NodeKind;
  faultMode: SimulatedFaultKind;
  classification: FaultResilienceClassification;
  breachedPermitIds: Id[];
  breachedIssueKeys: string[];
  breachedRedactedCount?: number;
  blackoutLoadIds: Id[];
  degradedLoadIds: Id[];
  rechargedResidualIds: Id[];
  witnesses: Witness[];
  worstWitnessPath: string;
  mitigationRecommendation: string;
}

export interface ResilienceReport {
  siteId: Id;
  status: 'COMPLETE' | 'INCOMPLETE';
  topologyHash: string;
  snapshotRevision: number;
  evaluatedFaultCount: number;
  durationMs: number;
  criticalSpofDeviceIds: Id[];
  spofBlackoutDeviceIds: Id[];
  defenseInDepthDeviceIds: Id[];
  breachedPermitCount: number;
  blackoutLoadIds: Id[];
  worstWitnessPath: string;
  tier2nSummary: string;
  loadSlaStatuses: LoadSlaStatus[];
  deviceImpacts: DeviceFaultImpact[];
  summary: string;
}

// --- Moonshot #3: Ordered Switching Runbook, Shift Handover & E3 Emergency Removal ---

export type RunbookMode = 'ISOLATE' | 'RESTORE' | 'BOTH';

export type RunbookStepCategory =
  | 'ISOLATE_SWITCH'
  | 'AFFIX_LOCK'
  | 'VENT_RESIDUAL'
  | 'VERIFY_ZERO_ENERGY'
  | 'VERIFY_LOCKS_CLEARED'
  | 'CLOSE_BLEED'
  | 'RESTORE_SWITCH';

export interface RunbookStep {
  stepNumber: number;
  phase: 'ISOLATE' | 'RESTORE';
  category: RunbookStepCategory;
  deviceId?: Id;
  meterId?: Id;
  residualId?: Id;
  targetPosition?: 'OPEN' | 'CLOSED';
  actionTitle: string;
  instruction: string;
  oshaReference: string;
  intermediateProofStatus: 'VERIFIED_SAFE' | 'BLOCKED' | 'UNKNOWN';
  proofNote: string;
  witnessPaths: string[];
  requiresLiveDeadLive?: boolean;
}

export interface SwitchingRunbook {
  siteId: Id;
  targetNodeId: Id;
  targetLabel: string;
  mode: RunbookMode;
  status: 'PROVEN' | 'CANNOT_PROVE' | 'UNKNOWN_UNVERIFIED';
  topologyHash: string;
  snapshotRevision: number;
  steps: RunbookStep[];
  isolationSteps: RunbookStep[];
  restorationSteps: RunbookStep[];
  blockingReasons: string[];
  requiredIsolatorIds: Id[];
  requiredBleedIds: Id[];
  requiredMeterIds: Id[];
  summary: string;
}

export interface ShiftHandoverRecord {
  id: Id;
  siteId: Id;
  permitId: Id;
  issueKey: string;
  outgoingAccountId: Id;
  outgoingDisplayName: string;
  incomingAccountId: Id;
  incomingDisplayName: string;
  incomingLockSerial: string;
  deviceIds: Id[];
  handoverNotes: string;
  completedAt: string;
  zeroGapProven: boolean;
}

export interface EmergencyLockRemovalRecord {
  id: Id;
  siteId: Id;
  permitId: Id;
  issueKey: string;
  removedPersonalLockId: Id;
  removedLockSerial: string;
  absentHolderAccountId: Id;
  absentHolderDisplayName: string;
  supervisorAccountId: Id;
  supervisorDisplayName: string;
  witnessName: string;
  verifiedOffSite: boolean;
  contactAttemptLog: string;
  returnToWorkNotificationHold: boolean;
  deviceIds: Id[];
  removedAt: string;
}
