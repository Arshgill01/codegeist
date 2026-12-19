import React, { Suspense, lazy, useEffect, useMemo, useState } from 'react';
import type {
  Hazard,
  Id,

  Permit,
  TopologyNode,
} from '../../../../src/domain/zeroenergy/types';
import type {
  JiraSearchCandidate,
  SiteViewPayload,
} from '../../../../src/handlers/resolverContract';
import {
  callResolver,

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

}: PermitsTabProps): React.ReactElement {
  const { snapshot, deviceLocks } = site;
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

  const [failed,setFailed]=useState(0);
  const [confirm,setConfirm]=useState<string>();
  useEffect(()=>{
    let active=true;
    void callResolver('getSiteState',{siteId:snapshot.siteId,includeOutbox:true}).then(r=>{
     if(active&&r.ok&&r.data.snapshot.stamp===snapshot.stamp)setFailed(r.data.failedOutboxCount??0);
    });
    return ()=>{active=false};
  },[snapshot.siteId,snapshot.stamp]);
  return (<div className="ze-page-section"><h2>Permit management</h2>
   {failed>0&&<button disabled={!!busyKey} onClick={async()=>{
    setBusyKey('sync');
    const r=await callResolver('reconcilePendingOutbox',{siteId:snapshot.siteId});
    if(r.ok){setFailed(r.data.stillFailingCount);setErrorText(r.data.syncedCount+' synced · '+r.data.stillFailingCount+' outstanding')}
    setBusyKey(null);
   }}>Re-sync Jira · {failed}</button>}
   <button className="primary" onClick={()=>setBindModalOpen(true)}>Bind existing Jira ticket</button>
   {errorText&&<p role="status">{errorText}</p>}
   {permits.map(p=><div className="ruled" key={p.id}>{p.issueKey.startsWith('[')?'[Restricted Permit]':<>
   <button className="text" onClick={()=>openJiraIssue(p.issueKey)}>{p.issueKey} · {p.scope.targetNodeId}</button>
   <p>{p.summary}</p><small>{p.phase} · {p.scope.hazards.join(' · ')}</small>
   <div className="ze-row-wrap"><button onClick={()=>setInlineRunbookPermit(p)}>Runbook &amp; tag</button>
   <button disabled={!!busyKey} onClick={()=>confirm===p.id?handleUnbind(p.id):setConfirm(p.id)}>{confirm===p.id?'Confirm unbind':'Unbind'}</button></div></>}</div>)}
   <details><summary>Jira issue searches</summary>{nativeJqlChips.map(chip=><button key={chip.jql} onClick={()=>openJiraJql(chip.jql)}>{chip.label}</button>)}</details>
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
