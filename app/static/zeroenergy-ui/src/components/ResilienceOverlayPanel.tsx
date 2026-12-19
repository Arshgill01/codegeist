import React, { useMemo, useState } from 'react';
import type {
  DeviceFaultImpact,
  FaultResilienceClassification,
  Id,
  LoadRedundancyTier,
  ResilienceReport,
} from '../../../../src/domain/zeroenergy/types';
import { openRovoSafetyOfficer } from '../bridge';

const CLASSIFICATION_RANK: Record<FaultResilienceClassification, number> = {
  SINGLE_POINT_SAFETY_BREACH: 0,
  SPOF_LOAD_BLACKOUT: 1,
  DEGRADED_REDUNDANCY: 2,
  DEFENSE_IN_DEPTH_OK: 3,
};

function classificationMeta(classification: FaultResilienceClassification): {
  label: string;
  tone: 'danger' | 'warning' | 'verified';
} {
  switch (classification) {
    case 'SINGLE_POINT_SAFETY_BREACH':
      return { label: 'N-1 SAFETY BREACH', tone: 'danger' };
    case 'SPOF_LOAD_BLACKOUT':
      return { label: 'SPOF BLACKOUT', tone: 'warning' };
    case 'DEGRADED_REDUNDANCY':
      return { label: '2N → N DEGRADED', tone: 'warning' };
    case 'DEFENSE_IN_DEPTH_OK':
    default:
      return { label: 'DEFENSE-IN-DEPTH ✓', tone: 'verified' };
  }
}

export function loadSlaTierMeta(tier: LoadRedundancyTier): {
  label: string;
  tone: 'verified' | 'warning' | 'danger';
} {
  switch (tier) {
    case '2N_FULL':
      return { label: '2N FULL', tone: 'verified' };
    case 'N_DEGRADED':
      return { label: 'N DEGRADED', tone: 'warning' };
    case '0N_BLACKOUT':
    default:
      return { label: '0N BLACKOUT', tone: 'danger' };
  }
}

export function sortImpactsBySeverity(impacts: DeviceFaultImpact[]): DeviceFaultImpact[] {
  return [...impacts].sort((a, b) => {
    const rankDiff =
      CLASSIFICATION_RANK[a.classification] - CLASSIFICATION_RANK[b.classification];
    if (rankDiff !== 0) return rankDiff;
    const permitDiff = b.breachedPermitIds.length - a.breachedPermitIds.length;
    if (permitDiff !== 0) return permitDiff;
    const blackoutDiff = b.blackoutLoadIds.length - a.blackoutLoadIds.length;
    if (blackoutDiff !== 0) return blackoutDiff;
    return a.deviceId.localeCompare(b.deviceId);
  });
}

export interface ResilienceOverlayPanelProps {
  report: ResilienceReport;
  siteName?: string;
  selectedDeviceId?: Id | null;
  onSelectImpact?: (impact: DeviceFaultImpact | null) => void;
  onSelectLoad?: (loadNodeId: Id) => void;
  onAskRovo?: (prompt: string) => void;
  onClose?: () => void;
}

export function ResilienceOverlayPanel({
  report,
  siteName,
  selectedDeviceId = null,
  onSelectImpact,
  onSelectLoad,
  onAskRovo,
  onClose,
}: ResilienceOverlayPanelProps): React.ReactElement {
  const [filterMode, setFilterMode] = useState<'all' | 'spof' | 'safe'>('all');

  const sortedImpacts = useMemo(
    () => sortImpactsBySeverity(report.deviceImpacts),
    [report.deviceImpacts],
  );

  const actionableSpofs = useMemo(
    () => sortedImpacts.filter((imp) => imp.classification !== 'DEFENSE_IN_DEPTH_OK'),
    [sortedImpacts],
  );

  const visibleImpacts = useMemo(() => {
    if (filterMode === 'spof') return actionableSpofs;
    if (filterMode === 'safe') {
      return sortedImpacts.filter((imp) => imp.classification === 'DEFENSE_IN_DEPTH_OK');
    }
    return sortedImpacts;
  }, [filterMode, actionableSpofs, sortedImpacts]);

  const selectedImpact = useMemo(
    () =>
      selectedDeviceId
        ? sortedImpacts.find((imp) => imp.deviceId === selectedDeviceId) ?? null
        : null,
    [selectedDeviceId, sortedImpacts],
  );

  const handleAskRovo = () => {
    const targetName = siteName || report.siteId;
    const spofList =
      report.criticalSpofDeviceIds.length > 0
        ? report.criticalSpofDeviceIds.join(', ')
        : 'none';
    const blackoutList =
      report.spofBlackoutDeviceIds.length > 0
        ? report.spofBlackoutDeviceIds.join(', ')
        : 'none';
    const prompt =
      `Run analyze-n1-resilience on ${targetName} (siteId: ${report.siteId}, snapshot rev ${report.snapshotRevision}). ` +
      `Single-barrier safety SPOFs: [${spofList}] (${report.breachedPermitCount} permit(s) exposed on N-1). ` +
      `Load blackout SPOFs: [${blackoutList}]. ` +
      `Tier III/IV Load SLA: ${report.tier2nSummary}. ` +
      `${report.worstWitnessPath ? `Worst N-1 witness path: ${report.worstWitnessPath}. ` : ''}` +
      `Recommend concrete OSHA 29 CFR 1910.147 defense-in-depth / Double-Block-and-Bleed mitigations and safe load restoration steps.`;

    if (onAskRovo) {
      onAskRovo(prompt);
    } else {
      void openRovoSafetyOfficer(prompt);
    }
  };

  return (
    <section
      className="ze-resilience-panel ze-card"
      data-testid="resilience-overlay-panel"
      aria-label="N-1 Single-Point-of-Failure Stress Test and Tier III/IV 2N SLA Panel"
    >
      {/* Header */}
      <div className="ze-row-wrap">
        <div className="ze-col">
          <div className="ze-row-wrap">
            <h3 className="ze-card-title">🛡 N-1 Fault Resilience &amp; 2N SLA Stress Test</h3>
            <span
              className="ze-pill"
              data-tone={report.status === 'COMPLETE' ? 'verified' : 'warning'}
            >
              {report.status}
            </span>
            <span className="ze-pill ze-mono" data-testid="resilience-duration-pill">
              {report.durationMs.toFixed(1)} ms · {report.evaluatedFaultCount} faults
            </span>
          </div>
          <p className="ze-help-text">{report.summary}</p>
        </div>

        <div className="ze-row-wrap">
          <button
            type="button"
            className="ze-btn ze-btn-sm"
            data-variant="rovo"
            data-testid="resilience-ask-rovo-btn"
            onClick={handleAskRovo}
          >
            ✦ Ask Rovo about N-1 Risks
          </button>
          {onClose && (
            <button
              type="button"
              className="ze-btn ze-btn-sm"
              onClick={onClose}
            >
              Close Overlay
            </button>
          )}
        </div>
      </div>

      {/* Summary Metrics */}
      <div className="ze-grid-3 ze-resilience-metrics">
        <div
          className="ze-kpi-card"
          data-status={report.criticalSpofDeviceIds.length > 0 ? 'danger' : 'verified'}
          data-testid="resilience-metric-safety-spofs"
        >
          <span className="ze-kpi-label">Single-Barrier SPOFs</span>
          <span className="ze-kpi-value">{report.criticalSpofDeviceIds.length}</span>
          <span className="ze-kpi-meta">
            {report.breachedPermitCount} active permit(s) breached on N-1
          </span>
        </div>

        <div
          className="ze-kpi-card"
          data-status={
            report.spofBlackoutDeviceIds.length > 0 || report.blackoutLoadIds.length > 0
              ? 'warning'
              : 'verified'
          }
          data-testid="resilience-metric-blackout-spofs"
        >
          <span className="ze-kpi-label">Load Blackout SPOFs</span>
          <span className="ze-kpi-value">{report.spofBlackoutDeviceIds.length}</span>
          <span className="ze-kpi-meta">
            {report.blackoutLoadIds.length} critical load(s) at 0N blackout
          </span>
        </div>

        <div
          className="ze-kpi-card"
          data-status="verified"
          data-testid="resilience-metric-defense-ok"
        >
          <span className="ze-kpi-label">Defense-in-Depth Safe</span>
          <span className="ze-kpi-value">{report.defenseInDepthDeviceIds.length}</span>
          <span className="ze-kpi-meta">
            Rev {report.snapshotRevision} · {report.durationMs.toFixed(1)} ms sweep
          </span>
        </div>
      </div>

      {/* Tier III/IV Load SLA Pills */}
      {report.loadSlaStatuses.length > 0 && (
        <div className="ze-col ze-resilience-sla-section" data-testid="resilience-load-sla-list">
          <div className="ze-row-wrap">
            <span className="ze-field-label">Tier III/IV Critical Load SLA</span>
            <span className="ze-help-text ze-mono">{report.tier2nSummary}</span>
          </div>
          <div className="ze-row-wrap">
            {report.loadSlaStatuses.map((load) => {
              const meta = loadSlaTierMeta(load.tier);
              return (
                <button
                  key={load.loadNodeId}
                  type="button"
                  className="ze-btn ze-btn-sm ze-resilience-sla-chip"
                  data-testid={`resilience-load-sla-${load.loadNodeId}`}
                  onClick={() => onSelectLoad?.(load.loadNodeId)}
                  title={load.summary}
                >
                  <span className="ze-mono">{load.loadNodeId}</span>
                  <span className="ze-pill" data-tone={meta.tone}>
                    {meta.label}
                  </span>
                  <span className="ze-help-text ze-mono">
                    ({load.energizedFeedPorts}/{load.totalFeedPorts})
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Selected Impact Witness & Defense-in-Depth Mitigation Callout */}
      {selectedImpact && (
        <div
          className="ze-card ze-resilience-detail"
          data-testid="resilience-selected-detail"
          data-tone={
            selectedImpact.classification === 'SINGLE_POINT_SAFETY_BREACH'
              ? 'danger'
              : selectedImpact.classification === 'DEFENSE_IN_DEPTH_OK'
                ? 'success'
                : 'warning'
          }
        >
          <div className="ze-row-wrap">
            <div className="ze-row-wrap">
              <strong className="ze-mono">{selectedImpact.deviceId}</strong>
              <span>{selectedImpact.deviceLabel}</span>
              <span
                className="ze-pill"
                data-tone={classificationMeta(selectedImpact.classification).tone}
              >
                {classificationMeta(selectedImpact.classification).label}
              </span>
              <span className="ze-pill ze-mono">Fault: {selectedImpact.faultMode}</span>
            </div>
            {onSelectImpact && (
              <button
                type="button"
                className="ze-btn ze-btn-sm"
                onClick={() => onSelectImpact(null)}
              >
                Clear Witness
              </button>
            )}
          </div>

          {selectedImpact.worstWitnessPath && (
            <div className="ze-mono">
              <strong>N-1 Witness Path:</strong> {selectedImpact.worstWitnessPath}
            </div>
          )}

          {(selectedImpact.breachedIssueKeys.length > 0 ||
            (selectedImpact.breachedRedactedCount ?? 0) > 0) && (
            <div className="ze-row-wrap">
              <span className="ze-field-label">Exposed Permits:</span>
              {selectedImpact.breachedIssueKeys.map((key) => (
                <span key={key} className="ze-pill" data-tone="danger">
                  {key}
                </span>
              ))}
              {(selectedImpact.breachedRedactedCount ?? 0) > 0 && (
                <span className="ze-pill" data-tone="warning">
                  +{selectedImpact.breachedRedactedCount} [Restricted Permit]
                </span>
              )}
            </div>
          )}

          {selectedImpact.blackoutLoadIds.length > 0 && (
            <div className="ze-mono">
              <strong>0N Blackout Loads:</strong> {selectedImpact.blackoutLoadIds.join(', ')}
            </div>
          )}

          {selectedImpact.rechargedResidualIds.length > 0 && (
            <div className="ze-mono">
              <strong>Recharged Residuals:</strong> {selectedImpact.rechargedResidualIds.join(', ')}
            </div>
          )}

          <div className="ze-resilience-mitigation" data-testid="resilience-mitigation-text">
            <strong>Defense-in-Depth Mitigation:</strong> {selectedImpact.mitigationRecommendation}
          </div>
        </div>
      )}

      {/* Clickable SPOF Device List Sorted by Severity */}
      <div className="ze-col ze-resilience-list-wrap">
        <div className="ze-row-wrap">
          <span className="ze-field-label">
            Contingency Device Impact ({visibleImpacts.length})
          </span>
          <div className="ze-row-wrap">
            <button
              type="button"
              className="ze-btn ze-btn-sm"
              data-variant={filterMode === 'all' ? 'primary' : 'default'}
              onClick={() => setFilterMode('all')}
            >
              All ({sortedImpacts.length})
            </button>
            <button
              type="button"
              className="ze-btn ze-btn-sm"
              data-variant={filterMode === 'spof' ? 'danger' : 'default'}
              onClick={() => setFilterMode('spof')}
            >
              SPOFs ({actionableSpofs.length})
            </button>
            <button
              type="button"
              className="ze-btn ze-btn-sm"
              data-variant={filterMode === 'safe' ? 'success' : 'default'}
              onClick={() => setFilterMode('safe')}
            >
              N-1 Safe ({sortedImpacts.length - actionableSpofs.length})
            </button>
          </div>
        </div>

        <div className="ze-resilience-impact-list" data-testid="resilience-impact-list">
          {visibleImpacts.map((impact) => {
            const meta = classificationMeta(impact.classification);
            const isSelected = selectedDeviceId === impact.deviceId;
            return (
              <button
                key={`${impact.deviceId}-${impact.faultMode}`}
                type="button"
                className="ze-resilience-impact-row ze-blueprint-card"
                data-selected={isSelected ? 'true' : 'false'}
                data-classification={impact.classification}
                data-testid={`resilience-device-row-${impact.deviceId}`}
                onClick={() => onSelectImpact?.(isSelected ? null : impact)}
              >
                <div className="ze-row-wrap">
                  <div className="ze-row-wrap">
                    <strong className="ze-mono">{impact.deviceId}</strong>
                    <span className="ze-help-text">{impact.deviceLabel}</span>
                    <span className="ze-pill ze-mono">{impact.faultMode}</span>
                  </div>
                  <span className="ze-pill" data-tone={meta.tone}>
                    {meta.label}
                  </span>
                </div>

                {impact.worstWitnessPath && (
                  <div className="ze-mono ze-help-text">
                    Witness: {impact.worstWitnessPath}
                  </div>
                )}

                <div className="ze-help-text">
                  Mitigation: {impact.mitigationRecommendation}
                </div>
              </button>
            );
          })}
          {visibleImpacts.length === 0 && (
            <p className="ze-help-text">No devices match the current filter.</p>
          )}
        </div>
      </div>
    </section>
  );
}
