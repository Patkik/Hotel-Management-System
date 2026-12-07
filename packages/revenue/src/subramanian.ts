/**
 * Subramanian, Stidham & Lautenbacher (1999) deterministic overbooking & DP policies.
 * Opt-in only; default behavior preserves zero overbooking (overbookingBuffer = 0).
 * @see https://doi.org/10.1287/trsc.33.2.147
 */

export interface SubramanianOverbookingInput {
  capacity: number;
  showProbability: number;
  maxDeniedRisk: number;
  optIn?: boolean;
}

export interface SubramanianDpFareClass {
  id: string;
  fareCentavos: number;
  arrivalProb: number;
  cancelProb: number;
}

export interface SubramanianDpInput {
  capacity: number;
  horizonPeriods: number;
  classes: readonly SubramanianDpFareClass[];
  showProbability: number;
}

export interface SubramanianDpOutput {
  valueTableCentavos: number[][];
  acceptThresholdsCentavos: number[][];
  isClassOpen: (period: number, booked: number, classId: string) => boolean;
}

const LANCZOS_G = 7;
const LANCZOS_COEFFS = [
  0.9999999999998099,
  676.5203681218851,
  -1259.1392167224028,
  771.3234287776531,
  -176.6150291621406,
  12.507343278686905,
  -0.13857109526572012,
  9.984369578019572e-6,
  1.5056327351493116e-7,
] as const;

/**
 * Natural logarithm of the Gamma function via Lanczos approximation.
 */
function lgamma(z: number): number {
  if (z < 0.5) {
    return Math.log(Math.PI / Math.sin(Math.PI * z)) - lgamma(1 - z);
  }
  const shifted = z - 1;
  let x = LANCZOS_COEFFS[0];
  for (let i = 1; i < LANCZOS_COEFFS.length; i++) {
    x += LANCZOS_COEFFS[i]! / (shifted + i);
  }
  const t = shifted + LANCZOS_G + 0.5;
  return 0.5 * Math.log(2 * Math.PI) + (shifted + 0.5) * Math.log(t) - t + Math.log(x);
}

function binomialTailAboveCapacity(totalBookings: number, capacity: number, p: number): number {
  const logP = Math.log(p);
  const logOneMinusP = Math.log(1 - p);
  const logFactN = lgamma(totalBookings + 1);
  let tail = 0;

  for (let k = capacity + 1; k <= totalBookings; k++) {
    const logChoose = logFactN - lgamma(k + 1) - lgamma(totalBookings - k + 1);
    const logPmf = logChoose + k * logP + (totalBookings - k) * logOneMinusP;
    tail += Math.exp(logPmf);
  }

  return tail;
}

/**
 * Computes deterministic overbooking booking limit B >= capacity.
 * Returns capacity (overbookingBuffer = 0) whenever optIn is false or showProbability === 1.
 */
export function subramanianOverbookingLimit(input: SubramanianOverbookingInput): number {
  const { capacity, showProbability, maxDeniedRisk, optIn = false } = input;

  if (!Number.isSafeInteger(capacity) || capacity < 0) {
    throw new RangeError(`capacity must be a non-negative safe integer (got ${capacity})`);
  }
  if (!Number.isFinite(showProbability) || showProbability < 0 || showProbability > 1) {
    throw new RangeError(`showProbability must be in [0, 1] (got ${showProbability})`);
  }
  if (!Number.isFinite(maxDeniedRisk) || maxDeniedRisk < 0 || maxDeniedRisk > 1) {
    throw new RangeError(`maxDeniedRisk must be in [0, 1] (got ${maxDeniedRisk})`);
  }

  if (!optIn || showProbability === 1 || capacity === 0) {
    return capacity;
  }

  const maxCap = 2 * capacity;
  if (showProbability === 0) {
    return maxCap;
  }

  let bestLimit = capacity;
  for (let b = capacity + 1; b <= maxCap; b++) {
    const risk = binomialTailAboveCapacity(b, capacity, showProbability);
    if (risk <= maxDeniedRisk) {
      bestLimit = b;
    } else {
      break;
    }
  }

  return bestLimit;
}

/**
 * Finite-horizon deterministic DP value iteration for Subramanian (1999) booking control.
 * Returns integer centavo value tables and accept thresholds per period and booked state.
 */
export function subramanianDpBookingPolicy(input: SubramanianDpInput): SubramanianDpOutput {
  const { capacity, horizonPeriods, classes, showProbability } = input;

  if (!Number.isSafeInteger(capacity) || capacity < 0) {
    throw new RangeError(`capacity must be a non-negative safe integer (got ${capacity})`);
  }
  if (!Number.isSafeInteger(horizonPeriods) || horizonPeriods < 1) {
    throw new RangeError(`horizonPeriods must be a positive safe integer (got ${horizonPeriods})`);
  }
  if (!Number.isFinite(showProbability) || showProbability < 0 || showProbability > 1) {
    throw new RangeError(`showProbability must be in [0, 1] (got ${showProbability})`);
  }

  let totalArrivalProb = 0;
  const classFareById = new Map<string, number>();

  for (const cls of classes) {
    if (!Number.isSafeInteger(cls.fareCentavos) || cls.fareCentavos < 0) {
      throw new RangeError(`fareCentavos must be a non-negative safe integer (got ${cls.fareCentavos})`);
    }
    if (!Number.isFinite(cls.arrivalProb) || cls.arrivalProb < 0 || cls.arrivalProb > 1) {
      throw new RangeError(`arrivalProb must be in [0, 1] (got ${cls.arrivalProb})`);
    }
    if (!Number.isFinite(cls.cancelProb) || cls.cancelProb < 0 || cls.cancelProb > 1) {
      throw new RangeError(`cancelProb must be in [0, 1] (got ${cls.cancelProb})`);
    }
    if (classFareById.has(cls.id)) {
      throw new RangeError(`Duplicate fare class id: ${cls.id}`);
    }
    classFareById.set(cls.id, cls.fareCentavos);
    totalArrivalProb += cls.arrivalProb;
  }

  if (totalArrivalProb > 1 + 1e-9) {
    throw new RangeError(`Sum of arrivalProb must be <= 1 (got ${totalArrivalProb})`);
  }

  const dpFloat: number[][] = Array.from({ length: horizonPeriods + 1 }, () =>
    Array<number>(capacity + 1).fill(0),
  );
  const valueTableCentavos: number[][] = Array.from({ length: horizonPeriods + 1 }, () =>
    Array<number>(capacity + 1).fill(0),
  );
  const acceptThresholdsCentavos: number[][] = Array.from({ length: horizonPeriods }, () =>
    Array<number>(capacity + 1).fill(Number.MAX_SAFE_INTEGER),
  );

  for (let t = horizonPeriods - 1; t >= 0; t--) {
    const nextRow = dpFloat[t + 1]!;
    const currRow = dpFloat[t]!;
    const currIntRow = valueTableCentavos[t]!;
    const thresholdRow = acceptThresholdsCentavos[t]!;

    for (let b = 0; b <= capacity; b++) {
      if (b === capacity) {
        currRow[b] = 0;
        currIntRow[b] = 0;
        thresholdRow[b] = Number.MAX_SAFE_INTEGER;
        continue;
      }

      const vHold = nextRow[b]!;
      const vUseOne = nextRow[b + 1]!;
      const opportunityCost = Math.max(0, vHold - vUseOne);
      thresholdRow[b] = Math.max(0, Math.ceil(opportunityCost - 1e-9));

      let expectedGain = 0;
      for (const cls of classes) {
        const effectiveSurvival = (1 - cls.cancelProb) * showProbability;
        if (cls.fareCentavos >= opportunityCost && effectiveSurvival > 0) {
          expectedGain += cls.arrivalProb * effectiveSurvival * (cls.fareCentavos - opportunityCost);
        }
      }

      const v = vHold + expectedGain;
      currRow[b] = v;
      currIntRow[b] = Math.round(v);
    }
  }

  const isClassOpen = (period: number, booked: number, classId: string): boolean => {
    if (!Number.isSafeInteger(period) || period < 0 || period >= horizonPeriods) {
      throw new RangeError(`period out of bounds [0, ${horizonPeriods - 1}]: ${period}`);
    }
    if (!Number.isSafeInteger(booked) || booked < 0) {
      throw new RangeError(`booked must be a non-negative safe integer (got ${booked})`);
    }
    const fareCentavos = classFareById.get(classId);
    if (fareCentavos === undefined) {
      throw new RangeError(`Unknown fare class id: ${classId}`);
    }
    if (booked >= capacity) {
      return false;
    }
    const threshold = acceptThresholdsCentavos[period]![booked]!;
    return fareCentavos >= threshold;
  };

  return {
    valueTableCentavos,
    acceptThresholdsCentavos,
    isClassOpen,
  };
}
