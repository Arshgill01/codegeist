import type { Id, IsolationPlan, SiteSnapshot } from './types';

export interface IsolationOptions {
  maxCandidates?: number;
  nowIso?: string;
}

export function computeMinimumIsolation(
  _snapshot: SiteSnapshot,
  _targetNodeId: Id,
  _options?: IsolationOptions,
): IsolationPlan {
  throw new Error('Not implemented: Wave 1A');
}
