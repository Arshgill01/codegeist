const DATE_ONLY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

export function parseDateOnly(dateStr: string): { year: number; month: number; day: number } {
  const match = DATE_ONLY_PATTERN.exec(dateStr.trim());
  if (!match) {
    throw new Error(`Invalid YYYY-MM-DD date string: "${dateStr}"`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const utc = new Date(Date.UTC(year, month - 1, day));
  if (
    utc.getUTCFullYear() !== year ||
    utc.getUTCMonth() !== month - 1 ||
    utc.getUTCDate() !== day
  ) {
    throw new Error(`Non-existent calendar date: "${dateStr}"`);
  }
  return { year, month, day };
}

export function formatDateOnlyUtc(date: Date): string {
  const y = String(date.getUTCFullYear()).padStart(4, '0');
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Adds integer calendar days to a YYYY-MM-DD anchor without local timezone drift.
 */
export function computeDueDate(anchorDate: string, offsetDays: number | null): string | null {
  if (offsetDays === null || offsetDays === undefined) {
    return null;
  }
  if (!Number.isInteger(offsetDays)) {
    throw new Error(`dueOffsetDays must be an integer or null, received: ${offsetDays}`);
  }
  const { year, month, day } = parseDateOnly(anchorDate);
  const utc = new Date(Date.UTC(year, month - 1, day + offsetDays));
  return formatDateOnlyUtc(utc);
}

export function isWeekend(dateStr: string): boolean {
  const { year, month, day } = parseDateOnly(dateStr);
  const dow = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return dow === 0 || dow === 6;
}

export function isBeforeDate(dateStr: string, referenceDateStr: string): boolean {
  parseDateOnly(dateStr);
  parseDateOnly(referenceDateStr);
  return dateStr < referenceDateStr;
}

export function todayInTimezone(timezone: string, now: Date = new Date()): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(now);
    const y = parts.find((p) => p.type === 'year')?.value;
    const m = parts.find((p) => p.type === 'month')?.value;
    const d = parts.find((p) => p.type === 'day')?.value;
    if (y && m && d) {
      return `${y}-${m}-${d}`;
    }
  } catch {
    // Fallback to UTC if an invalid IANA timezone was supplied.
  }
  return formatDateOnlyUtc(now);
}
