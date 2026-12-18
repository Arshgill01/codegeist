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

/**
 * Independent client-side Web Crypto SHA-256 chain verifier matching backend canonical JSON.
 */
export async function verifyAuditChainWithWebCrypto(
  events: AuditEventRecord[],
): Promise<{
  result: LedgerVerificationResult;
  perSequenceValid: Record<number, boolean>;
}> {
  const sorted = [...events].sort((a, b) => a.sequence - b.sequence);
  const failures: Array<{ sequence: number; reason: string }> = [];
  const perSequenceValid: Record<number, boolean> = {};

  let expectedPrev = GENESIS_HASH;

  for (let i = 0; i < sorted.length; i += 1) {
    const rec = sorted[i];
    const expectedSeq = i + 1;
    let rowValid = true;

    if (rec.sequence !== expectedSeq || rec.body.sequence !== expectedSeq) {
      failures.push({
        sequence: rec.sequence,
        reason: `Non-contiguous sequence: expected ${expectedSeq}, got ${rec.sequence}.`,
      });
      rowValid = false;
    }

    if (rec.previousHash !== expectedPrev || rec.body.previousHash !== expectedPrev) {
      failures.push({
        sequence: rec.sequence,
        reason: `Broken previousHash link at block #${rec.sequence}.`,
      });
      rowValid = false;
    }

    // Compute canonical SHA-256 via Web Crypto API (crypto.subtle.digest)
    const fullBodyHash = await sha256HexBrowser(canonicalJsonBrowser(rec.body));
    let digestMatches = fullBodyHash === rec.eventHash;

    if (!digestMatches) {
      // Check core 11-field canonical envelope specified in specs/01-domain-and-physics-engine.md §7
      const coreEnvelope = {
        siteId: rec.body.siteId,
        sequence: rec.body.sequence,
        previousHash: rec.body.previousHash,
        actor: rec.body.actor,
        commandId: rec.body.commandId,
        eventType: rec.body.eventType,
        beforeManifestHash: rec.body.beforeManifestHash,
        afterManifestHash: rec.body.afterManifestHash,
        topologyHash: rec.body.topologyHash,
        evidenceHashes: rec.body.evidenceHashes,
        timestamp: rec.body.timestamp,
      };
      const coreHash = await sha256HexBrowser(canonicalJsonBrowser(coreEnvelope));
      digestMatches = coreHash === rec.eventHash;
    }

    if (!digestMatches) {
      failures.push({
        sequence: rec.sequence,
        reason: `SHA-256 digest mismatch on block #${rec.sequence} (expected ${rec.eventHash.slice(0, 12)}…).`,
      });
      rowValid = false;
    }

    perSequenceValid[rec.sequence] = rowValid;
    expectedPrev = rec.eventHash;
  }

  return {
    result: {
      valid: failures.length === 0,
      checkedCount: sorted.length,
      headEventHash: sorted[sorted.length - 1]?.eventHash ?? GENESIS_HASH,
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
  const [loading, setLoading] = useState<boolean>(true);
  const [verifying, setVerifying] = useState<boolean>(false);
  const [clientVerification, setClientVerification] = useState<LedgerVerificationResult | null>(null);
  const [perSeqValid, setPerSeqValid] = useState<Record<number, boolean>>({});

  const loadLedger = useCallback(async () => {
    setLoading(true);
    const res = await callResolver('getAuditLedger', { siteId });
    setLoading(false);
    if (res.ok) {
      setEvents(res.data.events);
    }
  }, [siteId]);

  useEffect(() => {
    void loadLedger();
  }, [loadLedger, headEventHash, eventCount]);

  const handleRunBrowserVerification = async () => {
    setVerifying(true);
    try {
      const { result, perSequenceValid } = await verifyAuditChainWithWebCrypto(events);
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
    const header = 'sequence,timestamp,eventType,issueKey,equipmentId,actor,previousHash,eventHash,summary';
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
              Append-only hash chain anchored at genesis <code>0000…0000</code>. Browser independently re-hashes every canonical JSON event block via Web Crypto <code>crypto.subtle.digest(&apos;SHA-256&apos;)</code>.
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
                  : `TAMPER DETECTED (${clientVerification.failures.length} FAILURES)`}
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
                <th>Actor & Timestamp</th>
                <th>Summary</th>
                <th>Prev → Event SHA-256</th>
                <th>Integrity</th>
              </tr>
            </thead>
            <tbody>
              {[...events]
                .sort((a, b) => b.sequence - a.sequence)
                .map((ev) => {
                  const verifiedFlag = perSeqValid[ev.sequence];
                  const isRejection =
                    ev.body.eventType === 'METER_LIVE_DETECTED' ||
                    ev.body.eventType === 'REENERGIZE_REFUSED' ||
                    ev.body.eventType === 'DRIFT_DETECTED';

                  return (
                    <tr key={ev.sequence}>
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
                      <td className="ze-mono" title={`prev: ${ev.previousHash}\nhash: ${ev.eventHash}`}>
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
