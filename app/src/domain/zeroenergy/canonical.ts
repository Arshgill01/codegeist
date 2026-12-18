import { createHash } from 'node:crypto';

export const GENESIS_HASH = '0'.repeat(64);
export const SAFE_ID_REGEX = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
export const CANONICAL_DECIMAL_REGEX = /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/;

export function isValidId(value: unknown): value is string {
  return typeof value === 'string' && SAFE_ID_REGEX.test(value);
}

/**
 * Deterministic canonical JSON serialization with recursively sorted object keys.
 * Undefined object properties are omitted to match JSON.stringify semantics.
 */
export function canonicalJson(value: unknown): string {
  if (value === null) return 'null';
  const t = typeof value;
  if (t === 'boolean') return value ? 'true' : 'false';
  if (t === 'number') {
    if (!Number.isFinite(value)) {
      throw new Error('Non-finite numbers are not allowed in canonical JSON');
    }
    return Object.is(value, -0) ? '0' : String(value);
  }
  if (t === 'string') return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map((item) => (item === undefined ? 'null' : canonicalJson(item))).join(',')}]`;
  }
  if (t === 'object') {
    const obj = value as Record<string, unknown>;
    const keys = Object.keys(obj)
      .filter((k) => obj[k] !== undefined)
      .sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(',')}}`;
  }
  throw new Error(`Unsupported type in canonical JSON: ${t}`);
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
