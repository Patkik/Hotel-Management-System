import { assertNonNegativeSafeInt, assertPositiveSafeInt } from './validation';

/**
 * Talluri & Van Ryzin (1998) / Weatherford (1995) deterministic multi-night
 * additive bid-price evaluator with minimum-length-of-stay (MLOS) control.
 */

export interface EvaluateMultiNightBidPriceInput {
  nightlyThresholdsCentavos: readonly number[];
  stayTotalCentavos: number;
  minLengthOfStay?: number;
  stayNights?: number;
}

export interface EvaluateMultiNightBidPriceOutput {
  accepted: boolean;
  totalBidPriceCentavos: number;
  stayTotalCentavos: number;
  marginCentavos: number;
  meetsMinLengthOfStay: boolean;
}

/**
 * Evaluates a multi-night stay against additive nightly bid-price thresholds
 * and an optional minimum-length-of-stay constraint.
 */
export function evaluateMultiNightBidPrice(
  input: EvaluateMultiNightBidPriceInput,
): EvaluateMultiNightBidPriceOutput {
  const {
    nightlyThresholdsCentavos,
    stayTotalCentavos,
    minLengthOfStay = 1,
    stayNights = nightlyThresholdsCentavos.length,
  } = input;

  if (nightlyThresholdsCentavos.length < 1) {
    throw new RangeError('nightlyThresholdsCentavos must contain at least 1 night');
  }

  let totalBidPriceCentavos = 0;
  for (let i = 0; i < nightlyThresholdsCentavos.length; i++) {
    const threshold = nightlyThresholdsCentavos[i]!;
    assertNonNegativeSafeInt(threshold, `nightlyThresholdsCentavos[${i}]`);
    totalBidPriceCentavos += threshold;
  }

  assertNonNegativeSafeInt(totalBidPriceCentavos, 'totalBidPriceCentavos');
  assertNonNegativeSafeInt(stayTotalCentavos, 'stayTotalCentavos');
  assertPositiveSafeInt(minLengthOfStay, 'minLengthOfStay');
  assertPositiveSafeInt(stayNights, 'stayNights');

  const meetsMinLengthOfStay = stayNights >= minLengthOfStay;
  const accepted = meetsMinLengthOfStay && stayTotalCentavos >= totalBidPriceCentavos;
  const marginCentavos = stayTotalCentavos - totalBidPriceCentavos;

  return {
    accepted,
    totalBidPriceCentavos,
    stayTotalCentavos,
    marginCentavos,
    meetsMinLengthOfStay,
  };
}
