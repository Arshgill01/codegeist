import type { SimopsPlan, SiteSnapshot } from './types';

export interface SimopsOptions {
  maxBranches?: number;
}

export function evaluateAndRepairSimops(
  _snapshot: SiteSnapshot,
  _options?: SimopsOptions,
): SimopsPlan {
  throw new Error('Not implemented: Wave 1A');
}
