export { resolverHandler } from './handlers/resolver';
export { issueContextStatusHandler } from './handlers/issueContextStatus';
export {
  jqlBackfeedHazardHandler,
  jqlUnverifiedIsolationHandler,
  jqlSharingLockHandler,
} from './handlers/jqlFunctions';
export { issueUpdatedTriggerHandler } from './handlers/issueTrigger';
export {
  computeSafeIsolationAction,
  simulateSwitchActionHandler,
  evaluatePermitGateAction,
  inspectGroupLockboxAction,
  optimizeSimopsScheduleAction,
  stageIsolationRemediationAction,
} from './actions/safetyActions';

// Wave 0 fail-closed stub exports matching app/manifest.yml; full action handlers land in Wave 1B.
export async function analyzeN1ResilienceAction(_payload?: Record<string, unknown>) {
  return {
    status: 'INCOMPLETE',
    criticalSpofDeviceIds: '',
    breachedPermitCount: 0,
    blackoutLoadIds: '',
    worstWitnessPath: '',
    tier2nStatus: 'N-1 resilience action pending Wave 1 implementation.',
    evaluatedFaultCount: 0,
    snapshotRevision: 0,
  };
}

export async function generateSwitchingRunbookAction(_payload?: Record<string, unknown>) {
  return {
    status: 'UNKNOWN_UNVERIFIED',
    stepCount: 0,
    orderedSteps: '',
    isolatorIds: '',
    bleedDeviceIds: '',
    requiredMeterIds: '',
    blockingReason: 'Switching runbook action pending Wave 1 implementation.',
    snapshotRevision: 0,
  };
}
