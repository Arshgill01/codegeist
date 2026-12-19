import React, { useMemo } from 'react';
import type { Id, Permit } from '../../../../src/domain/zeroenergy/types';
import type {
  BootstrapResponse,
  SiteViewPayload,
} from '../../../../src/handlers/resolverContract';
import { navigateToStudio, openRovoSafetyOfficer } from '../bridge';

export interface IssueContextLozengeView {
  label: string;
  tone: 'removed' | 'new' | 'success' | 'moved' | 'inprogress';
}

/**
 * Matches backend SafetyCommandService.resolveIssueContextStatus 1-to-1 (canonical 5-tier precedence):
 * 1. BACKFEED_BLOCKED || (permit.phase !== 'DRAFT' && permit.phase !== 'RESTORED' && backfeedCount > 0) -> Crimson BACKFEED HAZARD ('removed')
 * 2. zeroEnergyVerified && effectiveLockCount >= 2 -> Purple SHARED LOCK (N) ('new')
 * 3. zeroEnergyVerified -> Emerald ZERO ENERGY ✓ ('success')
 * 4. !ev || !topology.verified || UNKNOWN_UNVERIFIED || (ISOLATION_LOCKED && missingIsolationLocks.length === 0) -> Amber UNVERIFIED ('moved')
 * 5. Default (DRAFT, CLEARANCE_REQUESTED, or missing isolation locks) -> Blue ISOLATING ('inprogress')
 */
export function resolveFrontendIssueContextLozenge(
  site: SiteViewPayload,
  permit: Permit,
): IssueContextLozengeView {
  const ev = site.permitEvaluations[permit.id];
  const isProtectedPhase = permit.phase !== 'DRAFT' && permit.phase !== 'RESTORED';

  if (
    ev?.effectiveState === 'BACKFEED_BLOCKED' ||
    (isProtectedPhase && (ev?.backfeedCount ?? 0) > 0)
  ) {
    return { label: 'BACKFEED HAZARD', tone: 'removed' };
  }

  if (!ev) {
    return { label: 'UNVERIFIED', tone: 'moved' };
  }

  let maxSharedLockCount = 0;
  const reqDeviceIds = new Set<Id>([
    ...permit.scope.mandatoryDeviceIds,
    ...permit.isolationRequirements.map((r) => r.deviceId),
  ]);
  for (const devId of reqDeviceIds) {
    const dl = site.deviceLocks[devId];
    if (dl && dl.activePermitIds.length >= 2 && dl.lockCount >= 2) {
      if (dl.lockCount > maxSharedLockCount) {
        maxSharedLockCount = dl.lockCount;
      }
    }
  }
  const effectiveLockCount = Math.max(maxSharedLockCount, ev.lockCount);

  if (ev.zeroEnergyVerified && effectiveLockCount >= 2) {
    return { label: `SHARED LOCK (${effectiveLockCount})`, tone: 'new' };
  }

  if (ev.zeroEnergyVerified) {
    return { label: 'ZERO ENERGY ✓', tone: 'success' };
  }

  const missingIsolationLocks = ev.missingIsolators.filter((r) => r.purpose === 'ISOLATE');
  if (
    !site.snapshot.topology.verified ||
    ev.effectiveState === 'UNKNOWN_UNVERIFIED' ||
    (ev.effectiveState === 'ISOLATION_LOCKED' && missingIsolationLocks.length === 0)
  ) {
    return { label: 'UNVERIFIED', tone: 'moved' };
  }

  return { label: 'ISOLATING', tone: 'inprogress' };
}

export interface IssueContextViewProps {
  bootstrap: BootstrapResponse;
  issueKey: string;
}

export function IssueContextView({
  bootstrap,
  issueKey,
}: IssueContextViewProps): React.ReactElement {
  const site = bootstrap.activeSite;
  const permit = useMemo(() => {
    if (!site) return undefined;
    if (bootstrap.boundPermitForIssue?.permitId) {
      const p = site.snapshot.permits[bootstrap.boundPermitForIssue.permitId];
      if (
        p &&
        (p.issueKey === issueKey ||
          !Object.values(site.snapshot.permits).some((x) => x.issueKey === issueKey))
      ) {
        return p;
      }
    }
    return Object.values(site.snapshot.permits).find((p) => p.issueKey === issueKey);
  }, [site, bootstrap.boundPermitForIssue, issueKey]);

  if (!site || !permit) {
    return (
      <div className="ze-surface-compact">
        <div className="ze-context-card">
          <span className="ze-pill">NOT BOUND</span>
          <span className="ze-help-text">
            Issue {issueKey} has no active ZeroEnergy LOTO permit binding.
          </span>
          <button
            type="button"
            className="ze-btn ze-btn-sm"
            onClick={() => void navigateToStudio()}
          >
            Open Studio ↗
          </button>
        </div>
      </div>
    );
  }

  const ev = site.permitEvaluations[permit.id];
  const targetNode = site.snapshot.topology.nodes.find(
    (n) => n.id === permit.scope.targetNodeId,
  );
  const lozenge = resolveFrontendIssueContextLozenge(site, permit);
  const permitDriftAlert = (site.activeDriftAlerts ?? []).find(
    (a) => a.permitId === permit.id || a.issueKey === permit.issueKey,
  );

  return (
    <div className="ze-surface-compact">
      <div className="ze-context-card" data-testid="issue-context-card">
        <div className="ze-row">
          <span className="ze-mono">{permit.issueKey}</span>
          <span className="ze-pill" data-tone={lozenge.tone}>
            {lozenge.label}
          </span>
        </div>

        {permitDriftAlert && (
          <div className="ze-card" data-tone="danger">
            <span className="ze-help-text ze-mono">
              ⚠ Drift: {permitDriftAlert.summary}
            </span>
          </div>
        )}

        <div className="ze-kv-list">
          <span className="ze-kv-key">Equipment</span>
          <span className="ze-kv-val">
            {permit.scope.targetNodeId} ({targetNode?.kind ?? 'NODE'})
          </span>

          <span className="ze-kv-key">Zone</span>
          <span className="ze-kv-val">{permit.scope.zoneIds.join(', ') || '—'}</span>

          <span className="ze-kv-key">Group Locks</span>
          <span className="ze-kv-val">🔒 {ev?.lockCount ?? 0} Active</span>

          <span className="ze-kv-key">0.0 Metered</span>
          <span className="ze-kv-val">
            {ev?.zeroEnergyVerified ? 'VERIFIED ✓' : `Pending (${ev?.missingMeterIds.join(', ') || 'Bleed'})`}
          </span>

          <span className="ze-kv-key">Audit Hash</span>
          <span className="ze-kv-val" title={site.headEventHash}>
            {site.headEventHash.slice(0, 12)}…
          </span>
        </div>

        {ev && ev.blockingReasons.length > 0 && (
          <div className="ze-card" data-tone="warning">
            <span className="ze-help-text">{ev.blockingReasons[0]}</span>
          </div>
        )}

        <div className="ze-row-wrap">
          <button
            type="button"
            className="ze-btn ze-btn-sm"
            data-variant="primary"
            onClick={() => void navigateToStudio(site.snapshot.projectKey)}
          >
            Open Studio ↗
          </button>
          <button
            type="button"
            className="ze-btn ze-btn-sm"
            data-variant="rovo"
            onClick={() =>
              void openRovoSafetyOfficer(
                `Check zero-energy verification, residual bleed, and shared Group Lockbox locks for ${permit.issueKey} (${permit.scope.targetNodeId}).`,
              )
            }
          >
            ✦ Ask Rovo
          </button>
        </div>
      </div>
    </div>
  );
}
