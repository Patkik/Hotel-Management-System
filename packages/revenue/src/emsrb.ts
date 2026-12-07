/**
 * Belobaba (1989) Expected Marginal Seat Revenue - heuristic b (EMSR-b).
 * @see https://doi.org/10.1287/opre.37.2.183
 */

export interface FareClass {
  id: string;
  name: string;
  fareCentavos: number;
  meanDemand: number;
  sdDemand: number;
}

const ACKLAM_A = [
  -3.969683028665376e1,
  2.209460984245205e2,
  -2.759285104469687e2,
  1.38357751867269e2,
  -3.066479806614716e1,
  2.506628277459239,
] as const;

const ACKLAM_B = [
  -5.447609879822406e1,
  1.615858368580409e2,
  -1.556989798598866e2,
  6.680131188771972e1,
  -1.328068155288572e1,
] as const;

const ACKLAM_C = [
  -7.784894002430293e-3,
  -3.223964580411365e-1,
  -2.400758277161838,
  -2.549732539343734,
  4.374664141464968,
  2.938163982698783,
] as const;

const ACKLAM_D = [
  7.784695709041462e-3,
  3.224671290700398e-1,
  2.445134137142996,
  3.754408661907416,
] as const;

const P_LOW = 0.02425;
const P_HIGH = 1 - P_LOW;

/**
 * Inverse normal CDF (quantile function) using Acklam's rational approximation.
 */
export function normalInv(p: number, mean = 0, sd = 1): number {
  if (!Number.isFinite(p) || p <= 0 || p >= 1) {
    throw new RangeError(`Probability p must be strictly between 0 and 1 (got ${p})`);
  }
  if (!Number.isFinite(mean)) {
    throw new RangeError(`Mean must be finite (got ${mean})`);
  }
  if (!Number.isFinite(sd) || sd <= 0) {
    throw new RangeError(`Standard deviation sd must be positive and finite (got ${sd})`);
  }

  let z: number;
  if (p < P_LOW) {
    const q = Math.sqrt(-2 * Math.log(p));
    z =
      (((((ACKLAM_C[0] * q + ACKLAM_C[1]) * q + ACKLAM_C[2]) * q + ACKLAM_C[3]) * q +
        ACKLAM_C[4]) *
        q +
        ACKLAM_C[5]) /
      ((((ACKLAM_D[0] * q + ACKLAM_D[1]) * q + ACKLAM_D[2]) * q + ACKLAM_D[3]) * q + 1);
  } else if (p <= P_HIGH) {
    const q = p - 0.5;
    const r = q * q;
    z =
      ((((((ACKLAM_A[0] * r + ACKLAM_A[1]) * r + ACKLAM_A[2]) * r + ACKLAM_A[3]) * r +
        ACKLAM_A[4]) *
        r +
        ACKLAM_A[5]) *
        q) /
      (((((ACKLAM_B[0] * r + ACKLAM_B[1]) * r + ACKLAM_B[2]) * r + ACKLAM_B[3]) * r +
        ACKLAM_B[4]) *
        r +
        1);
  } else {
    const q = Math.sqrt(-2 * Math.log(1 - p));
    z =
      -(
        (((((ACKLAM_C[0] * q + ACKLAM_C[1]) * q + ACKLAM_C[2]) * q + ACKLAM_C[3]) * q +
          ACKLAM_C[4]) *
          q +
          ACKLAM_C[5]) /
        ((((ACKLAM_D[0] * q + ACKLAM_D[1]) * q + ACKLAM_D[2]) * q + ACKLAM_D[3]) * q + 1)
      );
  }

  return mean + sd * z;
}

/**
 * Computes nested Belobaba (1989) EMSR-b protection levels y_0 .. y_{k-2}.
 * Classes are sorted deterministically by fareCentavos descending, then id ascending.
 */
export function emsrbProtectionLevels(classes: readonly FareClass[]): number[] {
  for (const cls of classes) {
    if (!Number.isSafeInteger(cls.fareCentavos) || cls.fareCentavos < 0) {
      throw new RangeError(`fareCentavos must be a non-negative safe integer (got ${cls.fareCentavos})`);
    }
    if (!Number.isFinite(cls.meanDemand) || cls.meanDemand < 0) {
      throw new RangeError(`meanDemand must be finite and >= 0 (got ${cls.meanDemand})`);
    }
    if (!Number.isFinite(cls.sdDemand) || cls.sdDemand < 0) {
      throw new RangeError(`sdDemand must be finite and >= 0 (got ${cls.sdDemand})`);
    }
  }

  if (classes.length <= 1) {
    return [];
  }

  const sorted = [...classes].sort((a, b) => {
    if (b.fareCentavos !== a.fareCentavos) {
      return b.fareCentavos - a.fareCentavos;
    }
    return a.id.localeCompare(b.id);
  });

  const protections: number[] = [];
  let aggMean = 0;
  let aggVar = 0;
  let aggWeightedFareNumerator = 0;

  for (let j = 0; j < sorted.length - 1; j++) {
    const current = sorted[j]!;
    const next = sorted[j + 1]!;

    aggMean += current.meanDemand;
    aggVar += current.sdDemand * current.sdDemand;
    aggWeightedFareNumerator += current.fareCentavos * current.meanDemand;

    if (aggMean <= 0) {
      protections.push(0);
      continue;
    }

    const avgFare = aggWeightedFareNumerator / aggMean;
    if (avgFare <= 0) {
      protections.push(0);
      continue;
    }

    const ratio = next.fareCentavos / avgFare;
    if (ratio >= 1) {
      protections.push(0);
      continue;
    }

    const p = ratio <= 0 ? 1 - 1e-9 : 1 - ratio;
    const aggSd = Math.sqrt(aggVar);
    if (aggSd === 0) {
      protections.push(p > 0.5 ? aggMean : 0);
      continue;
    }

    const y = Math.max(0, normalInv(p, aggMean, aggSd));
    protections.push(y);
  }

  return protections;
}

/**
 * Converts EMSR-b nested protection levels into booking limits per fare class.
 */
export function emsrbBookingLimits(capacity: number, protections: readonly number[]): number[] {
  if (!Number.isSafeInteger(capacity) || capacity < 0) {
    throw new RangeError(`capacity must be a non-negative safe integer (got ${capacity})`);
  }
  return [
    capacity,
    ...protections.map((y) => {
      if (!Number.isFinite(y) || y < 0) {
        throw new RangeError(`Protection level must be finite and >= 0 (got ${y})`);
      }
      return Math.max(0, capacity - Math.round(y));
    }),
  ];
}
