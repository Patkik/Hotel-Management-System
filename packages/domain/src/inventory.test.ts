import { describe, expect, it } from 'vitest';
import { availabilityDocId, canSellCategoryNight, roomScheduleDocId } from './inventory';

describe('inventory helpers', () => {
  it('formats composite document IDs deterministically', () => {
    expect(availabilityDocId('deluxe', '2026-12-07')).toBe('deluxe_2026-12-07');
    expect(roomScheduleDocId('room_101', '2026-12-07')).toBe('room_101_2026-12-07');
  });

  it('enforces sold + activeHolds + 1 <= physicalRooms + overbookingBuffer (default 0)', () => {
    expect(
      canSellCategoryNight({ sold: 4, activeHolds: 1, physicalRooms: 6 }),
    ).toBe(true);
    expect(
      canSellCategoryNight({ sold: 5, activeHolds: 1, physicalRooms: 6 }),
    ).toBe(false);
    expect(
      canSellCategoryNight({ sold: 5, activeHolds: 1, physicalRooms: 6, overbookingBuffer: 1 }),
    ).toBe(true);
  });
});
