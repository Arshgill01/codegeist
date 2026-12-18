import type {
  AuditEventBody,
  AuditEventRecord,
  Id,
  SiteSnapshot,
  StagedRemediationDraft,
} from '../domain/zeroenergy/types';

export interface SiteHeadRecord {
  stamp: string;
  revision: number;
  manifestHash: string;
  eventHash: string;
  topologyHash: string;
  projectKey: string;
  isExample: boolean;
}

export interface IssueBindingIndexEntry {
  siteId: Id;
  permitId: Id;
  issueKey: string;
  jiraIssueId: string;
  updatedAt: string;
}

export interface JqlPrecomputedIndex {
  sharingLock: Record<Id, string[]>;
  backfeedHazard: string[];
  unverifiedIsolation: string[];
  updatedAt: string;
}

export interface CommitCommandInput {
  siteId: Id;
  commandId: Id;
  requestHash: string;
  expectedStamp?: string;
  createInitial?: boolean;
  nextSnapshot: SiteSnapshot;
  eventDraft: Omit<AuditEventBody, 'sequence' | 'previousHash' | 'beforeManifestHash' | 'afterManifestHash'>;
  outboxPayload?: Record<string, unknown>;
}

export interface CommitCommandResult {
  replayed: boolean;
  head: SiteHeadRecord;
  event: AuditEventRecord;
}

export class SafetyStoreError extends Error {
  readonly code: 'STALE_SNAPSHOT' | 'IDEMPOTENCY_CONFLICT' | 'NOT_FOUND' | 'CORRUPT_STORE' | 'SIZE_LIMIT';
  constructor(
    code: 'STALE_SNAPSHOT' | 'IDEMPOTENCY_CONFLICT' | 'NOT_FOUND' | 'CORRUPT_STORE' | 'SIZE_LIMIT',
    message: string,
  ) {
    super(message);
    this.code = code;
  }
}

export class SafetyStore {
  async listSiteIds(): Promise<Id[]> {
    throw new Error('Not implemented: Wave 1B');
  }
  async getSiteHead(_siteId: Id): Promise<SiteHeadRecord | undefined> {
    throw new Error('Not implemented: Wave 1B');
  }
  async loadSiteSnapshot(_siteId: Id): Promise<{ snapshot: SiteSnapshot; head: SiteHeadRecord } | undefined> {
    throw new Error('Not implemented: Wave 1B');
  }
  async commitSiteCommand(_input: CommitCommandInput): Promise<CommitCommandResult> {
    throw new Error('Not implemented: Wave 1B');
  }
  async getEvents(_siteId: Id): Promise<AuditEventRecord[]> {
    throw new Error('Not implemented: Wave 1B');
  }
  async saveStagedDraft(_draft: StagedRemediationDraft): Promise<void> {
    throw new Error('Not implemented: Wave 1B');
  }
  async listStagedDrafts(_siteId: Id): Promise<StagedRemediationDraft[]> {
    throw new Error('Not implemented: Wave 1B');
  }
  async updateStagedDraftStatus(
    _siteId: Id,
    _draftId: Id,
    _status: StagedRemediationDraft['status'],
  ): Promise<StagedRemediationDraft | undefined> {
    throw new Error('Not implemented: Wave 1B');
  }
  async getIssueBinding(_jiraIssueId: string): Promise<IssueBindingIndexEntry | undefined> {
    throw new Error('Not implemented: Wave 1B');
  }
  async getIssueBindingByKey(_issueKey: string): Promise<IssueBindingIndexEntry | undefined> {
    throw new Error('Not implemented: Wave 1B');
  }
  async getJqlIndex(): Promise<JqlPrecomputedIndex> {
    throw new Error('Not implemented: Wave 1B');
  }
  async deleteSiteData(_siteId: Id): Promise<void> {
    throw new Error('Not implemented: Wave 1B');
  }
}

export const defaultSafetyStore = new SafetyStore();
