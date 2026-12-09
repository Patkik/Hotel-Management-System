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
    bgClass: 'bg-[#ECFDF5] dark:bg-[#064E3B]',
    textClass: 'text-[#065F46] dark:text-[#A7F3D0]',
    borderClass: 'border-[#059669] dark:border-[#34D399]',
    dotClass: 'bg-[#10B981] dark:bg-[#34D399]',
    svgFill: 'var(--hms-status-vacant-bg)',
    svgStroke: 'var(--hms-status-vacant-stroke)',
    svgText: 'var(--hms-status-vacant-ink)',
  },
  occupied: {
    label: 'Occupied',
    bgClass: 'bg-[#EFF6FF] dark:bg-[#1E3A8A]',
    textClass: 'text-[#1E40AF] dark:text-[#BFDBFE]',
    borderClass: 'border-[#2563EB] dark:border-[#60A5FA]',
    dotClass: 'bg-[#3B82F6] dark:bg-[#60A5FA]',
    svgFill: 'var(--hms-status-occupied-bg)',
    svgStroke: 'var(--hms-status-occupied-stroke)',
    svgText: 'var(--hms-status-occupied-ink)',
  },
  arriving: {
    label: 'Arriving',
    bgClass: 'bg-[#FFFBEB] dark:bg-[#78350F]',
    textClass: 'text-[#92400E] dark:text-[#FDE68A]',
    borderClass: 'border-[#D97706] dark:border-[#FBBF24]',
    dotClass: 'bg-[#F59E0B] dark:bg-[#FBBF24]',
    svgFill: 'var(--hms-status-arriving-bg)',
    svgStroke: 'var(--hms-status-arriving-stroke)',
    svgText: 'var(--hms-status-arriving-ink)',
  },
  dirty: {
    label: 'Dirty',
    bgClass: 'bg-[#FFF7ED] dark:bg-[#7C2D12]',
    textClass: 'text-[#9A3412] dark:text-[#FED7AA]',
    borderClass: 'border-[#EA580C] dark:border-[#FB923C]',
    dotClass: 'bg-[#F97316] dark:bg-[#FB923C]',
    svgFill: 'var(--hms-status-dirty-bg)',
    svgStroke: 'var(--hms-status-dirty-stroke)',
    svgText: 'var(--hms-status-dirty-ink)',
  },
  out_of_order: {
    label: 'Out of Order',
    bgClass: 'bg-[#F3F4F6] dark:bg-[#1F2937]',
    textClass: 'text-[#374151] dark:text-[#D1D5DB]',
    borderClass: 'border-[#6B7280] dark:border-[#94A3B8]',
    dotClass: 'bg-[#6B7280] dark:bg-[#94A3B8]',
    svgFill: 'var(--hms-status-ooo-bg)',
    svgStroke: 'var(--hms-status-ooo-stroke)',
    svgText: 'var(--hms-status-ooo-ink)',
  },
};

export const HOUSEKEEPING_STATUS_META: Record<
  HousekeepingStatus,
  { label: string; bgClass: string; textClass: string; borderClass: string }
> = {
  dirty: {
    label: 'Dirty',
    bgClass: 'bg-[#FFF7ED] dark:bg-[#7C2D12]',
    textClass: 'text-[#9A3412] dark:text-[#FED7AA]',
    borderClass: 'border-[#EA580C] dark:border-[#FB923C]',
  },
  cleaning: {
    label: 'Cleaning',
    bgClass: 'bg-[#FFFBEB] dark:bg-[#78350F]',
    textClass: 'text-[#92400E] dark:text-[#FDE68A]',
    borderClass: 'border-[#D97706] dark:border-[#FBBF24]',
  },
  ready: {
    label: 'Ready',
    bgClass: 'bg-[#ECFDF5] dark:bg-[#064E3B]',
    textClass: 'text-[#065F46] dark:text-[#A7F3D0]',
    borderClass: 'border-[#059669] dark:border-[#34D399]',
  },
  out_of_order: {
    label: 'Out of Order',
    bgClass: 'bg-[#F3F4F6] dark:bg-[#1F2937]',
    textClass: 'text-[#374151] dark:text-[#D1D5DB]',
    borderClass: 'border-[#6B7280] dark:border-[#94A3B8]',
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
