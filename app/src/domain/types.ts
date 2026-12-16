export type StatusCategoryKey = 'new' | 'indeterminate' | 'done' | 'unknown';

export interface TemplateStep {
  stepId: string;
  title: string;
  /** Calendar day offset from launch anchorDate (e.g. -2 = 2 days before go-live). Null = no due date managed. */
  dueOffsetDays: number | null;
  required: boolean;
  retired?: boolean;
}

export interface Template {
  id: string;
  name: string;
  description: string;
  ownerAccountId: string;
  latestVersion: number;
  isExample?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface TemplateVersion {
  templateId: string;
  version: number;
  summaryOfChange: string;
  steps: TemplateStep[];
  createdAt: string;
  createdBy: string;
}

export interface Launch {
  id: string;
  templateId: string;
  name: string;
  projectId: string;
  projectKey: string;
  issueTypeId: string;
  issueTypeName: string;
  supportsDueDate: boolean;
  /** Date-only YYYY-MM-DD launch anchor (e.g. Go-Live date). */
  anchorDate: string;
  timezone: string;
  ownerAccountId: string;
  createdFromVersion: number;
  isExample?: boolean;
  createdAt: string;
}

export interface RetainedException<T> {
  rejectedUpstream: T;
  keptLocalAtDecision: T;
  decidedAt: string;
  decidedBy: string;
  targetVersion: number;
}

export interface FieldBaseline<T> {
  /** Last acknowledged upstream rendered value for this launch and field. */
  acknowledgedUpstream: T;
  lastUpdatedAt: string;
  retainedException?: RetainedException<T>;
}

export interface StepBinding {
  launchId: string;
  stepId: string;
  issueId: string;
  issueKey: string;
  expectedProjectId: string;
  expectedParentId: string | null;
  /** Monotonic binding revision incremented on every baseline update; prevents older plans from regressing newer acknowledgements. */
  revision: number;
  /** Highest template version acknowledged for this binding. */
  lastAcknowledgedVersion: number;
  summaryBaseline: FieldBaseline<string>;
  dueDateBaseline: FieldBaseline<string | null>;
  dueOffsetRuleAtAck: number | null;
  retiredFromManagement?: boolean;
  createdVersion: number;
}

export interface LiveIssueSnapshot {
  issueId: string;
  issueKey: string;
  projectId: string;
  parentId: string | null;
  summary: string;
  dueDate: string | null;
  statusName: string;
  statusCategory: StatusCategoryKey;
  updated: string;
  hasSubtasks: boolean;
  linkCount: number;
  webUrl?: string;
}

export type ScalarMergeOutcome =
  | 'CONVERGED'
  | 'LOCAL_PRESERVED'
  | 'AUTO_UPGRADE'
  | 'CONFLICT';

export interface FieldDiff<T> {
  field: 'summary' | 'dueDate';
  outcome: ScalarMergeOutcome;
  base: T;
  head: T;
  live: T;
  /** True when live === head but acknowledgedUpstream !== head (baseline needs silent advancement on rollout). */
  needsBaselineAdvancement?: boolean;
  retainedException?: RetainedException<T>;
  reason: string;
}

export type CellDecisionKind =
  | 'CONVERGED'
  | 'LOCAL_PRESERVED'
  | 'AUTO_UPGRADE'
  | 'IN_PROGRESS_REVIEW'
  | 'CONFLICT'
  | 'DONE_PROTECTED'
  | 'CREATE_NEW_STEP'
  | 'RETIRE_STEP'
  | 'MISSING_OR_INACCESSIBLE'
  | 'STRUCTURAL_FREEZE';

export type ConflictResolutionChoice = 'KEEP_LOCAL' | 'APPLY_TEMPLATE' | 'SKIP';

export interface PlannedCell {
  cellId: string;
  launchId: string;
  launchName: string;
  stepId: string;
  stepTitle: string;
  decision: CellDecisionKind;
  issueId: string | null;
  issueKey: string | null;
  webUrl?: string;
  liveStatusName: string | null;
  liveStatusCategory: StatusCategoryKey | null;
  liveFingerprint: string | null;
  expectedBindingRevision: number | null;
  summaryDiff: FieldDiff<string> | null;
  dueDateDiff: FieldDiff<string | null> | null;
  /** True if at least one converged field's acknowledgedUpstream lags head and needs baseline advancement on apply. */
  needsConvergedAdvancement?: boolean;
  proposedSummary: string;
  proposedDueDate: string | null;
  warnings: string[];
  reason: string;
  requiresResolution: boolean;
  resolution?: ConflictResolutionChoice;
}

export interface RolloutPlanSummary {
  totalCells: number;
  createNew: number;
  autoUpgrade: number;
  conflicts: number;
  unresolvedConflicts: number;
  inProgressReview: number;
  doneProtected: number;
  localPreserved: number;
  converged: number;
  retireStep: number;
  blocked: number;
  executableOps: number;
}

export type OperationState =
  | 'PLANNED'
  | 'CLAIMED'
  | 'SENT'
  | 'VERIFIED'
  | 'ACKNOWLEDGED_LOCAL'
  | 'STALE'
  | 'BLOCKED'
  | 'RETRY_WAIT'
  | 'UNKNOWN_OUTCOME'
  | 'SKIPPED';

export interface OperationRecord {
  operationId: string;
  cellId: string;
  launchId: string;
  launchName: string;
  stepId: string;
  stepTitle: string;
  kind:
    | 'CREATE_ISSUE'
    | 'PATCH_ISSUE'
    | 'PATCH_AND_KEEP_LOCAL'
    | 'ACKNOWLEDGE_LOCAL'
    | 'ADVANCE_CONVERGED'
    | 'RETIRE_MANAGEMENT'
    | 'BLOCKED_CELL'
    | 'NOOP';
  state: OperationState;
  issueId: string | null;
  issueKey: string | null;
  webUrl?: string;
  expectedFingerprint: string | null;
  expectedBindingRevision: number | null;
  patchFields?: {
    summary?: string;
    duedate?: string | null;
  };
  /** Fields to record as KEEP_LOCAL retained exceptions (when resolving conflicts). */
  keepLocalFields?: Array<'summary' | 'dueDate'>;
  beforeSnapshot?: {
    summary?: string;
    dueDate?: string | null;
    statusName?: string;
  };
  afterSnapshot?: {
    summary?: string;
    dueDate?: string | null;
    statusName?: string;
  };
  attempts: number;
  message: string;
  updatedAt: string;
}

export interface CreationReservation {
  launchId: string;
  stepId: string;
  creationId: string;
  state: 'RESERVED' | 'CREATED' | 'AMBIGUOUS';
  issueId?: string;
  issueKey?: string;
  updatedAt: string;
}

export interface RolloutPlan {
  planId: string;
  templateId: string;
  templateName: string;
  targetVersion: number;
  actorAccountId: string;
  createdAt: string;
  updatedAt: string;
  status: 'PREVIEW' | 'APPLYING' | 'COMPLETED' | 'COMPLETED_WITH_ISSUES';
  receiptId?: string;
  cells: PlannedCell[];
  summary: RolloutPlanSummary;
  operations: OperationRecord[];
}

export interface AuditReceipt {
  receiptId: string;
  planId: string;
  templateId: string;
  templateName: string;
  targetVersion: number;
  actorAccountId: string;
  appliedAt: string;
  counts: {
    verified: number;
    acknowledgedLocal: number;
    stale: number;
    blocked: number;
    unknownOutcome: number;
    skipped: number;
  };
  operations: OperationRecord[];
}

export interface HypotheticalStepChange {
  /** Existing stepId to modify, or omit / pass new title to simulate adding a step. */
  stepId?: string;
  title?: string;
  dueOffsetDays?: number | null;
  isNewStep?: boolean;
}

export interface CounterfactualLaunchImpact {
  launchId: string;
  launchName: string;
  anchorDate: string;
  decision: CellDecisionKind;
  issueKey: string | null;
  liveStatusName: string | null;
  inspectedField: 'summary' | 'dueDate' | 'newStep';
  baseValue: string | null;
  liveValue: string | null;
  proposedValue: string | null;
  reason: string;
  warnings: string[];
}

export interface CounterfactualResult {
  templateId: string;
  templateName: string;
  currentVersion: number;
  proposalDescription: string;
  impacts: CounterfactualLaunchImpact[];
  summary: {
    safeAutoUpgrades: number;
    newTasksToCreate: number;
    conflicts: number;
    inProgressReview: number;
    doneProtected: number;
    localPreservedOrConverged: number;
    blockedOrMissing: number;
  };
}
