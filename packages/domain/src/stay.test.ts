import { describe, expect, it } from 'vitest';
import { addDays, dateRangesOverlap, nightsOf } from './stay';

describe('UTC stay date arithmetic', () => {
  it('nightsOf generates exclusive [checkIn, checkOut) UTC date keys', () => {
    expect(nightsOf('2026-12-07', '2026-12-10')).toEqual([
      '2026-12-07',
      '2026-12-08',
      '2026-12-09',
    ]);
  });

  it('handles DST transition dates and leap years in UTC without shifting nights', () => {
    expect(nightsOf('2024-02-28', '2024-03-01')).toEqual(['2024-02-28', '2024-02-29']);
    expect(nightsOf('2026-03-07', '2026-03-09')).toEqual(['2026-03-07', '2026-03-08']);
  });

  it('rejects invalid dates, checkOut <= checkIn, and stays > 30 nights', () => {
    expect(() => nightsOf('2026-12-10', '2026-12-10')).toThrow(RangeError);
    expect(() => nightsOf('2026-12-11', '2026-12-10')).toThrow(RangeError);
    expect(() => nightsOf('2026-02-30', '2026-03-01')).toThrow(RangeError);
    expect(() => nightsOf('2026-12-01', '2027-01-01')).toThrow(RangeError); // 31 nights
    expect(nightsOf('2026-12-01', '2026-12-31')).toHaveLength(30); // max 30 nights
  });

  it('addDays shifts UTC calendar dates cleanly', () => {
    expect(addDays('2026-12-30', 3)).toBe('2027-01-02');
    expect(addDays('2026-01-01', -1)).toBe('2025-12-31');
  });

  it('dateRangesOverlap uses half-open [start, end) semantics', () => {
    expect(dateRangesOverlap('2026-12-07', '2026-12-10', '2026-12-10', '2026-12-12')).toBe(false);
    expect(dateRangesOverlap('2026-12-07', '2026-12-10', '2026-12-09', '2026-12-12')).toBe(true);
  });
});
