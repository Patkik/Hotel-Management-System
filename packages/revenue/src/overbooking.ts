import { binomialTailAbove } from './binomial';
import { assertNonNegativeSafeInt, assertUnitInterval } from './validation';

/**
 * Phumchusri & Maneesophon (2014) deterministic discrete marginal-cost
 * overbooking limit with optional upper-category upgrade capacity.
 * Opt-in only; default behavior preserves zero overbooking (overbookingBuffer = 0).
 */

export interface PhumchusriOverbookingInput {
  capacity: number;
  showProbability: number;
  walkCostCentavos: number;
  unsoldCostCentavos: number;
  upgradeCapacity?: number;
  upgradeCostCentavos?: number;
  optIn?: boolean;
}

/**
 * Computes the highest deterministic booking limit b >= capacity satisfying the
 * Phumchusri & Maneesophon (2014) discrete marginal overbooking cost balance.
 */
export function phumchusriOverbookingLimit(input: PhumchusriOverbookingInput): number {
  const {
    capacity,
    showProbability,
    walkCostCentavos,
    unsoldCostCentavos,
    upgradeCapacity = 0,
    upgradeCostCentavos = walkCostCentavos,
    optIn = false,
  } = input;

  assertNonNegativeSafeInt(capacity, 'capacity');
  assertUnitInterval(showProbability, 'showProbability');
  assertNonNegativeSafeInt(walkCostCentavos, 'walkCostCentavos');
  assertNonNegativeSafeInt(unsoldCostCentavos, 'unsoldCostCentavos');
  assertNonNegativeSafeInt(upgradeCapacity, 'upgradeCapacity');
  assertNonNegativeSafeInt(upgradeCostCentavos, 'upgradeCostCentavos');

  if (!optIn || showProbability === 1 || capacity === 0) {
    return capacity;
  }

  const maxCap = 2 * capacity;
  if (showProbability === 0 || (walkCostCentavos === 0 && upgradeCostCentavos === 0)) {
    return maxCap;
  }
  if (unsoldCostCentavos === 0) {
    return capacity;
  }

  const marginalUnsoldBenefit = showProbability * unsoldCostCentavos;
  let bestLimit = capacity;

  for (let b = capacity + 1; b <= maxCap; b++) {
    const pExceedCapacity = binomialTailAbove(b, capacity, showProbability);
    const pExceedWithUpgrades =
      upgradeCapacity > 0
        ? binomialTailAbove(b, capacity + upgradeCapacity, showProbability)
        : pExceedCapacity;
    const pUpgradeZone = Math.max(0, pExceedCapacity - pExceedWithUpgrades);
    const expectedMarginalCost =
      showProbability * (pUpgradeZone * upgradeCostCentavos + pExceedWithUpgrades * walkCostCentavos);

    if (expectedMarginalCost <= marginalUnsoldBenefit) {
      bestLimit = b;
    } else {
      break;
    }
  }

  return bestLimit;
}
