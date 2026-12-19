import React, { useMemo, useState } from 'react';
import type { SimopsPlan } from '../../../../src/domain/zeroenergy/types';
import type { SiteViewPayload } from '../../../../src/handlers/resolverContract';
import { callResolver, makeCommandId, openJiraIssue } from '../bridge';

const DEFAULT_START_MIN = 480; // 08:00
const DEFAULT_END_MIN = 960; // 16:00
const LABEL_COL_W = 240;
const TRACK_W = 640;
const ROW_H = 48;
const HEADER_H = 34;

function formatUtcMinute(min: number): string {
  const hrs = Math.floor(min / 60);
  const mins = min % 60;
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}`;
}

function isRestrictedIssueKey(issueKey: string): boolean {
  return issueKey === '[Restricted Permit]' || issueKey.startsWith('[Restricted');
}

export interface SimopsTimelineProps {
  site: SiteViewPayload;
  onSiteUpdated: (next: SiteViewPayload) => void;
}

export function SimopsTimeline({
  site,
  onSiteUpdated,
}: SimopsTimelineProps): React.ReactElement {
  const { snapshot, simopsPlan } = site;
  const [previewPlan, setPreviewPlan] = useState<SimopsPlan | null>(null);
  const [busyKey, setBusyKey] = useState<'preview' | 'commit' | null>(null);
  const [feedback, setFeedback] = useState<{
    tone: 'success' | 'warning' | 'danger';
    text: string;
  } | null>(null);

  const activePlan = previewPlan ?? simopsPlan;
  const permits = useMemo(() => Object.values(snapshot.permits), [snapshot.permits]);

  // Dynamically compute Gantt horizon (default 08:00–16:00, auto-expanding up to 20:00+ when bound permits exceed 16:00)
  const { startHorizonMin, endHorizonMin, hourTicks } = useMemo(() => {
    let minStart = DEFAULT_START_MIN;
    let maxEnd = DEFAULT_END_MIN;

    for (const p of permits) {
      const s = p.schedule.fixedStart ?? p.schedule.proposedStart;
      const e = s + p.schedule.durationMinutes;
      if (s < minStart) minStart = s;
      if (e > maxEnd) maxEnd = e;
    }
    for (const alloc of [...activePlan.before, ...activePlan.after]) {
      if (alloc.startMinute < minStart) minStart = alloc.startMinute;
      if (alloc.endMinute > maxEnd) maxEnd = alloc.endMinute;
    }

    const startHr = Math.max(0, Math.floor(minStart / 60) * 60);
    const endHr = Math.min(1440, Math.max(DEFAULT_END_MIN, Math.ceil(maxEnd / 60) * 60));
    const cappedEnd = Math.max(startHr + 60, endHr);
    const ticks: number[] = [];
    for (let m = startHr; m <= cappedEnd; m += 60) {
      ticks.push(m);
    }
    return {
      startHorizonMin: startHr,
      endHorizonMin: cappedEnd,
      hourTicks: ticks,
    };
  }, [permits, activePlan]);

  const totalMin = Math.max(60, endHorizonMin - startHorizonMin);

  const minuteToTrackX = (min: number): number => {
    const clamped = Math.max(startHorizonMin, Math.min(endHorizonMin, min));
    return LABEL_COL_W + ((clamped - startHorizonMin) / totalMin) * TRACK_W;
  };

  // Order rows grouped by zone
  const orderedRows = useMemo(() => {
    const zoneOrder = snapshot.topology.zones.map((z) => z.id);
    return [...permits].sort((a, b) => {
      const za = zoneOrder.indexOf(a.scope.zoneIds[0] ?? '');
      const zb = zoneOrder.indexOf(b.scope.zoneIds[0] ?? '');
      if (za !== zb) return za - zb;
      return a.issueKey.localeCompare(b.issueKey);
    });
  }, [permits, snapshot.topology.zones]);

  const conflictPermitIds = useMemo(() => {
    const set = new Set<string>();
    for (const c of simopsPlan.initialConflicts) {
      set.add(c.permitA);
      set.add(c.permitB);
    }
    return set;
  }, [simopsPlan.initialConflicts]);

  const handlePreviewOptimize = async () => {
    setBusyKey('preview');
    setFeedback(null);
    try {
      const res = await callResolver('optimizeSimops', {
        siteId: snapshot.siteId,
        commit: false,
      });
      if (res.ok) {
        setPreviewPlan(res.data.plan);
        setFeedback({
          tone: res.data.plan.repairedConflicts.length === 0 ? 'success' : 'warning',
          text: `Disjunctive Precedence Solver (${res.data.plan.status}): Collisions ${res.data.plan.initialConflicts.length} → ${res.data.plan.repairedConflicts.length} ✓`,
        });
      } else {
        setFeedback({ tone: 'danger', text: res.message });
      }
    } finally {
      setBusyKey(null);
    }
  };

  const handleCommitOptimize = async () => {
    setBusyKey('commit');
    try {
      const res = await callResolver('optimizeSimops', {
        siteId: snapshot.siteId,
        commit: true,
        expectedStamp: snapshot.stamp,
        commandId: makeCommandId('simops-commit'),
      });
      if (res.ok) {
        if (res.data.site) {
          onSiteUpdated(res.data.site);
        }
        setPreviewPlan(null);
        const warnings = res.data.syncWarnings ?? [];
        if (warnings.length > 0) {
          setFeedback({
            tone: 'warning',
            text: `Schedule committed to ZeroEnergy ledger, with Jira sync warnings: ${warnings.join('; ')}`,
          });
        } else {
          setFeedback({
            tone: 'success',
            text: 'Committed conflict-free SIMOPS turnaround windows to CAS store and Jira projections ✓',
          });
        }
      } else {
        setFeedback({ tone: 'danger', text: res.message });
      }
    } finally {
      setBusyKey(null);
    }
  };

  const svgHeight = HEADER_H + orderedRows.length * ROW_H + 18;

  return (
    <div className="ze-page-section">
      {/* Header Controls & Solver KPI Delta */}
      <section className="ze-card">
        <div className="ze-row-wrap">
          <div className="ze-col">
            <h3 className="ze-brand-title">
              Spatial-Temporal SIMOPS Turnaround Scheduler ({formatUtcMinute(startHorizonMin)}–{formatUtcMinute(endHorizonMin)})
            </h3>
            <p className="ze-help-text">
              Exact disjunctive precedence branch-and-bound solver enforcing same/adjacent zone hazard matrices and permit prerequisites without moving active work.
            </p>
          </div>
          <div className="ze-row-wrap">
            <span
              className="ze-pill"
              data-tone={
                (previewPlan ? previewPlan.repairedConflicts.length : simopsPlan.initialConflicts.length) > 0
                  ? 'danger'
                  : 'verified'
              }
            >
              {previewPlan
                ? `COLLISIONS: ${previewPlan.initialConflicts.length} → ${previewPlan.repairedConflicts.length} ✓`
                : `ACTIVE COLLISIONS: ${simopsPlan.initialConflicts.length}`}
            </span>
            <span className="ze-pill">
              MAKESPAN: {activePlan.optimalMakespanMinutes}m
            </span>
            <button
              type="button"
              className="ze-btn"
              data-variant="primary"
              disabled={busyKey !== null}
              onClick={() => void handlePreviewOptimize()}
            >
              ⚡ Optimize Conflict-Free Schedule
            </button>
            {previewPlan && (
              <button
                type="button"
                className="ze-btn"
                data-variant="success"
                disabled={busyKey !== null}
                onClick={() => void handleCommitOptimize()}
              >
                Commit Optimized Windows to Jira
              </button>
            )}
          </div>
        </div>

        {feedback && (
          <div
            className="ze-card"
            data-testid="simops-feedback-banner"
            data-tone={feedback.tone}
          >
            <span className="ze-mono">{feedback.text}</span>
          </div>
        )}
      </section>

      {/* Dynamic Hourly Zone SVG Gantt */}
      <svg
        viewBox={`0 0 ${LABEL_COL_W + TRACK_W + 24} ${svgHeight}`}
        className="ze-gantt-svg"
        role="img"
        aria-label="SIMOPS Turnaround Hourly Zone Gantt Timeline"
      >
        {/* Hour vertical gridlines */}
        {hourTicks.map((tick) => {
          const x = minuteToTrackX(tick);
          return (
            <g key={tick}>
              <line x1={x} y1={HEADER_H - 6} x2={x} y2={svgHeight - 10} className="ze-gantt-gridline" />
              <text
                x={x}
                y={20}
                textAnchor="middle"
                fill="var(--ze-text-subtle)"
                fontFamily="var(--ze-font-mono)"
                fontSize="10.5"
                fontWeight="700"
              >
                {formatUtcMinute(tick)}
              </text>
            </g>
          );
        })}

        {/* Pulsing Crimson Overlap Collision Bands */}
        {!previewPlan &&
          simopsPlan.initialConflicts.map((conflict, idx) => {
            if (
              conflict.overlapStartMinute === undefined ||
              conflict.overlapEndMinute === undefined
            ) {
              return null;
            }
            const x1 = minuteToTrackX(conflict.overlapStartMinute);
            const x2 = minuteToTrackX(conflict.overlapEndMinute);
            return (
              <g key={`col-band-${idx}`} data-testid={`simops-collision-band-${idx}`}>
                <rect
                  x={x1}
                  y={HEADER_H}
                  width={Math.max(6, x2 - x1)}
                  height={orderedRows.length * ROW_H}
                  className="ze-collision-band"
                />
              </g>
            );
          })}

        {/* Permit Rows */}
        {orderedRows.map((permit, rowIdx) => {
          const y = HEADER_H + rowIdx * ROW_H;
          const beforeAlloc = activePlan.before.find((b) => b.permitId === permit.id);
          const afterAlloc = activePlan.after.find((a) => a.permitId === permit.id);
          const startMin = beforeAlloc?.startMinute ?? (permit.schedule.fixedStart ?? permit.schedule.proposedStart);
          const endMin = beforeAlloc?.endMinute ?? startMin + permit.schedule.durationMinutes;

          const afterStart = afterAlloc?.startMinute ?? startMin;
          const afterEnd = afterAlloc?.endMinute ?? endMin;
          const wasShifted = Boolean(previewPlan && (afterStart !== startMin || afterEnd !== endMin));
          const inConflict = !previewPlan && conflictPermitIds.has(permit.id);

          const bx = minuteToTrackX(startMin);
          const bw = Math.max(18, minuteToTrackX(endMin) - bx);
          const ax = minuteToTrackX(afterStart);
          const aw = Math.max(18, minuteToTrackX(afterEnd) - ax);
          const barX = wasShifted ? ax : bx;
          const barW = wasShifted ? aw : bw;
          const activeStart = wasShifted ? afterStart : startMin;
          const activeEnd = wasShifted ? afterEnd : endMin;
          const activeRangeLabel = `${formatUtcMinute(activeStart)}–${formatUtcMinute(activeEnd)}`;
          const activeTooltip = `${permit.issueKey}: ${activeRangeLabel}`;
          const ghostRangeLabel = `${formatUtcMinute(startMin)}–${formatUtcMinute(endMin)}`;
          const ghostTooltip = `Before (${permit.issueKey}): ${ghostRangeLabel}`;

          return (
            <g key={permit.id}>
              {rowIdx % 2 === 0 && (
                <rect
                  x={8}
                  y={y}
                  width={LABEL_COL_W + TRACK_W + 8}
                  height={ROW_H}
                  rx="4"
                  className="ze-gantt-zone-band"
                />
              )}

              {/* Left Zone & Ticket Label */}
              <text
                x={16}
                y={y + 20}
                fill="var(--ze-text)"
                fontFamily="var(--ze-font-mono)"
                fontSize="11"
                fontWeight="700"
              >
                [{permit.scope.zoneIds[0] ?? 'ZONE'}] {permit.issueKey}
              </text>
              <text
                x={16}
                y={y + 35}
                fill="var(--ze-text-subtle)"
                fontFamily="var(--ze-font-mono)"
                fontSize="9.5"
              >
                {permit.scope.hazards.join('+') || 'GENERAL'} · {permit.phase}
              </text>

              {/* Ghost Before Bar when Shifted */}
              {wasShifted && (
                <g data-testid={`ghost-bar-${permit.issueKey}`}>
                  <title>{ghostTooltip}</title>
                  <rect x={bx} y={y + 10} width={bw} height={26} rx="5" className="ze-gantt-bar-ghost" />
                  <foreignObject x={bx} y={y + 10} width={bw} height={26} className="ze-gantt-bar-fo">
                    <div
                      className="ze-gantt-bar ze-gantt-bar-label ze-gantt-bar-label-ghost"
                      title={ghostTooltip}
                    >
                      {ghostRangeLabel}
                    </div>
                  </foreignObject>
                </g>
              )}

              {/* Active or Repaired Bar */}
              <g data-testid={`gantt-bar-${permit.issueKey}`}>
                <title>{activeTooltip}</title>
                <rect
                  x={barX}
                  y={y + 10}
                  width={barW}
                  height={26}
                  rx="5"
                  className={
                    wasShifted
                      ? 'ze-gantt-bar-repaired'
                      : inConflict
                        ? 'ze-gantt-bar-conflict'
                        : 'ze-gantt-bar-fixed'
                  }
                />
                <foreignObject x={barX} y={y + 10} width={barW} height={26} className="ze-gantt-bar-fo">
                  <div className="ze-gantt-bar ze-gantt-bar-label" title={activeTooltip}>
                    {activeRangeLabel}
                  </div>
                </foreignObject>
              </g>
            </g>
          );
        })}
      </svg>

      {/* Active Conflict Explanations */}
      {simopsPlan.initialConflicts.length > 0 && (
        <section className="ze-card" data-tone={previewPlan ? 'success' : 'danger'}>
          <div className="ze-card-title">
            <span>
              {previewPlan
                ? 'Resolved SIMOPS Conflicts (Preview Ready to Commit)'
                : `Detected Spatial-Temporal & Prerequisite Collisions (${simopsPlan.initialConflicts.length})`}
            </span>
          </div>
          {simopsPlan.initialConflicts.map((c, idx) => {
            const restrictedA = isRestrictedIssueKey(c.issueKeyA);
            const restrictedB = isRestrictedIssueKey(c.issueKeyB);
            return (
              <div key={`${c.permitA}-${c.permitB}-${idx}`} className="ze-row-wrap">
                <span className="ze-pill" data-tone={previewPlan ? 'verified' : 'danger'}>
                  {c.kind}
                </span>
                <button
                  type="button"
                  className="ze-btn ze-btn-sm"
                  disabled={restrictedA}
                  onClick={() => void openJiraIssue(c.issueKeyA)}
                >
                  {c.issueKeyA}{restrictedA ? '' : ' ↗'}
                </button>
                <span>×</span>
                <button
                  type="button"
                  className="ze-btn ze-btn-sm"
                  disabled={restrictedB}
                  onClick={() => void openJiraIssue(c.issueKeyB)}
                >
                  {c.issueKeyB}{restrictedB ? '' : ' ↗'}
                </button>
                <span className="ze-mono">{c.reason}</span>
              </div>
            );
          })}
        </section>
      )}
    </div>
  );
}
