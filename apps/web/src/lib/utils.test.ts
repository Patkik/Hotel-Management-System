import { describe, expect, it } from 'vitest';
import type { BookingDoc, RoomDoc } from '@hms/domain';
import {
  BOARD_STATUS_META,
  filterRoomsForBoard,
  parseDrawerParam,
  snapToGrid,
  surnameFromFullName,
} from './utils';

describe('web utils', () => {
  it('snaps coordinates to grid increments with minimum floor of 0', () => {
    expect(snapToGrid(33, 20)).toBe(40);
    expect(snapToGrid(29, 20)).toBe(20);
    expect(snapToGrid(-15, 20)).toBe(0);
  });

  it('extracts surname cleanly for progressive disclosure room cards', () => {
    expect(surnameFromFullName('Maria Clara Santos')).toBe('Santos');
    expect(surnameFromFullName('Juan')).toBe('Juan');
    expect(surnameFromFullName('')).toBe('');
  });

  it('defines accessible high-contrast labels for all 5 board statuses', () => {
    expect(BOARD_STATUS_META.vacant_ready.label).toBe('Vacant Ready');
    expect(BOARD_STATUS_META.occupied.label).toBe('Occupied');
    expect(BOARD_STATUS_META.arriving.label).toBe('Arriving');
    expect(BOARD_STATUS_META.dirty.label).toBe('Dirty');
    expect(BOARD_STATUS_META.out_of_order.label).toBe('Out of Order');
  });

  it('filters rooms by KPI status, category, and placement tags', () => {
    const rooms: RoomDoc[] = [
      {
        id: 'r101',
        roomNumber: '101',
        floorId: 'floor-1',
        floorNumber: 1,
        categoryId: 'deluxe',
        housekeepingStatus: 'ready',
        placementTags: ['ground_floor', 'quiet'],
        assignedHousekeeperUid: null,
        housekeepingUpdatedBy: null,
        housekeepingUpdatedAt: null,
        notes: '',
      },
      {
        id: 'r102',
        roomNumber: '102',
        floorId: 'floor-1',
        floorNumber: 1,
        categoryId: 'suite',
        housekeepingStatus: 'dirty',
        placementTags: ['near_elevator'],
        assignedHousekeeperUid: null,
        housekeepingUpdatedBy: null,
        housekeepingUpdatedAt: null,
        notes: '',
      },
    ];
    const bookings: BookingDoc[] = [];

    expect(
      filterRoomsForBoard(rooms, bookings, '2026-12-10', {
        kpiFilter: 'vacant_ready',
        categoryId: 'all',
        placementTags: ['ground_floor'],
      }).map((r) => r.id),
    ).toEqual(['r101']);

    expect(
      filterRoomsForBoard(rooms, bookings, '2026-12-10', {
        kpiFilter: 'needs_attention',
        categoryId: 'all',
        placementTags: [],
      }).map((r) => r.id),
    ).toEqual(['r102']);
  });

  it('parses URL drawer parameters safely', () => {
    expect(parseDrawerParam(null)).toEqual({ kind: 'closed' });
    expect(parseDrawerParam('new')).toEqual({ kind: 'new' });
    expect(parseDrawerParam('booking:b_123')).toEqual({
      kind: 'booking',
      bookingId: 'b_123',
    });
    expect(parseDrawerParam('room:room_101')).toEqual({
      kind: 'room',
      roomId: 'room_101',
    });
    expect(parseDrawerParam('unknown')).toEqual({ kind: 'closed' });
  });
});
