export function availabilityDocId(categoryId: string, dateKey: string): string {
  return `${categoryId}_${dateKey}`;
}

export function roomScheduleDocId(roomId: string, dateKey: string): string {
  return `${roomId}_${dateKey}`;
}

export interface CanSellCategoryNightInput {
  sold: number;
  activeHolds: number;
  physicalRooms: number;
  overbookingBuffer?: number;
}

export function canSellCategoryNight(input: CanSellCategoryNightInput): boolean {
  const { sold, activeHolds, physicalRooms, overbookingBuffer = 0 } = input;
  if (
    !Number.isSafeInteger(sold) ||
    sold < 0 ||
    !Number.isSafeInteger(activeHolds) ||
    activeHolds < 0 ||
    !Number.isSafeInteger(physicalRooms) ||
    physicalRooms < 0 ||
    !Number.isSafeInteger(overbookingBuffer) ||
    overbookingBuffer < 0
  ) {
    throw new RangeError('Inventory counts must be non-negative safe integers');
  }
  return sold + activeHolds + 1 <= physicalRooms + overbookingBuffer;
}
