import Resolver from '@forge/resolver';

const resolver = new Resolver();
resolver.define('getBootstrap', async () => ({
  ok: false,
  code: 'INTERNAL_ERROR',
  message: 'Wave 0 scaffold stub — awaiting Wave 1 handler wiring.',
}));

export const resolverHandler = resolver.getDefinitions();

export async function issueContextStatusHandler() {
  return {
    status: {
      type: 'lozenge',
      value: { label: 'LOTO PERMIT', type: 'inprogress' },
    },
  };
}

export async function jqlBackfeedHazardHandler() {
  return { jql: 'zeBackfeedCount > 0 OR zePermitState = "BACKFEED_BLOCKED"' };
}

export async function jqlUnverifiedIsolationHandler() {
  return {
    jql: 'zePermitState in ("DRAFT", "ISOLATION_LOCKED", "UNKNOWN_UNVERIFIED") AND zeZeroEnergyVerified = "false"',
  };
}

export async function jqlSharingLockHandler() {
  return { jql: 'zeSiteId = "__EMPTY__"' };
}

export async function issueUpdatedTriggerHandler() {
  return undefined;
}

export async function computeSafeIsolationAction() {
  return {
    status: 'UNKNOWN_UNVERIFIED',
    isolatorIds: '',
    bleedDeviceIds: '',
    requiredMeterIds: '',
    affectedLoadIds: '',
    optimalityProven: false,
    snapshotRevision: 0,
  };
}

export async function simulateSwitchActionHandler() {
  return {
    decision: 'UNKNOWN',
    blockingPermitCount: 0,
    blockingIssueKeys: '',
    witnessPath: '',
    alternativeDeviceId: '',
    alternativePath: '',
    snapshotRevision: 0,
  };
}

export async function evaluatePermitGateAction() {
  return {
    gateDecision: 'UNKNOWN',
    permitState: 'UNKNOWN_UNVERIFIED',
    lockCount: 0,
    backfeedCount: 0,
    blockingReason: 'Wave 0 stub',
    witnessPath: '',
    auditHash: '',
  };
}

export async function inspectGroupLockboxAction() {
  return { devices: [], summary: 'Wave 0 stub' };
}

export async function optimizeSimopsScheduleAction() {
  return {
    status: 'UNKNOWN',
    initialConflictCount: 0,
    repairedConflictCount: 0,
    optimalMakespanMinutes: 0,
    summary: 'Wave 0 stub',
  };
}

export async function stageIsolationRemediationAction() {
  return { staged: false, reason: 'Wave 0 stub' };
}
