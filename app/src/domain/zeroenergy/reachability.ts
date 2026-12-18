import type {
  EvaluationMode,
  PortRef,
  ReachabilityResult,
  SiteSnapshot,
  Witness,
  WitnessMode,
} from './types';

export interface ReachabilityOptions {
  witnessMode?: WitnessMode;
  targetPorts?: PortRef[];
  nowIso?: string;
  maxWitnesses?: number;
}

export function evaluateReachability(
  _snapshot: SiteSnapshot,
  _mode: EvaluationMode,
  _options?: ReachabilityOptions,
): ReachabilityResult {
  throw new Error('Not implemented: Wave 1A');
}

export function formatWitnessPath(witness: Witness): string {
  return witness.nodeIds.join(' → ');
}
