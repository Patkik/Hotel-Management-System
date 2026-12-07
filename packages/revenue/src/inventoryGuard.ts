/**
 * Inventory sell-limit guard.
 * Default overbookingBuffer = 0 enforces sold + activeHolds <= availablePhysicalRooms.
 */

export interface EffectiveSellLimitInput {
  availablePhysicalRooms: number;
  overbookingBuffer?: number;
}

export function computeEffectiveSellLimit(input: EffectiveSellLimitInput): number {
  const { availablePhysicalRooms, overbookingBuffer = 0 } = input;

  if (!Number.isSafeInteger(availablePhysicalRooms) || availablePhysicalRooms < 0) {
    throw new RangeError(
      `availablePhysicalRooms must be a non-negative safe integer (got ${availablePhysicalRooms})`,
    );
  }
  if (!Number.isSafeInteger(overbookingBuffer) || overbookingBuffer < 0) {
    throw new RangeError(
      `overbookingBuffer must be a non-negative safe integer (got ${overbookingBuffer})`,
    );
  }

  return availablePhysicalRooms + overbookingBuffer;
}
