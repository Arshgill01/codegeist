import api, { route } from '@forge/api';
import type { LiveIssueSnapshot, StatusCategoryKey } from '../domain/types';

export interface JiraCallerInfo {
  accountId: string;
  displayName: string;
  siteBaseUrl: string | null;
}

export interface CompatibleProjectDestination {
  projectId: string;
  projectKey: string;
  projectName: string;
  projectTypeKey: string;
  issueTypeId: string;
  issueTypeName: string;
  supportsDueDate: boolean;
  canTransition: boolean;
  warnings: string[];
}

export interface JiraWriteResult {
  ok: boolean;
  status: number;
  retryAfterSeconds?: number;
  error?: string;
}

export interface JiraCreateResult extends JiraWriteResult {
  issueId?: string;
  issueKey?: string;
}

export interface LiveIssueFetchResult {
  status: 'OK' | 'NOT_FOUND' | 'FORBIDDEN' | 'ERROR';
  httpStatus: number;
  snapshot: LiveIssueSnapshot | null;
  error?: string;
}

export interface JiraClient {
  getCurrentCaller(): Promise<JiraCallerInfo>;
  discoverCompatibleProjects(): Promise<CompatibleProjectDestination[]>;
  discoverCompatibleProjectById(projectId: string): Promise<CompatibleProjectDestination | null>;
  createBoundIssue(params: {
    projectId: string;
    issueTypeId: string;
    summary: string;
    dueDate: string | null;
    launchId: string;
    stepId: string;
    creationId: string;
  }): Promise<JiraCreateResult>;
  bulkFetchLiveIssues(
    issueIds: string[],
    siteBaseUrl: string | null,
  ): Promise<Map<string, LiveIssueSnapshot>>;
  getLiveIssueDetailed(
    issueId: string,
    siteBaseUrl: string | null,
  ): Promise<LiveIssueFetchResult>;
  patchJiraIssue(
    issueId: string,
    fields: { summary?: string; duedate?: string | null },
  ): Promise<JiraWriteResult>;
  transitionIssueToDoneIfPossible(issueId: string): Promise<{
    transitioned: boolean;
    statusName?: string;
    note?: string;
  }>;
  deleteExampleIssueIfSafe(
    issueId: string,
    siteBaseUrl: string | null,
  ): Promise<{ deleted: boolean; kept?: boolean; error?: string; skippedReason?: string }>;
}

const STANDARD_REQUIRED_FIELDS = new Set(['project', 'issuetype', 'summary', 'reporter']);

/**
 * Recognizes Forge @forge/api NeedsAuthenticationError (actual SDK sets name = 'NEEDS_AUTHENTICATION_ERR').
 */
export function isForgeAuthChallenge(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const c = err as { name?: unknown; code?: unknown };
  const name = typeof c.name === 'string' ? c.name : '';
  const code = typeof c.code === 'string' ? c.code : '';
  return (
    name === 'NEEDS_AUTHENTICATION_ERR' ||
    name === 'NeedsAuthenticationError' ||
    code === 'NEEDS_AUTHENTICATION_ERR' ||
    code === 'AUTH_TYPE_UNAVAILABLE'
  );
}

function normalizeStatusCategory(key: unknown): StatusCategoryKey {
  if (key === 'new' || key === 'indeterminate' || key === 'done') return key;
  return 'unknown';
}

function extractSiteBaseUrl(selfUrl: unknown): string | null {
  if (typeof selfUrl !== 'string') return null;
  try {
    const u = new URL(selfUrl);
    return `${u.protocol}//${u.host}`;
  } catch {
    return null;
  }
}

async function readErrorBody(response: { text: () => Promise<string> }): Promise<string> {
  try {
    const txt = await response.text();
    if (!txt) return '';
    try {
      const parsed = JSON.parse(txt) as {
        errorMessages?: string[];
        errors?: Record<string, string>;
      };
      const parts = [
        ...(Array.isArray(parsed.errorMessages) ? parsed.errorMessages : []),
        ...(parsed.errors
          ? Object.entries(parsed.errors).map(([k, v]) => `${k}: ${v}`)
          : []),
      ];
      return parts.join('; ') || txt.slice(0, 240);
    } catch {
      return txt.slice(0, 240);
    }
  } catch {
    return '';
  }
}

function mapRawIssueToSnapshot(
  raw: Record<string, unknown>,
  siteBaseUrl: string | null,
): LiveIssueSnapshot | null {
  const issueId = typeof raw.id === 'string' ? raw.id : null;
  const issueKey = typeof raw.key === 'string' ? raw.key : null;
  const fields = (raw.fields && typeof raw.fields === 'object' ? raw.fields : null) as Record<
    string,
    unknown
  > | null;
  if (!issueId || !issueKey || !fields) return null;

  const projectObj = fields.project as { id?: unknown } | undefined;
  const parentObj = fields.parent as { id?: unknown } | null | undefined;
  const statusObj = fields.status as
    | { name?: unknown; statusCategory?: { key?: unknown } }
    | undefined;
  const subtasks = Array.isArray(fields.subtasks) ? fields.subtasks : [];
  const issuelinks = Array.isArray(fields.issuelinks) ? fields.issuelinks : [];
  const resolvedBase = siteBaseUrl ?? extractSiteBaseUrl(raw.self);

  return {
    issueId,
    issueKey,
    projectId: typeof projectObj?.id === 'string' ? projectObj.id : '',
    parentId: typeof parentObj?.id === 'string' ? parentObj.id : null,
    summary: typeof fields.summary === 'string' ? fields.summary : '',
    dueDate: typeof fields.duedate === 'string' && fields.duedate ? fields.duedate : null,
    statusName: typeof statusObj?.name === 'string' ? statusObj.name : 'Unknown',
    statusCategory: normalizeStatusCategory(statusObj?.statusCategory?.key),
    updated: typeof fields.updated === 'string' ? fields.updated : '',
    hasSubtasks: subtasks.length > 0,
    linkCount: issuelinks.length,
    webUrl: resolvedBase ? `${resolvedBase}/browse/${issueKey}` : undefined,
  };
}

async function fetchAllCreatemetaFields(
  projectId: string,
  issueTypeId: string,
): Promise<Array<{ fieldId?: string; key?: string; required?: boolean; hasDefaultValue?: boolean }> | null> {
  const all: Array<{
    fieldId?: string;
    key?: string;
    required?: boolean;
    hasDefaultValue?: boolean;
  }> = [];
  let startAt = 0;

  for (let page = 0; page < 5; page += 1) {
    const res = await api
      .asUser()
      .requestJira(
        route`/rest/api/3/issue/createmeta/${projectId}/issuetypes/${issueTypeId}?startAt=${startAt}&maxResults=100`,
        { headers: { Accept: 'application/json' } },
      );
    if (!res.ok) return null;

    const data = (await res.json()) as {
      fields?: Array<{ fieldId?: string; key?: string; required?: boolean; hasDefaultValue?: boolean }>;
      values?: Array<{ fieldId?: string; key?: string; required?: boolean; hasDefaultValue?: boolean }>;
      total?: number;
      maxResults?: number;
      isLast?: boolean;
    };
    const items = data.fields ?? data.values ?? [];
    all.push(...items);
    if (data.isLast || items.length === 0 || (typeof data.total === 'number' && all.length >= data.total)) {
      break;
    }
    startAt += items.length;
  }

  return all;
}

const BULK_FIELDS = [
  'summary',
  'duedate',
  'status',
  'resolution',
  'updated',
  'project',
  'issuetype',
  'parent',
  'subtasks',
  'issuelinks',
];

async function inspectProjectCompatibility(project: {
  id: string;
  key: string;
  name?: string;
  projectTypeKey?: string;
  archived?: boolean;
}): Promise<CompatibleProjectDestination | null> {
  if (project.archived || project.projectTypeKey === 'service_desk') {
    return null;
  }
  const projectId = project.id;
  const projectKey = project.key;
  const projectName = project.name ?? projectKey;
  const projectTypeKey = project.projectTypeKey ?? 'unknown';

  const permRes = await api
    .asUser()
    .requestJira(
      route`/rest/api/3/mypermissions?projectId=${projectId}&permissions=BROWSE_PROJECTS,CREATE_ISSUES,EDIT_ISSUES,SCHEDULE_ISSUES,TRANSITION_ISSUES`,
      { headers: { Accept: 'application/json' } },
    );

  if (!permRes.ok) return null;
  const permData = (await permRes.json()) as {
    permissions?: Record<string, { havePermission?: boolean }>;
  };
  const perms = permData.permissions ?? {};
  if (
    !perms.BROWSE_PROJECTS?.havePermission ||
    !perms.CREATE_ISSUES?.havePermission ||
    !perms.EDIT_ISSUES?.havePermission
  ) {
    return null;
  }

  const canSchedule = Boolean(perms.SCHEDULE_ISSUES?.havePermission);
  const canTransition = Boolean(perms.TRANSITION_ISSUES?.havePermission);

  const typesRes = await api
    .asUser()
    .requestJira(route`/rest/api/3/issue/createmeta/${projectId}/issuetypes?maxResults=50`, {
      headers: { Accept: 'application/json' },
    });
  if (!typesRes.ok) return null;

  const typesData = (await typesRes.json()) as {
    issueTypes?: Array<{ id?: string; name?: string; subtask?: boolean; hierarchyLevel?: number }>;
    values?: Array<{ id?: string; name?: string; subtask?: boolean; hierarchyLevel?: number }>;
  };

  const rawTypes = typesData.issueTypes ?? typesData.values ?? [];
  const baseTypes = rawTypes.filter(
    (t) => t.id && !t.subtask && (t.hierarchyLevel === 0 || t.hierarchyLevel === undefined),
  );
  baseTypes.sort((a, b) => {
    const aTask = (a.name ?? '').toLowerCase() === 'task' ? 0 : 1;
    const bTask = (b.name ?? '').toLowerCase() === 'task' ? 0 : 1;
    return aTask - bTask;
  });

  for (const issueType of baseTypes.slice(0, 6)) {
    const fields = await fetchAllCreatemetaFields(projectId, issueType.id!);
    if (!fields) continue;

    const unsupportedRequired = fields.filter((f) => {
      const fid = f.fieldId ?? f.key ?? '';
      return Boolean(f.required) && !f.hasDefaultValue && !STANDARD_REQUIRED_FIELDS.has(fid);
    });
    if (unsupportedRequired.length > 0) continue;

    const hasDueDateField = fields.some((f) => (f.fieldId ?? f.key) === 'duedate');
    const supportsDueDate = canSchedule && hasDueDateField;
    const warnings: string[] = [];
    if (!canSchedule) {
      warnings.push('User lacks SCHEDULE_ISSUES permission in this project; due dates disabled.');
    } else if (!hasDueDateField) {
      warnings.push(
        `Issue type "${issueType.name}" did not advertise duedate in create metadata; due dates conservatively disabled.`,
      );
    }
    if (!canTransition) {
      warnings.push('User lacks TRANSITION_ISSUES permission; Done example step requires manual transition.');
    }

    return {
      projectId,
      projectKey,
      projectName,
      projectTypeKey,
      issueTypeId: issueType.id!,
      issueTypeName: issueType.name ?? 'Work Item',
      supportsDueDate,
      canTransition,
      warnings,
    };
  }

  return null;
}

const realJiraClient: JiraClient = {
  async getCurrentCaller(): Promise<JiraCallerInfo> {
    const res = await api
      .asUser()
      .requestJira(route`/rest/api/3/myself`, { headers: { Accept: 'application/json' } });

    if (!res.ok) {
      const detail = await readErrorBody(res);
      throw new Error(`Unable to identify Jira caller (HTTP ${res.status}): ${detail}`);
    }
    const data = (await res.json()) as {
      accountId?: string;
      displayName?: string;
      self?: string;
    };
    if (!data.accountId) {
      throw new Error('Jira /myself response did not include accountId.');
    }
    return {
      accountId: data.accountId,
      displayName: data.displayName ?? 'Jira User',
      siteBaseUrl: extractSiteBaseUrl(data.self),
    };
  },

  async discoverCompatibleProjectById(
    projectId: string,
  ): Promise<CompatibleProjectDestination | null> {
    const res = await api
      .asUser()
      .requestJira(route`/rest/api/3/project/${projectId}`, {
        headers: { Accept: 'application/json' },
      });
    if (!res.ok) return null;
    const proj = (await res.json()) as {
      id?: string;
      key?: string;
      name?: string;
      projectTypeKey?: string;
      archived?: boolean;
    };
    if (!proj.id || !proj.key) return null;
    return inspectProjectCompatibility({
      id: proj.id,
      key: proj.key,
      name: proj.name,
      projectTypeKey: proj.projectTypeKey,
      archived: proj.archived,
    });
  },

  async discoverCompatibleProjects(): Promise<CompatibleProjectDestination[]> {
    const projRes = await api
      .asUser()
      .requestJira(route`/rest/api/3/project/search?action=create&maxResults=50`, {
        headers: { Accept: 'application/json' },
      });

    if (!projRes.ok) {
      const detail = await readErrorBody(projRes);
      throw new Error(`Failed to list Jira projects (HTTP ${projRes.status}): ${detail}`);
    }

    const projPayload = (await projRes.json()) as {
      values?: Array<{
        id?: string;
        key?: string;
        name?: string;
        projectTypeKey?: string;
        archived?: boolean;
      }>;
    };

    const candidates = (projPayload.values ?? []).filter(
      (p) => p.id && p.key && !p.archived && p.projectTypeKey !== 'service_desk',
    );

    candidates.sort((a, b) => {
      const score = (t?: string) => (t === 'business' ? 0 : t === 'software' ? 1 : 2);
      return score(a.projectTypeKey) - score(b.projectTypeKey);
    });

    const destinations: CompatibleProjectDestination[] = [];
    const slice = candidates.slice(0, 10);
    // Inspect projects in parallel waves of 4 for snappy onboarding
    for (let i = 0; i < slice.length; i += 4) {
      const wave = slice.slice(i, i + 4);
      const checked = await Promise.all(
        wave.map((p) =>
          inspectProjectCompatibility({
            id: p.id!,
            key: p.key!,
            name: p.name,
            projectTypeKey: p.projectTypeKey,
            archived: p.archived,
          }),
        ),
      );
      for (const d of checked) {
        if (d) destinations.push(d);
      }
    }

    // Prefer due-date-capable destinations first
    destinations.sort((a, b) => Number(b.supportsDueDate) - Number(a.supportsDueDate));
    return destinations;
  },

  async createBoundIssue(params): Promise<JiraCreateResult> {
    const fields: Record<string, unknown> = {
      project: { id: params.projectId },
      issuetype: { id: params.issueTypeId },
      summary: params.summary,
    };
    if (params.dueDate) {
      fields.duedate = params.dueDate;
    }

    const body = {
      fields,
      properties: [
        {
          key: 'com.rollforward.binding',
          value: {
            schema: 1,
            launchId: params.launchId,
            stepId: params.stepId,
            creationId: params.creationId,
          },
        },
      ],
    };

    try {
      const res = await api.asUser().requestJira(route`/rest/api/3/issue`, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      });

      if (!res.ok) {
        const detail = await readErrorBody(res);
        const retryHeader = res.headers?.get?.('Retry-After');
        return {
          ok: false,
          status: res.status,
          retryAfterSeconds: retryHeader ? Number(retryHeader) || undefined : undefined,
          error: detail || `Jira returned HTTP ${res.status}`,
        };
      }

      const data = (await res.json()) as { id?: string; key?: string };
      if (!data.id || !data.key) {
        return { ok: false, status: res.status, error: 'Jira create response missing id/key.' };
      }
      return { ok: true, status: res.status, issueId: data.id, issueKey: data.key };
    } catch (err) {
      if (isForgeAuthChallenge(err)) throw err;
      return { ok: false, status: 0, error: err instanceof Error ? err.message : String(err) };
    }
  },

  async bulkFetchLiveIssues(
    issueIds: string[],
    siteBaseUrl: string | null,
  ): Promise<Map<string, LiveIssueSnapshot>> {
    const uniqueIds = Array.from(new Set(issueIds.filter(Boolean)));
    const result = new Map<string, LiveIssueSnapshot>();
    if (uniqueIds.length === 0) return result;

    const BATCH_SIZE = 40;
    for (let i = 0; i < uniqueIds.length; i += BATCH_SIZE) {
      const batch = uniqueIds.slice(i, i + BATCH_SIZE);
      const res = await api.asUser().requestJira(route`/rest/api/3/issue/bulkfetch`, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          issueIdsOrKeys: batch,
          fields: BULK_FIELDS,
        }),
      });

      if (res.status === 429) {
        throw new Error('Jira rate-limited bulk issue read (HTTP 429). Retry shortly.');
      }

      if (!res.ok) {
        // Bounded concurrency fallback (4 at a time) so we never fire 40 simultaneous requests.
        for (let j = 0; j < batch.length; j += 4) {
          const chunk = batch.slice(j, j + 4);
          const singles = await Promise.all(
            chunk.map((id) => realJiraClient.getLiveIssueDetailed(id, siteBaseUrl)),
          );
          for (const single of singles) {
            if (single.status === 'OK' && single.snapshot) {
              result.set(single.snapshot.issueId, single.snapshot);
            }
          }
        }
        continue;
      }

      const payload = (await res.json()) as {
        issues?: Array<Record<string, unknown>>;
        issueErrors?: unknown[];
      };
      for (const raw of payload.issues ?? []) {
        const snap = mapRawIssueToSnapshot(raw, siteBaseUrl);
        if (snap) result.set(snap.issueId, snap);
      }
    }

    return result;
  },

  async getLiveIssueDetailed(
    issueId: string,
    siteBaseUrl: string | null,
  ): Promise<LiveIssueFetchResult> {
    try {
      const res = await api
        .asUser()
        .requestJira(
          route`/rest/api/3/issue/${issueId}?fields=summary,duedate,status,resolution,updated,project,issuetype,parent,subtasks,issuelinks`,
          { headers: { Accept: 'application/json' } },
        );

      if (res.status === 404) {
        return { status: 'NOT_FOUND', httpStatus: 404, snapshot: null };
      }
      if (res.status === 403 || res.status === 401) {
        return { status: 'FORBIDDEN', httpStatus: res.status, snapshot: null };
      }
      if (!res.ok) {
        const detail = await readErrorBody(res);
        return {
          status: 'ERROR',
          httpStatus: res.status,
          snapshot: null,
          error: detail || `HTTP ${res.status}`,
        };
      }
      const raw = (await res.json()) as Record<string, unknown>;
      const snapshot = mapRawIssueToSnapshot(raw, siteBaseUrl);
      if (!snapshot) {
        return {
          status: 'ERROR',
          httpStatus: res.status,
          snapshot: null,
          error: 'Jira issue payload missing required fields.',
        };
      }
      return { status: 'OK', httpStatus: res.status, snapshot };
    } catch (err) {
      if (isForgeAuthChallenge(err)) throw err;
      return {
        status: 'ERROR',
        httpStatus: 0,
        snapshot: null,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  },

  async patchJiraIssue(
    issueId: string,
    fields: { summary?: string; duedate?: string | null },
  ): Promise<JiraWriteResult> {
    try {
      const res = await api.asUser().requestJira(route`/rest/api/3/issue/${issueId}`, {
        method: 'PUT',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ fields }),
      });

      if (!res.ok) {
        const detail = await readErrorBody(res);
        const retryHeader = res.headers?.get?.('Retry-After');
        return {
          ok: false,
          status: res.status,
          retryAfterSeconds: retryHeader ? Number(retryHeader) || undefined : undefined,
          error: detail || `Jira returned HTTP ${res.status}`,
        };
      }

      return { ok: true, status: res.status };
    } catch (err) {
      if (isForgeAuthChallenge(err)) throw err;
      return { ok: false, status: 0, error: err instanceof Error ? err.message : String(err) };
    }
  },

  async transitionIssueToDoneIfPossible(issueId: string) {
    // Walks up to 6 zero-required-fields transitions so multi-stage Business workflows
    // (e.g. To Do -> Planning -> Ready for review -> In Review -> Accepted -> Complete) reach Done automatically.
    const visitedStatusIds = new Set<string>();

    for (let hop = 0; hop < 6; hop += 1) {
      const res = await api
        .asUser()
        .requestJira(route`/rest/api/3/issue/${issueId}/transitions?expand=transitions.fields`, {
          headers: { Accept: 'application/json' },
        });

      if (!res.ok) {
        return { transitioned: false, note: `Could not read transitions (HTTP ${res.status}).` };
      }

      const data = (await res.json()) as {
        transitions?: Array<{
          id?: string;
          name?: string;
          to?: { id?: string; name?: string; statusCategory?: { key?: string } };
          fields?: Record<string, { required?: boolean; hasDefaultValue?: boolean }>;
        }>;
      };

      const safeTransitions = (data.transitions ?? []).filter((t) => {
        if (!t.id) return false;
        const reqFields = Object.values(t.fields ?? {}).filter(
          (f) => f.required && !f.hasDefaultValue,
        );
        return reqFields.length === 0;
      });

      const directDone = safeTransitions.find((t) => t.to?.statusCategory?.key === 'done');
      const nextStep =
        directDone ??
        safeTransitions.find(
          (t) =>
            t.to?.statusCategory?.key === 'indeterminate' &&
            t.to?.id &&
            !visitedStatusIds.has(t.to.id),
        );

      if (!nextStep?.id) {
        return {
          transitioned: false,
          note: 'Workflow has no zero-required-field path to Done; move Cedar approval to Done manually to test Done protection.',
        };
      }

      if (nextStep.to?.id) {
        visitedStatusIds.add(nextStep.to.id);
      }

      const execRes = await api.asUser().requestJira(route`/rest/api/3/issue/${issueId}/transitions`, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ transition: { id: nextStep.id } }),
      });

      if (!execRes.ok) {
        const detail = await readErrorBody(execRes);
        return {
          transitioned: false,
          note: `Transition "${nextStep.name ?? nextStep.id}" rejected (HTTP ${execRes.status}): ${detail}`,
        };
      }

      if (nextStep.to?.statusCategory?.key === 'done') {
        return { transitioned: true, statusName: nextStep.to?.name ?? nextStep.name ?? 'Done' };
      }
    }

    return {
      transitioned: false,
      note: 'Workflow required more than 6 steps to reach Done; move Cedar approval to Done manually to test Done protection.',
    };
  },

  async deleteExampleIssueIfSafe(issueId: string, siteBaseUrl: string | null) {
    const check = await realJiraClient.getLiveIssueDetailed(issueId, siteBaseUrl);
    if (check.status === 'NOT_FOUND') {
      return { deleted: true };
    }
    if (check.status === 'FORBIDDEN' || check.status === 'ERROR' || !check.snapshot) {
      return {
        deleted: false,
        error: `Could not inspect issue ${issueId} before delete (${check.status} HTTP ${check.httpStatus}${check.error ? `: ${check.error}` : ''}). Binding retained for recovery.`,
      };
    }
    const snap = check.snapshot;
    if (snap.hasSubtasks || snap.linkCount > 0) {
      return {
        deleted: false,
        kept: true,
        skippedReason: `Kept ${snap.issueKey} because it has ${snap.hasSubtasks ? 'subtasks' : ''}${snap.hasSubtasks && snap.linkCount > 0 ? ' and ' : ''}${snap.linkCount > 0 ? `${snap.linkCount} link(s)` : ''}.`,
      };
    }
    const res = await api.asUser().requestJira(route`/rest/api/3/issue/${issueId}`, {
      method: 'DELETE',
    });
    if (!res.ok && res.status !== 404) {
      const detail = await readErrorBody(res);
      return {
        deleted: false,
        error: `Could not delete ${snap.issueKey} (HTTP ${res.status}): ${detail}`,
      };
    }
    return { deleted: true };
  },
};

let activeJiraClient: JiraClient = realJiraClient;

/** Test-only injection hook for deterministic service-level tests. */
export function __setJiraClientForTesting(client: JiraClient | null): void {
  activeJiraClient = client ?? realJiraClient;
}

export const getCurrentCaller: JiraClient['getCurrentCaller'] = (...args) =>
  activeJiraClient.getCurrentCaller(...args);
export const discoverCompatibleProjects: JiraClient['discoverCompatibleProjects'] = (...args) =>
  activeJiraClient.discoverCompatibleProjects(...args);
export const discoverCompatibleProjectById: JiraClient['discoverCompatibleProjectById'] = (
  ...args
) => activeJiraClient.discoverCompatibleProjectById(...args);
export const createBoundIssue: JiraClient['createBoundIssue'] = (...args) =>
  activeJiraClient.createBoundIssue(...args);
export const bulkFetchLiveIssues: JiraClient['bulkFetchLiveIssues'] = (...args) =>
  activeJiraClient.bulkFetchLiveIssues(...args);
export const getLiveIssueDetailed: JiraClient['getLiveIssueDetailed'] = (...args) =>
  activeJiraClient.getLiveIssueDetailed(...args);
export const patchJiraIssue: JiraClient['patchJiraIssue'] = (...args) =>
  activeJiraClient.patchJiraIssue(...args);
export const transitionIssueToDoneIfPossible: JiraClient['transitionIssueToDoneIfPossible'] = (
  ...args
) => activeJiraClient.transitionIssueToDoneIfPossible(...args);
export const deleteExampleIssueIfSafe: JiraClient['deleteExampleIssueIfSafe'] = (...args) =>
  activeJiraClient.deleteExampleIssueIfSafe(...args);
