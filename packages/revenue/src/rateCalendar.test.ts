import { describe, expect, it } from 'vitest';
import { resolveNightlyRateCentavos, type RateRule } from './rateCalendar';

describe('Seasonal PHP Rate Calendar', () => {
  const baseRateCentavos = 350_000; // ₱3,500.00

  it('returns baseRateCentavos when no rules match', () => {
    expect(
      resolveNightlyRateCentavos({
        baseRateCentavos,
        dateKey: '2026-12-10',
        rules: [],
      }),
    ).toBe(350_000);
  });

  it('filters by inclusive date range and UTC weekday (0=Sun..6=Sat)', () => {
    const rules: RateRule[] = [
      {
        id: 'weekend',
        startDate: '2026-12-01',
        endDate: '2026-12-31',
        daysOfWeek: [5, 6], // Fri, Sat
        multiplierBps: 12000, // 1.2x -> 420,000
        priority: 10,
      },
    ];
    // 2026-12-11 is Friday UTC (day 5)
    expect(
      resolveNightlyRateCentavos({ baseRateCentavos, dateKey: '2026-12-11', rules }),
    ).toBe(420_000);
    // 2026-12-10 is Thursday UTC (day 4)
    expect(
      resolveNightlyRateCentavos({ baseRateCentavos, dateKey: '2026-12-10', rules }),
    ).toBe(350_000);
  });

  it('picks highest priority and breaks ties deterministically by id ascending', () => {
    const rules: RateRule[] = [
      {
        id: 'rule_b',
        startDate: '2026-12-01',
        endDate: '2026-12-31',
        rateCentavos: 500_000,
        priority: 20,
      },
      {
        id: 'rule_a',
        startDate: '2026-12-01',
        endDate: '2026-12-31',
        rateCentavos: 480_000,
        priority: 20,
      },
      {
        id: 'rule_low',
        startDate: '2026-12-01',
        endDate: '2026-12-31',
        rateCentavos: 400_000,
        priority: 5,
      },
    ];
    expect(
      resolveNightlyRateCentavos({ baseRateCentavos, dateKey: '2026-12-25', rules }),
    ).toBe(480_000);
  });

  it('always returns safe integer centavos for multiplierBps', () => {
    const rules: RateRule[] = [
      {
        id: 'odd_mult',
        startDate: '2026-12-01',
        endDate: '2026-12-31',
        multiplierBps: 11255,
        priority: 1,
      },
    ];
    const resolved = resolveNightlyRateCentavos({
      baseRateCentavos: 333_333,
      dateKey: '2026-12-15',
      rules,
    });
    expect(Number.isSafeInteger(resolved)).toBe(true);
    expect(resolved).toBe(Math.round((333_333 * 11255) / 10000));
  });
});
