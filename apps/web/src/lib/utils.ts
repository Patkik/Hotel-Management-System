import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import {
  deriveBoardStatus,
  type BoardStatus,
  type BookingDoc,
  type HousekeepingStatus,
  type PlacementTag,
  type RoomDoc,
  type TimestampLike,
} from '@hms/domain';

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}

export function snapToGrid(value: number, gridSize = 20): number {
  const safeGrid = gridSize > 0 ? gridSize : 20;
  return Math.max(0, Math.round(value / safeGrid) * safeGrid);
}

export function surnameFromFullName(fullName: string): string {
  const trimmed = fullName.trim();
  if (!trimmed) return '';
  const parts = trimmed.split(/\s+/);
  return parts[parts.length - 1] ?? '';
}

export function timestampToMs(ts: TimestampLike): number | null {
  if (ts == null) return null;
  if (typeof ts === 'number') return ts;
  if (typeof ts === 'string') {
    const parsed = Date.parse(ts);
    return Number.isNaN(parsed) ? null : parsed;
  }
  if (ts instanceof Date) return ts.getTime();
  if (typeof ts === 'object') {
    if (typeof ts.toDate === 'function') {
      return ts.toDate().getTime();
    }
    if (typeof ts.seconds === 'number') {
      return ts.seconds * 1000 + Math.floor((ts.nanoseconds ?? 0) / 1_000_000);
    }
  }
  return null;
}

export function formatShortDate(dateKey: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return dateKey;
  const [, month, day] = dateKey.split('-');
  const months = [
    'Jan',
    'Feb',
    'Mar',
    'Apr',
    'May',
    'Jun',
    'Jul',
    'Aug',
    'Sep',
    'Oct',
    'Nov',
    'Dec',
  ];
  const mIdx = Number(month) - 1;
  return `${months[mIdx] ?? month} ${Number(day)}`;
}

export interface BoardStatusVisual {
  label: string;
  bgClass: string;
  textClass: string;
  borderClass: string;
  dotClass: string;
  svgFill: string;
  svgStroke: string;
  svgText: string;
}

export const BOARD_STATUS_META: Record<BoardStatus, BoardStatusVisual> = {
  vacant_ready: {
    label: 'Vacant Ready',
    bgClass: 'bg-[#ECFDF5]',
    textClass: 'text-[#065F46]',
    borderClass: 'border-[#A7F3D0]',
    dotClass: 'bg-[#10B981]',
    svgFill: '#ECFDF5',
    svgStroke: '#10B981',
    svgText: '#065F46',
  },
  occupied: {
    label: 'Occupied',
    bgClass: 'bg-[#EFF6FF]',
    textClass: 'text-[#1E40AF]',
    borderClass: 'border-[#BFDBFE]',
    dotClass: 'bg-[#3B82F6]',
    svgFill: '#EFF6FF',
    svgStroke: '#3B82F6',
    svgText: '#1E40AF',
  },
  arriving: {
    label: 'Arriving',
    bgClass: 'bg-[#FFFBEB]',
    textClass: 'text-[#92400E]',
    borderClass: 'border-[#FDE68A]',
    dotClass: 'bg-[#F59E0B]',
    svgFill: '#FFFBEB',
    svgStroke: '#F59E0B',
    svgText: '#92400E',
  },
  dirty: {
    label: 'Dirty',
    bgClass: 'bg-[#FFF7ED]',
    textClass: 'text-[#9A3412]',
    borderClass: 'border-[#FED7AA]',
    dotClass: 'bg-[#F97316]',
    svgFill: '#FFF7ED',
    svgStroke: '#F97316',
    svgText: '#9A3412',
  },
  out_of_order: {
    label: 'Out of Order',
    bgClass: 'bg-[#F3F4F6]',
    textClass: 'text-[#374151]',
    borderClass: 'border-[#D1D5DB]',
    dotClass: 'bg-[#6B7280]',
    svgFill: '#F3F4F6',
    svgStroke: '#9CA3AF',
    svgText: '#374151',
  },
};

export const HOUSEKEEPING_STATUS_META: Record<
  HousekeepingStatus,
  { label: string; bgClass: string; textClass: string; borderClass: string }
> = {
  dirty: {
    label: 'Dirty',
    bgClass: 'bg-[#FFF7ED]',
    textClass: 'text-[#9A3412]',
    borderClass: 'border-[#FED7AA]',
  },
  cleaning: {
    label: 'Cleaning',
    bgClass: 'bg-[#FFFBEB]',
    textClass: 'text-[#92400E]',
    borderClass: 'border-[#FDE68A]',
  },
  ready: {
    label: 'Ready',
    bgClass: 'bg-[#ECFDF5]',
    textClass: 'text-[#065F46]',
    borderClass: 'border-[#A7F3D0]',
  },
  out_of_order: {
    label: 'Out of Order',
    bgClass: 'bg-[#F3F4F6]',
    textClass: 'text-[#374151]',
    borderClass: 'border-[#D1D5DB]',
  },
};

export const PLACEMENT_TAG_LABELS: Record<PlacementTag, string> = {
  ground_floor: 'Ground Floor',
  near_elevator: 'Near Elevator',
  quiet: 'Quiet',
  street_side: 'Street Side',
};

export type KpiFilterValue =
  | 'all'
  | 'vacant_ready'
  | 'occupied'
  | 'arriving'
  | 'needs_attention';

export interface BoardFilterInput {
  kpiFilter: KpiFilterValue;
  categoryId: string;
  placementTags: PlacementTag[];
}

export function filterRoomsForBoard(
  rooms: readonly RoomDoc[],
  bookings: readonly BookingDoc[],
  businessDate: string,
  filters: BoardFilterInput,
): RoomDoc[] {
  return rooms.filter((room) => {
    if (filters.categoryId !== 'all' && room.categoryId !== filters.categoryId) {
      return false;
    }
    if (
      filters.placementTags.length > 0 &&
      !filters.placementTags.every((tag) => room.placementTags.includes(tag))
    ) {
      return false;
    }
    if (filters.kpiFilter !== 'all') {
      const status = deriveBoardStatus(room, bookings, businessDate);
      if (filters.kpiFilter === 'needs_attention') {
        return status === 'dirty' || status === 'out_of_order';
      }
      return status === filters.kpiFilter;
    }
    return true;
  });
}

export function findActiveRoomBooking(
  roomId: string,
  bookings: readonly BookingDoc[],
  businessDate: string,
): BookingDoc | null {
  const checkedIn = bookings.find(
    (b) => b.roomId === roomId && b.status === 'checked_in',
  );
  if (checkedIn) return checkedIn;

  const arriving = bookings.find(
    (b) =>
      b.roomId === roomId &&
      (b.status === 'confirmed' || b.status === 'pending_payment') &&
      b.checkIn <= businessDate &&
      businessDate < b.checkOut,
  );
  if (arriving) return arriving;

  const upcoming = bookings
    .filter(
      (b) =>
        b.roomId === roomId &&
        (b.status === 'confirmed' || b.status === 'pending_payment') &&
        b.checkIn > businessDate,
    )
    .sort((a, b) => a.checkIn.localeCompare(b.checkIn));

  return upcoming[0] ?? null;
}

export function getErrorMessage(err: unknown): string {
  if (err && typeof err === 'object') {
    const maybeErr = err as { message?: unknown; details?: unknown; code?: unknown };
    if (typeof maybeErr.message === 'string' && maybeErr.message.trim().length > 0) {
      return maybeErr.message.replace(/^FirebaseError:\s*/i, '');
    }
  }
  return 'An unexpected error occurred. Please try again.';
}

export type DrawerState =
  | { kind: 'closed' }
  | { kind: 'booking'; bookingId: string }
  | { kind: 'room'; roomId: string }
  | { kind: 'new'; prefillRoomId?: string; prefillCategoryId?: string };

export function parseDrawerParam(raw: string | null): DrawerState {
  if (!raw) return { kind: 'closed' };
  if (raw === 'new') return { kind: 'new' };
  if (raw.startsWith('booking:')) {
    const id = raw.slice('booking:'.length).trim();
    return id ? { kind: 'booking', bookingId: id } : { kind: 'closed' };
  }
  if (raw.startsWith('room:')) {
    const id = raw.slice('room:'.length).trim();
    return id ? { kind: 'room', roomId: id } : { kind: 'closed' };
  }
  return { kind: 'closed' };
}
