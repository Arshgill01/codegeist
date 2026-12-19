import { createHash } from 'node:crypto';
import { canonicalJson } from './pureHash';

export { canonicalJson };

export const GENESIS_HASH = '0'.repeat(64);
export const SAFE_ID_REGEX = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
export const CANONICAL_DECIMAL_REGEX = /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/;

export function isValidId(value: unknown): value is string {
  return typeof value === 'string' && SAFE_ID_REGEX.test(value);
}

export function sha256Hex(input: string): string {
  return createHash('sha256').update(input, 'utf8').digest('hex');
}

export function hashCanonical(value: unknown): string {
  return sha256Hex(canonicalJson(value));
}

export interface ParsedDecimal {
  raw: string;
  negative: boolean;
  integerPart: string;
  fractionalPart: string;
  isExactZero: boolean;
  numericValue: number;
}

/**
 * Validates and parses a canonical decimal string (e.g. "0.0", "185.0", "0.00").
 * Rejects scientific notation, whitespace-padded strings, and precision overflow.
 */
export function parseCanonicalDecimal(raw: string, maxPrecision?: number): ParsedDecimal | null {
  if (typeof raw !== 'string' || !CANONICAL_DECIMAL_REGEX.test(raw)) {
    return null;
  }
  const negative = raw.startsWith('-');
  const unsigned = negative ? raw.slice(1) : raw;
  const [integerPart, fractionalPart = ''] = unsigned.split('.');
  if (maxPrecision !== undefined && fractionalPart.length > maxPrecision) {
    return null;
  }
  const allZeroDigits = /^0+$/.test(integerPart) && (fractionalPart === '' || /^0+$/.test(fractionalPart));
  const numericValue = Number(raw);
  if (!Number.isFinite(numericValue)) {
    return null;
  }
  return {
    raw,
    negative: negative && !allZeroDigits,
    integerPart,
    fractionalPart,
    isExactZero: allZeroDigits,
    numericValue: allZeroDigits ? 0 : numericValue,
  };
}

export function isExactZeroDecimal(raw: string, maxPrecision?: number): boolean {
  const parsed = parseCanonicalDecimal(raw, maxPrecision);
  return parsed !== null && parsed.isExactZero;
}
