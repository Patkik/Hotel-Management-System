import { describe, expect, it } from 'vitest';
import { computeRevenueKpis, computeTotalRevenueKpis } from './analytics';

describe('computeRevenueKpis', () => {
  it('computes integer occupancyBps, adrCentavos, and revparCentavos', () => {
    expect(
      computeRevenueKpis({
        totalRevenueCentavos: 1_050_000,
        soldNights: 3,
        physicalRoomNights: 4,
      }),
    ).toEqual({
      occupancyBps: 7500,
      adrCentavos: 350_000,
      revparCentavos: 262_500,
    });
  });

  it('rounds fractional basis points and centavos deterministically', () => {
    const result = computeRevenueKpis({
      totalRevenueCentavos: 1_000_000,
      soldNights: 3,
      physicalRoomNights: 7,
    });
    expect(result).toEqual({
      occupancyBps: 4286,
      adrCentavos: 333_333,
      revparCentavos: 142_857,
    });
    expect(Number.isSafeInteger(result.occupancyBps)).toBe(true);
    expect(Number.isSafeInteger(result.adrCentavos)).toBe(true);
    expect(Number.isSafeInteger(result.revparCentavos)).toBe(true);
  });

  it('returns zero safely when soldNights or physicalRoomNights is zero', () => {
    expect(
      computeRevenueKpis({
        totalRevenueCentavos: 0,
        soldNights: 0,
        physicalRoomNights: 10,
      }),
    ).toEqual({
      occupancyBps: 0,
      adrCentavos: 0,
      revparCentavos: 0,
    });

    expect(
      computeRevenueKpis({
        totalRevenueCentavos: 500_000,
        soldNights: 2,
        physicalRoomNights: 0,
      }),
    ).toEqual({
      occupancyBps: 0,
      adrCentavos: 250_000,
      revparCentavos: 0,
    });
  });

  it('throws RangeError for negative or non-safe-integer inputs', () => {
    expect(() =>
      computeRevenueKpis({
        totalRevenueCentavos: -1,
        soldNights: 1,
        physicalRoomNights: 1,
      }),
    ).toThrow(RangeError);

    expect(() =>
      computeRevenueKpis({
        totalRevenueCentavos: 100_000,
        soldNights: -1,
        physicalRoomNights: 1,
      }),
    ).toThrow(RangeError);

    expect(() =>
      computeRevenueKpis({
        totalRevenueCentavos: 100_000,
        soldNights: 1,
        physicalRoomNights: 1.5,
      }),
    ).toThrow(RangeError);
  });
});

describe('computeTotalRevenueKpis', () => {
  it('computes room RevPAR, ancillary TRevPAR, and net GOPPAR deterministically', () => {
    const res = computeTotalRevenueKpis({
      roomRevenueCentavos: 1_000_000,
      extrasRevenueCentavos: 200_000,
      fnbRevenueCentavos: 300_000,
      operatingExpensesCentavos: 500_000,
      soldNights: 4,
      physicalRoomNights: 5,
    });

    expect(res).toEqual({
      occupancyBps: 8000,
      adrCentavos: 250_000,
      revparCentavos: 200_000,
      totalRevenueCentavos: 1_500_000,
      trevparCentavos: 300_000,
      grossOperatingProfitCentavos: 1_000_000,
      gopparCentavos: 200_000,
    });
  });

  it('supports negative GOPPAR safely when operating expenses exceed revenue and zero-guards empty room nights', () => {
    const loss = computeTotalRevenueKpis({
      roomRevenueCentavos: 200_000,
      extrasRevenueCentavos: 0,
      fnbRevenueCentavos: 100_000,
      operatingExpensesCentavos: 500_000,
      soldNights: 1,
      physicalRoomNights: 4,
    });
    expect(loss.grossOperatingProfitCentavos).toBe(-200_000);
    expect(loss.gopparCentavos).toBe(-50_000);

    const empty = computeTotalRevenueKpis({
      roomRevenueCentavos: 0,
      extrasRevenueCentavos: 0,
      fnbRevenueCentavos: 0,
      operatingExpensesCentavos: 0,
      soldNights: 0,
      physicalRoomNights: 0,
    });
    expect(empty.trevparCentavos).toBe(0);
    expect(empty.gopparCentavos).toBe(0);
  });
});
