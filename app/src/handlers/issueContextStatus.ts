import {
  defaultSafetyCommandService,
  type IssueContextLozengeStatus,
  type SafetyCommandService,
} from '../services/safetyCommandService';
import { isAuthChallengeError } from './resolver';

export interface IssueContextDynamicPayload {
  cloudId?: string;
  issueId?: string | number;
  extension?: {
    type?: string;
    issue?: {
      id?: string | number;
      key?: string;
    };
  };
  context?: {
    extension?: {
      issue?: {
        id?: string | number;
        key?: string;
      };
    };
  };
}

export const FAIL_CLOSED_UNVERIFIED_LOZENGE: IssueContextLozengeStatus = {
  status: {
    type: 'lozenge',
    value: {
      label: 'UNVERIFIED',
      type: 'moved',
    },
  },
};

function normalizeIssueId(raw: unknown): string | undefined {
  if (typeof raw === 'string' && raw.trim().length > 0) {
    return raw.trim();
  }
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return String(raw);
  }
  return undefined;
}

function extractJiraIssueId(
  payload?: IssueContextDynamicPayload,
  context?: { extension?: { issue?: { id?: string | number } } },
): string | undefined {
  return (
    normalizeIssueId(payload?.extension?.issue?.id) ??
    normalizeIssueId(payload?.context?.extension?.issue?.id) ??
    normalizeIssueId(context?.extension?.issue?.id) ??
    normalizeIssueId(payload?.issueId)
  );
}

export function createIssueContextStatusHandler(
  service: SafetyCommandService = defaultSafetyCommandService,
) {
  return async function issueContextStatus(
    payload?: IssueContextDynamicPayload,
    context?: { extension?: { issue?: { id?: string | number } } },
  ): Promise<IssueContextLozengeStatus> {
    const jiraIssueId = extractJiraIssueId(payload, context);
    if (!jiraIssueId) {
      return FAIL_CLOSED_UNVERIFIED_LOZENGE;
    }

    try {
      const resolved = await service.resolveIssueContextStatus(jiraIssueId);
      if (
        resolved?.status?.type === 'lozenge' &&
        typeof resolved.status.value?.label === 'string' &&
        resolved.status.value.label.length > 0
      ) {
        return resolved;
      }
      return FAIL_CLOSED_UNVERIFIED_LOZENGE;
    } catch (err) {
      if (isAuthChallengeError(err)) {
        throw err;
      }
      return FAIL_CLOSED_UNVERIFIED_LOZENGE;
    }
  };
}

export const issueContextStatusHandler = createIssueContextStatusHandler();
