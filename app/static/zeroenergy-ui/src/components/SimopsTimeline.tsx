import React, { useMemo, useState } from 'react';
import type { SimopsPlan } from '../../../../src/domain/zeroenergy/types';
import type { SiteViewPayload } from '../../../../src/handlers/resolverContract';
import { callResolver, makeCommandId, openJiraIssue } from '../bridge';

const START_HORIZON_MIN = 480; // 08:00
const END_HORIZON_MIN = 960; // 16:00
const TOTAL_MIN = END_HORIZON_MIN - START_HORIZON_MIN; // 480m
const LABEL_COL_W = 240;
const TRACK_W = 600;
const ROW_H = 48;
const HEADER_H = 34;

function formatUtcMinute(min: number): string {
  const hrs = Math.floor(min / 60);
  const mins = min % 60;
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}`;
}

function minuteToTrackX(min: number): number {
  const clamped = Math.max(START_HORIZON_MIN, Math.min(END_HORIZON_MIN, min));
  return LABEL_COL_W + ((clamped - START_HORIZON_MIN) / TOTAL_MIN) * TRACK_W;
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
  const hourTicks = [480, 540, 600, 660, 720, 780, 840, 900, 960];

  return (
    <div className="ze-page-section">
      {/* Header Controls & Solver KPI Delta */}
      <section className="ze-card">
        <div className="ze-row-wrap">
          <div className="ze-col">
            <h3 className="ze-brand-title">Spatial-Temporal SIMOPS Turnaround Scheduler (08:00–16:00)</h3>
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

      {/* Hourly Zone SVG Gantt (08:00 - 16:00) */}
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
                  <rect x={bx} y={y + 10} width={bw} height={26} rx="5" className="ze-gantt-bar-ghost" />
                  <text
                    x={bx + bw / 2}
                    y={y + 26}
                    textAnchor="middle"
                    fill="var(--ze-hazard)"
                    fontFamily="var(--ze-font-mono)"
                    fontSize="9.5"
                    fontWeight="700"
                  >
                    BEFORE {formatUtcMinute(startMin)}–{formatUtcMinute(endMin)}
                  </text>
                </g>
              )}

              {/* Active or Repaired Bar */}
              <rect
                x={wasShifted ? ax : bx}
                y={y + 10}
                width={wasShifted ? aw : bw}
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
              <text
                x={(wasShifted ? ax : bx) + (wasShifted ? aw : bw) / 2}
                y={y + 26}
                textAnchor="middle"
                fill="#FFFFFF"
                fontFamily="var(--ze-font-mono)"
                fontSize="10"
                fontWeight="700"
              >
                {permit.issueKey}: {formatUtcMinute(wasShifted ? afterStart : startMin)}–{formatUtcMinute(wasShifted ? afterEnd : endMin)}
              </text>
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
          {simopsPlan.initialConflicts.map((c, idx) => (
            <div key={`${c.permitA}-${c.permitB}-${idx}`} className="ze-row-wrap">
              <span className="ze-pill" data-tone={previewPlan ? 'verified' : 'danger'}>
                {c.kind}
              </span>
              <button
                type="button"
                className="ze-btn ze-btn-sm"
                onClick={() => void openJiraIssue(c.issueKeyA)}
              >
                {c.issueKeyA} ↗
              </button>
              <span>×</span>
              <button
                type="button"
                className="ze-btn ze-btn-sm"
                onClick={() => void openJiraIssue(c.issueKeyB)}
              >
                {c.issueKeyB} ↗
              </button>
              <span className="ze-mono">{c.reason}</span>
            </div>
          ))}
        </section>
      )}
    </div>
  );
}
