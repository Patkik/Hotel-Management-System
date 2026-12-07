import {
  CROCKFORD_BASE32_ALPHABET,
  type BoardStatus,
  type BookingStatus,
} from './constants';
import type { BookingDoc, RoomDoc } from './contracts';
import { addDays, dateRangesOverlap, parseUtcDateKey } from './stay';

const MS_PER_DAY = 86_400_000;

export type FrontDeskRoomSlice = Pick<RoomDoc, 'id' | 'housekeepingStatus'>;
export type FrontDeskBookingSlice = Pick<
  BookingDoc,
  'roomId' | 'status' | 'checkIn' | 'checkOut'
>;

/**
 * Derives the single front-desk BoardStatus for a room on businessDate.
 * Priority: out_of_order > occupied > arriving > dirty > vacant_ready.
 */
export function deriveBoardStatus(
  room: FrontDeskRoomSlice,
  bookings: readonly FrontDeskBookingSlice[],
  businessDate: string,
): BoardStatus {
  if (room.housekeepingStatus === 'out_of_order') {
    return 'out_of_order';
  }

  const roomBookings = bookings.filter((b) => b.roomId === room.id);

  const isOccupied = roomBookings.some((b) => b.status === 'checked_in');
  if (isOccupied) {
    return 'occupied';
  }

  const isArriving = roomBookings.some(
    (b) =>
      (b.status === 'confirmed' || b.status === 'pending_payment') &&
      b.checkIn <= businessDate &&
      businessDate < b.checkOut,
  );
  if (isArriving) {
    return 'arriving';
  }

  if (room.housekeepingStatus === 'dirty' || room.housekeepingStatus === 'cleaning') {
    return 'dirty';
  }

  return 'vacant_ready';
}

export interface FrontDeskKpis {
  vacantReady: number;
  occupiedPct: number;
  arrivingToday: number;
  needsAttention: number;
}

export function deriveFrontDeskKpis(
  rooms: readonly FrontDeskRoomSlice[],
  bookings: readonly FrontDeskBookingSlice[],
  businessDate: string,
): FrontDeskKpis {
  let vacantReady = 0;
  let occupied = 0;
  let needsAttention = 0;

  for (const room of rooms) {
    const status = deriveBoardStatus(room, bookings, businessDate);
    if (status === 'vacant_ready') {
      vacantReady++;
    } else if (status === 'occupied') {
      occupied++;
    } else if (status === 'dirty' || status === 'out_of_order') {
      needsAttention++;
    }
  }

  const occupiedPct = rooms.length === 0 ? 0 : Math.round((occupied / rooms.length) * 100);

  const arrivingToday = bookings.filter(
    (b) =>
      (b.status === 'confirmed' || b.status === 'pending_payment') &&
      b.checkIn === businessDate,
  ).length;

  return {
    vacantReady,
    occupiedPct,
    arrivingToday,
    needsAttention,
  };
}

export interface TapeChartBar {
  bookingId: string;
  confirmationCode: string;
  guestFullName: string;
  status: BookingStatus;
  categoryId: string;
  roomId: string | null;
  checkIn: string;
  checkOut: string;
  startCol: number;
  spanCols: number;
  clippedLeft: boolean;
  clippedRight: boolean;
}

export interface TapeChartRow {
  rowId: string;
  kind: 'unassigned' | 'room';
  categoryId: string;
  room?: RoomDoc;
  bars: TapeChartBar[];
}

export interface TapeChartLayout {
  startDate: string;
  endDate: string;
  days: number;
  dateKeys: string[];
  rows: TapeChartRow[];
}

export function buildTapeChartLayout(
  rooms: readonly RoomDoc[],
  bookings: readonly BookingDoc[],
  startDate: string,
  days = 14,
): TapeChartLayout {
  if (!Number.isSafeInteger(days) || days < 1) {
    throw new RangeError(`days must be a positive safe integer (got ${days})`);
  }

  const startMs = parseUtcDateKey(startDate);
  const endDate = addDays(startDate, days);
  const dateKeys = Array.from({ length: days }, (_, idx) => addDays(startDate, idx));

  const visibleBookings = bookings.filter(
    (b) =>
      b.status !== 'cancelled' &&
      b.status !== 'no_show' &&
      dateRangesOverlap(b.checkIn, b.checkOut, startDate, endDate),
  );

  const toBar = (b: BookingDoc): TapeChartBar => {
    const clippedLeft = b.checkIn < startDate;
    const clippedRight = b.checkOut > endDate;
    const clampedStart = clippedLeft ? startDate : b.checkIn;
    const clampedEnd = clippedRight ? endDate : b.checkOut;

    const startCol = Math.round((parseUtcDateKey(clampedStart) - startMs) / MS_PER_DAY);
    const endCol = Math.round((parseUtcDateKey(clampedEnd) - startMs) / MS_PER_DAY);
    const spanCols = Math.max(1, endCol - startCol);

    return {
      bookingId: b.id,
      confirmationCode: b.confirmationCode,
      guestFullName: b.guest.fullName,
      status: b.status,
      categoryId: b.categoryId,
      roomId: b.roomId,
      checkIn: b.checkIn,
      checkOut: b.checkOut,
      startCol,
      spanCols,
      clippedLeft,
      clippedRight,
    };
  };

  // Top Unassigned Arrivals lane rows grouped by categoryId ascending
  const unassignedByCategory = new Map<string, TapeChartBar[]>();
  const barsByRoomId = new Map<string, TapeChartBar[]>();

  for (const booking of visibleBookings) {
    const bar = toBar(booking);
    if (booking.roomId === null) {
      const list = unassignedByCategory.get(booking.categoryId) ?? [];
      list.push(bar);
      unassignedByCategory.set(booking.categoryId, list);
    } else {
      const list = barsByRoomId.get(booking.roomId) ?? [];
      list.push(bar);
      barsByRoomId.set(booking.roomId, list);
    }
  }

  const unassignedRows: TapeChartRow[] = [...unassignedByCategory.entries()]
    .sort(([catA], [catB]) => catA.localeCompare(catB))
    .map(([categoryId, bars]) => ({
      rowId: `unassigned:${categoryId}`,
      kind: 'unassigned',
      categoryId,
      bars: bars.sort((a, b) => a.checkIn.localeCompare(b.checkIn)),
    }));

  const sortedRooms = [...rooms].sort((a, b) => {
    if (a.floorNumber !== b.floorNumber) {
      return a.floorNumber - b.floorNumber;
    }
    return a.roomNumber.localeCompare(b.roomNumber, 'en', { numeric: true });
  });

  const roomRows: TapeChartRow[] = sortedRooms.map((room) => ({
    rowId: `room:${room.id}`,
    kind: 'room',
    categoryId: room.categoryId,
    room,
    bars: (barsByRoomId.get(room.id) ?? []).sort((a, b) =>
      a.checkIn.localeCompare(b.checkIn),
    ),
  }));

  return {
    startDate,
    endDate,
    days,
    dateKeys,
    rows: [...unassignedRows, ...roomRows],
  };
}

/**
 * Generates a deterministic 6-character Crockford Base32 confirmation code
 * from at least 6 random bytes.
 */
export function generateConfirmationCode(randomBytes: Uint8Array): string {
  if (randomBytes.length < 6) {
    throw new RangeError(`Expected at least 6 random bytes (got ${randomBytes.length})`);
  }
  let code = '';
  for (let i = 0; i < 6; i++) {
    const idx = randomBytes[i]! & 31;
    code += CROCKFORD_BASE32_ALPHABET[idx]!;
  }
  return code;
}
