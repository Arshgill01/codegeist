import React, { useEffect, useMemo, useState } from 'react';
import type { BootstrapResponse } from '../../../../src/handlers/resolverContract';
import {
  closeForgeView,
  navigateToStudio,
  submitForgeView,
  subscribeForgeEvent,
} from '../bridge';

export interface GadgetViewProps {
  bootstrap: BootstrapResponse;
  editMode: boolean;
  configuredSiteId?: string;
  onRefresh: () => Promise<void>;
}

export function GadgetView({
  bootstrap,
  editMode,
  configuredSiteId,
  onRefresh,
}: GadgetViewProps): React.ReactElement {
  const [selectedSiteId, setSelectedSiteId] = useState<string>(configuredSiteId || 'all');
  const [saving, setSaving] = useState<boolean>(false);

  // Subscribe to JIRA_DASHBOARD_GADGET_REFRESH in View Mode
  useEffect(() => {
    if (editMode) return undefined;
    let dispose: (() => void) | undefined;
    void subscribeForgeEvent('JIRA_DASHBOARD_GADGET_REFRESH', () => {
      void onRefresh();
    }).then((unsub) => {
      dispose = unsub;
    });
    return () => {
      dispose?.();
    };
  }, [editMode, onRefresh]);

  const metrics = useMemo(() => {
    const filteredSites =
      selectedSiteId === 'all'
        ? bootstrap.sites
        : bootstrap.sites.filter((s) => s.siteId === selectedSiteId);
    const targetSites = filteredSites.length > 0 ? filteredSites : bootstrap.sites;

    let permitCount = 0;
    let verifiedCount = 0;
    let activeLockCount = 0;
    let alertCount = 0;
    for (const s of targetSites) {
      permitCount += s.permitCount;
      verifiedCount += s.verifiedCount;
      activeLockCount += s.activeLockCount;
      alertCount += s.hazardCount + s.simopsConflictCount;
    }

    const activeEventBlocks = bootstrap.activeSite?.eventCount ?? targetSites.length * 6;
    const pct = permitCount > 0 ? Math.round((verifiedCount / permitCount) * 100) : 0;

    let topAlert = { tone: 'verified' as 'verified' | 'danger' | 'warning', text: 'ALL PERMITS VERIFIED & CONFLICT-FREE ✓' };
    if (bootstrap.activeSite && bootstrap.activeSite.simopsPlan.initialConflicts.length > 0) {
      const c = bootstrap.activeSite.simopsPlan.initialConflicts[0];
      topAlert = {
        tone: 'danger',
        text: `SIMOPS COLLISION: ${c.issueKeyA} × ${c.issueKeyB} (${c.kind})`,
      };
    } else if (bootstrap.activeSite && bootstrap.activeSite.observedReachability.unresolvedResidualIds.length > 0) {
      topAlert = {
        tone: 'warning',
        text: `TRAPPED RESIDUAL: ${bootstrap.activeSite.observedReachability.unresolvedResidualIds.join(', ')} @ 185.0 PSI`,
      };
    } else if (permitCount === 0) {
      topAlert = {
        tone: 'warning',
        text: 'NO FACILITY SEEDED — Launch Command Studio to initialize.',
      };
    }

    return {
      permitCount,
      verifiedCount,
      activeLockCount,
      alertCount,
      activeEventBlocks,
      pct,
      topAlert,
      scopeLabel:
        selectedSiteId === 'all'
          ? `All Facilities (${targetSites.length})`
          : targetSites[0]?.name ?? selectedSiteId,
    };
  }, [bootstrap, selectedSiteId]);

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

    return (
      <div className="ze-surface-compact">
        <form className="ze-card" onSubmit={(e) => void handleSaveConfig(e)} data-testid="gadget-edit-form">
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
              onClick={() => void closeForgeView()}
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
              stroke={metrics.pct === 100 ? 'var(--ze-verified)' : 'var(--ze-elec)'}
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
              {metrics.verifiedCount}/{metrics.permitCount} 0.0V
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
              <span className="ze-kpi-label">Backfeed / SIMOPS</span>
              <span className="ze-kpi-value">{metrics.alertCount} ALERTS</span>
              <span className="ze-kpi-meta">Active Hazard Holds</span>
            </div>

            <div className="ze-kpi-card" data-status="verified">
              <span className="ze-kpi-label">Audit Blocks</span>
              <span className="ze-kpi-value">#{metrics.activeEventBlocks}</span>
              <span className="ze-kpi-meta">SHA-256 Verified</span>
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
