import { createHash } from 'node:crypto';
import { canonicalJson } from './pureHash';

export { canonicalJson };

export const GENESIS_HASH = '0'.repeat(64);
export * from './validation';

export function sha256Hex(input: string): string {
  return createHash('sha256').update(input, 'utf8').digest('hex');
}

export function hashCanonical(value: unknown): string {
  return sha256Hex(canonicalJson(value));
}
