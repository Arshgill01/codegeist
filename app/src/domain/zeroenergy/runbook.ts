import type { Id, RunbookMode, SiteSnapshot, SwitchingRunbook } from './types';

export interface RunbookOptions {
  nowIso?: string;
  permitId?: Id;
  includeLiveDeadLive?: boolean;
}

/**
 * Wave 0 typed stub for Algorithm F (Ordered Switching & Restoration Runbook Composer
 * with Per-Step Intermediate Safety Proofs). Full solver is implemented in Wave 1A.
 */
export function composeSwitchingRunbook(
  snapshot: SiteSnapshot,
  targetNodeId: Id,
  mode: RunbookMode = 'BOTH',
  _options: RunbookOptions = {},
): SwitchingRunbook {
  const target = snapshot.topology.nodes.find((n) => n.id === targetNodeId);
  return {
    siteId: snapshot.siteId,
    targetNodeId,
    targetLabel: target?.label ?? targetNodeId,
    mode,
    status: 'UNKNOWN_UNVERIFIED',
    topologyHash: snapshot.topologyHash,
    snapshotRevision: snapshot.revision,
    steps: [],
    isolationSteps: [],
    restorationSteps: [],
    blockingReasons: ['Switching runbook composer pending Wave 1 implementation.'],
    requiredIsolatorIds: [],
    requiredBleedIds: [],
    requiredMeterIds: [],
    summary: 'Switching runbook composer pending Wave 1 implementation.',
  };
}
