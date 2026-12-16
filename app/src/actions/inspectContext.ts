import api, { route } from '@forge/api';

export interface InspectContextPayload {
  issueKey?: unknown;
}

export type InspectContextErrorCode =
  | 'INVALID_INPUT'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'RATE_LIMITED'
  | 'UPSTREAM_ERROR'
  | 'NETWORK_ERROR'
  | 'INVALID_RESPONSE';

export interface IssueContextSummary {
  ok: boolean;
  issueKey: string;
  requestedKey?: string;
  summary?: string;
  status?: string;
  issueType?: string;
  priority?: string;
  assignee?: string | null;
  errorCode?: InspectContextErrorCode;
  error?: string;
}

const ISSUE_KEY_PATTERN = /^[A-Z][A-Z0-9_]+-\d+$/;

function isForgeAuthChallenge(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const candidate = err as { name?: unknown; code?: unknown; status?: unknown };
  const name = typeof candidate.name === 'string' ? candidate.name : '';
  const code = typeof candidate.code === 'string' ? candidate.code : '';
  return (
    name === 'NeedsAuthenticationError' ||
    code === 'NEEDS_AUTHENTICATION_ERR' ||
    code === 'AUTH_TYPE_UNAVAILABLE'
  );
}

function classifyHttpError(status: number): {
  errorCode: InspectContextErrorCode;
  error: string;
} {
  if (status === 401) {
    return {
      errorCode: 'UNAUTHORIZED',
      error: 'Jira rejected the user session (HTTP 401). Confirm app user consent and try again.',
    };
  }
  if (status === 403) {
    return {
      errorCode: 'FORBIDDEN',
      error: 'You do not have permission to view this Jira issue (HTTP 403).',
    };
  }
  if (status === 404) {
    return {
      errorCode: 'NOT_FOUND',
      error: 'Jira issue was not found or is not visible to your account (HTTP 404).',
    };
  }
  if (status === 429) {
    return {
      errorCode: 'RATE_LIMITED',
      error: 'Jira API rate limit exceeded (HTTP 429). Retry shortly.',
    };
  }
  return {
    errorCode: 'UPSTREAM_ERROR',
    error: `Jira API returned HTTP ${status}.`,
  };
}

export async function handleInspectContext(
  payload: InspectContextPayload,
): Promise<IssueContextSummary> {
  if (typeof payload?.issueKey !== 'string') {
    return {
      ok: false,
      issueKey: '',
      errorCode: 'INVALID_INPUT',
      error: 'Missing or non-string issueKey. Expected a string like PROJ-123.',
    };
  }

  const requestedKey = payload.issueKey.trim().toUpperCase();

  if (!ISSUE_KEY_PATTERN.test(requestedKey)) {
    return {
      ok: false,
      issueKey: requestedKey,
      requestedKey,
      errorCode: 'INVALID_INPUT',
      error: 'Invalid Jira issueKey format. Expected pattern like PROJ-123.',
    };
  }

  let response: Awaited<ReturnType<ReturnType<typeof api.asUser>['requestJira']>>;
  try {
    response = await api
      .asUser()
      .requestJira(
        route`/rest/api/3/issue/${requestedKey}?fields=summary,status,issuetype,priority,assignee`,
        { headers: { Accept: 'application/json' } },
      );
  } catch (err) {
    if (isForgeAuthChallenge(err)) {
      throw err;
    }
    return {
      ok: false,
      issueKey: requestedKey,
      requestedKey,
      errorCode: 'NETWORK_ERROR',
      error: `Failed to reach Jira REST API: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  if (!response.ok) {
    const classified = classifyHttpError(response.status);
    return {
      ok: false,
      issueKey: requestedKey,
      requestedKey,
      ...classified,
    };
  }

  let raw: unknown;
  try {
    raw = await response.json();
  } catch (err) {
    return {
      ok: false,
      issueKey: requestedKey,
      requestedKey,
      errorCode: 'INVALID_RESPONSE',
      error: `Jira returned invalid JSON: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  if (!raw || typeof raw !== 'object') {
    return {
      ok: false,
      issueKey: requestedKey,
      requestedKey,
      errorCode: 'INVALID_RESPONSE',
      error: 'Jira returned an unexpected non-object response payload.',
    };
  }

  const data = raw as {
    key?: unknown;
    fields?: {
      summary?: unknown;
      status?: { name?: unknown };
      issuetype?: { name?: unknown };
      priority?: { name?: unknown };
      assignee?: { displayName?: unknown } | null;
    };
  };

  if (typeof data.key !== 'string' || !data.fields || typeof data.fields !== 'object') {
    return {
      ok: false,
      issueKey: requestedKey,
      requestedKey,
      errorCode: 'INVALID_RESPONSE',
      error: 'Jira response is missing required issue key or fields object.',
    };
  }

  return {
    ok: true,
    issueKey: data.key,
    ...(data.key !== requestedKey ? { requestedKey } : {}),
    summary: typeof data.fields.summary === 'string' ? data.fields.summary : undefined,
    status: typeof data.fields.status?.name === 'string' ? data.fields.status.name : undefined,
    issueType:
      typeof data.fields.issuetype?.name === 'string' ? data.fields.issuetype.name : undefined,
    priority:
      typeof data.fields.priority?.name === 'string' ? data.fields.priority.name : undefined,
    assignee:
      typeof data.fields.assignee?.displayName === 'string'
        ? data.fields.assignee.displayName
        : null,
  };
}
