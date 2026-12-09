import { describe, expect, it } from 'vitest';
import {
  applyPromoCodeCentavos,
  computeNetChannelRevpar,
  evaluateGroupDisplacement,
} from './groupAndChannel';

describe('evaluateGroupDisplacement', () => {
  it('recommends accepting a group block when net contribution exceeds displaced transient revenue', () => {
    // 10 group rooms * 2 nights = 20 room-nights @ ₱3,000 + ₱25,000 banquet ancillary - ₱500 variable cost/rn
    // Displaced transient: 6 room-nights @ ₱4,000 - ₱500 variable cost/rn = 6 * 3,500 = ₱21,000
    // Group contribution: 20 * 2,500 + 25,000 = ₱75,000 -> netGain = +₱54,000
    const res = evaluateGroupDisplacement({
      groupRoomNights: 20,
      groupRateCentavos: 300_000,
      groupAncillaryProfitCentavos: 2_500_000,
      variableRoomCostCentavos: 50_000,
      displacedTransientRoomNights: 6,
      transientAdrCentavos: 400_000,
      transientAncillaryProfitPerNightCentavos: 0,
    });

    expect(res.groupContributionCentavos).toBe(7_500_000);
    expect(res.displacedTransientContributionCentavos).toBe(2_100_000);
    expect(res.netGainCentavos).toBe(5_400_000);
    expect(res.recommendedAccept).toBe(true);
    expect(res.minAcceptableGroupRateCentavos).toBe(30_000); // max(0, ceil((2.1M - 2.5M)/20) + 50k) -> wait: 50k + (-20k) = 30k
  });

  it('recommends rejecting an underpriced group block during peak transient displacement', () => {
    const res = evaluateGroupDisplacement({
      groupRoomNights: 10,
      groupRateCentavos: 220_000,
      groupAncillaryProfitCentavos: 0,
      variableRoomCostCentavos: 50_000,
      displacedTransientRoomNights: 10,
      transientAdrCentavos: 420_000,
      transientAncillaryProfitPerNightCentavos: 30_000,
    });

    expect(res.recommendedAccept).toBe(false);
    expect(res.netGainCentavos).toBeLessThan(0);
    expect(res.minAcceptableGroupRateCentavos).toBe(450_000);
  });
});

describe('computeNetChannelRevpar', () => {
  it('computes OTA commission deduction and net RevPAR accurately in centavos', () => {
    // 18% Booking.com commission (1800 bps) on ₱100,000 gross across 25 room nights
    const res = computeNetChannelRevpar({
      grossRevenueCentavos: 10_000_000,
      commissionBps: 1800,
      physicalRoomNights: 25,
    });

    expect(res).toEqual({
      grossRevenueCentavos: 10_000_000,
      commissionCentavos: 1_800_000,
      netRevenueCentavos: 8_200_000,
      netRevparCentavos: 328_000,
      effectiveNetYieldBps: 8200,
    });
  });

  it('guards zero physicalRoomNights and invalid commission bps > 10000', () => {
    expect(
      computeNetChannelRevpar({
        grossRevenueCentavos: 500_000,
        commissionBps: 0,
        physicalRoomNights: 0,
      }).netRevparCentavos,
    ).toBe(0);

    expect(() =>
      computeNetChannelRevpar({
        grossRevenueCentavos: 500_000,
        commissionBps: 10_001,
        physicalRoomNights: 5,
      }),
    ).toThrow(RangeError);
  });
});

describe('applyPromoCodeCentavos', () => {
  it('applies basis-point discount with optional cap cleanly in integer centavos', () => {
    // 15% off ₱5,600.00 = ₱840.00 off -> ₱4,760.00
    expect(applyPromoCodeCentavos(560_000, 1500)).toEqual({
      discountCentavos: 84_000,
      discountedTotalCentavos: 476_000,
    });

    // Capped at ₱500.00 max discount
    expect(applyPromoCodeCentavos(560_000, 1500, 50_000)).toEqual({
      discountCentavos: 50_000,
      discountedTotalCentavos: 510_000,
    });
  });
});
