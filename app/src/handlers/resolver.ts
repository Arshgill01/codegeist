import Resolver from '@forge/resolver';
import { createSafetyActionHandlers } from '../actions/safetyActions';
import type { LiveDeadLiveCheck, NormalPhase, RunbookMode } from '../domain/zeroenergy/types';
import { isForgeAuthChallenge, JiraRateLimitError } from '../jira/jiraAdapter';
import { defaultSafetyCommandService, SafetyCommandService } from '../services/safetyCommandService';
import { SafetyStoreError } from '../storage/safetyStore';
import {
  LIFECYCLE_RESOLVER_METHODS,
  MOONSHOT_RESOLVER_METHODS,
  RESOLVER_METHODS,
  type AcknowledgeEmergencyRemovalRequest,
  type AnalyzeN1ResilienceRequest,
  type BindJiraIssueRequest,
  type CleanupSiteRequest,
  type ComputeMinCutRequest,
  type EmergencyRemoveLockRequest,
  type ExportTopologyRequest,
  type GenerateSwitchingRunbookRequest,
  type GetReplayFrameRequest,
  type GetSiteHeadStatusRequest,
  type InspectAuditForensicsRequest,
  type OperateUnlockedDeviceRequest,
  type OptimizeSimopsRequest,
  type PerformShiftHandoverRequest,
  type PersonalLockMutationRequest,
  type ReadOnlyMcpToolKey,
  type RecordMeterEvidenceRequest,
  type ReleaseEquipmentLockRequest,
  type ResolveDraftRequest,
  type ResolverErrorPayload,
  type ResolverResponse,
  type ReverifyPermitsForTopologyRequest,
  type SaveNodeLayoutRequest,
  type SeedPresetRequest,
  type SimulateSwitchRequest,
  type TestMcpToolResponse,
  type ToggleBleedValveRequest,
  type TransitionPermitRequest,
  type UnbindJiraIssueRequest,
  type UpdateTopologyRequest,
} from './resolverContract';

export const NEEDS_AUTHENTICATION_ERR = 'NEEDS_AUTHENTICATION_ERR';

const VALID_RUNBOOK_MODES = new Set<RunbookMode>(['ISOLATE', 'RESTORE', 'BOTH']);

const VALID_NORMAL_PHASES = new Set<NormalPhase>([
  'DRAFT',
  'ISOLATION_LOCKED',
  'ZERO_ENERGY_VERIFIED',
  'WORK_ACTIVE',
  'CLEARANCE_REQUESTED',
  'RESTORED',
]);

export class ResolverValidationError extends Error {
  readonly code = 'VALIDATION_ERROR' as const;
  readonly details?: Record<string, unknown>;

  constructor(message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = 'ResolverValidationError';
    this.details = details;
  }
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Detects Forge OAuth user-consent challenges so handlers ALWAYS rethrow them
 * instead of swallowing them into JSON error payloads.
 */
export function isAuthChallengeError(err: unknown, depth = 0): boolean {
  if (!err || depth > 3) return false;
  if (isForgeAuthChallenge(err)) return true;

  if (typeof err === 'object') {
    const record = err as Record<string, unknown>;
    if (
      record.name === NEEDS_AUTHENTICATION_ERR ||
      record.code === NEEDS_AUTHENTICATION_ERR ||
      record.errorCode === NEEDS_AUTHENTICATION_ERR
    ) {
      return true;
    }
    if (record.cause && isAuthChallengeError(record.cause, depth + 1)) {
      return true;
    }
  }
  return false;
}

function extractDetails(err: Record<string, unknown>): Record<string, unknown> | undefined {
  if (isPlainRecord(err.details)) {
    return err.details;
  }
  if (Array.isArray(err.reasons)) {
    return { reasons: err.reasons };
  }
  return undefined;
}

export function mapResolverError(err: unknown): ResolverErrorPayload {
  if (isAuthChallengeError(err)) {
    throw err;
  }

  if (err instanceof SafetyStoreError) {
    switch (err.code) {
      case 'STALE_SNAPSHOT':
        return { ok: false, code: 'STALE_SNAPSHOT', message: err.message };
      case 'NOT_FOUND':
        return { ok: false, code: 'NOT_FOUND', message: err.message };
      case 'IDEMPOTENCY_CONFLICT':
        return {
          ok: false,
          code: 'VALIDATION_ERROR',
          message: err.message,
          details: { storeCode: 'IDEMPOTENCY_CONFLICT' },
        };
      case 'SIZE_LIMIT':
        return {
          ok: false,
          code: 'VALIDATION_ERROR',
          message: err.message,
          details: { storeCode: 'SIZE_LIMIT' },
        };
      case 'CORRUPT_STORE':
        return {
          ok: false,
          code: 'INTERNAL_ERROR',
          message: err.message,
          details: { storeCode: 'CORRUPT_STORE' },
        };
    }
  }

  if (err instanceof JiraRateLimitError) {
    return {
      ok: false,
      code: 'RATE_LIMITED',
      message: err.message,
      retryAfterSeconds: err.retryAfterSeconds,
    };
  }

  if (err instanceof ResolverValidationError) {
    return {
      ok: false,
      code: 'VALIDATION_ERROR',
      message: err.message,
      ...(err.details ? { details: err.details } : {}),
    };
  }

  if (isPlainRecord(err) || err instanceof Error) {
    const rec = err as unknown as Record<string, unknown>;
    const message =
      err instanceof Error
        ? err.message
        : typeof rec.message === 'string'
          ? rec.message
          : 'Unexpected ZeroEnergy resolver error.';
    const details = extractDetails(rec);
    const code = typeof rec.code === 'string' ? rec.code : undefined;
    const name = typeof rec.name === 'string' ? rec.name : undefined;
    const status = typeof rec.status === 'number' ? rec.status : undefined;

    if (code === 'STALE_SNAPSHOT') {
      return { ok: false, code: 'STALE_SNAPSHOT', message, ...(details ? { details } : {}) };
    }
    if (code === 'IDEMPOTENCY_CONFLICT') {
      return {
        ok: false,
        code: 'VALIDATION_ERROR',
        message,
        details: { ...(details ?? {}), storeCode: 'IDEMPOTENCY_CONFLICT' },
      };
    }
    if (code === 'GUARD_BLOCKED' || name === 'GuardBlockedError' || name === 'SafetyGuardError') {
      return { ok: false, code: 'GUARD_BLOCKED', message, ...(details ? { details } : {}) };
    }
    if (code === 'EVIDENCE_IMPLAUSIBLE') {
      return { ok: false, code: 'EVIDENCE_IMPLAUSIBLE', message, ...(details ? { details } : {}) };
    }
    if (
      code === 'VALIDATION_ERROR' ||
      name === 'ValidationError' ||
      name === 'SafetyValidationError' ||
      status === 400
    ) {
      return { ok: false, code: 'VALIDATION_ERROR', message, ...(details ? { details } : {}) };
    }
    if (code === 'FORBIDDEN' || name === 'ForbiddenError' || status === 403) {
      return { ok: false, code: 'FORBIDDEN', message, ...(details ? { details } : {}) };
    }
    if (code === 'NOT_FOUND' || name === 'NotFoundError' || status === 404) {
      return { ok: false, code: 'NOT_FOUND', message, ...(details ? { details } : {}) };
    }
    if (code === 'RATE_LIMITED' || status === 429) {
      const retryAfterSeconds =
        typeof rec.retryAfterSeconds === 'number' && Number.isFinite(rec.retryAfterSeconds)
          ? rec.retryAfterSeconds
          : 5;
      return {
        ok: false,
        code: 'RATE_LIMITED',
        message,
        retryAfterSeconds,
        ...(details ? { details } : {}),
      };
    }

    return { ok: false, code: 'INTERNAL_ERROR', message, ...(details ? { details } : {}) };
  }

  return {
    ok: false,
    code: 'INTERNAL_ERROR',
    message: typeof err === 'string' ? err : 'Unexpected ZeroEnergy resolver error.',
  };
}

function requirePayloadObject(payload: unknown): Record<string, unknown> {
  if (!isPlainRecord(payload)) {
    throw new ResolverValidationError('Request payload must be a JSON object.');
  }
  return payload;
}

function requireNonEmptyString(obj: Record<string, unknown>, field: string): string {
  const val = obj[field];
  if (typeof val !== 'string' || val.trim().length === 0) {
    throw new ResolverValidationError(`Missing or invalid required string field: ${field}`);
  }
  return val.trim();
}

function optionalNonEmptyString(val: unknown): string | undefined {
  return typeof val === 'string' && val.trim().length > 0 ? val.trim() : undefined;
}

async function executeResolver<T>(fn: () => Promise<T>): Promise<ResolverResponse<T>> {
  try {
    const data = await fn();
    return { ok: true, data };
  } catch (err) {
    if (isAuthChallengeError(err)) {
      throw err;
    }
    return mapResolverError(err);
  }
}

export function createResolverDefinitions(service: SafetyCommandService = defaultSafetyCommandService) {
  const resolver = new Resolver();

  resolver.define(RESOLVER_METHODS.getBootstrap, async ({ payload, context }) =>
    executeResolver(async () => {
      const raw = isPlainRecord(payload) ? payload : {};
      const ext = (
        context as { extension?: { project?: { key?: unknown }; issue?: { key?: unknown } } } | undefined
      )?.extension;
      return service.getBootstrap({
        projectKey: optionalNonEmptyString(raw.projectKey) ?? optionalNonEmptyString(ext?.project?.key),
        issueKey: optionalNonEmptyString(raw.issueKey) ?? optionalNonEmptyString(ext?.issue?.key),
        siteId: optionalNonEmptyString(raw.siteId),
        ...(typeof raw.includeProjects === 'boolean' ? { includeProjects: raw.includeProjects } : {}),
      });
    }),
  );

  resolver.define(RESOLVER_METHODS.getSiteState, async ({ payload }) =>
    executeResolver(async () => {
      const obj = requirePayloadObject(payload);
      const siteId = requireNonEmptyString(obj, 'siteId');
      return service.getSiteState({ siteId, includeOutbox: obj.includeOutbox === true });
    }),
  );

  resolver.define(RESOLVER_METHODS.seedPresetSite, async ({ payload }) =>
    executeResolver(async () => {
      const obj = requirePayloadObject(payload);
      const presetId = obj.presetId;
      if (presetId !== 'hall-4' && presetId !== 'process-200' && presetId !== 'microgrid-500') {
        throw new ResolverValidationError(
          'presetId must be "hall-4", "process-200", or "microgrid-500".',
        );
      }
      const req: SeedPresetRequest = {
        presetId,
        projectKey: requireNonEmptyString(obj, 'projectKey'),
        issueTypeId: optionalNonEmptyString(obj.issueTypeId),
        ...(typeof obj.autoWireWorkflowGate === 'boolean'
          ? { autoWireWorkflowGate: obj.autoWireWorkflowGate }
          : {}),
      };
      return service.seedPresetSite(req);
    }),
  );

  resolver.define(RESOLVER_METHODS.cleanupExampleSite, async ({ payload }) =>
    executeResolver(async () => {
      const obj = requirePayloadObject(payload);
      const req: CleanupSiteRequest = {
        siteId: requireNonEmptyString(obj, 'siteId'),
      };
      return service.cleanupExampleSite(req);
    }),
  );

  resolver.define(RESOLVER_METHODS.searchJiraIssues, async ({ payload }) =>
    executeResolver(async () => {
      const obj = requirePayloadObject(payload);
      if (typeof obj.query !== 'string') {
        throw new ResolverValidationError('query must be a string.');
      }
      return service.searchJiraIssues({
        query: obj.query,
        projectKey: optionalNonEmptyString(obj.projectKey),
      });
    }),
  );

  resolver.define(RESOLVER_METHODS.bindJiraIssue, async ({ payload }) =>
    executeResolver(async () => {
      const obj = requirePayloadObject(payload);
      if (!Array.isArray(obj.hazards)) {
        throw new ResolverValidationError('hazards must be an array.');
      }
      if (typeof obj.proposedStartMinute !== 'number' || !Number.isFinite(obj.proposedStartMinute)) {
        throw new ResolverValidationError('proposedStartMinute must be a finite number.');
      }
      if (
        typeof obj.durationMinutes !== 'number' ||
        !Number.isFinite(obj.durationMinutes) ||
        obj.durationMinutes <= 0
      ) {
        throw new ResolverValidationError('durationMinutes must be a positive finite number.');
      }
      const req: BindJiraIssueRequest = {
        siteId: requireNonEmptyString(obj, 'siteId'),
        issueKey: requireNonEmptyString(obj, 'issueKey'),
        targetNodeId: requireNonEmptyString(obj, 'targetNodeId'),
        hazards: obj.hazards as BindJiraIssueRequest['hazards'],
        proposedStartMinute: obj.proposedStartMinute,
        durationMinutes: obj.durationMinutes,
      };
      return service.bindJiraIssue(req);
    }),
  );

  resolver.define(RESOLVER_METHODS.unbindJiraIssue, async ({ payload }) =>
    executeResolver(async () => {
      const obj = requirePayloadObject(payload);
      const req: UnbindJiraIssueRequest = {
        siteId: requireNonEmptyString(obj, 'siteId'),
        permitId: requireNonEmptyString(obj, 'permitId'),
      };
      return service.unbindJiraIssue(req);
    }),
  );

  resolver.define(RESOLVER_METHODS.computeMinCut, async ({ payload }) =>
    executeResolver(async () => {
      const obj = requirePayloadObject(payload);
      if (obj.minBarriers !== undefined && obj.minBarriers !== 1 && obj.minBarriers !== 2) {
        throw new ResolverValidationError('minBarriers must be 1 or 2.');
      }
      const req: ComputeMinCutRequest = {
        siteId: requireNonEmptyString(obj, 'siteId'),
        equipmentId: requireNonEmptyString(obj, 'equipmentId'),
        ...(obj.minBarriers === 2 ? { minBarriers: 2 as const } : {}),
      };
      return service.computeMinCut(req);
    }),
  );

  resolver.define(RESOLVER_METHODS.simulateSwitch, async ({ payload }) =>
    executeResolver(async () => {
      const obj = requirePayloadObject(payload);
      if (!Array.isArray(obj.actions) || obj.actions.length === 0) {
        throw new ResolverValidationError('actions must be a non-empty array.');
      }
      const req: SimulateSwitchRequest = {
        siteId: requireNonEmptyString(obj, 'siteId'),
        actions: obj.actions as SimulateSwitchRequest['actions'],
        serviceGoal: obj.serviceGoal as SimulateSwitchRequest['serviceGoal'],
      };
      return service.simulateSwitch(req);
    }),
  );

  resolver.define(RESOLVER_METHODS.affixPersonalLock, async ({ payload }) =>
    executeResolver(async () => {
      const obj = requirePayloadObject(payload);
      const req: PersonalLockMutationRequest = {
        siteId: requireNonEmptyString(obj, 'siteId'),
        permitId: requireNonEmptyString(obj, 'permitId'),
        deviceIds: Array.isArray(obj.deviceIds) ? (obj.deviceIds as string[]) : undefined,
        expectedStamp: requireNonEmptyString(obj, 'expectedStamp'),
        commandId: requireNonEmptyString(obj, 'commandId'),
      };
      return service.affixPersonalLock(req);
    }),
  );

  resolver.define(RESOLVER_METHODS.releasePersonalLock, async ({ payload }) =>
    executeResolver(async () => {
      const obj = requirePayloadObject(payload);
      const req: PersonalLockMutationRequest = {
        siteId: requireNonEmptyString(obj, 'siteId'),
        permitId: requireNonEmptyString(obj, 'permitId'),
        deviceIds: Array.isArray(obj.deviceIds) ? (obj.deviceIds as string[]) : undefined,
        expectedStamp: requireNonEmptyString(obj, 'expectedStamp'),
        commandId: requireNonEmptyString(obj, 'commandId'),
      };
      return service.releasePersonalLock(req);
    }),
  );

  resolver.define(RESOLVER_METHODS.toggleBleedValve, async ({ payload }) =>
    executeResolver(async () => {
      const obj = requirePayloadObject(payload);
      const desiredPosition = obj.desiredPosition;
      if (desiredPosition !== 'OPEN' && desiredPosition !== 'CLOSED') {
        throw new ResolverValidationError('desiredPosition must be "OPEN" or "CLOSED".');
      }
      const req: ToggleBleedValveRequest = {
        siteId: requireNonEmptyString(obj, 'siteId'),
        deviceId: requireNonEmptyString(obj, 'deviceId'),
        desiredPosition,
        expectedStamp: requireNonEmptyString(obj, 'expectedStamp'),
        commandId: requireNonEmptyString(obj, 'commandId'),
      };
      return service.toggleBleedValve(req);
    }),
  );

  resolver.define(RESOLVER_METHODS.recordMeterEvidence, async ({ payload }) =>
    executeResolver(async () => {
      const obj = requirePayloadObject(payload);
      if (typeof obj.reading !== 'string' || obj.reading.trim().length === 0) {
        throw new ResolverValidationError('reading must be a canonical decimal string.');
      }
      const req: RecordMeterEvidenceRequest = {
        siteId: requireNonEmptyString(obj, 'siteId'),
        permitId: requireNonEmptyString(obj, 'permitId'),
        meterId: requireNonEmptyString(obj, 'meterId'),
        reading: obj.reading,
        instrumentId: requireNonEmptyString(obj, 'instrumentId'),
        ...(isPlainRecord(obj.liveDeadLiveCheck)
          ? { liveDeadLiveCheck: obj.liveDeadLiveCheck as unknown as LiveDeadLiveCheck }
          : {}),
        expectedStamp: requireNonEmptyString(obj, 'expectedStamp'),
        commandId: requireNonEmptyString(obj, 'commandId'),
      };
      return service.recordMeterEvidence(req);
    }),
  );

  resolver.define(RESOLVER_METHODS.transitionPermitPhase, async ({ payload }) =>
    executeResolver(async () => {
      const obj = requirePayloadObject(payload);
      const targetPhase = obj.targetPhase as NormalPhase;
      if (typeof targetPhase !== 'string' || !VALID_NORMAL_PHASES.has(targetPhase)) {
        throw new ResolverValidationError('targetPhase is not a valid NormalPhase.');
      }
      const req: TransitionPermitRequest = {
        siteId: requireNonEmptyString(obj, 'siteId'),
        permitId: requireNonEmptyString(obj, 'permitId'),
        targetPhase,
        expectedStamp: requireNonEmptyString(obj, 'expectedStamp'),
        commandId: requireNonEmptyString(obj, 'commandId'),
      };
      return service.transitionPermitPhase(req);
    }),
  );

  resolver.define(RESOLVER_METHODS.optimizeSimops, async ({ payload }) =>
    executeResolver(async () => {
      const obj = requirePayloadObject(payload);
      if (typeof obj.commit !== 'boolean') {
        throw new ResolverValidationError('commit must be a boolean.');
      }
      const req: OptimizeSimopsRequest = {
        siteId: requireNonEmptyString(obj, 'siteId'),
        commit: obj.commit,
        expectedStamp: optionalNonEmptyString(obj.expectedStamp),
        commandId: optionalNonEmptyString(obj.commandId),
      };
      return service.optimizeSimops(req);
    }),
  );

  resolver.define(RESOLVER_METHODS.updateTopology, async ({ payload }) =>
    executeResolver(async () => {
      const obj = requirePayloadObject(payload);
      const req: UpdateTopologyRequest = {
        siteId: optionalNonEmptyString(obj.siteId),
        projectKey: optionalNonEmptyString(obj.projectKey),
        topology: obj.topology as UpdateTopologyRequest['topology'],
        csvText: typeof obj.csvText === 'string' ? obj.csvText : undefined,
        jsonText: typeof obj.jsonText === 'string' ? obj.jsonText : undefined,
        markVerified: typeof obj.markVerified === 'boolean' ? obj.markVerified : undefined,
        faultInjection: obj.faultInjection as UpdateTopologyRequest['faultInjection'],
        expectedStamp: optionalNonEmptyString(obj.expectedStamp),
        commandId: requireNonEmptyString(obj, 'commandId'),
      };
      return service.updateTopology(req);
    }),
  );

  resolver.define(RESOLVER_METHODS.exportTopology, async ({ payload }) =>
    executeResolver(async () => {
      const obj = requirePayloadObject(payload);
      const format = obj.format;
      if (format !== 'json' && format !== 'csv') {
        throw new ResolverValidationError('format must be "json" or "csv".');
      }
      const req: ExportTopologyRequest = {
        siteId: requireNonEmptyString(obj, 'siteId'),
        format,
      };
      return service.exportTopology(req);
    }),
  );

  resolver.define(RESOLVER_METHODS.getAuditLedger, async ({ payload }) =>
    executeResolver(async () => {
      const obj = requirePayloadObject(payload);
      return service.getAuditLedger({ siteId: requireNonEmptyString(obj, 'siteId') });
    }),
  );

  resolver.define(RESOLVER_METHODS.dismissOrApplyDraft, async ({ payload }) =>
    executeResolver(async () => {
      const obj = requirePayloadObject(payload);
      const action = obj.action;
      if (action !== 'APPLY' && action !== 'DISMISS') {
        throw new ResolverValidationError('action must be "APPLY" or "DISMISS".');
      }
      const confirmedActionCount = obj.confirmedActionCount ?? undefined;
      if (
        confirmedActionCount !== undefined &&
        (typeof confirmedActionCount !== 'number' || !Number.isSafeInteger(confirmedActionCount) || confirmedActionCount < 1)
      ) {
        throw new ResolverValidationError('confirmedActionCount must be a positive safe integer.');
      }
      const req: ResolveDraftRequest = {
        siteId: requireNonEmptyString(obj, 'siteId'),
        draftId: requireNonEmptyString(obj, 'draftId'),
        action,
        expectedStamp: requireNonEmptyString(obj, 'expectedStamp'),
        commandId: requireNonEmptyString(obj, 'commandId'),
        ...(confirmedActionCount !== undefined ? { confirmedActionCount } : {}),
      };
      return service.dismissOrApplyDraft(req);
    }),
  );

  // --- Wave 1B Moonshot Resolver Methods ---

  resolver.define(MOONSHOT_RESOLVER_METHODS.getSiteHeadStatus, async ({ payload }) =>
    executeResolver(async () => {
      const obj = requirePayloadObject(payload);
      const req: GetSiteHeadStatusRequest = {
        siteId: requireNonEmptyString(obj, 'siteId'),
      };
      return service.getSiteHeadStatus(req);
    }),
  );

  resolver.define(MOONSHOT_RESOLVER_METHODS.getReplayFrame, async ({ payload }) =>
    executeResolver(async () => {
      const obj = requirePayloadObject(payload);
      if (
        typeof obj.sequence !== 'number' ||
        !Number.isSafeInteger(obj.sequence) ||
        obj.sequence < 1
      ) {
        throw new ResolverValidationError('sequence must be a positive safe integer.');
      }
      const req: GetReplayFrameRequest = {
        siteId: requireNonEmptyString(obj, 'siteId'),
        sequence: obj.sequence,
      };
      return service.getReplayFrame(req);
    }),
  );

  resolver.define(MOONSHOT_RESOLVER_METHODS.analyzeN1Resilience, async ({ payload }) =>
    executeResolver(async () => {
      const obj = requirePayloadObject(payload);
      const req: AnalyzeN1ResilienceRequest = {
        siteId: requireNonEmptyString(obj, 'siteId'),
        includeDeviceIds: Array.isArray(obj.includeDeviceIds)
          ? (obj.includeDeviceIds.filter((v): v is string => typeof v === 'string'))
          : undefined,
      };
      return service.analyzeN1Resilience(req);
    }),
  );

  resolver.define(MOONSHOT_RESOLVER_METHODS.generateSwitchingRunbook, async ({ payload }) =>
    executeResolver(async () => {
      const obj = requirePayloadObject(payload);
      let mode: RunbookMode | undefined;
      if (obj.mode !== undefined) {
        if (typeof obj.mode !== 'string' || !VALID_RUNBOOK_MODES.has(obj.mode as RunbookMode)) {
          throw new ResolverValidationError('mode must be "ISOLATE", "RESTORE", or "BOTH".');
        }
        mode = obj.mode as RunbookMode;
      }
      const req: GenerateSwitchingRunbookRequest = {
        siteId: requireNonEmptyString(obj, 'siteId'),
        targetNodeId: requireNonEmptyString(obj, 'targetNodeId'),
        mode,
        permitId: optionalNonEmptyString(obj.permitId),
      };
      return service.generateSwitchingRunbook(req);
    }),
  );

  resolver.define(MOONSHOT_RESOLVER_METHODS.operateUnlockedDevice, async ({ payload }) =>
    executeResolver(async () => {
      const obj = requirePayloadObject(payload);
      const desiredPosition = obj.desiredPosition;
      if (desiredPosition !== 'OPEN' && desiredPosition !== 'CLOSED') {
        throw new ResolverValidationError('desiredPosition must be "OPEN" or "CLOSED".');
      }
      const req: OperateUnlockedDeviceRequest = {
        siteId: requireNonEmptyString(obj, 'siteId'),
        deviceId: requireNonEmptyString(obj, 'deviceId'),
        desiredPosition,
        expectedStamp: requireNonEmptyString(obj, 'expectedStamp'),
        commandId: requireNonEmptyString(obj, 'commandId'),
      };
      return service.operateUnlockedDevice(req);
    }),
  );

  resolver.define(MOONSHOT_RESOLVER_METHODS.saveNodeLayout, async ({ payload }) =>
    executeResolver(async () => {
      const obj = requirePayloadObject(payload);
      if (!isPlainRecord(obj.nodeLayouts)) {
        throw new ResolverValidationError('nodeLayouts must be an object map of nodeId -> { x, y }.');
      }
      if (obj.zoneBounds !== undefined && !isPlainRecord(obj.zoneBounds)) {
        throw new ResolverValidationError('zoneBounds must be an object map when provided.');
      }
      const req: SaveNodeLayoutRequest = {
        siteId: requireNonEmptyString(obj, 'siteId'),
        nodeLayouts: obj.nodeLayouts as SaveNodeLayoutRequest['nodeLayouts'],
        zoneBounds: obj.zoneBounds as SaveNodeLayoutRequest['zoneBounds'],
        expectedStamp: requireNonEmptyString(obj, 'expectedStamp'),
        commandId: requireNonEmptyString(obj, 'commandId'),
      };
      return service.saveNodeLayout(req);
    }),
  );

  resolver.define(MOONSHOT_RESOLVER_METHODS.reverifyPermitsForTopology, async ({ payload }) =>
    executeResolver(async () => {
      const obj = requirePayloadObject(payload);
      const req: ReverifyPermitsForTopologyRequest = {
        siteId: requireNonEmptyString(obj, 'siteId'),
        permitIds: Array.isArray(obj.permitIds)
          ? obj.permitIds.filter((v): v is string => typeof v === 'string')
          : undefined,
        rationale: optionalNonEmptyString(obj.rationale),
        expectedStamp: requireNonEmptyString(obj, 'expectedStamp'),
        commandId: requireNonEmptyString(obj, 'commandId'),
      };
      return service.reverifyPermitsForTopology(req);
    }),
  );

  resolver.define(MOONSHOT_RESOLVER_METHODS.performShiftHandover, async ({ payload }) =>
    executeResolver(async () => {
      const obj = requirePayloadObject(payload);
      const req: PerformShiftHandoverRequest = {
        siteId: requireNonEmptyString(obj, 'siteId'),
        permitId: requireNonEmptyString(obj, 'permitId'),
        incomingAccountId: requireNonEmptyString(obj, 'incomingAccountId'),
        incomingDisplayName: requireNonEmptyString(obj, 'incomingDisplayName'),
        incomingLockSerial: optionalNonEmptyString(obj.incomingLockSerial),
        handoverNotes: typeof obj.handoverNotes === 'string' ? obj.handoverNotes.trim() : '',
        deviceIds: Array.isArray(obj.deviceIds)
          ? obj.deviceIds.filter((v): v is string => typeof v === 'string')
          : undefined,
        expectedStamp: requireNonEmptyString(obj, 'expectedStamp'),
        commandId: requireNonEmptyString(obj, 'commandId'),
      };
      return service.performShiftHandover(req);
    }),
  );

  resolver.define(MOONSHOT_RESOLVER_METHODS.emergencyRemoveLock, async ({ payload }) =>
    executeResolver(async () => {
      const obj = requirePayloadObject(payload);
      if (typeof obj.verifiedOffSite !== 'boolean') {
        throw new ResolverValidationError('verifiedOffSite must be a boolean.');
      }
      if (typeof obj.returnToWorkNotificationHold !== 'boolean') {
        throw new ResolverValidationError('returnToWorkNotificationHold must be a boolean.');
      }
      if (typeof obj.contactAttemptLog !== 'string') {
        throw new ResolverValidationError('contactAttemptLog must be a string.');
      }
      if (typeof obj.witnessName !== 'string') {
        throw new ResolverValidationError('witnessName must be a string.');
      }
      const req: EmergencyRemoveLockRequest = {
        siteId: requireNonEmptyString(obj, 'siteId'),
        permitId: requireNonEmptyString(obj, 'permitId'),
        personalLockId: requireNonEmptyString(obj, 'personalLockId'),
        verifiedOffSite: obj.verifiedOffSite,
        contactAttemptLog: obj.contactAttemptLog,
        returnToWorkNotificationHold: obj.returnToWorkNotificationHold,
        witnessName: obj.witnessName,
        expectedStamp: requireNonEmptyString(obj, 'expectedStamp'),
        commandId: requireNonEmptyString(obj, 'commandId'),
      };
      return service.emergencyRemoveLock(req);
    }),
  );

  resolver.define(LIFECYCLE_RESOLVER_METHODS.releaseEquipmentLock, async ({ payload }) =>
    executeResolver(async () => {
      const obj = requirePayloadObject(payload);
      const req: ReleaseEquipmentLockRequest = {
        siteId: requireNonEmptyString(obj, 'siteId'),
        deviceId: requireNonEmptyString(obj, 'deviceId'),
        expectedStamp: requireNonEmptyString(obj, 'expectedStamp'),
        commandId: requireNonEmptyString(obj, 'commandId'),
      };
      return service.releaseEquipmentLock(req);
    }),
  );

  resolver.define(LIFECYCLE_RESOLVER_METHODS.acknowledgeEmergencyRemoval, async ({ payload }) =>
    executeResolver(async () => {
      const obj = requirePayloadObject(payload);
      const req: AcknowledgeEmergencyRemovalRequest = {
        siteId: requireNonEmptyString(obj, 'siteId'),
        removalId: requireNonEmptyString(obj, 'removalId'),
        expectedStamp: requireNonEmptyString(obj, 'expectedStamp'),
        commandId: requireNonEmptyString(obj, 'commandId'),
      };
      return service.acknowledgeEmergencyRemoval(req);
    }),
  );

  resolver.define(LIFECYCLE_RESOLVER_METHODS.reconcilePendingOutbox, async ({ payload }) =>
    executeResolver(async () => {
      const obj = requirePayloadObject(payload);
      return service.reconcilePendingOutbox({ siteId: requireNonEmptyString(obj, 'siteId') });
    }),
  );

  resolver.define(LIFECYCLE_RESOLVER_METHODS.inspectAuditForensics, async ({ payload }) =>
    executeResolver(async () => {
      const obj = isPlainRecord(payload) ? payload : {};
      if (obj.maxEvents !== undefined && (typeof obj.maxEvents !== 'number' || !Number.isFinite(obj.maxEvents))) {
        throw new ResolverValidationError('maxEvents must be a finite number.');
      }
      const req: InspectAuditForensicsRequest = {
        siteId: optionalNonEmptyString(obj.siteId),
        issueKey: optionalNonEmptyString(obj.issueKey)?.toUpperCase(),
        ...(typeof obj.maxEvents === 'number' ? { maxEvents: obj.maxEvents } : {}),
      };
      return service.inspectAuditForensics(req);
    }),
  );

  resolver.define(LIFECYCLE_RESOLVER_METHODS.listCompatibleProjects, async () =>
    executeResolver(async () => service.listCompatibleProjects()),
  );

  resolver.define(LIFECYCLE_RESOLVER_METHODS.testMcpTool, async ({ payload }) =>
    executeResolver(async (): Promise<TestMcpToolResponse> => {
      const obj = requirePayloadObject(payload);
      const toolKey = requireNonEmptyString(obj, 'toolKey');
      const inputs = obj.inputs === undefined ? {} : requirePayloadObject(obj.inputs);
      const actions = createSafetyActionHandlers(service);
      const readOnlyDispatch: Record<ReadOnlyMcpToolKey, (input: Record<string, unknown>) => Promise<unknown>> = {
        'list-sites': (p) => actions.listSitesAction(p),
        'compute-safe-isolation': (p) => actions.computeSafeIsolationAction(p),
        'simulate-switch-action': (p) => actions.simulateSwitchActionHandler(p),
        'evaluate-permit-gate': (p) => actions.evaluatePermitGateAction(p),
        'inspect-group-lockbox': (p) => actions.inspectGroupLockboxAction(p),
        'optimize-simops-schedule': (p) => actions.optimizeSimopsScheduleAction(p),
        'analyze-n1-resilience': (p) => actions.analyzeN1ResilienceAction(p),
        'generate-switching-runbook': (p) => actions.generateSwitchingRunbookAction(p),
        'inspect-audit-forensics': (p) => actions.inspectAuditForensicsAction(p),
        'audit-proposed-mop-sequence': (p) => actions.auditProposedMopSequenceAction(p),
      };
      if (!Object.prototype.hasOwnProperty.call(readOnlyDispatch, toolKey)) {
        throw new ResolverValidationError(
          `Unsupported or non-read-only MCP toolKey "${toolKey}". Only the 10 read-only GET MCP tools may be tested via testMcpTool.`,
        );
      }
      const typedKey = toolKey as ReadOnlyMcpToolKey;
      const startMs = Date.now();
      const output = (await readOnlyDispatch[typedKey](inputs)) as Record<string, unknown>;
      return {
        toolKey: typedKey,
        actionVerb: 'GET',
        durationMs: Date.now() - startMs,
        output,
      };
    }),
  );

  return resolver.getDefinitions();
}

export const resolverHandler = createResolverDefinitions();
