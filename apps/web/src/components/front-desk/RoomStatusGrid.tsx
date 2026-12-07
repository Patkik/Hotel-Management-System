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
      <div className="rounded-lg border border-[#E5E7EB] bg-white p-8 text-center text-sm text-[#4B5563]">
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
            <h2 className="mb-3 text-sm font-semibold text-[#111827]">
              Floor <span className="tabular-nums">{floorNum}</span> — {floorTitle}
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
                    className="flex flex-col justify-between rounded-lg border border-[#E5E7EB] bg-white p-4 text-left transition-colors hover:border-[#0F4C5C] cursor-pointer"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-lg font-semibold text-[#111827] tabular-nums">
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
                      <span className="truncate text-[#4B5563]">{categoryName}</span>
                      {surname ? (
                        <span className="font-semibold text-[#111827]">{surname}</span>
                      ) : null}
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
