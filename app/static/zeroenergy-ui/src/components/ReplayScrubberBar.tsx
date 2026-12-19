import React, { useEffect, useMemo, useState } from 'react';
import type {
  AuditEventType,
  ReplayFrame,
  ReplayFrameDelta,
} from '../../../../src/domain/zeroenergy/types';
import {
  canonicalJsonBrowser,
  formatShortHash,
  sha256HexBrowser,
} from '../utils/cryptoAndFormat';

const PLAYBACK_INTERVAL_MS = 1200;

export interface ReplayDeltaPill {
  key: string;
  label: string;
  tone: 'verified' | 'danger' | 'warning' | 'rovo' | 'elec' | 'fluid' | 'neutral';
}

export function buildReplayDeltaPills(
  delta: ReplayFrameDelta,
  sequence: number,
): ReplayDeltaPill[] {
  const pills: ReplayDeltaPill[] = [];

  for (const dc of delta.deviceChanges) {
    const faultSuffix =
      dc.afterFault && dc.afterFault !== 'NONE' && dc.afterFault !== dc.beforeFault
        ? ` [${dc.afterFault}]`
        : '';
    pills.push({
      key: `dev-${dc.deviceId}-${dc.beforePosition}-${dc.afterPosition}`,
      label: `${dc.deviceId}: ${dc.beforePosition} → ${dc.afterPosition}${faultSuffix}`,
      tone:
        dc.afterFault && dc.afterFault !== 'NONE'
          ? 'danger'
          : dc.afterPosition === 'LOCKED_OPEN' || dc.afterPosition === 'LOCKED_CLOSED'
            ? 'rovo'
            : 'elec',
    });
  }

  for (const lc of delta.lockCountChanges) {
    const diff = lc.afterCount - lc.beforeCount;
    const sign = diff > 0 ? `+${diff}` : String(diff);
    pills.push({
      key: `lock-${lc.deviceId}-${lc.beforeCount}-${lc.afterCount}`,
      label: `🔒 ${lc.deviceId}: ${lc.beforeCount} → ${lc.afterCount} (${sign})`,
      tone: 'rovo',
    });
  }

  for (const pc of delta.permitStateChanges) {
    const tone: ReplayDeltaPill['tone'] =
      pc.afterState === 'BACKFEED_BLOCKED'
        ? 'danger'
        : pc.afterState === 'ZERO_ENERGY_VERIFIED' ||
            pc.afterState === 'WORK_ACTIVE' ||
            pc.afterState === 'RESTORED'
          ? 'verified'
          : 'warning';
    pills.push({
      key: `permit-${pc.permitId}-${pc.beforeState}-${pc.afterState}`,
      label: `${pc.issueKey}: ${pc.beforeState} → ${pc.afterState}`,
      tone,
    });
  }

  for (const rc of delta.residualChanges) {
    const beforeLabel = rc.beforeReading ?? (rc.beforeEnergized ? 'TRAPPED' : '0.0');
    const afterLabel = rc.afterReading ?? (rc.afterEnergized ? 'TRAPPED' : '0.0 ✓');
    pills.push({
      key: `res-${rc.residualId}-${beforeLabel}-${afterLabel}`,
      label: `${rc.residualId}: ${beforeLabel} → ${afterLabel}`,
      tone: rc.afterEnergized ? 'warning' : 'verified',
    });
  }

  if (pills.length === 0) {
    for (let i = 0; i < delta.highlights.length; i += 1) {
      pills.push({
        key: `hl-${i}-${delta.highlights[i]}`,
        label: delta.highlights[i],
        tone: sequence === 1 ? 'fluid' : 'neutral',
      });
    }
  }

  if (pills.length === 0 && sequence === 1) {
    pills.push({
      key: 'genesis-baseline',
      label: 'GENESIS SNAPSHOT BASELINE',
      tone: 'fluid',
    });
  }

  return pills;
}

function getEventTone(
  eventType: AuditEventType,
): 'danger' | 'verified' | 'warning' | 'rovo' {
  if (
    eventType === 'METER_LIVE_DETECTED' ||
    eventType === 'REENERGIZE_REFUSED' ||
    eventType === 'DRIFT_DETECTED' ||
    eventType === 'EMERGENCY_LOCK_REMOVAL_E3'
  ) {
    return 'danger';
  }
  if (
    eventType === 'METER_VERIFIED' ||
    eventType === 'SIMOPS_OPTIMIZED' ||
    eventType === 'BLEED_VENTED' ||
    eventType === 'SHIFT_HANDOVER_COMPLETED' ||
    eventType === 'TOPOLOGY_REBASELINED'
  ) {
    return 'verified';
  }
  if (
    eventType === 'TOPOLOGY_UPDATED' ||
    eventType === 'LAYOUT_UPDATED' ||
    eventType === 'PERMIT_UNBOUND'
  ) {
    return 'warning';
  }
  return 'rovo';
}

export interface ReplayScrubberBarProps {
  frame: ReplayFrame | null;
  currentSequence: number;
  totalEvents: number;
  loading?: boolean;
  error?: string | null;
  onSelectSequence: (sequence: number) => void;
  onExitReplay: () => void;
}

export function ReplayScrubberBar({
  frame,
  currentSequence,
  totalEvents,
  loading = false,
  error = null,
  onSelectSequence,
  onExitReplay,
}: ReplayScrubberBarProps): React.ReactElement {
  const [playing, setPlaying] = useState<boolean>(false);
  const [browserHashState, setBrowserHashState] = useState<
    'idle' | 'verified' | 'mismatch' | 'redacted'
  >('idle');

  const safeTotal = Math.max(1, totalEvents, frame?.totalEvents ?? 1);
  const requestedSeq = Math.max(1, Math.min(safeTotal, currentSequence));
  const displayedSeq = frame ? Math.max(1, Math.min(safeTotal, frame.sequence)) : null;
  const activeSeq = displayedSeq ?? requestedSeq;

  // Auto-step playback timer (1.2s cadence with clean unmount cleanup)
  useEffect(() => {
    if (!playing) return undefined;
    if (activeSeq >= safeTotal) {
      setPlaying(false);
      return undefined;
    }
    if (loading) return undefined;

    const timer = window.setTimeout(() => {
      onSelectSequence(Math.min(safeTotal, activeSeq + 1));
    }, PLAYBACK_INTERVAL_MS);

    return () => {
      window.clearTimeout(timer);
    };
  }, [playing, loading, activeSeq, safeTotal, onSelectSequence]);

  // Independent browser Web Crypto SHA-256 verification on non-redacted event blocks
  useEffect(() => {
    if (!frame) {
      setBrowserHashState('idle');
      return undefined;
    }
    if (frame.event.redacted) {
      setBrowserHashState('redacted');
      return undefined;
    }
    if (typeof globalThis.crypto?.subtle?.digest !== 'function') {
      setBrowserHashState('idle');
      return undefined;
    }

    let cancelled = false;
    setBrowserHashState('idle');
    void (async () => {
      try {
        const recomputed = await sha256HexBrowser(canonicalJsonBrowser(frame.event.body));
        if (!cancelled) {
          setBrowserHashState(recomputed === frame.event.eventHash ? 'verified' : 'mismatch');
        }
      } catch {
        if (!cancelled) setBrowserHashState('mismatch');
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [frame]);

  const deltaPills = useMemo(
    () => (frame ? buildReplayDeltaPills(frame.delta, frame.sequence) : []),
    [frame],
  );

  const selectManual = (seq: number) => {
    setPlaying(false);
    const bounded = Math.max(1, Math.min(safeTotal, seq));
    if (bounded !== activeSeq || Boolean(error)) {
      onSelectSequence(bounded);
    }
  };

  const handleTogglePlay = () => {
    if (playing) {
      setPlaying(false);
      return;
    }
    if (activeSeq >= safeTotal && safeTotal > 1) {
      onSelectSequence(1);
    }
    setPlaying(true);
  };

  const isRedacted = Boolean(frame?.event.redacted);
  const cryptoOk =
    Boolean(frame?.manifestVerified) &&
    (isRedacted || browserHashState !== 'mismatch');

  return (
    <section
      className="ze-replay-bar ze-card"
      data-testid="replay-scrubber-bar"
      data-tone={error ? 'danger' : isRedacted ? 'warning' : 'rovo'}
      aria-label="Cryptographic Time-Travel SCADA Replay Controls"
    >
      <div className="ze-replay-controls-row ze-row-wrap">
        <div className="ze-row-wrap">
          <span className="ze-pill" data-tone="rovo">
            ⏱ TIME-TRAVEL REPLAY · READ-ONLY
          </span>
          <span className="ze-mono ze-replay-seq-counter" data-testid="replay-seq-counter">
            {displayedSeq !== null ? `Block #${displayedSeq} / ${safeTotal}` : `Block #— / ${safeTotal}`}
          </span>
          {loading && (
            <span className="ze-pill" data-tone="fluid" data-testid="replay-loading-indicator">
              Loading #{requestedSeq}…
            </span>
          )}
        </div>

        <div className="ze-replay-transport ze-row-wrap" role="group" aria-label="Replay transport">
          <button
            type="button"
            className="ze-btn ze-btn-sm"
            aria-label="Jump to first event"
            title="First event (#1)"
            disabled={loading || activeSeq <= 1}
            onClick={() => selectManual(1)}
          >
            ⏮
          </button>
          <button
            type="button"
            className="ze-btn ze-btn-sm"
            aria-label="Step backward"
            disabled={loading || activeSeq <= 1}
            onClick={() => selectManual(activeSeq - 1)}
          >
            ◀ Step
          </button>
          <button
            type="button"
            className="ze-btn ze-btn-sm"
            data-variant={playing ? 'warning' : 'primary'}
            data-testid="replay-play-toggle"
            disabled={safeTotal <= 1}
            onClick={handleTogglePlay}
          >
            {playing ? '⏸ Pause' : '▶ Play'}
          </button>
          <button
            type="button"
            className="ze-btn ze-btn-sm"
            aria-label="Step forward"
            disabled={loading || activeSeq >= safeTotal}
            onClick={() => selectManual(activeSeq + 1)}
          >
            Step ▶
          </button>
          <button
            type="button"
            className="ze-btn ze-btn-sm"
            aria-label="Jump to latest event"
            title={`Latest event (#${safeTotal})`}
            disabled={loading || activeSeq >= safeTotal}
            onClick={() => selectManual(safeTotal)}
          >
            ⏭
          </button>
        </div>

        <div className="ze-replay-slider-wrap">
          <input
            type="range"
            className="ze-replay-slider"
            data-testid="replay-range-slider"
            min={1}
            max={safeTotal}
            step={1}
            value={activeSeq}
            disabled={loading}
            aria-label={`Replay audit event sequence (${displayedSeq ?? requestedSeq} of ${safeTotal})`}
            onChange={(e) => selectManual(Number(e.target.value))}
          />
        </div>

        <button
          type="button"
          className="ze-btn ze-btn-sm"
          data-variant="danger"
          data-testid="replay-exit-btn"
          onClick={() => {
            setPlaying(false);
            onExitReplay();
          }}
        >
          Exit Replay
        </button>
      </div>

      {error && (
        <div className="ze-field-error ze-mono" role="alert">
          Replay error: {error}
        </div>
      )}

      {frame && (
        <div className="ze-replay-meta-row ze-col">
          <div className="ze-row-wrap">
            <span className="ze-mono">#{frame.sequence}</span>
            <span
              className="ze-pill"
              data-tone={getEventTone(frame.event.body.eventType)}
              data-testid="replay-event-type"
            >
              {frame.event.body.eventType}
            </span>
            <span className="ze-mono ze-help-text">
              {frame.event.body.timestamp.replace('T', ' ').slice(0, 19)} UTC
            </span>
            <span className="ze-mono">
              Actor: {frame.event.body.actorDisplayName ?? frame.event.body.actor}
            </span>
            {frame.event.body.issueKey && (
              <span className="ze-pill" data-tone={isRedacted ? 'warning' : 'neutral'}>
                {frame.event.body.issueKey}
              </span>
            )}
            {frame.event.body.equipmentId && (
              <span className="ze-pill">{frame.event.body.equipmentId}</span>
            )}

            {/* Cryptographic Verification Badge */}
            {isRedacted ? (
              <span
                className="ze-pill"
                data-tone={frame.manifestVerified ? 'warning' : 'danger'}
                data-testid="replay-crypto-badge"
                title={`Redacted view — server manifest verified: ${String(frame.manifestVerified)}`}
              >
                REDACTED VIEW {frame.manifestVerified ? '· MANIFEST ✓' : '· UNVERIFIED !'}
              </span>
            ) : (
              <span
                className="ze-pill"
                data-tone={cryptoOk ? 'verified' : 'danger'}
                data-testid="replay-crypto-badge"
                title={`Event SHA-256: ${frame.event.eventHash}\nAfter Manifest SHA-256: ${frame.afterManifestHash}`}
              >
                {cryptoOk
                  ? browserHashState === 'verified'
                    ? 'SHA-256 ✓'
                    : 'MANIFEST ✓'
                  : 'SHA-256 MISMATCH !'}
              </span>
            )}

            <span
              className="ze-mono ze-help-text"
              title={`Event: ${frame.event.eventHash}\nManifest: ${frame.afterManifestHash}`}
            >
              ev:{formatShortHash(frame.event.eventHash, 10)} · mf:{formatShortHash(frame.afterManifestHash, 10)}
            </span>
          </div>

          <div className="ze-replay-summary" data-testid="replay-event-summary">
            {frame.event.body.summary}
          </div>

          {deltaPills.length > 0 && (
            <div
              className="ze-replay-deltas ze-row-wrap"
              data-testid="replay-delta-pills"
              aria-label="Before to After State Deltas"
            >
              <span className="ze-field-label">Δ State:</span>
              {deltaPills.map((pill) => (
                <span
                  key={pill.key}
                  className="ze-pill"
                  data-tone={pill.tone === 'neutral' ? undefined : pill.tone}
                >
                  {pill.label}
                </span>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
