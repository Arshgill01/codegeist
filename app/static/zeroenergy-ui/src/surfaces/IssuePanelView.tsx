import React, { useEffect, useMemo, useState } from 'react';
import type {
  Id,
  SimulationResult,
} from '../../../../src/domain/zeroenergy/types';
import type {
  BootstrapResponse,
  SiteViewPayload,
} from '../../../../src/handlers/resolverContract';
import {
  callResolver,
  makeCommandId,
  navigateToStudio,
  openRovoSafetyOfficer,
} from '../bridge';
import {
  SchematicCanvas,
  selectPrimarySimulationWitness,
} from '../components/SchematicCanvas';

export interface IssuePanelViewProps {
  bootstrap: BootstrapResponse;
  issueKey: string;
  onSiteUpdated: (next: SiteViewPayload) => void;
}

export function IssuePanelView({
  bootstrap,
  issueKey,
  onSiteUpdated,
}: IssuePanelViewProps): React.ReactElement {
  const site = bootstrap.activeSite;
  const permit = useMemo(() => {
    if (!site) return undefined;
    if (bootstrap.boundPermitForIssue?.permitId) {
      const p = site.snapshot.permits[bootstrap.boundPermitForIssue.permitId];
      if (p) return p;
    }
    return Object.values(site.snapshot.permits).find((p) => p.issueKey === issueKey);
  }, [site, bootstrap.boundPermitForIssue, issueKey]);

  const [quickBindNodeId, setQuickBindNodeId] = useState<Id>(
    site?.snapshot.topology.nodes[0]?.id ?? '',
  );
  const [meterReading, setMeterReading] = useState<string>('0.0');
  const [selectedMeterId, setSelectedMeterId] = useState<Id>(
    permit?.scope.requiredMeterIds[0] ?? '',
  );
  const [reenergizeSim, setReenergizeSim] = useState<SimulationResult | null>(null);
  const [notice, setNotice] = useState<{ tone: 'danger' | 'success'; text: string } | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  useEffect(() => {
    const reqMeters = permit?.scope.requiredMeterIds ?? [];
    if (reqMeters.length > 0 && !reqMeters.includes(selectedMeterId)) {
      setSelectedMeterId(reqMeters[0]);
    } else if (reqMeters.length === 0 && selectedMeterId !== '') {
      setSelectedMeterId('');
    }
  }, [permit, selectedMeterId]);

  if (!site) {
    return (
      <div className="ze-surface-compact">
        <div className="ze-quick-bind-bar">
          <span>No ZeroEnergy facility initialized yet.</span>
          <button
            type="button"
            className="ze-btn ze-btn-sm"
            data-variant="primary"
            onClick={() => void navigateToStudio()}
          >
            Open ZeroEnergy Studio ↗
          </button>
        </div>
      </div>
    );
  }

  // Compact 44px Quick-Bind Bar on unbound Jira issues
  if (!permit) {
    const handleQuickBind = async () => {
      setBusyKey('bind');
      try {
        const res = await callResolver('bindJiraIssue', {
          siteId: site.snapshot.siteId,
          issueKey,
          targetNodeId: quickBindNodeId,
          hazards: ['LIVE_ELECTRICAL'],
          proposedStartMinute: 660,
          durationMinutes: 60,
        });
        if (res.ok) {
          onSiteUpdated(res.data);
        }
      } finally {
        setBusyKey(null);
      }
    };

    return (
      <div className="ze-surface-compact">
        <div className="ze-quick-bind-bar" data-testid="unbound-quick-bind-bar">
          <span className="ze-mono">Bind {issueKey} to equipment node:</span>
          <div className="ze-row-wrap">
            <select
              className="ze-select"
              aria-label="Target equipment node to bind"
              value={quickBindNodeId}
              onChange={(e) => setQuickBindNodeId(e.target.value)}
            >
              {site.snapshot.topology.nodes.map((n) => (
                <option key={n.id} value={n.id}>
                  {n.id} — {n.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="ze-btn ze-btn-sm"
              data-variant="primary"
              disabled={busyKey === 'bind'}
              onClick={() => void handleQuickBind()}
            >
              {busyKey === 'bind' ? 'Binding…' : 'Bind Permit'}
            </button>
            <button
              type="button"
              className="ze-btn ze-btn-sm"
              onClick={() => void navigateToStudio(site.snapshot.projectKey)}
            >
              Open Studio ↗
            </button>
          </div>
        </div>
      </div>
    );
  }

  const evaluation = site.permitEvaluations[permit.id];
  const sharedDeviceId: Id | undefined =
    permit.scope.mandatoryDeviceIds[0] ??
    permit.isolationRequirements[0]?.deviceId ??
    Object.keys(site.deviceLocks)[0];
  const sharedLockSummary = sharedDeviceId ? site.deviceLocks[sharedDeviceId] : undefined;

  const userHasLock = Object.values(site.snapshot.claims).some(
    (c) =>
      c.permitId === permit.id &&
      c.workerAccountId === bootstrap.currentUser.accountId &&
      !c.releasedAt,
  );

  const bleedNode = site.snapshot.topology.nodes.find((n) => n.kind === 'BLEED_VALVE');
  const bleedOpen =
    bleedNode &&
    (site.snapshot.observations[bleedNode.id]?.position === 'OPEN' ||
      site.snapshot.observations[bleedNode.id]?.position === 'LOCKED_OPEN');

  const miniIncludeIds = [
    ...permit.scope.mandatoryDeviceIds,
    ...permit.scope.requiredMeterIds,
    ...(bleedNode ? [bleedNode.id] : []),
  ];

  const handlePhaseTransition = async (targetPhase: 'WORK_ACTIVE' | 'CLEARANCE_REQUESTED' | 'RESTORED') => {
    setBusyKey('phase');
    setNotice(null);
    try {
      const res = await callResolver('transitionPermitPhase', {
        siteId: site.snapshot.siteId,
        permitId: permit.id,
        targetPhase,
        expectedStamp: site.snapshot.stamp,
        commandId: makeCommandId('panel-phase'),
      });
      if (res.ok) {
        onSiteUpdated(res.data);
        setNotice({ tone: 'success', text: `Permit ${permit.issueKey} moved to ${targetPhase}.` });
      } else {
        setNotice({ tone: 'danger', text: res.message });
      }
    } finally {
      setBusyKey(null);
    }
  };

  const handleToggleLock = async () => {
    const action = userHasLock ? 'releasePersonalLock' : 'affixPersonalLock';
    setBusyKey('lock');
    setNotice(null);
    try {
      const res = await callResolver(action, {
        siteId: site.snapshot.siteId,
        permitId: permit.id,
        expectedStamp: site.snapshot.stamp,
        commandId: makeCommandId('panel-lock'),
      });
      if (res.ok) {
        onSiteUpdated(res.data);
      } else {
        setNotice({ tone: 'danger', text: res.message });
      }
    } finally {
      setBusyKey(null);
    }
  };

  const handleToggleBleed = async () => {
    if (!bleedNode) return;
    setBusyKey('bleed');
    try {
      const res = await callResolver('toggleBleedValve', {
        siteId: site.snapshot.siteId,
        deviceId: bleedNode.id,
        desiredPosition: bleedOpen ? 'CLOSED' : 'OPEN',
        expectedStamp: site.snapshot.stamp,
        commandId: makeCommandId('panel-bleed'),
      });
      if (res.ok) {
        onSiteUpdated(res.data);
      }
    } finally {
      setBusyKey(null);
    }
  };

  const handleVerifyMeter = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedMeterId || !permit.scope.requiredMeterIds.includes(selectedMeterId)) return;
    setBusyKey('meter');
    setNotice(null);
    try {
      const res = await callResolver('recordMeterEvidence', {
        siteId: site.snapshot.siteId,
        permitId: permit.id,
        meterId: selectedMeterId,
        reading: meterReading.trim(),
        instrumentId: 'FLUKE-87V-PANEL',
        expectedStamp: site.snapshot.stamp,
        commandId: makeCommandId('panel-meter'),
      });
      if (res.ok) {
        onSiteUpdated(res.data);
        setNotice({ tone: 'success', text: `Verified ${meterReading.trim()} on ${selectedMeterId} ✓` });
      } else {
        const isLiveEnergy =
          res.code === 'GUARD_BLOCKED' &&
          (res.details?.eventType === 'METER_LIVE_DETECTED' ||
            res.message.includes('METER_LIVE_DETECTED') ||
            res.message.toUpperCase().includes('LIVE ENERGY'));
        setNotice({
          tone: 'danger',
          text: isLiveEnergy
            ? `Live Energy Detected — ${res.message}`
            : res.message,
        });
        if (res.code === 'GUARD_BLOCKED') {
          const refreshed = await callResolver(
            'getSiteState',
            { siteId: site.snapshot.siteId },
            { silent: true },
          );
          if (refreshed.ok) {
            onSiteUpdated(refreshed.data);
          }
        }
      }
    } finally {
      setBusyKey(null);
    }
  };

  const handleSimulateReenergize = async () => {
    if (!sharedDeviceId) return;
    setBusyKey('sim');
    try {
      const targetNode = site.snapshot.topology.nodes.find((n) => n.id === sharedDeviceId);
      const energizePos = targetNode?.device?.isolationPosition === 'CLOSED' ? 'OPEN' : 'CLOSED';
      const res = await callResolver('simulateSwitch', {
        siteId: site.snapshot.siteId,
        actions: [{ deviceId: sharedDeviceId, desiredPosition: energizePos }],
      });
      if (res.ok) {
        setReenergizeSim(res.data);
      }
    } finally {
      setBusyKey(null);
    }
  };

  const primarySimWitness = selectPrimarySimulationWitness(
    reenergizeSim,
    permit.scope.targetNodeId,
  );

  return (
    <div className="ze-surface-compact ze-col">
      {/* Top Status & Navigation Row */}
      <div className="ze-row-wrap">
        <div className="ze-row-wrap">
          <span className="ze-pill" data-tone={evaluation?.zeroEnergyVerified ? 'verified' : 'warning'}>
            {evaluation?.zeroEnergyVerified ? 'ZERO ENERGY ✓' : evaluation?.effectiveState ?? permit.phase}
          </span>
          <span className="ze-pill" data-tone="rovo">
            🔒 GROUP LOCKS: {sharedLockSummary?.lockCount ?? evaluation?.lockCount ?? 0}
          </span>
          <span className="ze-mono">
            Target: <strong>{permit.scope.targetNodeId}</strong> ({permit.scope.zoneIds.join(', ')})
          </span>
        </div>

        <div className="ze-row-wrap">
          <button
            type="button"
            className="ze-btn ze-btn-sm"
            data-variant="warning"
            disabled={busyKey === 'sim' || !sharedDeviceId}
            onClick={() => void handleSimulateReenergize()}
          >
            Simulate Re-Energize{sharedDeviceId ? ` (${sharedDeviceId})` : ''}
          </button>
          <button
            type="button"
            className="ze-btn ze-btn-sm"
            data-variant="rovo"
            onClick={() =>
              void openRovoSafetyOfficer(
                `Evaluate OSHA 1910.147 permit gate and Group Lockbox contention for Jira permit ${permit.issueKey} (${permit.scope.targetNodeId}).`,
              )
            }
          >
            ✦ Ask Rovo
          </button>
          <button
            type="button"
            className="ze-btn ze-btn-sm"
            onClick={() => void navigateToStudio(site.snapshot.projectKey)}
          >
            Open Studio ↗
          </button>
        </div>
      </div>

      {/* Focused 2-Hop 185px SVG Mini-Schematic */}
      <SchematicCanvas
        site={site}
        selectedNodeId={permit.scope.targetNodeId}
        simulation={reenergizeSim}
        miniFocusNodeId={permit.scope.targetNodeId}
        miniIncludeNodeIds={miniIncludeIds}
      />

      {/* Inline Re-Energize Simulation Verdict */}
      {reenergizeSim && (
        <div
          className="ze-card"
          data-testid="panel-simulation-verdict"
          data-tone={
            reenergizeSim.decision === 'BLOCKED'
              ? 'danger'
              : reenergizeSim.decision === 'UNKNOWN'
                ? 'warning'
                : 'success'
          }
        >
          <div className="ze-row">
            <strong className="ze-mono">
              {reenergizeSim.decision === 'BLOCKED'
                ? `REFUSED / BLOCKED (${reenergizeSim.allBlockingPermits.length} ACTIVE LOCK PERMITS${sharedDeviceId ? ` ON ${sharedDeviceId}` : ''}): ${reenergizeSim.allBlockingPermits.map((p) => (p.redacted ? '[Restricted Permit]' : `${p.issueKey} [${p.holderDisplayNames.join(', ') || 'Locked'}]`)).join('; ')}`
                : reenergizeSim.decision === 'UNKNOWN'
                  ? 'UNKNOWN / UNVERIFIED — Cannot Confirm Safe'
                  : 'No Modeled Conflict'}
            </strong>
            <button
              type="button"
              className="ze-btn ze-btn-sm"
              onClick={() => setReenergizeSim(null)}
            >
              Clear
            </button>
          </div>
          {reenergizeSim.decision === 'BLOCKED' && primarySimWitness && (
            <span className="ze-mono">
              Witness ({primarySimWitness.physicalHops} hops): {primarySimWitness.nodeIds.join(' → ')}
            </span>
          )}
          {reenergizeSim.decision === 'UNKNOWN' && (
            <span className="ze-help-text">
              Unverified topology or unknown/faulted device telemetry prevents safety confirmation. Treat equipment as energized until verified.
            </span>
          )}
          {reenergizeSim.decision === 'NO_MODELED_CONFLICT' && (
            <span className="ze-help-text">
              No modeled backfeed or lockbox conflict in digital-twin snapshot rev {reenergizeSim.snapshotRevision}; physical field LOTO verification is still required before actuation.
            </span>
          )}
          {reenergizeSim.safeAlternative &&
            ((reenergizeSim.safeAlternative.status === 'OPTIMAL' ||
              reenergizeSim.safeAlternative.status === 'FEASIBLE_UNPROVEN') &&
            reenergizeSim.safeAlternative.actions.length > 0 ? (
              <div className="ze-card" data-tone="success" data-testid="safe-alternative-card">
                <strong className="ze-mono">
                  Verified Safe Alternative ✓:{' '}
                  {reenergizeSim.safeAlternative.actions
                    .map((a) => `${a.deviceId}→${a.desiredPosition}`)
                    .join(', ')}
                </strong>
                <span className="ze-help-text">{reenergizeSim.safeAlternative.summary}</span>
              </div>
            ) : (
              <div
                className="ze-card"
                data-tone={reenergizeSim.safeAlternative.status === 'INFEASIBLE' ? 'danger' : 'warning'}
                data-testid="safe-alternative-warning"
              >
                <strong className="ze-mono">No Safe Alternative Restoration Sequence Found</strong>
                <span className="ze-help-text">{reenergizeSim.safeAlternative.summary}</span>
              </div>
            ))}
        </div>
      )}

      {notice && (
        <div className="ze-card" data-tone={notice.tone}>
          <span className="ze-mono">{notice.text}</span>
        </div>
      )}

      {/* Personal Lockbox + Bleed + 0.0 Meter Controls */}
      <div className="ze-grid-2">
        <div className="ze-card">
          <div className="ze-card-title">
            <span>Group Lockbox{sharedDeviceId ? ` (${sharedDeviceId})` : ''}</span>
            <span className="ze-mono">🔒 {sharedLockSummary?.lockCount ?? 0}</span>
          </div>
          <div className="ze-row-wrap">
            {(sharedLockSummary?.activePersonalLocks ?? []).map((pl) => (
              <span
                key={pl.lockId}
                className="ze-pill"
                data-tone={pl.holderAccountId === bootstrap.currentUser.accountId ? 'verified' : 'rovo'}
              >
                {pl.holderDisplayName}: {pl.issueKeys.join(',')}
              </span>
            ))}
          </div>
          <div className="ze-row-wrap">
            {permit.phase === 'ZERO_ENERGY_VERIFIED' && (
              <button
                type="button"
                className="ze-btn ze-btn-sm"
                data-variant="success"
                disabled={busyKey === 'phase'}
                onClick={() => void handlePhaseTransition('WORK_ACTIVE')}
              >
                Start Work
              </button>
            )}
            {permit.phase === 'WORK_ACTIVE' && (
              <button
                type="button"
                className="ze-btn ze-btn-sm"
                data-variant="warning"
                disabled={busyKey === 'phase'}
                onClick={() => void handlePhaseTransition('CLEARANCE_REQUESTED')}
              >
                Request Clearance
              </button>
            )}
            {permit.phase === 'CLEARANCE_REQUESTED' && (
              <button
                type="button"
                className="ze-btn ze-btn-sm"
                data-variant="primary"
                disabled={busyKey === 'phase' || !evaluation?.canTransitionTo.RESTORED.allowed}
                title={evaluation?.canTransitionTo.RESTORED.reasons.join('; ') || 'Mark restored'}
                onClick={() => void handlePhaseTransition('RESTORED')}
              >
                Mark Restored
              </button>
            )}
            <button
              type="button"
              className="ze-btn ze-btn-sm"
              data-variant={userHasLock ? 'danger' : 'primary'}
              disabled={busyKey === 'lock'}
              onClick={() => void handleToggleLock()}
            >
              {userHasLock ? '🔓 Release My Padlock Only' : '🔒 Affix My Personal Padlock'}
            </button>
          </div>
        </div>

        <div className="ze-card">
          <div className="ze-card-title">
            <span>Residual Bleed &amp; 0.0 Verification</span>
          </div>
          <div className="ze-row-wrap">
            {bleedNode && (
              <button
                type="button"
                className="ze-btn ze-btn-sm"
                data-variant={bleedOpen ? 'default' : 'warning'}
                disabled={busyKey === 'bleed'}
                onClick={() => void handleToggleBleed()}
              >
                {bleedOpen ? `${bleedNode.id}: VENTED ✓` : `Vent ${bleedNode.id}`}
              </button>
            )}
            {permit.scope.requiredMeterIds.length > 0 && (
              <form className="ze-row-wrap" onSubmit={(e) => void handleVerifyMeter(e)}>
                <select
                  className="ze-select"
                  aria-label="Required meter point"
                  value={selectedMeterId}
                  onChange={(e) => setSelectedMeterId(e.target.value)}
                >
                  {permit.scope.requiredMeterIds.map((mid) => (
                    <option key={mid} value={mid}>
                      {mid}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  className="ze-input ze-mono"
                  aria-label="Meter decimal reading"
                  value={meterReading}
                  onChange={(e) => setMeterReading(e.target.value)}
                  size={5}
                />
                <button
                  type="submit"
                  className="ze-btn ze-btn-sm"
                  data-variant="success"
                  disabled={busyKey === 'meter'}
                >
                  Verify 0.0
                </button>
              </form>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
