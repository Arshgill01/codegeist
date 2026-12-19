import React, { Suspense, lazy, useEffect, useMemo, useState } from 'react';
import type {
  Hazard,
  Id,
  SimulationResult,
  TopologyNode,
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

const LazyRunbookAndCertificateModal = lazy(() =>
  import('../components/RunbookAndCertificateModal').then((m) => ({
    default: m.RunbookAndCertificateModal,
  })),
);

const ALL_HAZARDS: Hazard[] = [
  'LIVE_ELECTRICAL',
  'PRESSURIZED_OPENING',
  'HOT_WORK',
  'CONFINED_SPACE',
  'OVERHEAD_LIFT',
];

const PREFERRED_BIND_KINDS: ReadonlySet<TopologyNode['kind']> = new Set([
  'PUMP',
  'EQUIPMENT',
  'RACK_LOAD',
  'CDU',
  'CHILLER',
  'PDU',
  'BUS',
  'TRANSFORMER',
]);

function pickDefaultQuickBindNodeId(nodes: TopologyNode[]): Id {
  const nonSourcePreferred = nodes.find(
    (n) => n.sourcePorts.length === 0 && PREFERRED_BIND_KINDS.has(n.kind),
  );
  if (nonSourcePreferred) return nonSourcePreferred.id;
  const nonSourceAny = nodes.find((n) => n.sourcePorts.length === 0);
  if (nonSourceAny) return nonSourceAny.id;
  return nodes[0]?.id ?? '';
}

function defaultHazardForNode(node: TopologyNode | undefined): Hazard {
  if (!node) return 'LIVE_ELECTRICAL';
  const hasFluid = node.ports.some(
    (p) =>
      p.carrier === 'PRESSURIZED_GLYCOL' ||
      p.carrier === 'PRESSURIZED_STEAM' ||
      p.carrier === 'HYDROCARBON',
  );
  const hasElec = node.ports.some(
    (p) => p.carrier === 'ELECTRICAL_480V' || p.carrier === 'ELECTRICAL_DC',
  );
  if (hasFluid && !hasElec) return 'PRESSURIZED_OPENING';
  return 'LIVE_ELECTRICAL';
}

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

  const defaultQuickBindNode = useMemo(
    () => pickDefaultQuickBindNodeId(site?.snapshot.topology.nodes ?? []),
    [site?.snapshot.topology.nodes],
  );

  const [quickBindNodeId, setQuickBindNodeId] = useState<Id>(defaultQuickBindNode);
  const [quickBindHazard, setQuickBindHazard] = useState<Hazard>(() =>
    defaultHazardForNode(
      site?.snapshot.topology.nodes.find((n) => n.id === defaultQuickBindNode),
    ),
  );
  const [meterReading, setMeterReading] = useState<string>('0.0');
  const [selectedMeterId, setSelectedMeterId] = useState<Id>(
    permit?.scope.requiredMeterIds[0] ?? '',
  );
  const [reenergizeSim, setReenergizeSim] = useState<SimulationResult | null>(null);
  const [notice, setNotice] = useState<{ tone: 'danger' | 'success'; text: string } | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [runbookModalOpen, setRunbookModalOpen] = useState<boolean>(false);

  // Candidate isolators for Simulate Re-Energize, defaulting to permit's most-contended shared isolator
  const candidateIsolatorIds = useMemo(() => {
    if (!site || !permit) return [];
    const seen = new Set<Id>();
    const list: Id[] = [];
    for (const id of permit.scope.mandatoryDeviceIds) {
      if (!seen.has(id)) {
        seen.add(id);
        list.push(id);
      }
    }
    for (const req of permit.isolationRequirements) {
      if (req.purpose === 'ISOLATE' && !seen.has(req.deviceId)) {
        seen.add(req.deviceId);
        list.push(req.deviceId);
      }
    }
    if (list.length === 0) {
      const firstLockDev = Object.keys(site.deviceLocks)[0];
      if (firstLockDev) list.push(firstLockDev);
    }
    return list;
  }, [site, permit]);

  const defaultSimDeviceId = useMemo(() => {
    if (!site || candidateIsolatorIds.length === 0) return '';
    let bestId = candidateIsolatorIds[0];
    let bestScore = -1;
    for (const devId of candidateIsolatorIds) {
      const dl = site.deviceLocks[devId];
      const permitsSharing = dl?.activePermitIds.length ?? 0;
      const locks = dl?.lockCount ?? 0;
      const isTie =
        site.snapshot.topology.nodes.find((n) => n.id === devId)?.kind === 'TIE_BREAKER'
          ? 1
          : 0;
      const score = permitsSharing * 1000 + locks * 10 + isTie;
      if (score > bestScore) {
        bestScore = score;
        bestId = devId;
      }
    }
    return bestId;
  }, [site, candidateIsolatorIds]);

  const [selectedSimDeviceId, setSelectedSimDeviceId] = useState<Id>(defaultSimDeviceId);

  useEffect(() => {
    setQuickBindNodeId(defaultQuickBindNode);
    setQuickBindHazard(
      defaultHazardForNode(
        site?.snapshot.topology.nodes.find((n) => n.id === defaultQuickBindNode),
      ),
    );
  }, [site?.snapshot.siteId, defaultQuickBindNode, site?.snapshot.topology.nodes]);

  useEffect(() => {
    if (!candidateIsolatorIds.includes(selectedSimDeviceId)) {
      setSelectedSimDeviceId(defaultSimDeviceId);
    }
  }, [candidateIsolatorIds, defaultSimDeviceId, selectedSimDeviceId]);

  useEffect(() => {
    const reqMeters = permit?.scope.requiredMeterIds ?? [];
    if (reqMeters.length > 0 && !reqMeters.includes(selectedMeterId)) {
      setSelectedMeterId(reqMeters[0]);
    } else if (reqMeters.length === 0 && selectedMeterId !== '') {
      setSelectedMeterId('');
    }
  }, [permit, selectedMeterId]);

  // All bleed / discharge devices relevant strictly to this permit's residuals (e.g. BOTH BS & BH on PU-201; none on electrical-only DC-101/DC-103!)
  const relevantBleedNodes = useMemo(() => {
    if (!site || !permit) return [];
    const bleedIds = new Set<Id>();
    for (const rid of permit.scope.residualIds) {
      const spec = site.snapshot.topology.residuals.find((r) => r.id === rid);
      if (spec) {
        for (const bid of spec.bleedDeviceIds) bleedIds.add(bid);
      }
    }
    for (const req of permit.isolationRequirements) {
      if (req.purpose === 'DISSIPATE') bleedIds.add(req.deviceId);
    }
    return site.snapshot.topology.nodes.filter((n) => bleedIds.has(n.id));
  }, [site, permit]);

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
      if (!quickBindNodeId) return;
      setBusyKey('bind');
      try {
        const res = await callResolver('bindJiraIssue', {
          siteId: site.snapshot.siteId,
          issueKey,
          targetNodeId: quickBindNodeId,
          hazards: [quickBindHazard],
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
              onChange={(e) => {
                const nextId = e.target.value;
                setQuickBindNodeId(nextId);
                setQuickBindHazard(
                  defaultHazardForNode(
                    site.snapshot.topology.nodes.find((n) => n.id === nextId),
                  ),
                );
              }}
            >
              {site.snapshot.topology.nodes.map((n) => (
                <option key={n.id} value={n.id}>
                  {n.id} — {n.label}
                </option>
              ))}
            </select>
            <select
              className="ze-select"
              aria-label="Primary SIMOPS hazard class"
              value={quickBindHazard}
              onChange={(e) => setQuickBindHazard(e.target.value as Hazard)}
            >
              {ALL_HAZARDS.map((hz) => (
                <option key={hz} value={hz}>
                  {hz}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="ze-btn ze-btn-sm"
              data-variant="primary"
              disabled={busyKey === 'bind' || !quickBindNodeId}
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
  const activeSimDeviceId: Id | undefined = selectedSimDeviceId || defaultSimDeviceId || undefined;
  const sharedLockSummary = activeSimDeviceId ? site.deviceLocks[activeSimDeviceId] : undefined;

  const userHasLock = Object.values(site.snapshot.claims).some(
    (c) =>
      c.permitId === permit.id &&
      c.workerAccountId === bootstrap.currentUser.accountId &&
      !c.releasedAt,
  );

  const permitDriftAlerts = (site.activeDriftAlerts ?? []).filter(
    (a) => a.permitId === permit.id || a.issueKey === permit.issueKey,
  );

  const miniIncludeIds = [
    ...permit.scope.mandatoryDeviceIds,
    ...permit.scope.requiredMeterIds,
    ...relevantBleedNodes.map((b) => b.id),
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

  const handleToggleBleed = async (bleedDeviceId: Id, currentlyOpen: boolean) => {
    setBusyKey(`bleed-${bleedDeviceId}`);
    setNotice(null);
    try {
      const res = await callResolver('toggleBleedValve', {
        siteId: site.snapshot.siteId,
        deviceId: bleedDeviceId,
        desiredPosition: currentlyOpen ? 'CLOSED' : 'OPEN',
        expectedStamp: site.snapshot.stamp,
        commandId: makeCommandId(`panel-bleed-${bleedDeviceId.toLowerCase()}`),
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
    if (!activeSimDeviceId) return;
    setBusyKey('sim');
    try {
      const targetNode = site.snapshot.topology.nodes.find((n) => n.id === activeSimDeviceId);
      const obs = site.snapshot.observations[activeSimDeviceId];
      const energizePos =
        obs?.position === 'CLOSED' || obs?.position === 'LOCKED_CLOSED'
          ? 'OPEN'
          : targetNode?.device?.isolationPosition === 'CLOSED'
            ? 'OPEN'
            : 'CLOSED';
      const res = await callResolver('simulateSwitch', {
        siteId: site.snapshot.siteId,
        actions: [{ deviceId: activeSimDeviceId, desiredPosition: energizePos }],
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
      {permitDriftAlerts.length > 0 && (
        <div className="ze-card" data-tone="danger" data-testid="panel-drift-alert">
          <strong className="ze-mono">
            ⚠ JIRA WORKFLOW DRIFT DETECTED: {permitDriftAlerts[0].summary}
          </strong>
        </div>
      )}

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
          {candidateIsolatorIds.length > 1 && (
            <select
              className="ze-select"
              aria-label="Isolator to simulate re-energizing"
              value={activeSimDeviceId ?? ''}
              onChange={(e) => setSelectedSimDeviceId(e.target.value)}
            >
              {candidateIsolatorIds.map((devId) => (
                <option key={devId} value={devId}>
                  {devId} (🔒{site.deviceLocks[devId]?.lockCount ?? 0})
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            className="ze-btn ze-btn-sm"
            data-variant="warning"
            disabled={busyKey === 'sim' || !activeSimDeviceId}
            onClick={() => void handleSimulateReenergize()}
          >
            Simulate Re-Energize{activeSimDeviceId ? ` (${activeSimDeviceId})` : ''}
          </button>
          <button
            type="button"
            className="ze-btn ze-btn-sm"
            data-testid="panel-runbook-tag-btn"
            onClick={() => setRunbookModalOpen(true)}
          >
            📋 Runbook / Tag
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
                ? `REFUSED / BLOCKED (${reenergizeSim.allBlockingPermits.length} ACTIVE LOCK PERMITS${activeSimDeviceId ? ` ON ${activeSimDeviceId}` : ''}): ${reenergizeSim.allBlockingPermits.map((p) => (p.redacted ? '[Restricted Permit]' : `${p.issueKey} [${p.holderDisplayNames.join(', ') || 'Locked'}]`)).join('; ')}`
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
            <span>Group Lockbox{activeSimDeviceId ? ` (${activeSimDeviceId})` : ''}</span>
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
            <span>
              {relevantBleedNodes.length > 0
                ? 'Residual Bleed & 0.0 Verification'
                : '0.0 Zero-Energy Meter Verification'}
            </span>
          </div>
          <div className="ze-col">
            {relevantBleedNodes.length > 0 && (
              <div className="ze-row-wrap" data-testid="panel-bleed-controls">
                {relevantBleedNodes.map((bleedNode) => {
                  const isOpen =
                    site.snapshot.observations[bleedNode.id]?.position === 'OPEN' ||
                    site.snapshot.observations[bleedNode.id]?.position === 'LOCKED_OPEN';
                  const linkedRes = site.snapshot.topology.residuals.find((r) =>
                    r.bleedDeviceIds.includes(bleedNode.id),
                  );
                  const isElec = linkedRes?.unit === 'V';
                  return (
                    <button
                      key={bleedNode.id}
                      type="button"
                      className="ze-btn ze-btn-sm"
                      data-variant={isOpen ? 'default' : 'warning'}
                      disabled={busyKey === `bleed-${bleedNode.id}`}
                      onClick={() => void handleToggleBleed(bleedNode.id, isOpen)}
                    >
                      {isOpen
                        ? `${bleedNode.id}: ${isElec ? 'DISCHARGED' : 'VENTED'} ✓`
                        : `${isElec ? 'Discharge' : 'Vent'} ${bleedNode.id}`}
                    </button>
                  );
                })}
              </div>
            )}
            {permit.scope.requiredMeterIds.length > 0 ? (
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
            ) : (
              <span className="ze-help-text">No meter points required on this permit.</span>
            )}
          </div>
        </div>
      </div>

      {runbookModalOpen && (
        <Suspense
          fallback={
            <div className="ze-modal-backdrop">
              <div className="ze-modal">
                <div className="ze-skeleton-block" />
              </div>
            </div>
          }
        >
          <LazyRunbookAndCertificateModal
            site={site}
            targetNodeId={permit.scope.targetNodeId}
            permit={permit}
            onClose={() => setRunbookModalOpen(false)}
          />
        </Suspense>
      )}
    </div>
  );
}
