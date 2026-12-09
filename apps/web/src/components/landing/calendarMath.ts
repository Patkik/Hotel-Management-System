import {
  formatUtcDateKey,
  MAX_STAY_NIGHTS,
  nightsOf,
  parseUtcDateKey,
} from '@hms/domain';

export interface YearMonth {
  year: number;
  month: number; // 0-11
}

export const WEEKDAY_LABELS = [
  { short: 'Su', full: 'Sunday' },
  { short: 'Mo', full: 'Monday' },
  { short: 'Tu', full: 'Tuesday' },
  { short: 'We', full: 'Wednesday' },
  { short: 'Th', full: 'Thursday' },
  { short: 'Fr', full: 'Friday' },
  { short: 'Sa', full: 'Saturday' },
] as const;

const SHORT_DATE_FMT = new Intl.DateTimeFormat('en-US', {
  timeZone: 'UTC',
  month: 'short',
  day: 'numeric',
  year: 'numeric',
});

const MONTH_TITLE_FMT = new Intl.DateTimeFormat('en-US', {
  timeZone: 'UTC',
  month: 'long',
  year: 'numeric',
});

const ACCESSIBLE_DATE_FMT = new Intl.DateTimeFormat('en-US', {
  timeZone: 'UTC',
  weekday: 'long',
  month: 'long',
  day: 'numeric',
  year: 'numeric',
});

export function getYearMonth(dateKey: string): YearMonth {
  const ms = parseUtcDateKey(dateKey);
  const d = new Date(ms);
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() };
}

export function addMonths(ym: YearMonth, delta: number): YearMonth {
  const total = ym.year * 12 + ym.month + delta;
  const year = Math.floor(total / 12);
  const month = ((total % 12) + 12) % 12;
  return { year, month };
}

export function compareYearMonth(a: YearMonth, b: YearMonth): number {
  if (a.year !== b.year) return a.year - b.year;
  return a.month - b.month;
}

export function formatMonthTitle(ym: YearMonth): string {
  return MONTH_TITLE_FMT.format(new Date(Date.UTC(ym.year, ym.month, 1)));
}

export function formatShortStayDate(dateKey: string): string {
  try {
    return SHORT_DATE_FMT.format(new Date(parseUtcDateKey(dateKey)));
  } catch {
    return dateKey;
  }
}

export function formatFullAccessibleDate(dateKey: string): string {
  try {
    return ACCESSIBLE_DATE_FMT.format(new Date(parseUtcDateKey(dateKey)));
  } catch {
    return dateKey;
  }
}

/**
 * Returns a padded Sun..Sat array of UTC YYYY-MM-DD keys (or null for leading/trailing blanks).
 */
export function buildMonthCells(ym: YearMonth): Array<string | null> {
  const firstDayOfWeek = new Date(Date.UTC(ym.year, ym.month, 1)).getUTCDay();
  const daysInMonth = new Date(Date.UTC(ym.year, ym.month + 1, 0)).getUTCDate();
  const cells: Array<string | null> = [];

  for (let i = 0; i < firstDayOfWeek; i++) {
    cells.push(null);
  }
  for (let day = 1; day <= daysInMonth; day++) {
    cells.push(formatUtcDateKey(Date.UTC(ym.year, ym.month, day)));
  }
  while (cells.length % 7 !== 0) {
    cells.push(null);
  }
  return cells;
}

export function diffNightsSafe(startKey: string | null, endKey: string | null): number | null {
  if (!startKey || !endKey || endKey <= startKey) return null;
  try {
    return nightsOf(startKey, endKey).length;
  } catch {
    return null;
  }
}

export function isCandidateWithinMaxStay(startKey: string, candidateKey: string): boolean {
  if (candidateKey <= startKey) return true;
  try {
    const startMs = parseUtcDateKey(startKey);
    const candMs = parseUtcDateKey(candidateKey);
    const diffDays = Math.round((candMs - startMs) / 86_400_000);
    return diffDays <= MAX_STAY_NIGHTS;
  } catch {
    return false;
  }
}
