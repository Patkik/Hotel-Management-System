import { describe, expect, it } from 'vitest';
import { computeEffectiveSellLimit } from './inventoryGuard';

describe('computeEffectiveSellLimit', () => {
  it('defaults overbookingBuffer to 0 so sell limit equals availablePhysicalRooms', () => {
    expect(computeEffectiveSellLimit({ availablePhysicalRooms: 14 })).toBe(14);
    expect(
      computeEffectiveSellLimit({ availablePhysicalRooms: 14, overbookingBuffer: 0 }),
    ).toBe(14);
  });

  it('adds explicit non-negative integer overbookingBuffer when provided', () => {
    expect(
      computeEffectiveSellLimit({ availablePhysicalRooms: 14, overbookingBuffer: 2 }),
    ).toBe(16);
  });

  it('throws RangeError for negative or non-integer inputs', () => {
    expect(() => computeEffectiveSellLimit({ availablePhysicalRooms: -1 })).toThrow(RangeError);
    expect(() =>
      computeEffectiveSellLimit({ availablePhysicalRooms: 10, overbookingBuffer: -1 }),
    ).toThrow(RangeError);
    expect(() =>
      computeEffectiveSellLimit({ availablePhysicalRooms: 10.5 }),
    ).toThrow(RangeError);
  });
});
