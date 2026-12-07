import { describe, expect, it } from 'vitest';
import { DEFAULT_PROPERTY_ID } from './constants';
import type { BookingDoc, RoomDoc } from './contracts';
import {
  buildTapeChartLayout,
  deriveBoardStatus,
  deriveFrontDeskKpis,
  generateConfirmationCode,
} from './frontDesk';

function makeRoom(overrides: Partial<RoomDoc> & { id: string; roomNumber: string }): RoomDoc {
  return {
    floorId: 'floor_1',
    floorNumber: 1,
    categoryId: 'standard',
    housekeepingStatus: 'ready',
    placementTags: ['ground_floor'],
    assignedHousekeeperUid: null,
    housekeepingUpdatedBy: null,
    housekeepingUpdatedAt: null,
    notes: '',
    ...overrides,
  };
}

function makeBooking(
  overrides: Partial<BookingDoc> & { id: string; checkIn: string; checkOut: string },
): BookingDoc {
  return {
    confirmationCode: 'ABC123',
    propertyId: DEFAULT_PROPERTY_ID,
    categoryId: 'standard',
    roomId: null,
    nights: 2,
    adults: 2,
    children: 0,
    guest: {
      fullName: 'Juan Dela Cruz',
      surnameLower: 'dela cruz',
      email: 'juan@example.com',
      phone: '+639171234567',
    },
    status: 'confirmed',
    paymentStatus: 'paid',
    totalCentavos: 700_000,
    paidCentavos: 700_000,
    balanceCentavos: 0,
    currency: 'PHP',
    source: 'front_desk',
    stayTokenHash: 'hash',
    createdByUid: 'staff_1',
    createdAt: null,
    updatedAt: null,
    ...overrides,
  };
}

describe('frontDesk selectors', () => {
  const businessDate = '2026-12-07';

  it('derives board status in priority order: out_of_order > occupied > arriving > dirty > vacant_ready', () => {
    const rOoo = makeRoom({ id: 'r1', roomNumber: '101', housekeepingStatus: 'out_of_order' });
    const rReady = makeRoom({ id: 'r2', roomNumber: '102', housekeepingStatus: 'ready' });
    const rDirty = makeRoom({ id: 'r3', roomNumber: '103', housekeepingStatus: 'dirty' });
    const rCleaning = makeRoom({ id: 'r4', roomNumber: '104', housekeepingStatus: 'cleaning' });

    const bookings: BookingDoc[] = [
      makeBooking({ id: 'b1', roomId: 'r1', status: 'checked_in', checkIn: '2026-12-06', checkOut: '2026-12-08' }),
      makeBooking({ id: 'b2', roomId: 'r2', status: 'checked_in', checkIn: '2026-12-06', checkOut: '2026-12-08' }),
      makeBooking({ id: 'b3', roomId: 'r3', status: 'confirmed', checkIn: '2026-12-07', checkOut: '2026-12-09' }),
    ];

    expect(deriveBoardStatus(rOoo, bookings, businessDate)).toBe('out_of_order');
    expect(deriveBoardStatus(rReady, bookings, businessDate)).toBe('occupied');
    expect(deriveBoardStatus(rDirty, bookings, businessDate)).toBe('arriving');
    expect(deriveBoardStatus(rCleaning, bookings, businessDate)).toBe('dirty');
    expect(deriveBoardStatus(rReady, [], businessDate)).toBe('vacant_ready');
  });

  it('derives front-desk KPIs accurately', () => {
    const rooms = [
      makeRoom({ id: 'r1', roomNumber: '101', housekeepingStatus: 'ready' }),
      makeRoom({ id: 'r2', roomNumber: '102', housekeepingStatus: 'ready' }),
      makeRoom({ id: 'r3', roomNumber: '103', housekeepingStatus: 'dirty' }),
      makeRoom({ id: 'r4', roomNumber: '104', housekeepingStatus: 'out_of_order' }),
    ];
    const bookings = [
      makeBooking({ id: 'b1', roomId: 'r1', status: 'checked_in', checkIn: '2026-12-06', checkOut: '2026-12-08' }),
      makeBooking({ id: 'b2', roomId: null, status: 'confirmed', checkIn: '2026-12-07', checkOut: '2026-12-09' }),
    ];
    expect(deriveFrontDeskKpis(rooms, bookings, businessDate)).toEqual({
      vacantReady: 1,
      occupiedPct: 25,
      arrivingToday: 1,
      needsAttention: 2,
    });
  });

  it('builds 14-day tape chart layout with unassigned top rows and clipping flags', () => {
    const rooms = [
      makeRoom({ id: 'r201', roomNumber: '201', floorNumber: 2, floorId: 'floor_2' }),
      makeRoom({ id: 'r101', roomNumber: '101', floorNumber: 1, floorId: 'floor_1' }),
    ];
    const bookings = [
      makeBooking({
        id: 'b_unassigned',
        roomId: null,
        categoryId: 'deluxe',
        status: 'confirmed',
        checkIn: '2026-12-08',
        checkOut: '2026-12-10',
      }),
      makeBooking({
        id: 'b_clipped',
        roomId: 'r101',
        categoryId: 'standard',
        status: 'checked_in',
        checkIn: '2026-12-05',
        checkOut: '2026-12-25',
      }),
      makeBooking({
        id: 'b_cancelled',
        roomId: 'r201',
        categoryId: 'standard',
        status: 'cancelled',
        checkIn: '2026-12-08',
        checkOut: '2026-12-10',
      }),
    ];

    const layout = buildTapeChartLayout(rooms, bookings, '2026-12-07', 14);
    expect(layout.rows.map((r) => r.rowId)).toEqual(['unassigned:deluxe', 'room:r101', 'room:r201']);
    expect(layout.rows[0]!.bars[0]).toMatchObject({
      bookingId: 'b_unassigned',
      startCol: 1,
      spanCols: 2,
      clippedLeft: false,
      clippedRight: false,
    });
    expect(layout.rows[1]!.bars[0]).toMatchObject({
      bookingId: 'b_clipped',
      startCol: 0,
      spanCols: 14,
      clippedLeft: true,
      clippedRight: true,
    });
    expect(layout.rows[2]!.bars).toHaveLength(0);
  });

  it('generates 6-char Crockford Base32 confirmation codes', () => {
    const code = generateConfirmationCode(new Uint8Array([0, 10, 31, 64, 128, 255]));
    expect(code).toMatch(/^[0-9A-HJKMNP-TV-Z]{6}$/);
    expect(code).toBe('0AZ00Z');
    expect(() => generateConfirmationCode(new Uint8Array([1, 2, 3]))).toThrow(RangeError);
  });
});
