import { describe, expect, it } from 'vitest';
import { subramanianDpBookingPolicy, subramanianOverbookingLimit } from './subramanian';

describe('Subramanian 1999 Deterministic Overbooking & DP', () => {
  describe('subramanianOverbookingLimit', () => {
    it('defaults optIn to false and returns capacity (overbookingBuffer = 0)', () => {
      expect(
        subramanianOverbookingLimit({
          capacity: 14,
          showProbability: 0.85,
          maxDeniedRisk: 0.05,
        }),
      ).toBe(14);
      expect(
        subramanianOverbookingLimit({
          capacity: 14,
          showProbability: 0.85,
          maxDeniedRisk: 0.05,
          optIn: false,
        }),
      ).toBe(14);
    });

    it('returns capacity when showProbability is 1 even if opted in', () => {
      expect(
        subramanianOverbookingLimit({
          capacity: 14,
          showProbability: 1,
          maxDeniedRisk: 0.05,
          optIn: true,
        }),
      ).toBe(14);
    });

    it('computes exact Binomial tail limit capped at 2 * capacity when opted in', () => {
      // With capacity=10, showProbability=0.8, maxDeniedRisk=0.05:
      // B=11: P(X=11) = 0.8^11 = 0.0859 > 0.05 -> so limit is 10
      expect(
        subramanianOverbookingLimit({
          capacity: 10,
          showProbability: 0.8,
          maxDeniedRisk: 0.05,
          optIn: true,
        }),
      ).toBe(10);

      // With maxDeniedRisk=0.10: B=11 has P(X>10)=0.0859 <= 0.10, B=12 has P(X>10)=0.2749 > 0.10 -> 11
      expect(
        subramanianOverbookingLimit({
          capacity: 10,
          showProbability: 0.8,
          maxDeniedRisk: 0.1,
          optIn: true,
        }),
      ).toBe(11);

      // Capped at 2 * capacity when showProbability is very low
      expect(
        subramanianOverbookingLimit({
          capacity: 5,
          showProbability: 0.1,
          maxDeniedRisk: 0.05,
          optIn: true,
        }),
      ).toBe(10);
    });

    it('validates input bounds', () => {
      expect(() =>
        subramanianOverbookingLimit({
          capacity: -1,
          showProbability: 0.9,
          maxDeniedRisk: 0.05,
          optIn: true,
        }),
      ).toThrow(RangeError);
      expect(() =>
        subramanianOverbookingLimit({
          capacity: 10,
          showProbability: 1.1,
          maxDeniedRisk: 0.05,
          optIn: true,
        }),
      ).toThrow(RangeError);
    });
  });

  describe('subramanianDpBookingPolicy', () => {
    it('validates sum(arrivalProb) <= 1', () => {
      expect(() =>
        subramanianDpBookingPolicy({
          capacity: 4,
          horizonPeriods: 5,
          showProbability: 1,
          classes: [
            { id: 'high', fareCentavos: 500_000, arrivalProb: 0.6, cancelProb: 0 },
            { id: 'low', fareCentavos: 250_000, arrivalProb: 0.5, cancelProb: 0 },
          ],
        }),
      ).toThrow(RangeError);
    });

    it('computes integer centavo DP value table and monotonic open/close thresholds', () => {
      const policy = subramanianDpBookingPolicy({
        capacity: 2,
        horizonPeriods: 6,
        showProbability: 1,
        classes: [
          { id: 'high', fareCentavos: 600_000, arrivalProb: 0.4, cancelProb: 0 },
          { id: 'low', fareCentavos: 200_000, arrivalProb: 0.5, cancelProb: 0 },
        ],
      });

      expect(policy.valueTableCentavos).toHaveLength(7);
      expect(policy.valueTableCentavos[0]).toHaveLength(3);
      for (const row of policy.valueTableCentavos) {
        for (const val of row) {
          expect(Number.isSafeInteger(val)).toBe(true);
          expect(val).toBeGreaterThanOrEqual(0);
        }
      }
      // At terminal period, future value is 0
      expect(policy.valueTableCentavos[6]).toEqual([0, 0, 0]);
      // When full, class is always closed
      expect(policy.isClassOpen(0, 2, 'high')).toBe(false);
      // High fare class is open whenever capacity remains
      expect(policy.isClassOpen(0, 0, 'high')).toBe(true);
      expect(policy.isClassOpen(0, 1, 'high')).toBe(true);
      // At final period before terminal, threshold is 0 so low fare is open
      expect(policy.isClassOpen(5, 1, 'low')).toBe(true);
      // Early in horizon with only 1 room left (booked=1), high arrival prob closes low fare
      expect(policy.isClassOpen(0, 1, 'low')).toBe(false);
    });

    it('aligns acceptThresholdsCentavos and isClassOpen with the DP Bellman acceptance boundary', () => {
      // At t=1, b=1: vHold=vUseOne=0 -> oppCost=0 -> v[1][1] = 0.3004*1000 + 0.5*600 = 600.4
      // At t=0, b=1: oppCost = 600.4; c2 (600) < 600.4 is rejected in the Bellman step,
      // so acceptThresholdsCentavos[0][1] must be 601 (ceil) and isClassOpen(0, 1, 'c2') must be false.
      const policy = subramanianDpBookingPolicy({
        capacity: 2,
        horizonPeriods: 2,
        showProbability: 1,
        classes: [
          { id: 'c1', fareCentavos: 1000, arrivalProb: 0.3004, cancelProb: 0 },
          { id: 'c2', fareCentavos: 600, arrivalProb: 0.5, cancelProb: 0 },
        ],
      });
      expect(policy.acceptThresholdsCentavos[0]![1]).toBe(601);
      expect(policy.isClassOpen(0, 1, 'c2')).toBe(false);
    });
  });
});
