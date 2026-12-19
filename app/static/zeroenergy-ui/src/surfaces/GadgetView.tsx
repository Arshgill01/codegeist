import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  BootstrapResponse,
  DriftAlertSummary,
  SiteViewPayload,
} from '../../../../src/handlers/resolverContract';
import {
  callResolver,
  closeForgeView,
  navigateToStudio,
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

  // Subscribe to JIRA_DASHBOARD_GADGET_REFRESH in View Mode, checking payload.gadgetId if supplied (#9 item 3)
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

  const metrics = useMemo(() => {
    const isSpecificFacility = selectedSiteId !== 'all';
    const effectiveSite: SiteViewPayload | undefined = isSpecificFacility
      ? fetchedSite?.snapshot.siteId === selectedSiteId
        ? fetchedSite
        : bootstrap.activeSite?.snapshot.siteId === selectedSiteId
          ? bootstrap.activeSite
          : undefined
      : bootstrap.sites.length === 1 &&
          bootstrap.activeSite?.snapshot.siteId === bootstrap.sites[0]?.siteId
        ? bootstrap.activeSite
        : undefined;

    const matchedSummary = isSpecificFacility
      ? bootstrap.sites.find((s) => s.siteId === selectedSiteId)
      : undefined;

    // Collect loaded site payloads for both Single-Site and All-Facilities modes
    const monitoredPayloads: SiteViewPayload[] = [];
    if (effectiveSite) {
      monitoredPayloads.push(effectiveSite);
    } else if (!isSpecificFacility) {
      const seen = new Set<string>();
      for (const s of Object.values(allSiteStates)) {
        seen.add(s.snapshot.siteId);
        monitoredPayloads.push(s);
      }
      if (bootstrap.activeSite && !seen.has(bootstrap.activeSite.snapshot.siteId)) {
        monitoredPayloads.push(bootstrap.activeSite);
      }
    }

    let permitCount = 0;
    let verifiedCount = 0;
    let activeLockCount = 0;
    let hazardCount = 0;
    let simopsConflictCount = 0;
    let activeEventBlocks = 0;
    let headHashShort = '';

    if (effectiveSite) {
      const evals = Object.values(effectiveSite.permitEvaluations);
      permitCount = evals.length;
      verifiedCount = evals.filter((e) => e.zeroEnergyVerified).length;
      activeLockCount = Object.values(effectiveSite.snapshot.personalLocks).filter(
        (l) => !l.removedAt,
      ).length;
      hazardCount = evals.filter((e) => e.hasActiveHazard).length;
      simopsConflictCount = effectiveSite.simopsPlan.initialConflicts.length;
      activeEventBlocks = effectiveSite.eventCount;
      headHashShort = effectiveSite.headEventHash.slice(0, 8);
    } else if (isSpecificFacility) {
      if (matchedSummary) {
        permitCount = matchedSummary.permitCount;
        verifiedCount = matchedSummary.verifiedCount;
        activeLockCount = matchedSummary.activeLockCount;
        hazardCount = matchedSummary.hazardCount;
        simopsConflictCount = matchedSummary.simopsConflictCount;
        activeEventBlocks = matchedSummary.revision;
        headHashShort = matchedSummary.headEventHash.slice(0, 8);
      }
    } else {
      for (const s of bootstrap.sites) {
        const loaded = allSiteStates[s.siteId] ?? (bootstrap.activeSite?.snapshot.siteId === s.siteId ? bootstrap.activeSite : undefined);
        if (loaded) {
          const evals = Object.values(loaded.permitEvaluations);
          permitCount += evals.length;
          verifiedCount += evals.filter((e) => e.zeroEnergyVerified).length;
          activeLockCount += Object.values(loaded.snapshot.personalLocks).filter((l) => !l.removedAt).length;
          hazardCount += evals.filter((e) => e.hasActiveHazard).length;
          simopsConflictCount += loaded.simopsPlan.initialConflicts.length;
          activeEventBlocks += loaded.eventCount;
        } else {
          permitCount += s.permitCount;
          verifiedCount += s.verifiedCount;
          activeLockCount += s.activeLockCount;
          hazardCount += s.hazardCount;
          simopsConflictCount += s.simopsConflictCount;
          activeEventBlocks += s.revision;
        }
      }
      headHashShort =
        bootstrap.sites.length === 1 ? (bootstrap.sites[0]?.headEventHash.slice(0, 8) ?? '') : '';
    }

    // Collect trapped-residual readouts AND active Jira workflow drift alerts across ALL monitored payloads
    const unresolvedResidualReadouts: string[] = [];
    const driftAlerts: Array<DriftAlertSummary & { siteName: string }> = [];
    const multiSite = !isSpecificFacility && bootstrap.sites.length > 1;

    for (const payload of monitoredPayloads) {
      const sitePrefix = multiSite ? `[${payload.snapshot.siteId}] ` : '';
      for (const rid of payload.proofReachability.unresolvedResidualIds) {
        const spec = payload.snapshot.topology.residuals.find((r) => r.id === rid);
        unresolvedResidualReadouts.push(
          spec ? `${sitePrefix}${rid} @ ${spec.nominalReading} ${spec.unit}` : `${sitePrefix}${rid}`,
        );
      }
      for (const alert of payload.activeDriftAlerts ?? []) {
        driftAlerts.push({ ...alert, siteName: payload.snapshot.topology.name });
      }
    }

    const alertCount = hazardCount + simopsConflictCount + driftAlerts.length;
    const pct = permitCount > 0 ? Math.round((verifiedCount / permitCount) * 100) : 0;
    const allPermitsVerified =
      permitCount > 0 && verifiedCount === permitCount && alertCount === 0;

    let topAlert: { tone: 'verified' | 'danger' | 'warning'; text: string };
    if (bootstrap.sites.length === 0) {
      topAlert = {
        tone: 'warning',
        text: 'NO FACILITY SEEDED — Launch Command Studio to initialize.',
      };
    } else if (isSpecificFacility && !effectiveSite && !matchedSummary) {
      topAlert = {
        tone: 'warning',
        text: `FACILITY ${selectedSiteId} NOT FOUND`,
      };
    } else if (driftAlerts.length > 0) {
      topAlert = {
        tone: 'danger',
        text: `JIRA WORKFLOW DRIFT: ${driftAlerts[0].issueKey}${driftAlerts.length > 1 ? ` (+${driftAlerts.length - 1})` : ''}`,
      };
    } else if (effectiveSite && effectiveSite.simopsPlan.initialConflicts.length > 0) {
      const c = effectiveSite.simopsPlan.initialConflicts[0];
      topAlert = {
        tone: 'danger',
        text: `SIMOPS COLLISION: ${c.issueKeyA} × ${c.issueKeyB} (${c.kind})`,
      };
    } else if (simopsConflictCount > 0) {
      topAlert = {
        tone: 'danger',
        text: `${simopsConflictCount} SIMOPS COLLISION(S) ACTIVE`,
      };
    } else if (unresolvedResidualReadouts.length > 0) {
      topAlert = {
        tone: 'warning',
        text: `TRAPPED RESIDUAL: ${unresolvedResidualReadouts.join(', ')}`,
      };
    } else if (permitCount === 0) {
      topAlert = {
        tone: 'warning',
        text: 'NO ACTIVE PERMITS BOUND — Bind Jira issues in Command Studio.',
      };
    } else if (!allPermitsVerified) {
      topAlert = {
        tone: 'warning',
        text: `${verifiedCount}/${permitCount} PERMITS VERIFIED — ISOLATION / ZERO-ENERGY PENDING`,
      };
    } else {
      topAlert = {
        tone: 'verified',
        text: 'ALL PERMITS VERIFIED & CONFLICT-FREE ✓',
      };
    }

    const scopeLabel = !isSpecificFacility
      ? `All Facilities (${bootstrap.sites.length})`
      : effectiveSite?.snapshot.topology.name ?? matchedSummary?.name ?? selectedSiteId;

    return {
      permitCount,
      verifiedCount,
      activeLockCount,
      alertCount,
      activeEventBlocks,
      headHashShort,
      multiSite,
      siteCount: bootstrap.sites.length,
      pct,
      allPermitsVerified,
      topAlert,
      scopeLabel,
      unresolvedResidualReadouts,
      driftAlerts,
    };
  }, [bootstrap, selectedSiteId, fetchedSite, allSiteStates]);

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

  // 110x110 SVG Readiness Gauge Geometry
  const radius = 44;
  const circumference = Number((2 * Math.PI * radius).toFixed(2));
  const arcLen = Number(((metrics.pct / 100) * circumference).toFixed(2));

  return (
    <div className="ze-surface-compact">
      <section className="ze-card" data-testid="gadget-view-card">
        <div className="ze-row-wrap">
          <div>
            <h3 className="ze-brand-title">ZeroEnergy Turnaround Readiness</h3>
            <p className="ze-help-text">{metrics.scopeLabel}</p>
          </div>
          <span className="ze-pill" data-tone={metrics.topAlert.tone}>
            {metrics.topAlert.text}
          </span>
        </div>

        {/* Active Jira Workflow Drift Alarm Strip (Single-Site & All-Facilities) */}
        {metrics.driftAlerts.length > 0 && (
          <div className="ze-card" data-tone="danger" data-testid="gadget-drift-banner">
            <strong className="ze-mono">
              ⚠ JIRA WORKFLOW DRIFT ({metrics.driftAlerts.length}): {metrics.driftAlerts[0].issueKey} — {metrics.driftAlerts[0].summary}
            </strong>
          </div>
        )}

        {/* Active Trapped Residual Strip (when not already the top pill, e.g. alongside SIMOPS/Drift) */}
        {metrics.unresolvedResidualReadouts.length > 0 &&
          !metrics.topAlert.text.startsWith('TRAPPED RESIDUAL:') && (
            <div className="ze-card" data-tone="warning" data-testid="gadget-residual-banner">
              <span className="ze-mono">
                TRAPPED RESIDUALS: {metrics.unresolvedResidualReadouts.join(', ')}
              </span>
            </div>
          )}

        <div className="ze-gadget-layout">
          {/* 110x110 SVG Readiness Gauge */}
          <svg
            viewBox="0 0 110 110"
            width="110"
            height="110"
            role="img"
            aria-label={`Zero-Energy Readiness ${metrics.pct}%`}
          >
            <circle
              cx="55"
              cy="55"
              r={radius}
              fill="none"
              stroke="var(--ze-border)"
              strokeWidth="10"
            />
            <circle
              cx="55"
              cy="55"
              r={radius}
              fill="none"
              stroke={metrics.allPermitsVerified ? 'var(--ze-verified)' : 'var(--ze-elec)'}
              strokeWidth="10"
              strokeLinecap="round"
              strokeDasharray={`${arcLen} ${circumference}`}
              transform="rotate(-90 55 55)"
            />
            <text
              x="55"
              y="52"
              textAnchor="middle"
              fill="var(--ze-text)"
              fontFamily="var(--ze-font-mono)"
              fontSize="17"
              fontWeight="800"
            >
              {metrics.pct}%
            </text>
            <text
              x="55"
              y="68"
              textAnchor="middle"
              fill="var(--ze-text-subtle)"
              fontFamily="var(--ze-font-mono)"
              fontSize="10"
            >
              {metrics.verifiedCount}/{metrics.permitCount} 0.0
            </text>
          </svg>

          {/* 3 KPI Cards */}
          <div className="ze-grid-3">
            <div className="ze-kpi-card" data-status="rovo">
              <span className="ze-kpi-label">Active Padlocks</span>
              <span className="ze-kpi-value">🔒 {metrics.activeLockCount}</span>
              <span className="ze-kpi-meta">Group Lockboxes</span>
            </div>

            <div
              className="ze-kpi-card"
              data-status={metrics.alertCount > 0 ? 'danger' : 'verified'}
            >
              <span className="ze-kpi-label">Backfeed / SIMOPS / Drift</span>
              <span className="ze-kpi-value">{metrics.alertCount} ALERTS</span>
              <span className="ze-kpi-meta">Active Safety Holds</span>
            </div>

            <div className="ze-kpi-card" data-status="neutral">
              <span className="ze-kpi-label">Audit Blocks</span>
              <span className="ze-kpi-value">#{metrics.activeEventBlocks}</span>
              <span className="ze-kpi-meta">
                {metrics.headHashShort
                  ? `Ledger Head Recorded (#${metrics.headHashShort})`
                  : metrics.multiSite
                    ? `Multi-Site Rollup (${metrics.siteCount} sites)`
                    : 'No Ledger Head'}
              </span>
            </div>
          </div>
        </div>

        <div className="ze-row">
          <span className="ze-help-text">
            OSHA 29 CFR 1910.147 ePTW decision support · Auto-refreshes with dashboard
          </span>
          <button
            type="button"
            className="ze-btn ze-btn-sm"
            data-variant="primary"
            onClick={() => void navigateToStudio()}
          >
            Open Command Studio →
          </button>
        </div>
      </section>
    </div>
  );
}
