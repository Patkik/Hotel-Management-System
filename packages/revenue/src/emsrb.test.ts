import { describe, expect, it } from 'vitest';
import { emsrbBookingLimits, emsrbProtectionLevels, normalInv, type FareClass } from './emsrb';

describe('Belobaba 1989 EMSR-b', () => {
  describe('normalInv', () => {
    it('computes standard normal quantiles accurately via Acklam approximation', () => {
      expect(normalInv(0.5, 0, 1)).toBeCloseTo(0, 8);
      expect(normalInv(0.841344746, 0, 1)).toBeCloseTo(1, 6);
      expect(normalInv(0.158655254, 0, 1)).toBeCloseTo(-1, 6);
      expect(normalInv(0.975, 10, 2)).toBeCloseTo(13.919928, 5);
    });

    it('throws RangeError for invalid probability or non-positive standard deviation', () => {
      expect(() => normalInv(0, 0, 1)).toThrow(RangeError);
      expect(() => normalInv(1, 0, 1)).toThrow(RangeError);
      expect(() => normalInv(-0.1, 0, 1)).toThrow(RangeError);
      expect(() => normalInv(1.1, 0, 1)).toThrow(RangeError);
      expect(() => normalInv(0.5, 0, 0)).toThrow(RangeError);
      expect(() => normalInv(0.5, 0, -2)).toThrow(RangeError);
      expect(() => normalInv(Number.NaN, 0, 1)).toThrow(RangeError);
    });
  });

  describe('emsrbProtectionLevels & emsrbBookingLimits', () => {
    it('computes Belobaba 1989 nested protection levels and booking limits', () => {
      const classes: FareClass[] = [
        { id: 'c3', name: 'Promo', fareCentavos: 250_000, meanDemand: 10, sdDemand: 3 },
        { id: 'c1', name: 'Suite Rack', fareCentavos: 600_000, meanDemand: 4, sdDemand: 2 },
        { id: 'c2', name: 'Standard', fareCentavos: 400_000, meanDemand: 6, sdDemand: 2.5 },
      ];

      const protections = emsrbProtectionLevels(classes);
      expect(protections).toHaveLength(2);
      // Level 0 protects c1 against c2: p = 1 - 400000/600000 = 1/3 -> 4 + 2 * Phi^-1(1/3)
      const expectedY0 = Math.max(0, normalInv(1 - 400_000 / 600_000, 4, 2));
      expect(protections[0]).toBeCloseTo(expectedY0, 6);

      // Level 1 protects c1+c2 against c3: mu=10, sd=sqrt(4+6.25)=sqrt(10.25), avgFare=(600000*4+400000*6)/10=480000
      const avgFare1 = (600_000 * 4 + 400_000 * 6) / 10;
      const expectedY1 = Math.max(
        0,
        normalInv(1 - 250_000 / avgFare1, 10, Math.sqrt(4 + 6.25)),
      );
      expect(protections[1]).toBeCloseTo(expectedY1, 6);

      const limits = emsrbBookingLimits(14, protections);
      expect(limits).toEqual([
        14,
        Math.max(0, 14 - Math.round(expectedY0)),
        Math.max(0, 14 - Math.round(expectedY1)),
      ]);
    });

    it('breaks equal-fare ties deterministically by id ascending', () => {
      const a: FareClass[] = [
        { id: 'b', name: 'B', fareCentavos: 300_000, meanDemand: 5, sdDemand: 1 },
        { id: 'a', name: 'A', fareCentavos: 300_000, meanDemand: 2, sdDemand: 1 },
        { id: 'c', name: 'C', fareCentavos: 150_000, meanDemand: 4, sdDemand: 1 },
      ];
      const b: FareClass[] = [a[1]!, a[0]!, a[2]!];
      expect(emsrbProtectionLevels(a)).toEqual(emsrbProtectionLevels(b));
    });

    it('returns empty protections for 0 or 1 fare classes', () => {
      expect(emsrbProtectionLevels([])).toEqual([]);
      expect(
        emsrbProtectionLevels([
          { id: 'only', name: 'Only', fareCentavos: 350_000, meanDemand: 5, sdDemand: 2 },
        ]),
      ).toEqual([]);
      expect(emsrbBookingLimits(10, [])).toEqual([10]);
    });
  });
});
