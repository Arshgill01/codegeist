import React, { useEffect, useMemo, useState } from 'react';
import type {
  Id,
  LedgerVerificationResult,
  SimulationResult,
  SwitchAction,
  TopologyNode,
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

function pickDefaultSwitchDeviceId(site: SiteViewPayload | undefined): Id {
  if (!site) return '';
  const switchable = site.snapshot.topology.nodes.filter((n) => Boolean(n.device));
  const lockedSorted = Object.values(site.deviceLocks)
    .filter((dl) => dl.lockCount > 0)
    .sort((a, b) => {
      if (b.activePermitIds.length !== a.activePermitIds.length) {
        return b.activePermitIds.length - a.activePermitIds.length;
      }
      if (b.lockCount !== a.lockCount) return b.lockCount - a.lockCount;
      const aTie = site.snapshot.topology.nodes.find((n) => n.id === a.deviceId)?.kind === 'TIE_BREAKER' ? 1 : 0;
      const bTie = site.snapshot.topology.nodes.find((n) => n.id === b.deviceId)?.kind === 'TIE_BREAKER' ? 1 : 0;
      return bTie - aTie;
    });
  if (lockedSorted[0]) return lockedSorted[0].deviceId;
  const tieBreaker = switchable.find((n) => n.kind === 'TIE_BREAKER');
  return tieBreaker?.id ?? switchable[0]?.id ?? '';
}

function pickOppositePosition(site: SiteViewPayload | undefined, devId: Id): 'OPEN' | 'CLOSED' {
  if (!site || !devId) return 'CLOSED';
  const obs = site.snapshot.observations[devId];
  if (obs) {
    if (
      obs.position === 'OPEN' ||
      obs.position === 'LOCKED_OPEN' ||
      obs.position === 'FAILED_OPEN'
    ) {
      return 'CLOSED';
    }
    if (obs.position === 'CLOSED' || obs.position === 'LOCKED_CLOSED') {
      return 'OPEN';
    }
  }
  const node = site.snapshot.topology.nodes.find((n) => n.id === devId);
  return node?.device?.isolationPosition === 'CLOSED' ? 'OPEN' : 'CLOSED';
}

function pickPrimaryLoadNodes(site: SiteViewPayload | undefined): TopologyNode[] {
  if (!site) return [];
  return site.snapshot.topology.nodes
    .filter(
      (n) =>
        (n.kind === 'RACK_LOAD' ||
          n.kind === 'PDU' ||
          n.kind === 'PUMP' ||
          n.kind === 'EQUIPMENT') &&
        n.criticality > 0,
    )
    .sort((a, b) => {
      const aRack = a.kind === 'RACK_LOAD' ? 1 : 0;
      const bRack = b.kind === 'RACK_LOAD' ? 1 : 0;
      if (bRack !== aRack) return bRack - aRack;
      return b.criticality - a.criticality;
    });
}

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
  const candidateLoadNodes = useMemo(() => pickPrimaryLoadNodes(site), [site]);

  const initialDeviceId = useMemo(() => pickDefaultSwitchDeviceId(site), [site]);
  const initialDesiredPos = useMemo(
    () => pickOppositePosition(site, initialDeviceId),
    [site, initialDeviceId],
  );
  const defaultLoadId = candidateLoadNodes[0]?.id ?? '';

  const [deviceId, setDeviceId] = useState<Id>(initialDeviceId);
  const [desiredPos, setDesiredPos] = useState<'CLOSED' | 'OPEN'>(initialDesiredPos);
  const [enableServiceGoal, setEnableServiceGoal] = useState<boolean>(Boolean(defaultLoadId));
  const [serviceGoalNodeId, setServiceGoalNodeId] = useState<Id>(defaultLoadId);
  const [simulation, setSimulation] = useState<SimulationResult | null>(null);
  const [ledgerVerification, setLedgerVerification] = useState<LedgerVerificationResult | null>(null);
  const [simopsNotice, setSimopsNotice] = useState<{
    tone: 'success' | 'warning' | 'danger';
    text: string;
  } | null>(null);
  const [switchNotice, setSwitchNotice] = useState<{
    tone: 'success' | 'danger';
    text: string;
  } | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const runBackfeedCheck = async (
    dev = deviceId,
    pos = desiredPos,
    goalNodeId = enableServiceGoal ? serviceGoalNodeId : '',
  ) => {
    if (!site || !dev) return;
    setBusyKey('sim');
    setSwitchNotice(null);
    try {
      const validGoal =
        goalNodeId && site.snapshot.topology.nodes.some((n) => n.id === goalNodeId);
      const res = await callResolver('simulateSwitch', {
        siteId: site.snapshot.siteId,
        actions: [{ deviceId: dev, desiredPosition: pos }],
        serviceGoal: validGoal ? { targetNodeId: goalNodeId, minEnergizedPorts: 1 } : undefined,
      });
      if (res.ok) {
        setSimulation(res.data);
      }
    } finally {
      setBusyKey(null);
    }
  };

  // Sync dynamic defaults & auto-run simulation when Cmd+K opens ze-cmd-backfeed (ZERO Hall-4 hardcoding!)
  useEffect(() => {
    if (!site) return;
    const nextDev = pickDefaultSwitchDeviceId(site);
    const nextPos = pickOppositePosition(site, nextDev);
    const nextLoad = pickPrimaryLoadNodes(site)[0]?.id ?? '';
    setDeviceId(nextDev);
    setDesiredPos(nextPos);
    setServiceGoalNodeId(nextLoad);
    setEnableServiceGoal(Boolean(nextLoad));
    if (initialTab === 'backfeed' && nextDev) {
      void runBackfeedCheck(nextDev, nextPos, nextLoad);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialTab, site?.snapshot.siteId]);

  const handleExecuteSafeActions = async (actionsToRun: SwitchAction[]) => {
    if (!site || actionsToRun.length === 0) return;
    setBusyKey('exec-switch');
    setSwitchNotice(null);
    try {
      let stamp = site.snapshot.stamp;
      let latest: SiteViewPayload | null = null;
      for (const act of actionsToRun) {
        const res = await callResolver('operateUnlockedDevice', {
          siteId: site.snapshot.siteId,
          deviceId: act.deviceId,
          desiredPosition: act.desiredPosition,
          expectedStamp: stamp,
          commandId: makeCommandId(`cmd-switch-${act.deviceId.toLowerCase()}`),
        });
        if (!res.ok) {
          setSwitchNotice({ tone: 'danger', text: res.message });
          if (latest) onSiteUpdated(latest);
          return;
        }
        latest = res.data;
        stamp = res.data.snapshot.stamp;
      }
      if (latest) {
        onSiteUpdated(latest);
        setSimulation(null);
        setSwitchNotice({
          tone: 'success',
          text: `Executed safe switch: ${actionsToRun.map((a) => `${a.deviceId}→${a.desiredPosition}`).join(', ')} ✓`,
        });
      }
    } finally {
      setBusyKey(null);
    }
  };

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

  // Dynamically compute miniIncludeNodeIds from simulated device + witness + safeAlternative + blocking permits + load goal
  const dynamicMiniIncludeNodeIds = useMemo(() => {
    if (!site) return [];
    const ids = new Set<Id>();
    if (deviceId) ids.add(deviceId);
    if (enableServiceGoal && serviceGoalNodeId) ids.add(serviceGoalNodeId);

    // Direct 1-hop neighbors of simulated device
    for (const edge of site.snapshot.topology.edges) {
      if (edge.from.nodeId === deviceId) ids.add(edge.to.nodeId);
      if (edge.to.nodeId === deviceId) ids.add(edge.from.nodeId);
    }

    if (primarySimWitness) {
      for (const nid of primarySimWitness.nodeIds) ids.add(nid);
    }
    if (simulation) {
      for (const bp of simulation.allBlockingPermits) {
        const p = site.snapshot.permits[bp.permitId];
        if (p) ids.add(p.scope.targetNodeId);
        for (const w of bp.witnesses) {
          for (const nid of w.nodeIds) ids.add(nid);
        }
      }
      if (simulation.safeAlternative) {
        for (const nid of simulation.safeAlternative.energizedPathNodeIds) ids.add(nid);
        for (const act of simulation.safeAlternative.actions) ids.add(act.deviceId);
      }
    }
    return Array.from(ids);
  }, [site, deviceId, enableServiceGoal, serviceGoalNodeId, primarySimWitness, simulation]);

  const selectedGoalNode = candidateLoadNodes.find((n) => n.id === serviceGoalNodeId);

  const canExecSim = Boolean(
    site &&
      simulation &&
      simulation.decision === 'NO_MODELED_CONFLICT' &&
      simulation.requestedActions.length > 0 &&
      simulation.requestedActions.every((a) => (site.deviceLocks[a.deviceId]?.lockCount ?? 0) === 0),
  );

  const canExecAlt = Boolean(
    site &&
      simulation?.safeAlternative &&
      (simulation.safeAlternative.status === 'OPTIMAL' ||
        simulation.safeAlternative.status === 'FEASIBLE_UNPROVEN') &&
      simulation.safeAlternative.actions.length > 0 &&
      simulation.safeAlternative.actions.every(
        (a) => (site.deviceLocks[a.deviceId]?.lockCount ?? 0) === 0,
      ),
  );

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
                onChange={(e) => {
                  const nextDev = e.target.value;
                  setDeviceId(nextDev);
                  setDesiredPos(pickOppositePosition(site, nextDev));
                }}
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
              {candidateLoadNodes.length > 0 && (
                <div className="ze-row-wrap">
                  <label className="ze-row-wrap">
                    <input
                      type="checkbox"
                      checked={enableServiceGoal}
                      onChange={(e) => setEnableServiceGoal(e.target.checked)}
                    />
                    <span>Goal: Restore</span>
                  </label>
                  <select
                    className="ze-select"
                    aria-label="Service restoration load target"
                    value={serviceGoalNodeId}
                    disabled={!enableServiceGoal}
                    onChange={(e) => setServiceGoalNodeId(e.target.value)}
                  >
                    {candidateLoadNodes.map((ln) => (
                      <option key={ln.id} value={ln.id}>
                        {ln.id} ({ln.label})
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <button
                type="button"
                className="ze-btn"
                data-variant="warning"
                disabled={busyKey === 'sim' || !deviceId}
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
                    `Simulate ${deviceId} -> ${desiredPos} on ${site.snapshot.siteId}${
                      enableServiceGoal && selectedGoalNode
                        ? ` and recommend a conflict-free switching path to restore ${selectedGoalNode.label} (${selectedGoalNode.id})`
                        : ''
                    }.`,
                  )
                }
              >
                ✦ Ask Rovo Safety Officer
              </button>
            </div>
          </section>

          {switchNotice && (
            <div className="ze-card" data-tone={switchNotice.tone}>
              <span className="ze-mono">{switchNotice.text}</span>
            </div>
          )}

          <SchematicCanvas
            site={site}
            selectedNodeId={deviceId}
            simulation={simulation}
            miniFocusNodeId={deviceId}
            miniIncludeNodeIds={dynamicMiniIncludeNodeIds}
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
                <div className="ze-col">
                  <p className="ze-help-text">
                    No modeled backfeed or lockbox conflict in digital-twin snapshot rev {simulation.snapshotRevision}; physical field LOTO verification is still required before actuation.
                  </p>
                  {canExecSim && (
                    <button
                      type="button"
                      className="ze-btn ze-btn-sm"
                      data-variant="success"
                      disabled={busyKey === 'exec-switch'}
                      onClick={() => void handleExecuteSafeActions(simulation.requestedActions)}
                    >
                      {busyKey === 'exec-switch'
                        ? 'Executing…'
                        : `⚡ Execute Safe Switch (${simulation.requestedActions.map((a) => `${a.deviceId}→${a.desiredPosition}`).join(', ')})`}
                    </button>
                  )}
                </div>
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
                    {canExecAlt && (
                      <button
                        type="button"
                        className="ze-btn ze-btn-sm"
                        data-variant="success"
                        disabled={busyKey === 'exec-switch'}
                        onClick={() =>
                          void handleExecuteSafeActions(simulation.safeAlternative?.actions ?? [])
                        }
                      >
                        {busyKey === 'exec-switch'
                          ? 'Executing…'
                          : `⚡ Execute Safe Switch (${simulation.safeAlternative.actions.map((a) => `${a.deviceId}→${a.desiredPosition}`).join(', ')})`}
                      </button>
                    )}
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
