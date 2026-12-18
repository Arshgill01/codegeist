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
  sha256HexBrowser,
} from '../mockData';

function downloadClientFile(filename: string, mimeType: string, content: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

export interface VerifyAuditChainOptions {
  expectedHeadHash?: string;
  expectedEventCount?: number;
  backendVerification?: LedgerVerificationResult;
}

/**
 * Strict client-side Web Crypto SHA-256 chain verifier matching backend verifyAuditChain & computeAuditEventHash:
 * - Never re-sorts events: enforces exact monotonic sequence 1..N in returned order.
 * - Never falls back to a reduced envelope: hashes exact canonicalJsonBrowser(event.body).
 * - Requires events.length > 0, checks head hash against expectedHeadHash and backendVerification.headEventHash,
 *   and combines with backendVerification.valid / backendVerification.failures so backend failures are never masked.
 */
export async function verifyAuditChainWithWebCrypto(
  events: AuditEventRecord[],
  options?: VerifyAuditChainOptions,
): Promise<{
  result: LedgerVerificationResult;
  perSequenceValid: Record<number, boolean>;
}> {
  const failures: Array<{ sequence: number; reason: string }> = [];
  const perSequenceValid: Record<number, boolean> = {};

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
  };
}

export interface AuditLedgerTabProps {
  siteId: Id;
  headEventHash: string;
  eventCount: number;
}

export function AuditLedgerTab({
  siteId,
  headEventHash,
  eventCount,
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

  return (
    <div className="ze-page-section">
      <section className="ze-card">
        <div className="ze-row-wrap">
          <div className="ze-col">
            <h3 className="ze-brand-title">Tamper-Evident SHA-256 Safety Command Audit Ledger</h3>
            <p className="ze-help-text">
              Append-only hash chain anchored at genesis <code>0000…0000</code>. Browser independently re-hashes every canonical JSON event block in strict sequence <code>1..N</code> via Web Crypto <code>crypto.subtle.digest(&apos;SHA-256&apos;)</code>.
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
                  ? `WEB CRYPTO SHA-256 CHAIN VERIFIED ✓ (${clientVerification.checkedCount}/${clientVerification.checkedCount} BLOCKS INTACT)`
                  : `TAMPER / INTEGRITY FAILURE DETECTED (${clientVerification.failures.length} FAILURES)`}
              </strong>
              <span className="ze-mono">
                Head: {clientVerification.headEventHash.slice(0, 18)}…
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
              </tr>
            </thead>
            <tbody>
              {[...events].reverse().map((ev, revIdx) => {
                const pos = events.length - revIdx;
                const verifiedFlag =
                  perSeqValid[ev.sequence] === false || perSeqValid[pos] === false
                    ? false
                    : perSeqValid[ev.sequence];
                const isRejection =
                  ev.body.eventType === 'METER_LIVE_DETECTED' ||
                  ev.body.eventType === 'REENERGIZE_REFUSED' ||
                  ev.body.eventType === 'DRIFT_DETECTED';

                return (
                  <tr key={`${pos}-${ev.sequence}-${ev.eventHash}`}>
                    <td className="ze-mono">#{ev.sequence}</td>
                    <td>
                      <span
                        className="ze-pill"
                        data-tone={
                          isRejection
                            ? 'danger'
                            : ev.body.eventType === 'METER_VERIFIED' ||
                                ev.body.eventType === 'SIMOPS_OPTIMIZED'
                              ? 'verified'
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
                          onClick={() => void openJiraIssue(ev.body.issueKey!)}
                        >
                          {ev.body.issueKey} ↗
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
                      {ev.previousHash.slice(0, 8)}… → {ev.eventHash.slice(0, 10)}…
                    </td>
                    <td>
                      {verifiedFlag === true ? (
                        <span className="ze-pill" data-tone="verified">
                          HASH VALID ✓
                        </span>
                      ) : verifiedFlag === false ? (
                        <span className="ze-pill" data-tone="danger">
                          TAMPERED !
                        </span>
                      ) : (
                        <span className="ze-pill">CHAINED</span>
                      )}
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
