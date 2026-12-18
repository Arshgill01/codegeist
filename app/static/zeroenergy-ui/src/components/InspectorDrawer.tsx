import React, { useEffect, useMemo, useState } from 'react';
import type {
  Id,
  IsolationPlan,
  Permit,
  SimulationResult,
} from '../../../../src/domain/zeroenergy/types';
import type {
  CurrentUserInfo,
  SiteViewPayload,
} from '../../../../src/handlers/resolverContract';
import {
  callResolver,
  makeCommandId,
  openJiraIssue,
  openRovoSafetyOfficer,
} from '../bridge';
import { isExactZeroReading } from '../mockData';
import { selectPrimarySimulationWitness } from './SchematicCanvas';

export interface InspectorDrawerProps {
  site: SiteViewPayload;
  currentUser: CurrentUserInfo;
  selectedNodeId: Id;
  onSelectNode: (nodeId: Id) => void;
  isolationPlan: IsolationPlan | null;
  onIsolationPlanChange: (plan: IsolationPlan | null) => void;
  simulation: SimulationResult | null;
  onSimulationChange: (sim: SimulationResult | null) => void;
  onSiteUpdated: (next: SiteViewPayload) => void;
}

export function InspectorDrawer({
  site,
  currentUser,
  selectedNodeId,
  onSelectNode,
  isolationPlan,
  onIsolationPlanChange,
  simulation,
  onSimulationChange,
  onSiteUpdated,
}: InspectorDrawerProps): React.ReactElement {
  const { snapshot, deviceLocks, permitEvaluations, stagedDrafts } = site;
  const selectedNode =
    snapshot.topology.nodes.find((n) => n.id === selectedNodeId) ??
    snapshot.topology.nodes[0];

  const switchableDevices = useMemo(
    () => snapshot.topology.nodes.filter((n) => Boolean(n.device)),
    [snapshot.topology.nodes],
  );

  const [simDeviceId, setSimDeviceId] = useState<Id>('TB-1');
  const [simDesiredPos, setSimDesiredPos] = useState<'CLOSED' | 'OPEN'>('CLOSED');
  const [restoreRackGoal, setRestoreRackGoal] = useState<boolean>(true);
  const [meterReadingInput, setMeterReadingInput] = useState<string>('0.0');
  const [instrumentInput, setInstrumentInput] = useState<string>('FLUKE-87V-CAL');
  const [selectedMeterId, setSelectedMeterId] = useState<Id>('ME');
  const [meterFeedback, setMeterFeedback] = useState<{ tone: 'danger' | 'success'; text: string } | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  // Sync simulator device when user clicks a switchable breaker/valve on canvas
  useEffect(() => {
    if (selectedNode?.device) {
      setSimDeviceId(selectedNode.id);
      const obs = snapshot.observations[selectedNode.id];
      const currentlyOpen =
        obs?.position === 'OPEN' || obs?.position === 'LOCKED_OPEN';
      setSimDesiredPos(currentlyOpen ? 'CLOSED' : 'OPEN');
    } else if (!switchableDevices.some((d) => d.id === simDeviceId) && switchableDevices[0]) {
      setSimDeviceId(switchableDevices[0].id);
    }
  }, [selectedNode, snapshot.observations, switchableDevices, simDeviceId]);

  // Match permit strictly by targetNodeId, requiredMeterIds covering a selected meter node, or active claims on selectedNode.id
  const nodeMeter = useMemo(
    () =>
      selectedNode
        ? snapshot.topology.meters.find(
            (m) => m.nodeId === selectedNode.id || m.id === selectedNode.id,
          )
        : undefined,
    [selectedNode, snapshot.topology.meters],
  );

  const activePermit: Permit | undefined = useMemo(() => {
    if (!selectedNode) return undefined;
    const allPermits = Object.values(snapshot.permits);

    // 1. Direct target equipment match
    const targetMatch = allPermits.find((p) => p.scope.targetNodeId === selectedNode.id);
    if (targetMatch) return targetMatch;

    // 2. Selected node is a required meter point for a permit
    if (nodeMeter) {
      const meterMatch = allPermits.find((p) =>
        p.scope.requiredMeterIds.includes(nodeMeter.id),
      );
      if (meterMatch) return meterMatch;
    }

    // 3. Active lock claims on selectedNode.id (prefer current operator's active claim if multiple share device)
    const activeClaimPermitIds = new Set<Id>(deviceLocks[selectedNode.id]?.activePermitIds ?? []);
    const operatorClaimPermitIds = new Set<Id>();
    for (const claim of Object.values(snapshot.claims)) {
      if (claim.releasedAt) continue;
      const eqLock = snapshot.equipmentLocks[claim.equipmentLockId];
      if (eqLock && !eqLock.removedAt && eqLock.deviceId === selectedNode.id) {
        activeClaimPermitIds.add(claim.permitId);
        if (claim.workerAccountId === currentUser.accountId) {
          operatorClaimPermitIds.add(claim.permitId);
        }
      }
    }
    return (
      allPermits.find((p) => operatorClaimPermitIds.has(p.id)) ??
      allPermits.find((p) => activeClaimPermitIds.has(p.id))
    );
  }, [
    selectedNode,
    nodeMeter,
    snapshot.permits,
    snapshot.claims,
    snapshot.equipmentLocks,
    deviceLocks,
    currentUser.accountId,
  ]);

  const allowedMeterIds = useMemo(
    () => activePermit?.scope.requiredMeterIds ?? [],
    [activePermit],
  );

  const allowedMeters = useMemo(
    () => snapshot.topology.meters.filter((m) => allowedMeterIds.includes(m.id)),
    [snapshot.topology.meters, allowedMeterIds],
  );

  // Sync meter selection strictly within activePermit.scope.requiredMeterIds
  useEffect(() => {
    if (nodeMeter && allowedMeterIds.includes(nodeMeter.id)) {
      setSelectedMeterId(nodeMeter.id);
    } else if (allowedMeterIds.length > 0 && !allowedMeterIds.includes(selectedMeterId)) {
      setSelectedMeterId(allowedMeterIds[0]);
    } else if (allowedMeterIds.length === 0 && selectedMeterId !== '') {
      setSelectedMeterId('');
    }
  }, [nodeMeter, allowedMeterIds, selectedMeterId]);

  const handleComputeMinCut = async () => {
    if (!selectedNode) return;
    setBusyKey('mincut');
    try {
      const res = await callResolver('computeMinCut', {
        siteId: snapshot.siteId,
        equipmentId: selectedNode.id,
      });
      if (res.ok) {
        onIsolationPlanChange(res.data);
      }
    } finally {
      setBusyKey(null);
    }
  };

  const handleRunSimulation = async (overrideDevice?: Id, overridePos?: 'OPEN' | 'CLOSED') => {
    const dev = overrideDevice ?? simDeviceId;
    const pos = overridePos ?? simDesiredPos;
    setBusyKey('sim');
    try {
      const hasR4 = snapshot.topology.nodes.some((n) => n.id === 'R4');
      const res = await callResolver('simulateSwitch', {
        siteId: snapshot.siteId,
        actions: [{ deviceId: dev, desiredPosition: pos }],
        serviceGoal:
          restoreRackGoal && hasR4
            ? { targetNodeId: 'R4', minEnergizedPorts: 1 }
            : undefined,
      });
      if (res.ok) {
        onSimulationChange(res.data);
      }
    } finally {
      setBusyKey(null);
    }
  };

  const handlePermitPhase = async (targetPhase: 'WORK_ACTIVE' | 'CLEARANCE_REQUESTED' | 'RESTORED') => {
    if (!activePermit) return;
    setBusyKey(`phase-${targetPhase}`);
    setMeterFeedback(null);
    try {
      const res = await callResolver('transitionPermitPhase', {
        siteId: snapshot.siteId,
        permitId: activePermit.id,
        targetPhase,
        expectedStamp: snapshot.stamp,
        commandId: makeCommandId(`phase-${targetPhase.toLowerCase()}`),
      });
      if (res.ok) {
        onSiteUpdated(res.data);
      }
    } finally {
      setBusyKey(null);
    }
  };

  const handlePersonalLockMutation = async (action: 'affix' | 'release') => {
    if (!activePermit) return;
    setBusyKey(action);
    try {
      const method = action === 'affix' ? 'affixPersonalLock' : 'releasePersonalLock';
      const res = await callResolver(method, {
        siteId: snapshot.siteId,
        permitId: activePermit.id,
        deviceIds: selectedNode?.device ? [selectedNode.id] : undefined,
        expectedStamp: snapshot.stamp,
        commandId: makeCommandId(action),
      });
      if (res.ok) {
        onSiteUpdated(res.data);
      }
    } finally {
      setBusyKey(null);
    }
  };

  const bleedDevices = useMemo(
    () => snapshot.topology.nodes.filter((n) => n.kind === 'BLEED_VALVE'),
    [snapshot.topology.nodes],
  );
  const activeBleedDevice =
    selectedNode?.kind === 'BLEED_VALVE'
      ? selectedNode
      : bleedDevices[0];
  const bleedObs = activeBleedDevice ? snapshot.observations[activeBleedDevice.id] : undefined;
  const isBleedOpen = bleedObs?.position === 'OPEN' || bleedObs?.position === 'LOCKED_OPEN';

  const handleToggleBleed = async () => {
    if (!activeBleedDevice) return;
    setBusyKey('bleed');
    setMeterFeedback(null);
    try {
      const res = await callResolver('toggleBleedValve', {
        siteId: snapshot.siteId,
        deviceId: activeBleedDevice.id,
        desiredPosition: isBleedOpen ? 'CLOSED' : 'OPEN',
        expectedStamp: snapshot.stamp,
        commandId: makeCommandId('bleed'),
      });
      if (res.ok) {
        onSiteUpdated(res.data);
      }
    } finally {
      setBusyKey(null);
    }
  };

  const handleRecordMeter = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activePermit || !selectedMeterId || !allowedMeterIds.includes(selectedMeterId)) return;
    setBusyKey('meter');
    setMeterFeedback(null);
    try {
      const res = await callResolver('recordMeterEvidence', {
        siteId: snapshot.siteId,
        permitId: activePermit.id,
        meterId: selectedMeterId,
        reading: meterReadingInput.trim(),
        instrumentId: instrumentInput.trim() || 'FLUKE-87V-CAL',
        expectedStamp: snapshot.stamp,
        commandId: makeCommandId('meter'),
      });
      if (res.ok) {
        onSiteUpdated(res.data);
        setMeterFeedback({
          tone: 'success',
          text: `Verified exact ${meterReadingInput.trim()} zero-energy reading on ${selectedMeterId}.`,
        });
      } else {
        const isLiveEnergy =
          res.code === 'GUARD_BLOCKED' &&
          (res.details?.eventType === 'METER_LIVE_DETECTED' ||
            res.message.includes('METER_LIVE_DETECTED') ||
            res.message.toUpperCase().includes('LIVE ENERGY'));
        setMeterFeedback({
          tone: 'danger',
          text: isLiveEnergy
            ? `Live Energy Detected — ${res.message}`
            : res.message,
        });
        if (res.code === 'GUARD_BLOCKED') {
          const refreshed = await callResolver(
            'getSiteState',
            { siteId: snapshot.siteId },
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

  const handleResolveDraft = async (draftId: Id, action: 'APPLY' | 'DISMISS') => {
    setBusyKey(`draft-${draftId}`);
    try {
      const res = await callResolver('dismissOrApplyDraft', {
        siteId: snapshot.siteId,
        draftId,
        action,
        expectedStamp: snapshot.stamp,
        commandId: makeCommandId('draft'),
      });
      if (res.ok) {
        onSiteUpdated(res.data);
      }
    } finally {
      setBusyKey(null);
    }
  };

  const handleAskRovo = () => {
    const prompt = simulation && simulation.decision === 'BLOCKED'
      ? `Simulate closing ${simDeviceId} on site ${snapshot.siteId} (revision ${snapshot.revision}) and find a verified conflict-free switching sequence to restore power to Rack R4 without exposing ${simulation.allBlockingPermits.map((b) => b.issueKey).join(', ')}.`
      : `Inspect OSHA 1910.147 isolation, bleed valves, zero-energy meters, and Group Lockbox contention for equipment ${selectedNode?.id ?? 'P-201'}${activePermit ? ` (permit ${activePermit.issueKey})` : ''} on site ${snapshot.siteId}.`;
    void openRovoSafetyOfficer(prompt);
  };

  // Determine lock summary for selected node or active permit's primary shared device
  const inspectedLockSummary =
    (selectedNode && deviceLocks[selectedNode.id]) ||
    (activePermit?.scope.mandatoryDeviceIds[0]
      ? deviceLocks[activePermit.scope.mandatoryDeviceIds[0]]
      : undefined);

  const userHoldsPersonalLockOnPermit = useMemo(() => {
    if (!activePermit) return false;
    return Object.values(snapshot.claims).some(
      (c) =>
        c.permitId === activePermit.id &&
        c.workerAccountId === currentUser.accountId &&
        !c.releasedAt,
    );
  }, [snapshot.claims, activePermit, currentUser.accountId]);

  const pendingDrafts = stagedDrafts.filter((d) => d.status === 'PENDING');
  const relatedEval = activePermit ? permitEvaluations[activePermit.id] : undefined;
  const selectedObs = selectedNode ? snapshot.observations[selectedNode.id] : undefined;
  const primarySimWitness = useMemo(
    () => selectPrimarySimulationWitness(simulation, selectedNode?.id),
    [simulation, selectedNode?.id],
  );
  const trappedResidualBadgeText = useMemo(() => {
    const unresolved = site.proofReachability.unresolvedResidualIds;
    if (unresolved.length === 0) return 'BLED ✓';
    const firstSpec = snapshot.topology.residuals.find((r) => r.id === unresolved[0]);
    return firstSpec
      ? `${firstSpec.nominalReading} ${firstSpec.unit} TRAPPED`
      : `${unresolved.length} RESIDUAL TRAPPED`;
  }, [site.proofReachability.unresolvedResidualIds, snapshot.topology.residuals]);

  return (
    <aside className="ze-inspector" aria-label="Equipment and Group Lockbox Inspector">
      {/* 1. Selected Equipment Header */}
      {selectedNode && (
        <section className="ze-card">
          <div className="ze-card-title">
            <span>Selected Equipment</span>
            <span className="ze-pill" data-tone={relatedEval?.zeroEnergyVerified ? 'verified' : 'fluid'}>
              {selectedNode.kind}
            </span>
          </div>
          <div className="ze-row">
            <div>
              <strong className="ze-mono">{selectedNode.id}</strong> — {selectedNode.label}
            </div>
            <select
              className="ze-select"
              aria-label="Jump to equipment node"
              value={selectedNode.id}
              onChange={(e) => onSelectNode(e.target.value)}
            >
              {snapshot.topology.nodes.map((n) => (
                <option key={n.id} value={n.id}>
                  {n.id} ({n.kind})
                </option>
              ))}
            </select>
          </div>
          <div className="ze-kv-list">
            <span className="ze-kv-key">Zone / Rating</span>
            <span className="ze-kv-val">
              {selectedNode.zoneIds.join(', ') || '—'} · {selectedNode.ratedLabel ?? '—'}
            </span>
            <span className="ze-kv-key">Ports</span>
            <span className="ze-kv-val">
              {selectedNode.ports.map((p) => `${p.id}:${p.carrier.replace('ELECTRICAL_', '').replace('PRESSURIZED_', '')}`).join(', ')}
            </span>
            {selectedObs && (
              <>
                <span className="ze-kv-key">Observed State</span>
                <span className="ze-kv-val">
                  {selectedObs.position} {selectedObs.fault !== 'NONE' ? `[FAULT: ${selectedObs.fault}]` : ''}
                </span>
              </>
            )}
          </div>
          <div className="ze-row-wrap">
            <button
              type="button"
              className="ze-btn"
              data-variant="primary"
              disabled={busyKey === 'mincut'}
              onClick={() => void handleComputeMinCut()}
            >
              {busyKey === 'mincut' ? 'Solving Min-Cut…' : `Compute Min-Cut Isolation (${selectedNode.id})`}
            </button>
            <button
              type="button"
              className="ze-btn"
              data-variant="rovo"
              onClick={handleAskRovo}
            >
              ✦ Ask Rovo Safety Officer
            </button>
          </div>

          {/* Min-Cut Result Card */}
          {isolationPlan && (
            <div
              className="ze-card"
              data-tone={
                isolationPlan.status === 'OPTIMAL'
                  ? 'success'
                  : isolationPlan.status === 'CANNOT_ISOLATE'
                    ? 'danger'
                    : 'warning'
              }
            >
              <div className="ze-row">
                <strong className="ze-mono">
                  MIN-CUT: {isolationPlan.status} ({isolationPlan.targetNodeId})
                </strong>
                <button
                  type="button"
                  className="ze-btn ze-btn-sm"
                  onClick={() => onIsolationPlanChange(null)}
                >
                  Clear
                </button>
              </div>
              {isolationPlan.status === 'OPTIMAL' && (
                <div className="ze-col">
                  <div className="ze-mono">
                    Isolators: {isolationPlan.isolators.map((i, idx) => `[L${idx + 1}] ${i.deviceId}=${i.requiredPosition}`).join(', ') || 'None'}
                  </div>
                  <div className="ze-mono">
                    Bleed: {isolationPlan.dischargeRequirements.map((b, idx) => `[B${idx + 1}] ${b.deviceId}=${b.requiredPosition}`).join(', ') || 'None'} · Meters: {isolationPlan.meterIds.map((m, idx) => `[M${idx + 1}] ${m}`).join(', ') || 'None'}
                  </div>
                  <div className="ze-help-text">
                    Collateral Loss: {isolationPlan.affectedLoadIds.join(', ') || 'None'} · Redundancy Impact (1-of-2 Feed): {isolationPlan.lostRedundancyIds.join(', ') || 'None'}
                  </div>
                </div>
              )}
              {isolationPlan.status === 'CANNOT_ISOLATE' && (
                <div className="ze-mono">
                  PROVEN UNCUTTABLE: Faulted device blocks isolation ({isolationPlan.blockingWitnesses[0]?.nodeIds.join(' → ') || 'credible path active'}).
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* 2. What-If Counterfactual Switch Simulator */}
      <section className="ze-card">
        <div className="ze-card-title">
          <span>🧪 What-If Switch Simulator</span>
          <span className="ze-pill" data-tone="warning">READ-ONLY CLONE</span>
        </div>
        <div className="ze-row-wrap">
          <select
            className="ze-select"
            aria-label="Switch device to simulate"
            value={simDeviceId}
            onChange={(e) => setSimDeviceId(e.target.value)}
          >
            {switchableDevices.map((d) => (
              <option key={d.id} value={d.id}>
                {d.id} ({snapshot.observations[d.id]?.position ?? 'OPEN'})
              </option>
            ))}
          </select>
          <select
            className="ze-select"
            aria-label="Desired switch position"
            value={simDesiredPos}
            onChange={(e) => setSimDesiredPos(e.target.value as 'CLOSED' | 'OPEN')}
          >
            <option value="CLOSED">→ CLOSED</option>
            <option value="OPEN">→ OPEN</option>
          </select>
          <button
            type="button"
            className="ze-btn"
            data-variant="warning"
            disabled={busyKey === 'sim'}
            onClick={() => void handleRunSimulation()}
          >
            {busyKey === 'sim' ? 'Simulating…' : 'Simulate'}
          </button>
        </div>

        {snapshot.topology.nodes.some((n) => n.id === 'R4') && (
          <label className="ze-row-wrap">
            <input
              type="checkbox"
              checked={restoreRackGoal}
              onChange={(e) => setRestoreRackGoal(e.target.checked)}
            />
            <span>Service Goal: Find safe restoration sequence for <strong>Rack R4</strong></span>
          </label>
        )}

        {simulation && (
          <div
            className="ze-card"
            data-testid="simulation-verdict-card"
            data-tone={
              simulation.decision === 'BLOCKED'
                ? 'danger'
                : simulation.decision === 'UNKNOWN'
                  ? 'warning'
                  : 'success'
            }
          >
            <div className="ze-row">
              <strong className="ze-mono">
                {simulation.decision === 'BLOCKED'
                  ? `REFUSED / BLOCKED: ${simulation.allBlockingPermits.length} BLOCKING PERMITS`
                  : simulation.decision === 'UNKNOWN'
                    ? 'UNKNOWN / UNVERIFIED — Cannot Confirm Safe'
                    : 'No Modeled Conflict'}
              </strong>
              <button
                type="button"
                className="ze-btn ze-btn-sm"
                onClick={() => onSimulationChange(null)}
              >
                Reset
              </button>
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
              <div className="ze-col">
                {primarySimWitness && (
                  <div className="ze-mono" data-testid="witness-path-text">
                    Witness ({primarySimWitness.physicalHops} hops):{' '}
                    {primarySimWitness.nodeIds
                      .map((nid, idx) => (idx === 0 ? nid : `${['①', '②', '③', '④'][idx - 1] ?? '→'}→ ${nid}`))
                      .join(' ')}
                  </div>
                )}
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
                      {bp.redacted ? '[Restricted Permit]' : `${bp.issueKey} (${bp.holderDisplayNames.join(', ') || 'Locked'}) ↗`}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Safe Alternative Card — ONLY emerald when OPTIMAL/FEASIBLE_UNPROVEN with actions */}
            {simulation.safeAlternative &&
              ((simulation.safeAlternative.status === 'OPTIMAL' ||
                simulation.safeAlternative.status === 'FEASIBLE_UNPROVEN') &&
              simulation.safeAlternative.actions.length > 0 ? (
                <div className="ze-card" data-tone="success" data-testid="safe-alternative-card">
                  <div className="ze-row">
                    <strong className="ze-mono">Verified Safe Alternative ✓</strong>
                    <span className="ze-pill" data-tone="verified">
                      {simulation.safeAlternative.actions
                        .map((a) => `${a.deviceId}→${a.desiredPosition}`)
                        .join(', ')}
                    </span>
                  </div>
                  {simulation.safeAlternative.energizedPathNodeIds.length > 0 && (
                    <div className="ze-mono">
                      Emerald Path: {simulation.safeAlternative.energizedPathNodeIds.join(' → ')}
                    </div>
                  )}
                  <p className="ze-help-text">{simulation.safeAlternative.summary}</p>
                </div>
              ) : (
                <div
                  className="ze-card"
                  data-tone={simulation.safeAlternative.status === 'INFEASIBLE' ? 'danger' : 'warning'}
                  data-testid="safe-alternative-warning"
                >
                  <div className="ze-row">
                    <strong className="ze-mono">
                      No Safe Alternative Restoration Sequence Found
                    </strong>
                    <span className="ze-pill" data-tone="warning">
                      {simulation.safeAlternative.status}
                    </span>
                  </div>
                  <p className="ze-help-text">{simulation.safeAlternative.summary}</p>
                </div>
              ))}
          </div>
        )}
      </section>

      {/* 3. Group Lockbox & Personal Padlocks */}
      <section className="ze-card">
        <div className="ze-card-title">
          <span>Group Lockbox (1910.147(f)(3))</span>
          <span className="ze-pill" data-tone="rovo">
            🔒 {inspectedLockSummary?.lockCount ?? 0} LOCKS
          </span>
        </div>
        {activePermit ? (
          <div className="ze-row">
            <span>
              Permit{' '}
              <button
                type="button"
                className="ze-btn ze-btn-sm"
                onClick={() => void openJiraIssue(activePermit.issueKey)}
              >
                {activePermit.issueKey} ↗
              </button>
            </span>
            <span
              className="ze-pill"
              data-tone={relatedEval?.zeroEnergyVerified ? 'verified' : 'warning'}
            >
              {relatedEval?.effectiveState ?? activePermit.phase}
            </span>
          </div>
        ) : (
          <p className="ze-help-text">
            No permit directly covers {selectedNode?.id ?? 'this node'}.
          </p>
        )}

        {inspectedLockSummary && inspectedLockSummary.activePersonalLocks.length > 0 ? (
          <div className="ze-col">
            {inspectedLockSummary.activePersonalLocks.map((pl) => {
              const isMine = pl.holderAccountId === currentUser.accountId;
              return (
                <div key={pl.lockId} className="ze-row">
                  <span className="ze-mono">
                    🔒 {pl.holderDisplayName} ({pl.serial})
                  </span>
                  <span className="ze-pill" data-tone={isMine ? 'verified' : 'rovo'}>
                    {pl.issueKeys.join(', ')}
                  </span>
                </div>
              );
            })}
          </div>
        ) : (
          <p className="ze-help-text">No active personal locks on this device.</p>
        )}

        {activePermit && (
          <div className="ze-row-wrap">
            {activePermit.phase === 'ZERO_ENERGY_VERIFIED' && (
              <button
                type="button"
                className="ze-btn ze-btn-sm"
                data-variant="success"
                disabled={busyKey === 'phase-WORK_ACTIVE'}
                onClick={() => void handlePermitPhase('WORK_ACTIVE')}
              >
                Start Work
              </button>
            )}
            {activePermit.phase === 'WORK_ACTIVE' && (
              <button
                type="button"
                className="ze-btn ze-btn-sm"
                data-variant="warning"
                disabled={busyKey === 'phase-CLEARANCE_REQUESTED'}
                onClick={() => void handlePermitPhase('CLEARANCE_REQUESTED')}
              >
                Request Clearance
              </button>
            )}
            {activePermit.phase === 'CLEARANCE_REQUESTED' && (
              <button
                type="button"
                className="ze-btn ze-btn-sm"
                data-variant="primary"
                disabled={
                  busyKey === 'phase-RESTORED' || !relatedEval?.canTransitionTo.RESTORED.allowed
                }
                title={relatedEval?.canTransitionTo.RESTORED.reasons.join('; ') || 'Mark restored'}
                onClick={() => void handlePermitPhase('RESTORED')}
              >
                Mark Restored
              </button>
            )}
            {!userHoldsPersonalLockOnPermit ? (
              <button
                type="button"
                className="ze-btn"
                data-variant="primary"
                disabled={busyKey === 'affix'}
                onClick={() => void handlePersonalLockMutation('affix')}
              >
                🔒 Affix My Padlock ({activePermit.issueKey})
              </button>
            ) : (
              <button
                type="button"
                className="ze-btn"
                data-variant="danger"
                disabled={busyKey === 'release'}
                onClick={() => void handlePersonalLockMutation('release')}
              >
                🔓 Release My Padlock Only
              </button>
            )}
          </div>
        )}
        <p className="ze-help-text">
          OSHA 1910.147(e)(3): Workers can only affix or release their own personal lock. Coworker locks remain enforced.
        </p>
      </section>

      {/* 4. Stored Residual Bleed & Canonical 0.0 Meter Verification */}
      <section className="ze-card">
        <div className="ze-card-title">
          <span>Bleed & Zero-Energy Test (0.0)</span>
          <span
            className="ze-pill"
            data-tone={site.proofReachability.unresolvedResidualIds.length === 0 ? 'verified' : 'warning'}
          >
            {trappedResidualBadgeText}
          </span>
        </div>

        {activeBleedDevice && (
          <div className="ze-row">
            <span className="ze-mono">
              {activeBleedDevice.id}: {isBleedOpen ? 'OPEN (VENTING)' : 'CLOSED'}
            </span>
            <button
              type="button"
              className="ze-btn ze-btn-sm"
              data-variant={isBleedOpen ? 'default' : 'warning'}
              disabled={busyKey === 'bleed'}
              onClick={() => void handleToggleBleed()}
            >
              {isBleedOpen ? `Close ${activeBleedDevice.id}` : `Vent Bleed Valve ${activeBleedDevice.id}`}
            </button>
          </div>
        )}

        {activePermit && allowedMeters.length > 0 ? (
          <form className="ze-col" onSubmit={(e) => void handleRecordMeter(e)}>
            <div className="ze-row-wrap">
              <select
                className="ze-select"
                aria-label="Target meter point"
                value={selectedMeterId}
                onChange={(e) => setSelectedMeterId(e.target.value)}
              >
                {allowedMeters.map((m) => {
                  const evs = snapshot.meters[m.id] ?? [];
                  const latestEv = evs[evs.length - 1];
                  const okZero = Boolean(latestEv && isExactZeroReading(latestEv.reading));
                  const liveDetected = Boolean(latestEv && !isExactZeroReading(latestEv.reading));
                  return (
                    <option key={m.id} value={m.id}>
                      {m.id} ({m.unit}){' '}
                      {okZero
                        ? '✓ 0.0'
                        : liveDetected
                          ? `! LIVE (${latestEv.reading})`
                          : '· Pending'}
                    </option>
                  );
                })}
              </select>
              <input
                type="text"
                className="ze-input ze-mono"
                aria-label="Canonical decimal meter reading"
                value={meterReadingInput}
                onChange={(e) => setMeterReadingInput(e.target.value)}
                placeholder="0.0"
                size={7}
              />
              <button
                type="submit"
                className="ze-btn ze-btn-sm"
                data-variant="success"
                disabled={busyKey === 'meter' || !selectedMeterId}
              >
                Verify 0.0
              </button>
            </div>
            <div className="ze-row-wrap">
              <input
                type="text"
                className="ze-input ze-mono"
                aria-label="Calibrated instrument serial"
                value={instrumentInput}
                onChange={(e) => setInstrumentInput(e.target.value)}
                placeholder="FLUKE-87V-CAL"
              />
              <button
                type="button"
                className="ze-btn ze-btn-sm"
                onClick={() => setMeterReadingInput('0.0')}
              >
                Set &quot;0.0&quot;
              </button>
              <button
                type="button"
                className="ze-btn ze-btn-sm"
                onClick={() => setMeterReadingInput('12.4')}
              >
                Test Live &quot;12.4&quot;
              </button>
            </div>
          </form>
        ) : (
          <p className="ze-help-text" data-testid="no-meter-permit-note">
            {activePermit
              ? `Permit ${activePermit.issueKey} requires no zero-energy meter points.`
              : `Select a permitted equipment node, locked isolator, or required meter point to record zero-energy meter evidence.`}
          </p>
        )}

        {meterFeedback && (
          <div className="ze-card" data-tone={meterFeedback.tone}>
            <span className="ze-mono">{meterFeedback.text}</span>
          </div>
        )}
      </section>

      {/* 5. Staged Rovo Remediation Drafts Tray */}
      {pendingDrafts.length > 0 && (
        <section className="ze-card" data-tone="rovo">
          <div className="ze-card-title">
            <span>✦ Staged Rovo Drafts ({pendingDrafts.length})</span>
            <span className="ze-pill" data-tone="rovo">HUMAN REVIEW</span>
          </div>
          {pendingDrafts.map((draft) => (
            <div key={draft.id} className="ze-col">
              <div className="ze-mono">
                {draft.remediationType} {draft.issueKey ? `· ${draft.issueKey}` : ''}
              </div>
              <p className="ze-help-text">{draft.rationale}</p>
              <div className="ze-row-wrap">
                <button
                  type="button"
                  className="ze-btn ze-btn-sm"
                  data-variant="primary"
                  disabled={busyKey === `draft-${draft.id}`}
                  onClick={() => void handleResolveDraft(draft.id, 'APPLY')}
                >
                  Review & Acknowledge
                </button>
                <button
                  type="button"
                  className="ze-btn ze-btn-sm"
                  disabled={busyKey === `draft-${draft.id}`}
                  onClick={() => void handleResolveDraft(draft.id, 'DISMISS')}
                >
                  Dismiss
                </button>
              </div>
            </div>
          ))}
        </section>
      )}
    </aside>
  );
}
