import { canonicalJson } from '../domain/zeroenergy/canonical';
import { buildPermitEntityProperty, evaluatePermit } from '../domain/zeroenergy/permit';
import type { Id, SiteSnapshot } from '../domain/zeroenergy/types';
import type { JiraIssueLiveStatus } from '../handlers/resolverContract';
import { isForgeAuthChallenge } from './jiraAdapter';
import type { JiraAdapter } from './jiraAdapter';

const PROJECTION_WAVE_SIZE = 4;

export interface ProjectionResult {
  issueKey: string;
  status: 'SYNCED' | 'SYNC_CONFLICT' | 'SYNC_FAILED';
  reason?: string;
}

export interface ProjectionDependencies {
  evaluatePermitFn?: typeof evaluatePermit;
  buildPropertyFn?: typeof buildPermitEntityProperty;
}

/**
 * Guarded Jira projection for `com.zeroenergy.permit`:
 * 1. Verifies the live Jira issue (`asUser()`) ID & accessibility — from the caller's batched
 *    `bulkFetchLiveIssues` map when provided, otherwise with a single-issue fetch.
 * 2. Reads existing `com.zeroenergy.permit` baseline and refuses stale downgrades
 *    (existing `snapshotRevision > target.snapshotRevision`) or cross-site hijacks; skips identical writes.
 * 3. Writes `PUT /rest/api/3/issue/{id}/properties/com.zeroenergy.permit` (including the
 *    `gate` read by the native `ze-proof-gate` workflow validator). A 2xx PUT is authoritative,
 *    so no post-write re-read is issued.
 *
 * Auth challenges (`NEEDS_AUTHENTICATION_ERR`) are always rethrown. Non-auth Jira
 * failures return `SYNC_FAILED` / `SYNC_CONFLICT` without altering physical lock state.
 */
export async function projectPermitToJira(
  adapter: JiraAdapter,
  snapshot: SiteSnapshot,
  permitId: Id,
  auditHash: string,
  nowIso: string = new Date().toISOString(),
  deps?: ProjectionDependencies,
  liveIssues?: Record<string, JiraIssueLiveStatus>,
): Promise<ProjectionResult> {
  const permit = snapshot.permits[permitId];
  if (!permit) {
    return {
      issueKey: String(permitId),
      status: 'SYNC_FAILED',
      reason: `Permit ${permitId} not found in snapshot revision ${snapshot.revision}`,
    };
  }

  const evalFn = deps?.evaluatePermitFn ?? evaluatePermit;
  const buildPropFn = deps?.buildPropertyFn ?? buildPermitEntityProperty;

  try {
    const evaluation = evalFn(snapshot, permitId, { nowIso });
    const desired = buildPropFn(snapshot, evaluation, auditHash, nowIso);
    const targetProperty = {
      ...desired,
      snapshotRevision: snapshot.revision,
    };

    // Step 1: Verify live Jira issue accessibility and exact issue ID via asUser().
    const liveMap = liveIssues ?? await adapter.bulkFetchLiveIssues([permit.jiraIssueId]);
    const live = liveMap[permit.jiraIssueId];
    if (!live || !live.accessible) {
      return {
        issueKey: permit.issueKey,
        status: 'SYNC_FAILED',
        reason: `Jira issue ${permit.issueKey} is unavailable (${live?.errorCode ?? 'NOT_FOUND'})`,
      };
    }

    if (live.issueId !== permit.jiraIssueId) {
      return {
        issueKey: permit.issueKey,
        status: 'SYNC_CONFLICT',
        reason: `Jira issue ID mismatch: expected ${permit.jiraIssueId}, observed ${live.issueId}`,
      };
    }

    // Step 2: Check baseline com.zeroenergy.permit revision (refuse stale downgrade).
    const baseline = await adapter.getIssueProperty(permit.jiraIssueId);
    if (baseline) {
      if (baseline.siteId && baseline.siteId !== snapshot.siteId) {
        return {
          issueKey: permit.issueKey,
          status: 'SYNC_CONFLICT',
          reason: `Jira issue ${permit.issueKey} is bound to different site ${baseline.siteId}`,
        };
      }
      if (
        typeof baseline.snapshotRevision === 'number' &&
        baseline.snapshotRevision > targetProperty.snapshotRevision
      ) {
        return {
          issueKey: permit.issueKey,
          status: 'SYNC_CONFLICT',
          reason: `Refused stale Jira projection downgrade: live snapshotRevision ${baseline.snapshotRevision} > target ${targetProperty.snapshotRevision}`,
        };
      }
      if (
        baseline.snapshotRevision === targetProperty.snapshotRevision &&
        baseline.auditHash === targetProperty.auditHash &&
        baseline.permitState === targetProperty.permitState &&
        baseline.zeroEnergyVerified === targetProperty.zeroEnergyVerified &&
        baseline.lockCount === targetProperty.lockCount &&
        baseline.backfeedCount === targetProperty.backfeedCount &&
        baseline.hasActiveHazard === targetProperty.hasActiveHazard &&
        canonicalJson(baseline.gate ?? null) === canonicalJson(targetProperty.gate ?? null)
      ) {
        return {
          issueKey: permit.issueKey,
          status: 'SYNCED',
        };
      }
    }

    // Step 3: Write updated entity property (2xx is authoritative — no confirmation re-read).
    await adapter.setIssueProperty(permit.jiraIssueId, targetProperty);
    return {
      issueKey: permit.issueKey,
      status: 'SYNCED',
    };
  } catch (err) {
    if (isForgeAuthChallenge(err)) {
      throw err;
    }
    return {
      issueKey: permit.issueKey,
      status: 'SYNC_FAILED',
      reason: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Projects the given permits with ONE batched `bulkFetchLiveIssues` call for the whole run
 * (instead of one live fetch per permit), then guarded per-permit property writes in waves.
 */
export async function projectAllPermitsToJira(
  adapter: JiraAdapter,
  snapshot: SiteSnapshot,
  auditHash: string,
  nowIso: string = new Date().toISOString(),
  deps?: ProjectionDependencies,
  permitIds: Id[] = Object.keys(snapshot.permits).sort(),
): Promise<ProjectionResult[]> {
  const known = permitIds.filter((pid) => snapshot.permits[pid]);
  let liveIssues: Record<string, JiraIssueLiveStatus> = {};
  if (known.length) {
    try {
      liveIssues = await adapter.bulkFetchLiveIssues([...new Set(known.map((pid) => snapshot.permits[pid].jiraIssueId))]);
    } catch (err) {
      if (isForgeAuthChallenge(err)) throw err;
      const reason = err instanceof Error ? err.message : String(err);
      return permitIds.map((pid) => ({
        issueKey: snapshot.permits[pid]?.issueKey ?? String(pid),
        status: 'SYNC_FAILED' as const,
        reason: `Live Jira issue fetch failed: ${reason}`,
      }));
    }
  }
  const results: ProjectionResult[] = [];
  for (let i = 0; i < permitIds.length; i += PROJECTION_WAVE_SIZE) {
    const wave = permitIds.slice(i, i + PROJECTION_WAVE_SIZE);
    const waveResults = await Promise.all(
      wave.map((pid) => projectPermitToJira(adapter, snapshot, pid, auditHash, nowIso, deps, liveIssues)),
    );
    results.push(...waveResults);
  }
  return results;
}
