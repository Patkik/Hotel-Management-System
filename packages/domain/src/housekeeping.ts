import type { HousekeepingStatus } from './constants';
import type {
  RoomCategoryDoc,
  RoomDoc,
  RoomScheduleDoc,
  TimestampLike,
} from './contracts';
import { addDays } from './stay';

export type HousekeepingQueueTab = 'all_dirty' | 'rush' | 'my_rooms';

export interface HousekeepingQueueItem {
  room: RoomDoc;
  isRush: boolean;
  isAssignedToMe: boolean;
}

export interface HousekeepingTurnaroundRow {
  roomId: string;
  roomNumber: string;
  floorNumber: number;
  categoryId: string;
  categoryName: string;
  housekeepingStatus: HousekeepingStatus;
  assignedHousekeeperUid: string | null;
  updatedBy: string | null;
  updatedAtMs: number | null;
  isRush: boolean;
  activeBlockRange: { checkIn: string; checkOut: string } | null;
  notes: string;
}

function compareRooms(a: RoomDoc, b: RoomDoc): number {
  if (a.floorNumber !== b.floorNumber) {
    return a.floorNumber - b.floorNumber;
  }
  return a.roomNumber.localeCompare(b.roomNumber, undefined, { numeric: true });
}

function defaultTimestampToMs(ts: TimestampLike): number | null {
  if (!ts) return null;
  if (ts instanceof Date) return ts.getTime();
  if (typeof ts === 'string') {
    const parsed = Date.parse(ts);
    return Number.isNaN(parsed) ? null : parsed;
  }
  if (typeof ts === 'object') {
    if ('toMillis' in ts && typeof ts.toMillis === 'function') {
      return ts.toMillis();
    }
    if ('seconds' in ts && typeof ts.seconds === 'number') {
      const nanos = 'nanoseconds' in ts && typeof ts.nanoseconds === 'number' ? ts.nanoseconds : 0;
      return ts.seconds * 1000 + Math.floor(nanos / 1_000_000);
    }
  }
  return null;
}

/**
 * Selects and deterministically sorts the mobile housekeeping queue for /hk.
 * Excludes out_of_order rooms (staff-only maintenance) and surfaces rush arrivals first.
 */
export function selectHousekeepingQueue(params: {
  rooms: readonly RoomDoc[];
  rushRoomIds: ReadonlySet<string>;
  currentUid: string | null;
  tab: HousekeepingQueueTab;
}): HousekeepingQueueItem[] {
  const { rooms, rushRoomIds, currentUid, tab } = params;

  const filtered = rooms.filter((room) => {
    if (room.housekeepingStatus === 'out_of_order') {
      return false;
    }
    const isRush = rushRoomIds.has(room.id);
    if (tab === 'rush') {
      return isRush && room.housekeepingStatus !== 'ready';
    }
    if (tab === 'my_rooms') {
      return currentUid !== null && room.assignedHousekeeperUid === currentUid;
    }
    return room.housekeepingStatus === 'dirty' || room.housekeepingStatus === 'cleaning';
  });

  const sorted = [...filtered].sort((a, b) => {
    if (tab === 'my_rooms') {
      const aDone = a.housekeepingStatus === 'ready' ? 1 : 0;
      const bDone = b.housekeepingStatus === 'ready' ? 1 : 0;
      if (aDone !== bDone) return aDone - bDone;
    }
    const aRush = rushRoomIds.has(a.id) ? 0 : 1;
    const bRush = rushRoomIds.has(b.id) ? 0 : 1;
    if (aRush !== bRush) return aRush - bRush;
    return compareRooms(a, b);
  });

  return sorted.map((room) => ({
    room,
    isRush: rushRoomIds.has(room.id),
    isAssignedToMe: currentUid !== null && room.assignedHousekeeperUid === currentUid,
  }));
}

/**
 * Builds deterministic room turnaround audit rows for the /admin/housekeeping Data Table.
 */
export function buildHousekeepingTurnaroundRows(params: {
  rooms: readonly RoomDoc[];
  categories: readonly RoomCategoryDoc[];
  roomSchedules: readonly RoomScheduleDoc[];
  rushRoomIds: ReadonlySet<string>;
  businessDate: string;
  toEpochMs?: (ts: TimestampLike) => number | null;
}): HousekeepingTurnaroundRow[] {
  const {
    rooms,
    categories,
    roomSchedules,
    rushRoomIds,
    businessDate,
    toEpochMs = defaultTimestampToMs,
  } = params;

  const categoryMap = new Map(categories.map((cat) => [cat.id, cat.name]));
  const blockRangeByRoom = new Map<string, { minDate: string; maxDate: string }>();

  for (const sched of roomSchedules) {
    if (
      sched.lockType !== 'out_of_order' ||
      sched.status !== 'blocked' ||
      sched.dateKey < businessDate
    ) {
      continue;
    }
    const existing = blockRangeByRoom.get(sched.roomId);
    if (!existing) {
      blockRangeByRoom.set(sched.roomId, {
        minDate: sched.dateKey,
        maxDate: sched.dateKey,
      });
    } else {
      if (sched.dateKey < existing.minDate) existing.minDate = sched.dateKey;
      if (sched.dateKey > existing.maxDate) existing.maxDate = sched.dateKey;
    }
  }

  return [...rooms].sort(compareRooms).map((room) => {
    const rawRange = blockRangeByRoom.get(room.id);
    const activeBlockRange = rawRange
      ? {
          checkIn: rawRange.minDate,
          checkOut: addDays(rawRange.maxDate, 1),
        }
      : null;

    return {
      roomId: room.id,
      roomNumber: room.roomNumber,
      floorNumber: room.floorNumber,
      categoryId: room.categoryId,
      categoryName: categoryMap.get(room.categoryId) ?? room.categoryId,
      housekeepingStatus: room.housekeepingStatus,
      assignedHousekeeperUid: room.assignedHousekeeperUid,
      updatedBy: room.housekeepingUpdatedBy,
      updatedAtMs: toEpochMs(room.housekeepingUpdatedAt),
      isRush: rushRoomIds.has(room.id),
      activeBlockRange,
      notes: room.notes,
    };
  });
}
