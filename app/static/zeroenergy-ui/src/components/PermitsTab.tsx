import React, { Suspense, lazy, useEffect, useMemo, useState } from 'react';
import type {
  Hazard,
  Id,
  NormalPhase,
  Permit,
  TopologyNode,
} from '../../../../src/domain/zeroenergy/types';
import type {
  JiraSearchCandidate,
  SiteViewPayload,
} from '../../../../src/handlers/resolverContract';
import {
  callResolver,
  makeCommandId,
  openJiraIssue,
  openJiraJql,
} from '../bridge';
const LazyRunbookAndCertificateModal = lazy(() =>
  import('./RunbookAndCertificateModal').then((m) => ({ default: m.RunbookAndCertificateModal })),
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

function pickDefaultBindNodeId(nodes: TopologyNode[]): Id {
  const nonSourcePreferred = nodes.find(
    (n) => n.sourcePorts.length === 0 && PREFERRED_BIND_KINDS.has(n.kind),
  );
  if (nonSourcePreferred) return nonSourcePreferred.id;
  const nonSourceAny = nodes.find((n) => n.sourcePorts.length === 0);
  if (nonSourceAny) return nonSourceAny.id;
  return nodes[0]?.id ?? '';
}

export interface PermitsTabProps {
  site: SiteViewPayload;
  onSiteUpdated: (next: SiteViewPayload) => void;
  onOpenRunbookModal?: (targetNodeId: Id, permitId?: Id) => void;
}

export function PermitsTab({
  site,
  onSiteUpdated,
  onOpenRunbookModal,
}: PermitsTabProps): React.ReactElement {
  const { snapshot, permitEvaluations, liveJiraIssues, deviceLocks } = site;
  const permits = useMemo(() => Object.values(snapshot.permits), [snapshot.permits]);

  // Dynamically derive top locked device for zeroEnergySharingLock(...) JQL chip — NEVER hardcode "TB-1"!
  const topLockedDeviceId = useMemo(() => {
    const lockedSorted = Object.values(deviceLocks)
      .filter((dl) => dl.lockCount > 0)
      .sort((a, b) => {
        if (b.activePermitIds.length !== a.activePermitIds.length) {
          return b.activePermitIds.length - a.activePermitIds.length;
        }
        if (b.lockCount !== a.lockCount) return b.lockCount - a.lockCount;
        const aIsTie = snapshot.topology.nodes.find((n) => n.id === a.deviceId)?.kind === 'TIE_BREAKER' ? 1 : 0;
        const bIsTie = snapshot.topology.nodes.find((n) => n.id === b.deviceId)?.kind === 'TIE_BREAKER' ? 1 : 0;
        if (bIsTie !== aIsTie) return bIsTie - aIsTie;
        return a.deviceId.localeCompare(b.deviceId);
      });
    if (lockedSorted[0]) return lockedSorted[0].deviceId;
    const firstLockable = snapshot.topology.nodes.find((n) => n.device?.lockable);
    if (firstLockable) return firstLockable.id;
    const firstDevice = snapshot.topology.nodes.find((n) => Boolean(n.device));
    return firstDevice?.id ?? '';
  }, [deviceLocks, snapshot.topology.nodes]);

  const nativeJqlChips = useMemo(() => {
    const chips: Array<{ label: string; jql: string; tone: 'danger' | 'warning' | 'rovo' }> = [
      {
        label: 'issue in zeroEnergyBackfeedHazard()',
        jql: 'issue in zeroEnergyBackfeedHazard()',
        tone: 'danger',
      },
      {
        label: 'issue in zeroEnergyUnverifiedIsolation()',
        jql: 'issue in zeroEnergyUnverifiedIsolation()',
        tone: 'warning',
      },
    ];
    if (topLockedDeviceId) {
      chips.push({
        label: `issue in zeroEnergySharingLock("${topLockedDeviceId}")`,
        jql: `issue in zeroEnergySharingLock("${topLockedDeviceId}")`,
        tone: 'rovo',
      });
    }
    chips.push({
      label: 'zeLockCount >= 2',
      jql: 'zeLockCount >= 2',
      tone: 'rovo',
    });
    return chips;
  }, [topLockedDeviceId]);

  const [bindModalOpen, setBindModalOpen] = useState<boolean>(false);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [candidates, setCandidates] = useState<JiraSearchCandidate[]>([]);
  const [searching, setSearching] = useState<boolean>(false);
  const [bindIssueKey, setBindIssueKey] = useState<string>('');
  const [bindNodeId, setBindNodeId] = useState<Id>(() =>
    pickDefaultBindNodeId(snapshot.topology.nodes),
  );
  const [bindHazards, setBindHazards] = useState<Hazard[]>(['LIVE_ELECTRICAL']);
  const [bindStartHour, setBindStartHour] = useState<number>(12);
  const [bindDurationMin, setBindDurationMin] = useState<number>(60);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [inlineRunbookPermit, setInlineRunbookPermit] = useState<Permit | null>(null);

  // Reset bindNodeId whenever facility changes so it always defaults to a valid non-source equipment node
  useEffect(() => {
    setBindNodeId(pickDefaultBindNodeId(snapshot.topology.nodes));
  }, [snapshot.siteId, snapshot.topology.nodes]);

  // Debounced Jira Issue search inside Bind Modal (bindIssueKey deliberately omitted so candidate clicks don't re-fetch!)
  useEffect(() => {
    if (!bindModalOpen) return undefined;
    let cancelled = false;
    const timer = setTimeout(() => {
      setSearching(true);
      void callResolver('searchJiraIssues', {
        query: searchQuery,
        projectKey: snapshot.projectKey,
      }).then((res) => {
        if (cancelled) return;
        setSearching(false);
        if (res.ok) {
          setCandidates(res.data);
          setBindIssueKey((prev) => prev || res.data[0]?.issueKey || '');
        }
      });
    }, 240);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [bindModalOpen, searchQuery, snapshot.projectKey]);

  const toggleHazard = (hz: Hazard) => {
    setBindHazards((prev) =>
      prev.includes(hz) ? prev.filter((x) => x !== hz) : [...prev, hz],
    );
  };

  const handleBindSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanKey = bindIssueKey.trim().toUpperCase();
    if (!cleanKey || !bindNodeId) return;
    setBusyKey('bind');
    setErrorText(null);
    try {
      const res = await callResolver('bindJiraIssue', {
        siteId: snapshot.siteId,
        issueKey: cleanKey,
        targetNodeId: bindNodeId,
        hazards: bindHazards.length > 0 ? bindHazards : ['LIVE_ELECTRICAL'],
        proposedStartMinute: bindStartHour * 60,
        durationMinutes: bindDurationMin,
      });
      if (res.ok) {
        onSiteUpdated(res.data);
        setBindModalOpen(false);
        setBindIssueKey('');
      } else {
        setErrorText(res.message);
      }
    } finally {
      setBusyKey(null);
    }
  };

  const handleUnbind = async (permitId: Id) => {
    setBusyKey(`unbind-${permitId}`);
    try {
      const res = await callResolver('unbindJiraIssue', {
        siteId: snapshot.siteId,
        permitId,
      });
      if (res.ok) {
        onSiteUpdated(res.data);
      }
    } finally {
      setBusyKey(null);
    }
  };

  const handlePhaseTransition = async (permitId: Id, targetPhase: NormalPhase) => {
    setBusyKey(`phase-${permitId}`);
    setErrorText(null);
    try {
      const res = await callResolver('transitionPermitPhase', {
        siteId: snapshot.siteId,
        permitId,
        targetPhase,
        expectedStamp: snapshot.stamp,
        commandId: makeCommandId('phase'),
      });
      if (res.ok) {
        onSiteUpdated(res.data);
      } else {
        setErrorText(res.message);
      }
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <div className="ze-page-section">
      {/* Native Forge JQL Chips */}
      <section className="ze-card">
        <div className="ze-row-wrap">
          <div className="ze-col">
            <h3 className="ze-brand-title">Native Forge JQL Functions &amp; Indexed Entity Properties</h3>
            <p className="ze-help-text">
              1-click launch into Jira Issue Navigator powered by <code>jira:jqlFunction</code> and <code>com.zeroenergy.permit</code> search aliases.
            </p>
          </div>
          <button
            type="button"
            className="ze-btn"
            data-variant="primary"
            onClick={() => setBindModalOpen(true)}
          >
            + Bind Existing Jira Ticket
          </button>
        </div>

        <div className="ze-row-wrap">
          {nativeJqlChips.map((chip) => (
            <button
              key={chip.jql}
              type="button"
              className="ze-btn ze-btn-sm ze-mono"
              data-variant={chip.tone === 'danger' ? 'danger' : chip.tone === 'warning' ? 'warning' : 'rovo'}
              onClick={() => void openJiraJql(chip.jql)}
            >
              {chip.label} ↗
            </button>
          ))}
        </div>
      </section>

      {errorText && (
        <div className="ze-card" data-tone="danger">
          <span className="ze-mono">{errorText}</span>
        </div>
      )}

      {/* Bound Permits Table */}
      <div className="ze-table-wrap">
        <table className="ze-table">
          <thead>
            <tr>
              <th>Jira Permit</th>
              <th>Summary &amp; Live Status</th>
              <th>Equipment &amp; Zone</th>
              <th>Hazards</th>
              <th>OSHA Permit State</th>
              <th>Locks</th>
              <th>Zero-Energy</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {permits.map((permit) => {
              const ev = permitEvaluations[permit.id];
              const live =
                liveJiraIssues[permit.jiraIssueId] ?? liveJiraIssues[permit.issueKey];
              const unavailable = !live || !live.accessible;
              const isRestrictedLabel = permit.issueKey.startsWith('[Restricted');

              return (
                <tr key={permit.id}>
                  <td>
                    <button
                      type="button"
                      className="ze-btn ze-btn-sm ze-mono"
                      disabled={unavailable || isRestrictedLabel}
                      onClick={() => void openJiraIssue(permit.issueKey)}
                    >
                      {permit.issueKey} {!unavailable && !isRestrictedLabel ? '↗' : ''}
                    </button>
                  </td>
                  <td>
                    <div className="ze-col">
                      <span>{permit.summary}</span>
                      <div className="ze-row-wrap">
                        {unavailable ? (
                          <span
                            className="ze-pill"
                            data-tone="danger"
                            data-testid={`permit-unavailable-${permit.id}`}
                          >
                            UNAVAILABLE ({live?.errorCode ?? '403/404'})
                          </span>
                        ) : (
                          <span className="ze-pill" data-tone="verified">
                            Jira: {live.statusName}
                          </span>
                        )}
                        {permit.isExample && <span className="ze-pill">EXAMPLE</span>}
                      </div>
                    </div>
                  </td>
                  <td className="ze-mono">
                    {permit.scope.targetNodeId} · {permit.scope.zoneIds.join(', ')}
                  </td>
                  <td>
                    <div className="ze-row-wrap">
                      {permit.scope.hazards.map((hz) => (
                        <span key={hz} className="ze-pill" data-tone={hz === 'HOT_WORK' ? 'danger' : 'warning'}>
                          {hz}
                        </span>
                      ))}
                    </div>
                  </td>
                  <td>
                    <span
                      className="ze-pill"
                      data-tone={
                        ev?.effectiveState === 'BACKFEED_BLOCKED'
                          ? 'danger'
                          : ev?.zeroEnergyVerified
                            ? 'verified'
                            : 'warning'
                      }
                    >
                      {ev?.effectiveState ?? permit.phase}
                    </span>
                  </td>
                  <td className="ze-mono">🔒 {ev?.lockCount ?? 0}</td>
                  <td>
                    <span
                      className="ze-pill"
                      data-tone={ev?.zeroEnergyVerified ? 'verified' : 'warning'}
                    >
                      {ev?.zeroEnergyVerified ? '0.0 VERIFIED ✓' : 'UNVERIFIED'}
                    </span>
                  </td>
                  <td>
                    <div className="ze-row-wrap">
                      <button
                        type="button"
                        className="ze-btn ze-btn-sm"
                        onClick={() => {
                          if (onOpenRunbookModal) {
                            onOpenRunbookModal(permit.scope.targetNodeId, permit.id);
                          } else {
                            setInlineRunbookPermit(permit);
                          }
                        }}
                      >
                        📋 Tag
                      </button>
                      {permit.phase === 'ZERO_ENERGY_VERIFIED' && (
                        <button
                          type="button"
                          className="ze-btn ze-btn-sm"
                          data-variant="success"
                          disabled={busyKey === `phase-${permit.id}`}
                          onClick={() => void handlePhaseTransition(permit.id, 'WORK_ACTIVE')}
                        >
                          Start Work
                        </button>
                      )}
                      {permit.phase === 'WORK_ACTIVE' && (
                        <button
                          type="button"
                          className="ze-btn ze-btn-sm"
                          data-variant="warning"
                          disabled={busyKey === `phase-${permit.id}`}
                          onClick={() =>
                            void handlePhaseTransition(permit.id, 'CLEARANCE_REQUESTED')
                          }
                        >
                          Request Clearance
                        </button>
                      )}
                      {permit.phase === 'CLEARANCE_REQUESTED' && (
                        <button
                          type="button"
                          className="ze-btn ze-btn-sm"
                          data-variant="primary"
                          disabled={
                            busyKey === `phase-${permit.id}` ||
                            !ev?.canTransitionTo.RESTORED.allowed
                          }
                          title={ev?.canTransitionTo.RESTORED.reasons.join('; ') || 'Mark restored'}
                          onClick={() => void handlePhaseTransition(permit.id, 'RESTORED')}
                        >
                          Mark Restored
                        </button>
                      )}
                      <button
                        type="button"
                        className="ze-btn ze-btn-sm"
                        disabled={busyKey === `unbind-${permit.id}`}
                        onClick={() => void handleUnbind(permit.id)}
                      >
                        Unbind
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Bind Existing Jira Ticket Modal */}
      {bindModalOpen && (
        <div
          className="ze-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Bind Existing Jira Ticket to Equipment Node"
        >
          <form className="ze-modal" onSubmit={(e) => void handleBindSubmit(e)}>
            <div className="ze-row">
              <h3 className="ze-brand-title">Bind Existing Jira Ticket to SCADA Equipment</h3>
              <button
                type="button"
                className="ze-btn ze-btn-sm"
                onClick={() => setBindModalOpen(false)}
              >
                Close
              </button>
            </div>

            <div className="ze-form-field">
              <label className="ze-field-label" htmlFor="ze-issue-search">
                Search Jira Issues (<code>asUser()</code> Picker + JQL)
              </label>
              <input
                id="ze-issue-search"
                type="text"
                className="ze-input"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search by key or summary (e.g. OPS-188, capacitor, pump)…"
              />
            </div>

            <div className="ze-col">
              {searching ? (
                <div className="ze-skeleton-block" />
              ) : (
                candidates.map((cand) => (
                  <button
                    key={cand.issueKey}
                    type="button"
                    className="ze-btn"
                    data-variant={bindIssueKey === cand.issueKey ? 'primary' : 'default'}
                    onClick={() => setBindIssueKey(cand.issueKey)}
                  >
                    <span className="ze-mono">{cand.issueKey}</span> — {cand.summary} ({cand.statusName})
                  </button>
                ))
              )}
            </div>

            <div className="ze-grid-2">
              <div className="ze-form-field">
                <label className="ze-field-label" htmlFor="ze-bind-key">
                  Selected Issue Key
                </label>
                <input
                  id="ze-bind-key"
                  type="text"
                  className="ze-input ze-mono"
                  value={bindIssueKey}
                  onChange={(e) => setBindIssueKey(e.target.value)}
                  placeholder="OPS-188"
                  required
                />
              </div>

              <div className="ze-form-field">
                <label className="ze-field-label" htmlFor="ze-bind-node">
                  Target Equipment Node
                </label>
                <select
                  id="ze-bind-node"
                  className="ze-select"
                  value={bindNodeId}
                  onChange={(e) => setBindNodeId(e.target.value)}
                >
                  {snapshot.topology.nodes.map((n) => (
                    <option key={n.id} value={n.id}>
                      {n.id} — {n.label} ({n.zoneIds.join(', ')})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="ze-form-field">
              <span className="ze-field-label">SIMOPS Hazard Classes</span>
              <div className="ze-row-wrap">
                {ALL_HAZARDS.map((hz) => (
                  <button
                    key={hz}
                    type="button"
                    className="ze-btn ze-btn-sm"
                    data-variant={bindHazards.includes(hz) ? 'warning' : 'default'}
                    onClick={() => toggleHazard(hz)}
                  >
                    {bindHazards.includes(hz) ? '✓ ' : ''}
                    {hz}
                  </button>
                ))}
              </div>
            </div>

            <div className="ze-grid-2">
              <div className="ze-form-field">
                <label className="ze-field-label" htmlFor="ze-bind-hour">
                  Turnaround Start Hour (08–15)
                </label>
                <input
                  id="ze-bind-hour"
                  type="number"
                  min={8}
                  max={15}
                  className="ze-input ze-mono"
                  value={bindStartHour}
                  onChange={(e) => setBindStartHour(Number(e.target.value))}
                />
              </div>
              <div className="ze-form-field">
                <label className="ze-field-label" htmlFor="ze-bind-dur">
                  Duration (Minutes)
                </label>
                <input
                  id="ze-bind-dur"
                  type="number"
                  min={30}
                  max={240}
                  step={30}
                  className="ze-input ze-mono"
                  value={bindDurationMin}
                  onChange={(e) => setBindDurationMin(Number(e.target.value))}
                />
              </div>
            </div>

            <div className="ze-row">
              <span className="ze-help-text">
                Writes <code>com.zeroenergy.permit</code> immediately; never deletes existing ticket on cleanup.
              </span>
              <button
                type="submit"
                className="ze-btn"
                data-variant="primary"
                disabled={busyKey === 'bind' || !bindIssueKey.trim()}
              >
                {busyKey === 'bind' ? 'Binding…' : 'Bind Jira Ticket'}
              </button>
            </div>
          </form>
        </div>
      )}

      {inlineRunbookPermit && (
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
            targetNodeId={inlineRunbookPermit.scope.targetNodeId}
            permit={inlineRunbookPermit}
            initialTab="certificate"
            onClose={() => setInlineRunbookPermit(null)}
          />
        </Suspense>
      )}
    </div>
  );
}
