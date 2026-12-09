'use client';

import React from 'react';
import {
  deriveBoardStatus,
  type BookingDoc,
  type FloorDoc,
  type RoomCategoryDoc,
  type RoomDoc,
} from '@hms/domain';
import {
  BOARD_STATUS_META,
  cn,
  findActiveRoomBooking,
  surnameFromFullName,
} from '@/lib/utils';

interface RoomStatusGridProps {
  floors: readonly FloorDoc[];
  rooms: readonly RoomDoc[];
  categories: readonly RoomCategoryDoc[];
  bookings: readonly BookingDoc[];
  businessDate: string;
  onSelectRoom: (roomId: string) => void;
}

export function RoomStatusGrid({
  floors,
  rooms,
  categories,
  bookings,
  businessDate,
  onSelectRoom,
}: RoomStatusGridProps) {
  const categoryMap = new Map(categories.map((c) => [c.id, c]));
  const floorNameByNumber = new Map(
    floors.map((f) => [f.floorNumber, f.name]),
  );

  const floorNumbers = [...new Set(rooms.map((r) => r.floorNumber))].sort(
    (a, b) => a - b,
  );

  if (rooms.length === 0) {
    return (
      <div className="rounded-lg border border-border-card bg-surface p-8 text-center text-sm text-ink-muted">
        No rooms match the selected filters.
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {floorNumbers.map((floorNum) => {
        const floorRooms = rooms.filter((r) => r.floorNumber === floorNum);
        const floorTitle = floorNameByNumber.get(floorNum) ?? `Floor ${floorNum}`;
        return (
          <section key={floorNum} aria-label={`Floor ${floorNum} rooms`}>
            <h2 className="mb-3 text-sm font-semibold text-ink">
              Floor <span className="tabular-nums">{floorNum}</span>: {floorTitle}
            </h2>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {floorRooms.map((room) => {
                const status = deriveBoardStatus(room, bookings, businessDate);
                const visual = BOARD_STATUS_META[status];
                const categoryName =
                  categoryMap.get(room.categoryId)?.name ?? room.categoryId;
                const activeBooking = findActiveRoomBooking(
                  room.id,
                  bookings,
                  businessDate,
                );
                const surname = activeBooking
                  ? surnameFromFullName(activeBooking.guest.fullName)
                  : '';

                return (
                  <button
                    key={room.id}
                    type="button"
                    onClick={() => onSelectRoom(room.id)}
                    className="flex flex-col justify-between rounded-lg border border-border-strong bg-surface p-4 text-left shadow-[inset_0_-1px_0_rgba(15,35,42,0.12),0_1px_2px_rgba(15,23,42,0.08)] transition-[background-color,border-color,box-shadow,transform] duration-150 hover:border-brand-ink hover:bg-surface-subtle hover:shadow-md hover:-translate-y-0.5 active:translate-y-0 focus-visible:outline-2 focus-visible:outline-brand-ink cursor-pointer"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-lg font-semibold text-ink tabular-nums">
                        {room.roomNumber}
                      </span>
                      <span
                        className={cn(
                          'inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs font-medium',
                          visual.bgClass,
                          visual.textClass,
                          visual.borderClass,
                        )}
                      >
                        <span
                          className={cn('h-1.5 w-1.5 rounded-full', visual.dotClass)}
                          aria-hidden="true"
                        />
                        <span>{visual.label}</span>
                      </span>
                    </div>

                    <div className="mt-3 flex items-center justify-between gap-2 text-xs">
                      <span className="truncate text-ink-muted">{categoryName}</span>
                      <span className="flex items-center gap-1.5">
                        {surname ? (
                          <span className="font-semibold text-ink">{surname}</span>
                        ) : null}
                        <span
                          aria-hidden="true"
                          className="rounded border border-border-card bg-surface-subtle px-1.5 py-0.5 text-[10px] font-semibold text-brand-ink"
                        >
                          Open
                        </span>
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </section>
        );
      })}
    </div>
  );
}
