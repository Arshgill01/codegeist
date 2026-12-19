import {
  defaultSafetyCommandService,
  type SafetyCommandService,
} from '../services/safetyCommandService';

export interface IssueUpdatedTriggerChangelogItem {
  field?: string;
  fieldId?: string;
  fromString?: string | null;
  toString?: string | null;
}

export interface IssueUpdatedTriggerEvent {
  issue?: {
    id?: string;
    key?: string;
    fields?: {
      status?: {
        name?: string;
        statusCategory?: {
          key?: string;
        };
      };
    };
  };
  changelog?: {
    items?: IssueUpdatedTriggerChangelogItem[];
  };
}

export interface IssueUpdatedTriggerResult {
  fastExited: boolean;
  driftDetected?: boolean;
}

export function createIssueUpdatedTriggerHandler(
  service: SafetyCommandService = defaultSafetyCommandService,
) {
  return async function issueUpdatedTrigger(
    event?: IssueUpdatedTriggerEvent,
  ): Promise<IssueUpdatedTriggerResult> {
    const issueId = event?.issue?.id;
    if (typeof issueId !== 'string' || issueId.trim().length === 0) {
      return { fastExited: true };
    }

    try {
      return await service.handleIssueUpdatedTrigger(event ?? {});
    } catch {
      // Never throw unhandled errors on transient Jira read failures inside async triggers.
      return { fastExited: false, driftDetected: false };
    }
  };
}

export const issueUpdatedTriggerHandler = createIssueUpdatedTriggerHandler();
