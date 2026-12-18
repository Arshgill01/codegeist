import type {
  AuditEventRecord,
  BlockingPermit,
  SimopsPlan,
  SiteSnapshot,
  DeviceLockSummary,
  SimulationResult,
} from '../domain/zeroenergy/types';
import type { JiraIssueLiveStatus, SiteViewPayload } from '../handlers/resolverContract';

export const REDACTED_ISSUE_LABEL = '[Restricted Permit]';
export const REDACTED_WORKER_LABEL = 'Authorized Worker (Restricted)';

function isLiveIssueAccessible(
  liveIssues: Record<string, JiraIssueLiveStatus>,
  jiraIssueId?: string,
  issueKey?: string,
): boolean {
  if (jiraIssueId) {
    const live = liveIssues[jiraIssueId];
    return live?.accessible === true && live.issueId === jiraIssueId;
  }
  return Object.values(liveIssues).some(status => status.accessible === true && status.issueKey === issueKey);
}

// Some legacy permit, lock and claim IDs embed Jira keys. Preserve distinct references
// across maps and arrays even when several restricted tickets share one device.
function maskReferences<T>(value: T, keys: string[]): T {
  if (!keys.length) return value;
  const aliases = [...new Set(keys)].sort((a, b) => b.length - a.length || a.localeCompare(b));
  function mask(text: string) {
    for (const [i, key] of aliases.entries()) text = text.split(key).join('restricted-' + (i + 1));
    return text;
  }
  function visit(item: unknown): unknown {
    if (typeof item === 'string') return mask(item);
    if (Array.isArray(item)) return item.map(visit);
    if (!item || typeof item !== 'object') return item;
    return Object.fromEntries(Object.entries(item).map(([key, val]) => [mask(key), visit(val)]));
  }
  return visit(value) as T;
}

function sanitizeText(
  text: string,
  restrictedKeys: string[],
  restrictedNames: string[],
): string {
  let out = text;
  for (const key of restrictedKeys) {
    if (key) {
      out = out.split(key).join(REDACTED_ISSUE_LABEL);
    }
  }
  for (const name of restrictedNames) {
    if (name) {
      out = out.split(name).join(REDACTED_WORKER_LABEL);
    }
  }
  return out;
}

function redactBlockingPermit(
  permit: BlockingPermit,
  liveIssues: Record<string, JiraIssueLiveStatus>,
): BlockingPermit {
  if (isLiveIssueAccessible(liveIssues, permit.jiraIssueId, permit.issueKey)) {
    return {
      ...permit,
      redacted: false,
      lockIds: [...permit.lockIds],
      holderAccountIds: [...permit.holderAccountIds],
      holderDisplayNames: [...permit.holderDisplayNames],
      witnesses: [...permit.witnesses],
      reasons: [...permit.reasons],
    };
  }

  const restrictedKeys = [permit.issueKey];
  const restrictedNames = permit.holderDisplayNames;

  return {
    ...permit,
    issueKey: REDACTED_ISSUE_LABEL,
    redacted: true,
    lockIds: [...permit.lockIds],
    holderAccountIds: permit.holderAccountIds.map(() => 'restricted'),
    holderDisplayNames: permit.holderDisplayNames.map(() => REDACTED_WORKER_LABEL),
    witnesses: [...permit.witnesses],
    reasons: permit.reasons.map((r) => sanitizeText(r, restrictedKeys, restrictedNames)),
  };
}

/**
 * Fail-closed 403/404 redaction for counterfactual switch simulations.
 * Preserves `decision: 'BLOCKED'`, accurate blocking permit counts, lock counts,
 * and physical energy witness paths while redacting inaccessible Jira issue keys
 * and holder display names.
 */
export function redactSimulationForUser(
  simulation: SimulationResult,
  liveIssues: Record<string, JiraIssueLiveStatus>,
): SimulationResult {
  const restricted = [...simulation.newlyExposedPermits, ...simulation.allBlockingPermits]
    .filter(p => !isLiveIssueAccessible(liveIssues, p.jiraIssueId, p.issueKey));
  return maskReferences({
    ...simulation,
    newlyExposedPermits: simulation.newlyExposedPermits.map((bp) =>
      redactBlockingPermit(bp, liveIssues),
    ),
    allBlockingPermits: simulation.allBlockingPermits.map((bp) =>
      redactBlockingPermit(bp, liveIssues),
    ),
  }, restricted.map(p => p.issueKey));
}

/**
 * Fail-closed 403/404 redaction for Group Lockbox device summaries.
 * Preserves exact `lockCount`, `canReleaseEquipmentLock`, and permit/lock counts
 * while masking restricted issue keys and holder identities.
 */
export function redactDeviceLockSummaryForUser(
  summary: DeviceLockSummary,
  liveIssues: Record<string, JiraIssueLiveStatus>,
): DeviceLockSummary {
  const restrictedKeys: string[] = [];
  const restrictedNames: string[] = [];

  const activeIssueKeys = summary.activeIssueKeys.map((key) => {
    if (isLiveIssueAccessible(liveIssues, undefined, key)) {
      return key;
    }
    restrictedKeys.push(key);
    return REDACTED_ISSUE_LABEL;
  });

  const activePersonalLocks = summary.activePersonalLocks.map((lock) => {
    const allAccessible = lock.issueKeys.length > 0 && lock.issueKeys.every((key) =>
      isLiveIssueAccessible(liveIssues, undefined, key),
    );
    const mappedKeys = lock.issueKeys.map((key) => {
      if (isLiveIssueAccessible(liveIssues, undefined, key)) {
        return key;
      }
      restrictedKeys.push(key);
      return REDACTED_ISSUE_LABEL;
    });

    if (!allAccessible) {
      restrictedNames.push(lock.holderDisplayName);
      return {
        ...lock,
        holderAccountId: 'restricted',
        holderDisplayName: REDACTED_WORKER_LABEL,
        permitIds: [...lock.permitIds],
        issueKeys: mappedKeys,
      };
    }

    return {
      ...lock,
      permitIds: [...lock.permitIds],
      issueKeys: mappedKeys,
    };
  });

  const releaseBlockReasons = summary.releaseBlockReasons.map((reason) =>
    sanitizeText(reason, restrictedKeys, restrictedNames),
  );

  return maskReferences({
    ...summary,
    activePermitIds: [...summary.activePermitIds],
    activeIssueKeys,
    activePersonalLocks,
    releaseBlockReasons,
  }, restrictedKeys);
}

export function redactSimopsPlan(
  plan: SimopsPlan, snapshot: SiteSnapshot, live: Record<string, JiraIssueLiveStatus>,
): SimopsPlan {
  const restricted = Object.values(snapshot.permits)
    .filter(p => !isLiveIssueAccessible(live, p.jiraIssueId)).map(p => p.issueKey);
  const key = (value: string) => restricted.includes(value) ? REDACTED_ISSUE_LABEL : value;
  const allocation = (a: SimopsPlan['before'][number]) => ({ ...a, issueKey: key(a.issueKey) });
  const conflict = (c: SimopsPlan['initialConflicts'][number]) => ({
    ...c, issueKeyA: key(c.issueKeyA), issueKeyB: key(c.issueKeyB),
    reason: sanitizeText(c.reason, restricted, []),
  });
  return maskReferences({
    ...plan, before: plan.before.map(allocation), after: plan.after.map(allocation),
    initialConflicts: plan.initialConflicts.map(conflict), repairedConflicts: plan.repairedConflicts.map(conflict),
  }, restricted);
}

export function redactSiteViewForUser(view: SiteViewPayload): SiteViewPayload {
  const { snapshot, liveJiraIssues: live } = view;
  const restricted = Object.values(snapshot.permits).filter(p => !isLiveIssueAccessible(live, p.jiraIssueId));
  const keys = restricted.map(p => p.issueKey);
  const ids = new Set(restricted.map(p => p.id));
  const meters = new Set(restricted.flatMap(p => p.scope.requiredMeterIds));
  const result = structuredClone(view);
  result.liveJiraIssues = Object.fromEntries(Object.entries(live).filter(([id]) => isLiveIssueAccessible(live, id)));
  result.simopsPlan = redactSimopsPlan(view.simopsPlan, snapshot, live);
  for (const p of restricted) {
    const permit = result.snapshot.permits[p.id];
    permit.issueKey = permit.summary = REDACTED_ISSUE_LABEL;
    permit.authorizedWorkerIds = [];
    permit.coordinatorId = 'restricted';
    result.permitEvaluations[p.id].issueKey = REDACTED_ISSUE_LABEL;
  }
  for (const claim of Object.values(result.snapshot.claims)) {
    if (!ids.has(claim.permitId)) continue;
    claim.workerAccountId = 'restricted';
    const lock = result.snapshot.personalLocks[claim.personalLockId];
    if (lock) {
      lock.holderAccountId = 'restricted';
      lock.holderDisplayName = REDACTED_WORKER_LABEL;
    }
  }
  for (const [id, entries] of Object.entries(result.snapshot.meters)) {
    for (const e of entries) {
      if ('permitId' in e ? ids.has(String(e.permitId)) : meters.has(id)) {
        e.verifiedBy = 'restricted';
        e.verifiedByName = REDACTED_WORKER_LABEL;
      }
    }
  }
  for (const [id, summary] of Object.entries(view.deviceLocks)) {
    result.deviceLocks[id] = redactDeviceLockSummaryForUser(summary, result.liveJiraIssues);
  }
  for (const draft of result.stagedDrafts) {
    if (draft.issueKey && !isLiveIssueAccessible(result.liveJiraIssues, undefined, draft.issueKey)) {
      draft.issueKey = draft.rationale = REDACTED_ISSUE_LABEL;
      draft.stagedBy = 'restricted';
      draft.payload = {};
    }
  }
  return maskReferences(result, keys);
}

export function redactAuditEvents(events: AuditEventRecord[], restrictedKeys: string[]): AuditEventRecord[] {
  const result = structuredClone(events);
  for (const { body } of result) {
    if (body.issueKey && restrictedKeys.includes(body.issueKey)) {
      body.issueKey = body.summary = REDACTED_ISSUE_LABEL;
      body.actor = 'restricted';
      body.actorDisplayName = REDACTED_WORKER_LABEL;
      body.commandId = 'restricted-' + body.sequence;
      delete body.details;
    } else if (Array.isArray(body.details?.createdIssueKeys)) {
      body.details.createdIssueKeys = body.details.createdIssueKeys.map(key =>
        restrictedKeys.includes(key) ? REDACTED_ISSUE_LABEL : key);
    }
  }
  return maskReferences(result, restrictedKeys);
}
