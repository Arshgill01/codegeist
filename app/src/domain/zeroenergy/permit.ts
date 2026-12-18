import type {
  Id,
  JiraPermitEntityProperty,
  PermitEvaluation,
  SiteSnapshot,
} from './types';

export interface PermitEvalOptions {
  nowIso?: string;
}

export function evaluatePermit(
  _snapshot: SiteSnapshot,
  _permitId: Id,
  _options?: PermitEvalOptions,
): PermitEvaluation {
  throw new Error('Not implemented: Wave 1A');
}

export function evaluateAllPermits(
  _snapshot: SiteSnapshot,
  _options?: PermitEvalOptions,
): Record<Id, PermitEvaluation> {
  throw new Error('Not implemented: Wave 1A');
}

export function buildPermitEntityProperty(
  _snapshot: SiteSnapshot,
  _evaluation: PermitEvaluation,
  _auditHash: string,
  _nowIso: string,
): JiraPermitEntityProperty {
  throw new Error('Not implemented: Wave 1A');
}
