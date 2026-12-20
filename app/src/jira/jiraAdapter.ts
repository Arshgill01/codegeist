import { randomUUID } from 'node:crypto';
import api, { NeedsAuthenticationError, getAppContext, route } from '@forge/api';
import type { Route } from '@forge/api';
import { createJqlSharingLockHandler, jqlBackfeedHazardHandler, jqlUnverifiedIsolationHandler } from '../handlers/jqlFunctions';
import type { JqlFunctionClause } from '../handlers/jqlFunctions';
import type { JqlPrecomputedIndex } from '../storage/safetyStore';
import type { PresetPermitBlueprint } from '../domain/zeroenergy/fixtures';
import type { JiraPermitEntityProperty, PermitEvidenceReceipt, WorkflowGateStatus } from '../domain/zeroenergy/types';
import type {
  CompatibleProjectInfo,
  CurrentUserInfo,
  JiraIssueLiveStatus,
  JiraSearchCandidate,
} from '../handlers/resolverContract';

export const PERMIT_PROPERTY_KEY = 'com.zeroenergy.permit';
export const RECEIPT_COMMENT_PROPERTY_KEY = 'com.zeroenergy.receipt';
export const WORKFLOW_VALIDATOR_MODULE_KEY = 'ze-proof-gate';
const RECEIPT_HEADING_PREFIX = 'ZeroEnergy Evidence Receipt — ';
const RECEIPT_FOOTER_MARKER = 'Authoritative record: ZeroEnergy SHA-256 audit ledger';
const DEFAULT_APP_UUID = '3cb16b03-18e1-4c7d-b278-2c47a0098622';
const NEEDS_AUTHENTICATION_ERR_CODE = 'NEEDS_AUTHENTICATION_ERR';

type AdfNode = Record<string, unknown>;
const adfText = (text: string, marks?: string[]): AdfNode =>
  marks?.length ? { type: 'text', text, marks: marks.map((type) => ({ type })) } : { type: 'text', text };
const adfField = (label: string, value: string, code = false): AdfNode => ({
  type: 'listItem',
  content: [{ type: 'paragraph', content: [adfText(`${label}: `, ['strong']), adfText(value || '—', code ? ['code'] : undefined)] }],
});

const MILESTONE_TITLES: Record<PermitEvidenceReceipt['milestone'], string> = {
  ZERO_ENERGY_VERIFIED: 'Zero Energy Verified (OSHA 1910.147(d)(6))',
  WORK_ACTIVE: 'Work Authorized — WORK_ACTIVE (OSHA 1910.147(d)(5)(ii))',
  SHIFT_HANDOVER_COMPLETED: 'Zero-Gap Shift Handover (OSHA 1910.147(f)(4))',
  EMERGENCY_LOCK_REMOVAL_E3: 'Emergency Lock Removal (OSHA 1910.147(e)(3))',
  RESTORED: 'Equipment Restored (OSHA 1910.147(e))',
};

/** Deterministic Atlassian Document Format rendering of a statutory permit evidence receipt. */
export function buildPermitEvidenceAdf(receipt: PermitEvidenceReceipt): AdfNode {
  const alert = receipt.milestone === 'EMERGENCY_LOCK_REMOVAL_E3';
  return {
    type: 'doc',
    version: 1,
    content: [
      { type: 'heading', attrs: { level: 3 }, content: [adfText(`ZeroEnergy Evidence Receipt — ${MILESTONE_TITLES[receipt.milestone]}`)] },
      {
        type: 'panel',
        attrs: { panelType: alert ? 'warning' : 'success' },
        content: [{
          type: 'paragraph',
          content: [adfText(`${receipt.issueKey} · ${receipt.targetNodeId} · ${receipt.effectiveState} · ${receipt.lockCount} personal lock(s) · zero energy ${receipt.zeroEnergyVerified ? 'verified' : 'NOT verified'}`)],
        }],
      },
      {
        type: 'bulletList',
        content: [
          adfField('Receipt', receipt.receiptId, true),
          adfField('Recorded by', `${receipt.actorDisplayName} at ${receipt.occurredAt}`),
          adfField('Isolators', receipt.isolatorIds.join(', ')),
          ...receipt.evidence.map((e) => adfField(`Meter ${e.meterId}`, `${e.reading} ${e.unit} at ${e.measuredAt} (${e.instrumentId})`)),
          adfField('Menger isolation proof', receipt.proofDigest ?? 'not certified', true),
          adfField('Audit event', `#${receipt.eventSequence} ${receipt.eventHash}`, true),
          adfField('Previous hash', receipt.previousHash, true),
          adfField('Snapshot revision', String(receipt.snapshotRevision)),
          adfField('Topology hash', receipt.topologyHash, true),
          ...receipt.notes.map((note) => adfField('Note', note)),
        ],
      },
      { type: 'paragraph', content: [adfText('Authoritative record: ZeroEnergy SHA-256 audit ledger (this comment is a non-authoritative receipt).', ['em'])] },
    ],
  };
}

const DISCOVERY_WAVE_SIZE = 4;
const CLEANUP_WAVE_SIZE = 4;
const EXAMPLE_PREFIX = '[ZeroEnergy Example]';
const BULKFETCH_BATCH_SIZE = 100;

const REQUIRED_PROJECT_PERMISSIONS = [
  'BROWSE_PROJECTS',
  'CREATE_ISSUES',
  'EDIT_ISSUES',
  'TRANSITION_ISSUES',
] as const;

const ALL_CHECKED_PERMISSIONS = [
  'BROWSE_PROJECTS',
  'CREATE_ISSUES',
  'EDIT_ISSUES',
  'SCHEDULE_ISSUES',
  'TRANSITION_ISSUES',
] as const;

const STANDARD_SUPPLIED_CREATE_FIELDS = new Set([
  'project',
  'issuetype',
  'summary',
  'description',
  'reporter',
]);

export class JiraRateLimitError extends Error {
  readonly retryAfterSeconds: number;
  constructor(message: string, retryAfterSeconds: number) {
    super(message);
    this.name = 'JiraRateLimitError';
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export class JiraHttpError extends Error {
  readonly status: number;
  readonly bodyText: string;
  constructor(status: number, message: string, bodyText = '') {
    super(message);
    this.name = 'JiraHttpError';
    this.status = status;
    this.bodyText = bodyText;
  }
}

export interface JiraHttpResponse {
  ok: boolean;
  status: number;
  statusText: string;
  headers: {
    get(name: string): string | null;
  };
  json(): Promise<unknown>;
  text(): Promise<string>;
}

export interface JiraHttpRequest {
  path: string;
  routeObj: Route;
  method?: string;
  headers?: Record<string, string>;
  body?: string;
}

export type JiraRequestDriver = (req: JiraHttpRequest) => Promise<JiraHttpResponse>;

/**
 * Default production request driver backed exclusively by Forge `api.asUser().requestJira(...)`.
 * Never silently escalates `asUser()` to `asApp()`.
 */
export const defaultJiraRequestDriver: JiraRequestDriver = async (req) => {
  return api.asUser().requestJira(req.routeObj, {
    method: req.method,
    headers: req.headers,
    body: req.body,
  });
};

/**
 * Detects Forge OAuth consent / `NEEDS_AUTHENTICATION_ERR` challenges so callers
 * always rethrow them cleanly instead of swallowing or downgrading auth.
 */
export function isForgeAuthChallenge(err: unknown): boolean {
  if (!err) return false;
  if (err instanceof NeedsAuthenticationError) return true;
  if (typeof err === 'object') {
    const obj = err as {
      name?: unknown;
      code?: unknown;
      errorCode?: unknown;
      message?: unknown;
      serviceKey?: unknown;
      cause?: unknown;
    };
    if (obj.name === 'NeedsAuthenticationError' || obj.name === NEEDS_AUTHENTICATION_ERR_CODE) return true;
    if (obj.code === NEEDS_AUTHENTICATION_ERR_CODE || obj.errorCode === NEEDS_AUTHENTICATION_ERR_CODE) return true;
    if (typeof obj.message === 'string') {
      if (
        obj.message.includes(NEEDS_AUTHENTICATION_ERR_CODE) ||
        obj.message.includes('NeedsAuthenticationError') ||
        obj.message.includes('Authentication required')
      ) {
        return true;
      }
    }
    if (obj.cause && obj.cause !== err && isForgeAuthChallenge(obj.cause)) {
      return true;
    }
  }
  return false;
}

function parseRetryAfterSeconds(headers: JiraHttpResponse['headers']): number {
  const raw = headers.get('retry-after') ?? headers.get('Retry-After');
  if (!raw) return 5;
  const trimmed = raw.trim();
  const numeric = Number(trimmed);
  if (Number.isFinite(numeric) && numeric >= 0) {
    return Math.max(1, Math.ceil(numeric));
  }
  const dateMs = Date.parse(trimmed);
  if (Number.isFinite(dateMs)) {
    return Math.max(1, Math.ceil((dateMs - Date.now()) / 1000));
  }
  return 5;
}

async function runInWaves<T, R>(items: T[], waveSize: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = [];
  for (let i = 0; i < items.length; i += waveSize) {
    const wave = items.slice(i, i + waveSize);
    const waveResults = await Promise.all(wave.map((item) => fn(item)));
    results.push(...waveResults);
  }
  return results;
}

function toAdfDocument(text: string): Record<string, unknown> {
  const paragraphs = text
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean);
  const content = (paragraphs.length > 0 ? paragraphs : [text || 'ZeroEnergy LOTO Maintenance Permit']).map((p) => ({
    type: 'paragraph',
    content: [{ type: 'text', text: p }],
  }));
  return {
    type: 'doc',
    version: 1,
    content,
  };
}

function escapeJqlString(raw: string): string {
  return raw.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

function isSafeProjectKey(projectKey: string): boolean {
  return /^[A-Za-z][A-Za-z0-9_]{0,31}$/.test(projectKey);
}

interface RawJiraProject {
  id: string;
  key: string;
  name: string;
  style?: string;
}

interface RawJiraIssueType {
  id: string;
  name: string;
  subtask?: boolean;
  hierarchyLevel?: number;
}

interface RawJiraCreateField {
  fieldId?: string;
  key?: string;
  name?: string;
  required?: boolean;
  hasDefaultValue?: boolean;
}

export interface RawJiraComment {
  id?: string;
  body?: unknown;
  properties?: Array<{ key?: string; value?: unknown }>;
}

function extractAdfPlainText(node: unknown, depth = 0): string {
  if (depth > 16 || node == null) return '';
  if (typeof node === 'string') return node;
  if (Array.isArray(node)) {
    return node.map((item) => extractAdfPlainText(item, depth + 1)).filter(Boolean).join('\n');
  }
  if (typeof node === 'object') {
    const rec = node as Record<string, unknown>;
    if (typeof rec.text === 'string') return rec.text;
    if (Array.isArray(rec.content)) {
      return rec.content.map((child) => extractAdfPlainText(child, depth + 1)).filter(Boolean).join('\n');
    }
  }
  return '';
}

/**
 * Returns true iff a Jira issue comment is solely a ZeroEnergy-authored ADF evidence receipt
 * (tagged with `com.zeroenergy.receipt` or matching ZeroEnergy's exact receipt heading + footer).
 */
export function isZeroEnergyReceiptComment(comment: RawJiraComment | undefined | null): boolean {
  if (!comment || typeof comment !== 'object') return false;
  if (Array.isArray(comment.properties)) {
    const hasReceiptProp = comment.properties.some(
      (prop) =>
        prop?.key === RECEIPT_COMMENT_PROPERTY_KEY &&
        prop.value != null &&
        (typeof prop.value === 'object' || (typeof prop.value === 'string' && prop.value.length > 0)),
    );
    if (hasReceiptProp) return true;
  }
  const text = extractAdfPlainText(comment.body).trim();
  return text.startsWith(RECEIPT_HEADING_PREFIX) && text.includes(RECEIPT_FOOTER_MARKER);
}

interface RawWorkflowValidator {
  id?: string;
  ruleKey?: string;
  parameters?: Record<string, string>;
}

interface RawWorkflowTransition {
  id?: string;
  name?: string;
  type?: string;
  toStatusReference?: string;
  to?: { statusReference?: string };
  validators?: RawWorkflowValidator[];
  [key: string]: unknown;
}

interface RawWorkflowStatus {
  id?: string;
  statusReference?: string;
  name?: string;
  statusCategory?: string;
  [key: string]: unknown;
}

interface RawJiraWorkflow {
  id?: string;
  name?: string;
  description?: string;
  version?: { id?: string; versionNumber?: number };
  statuses?: RawWorkflowStatus[];
  transitions?: RawWorkflowTransition[];
  [key: string]: unknown;
}

function isZeProofGateValidator(validator: RawWorkflowValidator | undefined | null): boolean {
  if (!validator || typeof validator !== 'object') return false;
  const haystack = [
    validator.ruleKey ?? '',
    validator.id ?? '',
    validator.parameters?.appKey ?? '',
    validator.parameters?.key ?? '',
  ].join(' ');
  return haystack.includes(WORKFLOW_VALIDATOR_MODULE_KEY);
}

function buildForgeValidatorParameters(extensionAri: string): Record<string, string> {
  return {
    key: extensionAri,
    config: '{}',
    id: randomUUID(),
    disabled: 'false',
    tag: '',
  };
}

function resolveDefaultProofGateRule(): { ruleKey: string; parameters: Record<string, string> } {
  let appId = DEFAULT_APP_UUID;
  let envId: string | undefined;
  try {
    const ctx = getAppContext();
    const appStr = ctx?.appAri?.toString?.() ?? '';
    const appMatch = appStr.match(/\/([^/]+)$/);
    if (appMatch?.[1]) appId = appMatch[1];
    const envStr = ctx?.environmentAri?.toString?.() ?? '';
    const envMatch = envStr.match(/\/([^/]+)$/);
    if (envMatch?.[1]) envId = envMatch[1];
  } catch {
    // Non-Forge test runtime: fall back to manifest app UUID.
  }
  const extensionAri = envId
    ? `ari:cloud:ecosystem::extension/${appId}/${envId}/static/${WORKFLOW_VALIDATOR_MODULE_KEY}`
    : `ari:cloud:ecosystem::extension/${appId}/static/${WORKFLOW_VALIDATOR_MODULE_KEY}`;
  return {
    ruleKey: 'forge:expression-validator',
    parameters: buildForgeValidatorParameters(extensionAri),
  };
}

function extractProofGateRuleFromCapabilities(
  payload: unknown,
): { ruleKey: string; parameters: Record<string, string> } | undefined {
  if (!payload || typeof payload !== 'object') return undefined;
  const candidates: Array<Record<string, unknown>> = [];
  const visit = (node: unknown, depth = 0) => {
    if (depth > 5 || node == null) return;
    if (Array.isArray(node)) {
      for (const item of node) visit(item, depth + 1);
      return;
    }
    if (typeof node === 'object') {
      const rec = node as Record<string, unknown>;
      if (typeof rec.ruleKey === 'string' || typeof rec.id === 'string') {
        candidates.push(rec);
      }
      for (const val of Object.values(rec)) {
        if (val && typeof val === 'object') visit(val, depth + 1);
      }
    }
  };
  visit(payload);
  for (const item of candidates) {
    const ruleKey = typeof item.ruleKey === 'string' ? item.ruleKey : '';
    const id = typeof item.id === 'string' ? item.id : '';
    const name = typeof item.name === 'string' ? item.name : '';
    const params =
      item.parameters && typeof item.parameters === 'object' && !Array.isArray(item.parameters)
        ? (item.parameters as Record<string, unknown>)
        : undefined;
    const paramAppKey = typeof params?.appKey === 'string' ? params.appKey : undefined;
    const paramKey = typeof params?.key === 'string' ? params.key : undefined;
    const matches =
      ruleKey.includes(WORKFLOW_VALIDATOR_MODULE_KEY) ||
      id.includes(WORKFLOW_VALIDATOR_MODULE_KEY) ||
      (paramAppKey?.includes(WORKFLOW_VALIDATOR_MODULE_KEY) ?? false) ||
      (paramKey?.includes(WORKFLOW_VALIDATOR_MODULE_KEY) ?? false) ||
      name.toLowerCase().includes('zeroenergy zero-energy proof gate');
    if (!matches) continue;
    const resolvedRuleKey = ruleKey || 'forge:expression-validator';
    const extensionAri =
      (paramKey?.includes(WORKFLOW_VALIDATOR_MODULE_KEY) ? paramKey : undefined) ??
      (id.includes(WORKFLOW_VALIDATOR_MODULE_KEY) ? id : undefined) ??
      (paramAppKey?.includes(WORKFLOW_VALIDATOR_MODULE_KEY) ? paramAppKey : undefined);
    if (extensionAri) {
      return {
        ruleKey: resolvedRuleKey,
        parameters: buildForgeValidatorParameters(extensionAri),
      };
    }
    if (resolvedRuleKey === 'forge:expression-validator') {
      return resolveDefaultProofGateRule();
    }
  }
  return undefined;
}

interface RawBulkIssue {
  id: string;
  key: string;
  fields?: {
    summary?: string;
    status?: {
      name?: string;
      statusCategory?: { key?: string };
    };
    duedate?: string | null;
    subtasks?: unknown[];
    issuelinks?: unknown[];
    comment?: { total?: number; comments?: RawJiraComment[] };
    project?: { key?: string };
  };
}

export class JiraAdapter {
  private readonly driver: JiraRequestDriver;

  constructor(driver: JiraRequestDriver = defaultJiraRequestDriver) {
    this.driver = driver;
  }

  private async request(
    routeObj: Route,
    init?: { method?: string; headers?: Record<string, string>; body?: unknown },
  ): Promise<JiraHttpResponse> {
    const headers: Record<string, string> = {
      Accept: 'application/json',
      ...(init?.headers ?? {}),
    };
    let bodyStr: string | undefined;
    if (init?.body !== undefined) {
      headers['Content-Type'] = 'application/json';
      bodyStr = JSON.stringify(init.body);
    }

    let response: JiraHttpResponse;
    try {
      response = await this.driver({
        path: routeObj.value,
        routeObj,
        method: init?.method ?? 'GET',
        headers,
        body: bodyStr,
      });
    } catch (err) {
      if (isForgeAuthChallenge(err)) {
        throw err;
      }
      throw err;
    }

    if (response.status === 429) {
      const retryAfterSeconds = parseRetryAfterSeconds(response.headers);
      throw new JiraRateLimitError(
        `Jira REST API rate limited on ${routeObj.value}. Retry after ${retryAfterSeconds}s.`,
        retryAfterSeconds,
      );
    }

    return response;
  }

  private async requestJson<T>(
    routeObj: Route,
    init?: { method?: string; headers?: Record<string, string>; body?: unknown },
  ): Promise<T> {
    const res = await this.request(routeObj, init);
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new JiraHttpError(
        res.status,
        `Jira API ${init?.method ?? 'GET'} ${routeObj.value} failed (${res.status} ${res.statusText})`,
        text,
      );
    }
    if (res.status === 204) {
      return undefined as T;
    }
    return (await res.json()) as T;
  }

  async getCurrentUser(): Promise<CurrentUserInfo> {
    const data = await this.requestJson<{
      accountId: string;
      displayName: string;
      avatarUrls?: Record<string, string>;
    }>(route`/rest/api/3/myself`);

    return {
      accountId: data.accountId,
      displayName: data.displayName || data.accountId,
      avatarUrl: data.avatarUrls?.['48x48'] ?? data.avatarUrls?.['32x32'],
    };
  }

  async discoverCompatibleProjects(): Promise<{
    projects: CompatibleProjectInfo[];
    filteredNotes: string[];
  }> {
    const searchParams = new URLSearchParams({
      maxResults: '50',
      orderBy: 'name',
    });
    const payload = await this.requestJson<{ values?: RawJiraProject[] }>(
      route`/rest/api/3/project/search?${searchParams}`,
    );
    const allProjects = Array.isArray(payload?.values) ? payload.values : [];

    const compatible: CompatibleProjectInfo[] = [];
    const filteredNotes: string[] = [];

    const evaluated = await runInWaves(allProjects, DISCOVERY_WAVE_SIZE, async (proj) => {
      try {
        const permParams = new URLSearchParams({
          projectKey: proj.key,
          permissions: ALL_CHECKED_PERMISSIONS.join(','),
        });
        const permResp = await this.requestJson<{
          permissions?: Record<string, { havePermission?: boolean }>;
        }>(route`/rest/api/3/mypermissions?${permParams}`);
        const perms = permResp?.permissions ?? {};

        const missingRequired = REQUIRED_PROJECT_PERMISSIONS.filter(
          (permKey) => !perms[permKey]?.havePermission,
        );
        if (missingRequired.length > 0) {
          return {
            ok: false as const,
            note: `${proj.key} (${proj.name}): skipped — missing permission(s): ${missingRequired.join(', ')}.`,
          };
        }

        const hasSchedulePermission = Boolean(perms.SCHEDULE_ISSUES?.havePermission);

        const typesResp = await this.requestJson<{
          issueTypes?: RawJiraIssueType[];
          values?: RawJiraIssueType[];
        }>(route`/rest/api/3/issue/createmeta/${proj.key}/issuetypes`);

        const rawTypes = typesResp?.issueTypes ?? typesResp?.values ?? [];
        const baseTypes = rawTypes.filter(
          (it) => !it.subtask && (it.hierarchyLevel === undefined || it.hierarchyLevel === 0),
        );

        // Prefer standard "Task" first, then remaining base issue types.
        const orderedTypes = [...baseTypes].sort((a, b) => {
          const aIsTask = a.name.trim().toLowerCase() === 'task' ? 0 : 1;
          const bIsTask = b.name.trim().toLowerCase() === 'task' ? 0 : 1;
          return aIsTask - bIsTask;
        });

        for (const issueType of orderedTypes) {
          const fieldsResp = await this.requestJson<{
            fields?: RawJiraCreateField[];
            values?: RawJiraCreateField[];
          }>(route`/rest/api/3/issue/createmeta/${proj.key}/issuetypes/${issueType.id}`);
          const fields = fieldsResp?.fields ?? fieldsResp?.values ?? [];

          const extraRequired = fields.filter((f) => {
            if (!f.required || f.hasDefaultValue) return false;
            const fid = (f.fieldId ?? f.key ?? '').toLowerCase();
            return fid !== '' && !STANDARD_SUPPLIED_CREATE_FIELDS.has(fid);
          });

          if (extraRequired.length === 0) {
            const hasDueDateField = fields.some((f) => (f.fieldId ?? f.key) === 'duedate');
            return {
              ok: true as const,
              project: {
                id: String(proj.id),
                key: proj.key,
                name: proj.name,
                style: proj.style ?? 'classic',
                issueTypeId: String(issueType.id),
                issueTypeName: issueType.name,
                supportsDueDate: hasSchedulePermission && hasDueDateField,
              },
              note: !hasSchedulePermission
                ? `${proj.key}: SCHEDULE_ISSUES unavailable — SIMOPS due-date sync disabled (permit properties remain enabled).`
                : undefined,
            };
          }
        }

        return {
          ok: false as const,
          note: `${proj.key} (${proj.name}): skipped — no standard issue type without extra required custom fields.`,
        };
      } catch (err) {
        if (isForgeAuthChallenge(err) || err instanceof JiraRateLimitError) {
          throw err;
        }
        return {
          ok: false as const,
          note: `${proj.key} (${proj.name}): skipped — metadata check failed (${err instanceof Error ? err.message : String(err)}).`,
        };
      }
    });

    for (const item of evaluated) {
      if (item.ok) {
        compatible.push(item.project);
        if (item.note) filteredNotes.push(item.note);
      } else if (item.note) {
        filteredNotes.push(item.note);
      }
    }

    return { projects: compatible, filteredNotes };
  }

  async searchIssues(query: string, projectKey?: string): Promise<JiraSearchCandidate[]> {
    const trimmed = query.trim();
    const validProject = projectKey && isSafeProjectKey(projectKey) ? projectKey : undefined;

    const pickerParams = new URLSearchParams({
      query: trimmed,
      showSubTasks: 'false',
    });
    if (validProject) {
      pickerParams.set('currentProjectId', validProject);
      pickerParams.set('currentJQL', `project = "${validProject}"`);
    }

    const clauses: string[] = [];
    if (validProject) {
      clauses.push(`project = "${validProject}"`);
    }
    if (trimmed.length > 0) {
      const escaped = escapeJqlString(trimmed);
      if (/^[A-Za-z][A-Za-z0-9_]*-\d+$/.test(trimmed)) {
        clauses.push(`(key = "${trimmed.toUpperCase()}" OR text ~ "${escaped}")`);
      } else {
        clauses.push(`text ~ "${escaped}"`);
      }
    }
    const jql = `${clauses.length > 0 ? `${clauses.join(' AND ')} ` : ''}ORDER BY updated DESC`;

    const [pickerResult, jqlResult] = await Promise.all([
      this.request(route`/rest/api/3/issue/picker?${pickerParams}`)
        .then(async (res) => (res.ok ? ((await res.json()) as { sections?: Array<{ issues?: Array<{ id?: number | string; key?: string; summaryText?: string; summary?: string }> }> }) : undefined))
        .catch((err) => {
          if (isForgeAuthChallenge(err) || err instanceof JiraRateLimitError) throw err;
          return undefined;
        }),
      this.request(route`/rest/api/3/search/jql`, {
        method: 'POST',
        body: {
          jql,
          maxResults: 20,
          fields: ['summary', 'status', 'project'],
        },
      })
        .then(async (res) => (res.ok ? ((await res.json()) as { issues?: RawBulkIssue[] }) : undefined))
        .catch((err) => {
          if (isForgeAuthChallenge(err) || err instanceof JiraRateLimitError) throw err;
          return undefined;
        }),
    ]);

    const byKey = new Map<string, JiraSearchCandidate>();

    for (const issue of jqlResult?.issues ?? []) {
      const key = issue.key;
      if (!key) continue;
      byKey.set(key, {
        issueId: String(issue.id),
        issueKey: key,
        summary: issue.fields?.summary ?? key,
        projectKey: issue.fields?.project?.key ?? key.split('-')[0] ?? '',
        statusName: issue.fields?.status?.name ?? 'Unknown',
      });
    }

    for (const section of pickerResult?.sections ?? []) {
      for (const issue of section.issues ?? []) {
        const key = issue.key;
        if (!key || byKey.has(key)) continue;
        byKey.set(key, {
          issueId: issue.id !== undefined ? String(issue.id) : key,
          issueKey: key,
          summary: issue.summaryText ?? issue.summary ?? key,
          projectKey: validProject ?? key.split('-')[0] ?? '',
          statusName: 'Unknown',
        });
      }
    }

    return [...byKey.values()];
  }

  async getIssue(issueIdOrKey: string): Promise<JiraIssueLiveStatus> {
    const params = new URLSearchParams({ fields: 'summary,status,duedate,project' });
    const res = await this.request(route`/rest/api/3/issue/${issueIdOrKey}?${params}`);

    if (res.status === 403) {
      return {
        issueId: issueIdOrKey,
        issueKey: issueIdOrKey,
        summary: '',
        statusName: 'Restricted',
        statusCategoryKey: 'undefined',
        accessible: false,
        errorCode: 'FORBIDDEN',
      };
    }
    if (res.status === 404) {
      return {
        issueId: issueIdOrKey,
        issueKey: issueIdOrKey,
        summary: '',
        statusName: 'Not Found',
        statusCategoryKey: 'undefined',
        accessible: false,
        errorCode: 'NOT_FOUND',
      };
    }
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new JiraHttpError(res.status, `Failed to fetch Jira issue ${issueIdOrKey} (${res.status})`, text);
    }

    const issue = (await res.json()) as RawBulkIssue;
    return {
      issueId: String(issue.id),
      issueKey: issue.key,
      summary: issue.fields?.summary ?? '',
      statusName: issue.fields?.status?.name ?? 'Unknown',
      statusCategoryKey: issue.fields?.status?.statusCategory?.key ?? 'undefined',
      dueDate: issue.fields?.duedate ?? null,
      accessible: true,
    };
  }

  async bulkFetchLiveIssues(issueIdsOrKeys: string[]): Promise<Record<string, JiraIssueLiveStatus>> {
    const unique = [...new Set(issueIdsOrKeys.filter((v) => typeof v === 'string' && v.length > 0))];
    if (unique.length === 0) return {};

    const results: Record<string, JiraIssueLiveStatus> = {};

    for (let i = 0; i < unique.length; i += BULKFETCH_BATCH_SIZE) {
      const batch = unique.slice(i, i + BULKFETCH_BATCH_SIZE);
      const res = await this.request(route`/rest/api/3/issue/bulkfetch`, {
        method: 'POST',
        body: {
          issueIdsOrKeys: batch,
          fields: ['summary', 'status', 'duedate'],
        },
      });

      if (res.status === 404 || res.status === 405) {
        // Graceful fallback if bulkfetch endpoint is unavailable on an older mock/stub.
        const fetched = await runInWaves(batch, DISCOVERY_WAVE_SIZE, async (idOrKey) => ({
          reqKey: idOrKey,
          status: await this.getIssue(idOrKey),
        }));
        for (const item of fetched) {
          results[item.reqKey] = item.status;
        }
        continue;
      }

      if (res.status === 403) {
        for (const idOrKey of batch) {
          results[idOrKey] = {
            issueId: idOrKey,
            issueKey: idOrKey,
            summary: '',
            statusName: 'Restricted',
            statusCategoryKey: 'undefined',
            accessible: false,
            errorCode: 'FORBIDDEN',
          };
        }
        continue;
      }

      if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new JiraHttpError(res.status, `Jira bulkfetch failed (${res.status})`, text);
      }

      const payload = (await res.json()) as {
        issues?: RawBulkIssue[];
        issueErrors?: Array<{ issueIdOrKey?: string; status?: number }>;
      };
      const issues = payload?.issues ?? [];
      const errorStatusByKey = new Map<string, number>();
      for (const ie of payload?.issueErrors ?? []) {
        if (ie.issueIdOrKey && typeof ie.status === 'number') {
          errorStatusByKey.set(ie.issueIdOrKey, ie.status);
        }
      }

      for (const reqId of batch) {
        const matched = issues.find((item) => String(item.id) === reqId || item.key === reqId);
        if (matched) {
          results[reqId] = {
            issueId: String(matched.id),
            issueKey: matched.key,
            summary: matched.fields?.summary ?? '',
            statusName: matched.fields?.status?.name ?? 'Unknown',
            statusCategoryKey: matched.fields?.status?.statusCategory?.key ?? 'undefined',
            dueDate: matched.fields?.duedate ?? null,
            accessible: true,
          };
        } else {
          const errStatus = errorStatusByKey.get(reqId);
          results[reqId] = {
            issueId: reqId,
            issueKey: reqId,
            summary: '',
            statusName: errStatus === 404 ? 'Not Found' : 'Restricted',
            statusCategoryKey: 'undefined',
            accessible: false,
            errorCode: errStatus === 404 ? 'NOT_FOUND' : 'FORBIDDEN',
          };
        }
      }
    }

    return results;
  }

  // Only app-owned precomputations use app auth. All issue reads and writes use the user driver.
  async refreshJqlPrecomputations(index: JqlPrecomputedIndex): Promise<void> {
    try {
      const app = api.asApp();
      const sharingLock = createJqlSharingLockHandler({ getJqlIndex: async () => index });
      let startAt = 0;
      while (true) {
        const page = await app.requestJira(route`/rest/api/3/jql/function/computation?startAt=${startAt}`,
          { method: 'GET', headers: { Accept: 'application/json' } });
        if (!page.ok) return;
        const data = await page.json() as {
          values: (JqlFunctionClause & { id: string; value?: string })[];
          isLast: boolean;
        };
        const values: { id: string; value: string }[] = [];
        for (const clause of data.values) {
          const handler = clause.functionName === 'zeroEnergySharingLock' ? sharingLock :
            clause.functionName === 'zeroEnergyBackfeedHazard' ? jqlBackfeedHazardHandler :
            clause.functionName === 'zeroEnergyUnverifiedIsolation' ? jqlUnverifiedIsolationHandler : undefined;
          if (!handler) continue;
          const result = await handler({ clause });
          if ('jql' in result && result.jql !== clause.value) values.push({ id: clause.id, value: result.jql });
        }
        if (values.length) {
          const updated = await app.requestJira(route`/rest/api/3/jql/function/computation`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ values }),
          });
          if (!updated.ok) return;
        }
        if (data.isLast !== false || !data.values.length) return;
        startAt += data.values.length;
      }
    } catch {
      // An unavailable precomputation endpoint cannot roll back the safety command.
    }
  }

  async createPresetIssues(
    projectKey: string,
    issueTypeId: string,
    blueprints: PresetPermitBlueprint[],
    propertiesByPermitId: Record<string, JiraPermitEntityProperty>,
  ): Promise<Array<{ permitId: string; jiraIssueId: string; issueKey: string }>> {
    const results = await Promise.allSettled(
      blueprints.map(async (bp) => {
        const prop = propertiesByPermitId[bp.permitId];
        const body: Record<string, unknown> = {
          fields: {
            project: { key: projectKey },
            issuetype: { id: issueTypeId },
            summary: bp.summary.startsWith(EXAMPLE_PREFIX) ? bp.summary : `${EXAMPLE_PREFIX} ${bp.summary}`,
            description: toAdfDocument(bp.description),
          },
        };
        if (prop) {
          body.properties = [{ key: PERMIT_PROPERTY_KEY, value: prop }];
        }

        const created = await this.requestJson<{ id: string; key: string }>(
          route`/rest/api/3/issue`,
          { method: 'POST', body },
        );

        return {
          permitId: bp.permitId,
          jiraIssueId: String(created.id),
          issueKey: created.key,
        };
      }),
    );
    const created = results.flatMap(result => result.status === 'fulfilled' ? [result.value] : []);
    const failure = results.find(result => result.status === 'rejected');
    if (failure) {
      await Promise.allSettled(created.map(issue =>
        this.request(route`/rest/api/3/issue/${issue.jiraIssueId}`, { method: 'DELETE' })));
      throw failure.reason;
    }
    return created;
  }

  /**
   * Attempts to auto-wire the `ze-proof-gate` Jira workflow validator onto transitions entering
   * In Progress for the seeded project + issue type. Always degrades cleanly and non-fatally to
   * `FALLBACK_DRIFT_ONLY` when the caller lacks Jira workflow-admin permissions or the workflow
   * cannot be modified.
   */
  async ensureWorkflowProofGate(opts: {
    projectKey: string;
    projectId?: string;
    issueTypeId: string;
  }): Promise<WorkflowGateStatus> {
    try {
      let projectId = opts.projectId;
      if (!projectId) {
        const projRes = await this.request(route`/rest/api/3/project/${opts.projectKey}`);
        if (!projRes.ok) {
          return {
            attached: false,
            mode: 'FALLBACK_DRIFT_ONLY',
            detail: `Could not resolve project ${opts.projectKey} metadata (${projRes.status}); DRIFT_DETECTED monitoring remains active.`,
          };
        }
        const proj = (await projRes.json()) as { id?: string };
        projectId = proj?.id ? String(proj.id) : undefined;
      }

      if (!projectId) {
        return {
          attached: false,
          mode: 'FALLBACK_DRIFT_ONLY',
          detail: `Project ${opts.projectKey} returned no numeric ID; DRIFT_DETECTED monitoring remains active.`,
        };
      }

      const wfRes = await this.request(route`/rest/api/3/workflows`, {
        method: 'POST',
        body: {
          projectAndIssueTypes: [{ projectId, issueTypeId: opts.issueTypeId }],
        },
      });
      if (wfRes.status === 401 || wfRes.status === 403) {
        return {
          attached: false,
          mode: 'FALLBACK_DRIFT_ONLY',
          detail: `Caller lacks Jira workflow-admin permission (${wfRes.status}) on ${opts.projectKey}; DRIFT_DETECTED monitoring remains active.`,
        };
      }
      if (!wfRes.ok) {
        return {
          attached: false,
          mode: 'FALLBACK_DRIFT_ONLY',
          detail: `Workflow inspection unavailable on ${opts.projectKey} (${wfRes.status}); DRIFT_DETECTED monitoring remains active.`,
        };
      }

      const wfPayload = (await wfRes.json()) as {
        workflows?: RawJiraWorkflow[];
        statuses?: RawWorkflowStatus[];
      };
      const workflow = Array.isArray(wfPayload?.workflows) ? wfPayload.workflows[0] : undefined;
      if (!workflow || !Array.isArray(workflow.transitions)) {
        return {
          attached: false,
          mode: 'FALLBACK_DRIFT_ONLY',
          detail: `No editable workflow found for ${opts.projectKey} (issue type ${opts.issueTypeId}); DRIFT_DETECTED monitoring remains active.`,
        };
      }

      const topStatuses = Array.isArray(wfPayload.statuses) ? wfPayload.statuses : [];
      const allStatuses = [...topStatuses, ...(Array.isArray(workflow.statuses) ? workflow.statuses : [])];
      const gatedStatusRefs = new Set<string>();
      for (const st of allStatuses) {
        const ref = st.statusReference ?? st.id;
        if (!ref) continue;
        const cat = String(st.statusCategory ?? '').toUpperCase();
        const name = String(st.name ?? '');
        if (
          cat === 'IN_PROGRESS' ||
          cat === 'INDETERMINATE' ||
          cat === 'DONE' ||
          /\b(in\s*progress|work\s*in\s*progress|done|complete|resolved)\b/i.test(name)
        ) {
          gatedStatusRefs.add(ref);
        }
      }

      const targetTransitionIndices: number[] = [];
      for (let i = 0; i < workflow.transitions.length; i += 1) {
        const tr = workflow.transitions[i];
        const trType = String(tr.type ?? '').toUpperCase();
        if (trType === 'INITIAL') continue;
        const toRef = tr.toStatusReference ?? tr.to?.statusReference;
        const name = String(tr.name ?? '');
        if (
          (toRef && gatedStatusRefs.has(toRef)) ||
          (!/^create$/i.test(name) && /\b(in\s*progress|work\s*in\s*progress|start\s*(work|progress)|done|complete|resolve)\b/i.test(name))
        ) {
          targetTransitionIndices.push(i);
        }
      }

      if (targetTransitionIndices.length === 0) {
        return {
          attached: false,
          mode: 'FALLBACK_DRIFT_ONLY',
          workflowName: workflow.name,
          detail: `Workflow "${workflow.name ?? workflow.id ?? 'default'}" has no In Progress or Done transition to gate; DRIFT_DETECTED monitoring remains active.`,
        };
      }

      const transitionNames = targetTransitionIndices.map(
        (idx) => workflow.transitions![idx].name ?? `transition-${workflow.transitions![idx].id ?? idx}`,
      );

      const alreadyWired = targetTransitionIndices.every((idx) =>
        (workflow.transitions![idx].validators ?? []).some(isZeProofGateValidator),
      );
      if (alreadyWired) {
        return {
          attached: true,
          mode: 'EXISTING',
          workflowName: workflow.name,
          transitionNames,
          detail: `ze-proof-gate already active on "${workflow.name ?? 'project workflow'}" (${transitionNames.join(', ')}).`,
        };
      }

      let ruleSpec = resolveDefaultProofGateRule();
      try {
        const capParams = new URLSearchParams({ projectId, issueTypeId: opts.issueTypeId });
        const capRes = await this.request(route`/rest/api/3/workflows/capabilities?${capParams}`);
        if (capRes.ok) {
          const capJson = await capRes.json();
          const discovered = extractProofGateRuleFromCapabilities(capJson);
          if (discovered) ruleSpec = discovered;
        }
      } catch (capErr) {
        if (isForgeAuthChallenge(capErr)) throw capErr;
      }

      const updatedTransitions = workflow.transitions.map((tr, idx) => {
        if (!targetTransitionIndices.includes(idx)) return tr;
        const existing = Array.isArray(tr.validators) ? tr.validators : [];
        if (existing.some(isZeProofGateValidator)) return tr;
        return {
          ...tr,
          validators: [
            ...existing,
            {
              ruleKey: ruleSpec.ruleKey,
              parameters: { ...ruleSpec.parameters, id: randomUUID() },
            },
          ],
        };
      });

      // Strip read-only fields (scope, name, isEditable, deprecated) rejected by /rest/api/3/workflows/update.
      const cleanStatuses = topStatuses.map((s) => ({
        ...(s.id ? { id: s.id } : {}),
        name: s.name ?? '',
        description: typeof s.description === 'string' ? s.description : '',
        statusCategory: s.statusCategory ?? 'TODO',
        statusReference: s.statusReference ?? s.id ?? '',
      }));
      const cleanWorkflowStatuses = (workflow.statuses ?? []).map((s) => ({
        statusReference: s.statusReference ?? s.id ?? '',
        ...(s.layout ? { layout: s.layout } : {}),
        ...(s.properties ? { properties: s.properties } : {}),
      }));
      const cleanWorkflowPayload: Record<string, unknown> = {
        id: workflow.id,
        version: workflow.version,
        ...(typeof workflow.description === 'string' ? { description: workflow.description } : {}),
        ...(workflow.startPointLayout ? { startPointLayout: workflow.startPointLayout } : {}),
        ...(workflow.loopedTransitionContainerLayout
          ? { loopedTransitionContainerLayout: workflow.loopedTransitionContainerLayout }
          : {}),
        statuses: cleanWorkflowStatuses,
        transitions: updatedTransitions,
      };

      const updateRes = await this.request(route`/rest/api/3/workflows/update`, {
        method: 'POST',
        body: {
          statuses: cleanStatuses,
          workflows: [cleanWorkflowPayload],
        },
      });

      if (updateRes.ok) {
        return {
          attached: true,
          mode: 'AUTO_WIRED',
          workflowName: workflow.name,
          transitionNames,
          detail: `Auto-wired ze-proof-gate onto "${workflow.name ?? 'project workflow'}" (${transitionNames.join(', ')}).`,
        };
      }

      const errSnippet = (await updateRes.text().catch(() => '')).replace(/\s+/g, ' ').slice(0, 160);
      return {
        attached: false,
        mode: 'FALLBACK_DRIFT_ONLY',
        workflowName: workflow.name,
        detail: `Workflow update declined (${updateRes.status}${errSnippet ? `: ${errSnippet}` : ''}) on "${workflow.name ?? opts.projectKey}"; DRIFT_DETECTED monitoring remains active.`,
      };
    } catch (err) {
      if (isForgeAuthChallenge(err)) throw err;
      return {
        attached: false,
        mode: 'FALLBACK_DRIFT_ONLY',
        detail: `Workflow gate auto-wiring skipped (${err instanceof Error ? err.message : String(err)}); DRIFT_DETECTED monitoring remains active.`,
      };
    }
  }

  private async hasOnlyZeroEnergyReceiptComments(
    issueId: string,
    commentField: { total?: number; comments?: RawJiraComment[] } | undefined,
  ): Promise<boolean> {
    const total = commentField?.total ?? 0;
    if (total <= 0) return true;

    const inlineComments = Array.isArray(commentField?.comments) ? commentField.comments : undefined;
    if (inlineComments && inlineComments.length === total && inlineComments.every(isZeroEnergyReceiptComment)) {
      return true;
    }

    const collected: RawJiraComment[] = [];
    let startAt = 0;
    const maxPages = 5;
    for (let page = 0; page < maxPages && collected.length < total; page += 1) {
      const params = new URLSearchParams({
        expand: 'properties',
        startAt: String(startAt),
        maxResults: '100',
      });
      const res = await this.request(route`/rest/api/3/issue/${issueId}/comment?${params}`);
      if (!res.ok) {
        return false;
      }
      const data = (await res.json()) as { comments?: RawJiraComment[]; total?: number };
      const batch = Array.isArray(data?.comments) ? data.comments : [];
      if (batch.length === 0) break;
      collected.push(...batch);
      startAt += batch.length;
    }

    return collected.length >= total && collected.every(isZeroEnergyReceiptComment);
  }

  async deleteOrUnbindIssues(
    issues: Array<{ jiraIssueId: string; issueKey: string; isExample: boolean }>,
  ): Promise<{ deletedIssueKeys: string[]; unboundIssueKeys: string[]; skippedIssueKeys: string[] }> {
    const deletedIssueKeys: string[] = [];
    const unboundIssueKeys: string[] = [];
    const skippedIssueKeys: string[] = [];

    if (issues.length === 0) {
      return { deletedIssueKeys, unboundIssueKeys, skippedIssueKeys };
    }

    // Step 1: Bulk-fetch issues first to inspect subtasks & issuelinks safely.
    const liveById = new Map<string, RawBulkIssue>();
    const allIds = issues.map((i) => i.jiraIssueId);
    for (let i = 0; i < allIds.length; i += BULKFETCH_BATCH_SIZE) {
      const batch = allIds.slice(i, i + BULKFETCH_BATCH_SIZE);
      const res = await this.request(route`/rest/api/3/issue/bulkfetch`, {
        method: 'POST',
        body: {
          issueIdsOrKeys: batch,
          fields: ['summary', 'subtasks', 'issuelinks', 'comment'],
        },
      });
      if (res.ok) {
        const data = (await res.json()) as { issues?: RawBulkIssue[] };
        for (const item of data?.issues ?? []) {
          liveById.set(String(item.id), item);
          liveById.set(item.key, item);
        }
      } else if (res.status !== 403 && res.status !== 404) {
        const text = await res.text().catch(() => '');
        throw new JiraHttpError(res.status, `Bulk fetch during cleanup failed (${res.status})`, text);
      }
    }

    // Step 2: Process in parallel waves of 4 — NEVER delete user-bound or human-modified tickets.
    // Example issues whose comments are solely ZeroEnergy's own ADF evidence receipts delete cleanly.
    const outcomes = await runInWaves(issues, CLEANUP_WAVE_SIZE, async (issue) => {
      const live = liveById.get(issue.jiraIssueId) ?? liveById.get(issue.issueKey);
      if (!live) {
        return { kind: 'skipped' as const, key: issue.issueKey };
      }

      const subtaskCount = Array.isArray(live.fields?.subtasks) ? live.fields.subtasks.length : 0;
      const linkCount = Array.isArray(live.fields?.issuelinks) ? live.fields.issuelinks.length : 0;
      const eligibleExample =
        issue.isExample === true &&
        Boolean(live.fields?.summary?.startsWith(EXAMPLE_PREFIX)) &&
        subtaskCount === 0 &&
        linkCount === 0;
      const safeToDelete =
        eligibleExample &&
        (await this.hasOnlyZeroEnergyReceiptComments(issue.jiraIssueId, live.fields?.comment));

      if (safeToDelete) {
        const delRes = await this.request(route`/rest/api/3/issue/${issue.jiraIssueId}`, {
          method: 'DELETE',
        });
        if (delRes.ok || delRes.status === 204 || delRes.status === 404) {
          return { kind: 'deleted' as const, key: issue.issueKey };
        }
        // Fallback to unbinding if user lacks DELETE_ISSUES permission.
        if (delRes.status === 403) {
          const propRes = await this.request(
            route`/rest/api/3/issue/${issue.jiraIssueId}/properties/${PERMIT_PROPERTY_KEY}`,
            { method: 'DELETE' },
          );
          if (propRes.ok || propRes.status === 204 || propRes.status === 404) {
            return { kind: 'unbound' as const, key: issue.issueKey };
          }
          return { kind: 'skipped' as const, key: issue.issueKey };
        }
        return { kind: 'skipped' as const, key: issue.issueKey };
      }

      // User-bound or user-modified ticket: ONLY delete ZeroEnergy entity property!
      const propRes = await this.request(
        route`/rest/api/3/issue/${issue.jiraIssueId}/properties/${PERMIT_PROPERTY_KEY}`,
        { method: 'DELETE' },
      );
      if (propRes.ok || propRes.status === 204 || propRes.status === 404) {
        return { kind: 'unbound' as const, key: issue.issueKey };
      }
      return { kind: 'skipped' as const, key: issue.issueKey };
    });

    for (const outcome of outcomes) {
      if (outcome.kind === 'deleted') deletedIssueKeys.push(outcome.key);
      else if (outcome.kind === 'unbound') unboundIssueKeys.push(outcome.key);
      else skippedIssueKeys.push(outcome.key);
    }

    return { deletedIssueKeys, unboundIssueKeys, skippedIssueKeys };
  }

  async getIssueProperty(issueIdOrKey: string): Promise<JiraPermitEntityProperty | undefined> {
    const res = await this.request(
      route`/rest/api/3/issue/${issueIdOrKey}/properties/${PERMIT_PROPERTY_KEY}`,
    );
    if (res.status === 404) {
      return undefined;
    }
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new JiraHttpError(
        res.status,
        `Failed to read ${PERMIT_PROPERTY_KEY} on ${issueIdOrKey} (${res.status})`,
        text,
      );
    }
    const payload = (await res.json()) as { value?: JiraPermitEntityProperty };
    return payload?.value;
  }

  async setIssueProperty(issueIdOrKey: string, value: JiraPermitEntityProperty): Promise<void> {
    const res = await this.request(
      route`/rest/api/3/issue/${issueIdOrKey}/properties/${PERMIT_PROPERTY_KEY}`,
      {
        method: 'PUT',
        body: value,
      },
    );
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new JiraHttpError(
        res.status,
        `Failed to write ${PERMIT_PROPERTY_KEY} on ${issueIdOrKey} (${res.status})`,
        text,
      );
    }
  }

  async deleteIssueProperty(issueIdOrKey: string): Promise<void> {
    const res = await this.request(
      route`/rest/api/3/issue/${issueIdOrKey}/properties/${PERMIT_PROPERTY_KEY}`,
      { method: 'DELETE' },
    );
    if (res.status === 404 || res.status === 204 || res.ok) {
      return;
    }
    const text = await res.text().catch(() => '');
    throw new JiraHttpError(
      res.status,
      `Failed to delete ${PERMIT_PROPERTY_KEY} on ${issueIdOrKey} (${res.status})`,
      text,
    );
  }

  /**
   * Posts a deterministic ADF evidence receipt comment as the user (existing `write:jira-work` scope).
   * The receipt ID is stored as a comment property so retries can be correlated.
   */
  async postPermitEvidenceComment(issueIdOrKey: string, receipt: PermitEvidenceReceipt): Promise<{ commentId?: string }> {
    const res = await this.request(route`/rest/api/3/issue/${issueIdOrKey}/comment`, {
      method: 'POST',
      body: {
        body: buildPermitEvidenceAdf(receipt),
        properties: [{ key: RECEIPT_COMMENT_PROPERTY_KEY, value: { receiptId: receipt.receiptId, milestone: receipt.milestone } }],
      },
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new JiraHttpError(res.status, `Failed to post evidence receipt on ${issueIdOrKey} (${res.status})`, text);
    }
    const payload = (await res.json().catch(() => ({}))) as { id?: string };
    return payload?.id ? { commentId: String(payload.id) } : {};
  }

  async updateIssueDueDate(issueIdOrKey: string, dueDate: string): Promise<void> {
    const res = await this.request(route`/rest/api/3/issue/${issueIdOrKey}`, {
      method: 'PUT',
      body: {
        fields: {
          duedate: dueDate,
        },
      },
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new JiraHttpError(
        res.status,
        `Failed to update duedate on ${issueIdOrKey} (${res.status})`,
        text,
      );
    }
  }
}

export const defaultJiraAdapter = new JiraAdapter();
