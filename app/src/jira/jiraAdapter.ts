import type { JiraPermitEntityProperty } from '../domain/zeroenergy/types';
import type {
  CompatibleProjectInfo,
  CurrentUserInfo,
  JiraIssueLiveStatus,
  JiraSearchCandidate,
} from '../handlers/resolverContract';
import type { PresetPermitBlueprint } from '../domain/zeroenergy/fixtures';

export class JiraRateLimitError extends Error {
  readonly retryAfterSeconds: number;
  constructor(message: string, retryAfterSeconds: number) {
    super(message);
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export function isForgeAuthChallenge(_err: unknown): boolean {
  return false;
}

export class JiraAdapter {
  async getCurrentUser(): Promise<CurrentUserInfo> {
    throw new Error('Not implemented: Wave 1B');
  }
  async discoverCompatibleProjects(): Promise<{
    projects: CompatibleProjectInfo[];
    filteredNotes: string[];
  }> {
    throw new Error('Not implemented: Wave 1B');
  }
  async searchIssues(_query: string, _projectKey?: string): Promise<JiraSearchCandidate[]> {
    throw new Error('Not implemented: Wave 1B');
  }
  async bulkFetchLiveIssues(_issueIdsOrKeys: string[]): Promise<Record<string, JiraIssueLiveStatus>> {
    throw new Error('Not implemented: Wave 1B');
  }
  async createPresetIssues(
    _projectKey: string,
    _issueTypeId: string,
    _blueprints: PresetPermitBlueprint[],
    _propertiesByPermitId: Record<string, JiraPermitEntityProperty>,
  ): Promise<Array<{ permitId: string; jiraIssueId: string; issueKey: string }>> {
    throw new Error('Not implemented: Wave 1B');
  }
  async deleteOrUnbindIssues(
    _issues: Array<{ jiraIssueId: string; issueKey: string; isExample: boolean }>,
  ): Promise<{ deletedIssueKeys: string[]; unboundIssueKeys: string[]; skippedIssueKeys: string[] }> {
    throw new Error('Not implemented: Wave 1B');
  }
  async getIssueProperty(_issueIdOrKey: string): Promise<JiraPermitEntityProperty | undefined> {
    throw new Error('Not implemented: Wave 1B');
  }
  async setIssueProperty(_issueIdOrKey: string, _value: JiraPermitEntityProperty): Promise<void> {
    throw new Error('Not implemented: Wave 1B');
  }
  async deleteIssueProperty(_issueIdOrKey: string): Promise<void> {
    throw new Error('Not implemented: Wave 1B');
  }
  async updateIssueDueDate(_issueIdOrKey: string, _dueDate: string): Promise<void> {
    throw new Error('Not implemented: Wave 1B');
  }
}

export const defaultJiraAdapter = new JiraAdapter();
