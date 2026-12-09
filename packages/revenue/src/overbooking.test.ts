import { describe, expect, it } from 'vitest';
import { phumchusriOverbookingLimit } from './overbooking';

describe('Phumchusri & Maneesophon (2014) Deterministic Overbooking', () => {
  it('defaults optIn to false and returns capacity (overbookingBuffer = 0)', () => {
    expect(
      phumchusriOverbookingLimit({
        capacity: 10,
        showProbability: 0.85,
        walkCostCentavos: 600_000,
        unsoldCostCentavos: 300_000,
      }),
    ).toBe(10);

    expect(
      phumchusriOverbookingLimit({
        capacity: 10,
        showProbability: 0.85,
        walkCostCentavos: 600_000,
        unsoldCostCentavos: 300_000,
        optIn: false,
      }),
    ).toBe(10);
  });

  it('returns capacity when showProbability is 1 or capacity is 0 even if opted in', () => {
    expect(
      phumchusriOverbookingLimit({
        capacity: 10,
        showProbability: 1,
        walkCostCentavos: 600_000,
        unsoldCostCentavos: 300_000,
        optIn: true,
      }),
    ).toBe(10);

    expect(
      phumchusriOverbookingLimit({
        capacity: 0,
        showProbability: 0.8,
        walkCostCentavos: 600_000,
        unsoldCostCentavos: 300_000,
        optIn: true,
      }),
    ).toBe(0);
  });

  it('returns 2 * capacity when showProbability is 0 or both penalty costs are 0', () => {
    expect(
      phumchusriOverbookingLimit({
        capacity: 10,
        showProbability: 0,
        walkCostCentavos: 600_000,
        unsoldCostCentavos: 300_000,
        optIn: true,
      }),
    ).toBe(20);

    expect(
      phumchusriOverbookingLimit({
        capacity: 10,
        showProbability: 0.85,
        walkCostCentavos: 0,
        unsoldCostCentavos: 300_000,
        upgradeCapacity: 2,
        upgradeCostCentavos: 0,
        optIn: true,
      }),
    ).toBe(20);
  });

  it('returns capacity when unsoldCostCentavos is 0 and penalty costs are positive', () => {
    expect(
      phumchusriOverbookingLimit({
        capacity: 10,
        showProbability: 0.85,
        walkCostCentavos: 600_000,
        unsoldCostCentavos: 0,
        optIn: true,
      }),
    ).toBe(10);
  });

  it('computes exact discrete marginal-cost limit without upgrades', () => {
    // capacity=10, p=0.85, walkCost=600k, unsoldCost=300k:
    // b=12: P(Bin(12,0.85)>10)=0.4435 -> 0.4435*600k <= 300k (accept)
    // b=13: P(Bin(13,0.85)>10)=0.6920 -> 0.6920*600k > 300k (reject)
    expect(
      phumchusriOverbookingLimit({
        capacity: 10,
        showProbability: 0.85,
        walkCostCentavos: 600_000,
        unsoldCostCentavos: 300_000,
        optIn: true,
      }),
    ).toBe(12);
  });

  it('accounts for upper-category upgrade capacity and lower upgradeCostCentavos', () => {
    // With upgradeCapacity=2 and upgradeCostCentavos=150k < walkCostCentavos=600k:
    // b=14: (0.8535-0.3567)*150k + 0.3567*600k = 288.54k <= 300k (accept)
    // b=15: (0.9383-0.6042)*150k + 0.6042*600k = 412.64k > 300k (reject)
    const withUpgrades = phumchusriOverbookingLimit({
      capacity: 10,
      showProbability: 0.85,
      walkCostCentavos: 600_000,
      unsoldCostCentavos: 300_000,
      upgradeCapacity: 2,
      upgradeCostCentavos: 150_000,
      optIn: true,
    });
    expect(withUpgrades).toBe(14);

    // Omitting upgradeCostCentavos defaults it to walkCostCentavos, matching no-upgrade limit
    const defaultUpgradeCost = phumchusriOverbookingLimit({
      capacity: 10,
      showProbability: 0.85,
      walkCostCentavos: 600_000,
      unsoldCostCentavos: 300_000,
      upgradeCapacity: 2,
      optIn: true,
    });
    expect(defaultUpgradeCost).toBe(12);
  });

  it('validates all input bounds and throws RangeError', () => {
    expect(() =>
      phumchusriOverbookingLimit({
        capacity: -1,
        showProbability: 0.8,
        walkCostCentavos: 500_000,
        unsoldCostCentavos: 250_000,
        optIn: true,
      }),
    ).toThrow(RangeError);

    expect(() =>
      phumchusriOverbookingLimit({
        capacity: 10,
        showProbability: 1.05,
        walkCostCentavos: 500_000,
        unsoldCostCentavos: 250_000,
        optIn: true,
      }),
    ).toThrow(RangeError);

    expect(() =>
      phumchusriOverbookingLimit({
        capacity: 10,
        showProbability: 0.8,
        walkCostCentavos: -100,
        unsoldCostCentavos: 250_000,
        optIn: true,
      }),
    ).toThrow(RangeError);

    expect(() =>
      phumchusriOverbookingLimit({
        capacity: 10,
        showProbability: 0.8,
        walkCostCentavos: 500_000,
        unsoldCostCentavos: 250_000.5,
        optIn: true,
      }),
    ).toThrow(RangeError);

    expect(() =>
      phumchusriOverbookingLimit({
        capacity: 10,
        showProbability: 0.8,
        walkCostCentavos: 500_000,
        unsoldCostCentavos: 250_000,
        upgradeCapacity: -1,
        optIn: true,
      }),
    ).toThrow(RangeError);

    expect(() =>
      phumchusriOverbookingLimit({
        capacity: 10,
        showProbability: 0.8,
        walkCostCentavos: 500_000,
        unsoldCostCentavos: 250_000,
        upgradeCostCentavos: -1,
        optIn: true,
      }),
    ).toThrow(RangeError);
  });
});
