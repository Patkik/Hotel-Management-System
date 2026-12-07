import { MAX_STAY_NIGHTS } from './constants';

const DATE_KEY_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const MS_PER_DAY = 86_400_000;

export function parseUtcDateKey(dateKey: string): number {
  if (!DATE_KEY_REGEX.test(dateKey)) {
    throw new RangeError(`Invalid YYYY-MM-DD dateKey: ${dateKey}`);
  }
  const [yStr, mStr, dStr] = dateKey.split('-');
  const year = Number(yStr);
  const month = Number(mStr);
  const day = Number(dStr);
  const ms = Date.UTC(year, month - 1, day);
  const check = new Date(ms);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    throw new RangeError(`Non-existent calendar dateKey: ${dateKey}`);
  }
  return ms;
}

export function formatUtcDateKey(utcMs: number): string {
  const d = new Date(utcMs);
  const year = d.getUTCFullYear().toString().padStart(4, '0');
  const month = (d.getUTCMonth() + 1).toString().padStart(2, '0');
  const day = d.getUTCDate().toString().padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function addDays(dateKey: string, days: number): string {
  if (!Number.isSafeInteger(days)) {
    throw new RangeError(`days must be a safe integer (got ${days})`);
  }
  const startMs = parseUtcDateKey(dateKey);
  return formatUtcDateKey(startMs + days * MS_PER_DAY);
}

/**
 * Computes exclusive [checkIn, checkOut) night date keys using UTC calendar arithmetic.
 * Requires checkOut > checkIn and 1 <= nights <= 30.
 */
export function nightsOf(checkIn: string, checkOut: string): string[] {
  const startMs = parseUtcDateKey(checkIn);
  const endMs = parseUtcDateKey(checkOut);
  const diffDays = Math.round((endMs - startMs) / MS_PER_DAY);

  if (diffDays < 1) {
    throw new RangeError(`checkOut (${checkOut}) must be strictly after checkIn (${checkIn})`);
  }
  if (diffDays > MAX_STAY_NIGHTS) {
    throw new RangeError(`Stay duration (${diffDays}) exceeds maximum of ${MAX_STAY_NIGHTS} nights`);
  }

  const result: string[] = [];
  for (let i = 0; i < diffDays; i++) {
    result.push(formatUtcDateKey(startMs + i * MS_PER_DAY));
  }
  return result;
}

/**
 * Half-open interval overlap check: [aStart, aEnd) overlaps [bStart, bEnd).
 */
export function dateRangesOverlap(
  aStart: string,
  aEnd: string,
  bStart: string,
  bEnd: string,
): boolean {
  parseUtcDateKey(aStart);
  parseUtcDateKey(aEnd);
  parseUtcDateKey(bStart);
  parseUtcDateKey(bEnd);
  return aStart < bEnd && bStart < aEnd;
}
