import type {
  AuditEventBody,
  AuditEventRecord,
  LedgerVerificationResult,
} from '../domain/zeroenergy/types';

export function computeAuditEventHash(_body: AuditEventBody): string {
  throw new Error('Not implemented: Wave 1B');
}

export function verifyAuditChain(
  _events: AuditEventRecord[],
  _expectedHeadHash: string,
): LedgerVerificationResult {
  throw new Error('Not implemented: Wave 1B');
}
