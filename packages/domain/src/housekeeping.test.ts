import { describe, expect, it } from 'vitest';
import type { RoomCategoryDoc, RoomDoc, RoomScheduleDoc } from './contracts';
import {
  buildHousekeepingTurnaroundRows,
  selectHousekeepingQueue,
} from './housekeeping';

const NOW_ISO = '2026-12-08T08:00:00.000Z';

function makeRoom(overrides: Partial<RoomDoc> & { id: string; roomNumber: string }): RoomDoc {
  return {
    id: overrides.id,
    roomNumber: overrides.roomNumber,
    floorId: overrides.floorId ?? 'floor_1',
    floorNumber: overrides.floorNumber ?? 1,
    categoryId: overrides.categoryId ?? 'cat_standard',
    housekeepingStatus: overrides.housekeepingStatus ?? 'dirty',
    placementTags: overrides.placementTags ?? [],
    assignedHousekeeperUid: overrides.assignedHousekeeperUid ?? null,
    housekeepingUpdatedBy: overrides.housekeepingUpdatedBy ?? null,
    housekeepingUpdatedAt: overrides.housekeepingUpdatedAt ?? null,
    notes: overrides.notes ?? '',
  };
}

describe('housekeeping domain selectors', () => {
  it('filters and prioritizes rush rooms in selectHousekeepingQueue', () => {
    const rooms: RoomDoc[] = [
      makeRoom({
        id: 'room_101',
        roomNumber: '101',
        floorNumber: 1,
        housekeepingStatus: 'dirty',
        assignedHousekeeperUid: 'hk_2',
      }),
      makeRoom({
        id: 'room_102',
        roomNumber: '102',
        floorNumber: 1,
        housekeepingStatus: 'cleaning',
        assignedHousekeeperUid: 'hk_1',
      }),
      makeRoom({
        id: 'room_103',
        roomNumber: '103',
        floorNumber: 1,
        housekeepingStatus: 'dirty',
        assignedHousekeeperUid: null,
      }),
      makeRoom({
        id: 'room_104',
        roomNumber: '104',
        floorNumber: 1,
        housekeepingStatus: 'ready',
        assignedHousekeeperUid: 'hk_1',
      }),
      makeRoom({
        id: 'room_302',
        roomNumber: '302',
        floorNumber: 3,
        housekeepingStatus: 'out_of_order',
        assignedHousekeeperUid: 'hk_1',
      }),
    ];
    const rushRoomIds = new Set(['room_103', 'room_104']);

    const allDirty = selectHousekeepingQueue({
      rooms,
      rushRoomIds,
      currentUid: 'hk_1',
      tab: 'all_dirty',
    });
    expect(allDirty.map((item) => item.room.id)).toEqual([
      'room_103',
      'room_101',
      'room_102',
    ]);
    expect(allDirty[0].isRush).toBe(true);

    const rushOnly = selectHousekeepingQueue({
      rooms,
      rushRoomIds,
      currentUid: 'hk_1',
      tab: 'rush',
    });
    expect(rushOnly.map((item) => item.room.id)).toEqual(['room_103']);

    const myRooms = selectHousekeepingQueue({
      rooms,
      rushRoomIds,
      currentUid: 'hk_1',
      tab: 'my_rooms',
    });
    expect(myRooms.map((item) => item.room.id)).toEqual(['room_102', 'room_104']);
    expect(myRooms.every((item) => item.isAssignedToMe)).toBe(true);
  });

  it('builds turnaround audit rows with active OOO range and category names', () => {
    const rooms: RoomDoc[] = [
      makeRoom({
        id: 'room_302',
        roomNumber: '302',
        floorNumber: 3,
        categoryId: 'cat_deluxe',
        housekeepingStatus: 'out_of_order',
        housekeepingUpdatedBy: 'fd_1',
        housekeepingUpdatedAt: new Date(NOW_ISO),
        notes: 'AC compressor service',
      }),
      makeRoom({
        id: 'room_101',
        roomNumber: '101',
        floorNumber: 1,
        categoryId: 'cat_standard',
        housekeepingStatus: 'dirty',
        assignedHousekeeperUid: 'hk_1',
      }),
    ];
    const categories: RoomCategoryDoc[] = [
      {
        id: 'cat_standard',
        name: 'Standard Queen',
        description: 'Cozy room',
        maxGuests: 2,
        baseRateCentavos: 280_000,
        physicalRoomCount: 1,
        amenities: ['Wi-Fi'],
        sortOrder: 1,
      },
      {
        id: 'cat_deluxe',
        name: 'Deluxe Twin',
        description: 'Twin room',
        maxGuests: 4,
        baseRateCentavos: 380_000,
        physicalRoomCount: 1,
        amenities: ['Wi-Fi'],
        sortOrder: 2,
      },
    ];
    const roomSchedules: RoomScheduleDoc[] = [
      {
        roomId: 'room_302',
        dateKey: '2026-12-08',
        categoryId: 'cat_deluxe',
        lockType: 'out_of_order',
        bookingId: null,
        holdId: null,
        status: 'blocked',
      },
      {
        roomId: 'room_302',
        dateKey: '2026-12-09',
        categoryId: 'cat_deluxe',
        lockType: 'out_of_order',
        bookingId: null,
        holdId: null,
        status: 'blocked',
      },
    ];

    const rows = buildHousekeepingTurnaroundRows({
      rooms,
      categories,
      roomSchedules,
      rushRoomIds: new Set(['room_101']),
      businessDate: '2026-12-08',
    });

    expect(rows.map((r) => r.roomId)).toEqual(['room_101', 'room_302']);
    expect(rows[0]).toMatchObject({
      categoryName: 'Standard Queen',
      assignedHousekeeperUid: 'hk_1',
      isRush: true,
      activeBlockRange: null,
    });
    expect(rows[1]).toMatchObject({
      categoryName: 'Deluxe Twin',
      updatedBy: 'fd_1',
      updatedAtMs: Date.parse(NOW_ISO),
      activeBlockRange: { checkIn: '2026-12-08', checkOut: '2026-12-10' },
      notes: 'AC compressor service',
    });
  });
});
