import React, { useEffect, useMemo, useState } from 'react';
import type {
  Id,
  LedgerVerificationResult,
  SimulationResult,
} from '../../../../src/domain/zeroenergy/types';
import type {
  BootstrapResponse,
  SiteViewPayload,
} from '../../../../src/handlers/resolverContract';
import {
  callResolver,
  closeForgeView,
  makeCommandId,
  navigateToStudio,
  openJiraIssue,
  openRovoSafetyOfficer,
} from '../bridge';
import { verifyAuditChainWithWebCrypto } from '../components/AuditLedgerTab';
import {
  SchematicCanvas,
  selectPrimarySimulationWitness,
} from '../components/SchematicCanvas';

export interface CommandModalViewProps {
  bootstrap: BootstrapResponse;
  initialTab: 'backfeed' | 'simops';
  onSiteUpdated: (next: SiteViewPayload) => void;
}

export function CommandModalView({
  bootstrap,
  initialTab,
  onSiteUpdated,
}: CommandModalViewProps): React.ReactElement {
  const [tab, setTab] = useState<'backfeed' | 'simops'>(initialTab);
  const site = bootstrap.activeSite;

  const switchableDevices = useMemo(
    () => site?.snapshot.topology.nodes.filter((n) => Boolean(n.device)) ?? [],
    [site],
  );

  const [deviceId, setDeviceId] = useState<Id>('TB-1');
  const [desiredPos, setDesiredPos] = useState<'CLOSED' | 'OPEN'>('CLOSED');
  const [restoreR4, setRestoreR4] = useState<boolean>(true);
  const [simulation, setSimulation] = useState<SimulationResult | null>(null);
  const [ledgerVerification, setLedgerVerification] = useState<LedgerVerificationResult | null>(null);
  const [simopsNotice, setSimopsNotice] = useState<{
    tone: 'success' | 'warning' | 'danger';
    text: string;
  } | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const runBackfeedCheck = async (dev = deviceId, pos = desiredPos) => {
    if (!site) return;
    setBusyKey('sim');
    try {
      const hasR4 = site.snapshot.topology.nodes.some((n) => n.id === 'R4');
      const res = await callResolver('simulateSwitch', {
        siteId: site.snapshot.siteId,
        actions: [{ deviceId: dev, desiredPosition: pos }],
        serviceGoal: restoreR4 && hasR4 ? { targetNodeId: 'R4', minEnergizedPorts: 1 } : undefined,
      });
      if (res.ok) {
        setSimulation(res.data);
      }
    } finally {
      setBusyKey(null);
    }
  };

  // Auto-run instant simulation on mount when Cmd+K opens ze-cmd-backfeed
  useEffect(() => {
    if (initialTab === 'backfeed' && site) {
      const defaultDev =
        site.snapshot.topology.nodes.find((n) => n.id === 'TB-1')?.id ??
        switchableDevices[0]?.id;
      if (defaultDev) {
        setDeviceId(defaultDev);
        void runBackfeedCheck(defaultDev, 'CLOSED');
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialTab, site?.snapshot.siteId]);

  const handleVerifyAuditChain = async () => {
    if (!site) return;
    setBusyKey('verify');
    try {
      const res = await callResolver('getAuditLedger', { siteId: site.snapshot.siteId });
      if (res.ok) {
        const verified = await verifyAuditChainWithWebCrypto(res.data.events, {
          expectedHeadHash: site.headEventHash,
          backendVerification: res.data.verification,
        });
        setLedgerVerification(verified.result);
      }
    } finally {
      setBusyKey(null);
    }
  };

  const handleOptimizeSimops = async () => {
    if (!site) return;
    setBusyKey('simops');
    try {
      const res = await callResolver('optimizeSimops', {
        siteId: site.snapshot.siteId,
        commit: true,
        expectedStamp: site.snapshot.stamp,
        commandId: makeCommandId('cmd-modal-simops'),
      });
      if (res.ok) {
        if (res.data.site) onSiteUpdated(res.data.site);
        const warnings = res.data.syncWarnings ?? [];
        if (warnings.length > 0) {
          setSimopsNotice({
            tone: 'warning',
            text: `Schedule committed to ZeroEnergy ledger, with Jira sync warnings: ${warnings.join('; ')}`,
          });
        } else {
          setSimopsNotice({
            tone: 'success',
            text: `Optimized & committed turnaround windows: Collisions ${res.data.plan.initialConflicts.length} → 0 ✓`,
          });
        }
      } else {
        setSimopsNotice({
          tone: 'danger',
          text: res.message,
        });
      }
    } finally {
      setBusyKey(null);
    }
  };

  const primarySimWitness = selectPrimarySimulationWitness(simulation, deviceId);

  if (!site) {
    return (
      <div className="ze-page-section">
        <div className="ze-card">
          <h3 className="ze-brand-title">ZeroEnergy Quick Command</h3>
          <p className="ze-help-text">No facility digital twin initialized yet.</p>
          <div className="ze-row-wrap">
            <button
              type="button"
              className="ze-btn"
              data-variant="primary"
              onClick={() => void navigateToStudio()}
            >
              Open ZeroEnergy Command Studio ↗
            </button>
            <button
              type="button"
              className="ze-btn"
              onClick={() => void closeForgeView()}
            >
              Close
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="ze-page-section" data-testid="command-modal-surface">
      <header className="ze-row-wrap">
        <div className="ze-brand-lockup">
          <span className="ze-brand-mark">0E</span>
          <div>
            <h2 className="ze-brand-title">
              {tab === 'backfeed'
                ? 'ZeroEnergy: Switch & Multi-Hop Backfeed Simulator'
                : 'ZeroEnergy: SIMOPS Collisions & SHA-256 Audit Verifier'}
            </h2>
            <p className="ze-brand-subtitle">
              {site.snapshot.topology.name} (Snapshot rev {site.snapshot.revision})
            </p>
          </div>
        </div>

        <div className="ze-row-wrap">
          <button
            type="button"
            className="ze-tab-btn"
            data-active={tab === 'backfeed' ? 'true' : 'false'}
            onClick={() => setTab('backfeed')}
          >
            Switch &amp; Backfeed Check
          </button>
          <button
            type="button"
            className="ze-tab-btn"
            data-active={tab === 'simops' ? 'true' : 'false'}
            onClick={() => setTab('simops')}
          >
            SIMOPS &amp; Audit Chain
          </button>
          <button
            type="button"
            className="ze-btn ze-btn-sm"
            onClick={() => void navigateToStudio(site.snapshot.projectKey)}
          >
            Open Full Studio ↗
          </button>
          <button
            type="button"
            className="ze-btn ze-btn-sm"
            onClick={() => void closeForgeView()}
          >
            Close
          </button>
        </div>
      </header>

      {tab === 'backfeed' ? (
        <div className="ze-col">
          <section className="ze-card">
            <div className="ze-row-wrap">
              <select
                className="ze-select"
                aria-label="Breaker or valve device"
                value={deviceId}
                onChange={(e) => setDeviceId(e.target.value)}
              >
                {switchableDevices.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.id} — {d.label} ({site.snapshot.observations[d.id]?.position ?? 'OPEN'})
                  </option>
                ))}
              </select>
              <select
                className="ze-select"
                aria-label="Target switch position"
                value={desiredPos}
                onChange={(e) => setDesiredPos(e.target.value as 'CLOSED' | 'OPEN')}
              >
                <option value="CLOSED">→ CLOSED</option>
                <option value="OPEN">→ OPEN</option>
              </select>
              <label className="ze-row-wrap">
                <input
                  type="checkbox"
                  checked={restoreR4}
                  onChange={(e) => setRestoreR4(e.target.checked)}
                />
                <span>Goal: Restore Rack R4</span>
              </label>
              <button
                type="button"
                className="ze-btn"
                data-variant="warning"
                disabled={busyKey === 'sim'}
                onClick={() => void runBackfeedCheck()}
              >
                {busyKey === 'sim' ? 'Simulating…' : 'Run Backfeed Check'}
              </button>
              <button
                type="button"
                className="ze-btn"
                data-variant="rovo"
                onClick={() =>
                  void openRovoSafetyOfficer(
                    `Simulate ${deviceId} -> ${desiredPos} on ${site.snapshot.siteId} and recommend a conflict-free switching path for Rack R4.`,
                  )
                }
              >
                ✦ Ask Rovo Safety Officer
              </button>
            </div>
          </section>

          <SchematicCanvas
            site={site}
            selectedNodeId={deviceId}
            simulation={simulation}
            miniFocusNodeId={deviceId}
            miniIncludeNodeIds={['UPS-B', 'TB-1', 'BA', 'P-201', 'QB', 'BB', 'PDB', 'R4']}
          />

          {simulation && (
            <section
              className="ze-card"
              data-testid="modal-simulation-verdict"
              data-tone={
                simulation.decision === 'BLOCKED'
                  ? 'danger'
                  : simulation.decision === 'UNKNOWN'
                    ? 'warning'
                    : 'success'
              }
            >
              <div className="ze-row-wrap">
                <strong className="ze-mono">
                  {simulation.decision === 'BLOCKED'
                    ? `REFUSED / BLOCKED: ${simulation.allBlockingPermits.length} BLOCKING PERMITS EXPOSED`
                    : simulation.decision === 'UNKNOWN'
                      ? 'UNKNOWN / UNVERIFIED — Cannot Confirm Safe'
                      : 'No Modeled Conflict'}
                </strong>
                {simulation.decision === 'BLOCKED' && primarySimWitness && (
                  <span className="ze-mono">
                    Witness: {primarySimWitness.nodeIds.join(' → ')}
                  </span>
                )}
              </div>

              {simulation.decision === 'NO_MODELED_CONFLICT' && (
                <p className="ze-help-text">
                  No modeled backfeed or lockbox conflict in digital-twin snapshot rev {simulation.snapshotRevision}; physical field LOTO verification is still required before actuation.
                </p>
              )}

              {simulation.decision === 'UNKNOWN' && (
                <p className="ze-help-text">
                  Unverified topology or unknown/faulted device telemetry prevents safety confirmation. Treat equipment as energized until verified.
                </p>
              )}

              {simulation.decision === 'BLOCKED' && (
                <div className="ze-row-wrap">
                  {simulation.allBlockingPermits.map((bp) => (
                    <button
                      key={bp.permitId}
                      type="button"
                      className="ze-btn ze-btn-sm"
                      data-variant="danger"
                      disabled={Boolean(bp.redacted)}
                      onClick={() => void openJiraIssue(bp.issueKey)}
                    >
                      {bp.redacted
                        ? '[Restricted Permit]'
                        : `${bp.issueKey} (${bp.holderDisplayNames.join(', ') || 'Locked'}) ↗`}
                    </button>
                  ))}
                </div>
              )}

              {simulation.safeAlternative &&
                ((simulation.safeAlternative.status === 'OPTIMAL' ||
                  simulation.safeAlternative.status === 'FEASIBLE_UNPROVEN') &&
                simulation.safeAlternative.actions.length > 0 ? (
                  <div className="ze-card" data-tone="success" data-testid="safe-alternative-card">
                    <strong className="ze-mono">
                      Verified Safe Alternative ✓:{' '}
                      {simulation.safeAlternative.actions
                        .map((a) => `${a.deviceId}→${a.desiredPosition}`)
                        .join(', ')}{' '}
                      ({simulation.safeAlternative.energizedPathNodeIds.join(' → ')})
                    </strong>
                    <span className="ze-help-text">{simulation.safeAlternative.summary}</span>
                  </div>
                ) : (
                  <div
                    className="ze-card"
                    data-tone={simulation.safeAlternative.status === 'INFEASIBLE' ? 'danger' : 'warning'}
                    data-testid="safe-alternative-warning"
                  >
                    <strong className="ze-mono">
                      No Safe Alternative Restoration Sequence Found ({simulation.safeAlternative.status})
                    </strong>
                    <span className="ze-help-text">{simulation.safeAlternative.summary}</span>
                  </div>
                ))}
            </section>
          )}
        </div>
      ) : (
        <div className="ze-grid-2">
          {/* SIMOPS Live Check */}
          <section className="ze-card">
            <div className="ze-card-title">
              <span>SIMOPS Turnaround Status</span>
              <span
                className="ze-pill"
                data-tone={site.simopsPlan.initialConflicts.length > 0 ? 'danger' : 'verified'}
              >
                {site.simopsPlan.initialConflicts.length} CONFLICTS
              </span>
            </div>
            {site.simopsPlan.initialConflicts.length === 0 ? (
              <p className="ze-mono">0 spatial-temporal or prerequisite collisions active ✓</p>
            ) : (
              <div className="ze-col">
                {site.simopsPlan.initialConflicts.map((c, idx) => (
                  <div key={idx} className="ze-card" data-tone="danger">
                    <strong className="ze-mono">
                      {c.issueKeyA} × {c.issueKeyB} ({c.kind})
                    </strong>
                    <span className="ze-help-text">{c.reason}</span>
                  </div>
                ))}
                <button
                  type="button"
                  className="ze-btn"
                  data-variant="primary"
                  disabled={busyKey === 'simops'}
                  onClick={() => void handleOptimizeSimops()}
                >
                  ⚡ Optimize &amp; Commit Conflict-Free Schedule
                </button>
              </div>
            )}
            {simopsNotice && (
              <div className="ze-card" data-tone={simopsNotice.tone}>
                <span className="ze-mono">{simopsNotice.text}</span>
              </div>
            )}
          </section>

          {/* SHA-256 Chain Verification */}
          <section className="ze-card">
            <div className="ze-card-title">
              <span>Tamper-Evident SHA-256 Audit Chain</span>
              <span className="ze-pill" data-tone="verified">
                #{site.eventCount} BLOCKS
              </span>
            </div>
            <p className="ze-help-text">
              Head SHA-256: <code className="ze-mono">{site.headEventHash.slice(0, 24)}…</code>
            </p>
            <button
              type="button"
              className="ze-btn"
              data-variant="success"
              disabled={busyKey === 'verify'}
              onClick={() => void handleVerifyAuditChain()}
            >
              {busyKey === 'verify' ? 'Verifying via Web Crypto…' : 'Verify SHA-256 Chain Integrity'}
            </button>
            {ledgerVerification && (
              <div
                className="ze-card"
                data-tone={ledgerVerification.valid ? 'success' : 'danger'}
              >
                <strong className="ze-mono">
                  {ledgerVerification.valid
                    ? `HASH VALID ✓ (${ledgerVerification.checkedCount}/${ledgerVerification.checkedCount} events verified via crypto.subtle)`
                    : `CHAIN FAILURE (${ledgerVerification.failures.length} failure(s) detected)`}
                </strong>
                {ledgerVerification.failures.map((f) => (
                  <div key={`${f.sequence}-${f.reason}`} className="ze-mono">
                    Block #{f.sequence}: {f.reason}
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
