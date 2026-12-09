import { assertNonNegativeSafeInt, assertPositiveSafeInt } from './validation';

/**
 * Deterministic Group Displacement & Channel Distribution Yield Math:
 * - Group vs. Transient Displacement Analysis (Schwartz & Cohen, 2003; Guadix Martín et al., 2009; Morse & Beckman, 2016)
 * - Net Channel RevPAR after OTA commissions (Martín-Fuentes & Mellinas, 2018; Lee & Sharma, 2024)
 */

export interface GroupDisplacementInput {
  groupRoomNights: number;
  groupRateCentavos: number;
  groupAncillaryProfitCentavos: number;
  variableRoomCostCentavos: number;
  displacedTransientRoomNights: number;
  transientAdrCentavos: number;
  transientAncillaryProfitPerNightCentavos: number;
}

export interface GroupDisplacementOutput {
  groupContributionCentavos: number;
  displacedTransientContributionCentavos: number;
  netGainCentavos: number;
  minAcceptableGroupRateCentavos: number;
  recommendedAccept: boolean;
}

export function evaluateGroupDisplacement(
  input: GroupDisplacementInput,
): GroupDisplacementOutput {
  assertPositiveSafeInt(input.groupRoomNights, 'groupRoomNights');
  assertNonNegativeSafeInt(input.groupRateCentavos, 'groupRateCentavos');
  assertNonNegativeSafeInt(input.groupAncillaryProfitCentavos, 'groupAncillaryProfitCentavos');
  assertNonNegativeSafeInt(input.variableRoomCostCentavos, 'variableRoomCostCentavos');
  assertNonNegativeSafeInt(input.displacedTransientRoomNights, 'displacedTransientRoomNights');
  assertNonNegativeSafeInt(input.transientAdrCentavos, 'transientAdrCentavos');
  assertNonNegativeSafeInt(
    input.transientAncillaryProfitPerNightCentavos,
    'transientAncillaryProfitPerNightCentavos',
  );

  const groupContributionCentavos =
    input.groupRoomNights * (input.groupRateCentavos - input.variableRoomCostCentavos) +
    input.groupAncillaryProfitCentavos;

  const displacedTransientContributionCentavos =
    input.displacedTransientRoomNights *
    (input.transientAdrCentavos +
      input.transientAncillaryProfitPerNightCentavos -
      input.variableRoomCostCentavos);

  const netGainCentavos =
    groupContributionCentavos - displacedTransientContributionCentavos;

  // Solve: groupRoomNights * (R - varCost) + groupAnc >= displacedTransientContribution
  // => R >= varCost + (displacedTransientContribution - groupAnc) / groupRoomNights
  const requiredRoomNetContribution =
    displacedTransientContributionCentavos - input.groupAncillaryProfitCentavos;
  const rawMinRate =
    input.variableRoomCostCentavos +
    Math.ceil(requiredRoomNetContribution / input.groupRoomNights);
  const minAcceptableGroupRateCentavos = Math.max(0, rawMinRate);

  return {
    groupContributionCentavos,
    displacedTransientContributionCentavos,
    netGainCentavos,
    minAcceptableGroupRateCentavos,
    recommendedAccept: netGainCentavos >= 0,
  };
}

export interface NetChannelRevparInput {
  grossRevenueCentavos: number;
  commissionBps: number;
  physicalRoomNights: number;
}

export interface NetChannelRevparOutput {
  grossRevenueCentavos: number;
  commissionCentavos: number;
  netRevenueCentavos: number;
  netRevparCentavos: number;
  effectiveNetYieldBps: number;
}

export function computeNetChannelRevpar(
  input: NetChannelRevparInput,
): NetChannelRevparOutput {
  assertNonNegativeSafeInt(input.grossRevenueCentavos, 'grossRevenueCentavos');
  assertNonNegativeSafeInt(input.commissionBps, 'commissionBps');
  assertNonNegativeSafeInt(input.physicalRoomNights, 'physicalRoomNights');
  if (input.commissionBps > 10_000) {
    throw new RangeError(`commissionBps must be <= 10000 (got ${input.commissionBps})`);
  }

  const commissionCentavos = Math.round(
    (input.grossRevenueCentavos * input.commissionBps) / 10_000,
  );
  const netRevenueCentavos = Math.max(0, input.grossRevenueCentavos - commissionCentavos);
  const netRevparCentavos =
    input.physicalRoomNights > 0
      ? Math.round(netRevenueCentavos / input.physicalRoomNights)
      : 0;
  const effectiveNetYieldBps =
    input.grossRevenueCentavos > 0
      ? Math.round((netRevenueCentavos * 10_000) / input.grossRevenueCentavos)
      : 10_000 - input.commissionBps;

  return {
    grossRevenueCentavos: input.grossRevenueCentavos,
    commissionCentavos,
    netRevenueCentavos,
    netRevparCentavos,
    effectiveNetYieldBps,
  };
}

export interface PromoCodeDiscountOutput {
  discountCentavos: number;
  discountedTotalCentavos: number;
}

/**
 * Applies a closed-user-group / direct-booking promo percentage (in basis points)
 * with an optional integer centavo cap.
 */
export function applyPromoCodeCentavos(
  baseTotalCentavos: number,
  discountBps: number,
  maxDiscountCentavos?: number,
): PromoCodeDiscountOutput {
  assertNonNegativeSafeInt(baseTotalCentavos, 'baseTotalCentavos');
  assertNonNegativeSafeInt(discountBps, 'discountBps');
  if (discountBps > 10_000) {
    throw new RangeError(`discountBps must be <= 10000 (got ${discountBps})`);
  }
  if (maxDiscountCentavos !== undefined) {
    assertNonNegativeSafeInt(maxDiscountCentavos, 'maxDiscountCentavos');
  }

  let discountCentavos = Math.round((baseTotalCentavos * discountBps) / 10_000);
  if (maxDiscountCentavos !== undefined) {
    discountCentavos = Math.min(discountCentavos, maxDiscountCentavos);
  }
  discountCentavos = Math.min(discountCentavos, baseTotalCentavos);

  return {
    discountCentavos,
    discountedTotalCentavos: baseTotalCentavos - discountCentavos,
  };
}
