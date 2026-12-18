import type { DeviceLockSummary, SimulationResult } from '../domain/zeroenergy/types';
import type { JiraIssueLiveStatus } from '../handlers/resolverContract';

export const REDACTED_ISSUE_LABEL = '[Restricted Permit]';
export const REDACTED_WORKER_LABEL = 'Authorized Worker (Restricted)';

export function redactSimulationForUser(
  _simulation: SimulationResult,
  _liveIssues: Record<string, JiraIssueLiveStatus>,
): SimulationResult {
  throw new Error('Not implemented: Wave 1B');
}

export function redactDeviceLockSummaryForUser(
  _summary: DeviceLockSummary,
  _liveIssues: Record<string, JiraIssueLiveStatus>,
): DeviceLockSummary {
  throw new Error('Not implemented: Wave 1B');
}
