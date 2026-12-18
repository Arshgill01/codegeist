import type { Id, SiteSnapshot } from './types';

export interface PresetPermitBlueprint {
  permitId: Id;
  defaultIssueKey: string;
  summary: string;
  description: string;
  targetNodeId: Id;
  zoneId: Id;
}

export interface FixtureBuildOptions {
  siteId: Id;
  projectKey: string;
  currentUser: { accountId: string; displayName: string };
  jiraIssues?: Array<{ permitId: Id; jiraIssueId: string; issueKey: string }>;
  nowIso?: string;
}

export const PRESET_PERMIT_BLUEPRINTS: Record<'hall-4' | 'process-200', PresetPermitBlueprint[]> = {
  'hall-4': [],
  'process-200': [],
};

export function buildHall4Fixture(_options: FixtureBuildOptions): SiteSnapshot {
  throw new Error('Not implemented: Wave 1A');
}

export function buildProcess200Fixture(_options: FixtureBuildOptions): SiteSnapshot {
  throw new Error('Not implemented: Wave 1A');
}
