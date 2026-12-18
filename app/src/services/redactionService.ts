import type {
  BlockingPermit,
  DeviceLockSummary,
  SimulationResult,
} from '../domain/zeroenergy/types';
import type { JiraIssueLiveStatus } from '../handlers/resolverContract';

export const REDACTED_ISSUE_LABEL = '[Restricted Permit]';
export const REDACTED_WORKER_LABEL = 'Authorized Worker (Restricted)';

function isLiveIssueAccessible(
  liveIssues: Record<string, JiraIssueLiveStatus>,
  jiraIssueId?: string,
  issueKey?: string,
): boolean {
  if (jiraIssueId && liveIssues[jiraIssueId]) {
    return liveIssues[jiraIssueId].accessible === true;
  }
  if (issueKey && liveIssues[issueKey]) {
    return liveIssues[issueKey].accessible === true;
  }
  for (const status of Object.values(liveIssues)) {
    if (
      (jiraIssueId && status.issueId === jiraIssueId) ||
      (issueKey && status.issueKey === issueKey)
    ) {
      return status.accessible === true;
    }
  }
  // Fail-closed: unknown or missing visibility entry is treated as inaccessible.
  return false;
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
  return {
    ...simulation,
    newlyExposedPermits: simulation.newlyExposedPermits.map((bp) =>
      redactBlockingPermit(bp, liveIssues),
    ),
    allBlockingPermits: simulation.allBlockingPermits.map((bp) =>
      redactBlockingPermit(bp, liveIssues),
    ),
  };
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
    const anyAccessible = lock.issueKeys.some((key) =>
      isLiveIssueAccessible(liveIssues, undefined, key),
    );
    const mappedKeys = lock.issueKeys.map((key) => {
      if (isLiveIssueAccessible(liveIssues, undefined, key)) {
        return key;
      }
      restrictedKeys.push(key);
      return REDACTED_ISSUE_LABEL;
    });

    if (!anyAccessible) {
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

  return {
    ...summary,
    activePermitIds: [...summary.activePermitIds],
    activeIssueKeys,
    activePersonalLocks,
    releaseBlockReasons,
  };
}
