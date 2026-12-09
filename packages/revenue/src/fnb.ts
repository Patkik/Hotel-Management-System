import { assertNonNegativeSafeInt } from './validation';

/**
 * Deterministic Food & Beverage Operations Research math:
 * - RevPASH (Kimes, Chase & Choi, 1998): Revenue Per Available Seat Hour
 * - Menu Engineering Matrix (Kasavana & Smith; Kwong, 2004; Raab & Mayer, 2007)
 */

export interface RevPashInput {
  fnbRevenueCentavos: number;
  totalSeats: number;
  operatingHours: number;
  coversServed: number;
}

export interface RevPashOutput {
  availableSeatHours: number;
  revPashCentavos: number;
  averageCheckCentavos: number;
  seatUtilizationBps: number;
}

export function computeRevPash(input: RevPashInput): RevPashOutput {
  const { fnbRevenueCentavos, totalSeats, operatingHours, coversServed } = input;

  assertNonNegativeSafeInt(fnbRevenueCentavos, 'fnbRevenueCentavos');
  assertNonNegativeSafeInt(totalSeats, 'totalSeats');
  assertNonNegativeSafeInt(operatingHours, 'operatingHours');
  assertNonNegativeSafeInt(coversServed, 'coversServed');

  const availableSeatHours = totalSeats * operatingHours;
  if (!Number.isSafeInteger(availableSeatHours)) {
    throw new RangeError('availableSeatHours exceeds MAX_SAFE_INTEGER');
  }

  const revPashCentavos =
    availableSeatHours > 0 ? Math.round(fnbRevenueCentavos / availableSeatHours) : 0;
  const averageCheckCentavos =
    coversServed > 0 ? Math.round(fnbRevenueCentavos / coversServed) : 0;
  const seatUtilizationBps =
    availableSeatHours > 0 ? Math.round((coversServed * 10_000) / availableSeatHours) : 0;

  return {
    availableSeatHours,
    revPashCentavos,
    averageCheckCentavos,
    seatUtilizationBps,
  };
}

export type MenuEngineeringQuadrant = 'star' | 'plowhorse' | 'puzzle' | 'dog';

export interface MenuEngineeringItemInput {
  id: string;
  name: string;
  priceCentavos: number;
  foodCostCentavos: number;
  unitsSold: number;
}

export interface MenuEngineeringItemOutput {
  id: string;
  name: string;
  priceCentavos: number;
  foodCostCentavos: number;
  unitsSold: number;
  unitContributionMarginCentavos: number;
  totalRevenueCentavos: number;
  totalFoodCostCentavos: number;
  totalContributionMarginCentavos: number;
  popularityShareBps: number;
  highMargin: boolean;
  highPopularity: boolean;
  quadrant: MenuEngineeringQuadrant;
}

export interface MenuEngineeringResult {
  totalUnitsSold: number;
  totalRevenueCentavos: number;
  totalFoodCostCentavos: number;
  totalContributionMarginCentavos: number;
  averageContributionMarginCentavos: number;
  popularityThresholdBps: number;
  items: MenuEngineeringItemOutput[];
}

/**
 * Classifies menu items deterministically into Stars, Plowhorses, Puzzles, and Dogs
 * using integer centavos and the classic 70% average popularity benchmark.
 */
export function classifyMenuEngineering(
  inputs: readonly MenuEngineeringItemInput[],
): MenuEngineeringResult {
  if (inputs.length === 0) {
    return {
      totalUnitsSold: 0,
      totalRevenueCentavos: 0,
      totalFoodCostCentavos: 0,
      totalContributionMarginCentavos: 0,
      averageContributionMarginCentavos: 0,
      popularityThresholdBps: 0,
      items: [],
    };
  }

  let totalUnitsSold = 0;
  let totalRevenueCentavos = 0;
  let totalFoodCostCentavos = 0;
  let totalContributionMarginCentavos = 0;

  const prepared = inputs.map((item) => {
    assertNonNegativeSafeInt(item.priceCentavos, `priceCentavos(${item.id})`);
    assertNonNegativeSafeInt(item.foodCostCentavos, `foodCostCentavos(${item.id})`);
    assertNonNegativeSafeInt(item.unitsSold, `unitsSold(${item.id})`);
    if (item.foodCostCentavos > item.priceCentavos) {
      throw new RangeError(
        `foodCostCentavos (${item.foodCostCentavos}) cannot exceed priceCentavos (${item.priceCentavos}) for item '${item.id}'`,
      );
    }

    const unitContributionMarginCentavos = item.priceCentavos - item.foodCostCentavos;
    const itemRevenue = item.priceCentavos * item.unitsSold;
    const itemCost = item.foodCostCentavos * item.unitsSold;
    const itemCm = unitContributionMarginCentavos * item.unitsSold;
    if (
      !Number.isSafeInteger(itemRevenue) ||
      !Number.isSafeInteger(itemCost) ||
      !Number.isSafeInteger(itemCm)
    ) {
      throw new RangeError(`Monetary total overflow for menu item '${item.id}'`);
    }

    totalUnitsSold += item.unitsSold;
    totalRevenueCentavos += itemRevenue;
    totalFoodCostCentavos += itemCost;
    totalContributionMarginCentavos += itemCm;

    return {
      ...item,
      unitContributionMarginCentavos,
      totalRevenueCentavos: itemRevenue,
      totalFoodCostCentavos: itemCost,
      totalContributionMarginCentavos: itemCm,
    };
  });

  const averageContributionMarginCentavos =
    totalUnitsSold > 0 ? Math.round(totalContributionMarginCentavos / totalUnitsSold) : 0;
  // Classic Kasavana-Smith 70% rule: (1 / N) * 0.70 expressed in basis points (10000 = 100%)
  const popularityThresholdBps = Math.round(7000 / inputs.length);

  const items: MenuEngineeringItemOutput[] = prepared
    .map((entry) => {
      const popularityShareBps =
        totalUnitsSold > 0 ? Math.round((entry.unitsSold * 10_000) / totalUnitsSold) : 0;
      const highMargin =
        totalUnitsSold > 0 &&
        entry.unitContributionMarginCentavos >= averageContributionMarginCentavos;
      const highPopularity =
        totalUnitsSold > 0 && popularityShareBps >= popularityThresholdBps;

      let quadrant: MenuEngineeringQuadrant;
      if (highMargin && highPopularity) {
        quadrant = 'star';
      } else if (!highMargin && highPopularity) {
        quadrant = 'plowhorse';
      } else if (highMargin && !highPopularity) {
        quadrant = 'puzzle';
      } else {
        quadrant = 'dog';
      }

      return {
        ...entry,
        popularityShareBps,
        highMargin,
        highPopularity,
        quadrant,
      };
    })
    .sort((a, b) => {
      if (b.totalContributionMarginCentavos !== a.totalContributionMarginCentavos) {
        return b.totalContributionMarginCentavos - a.totalContributionMarginCentavos;
      }
      return a.id.localeCompare(b.id);
    });

  return {
    totalUnitsSold,
    totalRevenueCentavos,
    totalFoodCostCentavos,
    totalContributionMarginCentavos,
    averageContributionMarginCentavos,
    popularityThresholdBps,
    items,
  };
}
