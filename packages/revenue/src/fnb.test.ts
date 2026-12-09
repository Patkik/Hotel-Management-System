import { describe, expect, it } from 'vitest';
import { classifyMenuEngineering, computeRevPash } from './fnb';

describe('computeRevPash', () => {
  it('computes deterministic RevPASH, average check, and seat-hour utilization', () => {
    // ₱18,000.00 revenue across 30 seats open 6 hours (180 seat-hours), 45 covers
    const res = computeRevPash({
      fnbRevenueCentavos: 1_800_000,
      totalSeats: 30,
      operatingHours: 6,
      coversServed: 45,
    });

    expect(res).toEqual({
      availableSeatHours: 180,
      revPashCentavos: 10_000, // ₱100.00 / seat-hour
      averageCheckCentavos: 40_000, // ₱400.00 / cover
      seatUtilizationBps: 2500, // 25.00%
    });
  });

  it('returns zeros cleanly without NaN when seat-hours or covers are zero', () => {
    expect(
      computeRevPash({
        fnbRevenueCentavos: 0,
        totalSeats: 0,
        operatingHours: 8,
        coversServed: 0,
      }),
    ).toEqual({
      availableSeatHours: 0,
      revPashCentavos: 0,
      averageCheckCentavos: 0,
      seatUtilizationBps: 0,
    });
  });

  it('throws RangeError for negative or non-integer inputs', () => {
    expect(() =>
      computeRevPash({
        fnbRevenueCentavos: -100,
        totalSeats: 20,
        operatingHours: 6,
        coversServed: 10,
      }),
    ).toThrow(RangeError);

    expect(() =>
      computeRevPash({
        fnbRevenueCentavos: 100_000,
        totalSeats: 20.5,
        operatingHours: 6,
        coversServed: 10,
      }),
    ).toThrow(RangeError);
  });
});

describe('classifyMenuEngineering', () => {
  it('classifies menu items into star, plowhorse, puzzle, and dog using Kasavana-Smith 70% rule', () => {
    // 4 items -> popularity threshold = round((10000 / 4) * 0.7) = 1750 bps (17.5%)
    // Item A (Star): high CM (₱250), high qty (40 -> 40%)
    // Item B (Plowhorse): low CM (₱100), high qty (35 -> 35%)
    // Item C (Puzzle): high CM (₱350), low qty (15 -> 15%)
    // Item D (Dog): low CM (₱80), low qty (10 -> 10%)
    // Total sold = 100; total CM = 40*25000 + 35*10000 + 15*35000 + 10*8000 = 1_000_000 + 350_000 + 525_000 + 80_000 = 1_955_000
    // Avg CM = 19_550 centavos (₱195.50)
    const result = classifyMenuEngineering([
      { id: 'item_a', name: 'Beef Tapsilog', priceCentavos: 38_000, foodCostCentavos: 13_000, unitsSold: 40 },
      { id: 'item_b', name: 'Barako Coffee', priceCentavos: 15_000, foodCostCentavos: 5_000, unitsSold: 35 },
      { id: 'item_c', name: 'Kare-Kare Heritage', priceCentavos: 65_000, foodCostCentavos: 30_000, unitsSold: 15 },
      { id: 'item_d', name: 'House Toast', priceCentavos: 12_000, foodCostCentavos: 4_000, unitsSold: 10 },
    ]);

    expect(result.totalUnitsSold).toBe(100);
    expect(result.totalRevenueCentavos).toBe(40 * 38_000 + 35 * 15_000 + 15 * 65_000 + 10 * 12_000);
    expect(result.totalFoodCostCentavos).toBe(40 * 13_000 + 35 * 5_000 + 15 * 30_000 + 10 * 4_000);
    expect(result.averageContributionMarginCentavos).toBe(19_550);
    expect(result.popularityThresholdBps).toBe(1750);

    const byId = new Map(result.items.map((item) => [item.id, item]));
    expect(byId.get('item_a')?.quadrant).toBe('star');
    expect(byId.get('item_b')?.quadrant).toBe('plowhorse');
    expect(byId.get('item_c')?.quadrant).toBe('puzzle');
    expect(byId.get('item_d')?.quadrant).toBe('dog');
    expect(byId.get('item_a')?.unitContributionMarginCentavos).toBe(25_000);
  });

  it('handles empty menu or zero total units sold deterministically', () => {
    expect(classifyMenuEngineering([])).toEqual({
      totalUnitsSold: 0,
      totalRevenueCentavos: 0,
      totalFoodCostCentavos: 0,
      totalContributionMarginCentavos: 0,
      averageContributionMarginCentavos: 0,
      popularityThresholdBps: 0,
      items: [],
    });

    const zeroSales = classifyMenuEngineering([
      { id: 'm1', name: 'Ensaymada', priceCentavos: 18_000, foodCostCentavos: 6_000, unitsSold: 0 },
    ]);
    expect(zeroSales.totalUnitsSold).toBe(0);
    expect(zeroSales.items[0]?.quadrant).toBe('dog');
  });

  it('rejects foodCostCentavos > priceCentavos or negative integers', () => {
    expect(() =>
      classifyMenuEngineering([
        { id: 'bad', name: 'Loss Leader', priceCentavos: 10_000, foodCostCentavos: 12_000, unitsSold: 5 },
      ]),
    ).toThrow(RangeError);
  });
});
