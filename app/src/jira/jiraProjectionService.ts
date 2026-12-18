import type { Id, SiteSnapshot } from '../domain/zeroenergy/types';
import type { JiraAdapter } from './jiraAdapter';

export interface ProjectionResult {
  issueKey: string;
  status: 'SYNCED' | 'SYNC_CONFLICT' | 'SYNC_FAILED';
  reason?: string;
}

export async function projectPermitToJira(
  _adapter: JiraAdapter,
  _snapshot: SiteSnapshot,
  _permitId: Id,
  _auditHash: string,
  _nowIso?: string,
): Promise<ProjectionResult> {
  throw new Error('Not implemented: Wave 1B');
}

export async function projectAllPermitsToJira(
  _adapter: JiraAdapter,
  _snapshot: SiteSnapshot,
  _auditHash: string,
  _nowIso?: string,
): Promise<ProjectionResult[]> {
  throw new Error('Not implemented: Wave 1B');
}
