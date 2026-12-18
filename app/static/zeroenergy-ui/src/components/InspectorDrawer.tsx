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

  // Pick relevant permit for selected node (or primary operator permit DC-102)
  const relatedPermit: Permit | undefined = useMemo(() => {
    const allPermits = Object.values(snapshot.permits);
    if (!selectedNode) return allPermits[0];
    return (
      allPermits.find((p) => p.scope.targetNodeId === selectedNode.id) ??
      allPermits.find((p) => p.scope.mandatoryDeviceIds.includes(selectedNode.id)) ??
      allPermits.find((p) => p.issueKey === 'DC-102') ??
      allPermits[0]
    );
  }, [snapshot.permits, selectedNode]);

  // Sync meter selection with related permit
  useEffect(() => {
    const reqMeters = relatedPermit?.scope.requiredMeterIds ?? [];
    if (selectedNode?.kind === 'METER_POINT') {
      setSelectedMeterId(selectedNode.id);
    } else if (reqMeters.length > 0 && !reqMeters.includes(selectedMeterId)) {
      setSelectedMeterId(reqMeters[0]);
    } else if (snapshot.topology.meters[0] && !snapshot.topology.meters.some((m) => m.id === selectedMeterId)) {
      setSelectedMeterId(snapshot.topology.meters[0].id);
    }
  }, [selectedNode, relatedPermit, snapshot.topology.meters, selectedMeterId]);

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

  const handlePersonalLockMutation = async (action: 'affix' | 'release') => {
    if (!relatedPermit) return;
    setBusyKey(action);
    try {
      const method = action === 'affix' ? 'affixPersonalLock' : 'releasePersonalLock';
      const res = await callResolver(method, {
        siteId: snapshot.siteId,
        permitId: relatedPermit.id,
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
    if (!relatedPermit || !selectedMeterId) return;
    setBusyKey('meter');
    setMeterFeedback(null);
    try {
      const res = await callResolver('recordMeterEvidence', {
        siteId: snapshot.siteId,
        permitId: relatedPermit.id,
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
        setMeterFeedback({
          tone: 'danger',
          text: res.message,
        });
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
      : `Inspect OSHA 1910.147 isolation, bleed valves, zero-energy meters, and Group Lockbox contention for equipment ${selectedNode?.id ?? 'P-201'} (permit ${relatedPermit?.issueKey ?? 'DC-102'}) on site ${snapshot.siteId}.`;
    void openRovoSafetyOfficer(prompt);
  };

  // Determine lock summary for selected node or related permit's primary shared device
  const inspectedLockSummary =
    (selectedNode && deviceLocks[selectedNode.id]) ||
    (relatedPermit?.scope.mandatoryDeviceIds[0]
      ? deviceLocks[relatedPermit.scope.mandatoryDeviceIds[0]]
      : undefined);

  const userHoldsPersonalLockOnPermit = useMemo(() => {
    if (!relatedPermit) return false;
    return Object.values(snapshot.claims).some(
      (c) =>
        c.permitId === relatedPermit.id &&
        c.workerAccountId === currentUser.accountId &&
        !c.releasedAt,
    );
  }, [snapshot.claims, relatedPermit, currentUser.accountId]);

  const pendingDrafts = stagedDrafts.filter((d) => d.status === 'PENDING');
  const relatedEval = relatedPermit ? permitEvaluations[relatedPermit.id] : undefined;
  const selectedObs = selectedNode ? snapshot.observations[selectedNode.id] : undefined;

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
            data-tone={simulation.decision === 'BLOCKED' ? 'danger' : 'success'}
          >
            <div className="ze-row">
              <strong className="ze-mono">
                {simulation.decision === 'BLOCKED'
                  ? `REFUSED: ${simulation.allBlockingPermits.length} BLOCKING PERMITS`
                  : 'VERIFIED: NO MODELED CONFLICT'}
              </strong>
              <button
                type="button"
                className="ze-btn ze-btn-sm"
                onClick={() => onSimulationChange(null)}
              >
                Reset
              </button>
            </div>

            {simulation.decision === 'BLOCKED' && (
              <div className="ze-col">
                {simulation.allBlockingPermits[0]?.witnesses[0] && (
                  <div className="ze-mono" data-testid="witness-path-text">
                    Witness ({simulation.allBlockingPermits[0].witnesses[0].physicalHops} hops):{' '}
                    {simulation.allBlockingPermits[0].witnesses[0].nodeIds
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
                      onClick={() => void openJiraIssue(bp.issueKey)}
                    >
                      {bp.redacted ? '[Restricted Permit]' : `${bp.issueKey} (${bp.holderDisplayNames.join(', ') || 'Locked'}) ↗`}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Verified Safe Alternative Card (Close QB -> R4.b) */}
            {simulation.safeAlternative && (
              <div className="ze-card" data-tone="success" data-testid="safe-alternative-card">
                <div className="ze-row">
                  <strong className="ze-mono">SAFE ALTERNATIVE VERIFIED ✓</strong>
                  <span className="ze-pill" data-tone="verified">
                    {simulation.safeAlternative.actions.map((a) => `${a.deviceId}→${a.desiredPosition}`).join(', ')}
                  </span>
                </div>
                <div className="ze-mono">
                  Emerald Path: {simulation.safeAlternative.energizedPathNodeIds.join(' → ')}
                </div>
                <p className="ze-help-text">{simulation.safeAlternative.summary}</p>
              </div>
            )}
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
        {relatedPermit && (
          <div className="ze-row">
            <span>
              Permit{' '}
              <button
                type="button"
                className="ze-btn ze-btn-sm"
                onClick={() => void openJiraIssue(relatedPermit.issueKey)}
              >
                {relatedPermit.issueKey} ↗
              </button>
            </span>
            <span
              className="ze-pill"
              data-tone={relatedEval?.zeroEnergyVerified ? 'verified' : 'warning'}
            >
              {relatedEval?.effectiveState ?? relatedPermit.phase}
            </span>
          </div>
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

        {relatedPermit && (
          <div className="ze-row-wrap">
            {!userHoldsPersonalLockOnPermit ? (
              <button
                type="button"
                className="ze-btn"
                data-variant="primary"
                disabled={busyKey === 'affix'}
                onClick={() => void handlePersonalLockMutation('affix')}
              >
                🔒 Affix My Padlock ({relatedPermit.issueKey})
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
            data-tone={site.observedReachability.unresolvedResidualIds.length === 0 ? 'verified' : 'warning'}
          >
            {site.observedReachability.unresolvedResidualIds.length === 0 ? 'BLED ✓' : '185.0 PSI TRAPPED'}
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

        <form className="ze-col" onSubmit={(e) => void handleRecordMeter(e)}>
          <div className="ze-row-wrap">
            <select
              className="ze-select"
              aria-label="Target meter point"
              value={selectedMeterId}
              onChange={(e) => setSelectedMeterId(e.target.value)}
            >
              {snapshot.topology.meters.map((m) => {
                const evs = snapshot.meters[m.id] ?? [];
                const okZero = evs.some((ev) => isExactZeroReading(ev.reading));
                return (
                  <option key={m.id} value={m.id}>
                    {m.id} ({m.unit}) {okZero ? '✓ 0.0' : '· Pending'}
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
              disabled={busyKey === 'meter'}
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
