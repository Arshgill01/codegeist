import { GENESIS_HASH, hashCanonical } from '../domain/zeroenergy/canonical';
import type {
  AuditEventBody,
  AuditEventRecord,
  LedgerVerificationResult,
} from '../domain/zeroenergy/types';

/**
 * Computes the deterministic SHA-256 hex digest over the canonical JSON
 * representation of an AuditEventBody.
 */
export function computeAuditEventHash(body: AuditEventBody): string {
  return hashCanonical(body);
}

/**
 * Constructs a signed AuditEventRecord envelope from a stamp and AuditEventBody.
 */
export function buildAuditEventRecord(stamp: string, body: AuditEventBody): AuditEventRecord {
  const eventHash = computeAuditEventHash(body);
  return {
    stamp,
    sequence: body.sequence,
    previousHash: body.previousHash,
    eventHash,
    body,
  };
}

/**
 * Verifies full SHA-256 hash-chain integrity across an ordered sequence of
 * AuditEventRecord entries against an expected head hash.
 *
 * Detects:
 * - altered payload or envelope fields
 * - deleted blocks (sequence gaps / broken links / head mismatch)
 * - inserted blocks (extra blocks / sequence shift / broken links)
 * - reordered blocks (sequence violations / broken predecessor hashes)
 * - broken predecessor links
 * - head hash mismatch
 */
export function verifyAuditChain(
  events: AuditEventRecord[],
  expectedHeadHash: string,
): LedgerVerificationResult {
  const failures: Array<{ sequence: number; reason: string }> = [];

  if (events.length === 0) {
    if (expectedHeadHash !== GENESIS_HASH) {
      failures.push({
        sequence: 0,
        reason: `Head hash mismatch on empty ledger: expected ${expectedHeadHash}, got genesis ${GENESIS_HASH}`,
      });
    }
    return {
      valid: failures.length === 0,
      checkedCount: 0,
      headEventHash: GENESIS_HASH,
      genesisHash: GENESIS_HASH,
      failures,
    };
  }

  let expectedPrevHash = GENESIS_HASH;
  const firstSiteId = events[0]?.body?.siteId;

  for (let i = 0; i < events.length; i += 1) {
    const expectedSeq = i + 1;
    const record = events[i];

    if (!record || typeof record !== 'object' || !record.body || typeof record.body !== 'object') {
      failures.push({
        sequence: expectedSeq,
        reason: `Malformed audit record at position ${expectedSeq}`,
      });
      expectedPrevHash = '';
      continue;
    }

    const reportedSeq = typeof record.sequence === 'number' ? record.sequence : expectedSeq;

    if (record.sequence !== expectedSeq) {
      failures.push({
        sequence: reportedSeq,
        reason: `Sequence mismatch at position ${expectedSeq}: envelope sequence is ${record.sequence}`,
      });
    }

    if (record.body.sequence !== expectedSeq) {
      failures.push({
        sequence: reportedSeq,
        reason: `Body sequence mismatch at position ${expectedSeq}: body.sequence is ${record.body.sequence}`,
      });
    }

    if (firstSiteId !== undefined && record.body.siteId !== firstSiteId) {
      failures.push({
        sequence: reportedSeq,
        reason: `Cross-site event mismatch at sequence ${reportedSeq}: expected site ${firstSiteId}, got ${record.body.siteId}`,
      });
    }

    if (record.previousHash !== record.body.previousHash) {
      failures.push({
        sequence: reportedSeq,
        reason: `Envelope/body previousHash mismatch at sequence ${reportedSeq}`,
      });
    }

    if (record.body.previousHash !== expectedPrevHash) {
      failures.push({
        sequence: reportedSeq,
        reason: `Broken predecessor link at sequence ${reportedSeq}: expected previousHash ${expectedPrevHash}, got ${record.body.previousHash}`,
      });
    }

    let recomputedHash: string;
    try {
      recomputedHash = computeAuditEventHash(record.body);
    } catch (err) {
      failures.push({
        sequence: reportedSeq,
        reason: `Failed to compute canonical hash at sequence ${reportedSeq}: ${err instanceof Error ? err.message : String(err)}`,
      });
      expectedPrevHash = record.eventHash;
      continue;
    }

    if (record.eventHash !== recomputedHash) {
      failures.push({
        sequence: reportedSeq,
        reason: `Tampered block at sequence ${reportedSeq}: stored eventHash ${record.eventHash} does not match recomputed ${recomputedHash}`,
      });
    }

    expectedPrevHash = record.eventHash;
  }

  const headEventHash = events[events.length - 1]?.eventHash ?? GENESIS_HASH;
  if (headEventHash !== expectedHeadHash) {
    failures.push({
      sequence: events[events.length - 1]?.sequence ?? events.length,
      reason: `Head hash mismatch: expected ${expectedHeadHash}, got ${headEventHash}`,
    });
  }

  return {
    valid: failures.length === 0,
    checkedCount: events.length,
    headEventHash,
    genesisHash: GENESIS_HASH,
    failures,
  };
}
