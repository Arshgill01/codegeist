import React, { useCallback, useEffect, useState } from 'react';
import type {
  AuditEventRecord,
  Id,
  LedgerVerificationResult,
} from '../../../../src/domain/zeroenergy/types';
import { callResolver, openJiraIssue } from '../bridge';
import {
  GENESIS_HASH,
  canonicalJsonBrowser,
  formatShortHash,
  sha256HexBrowser,
} from '../utils/cryptoAndFormat';

function downloadClientFile(filename: string, mimeType: string, content: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export interface VerifyAuditChainOptions {
  expectedHeadHash?: string;
  expectedEventCount?: number;
  backendVerification?: LedgerVerificationResult;
}

/**
 * Strict client-side Web Crypto SHA-256 chain verifier matching backend verifyAuditChain & computeAuditEventHash:
 * - Never re-sorts events: enforces exact monotonic sequence 1..N in returned order.
 * - Never falls back to a reduced envelope: hashes exact canonicalJsonBrowser(event.body) for non-redacted blocks.
 * - For `event.redacted === true` blocks, still verifies sequence/site/previousHash chain links and relies on
 *   `backendVerification` instead of triggering a false client tamper failure on masked fields.
 * - Requires events.length > 0, checks head hash against expectedHeadHash and backendVerification.headEventHash,
 *   and combines with backendVerification.valid / backendVerification.failures so backend failures are never masked.
 */
export async function verifyAuditChainWithWebCrypto(
  events: AuditEventRecord[],
  options?: VerifyAuditChainOptions,
): Promise<{
  result: LedgerVerificationResult;
  perSequenceValid: Record<number, boolean>;
  redactedSequences: number[];
}> {
  const failures: Array<{ sequence: number; reason: string }> = [];
  const perSequenceValid: Record<number, boolean> = {};
  const redactedSequences: number[] = [];

  if (events.length === 0) {
    failures.push({
      sequence: 0,
      reason: 'Audit ledger contains 0 events — cannot confirm valid hash chain.',
    });
  }

  let expectedPrev = GENESIS_HASH;
  const firstSiteId = events[0]?.body?.siteId;

  for (let i = 0; i < events.length; i += 1) {
    const rec = events[i];
    const expectedSeq = i + 1;

    if (!rec || typeof rec !== 'object' || !rec.body || typeof rec.body !== 'object') {
      failures.push({
        sequence: expectedSeq,
        reason: `Malformed audit record at position ${expectedSeq}.`,
      });
      perSequenceValid[expectedSeq] = false;
      expectedPrev = '';
      continue;
    }

    const reportedSeq = typeof rec.sequence === 'number' ? rec.sequence : expectedSeq;
    let rowValid = true;

    if (rec.sequence !== expectedSeq) {
      failures.push({
        sequence: reportedSeq,
        reason: `Non-monotonic sequence at position ${expectedSeq}: envelope sequence is ${rec.sequence}.`,
      });
      rowValid = false;
    }

    if (rec.body.sequence !== expectedSeq) {
      failures.push({
        sequence: reportedSeq,
        reason: `Body sequence mismatch at position ${expectedSeq}: body.sequence is ${rec.body.sequence}.`,
      });
      rowValid = false;
    }

    if (firstSiteId !== undefined && rec.body.siteId !== firstSiteId) {
      failures.push({
        sequence: reportedSeq,
        reason: `Cross-site event mismatch at sequence ${reportedSeq}: expected ${firstSiteId}, got ${rec.body.siteId}.`,
      });
      rowValid = false;
    }

    if (rec.previousHash !== rec.body.previousHash) {
      failures.push({
        sequence: reportedSeq,
        reason: `Envelope/body previousHash mismatch at block #${reportedSeq}.`,
      });
      rowValid = false;
    }

    if (rec.body.previousHash !== expectedPrev) {
      failures.push({
        sequence: reportedSeq,
        reason: `Broken previousHash link at block #${reportedSeq}.`,
      });
      rowValid = false;
    }

    if (rec.redacted === true) {
      redactedSequences.push(reportedSeq);
      if (!rec.eventHash || typeof rec.eventHash !== 'string') {
        failures.push({
          sequence: reportedSeq,
          reason: `Missing eventHash on redacted block #${reportedSeq}.`,
        });
        rowValid = false;
      }
    } else {
      let recomputedHash = '';
      try {
        recomputedHash = await sha256HexBrowser(canonicalJsonBrowser(rec.body));
      } catch (err) {
        failures.push({
          sequence: reportedSeq,
          reason: `Canonical JSON SHA-256 computation failed on block #${reportedSeq}: ${err instanceof Error ? err.message : String(err)}`,
        });
        rowValid = false;
      }

      if (recomputedHash && recomputedHash !== rec.eventHash) {
        failures.push({
          sequence: reportedSeq,
          reason: `SHA-256 digest mismatch on block #${reportedSeq} (stored ${rec.eventHash.slice(0, 12)}… != recomputed ${recomputedHash.slice(0, 12)}…).`,
        });
        rowValid = false;
      }
    }

    perSequenceValid[reportedSeq] = (perSequenceValid[reportedSeq] ?? true) && rowValid;
    if (reportedSeq !== expectedSeq) {
      perSequenceValid[expectedSeq] = false;
    }
    expectedPrev = rec.eventHash;
  }

  const computedHeadHash = events.length > 0 ? events[events.length - 1].eventHash : GENESIS_HASH;
  const tailSeq = events.length > 0 ? events[events.length - 1].sequence : 0;

  if (
    options?.expectedEventCount !== undefined &&
    events.length !== options.expectedEventCount
  ) {
    failures.push({
      sequence: tailSeq,
      reason: `Incomplete ledger: expected ${options.expectedEventCount} event(s), received ${events.length}.`,
    });
    if (tailSeq > 0) perSequenceValid[tailSeq] = false;
  }

  if (options?.expectedHeadHash && computedHeadHash !== options.expectedHeadHash) {
    failures.push({
      sequence: tailSeq,
      reason: `Head hash mismatch against facility head: expected ${options.expectedHeadHash.slice(0, 12)}…, got ${computedHeadHash.slice(0, 12)}….`,
    });
    if (tailSeq > 0) perSequenceValid[tailSeq] = false;
  }

  if (options?.backendVerification) {
    const backend = options.backendVerification;
    if (events.length === 0 || events[events.length - 1].eventHash !== backend.headEventHash) {
      failures.push({
        sequence: tailSeq,
        reason: `Head hash mismatch against backend verification head: expected ${backend.headEventHash.slice(0, 12)}…, got ${computedHeadHash.slice(0, 12)}….`,
      });
      if (tailSeq > 0) perSequenceValid[tailSeq] = false;
    }

    if (!backend.valid || backend.failures.length > 0) {
      for (const bf of backend.failures) {
        const duplicate = failures.some(
          (f) => f.sequence === bf.sequence && f.reason === bf.reason,
        );
        if (!duplicate) {
          failures.push({
            sequence: bf.sequence,
            reason: `Backend verification failure: ${bf.reason}`,
          });
        }
        perSequenceValid[bf.sequence] = false;
      }
      if (backend.failures.length === 0) {
        failures.push({
          sequence: tailSeq,
          reason: 'Backend audit ledger verification reported invalid chain.',
        });
        if (tailSeq > 0) perSequenceValid[tailSeq] = false;
      }
    }
  }

  return {
    result: {
      valid: events.length > 0 && failures.length === 0,
      checkedCount: events.length,
      headEventHash: computedHeadHash,
      genesisHash: GENESIS_HASH,
      failures,
    },
    perSequenceValid,
    redactedSequences,
  };
}

export interface AuditLedgerTabProps {
  siteId: Id;
  headEventHash: string;
  eventCount: number;
  onReplaySequence?: (sequence: number) => void;
}

export function AuditLedgerTab({
  siteId,
  headEventHash,
  eventCount,
  onReplaySequence,
}: AuditLedgerTabProps): React.ReactElement {
  const [events, setEvents] = useState<AuditEventRecord[]>([]);
  const [serverVerification, setServerVerification] = useState<LedgerVerificationResult | null>(
    null,
  );
  const [loading, setLoading] = useState<boolean>(true);
  const [verifying, setVerifying] = useState<boolean>(false);
  const [clientVerification, setClientVerification] = useState<LedgerVerificationResult | null>(
    null,
  );
  const [perSeqValid, setPerSeqValid] = useState<Record<number, boolean>>({});

  const loadLedger = useCallback(async () => {
    setLoading(true);
    const res = await callResolver('getAuditLedger', { siteId });
    setLoading(false);
    if (res.ok) {
      setEvents(res.data.events);
      setServerVerification(res.data.verification);
      if (!res.data.verification.valid || res.data.verification.failures.length > 0) {
        const badMap: Record<number, boolean> = {};
        for (const f of res.data.verification.failures) {
          badMap[f.sequence] = false;
        }
        setPerSeqValid(badMap);
        setClientVerification({
          ...res.data.verification,
          valid: false,
          failures:
            res.data.verification.failures.length > 0
              ? res.data.verification.failures
              : [
                  {
                    sequence: res.data.events.length,
                    reason: 'Backend audit ledger verification reported invalid chain.',
                  },
                ],
        });
      } else {
        setClientVerification(null);
        setPerSeqValid({});
      }
    }
  }, [siteId]);

  useEffect(() => {
    void loadLedger();
  }, [loadLedger, headEventHash, eventCount]);

  const handleRunBrowserVerification = async () => {
    setVerifying(true);
    try {
      const { result, perSequenceValid } = await verifyAuditChainWithWebCrypto(events, {
        expectedHeadHash: headEventHash,
        expectedEventCount: eventCount,
        backendVerification: serverVerification ?? undefined,
      });
      setClientVerification(result);
      setPerSeqValid(perSequenceValid);
    } finally {
      setVerifying(false);
    }
  };

  const handleExportJson = () => {
    const pkg = {
      exportedAt: new Date().toISOString(),
      siteId,
      headEventHash,
      serverVerification,
      clientVerification,
      events,
    };
    downloadClientFile(
      `${siteId}-sha256-audit-ledger.json`,
      'application/json',
      JSON.stringify(pkg, null, 2),
    );
  };

  const handleExportCsv = () => {
    const header =
      'sequence,timestamp,eventType,issueKey,equipmentId,actor,previousHash,eventHash,summary';
    const esc = (s: string) => `"${s.replace(/"/g, '""')}"`;
    const rows = events.map((ev) =>
      [
        ev.sequence,
        esc(ev.body.timestamp),
        esc(ev.body.eventType),
        esc(ev.body.issueKey ?? ''),
        esc(ev.body.equipmentId ?? ''),
        esc(ev.body.actorDisplayName ?? ev.body.actor),
        esc(ev.previousHash),
        esc(ev.eventHash),
        esc(ev.body.summary),
      ].join(','),
    );
    downloadClientFile(
      `${siteId}-sha256-audit-ledger.csv`,
      'text/csv',
      [header, ...rows].join('\n'),
    );
  };

  const redactedCount = events.filter((ev) => Boolean(ev.redacted)).length;

  return (
    <div className="ze-page-section">
      <section className="ze-card">
        <div className="ze-row-wrap">
          <div className="ze-col">
            <h3 className="ze-brand-title">Tamper-Evident SHA-256 Safety Command Audit Ledger</h3>
            <p className="ze-help-text">
              Append-only hash chain anchored at genesis <code>0000…0000</code>. Browser independently re-hashes every non-redacted canonical JSON event block in strict sequence <code>1..N</code> via Web Crypto <code>crypto.subtle.digest(&apos;SHA-256&apos;)</code> and validates redacted blocks against server chain verification.
            </p>
          </div>

          <div className="ze-row-wrap">
            <button
              type="button"
              className="ze-btn"
              data-variant="success"
              disabled={verifying || loading}
              onClick={() => void handleRunBrowserVerification()}
            >
              {verifying ? 'Re-Hashing via Web Crypto…' : 'Verify SHA-256 Chain Integrity'}
            </button>
            <button
              type="button"
              className="ze-btn ze-btn-sm"
              disabled={events.length === 0}
              onClick={handleExportJson}
            >
              Export JSON
            </button>
            <button
              type="button"
              className="ze-btn ze-btn-sm"
              disabled={events.length === 0}
              onClick={handleExportCsv}
            >
              Export CSV
            </button>
          </div>
        </div>

        {clientVerification && (
          <div
            className="ze-card"
            data-testid="ledger-verification-banner"
            data-tone={clientVerification.valid ? 'success' : 'danger'}
          >
            <div className="ze-row-wrap">
              <strong className="ze-mono">
                {clientVerification.valid
                  ? redactedCount > 0
                    ? `WEB CRYPTO SHA-256 CHAIN VERIFIED ✓ (${clientVerification.checkedCount - redactedCount} RE-HASHED · ${redactedCount} REDACTED SERVER VERIFIED)`
                    : `WEB CRYPTO SHA-256 CHAIN VERIFIED ✓ (${clientVerification.checkedCount}/${clientVerification.checkedCount} BLOCKS INTACT)`
                  : `TAMPER / INTEGRITY FAILURE DETECTED (${clientVerification.failures.length} FAILURES)`}
              </strong>
              <span className="ze-mono">
                Head: {formatShortHash(clientVerification.headEventHash, 18)}
              </span>
            </div>
            {clientVerification.failures.map((f) => (
              <div key={`${f.sequence}-${f.reason}`} className="ze-mono">
                Block #{f.sequence}: {f.reason}
              </div>
            ))}
          </div>
        )}
      </section>

      {loading ? (
        <div className="ze-card">
          <div className="ze-skeleton-block" />
          <div className="ze-skeleton-block" />
        </div>
      ) : (
        <div className="ze-table-wrap">
          <table className="ze-table">
            <thead>
              <tr>
                <th>Seq</th>
                <th>Event Type</th>
                <th>Permit / Equip</th>
                <th>Actor &amp; Timestamp</th>
                <th>Summary</th>
                <th>Prev → Event SHA-256</th>
                <th>Integrity</th>
                <th>Replay</th>
              </tr>
            </thead>
            <tbody>
              {[...events].reverse().map((ev, revIdx) => {
                const pos = events.length - revIdx;
                const verifiedFlag =
                  perSeqValid[ev.sequence] === false || perSeqValid[pos] === false
                    ? false
                    : perSeqValid[ev.sequence];
                const isRedacted = Boolean(ev.redacted);
                const isRestrictedIssue =
                  isRedacted || ev.body.issueKey === '[Restricted Permit]';
                const serverValid = serverVerification?.valid !== false;
                const isRejection =
                  ev.body.eventType === 'METER_LIVE_DETECTED' ||
                  ev.body.eventType === 'REENERGIZE_REFUSED' ||
                  ev.body.eventType === 'DRIFT_DETECTED' ||
                  ev.body.eventType === 'EMERGENCY_LOCK_REMOVAL_E3';
                const isPositive =
                  ev.body.eventType === 'METER_VERIFIED' ||
                  ev.body.eventType === 'SIMOPS_OPTIMIZED' ||
                  ev.body.eventType === 'BLEED_VENTED' ||
                  ev.body.eventType === 'SHIFT_HANDOVER_COMPLETED' ||
                  ev.body.eventType === 'TOPOLOGY_REBASELINED';
                const isWarning =
                  ev.body.eventType === 'TOPOLOGY_UPDATED' ||
                  ev.body.eventType === 'LAYOUT_UPDATED' ||
                  ev.body.eventType === 'PERMIT_UNBOUND';

                return (
                  <tr key={`${pos}-${ev.sequence}-${ev.eventHash}`}>
                    <td className="ze-mono">#{ev.sequence}</td>
                    <td>
                      <span
                        className="ze-pill"
                        data-tone={
                          isRejection
                            ? 'danger'
                            : isPositive
                              ? 'verified'
                              : isWarning
                                ? 'warning'
                                : 'rovo'
                        }
                      >
                        {ev.body.eventType}
                      </span>
                    </td>
                    <td className="ze-mono">
                      {ev.body.issueKey ? (
                        <button
                          type="button"
                          className="ze-btn ze-btn-sm ze-mono"
                          disabled={isRestrictedIssue}
                          title={
                            isRestrictedIssue
                              ? 'Restricted Jira issue — view hidden by caller permissions'
                              : `Open ${ev.body.issueKey} in Jira`
                          }
                          onClick={() => {
                            if (!isRestrictedIssue && ev.body.issueKey) {
                              void openJiraIssue(ev.body.issueKey);
                            }
                          }}
                        >
                          {isRestrictedIssue ? ev.body.issueKey : `${ev.body.issueKey} ↗`}
                        </button>
                      ) : (
                        '—'
                      )}{' '}
                      {ev.body.equipmentId ? `· ${ev.body.equipmentId}` : ''}
                    </td>
                    <td className="ze-mono">
                      <div>{ev.body.actorDisplayName ?? ev.body.actor}</div>
                      <div className="ze-help-text">{ev.body.timestamp.slice(11, 19)} UTC</div>
                    </td>
                    <td>{ev.body.summary}</td>
                    <td
                      className="ze-mono"
                      title={`prev: ${ev.previousHash}\nhash: ${ev.eventHash}`}
                    >
                      {formatShortHash(ev.previousHash, 8)} → {formatShortHash(ev.eventHash, 10)}
                    </td>
                    <td>
                      {verifiedFlag === false || (isRedacted && !serverValid) ? (
                        <span className="ze-pill" data-tone="danger">
                          TAMPERED !
                        </span>
                      ) : isRedacted ? (
                        <span
                          className="ze-pill"
                          data-tone="warning"
                          data-testid={`audit-redacted-badge-${ev.sequence}`}
                        >
                          REDACTED (SERVER VERIFIED ✓)
                        </span>
                      ) : verifiedFlag === true ? (
                        <span className="ze-pill" data-tone="verified">
                          HASH VALID ✓
                        </span>
                      ) : (
                        <span className="ze-pill">CHAINED</span>
                      )}
                    </td>
                    <td>
                      <button
                        type="button"
                        className="ze-btn ze-btn-sm"
                        data-testid={`audit-replay-btn-${ev.sequence}`}
                        disabled={!onReplaySequence}
                        title={
                          onReplaySequence
                            ? `Replay facility schematic at audit block #${ev.sequence}`
                            : 'Open from Command Studio to replay historical frame'
                        }
                        onClick={() => onReplaySequence?.(ev.sequence)}
                      >
                        ⏱ Replay
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
