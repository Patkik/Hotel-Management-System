import { describe, expect, it } from 'vitest';
import { evaluateMultiNightBidPrice } from './bidPrice';

describe('evaluateMultiNightBidPrice', () => {
  it('accepts a stay when stayTotalCentavos meets or exceeds totalBidPriceCentavos and MLOS', () => {
    const exact = evaluateMultiNightBidPrice({
      nightlyThresholdsCentavos: [250_000, 300_000, 250_000],
      stayTotalCentavos: 800_000,
    });
    expect(exact).toEqual({
      accepted: true,
      totalBidPriceCentavos: 800_000,
      stayTotalCentavos: 800_000,
      marginCentavos: 0,
      meetsMinLengthOfStay: true,
    });

    const positiveMargin = evaluateMultiNightBidPrice({
      nightlyThresholdsCentavos: [250_000, 300_000],
      stayTotalCentavos: 620_000,
      minLengthOfStay: 2,
    });
    expect(positiveMargin).toEqual({
      accepted: true,
      totalBidPriceCentavos: 550_000,
      stayTotalCentavos: 620_000,
      marginCentavos: 70_000,
      meetsMinLengthOfStay: true,
    });
  });

  it('rejects with negative marginCentavos when stayTotalCentavos is below totalBidPriceCentavos', () => {
    const result = evaluateMultiNightBidPrice({
      nightlyThresholdsCentavos: [300_000, 350_000],
      stayTotalCentavos: 580_000,
    });
    expect(result).toEqual({
      accepted: false,
      totalBidPriceCentavos: 650_000,
      stayTotalCentavos: 580_000,
      marginCentavos: -70_000,
      meetsMinLengthOfStay: true,
    });
  });

  it('rejects when stayNights is below minLengthOfStay even if stayTotalCentavos exceeds bid price', () => {
    const result = evaluateMultiNightBidPrice({
      nightlyThresholdsCentavos: [200_000, 200_000],
      stayTotalCentavos: 500_000,
      minLengthOfStay: 3,
    });
    expect(result).toEqual({
      accepted: false,
      totalBidPriceCentavos: 400_000,
      stayTotalCentavos: 500_000,
      marginCentavos: 100_000,
      meetsMinLengthOfStay: false,
    });
  });

  it('uses explicit stayNights when provided for MLOS comparison', () => {
    const accepted = evaluateMultiNightBidPrice({
      nightlyThresholdsCentavos: [400_000],
      stayTotalCentavos: 450_000,
      minLengthOfStay: 2,
      stayNights: 2,
    });
    expect(accepted.meetsMinLengthOfStay).toBe(true);
    expect(accepted.accepted).toBe(true);
  });

  it('validates all inputs and throws RangeError on invalid values', () => {
    expect(() =>
      evaluateMultiNightBidPrice({
        nightlyThresholdsCentavos: [],
        stayTotalCentavos: 100_000,
      }),
    ).toThrow(RangeError);

    expect(() =>
      evaluateMultiNightBidPrice({
        nightlyThresholdsCentavos: [-1, 100_000],
        stayTotalCentavos: 100_000,
      }),
    ).toThrow(RangeError);

    expect(() =>
      evaluateMultiNightBidPrice({
        nightlyThresholdsCentavos: [100_000.5],
        stayTotalCentavos: 100_000,
      }),
    ).toThrow(RangeError);

    expect(() =>
      evaluateMultiNightBidPrice({
        nightlyThresholdsCentavos: [100_000],
        stayTotalCentavos: -10,
      }),
    ).toThrow(RangeError);

    expect(() =>
      evaluateMultiNightBidPrice({
        nightlyThresholdsCentavos: [100_000],
        stayTotalCentavos: 100_000.25,
      }),
    ).toThrow(RangeError);

    expect(() =>
      evaluateMultiNightBidPrice({
        nightlyThresholdsCentavos: [100_000],
        stayTotalCentavos: 100_000,
        minLengthOfStay: 0,
      }),
    ).toThrow(RangeError);

    expect(() =>
      evaluateMultiNightBidPrice({
        nightlyThresholdsCentavos: [100_000],
        stayTotalCentavos: 100_000,
        stayNights: 0,
      }),
    ).toThrow(RangeError);
  });
});
