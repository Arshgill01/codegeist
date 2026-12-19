import type {TopologyNode,Topology} from '../../../../src/domain/zeroenergy/types';

/**
 * Pure browser-safe cryptographic canonicalization, Web Crypto SHA-256 hashing,
 * and decimal/clock formatting helpers extracted from mockData.ts so production
 * Custom UI bundles never need to statically import mockData.ts (~100 KB win).
 */

export const GENESIS_HASH = '0'.repeat(64);
const CANONICAL_DECIMAL_RE = /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/;

/**
 * Deterministic canonical JSON serializer matching backend `canonical.ts`.
 * Recursively sorts object keys and omits `undefined` object properties.
 */
export function canonicalJsonBrowser(value: unknown): string {
  if (value === null) return 'null';
  const t = typeof value;
  if (t === 'boolean') return value ? 'true' : 'false';
  if (t === 'number') {
    if (!Number.isFinite(value)) {
      throw new Error('Non-finite number in canonical JSON');
    }
    return Object.is(value, -0) ? '0' : String(value);
  }
  if (t === 'string') return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map((item) => (item === undefined ? 'null' : canonicalJsonBrowser(item))).join(',')}]`;
  }
  if (t === 'object') {
    const obj = value as Record<string, unknown>;
    const keys = Object.keys(obj)
      .filter((k) => obj[k] !== undefined)
      .sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJsonBrowser(obj[k])}`).join(',')}}`;
  }
  throw new Error(`Unsupported canonical JSON value: ${t}`);
}

/**
 * Computes lowercase hex SHA-256 via Web Crypto (`crypto.subtle.digest`).
 */
export async function sha256HexBrowser(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * Computes SHA-256 of canonical JSON representation in the browser.
 */
export async function hashCanonicalBrowser(value: unknown): Promise<string> {
  return sha256HexBrowser(canonicalJsonBrowser(value));
}

/**
 * Returns true iff `raw` is a canonical decimal string equal to exact zero
 * (e.g. "0", "0.0", "0.00"). Rejects whitespace, scientific notation, and non-zero digits.
 */
export function isExactZeroReading(raw: string): boolean {
  if (!CANONICAL_DECIMAL_RE.test(raw)) return false;
  const unsigned = raw.startsWith('-') ? raw.slice(1) : raw;
  const [intPart, fracPart = ''] = unsigned.split('.');
  return /^0+$/.test(intPart) && (fracPart === '' || /^0+$/.test(fracPart));
}

export function isValidCanonicalReading(raw: string): boolean {
  return CANONICAL_DECIMAL_RE.test(raw);
}

export function formatShortHash(hash: string, length = 12): string {
  if (!hash) return '—';
  return hash.length <= length ? hash : `${hash.slice(0, length)}…`;
}

export function formatMinutesAsClock(minuteOfDay: number): string {
  const normalized = ((Math.round(minuteOfDay) % 1440) + 1440) % 1440;
  const hh = String(Math.floor(normalized / 60)).padStart(2, '0');
  const mm = String(normalized % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function human(value: string) {
  const words = value.replaceAll('_', ' ').toLowerCase();
  return (words.charAt(0).toUpperCase() + words.slice(1))
    .replace(/\b(ac|dc|dbb|mcp|pdu|cdu|ups|psi|simops|ldl|e3)\b/gi, s => s.toUpperCase())
    .replace(/\b(jira|rovo)\b/gi, s => s[0].toUpperCase() + s.slice(1));
}

export function prose(value: string) {
  return value.replace(/\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\b/g, human)
    .replace(/\b\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z\b/g, utc);
}

export function plural(n: number, noun: string, many = noun + 's') {
  return `${n} ${n === 1 ? noun : many}`;
}

export function utc(value?: string | number | null) {
  if (value == null) return 'Not supplied';
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString().slice(0, 19).replace('T', ' ') + ' UTC' : 'Unavailable';
}

export function units(text: string) {
  return text.replace(/(\d)\s*(kV|V|PSI|kPa|bar|A|kW|MW|Hz)\b/g, '$1\u00A0$2');
}

export function feedStatus(count: number) {
  return plural(count,'feed') + (count === 0 ? ' · Blackout' : count === 1 ? ' · Degraded' : ' · Full');
}

export function equipmentHeading(n:TopologyNode) {
 let label=n.label.trim();
 if(label.slice(0,n.id.length).toLowerCase()===n.id.toLowerCase() && !/\w/.test(label.charAt(n.id.length)))
   label=label.slice(n.id.length).replace(/^[\s:·–—-]+/,'');
 if(label.toLowerCase().endsWith(' '+n.id.toLowerCase()))label=label.slice(0,-n.id.length).trim();
 return label && label.toLowerCase()!==n.id.toLowerCase()?n.id+' · '+units(label):n.id;
}
export function facility(t:Topology) {
 return ({'hall-4':'Hall 4 — AI Data Center','microgrid-500':'Substation 500','process-200':'Process Unit 200'} as Record<string,string>)[t.id]??t.name;
}
