import {rankedPermits,permitStatus,permitTotals,nextAction,restricted} from '../components/evidence';
import {Lamp} from '../components/InspectorDrawer';
import {equipmentHeading,facility,formatShortHash,plural} from '../utils/cryptoAndFormat';
import React, { useCallback, useEffect, useState } from 'react';
import type {
  BootstrapResponse,
  SiteViewPayload,
} from '../../../../src/handlers/resolverContract';
import {
  callResolver,
  closeForgeView,
  navigateToStudio,
  openJiraIssue,
  submitForgeView,
  subscribeForgeEvent,
} from '../bridge';

export interface GadgetViewProps {
  bootstrap: BootstrapResponse;
  editMode: boolean;
  configuredSiteId?: string;
  gadgetId?: string;
  onRefresh: () => Promise<void>;
}

export function GadgetView({
  bootstrap,
  editMode,
  configuredSiteId,
  gadgetId,
  onRefresh,
}: GadgetViewProps): React.ReactElement {
  const [selectedSiteId, setSelectedSiteId] = useState<string>(configuredSiteId || 'all');
  const [fetchedSite, setFetchedSite] = useState<SiteViewPayload | null>(null);
  const [allSiteStates, setAllSiteStates] = useState<Record<string, SiteViewPayload>>({});
  const [saving, setSaving] = useState<boolean>(false);

  useEffect(() => {
    if (!editMode && configuredSiteId) {
      setSelectedSiteId(configuredSiteId);
    }
  }, [editMode, configuredSiteId]);

  const loadSelectedFacilityState = useCallback(async () => {
    if (editMode) {
      setFetchedSite(null);
      return;
    }

    if (!selectedSiteId || selectedSiteId === 'all') {
      setFetchedSite(null);
      const nextMap: Record<string, SiteViewPayload> = {};
      if (bootstrap.activeSite) {
        nextMap[bootstrap.activeSite.snapshot.siteId] = bootstrap.activeSite;
      }
      const missingIds = bootstrap.sites
        .map((s) => s.siteId)
        .filter((id) => !nextMap[id]);
      if (missingIds.length > 0) {
        const results = await Promise.all(
          missingIds.map((id) => callResolver('getSiteState', { siteId: id }, { silent: true })),
        );
        for (const res of results) {
          if (res.ok) {
            nextMap[res.data.snapshot.siteId] = res.data;
          }
        }
      }
      setAllSiteStates(nextMap);
      return;
    }

    if (bootstrap.activeSite?.snapshot.siteId === selectedSiteId) {
      setFetchedSite(bootstrap.activeSite);
      return;
    }
    const res = await callResolver('getSiteState', { siteId: selectedSiteId }, { silent: true });
    if (res.ok) {
      setFetchedSite(res.data);
    } else {
      setFetchedSite(null);
    }
  }, [editMode, selectedSiteId, bootstrap.activeSite, bootstrap.sites]);

  useEffect(() => {
    void loadSelectedFacilityState();
  }, [loadSelectedFacilityState]);

  useEffect(() => {
    if (editMode) return undefined;
    let dispose: (() => void) | undefined;
    void subscribeForgeEvent('JIRA_DASHBOARD_GADGET_REFRESH', (payload) => {
      const incomingGadgetId =
        payload && typeof payload === 'object' && 'gadgetId' in payload
          ? String((payload as { gadgetId?: unknown }).gadgetId ?? '')
          : '';
      if (gadgetId && incomingGadgetId && incomingGadgetId !== gadgetId) {
        return;
      }
      void onRefresh().then(() => loadSelectedFacilityState());
    }).then((unsub) => {
      dispose = unsub;
    });
    return () => {
      dispose?.();
    };
  }, [editMode, gadgetId, onRefresh, loadSelectedFacilityState]);

  if (editMode) {
    const handleSaveConfig = async (e: React.FormEvent) => {
      e.preventDefault();
      setSaving(true);
      try {
        await submitForgeView({ siteId: selectedSiteId });
      } finally {
        setSaving(false);
      }
    };

    const handleCancelEdit = async () => {
      try {
        await closeForgeView();
      } catch {
        await submitForgeView({ siteId: configuredSiteId || 'all' });
      }
    };

    return (
      <div className="ze-surface-compact">
        <form
          className="ze-card"
          onSubmit={(e) => void handleSaveConfig(e)}
          data-testid="gadget-edit-form"
        >
          <h3 className="ze-brand-title">Configure ZeroEnergy Turnaround Readiness Gadget</h3>
          <div className="ze-form-field">
            <label className="ze-field-label" htmlFor="ze-gadget-facility">
              Monitored Facility Digital Twin
            </label>
            <select
              id="ze-gadget-facility"
              className="ze-select"
              value={selectedSiteId}
              onChange={(e) => setSelectedSiteId(e.target.value)}
            >
              <option value="all">All Facilities (Site Rollup)</option>
              {bootstrap.sites.map((s) => (
                <option key={s.siteId} value={s.siteId}>
                  [{s.projectKey}] {s.name}
                </option>
              ))}
            </select>
          </div>
          <div className="ze-row-wrap">
            <button
              type="submit"
              className="ze-btn"
              data-variant="primary"
              disabled={saving}
            >
              {saving ? 'Saving…' : 'Save Gadget Configuration'}
            </button>
            <button
              type="button"
              className="ze-btn"
              onClick={() => void handleCancelEdit()}
            >
              Cancel
            </button>
          </div>
        </form>
      </div>
    );
  }

  const all = selectedSiteId === 'all';
  const sites = all
    ? bootstrap.sites.map((row) =>
        allSiteStates[row.siteId] ??
        (bootstrap.activeSite?.snapshot.siteId === row.siteId ? bootstrap.activeSite : undefined),
      )
    : [fetchedSite?.snapshot.siteId === selectedSiteId ? fetchedSite : undefined];
  const loadedSites = sites.filter((s): s is SiteViewPayload => Boolean(s));

  const kpiActivePermits = loadedSites.reduce((acc, s) => acc + permitTotals(s).total, 0);
  const kpiProvenPermits = loadedSites.reduce((acc, s) => acc + permitTotals(s).proven, 0);
  const kpiBlockedPermits = loadedSites.reduce((acc, s) => acc + permitTotals(s).blocked, 0);
  const kpiActivePadlocks = loadedSites.reduce(
    (acc, s) => acc + Object.values(s.snapshot.personalLocks).filter((l) => !l.removedAt).length,
    0,
  );
  const kpiSimopsConflicts = loadedSites.reduce(
    (acc, s) => acc + s.simopsPlan.initialConflicts.length,
    0,
  );
  const kpiLedgerEvents = loadedSites.reduce((acc, s) => acc + s.eventCount, 0);
  const headSite = loadedSites[0] ?? bootstrap.activeSite;
  const headShortHash = headSite ? formatShortHash(headSite.headEventHash, 10) : '—';

  const rows = sites
    .flatMap((site) => {
      if (!site) return [];
      const totals = permitTotals(site);
      const list = rankedPermits(site)
        .filter((p) => p.phase !== 'RESTORED')
        .map((p) => {
          const status = permitStatus(site, p);
          const conflict = site.simopsPlan.initialConflicts.some(
            (c) => c.permitA === p.id || c.permitB === p.id,
          );
          const scheduleConflict = conflict && status.rank > 2;
          return {
            site,
            p,
            totals,
            status: scheduleConflict ? { rank: 2.5, label: 'Schedule conflict' } : status,
            action: restricted(p)
              ? 'Review access'
              : scheduleConflict
                ? 'Inspect SIMOPS'
                : nextAction(site, p, true),
          };
        })
        .sort((a, b) => a.status.rank - b.status.rank);
      return all ? list.slice(0, 1) : list;
    })
    .sort((a, b) => a.status.rank - b.status.rank);

  return (
    <main className="ze-surface-compact gadget">
      <div className="ze-row">
        <h2>Turnaround readiness</h2>
        <div className="ze-row-wrap">
          <button onClick={onRefresh}>Refresh</button>
          <button className="primary" onClick={() => navigateToStudio()}>Open Studio</button>
        </div>
      </div>

      <section className="kpi-strip" aria-label="Executive Turnaround KPIs">
        <div className="kpi-tile">
          <small>Active Permits</small>
          <strong>{kpiActivePermits}</strong>
          <span>{kpiProvenPermits}/{kpiActivePermits} zero-energy proven</span>
        </div>
        <div className="kpi-tile">
          <small>Active Padlocks</small>
          <strong className="lock">{kpiActivePadlocks}</strong>
          <span>Group Lockbox personal locks</span>
        </div>
        <div className="kpi-tile">
          <small>Blocked / Trapped</small>
          <strong className={kpiBlockedPermits > 0 ? 'hazard' : 'verified'}>{kpiBlockedPermits}</strong>
          <span>{plural(kpiSimopsConflicts, 'SIMOPS conflict')}</span>
        </div>
        <div className="kpi-tile">
          <small>Ledger SHA-256</small>
          <strong className="verified">#{kpiLedgerEvents}</strong>
          <span>{all && loadedSites.length > 1 ? `${loadedSites.length} chains · ${headShortHash}` : headShortHash}</span>
        </div>
      </section>

      {loadedSites.length > 0 && (
        <section className="facility-bars" aria-label="Facility readiness">
          {loadedSites.map((site) => {
            const totals = permitTotals(site);
            const pct = totals.total > 0 ? Math.round((totals.proven / totals.total) * 100) : 0;
            const locks = Object.values(site.snapshot.personalLocks).filter((l) => !l.removedAt).length;
            const simops = site.simopsPlan.initialConflicts.length;
            return (
              <div className="facility-bar-row" key={site.snapshot.siteId}>
                <div className="ze-row">
                  <button
                    type="button"
                    className="text"
                    onClick={() => void navigateToStudio(site.snapshot.projectKey, site.snapshot.siteId)}
                  >
                    {facility(site.snapshot.topology)}
                  </button>
                  <small>
                    {totals.proven}/{totals.total} proven · {plural(locks, 'padlock')} · {plural(simops, 'conflict')}
                  </small>
                </div>
                <svg
                  className="readiness-bar"
                  viewBox="0 0 100 6"
                  preserveAspectRatio="none"
                  role="img"
                  aria-label={`${facility(site.snapshot.topology)} ${pct}% proven`}
                >
                  <rect width="100" height="6" className="bar-track" />
                  <rect width={Math.max(pct, totals.proven > 0 ? 4 : 0)} height="6" className="bar-fill" />
                </svg>
              </div>
            );
          })}
        </section>
      )}

      {sites.some((s) => !s) && <p>Facility data incomplete</p>}

      <table>
        <thead>
          <tr>
            <th>Facility / Permit</th>
            <th>Hazard or readiness</th>
            <th>Next action</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ site, p, status, action, totals }) => {
            const targetNode = site.snapshot.topology.nodes.find((n) => n.id === p.scope.targetNodeId);
            const equipTitle = targetNode ? equipmentHeading(targetNode) : p.scope.targetNodeId;
            const cleanSummary = p.summary.startsWith(p.scope.targetNodeId + ' ')
              ? p.summary.slice(p.scope.targetNodeId.length + 1)
              : p.summary;
            return (
              <tr key={site.snapshot.siteId + ':' + p.id}>
                <td>
                  <b>{facility(site.snapshot.topology)}</b> ·{' '}
                  {restricted(p) ? (
                    '[Restricted Permit]'
                  ) : (
                    <button className="text" onClick={() => openJiraIssue(p.issueKey)}>
                      {p.issueKey}
                    </button>
                  )}
                  <small>{restricted(p) ? 'Restricted scope' : `${equipTitle} — ${cleanSummary}`}</small>
                  {all && totals.total > 1 && <small>+{plural(totals.total - 1, 'permit')}</small>}
                </td>
                <td>
                  <Lamp rank={Math.floor(status.rank)} />
                  {status.label}
                  <small>
                    {plural(site.permitEvaluations[p.id]?.lockCount ?? 0, 'lock')}
                    {all && ` · ${totals.proven}/${totals.total} proven · ${totals.blocked} blocked`}
                  </small>
                  <span className="narrow">Next: {action}</span>
                </td>
                <td>{action}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {!rows.length && <p>No permits to show</p>}
    </main>
  );
}
