import React, { useMemo } from 'react';
import type { BootstrapResponse } from '../../../../src/handlers/resolverContract';
import { navigateToStudio, openRovoSafetyOfficer } from '../bridge';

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
      if (p) return p;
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

  // Exact 5 dynamic lozenge states from specs/03 §3 Surface 4
  const lozenge = (() => {
    if ((ev?.backfeedCount ?? 0) > 0 || ev?.effectiveState === 'BACKFEED_BLOCKED') {
      return { label: 'BACKFEED HAZARD', tone: 'removed' as const };
    }
    if (ev?.zeroEnergyVerified) {
      return { label: 'ZERO ENERGY ✓', tone: 'success' as const };
    }
    if ((ev?.lockCount ?? 0) >= 2) {
      return { label: `SHARED LOCK (${ev?.lockCount})`, tone: 'new' as const };
    }
    if (ev?.effectiveState === 'UNKNOWN_UNVERIFIED' || !site.snapshot.topology.verified) {
      return { label: 'UNVERIFIED', tone: 'moved' as const };
    }
    return { label: 'ISOLATING', tone: 'inprogress' as const };
  })();

  return (
    <div className="ze-surface-compact">
      <div className="ze-context-card" data-testid="issue-context-card">
        <div className="ze-row">
          <span className="ze-mono">{permit.issueKey}</span>
          <span className="ze-pill" data-tone={lozenge.tone}>
            {lozenge.label}
          </span>
        </div>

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
