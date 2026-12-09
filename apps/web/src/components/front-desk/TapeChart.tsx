'use client';

import React, { useState } from 'react';
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from '@dnd-kit/core';
import { CSS } from '@dnd-kit/utilities';
import {
  buildTapeChartLayout,
  type BookingDoc,
  type RoomCategoryDoc,
  type RoomDoc,
  type TapeChartBar,
  type TapeChartRow,
} from '@hms/domain';
import { cn, formatShortDate } from '@/lib/utils';

interface TapeChartProps {
  rooms: readonly RoomDoc[];
  bookings: readonly BookingDoc[];
  categories: readonly RoomCategoryDoc[];
  startDate: string;
  days?: number;
  onSelectBooking: (bookingId: string) => void;
  onMoveRoom: (bookingId: string, targetRoomId: string) => Promise<void>;
}

const BAR_STYLES: Record<BookingDoc['status'], string> = {
  pending_payment:
    'border-[#D97706] bg-[#FFFBEB] text-[#92400E] dark:border-[#FBBF24] dark:bg-[#78350F] dark:text-[#FDE68A]',
  confirmed:
    'border-[#2563EB] bg-[#EFF6FF] text-[#1E40AF] dark:border-[#60A5FA] dark:bg-[#1E3A8A] dark:text-[#BFDBFE]',
  checked_in:
    'border-brand-hover bg-brand text-white',
  checked_out:
    'border-border-card bg-surface-subtle text-ink-muted',
  cancelled:
    'border-[#DC2626] bg-[#FEF2F2] text-[#991B1B] dark:border-[#F87171] dark:bg-[#450A0A] dark:text-[#FCA5A5]',
  no_show:
    'border-border-card bg-surface-subtle text-ink-muted',
};

function DraggableBookingBar({
  bar,
  days,
  onSelectBooking,
}: {
  bar: TapeChartBar;
  days: number;
  onSelectBooking: (bookingId: string) => void;
}) {
  const canMove =
    bar.status === 'confirmed' ||
    bar.status === 'pending_payment' ||
    bar.status === 'checked_in';

  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: `booking:${bar.bookingId}`,
    data: { bookingId: bar.bookingId, fromRoomId: bar.roomId },
    disabled: !canMove,
  });

  const leftPct = (bar.startCol / days) * 100;
  const widthPct = (bar.spanCols / days) * 100;

  const style: React.CSSProperties = {
    left: `calc(${leftPct}% + 2px)`,
    width: `calc(${widthPct}% - 4px)`,
    transform: CSS.Translate.toString(transform),
  };

  return (
    <button
      ref={setNodeRef}
      type="button"
      style={style}
      {...listeners}
      {...attributes}
      onClick={(e) => {
        e.stopPropagation();
        onSelectBooking(bar.bookingId);
      }}
      className={cn(
        'absolute top-1.5 bottom-1.5 flex items-center justify-between gap-1.5 overflow-hidden rounded-md border px-2 text-xs font-semibold shadow-xs transition-[background-color,border-color,box-shadow,transform] hover:brightness-95 focus-visible:outline-2 focus-visible:outline-brand-ink cursor-pointer',
        BAR_STYLES[bar.status],
        isDragging ? 'opacity-40' : 'opacity-100',
      )}
    >
      <span className="truncate">{bar.guestFullName}</span>
      <span className="shrink-0 tabular-nums opacity-85">{bar.confirmationCode}</span>
      <span className="sr-only">
        {' '}
        ({bar.checkIn} to {bar.checkOut})
      </span>
    </button>
  );
}

function DroppableRoomLane({
  row,
  days,
  dateKeys,
  categoryName,
  onSelectBooking,
}: {
  row: TapeChartRow;
  days: number;
  dateKeys: readonly string[];
  categoryName: string;
  onSelectBooking: (bookingId: string) => void;
}) {
  const isRoomRow = row.kind === 'room' && row.room;
  const { isOver, setNodeRef } = useDroppable({
    id: isRoomRow ? `drop-room:${row.room!.id}` : `drop-unassigned:${row.categoryId}`,
    data: { targetRoomId: isRoomRow ? row.room!.id : null },
    disabled: !isRoomRow,
  });

  return (
    <div
      ref={setNodeRef}
      className={cn(
        'flex border-b border-border-divider last:border-b-0',
        row.kind === 'unassigned'
          ? 'bg-[#FFFBEB]/70 dark:bg-[#78350F]/25'
          : 'bg-surface',
        isOver && isRoomRow ? 'bg-brand-soft' : '',
      )}
    >
      {/* Row Header */}
      <div className="flex w-44 shrink-0 flex-col justify-center border-r border-border-divider px-3 py-2">
        {isRoomRow ? (
          <>
            <span className="text-sm font-semibold text-ink tabular-nums">
              Room {row.room!.roomNumber}
            </span>
            <span className="truncate text-xs text-ink-muted">{categoryName}</span>
          </>
        ) : (
          <>
            <span className="text-xs font-semibold text-[#92400E] dark:text-[#FDE68A]">
              Unassigned Arrivals
            </span>
            <span className="truncate text-xs text-ink-muted">{categoryName}</span>
          </>
        )}
      </div>

      {/* 14-day Grid */}
      <div className="relative flex min-h-[46px] flex-1">
        {dateKeys.map((dk) => (
          <div
            key={dk}
            className="flex-1 border-r border-border-divider/70 last:border-r-0"
          />
        ))}
        {row.bars.map((bar) => (
          <DraggableBookingBar
            key={bar.bookingId}
            bar={bar}
            days={days}
            onSelectBooking={onSelectBooking}
          />
        ))}
      </div>
    </div>
  );
}

export function TapeChart({
  rooms,
  bookings,
  categories,
  startDate,
  days = 14,
  onSelectBooking,
  onMoveRoom,
}: TapeChartProps) {
  const [activeBar, setActiveBar] = useState<TapeChartBar | null>(null);

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: 6 },
    }),
    useSensor(KeyboardSensor),
  );

  const layout = buildTapeChartLayout(rooms, bookings, startDate, days);
  const categoryMap = new Map(categories.map((c) => [c.id, c.name]));

  const handleDragStart = (event: DragStartEvent) => {
    const bookingId = event.active.data.current?.['bookingId'] as string | undefined;
    if (!bookingId) return;
    for (const row of layout.rows) {
      const found = row.bars.find((b) => b.bookingId === bookingId);
      if (found) {
        setActiveBar(found);
        break;
      }
    }
  };

  const handleDragEnd = (event: DragEndEvent) => {
    setActiveBar(null);
    const bookingId = event.active.data.current?.['bookingId'] as string | undefined;
    const fromRoomId = event.active.data.current?.['fromRoomId'] as
      | string
      | null
      | undefined;
    const targetRoomId = event.over?.data.current?.['targetRoomId'] as
      | string
      | null
      | undefined;

    if (!bookingId || !targetRoomId || targetRoomId === fromRoomId) {
      return;
    }

    void onMoveRoom(bookingId, targetRoomId);
  };

  return (
    <div className="rounded-lg border border-border-card bg-surface">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-divider px-4 py-3">
        <div>
          <h2 className="text-base font-semibold text-ink">
            14-Day Tape Chart
          </h2>
          <p className="text-xs text-ink-muted">
            Drag unassigned arrivals or bookings onto a room row to assign or move rooms.
          </p>
        </div>
        <span className="tabular-nums text-xs text-ink-muted">
          {layout.startDate} to {layout.endDate}
        </span>
      </div>

      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragStart={handleDragStart}
        onDragEnd={handleDragEnd}
      >
        <div className="overflow-x-auto">
          <div className="min-w-[920px]">
            {/* Date Header */}
            <div className="flex border-b border-border-divider bg-surface-subtle">
              <div className="w-44 shrink-0 border-r border-border-divider px-3 py-2 text-xs font-semibold text-ink-muted">
                Room / Lane
              </div>
              <div className="flex flex-1">
                {layout.dateKeys.map((dk) => (
                  <div
                    key={dk}
                    className="flex-1 border-r border-border-divider/70 px-1 py-2 text-center text-[11px] font-medium text-ink tabular-nums last:border-r-0"
                  >
                    {formatShortDate(dk)}
                  </div>
                ))}
              </div>
            </div>

            {/* Rows */}
            {layout.rows.length === 0 ? (
              <div className="p-8 text-center text-sm text-ink-muted">
                No rooms available for the selected filters.
              </div>
            ) : (
              layout.rows.map((row) => (
                <DroppableRoomLane
                  key={row.rowId}
                  row={row}
                  days={days}
                  dateKeys={layout.dateKeys}
                  categoryName={categoryMap.get(row.categoryId) ?? row.categoryId}
                  onSelectBooking={onSelectBooking}
                />
              ))
            )}
          </div>
        </div>

        <DragOverlay>
          {activeBar ? (
            <div className="rounded-md border border-brand-hover bg-brand px-3 py-1.5 text-xs font-medium text-white shadow-md">
              {activeBar.guestFullName} ({activeBar.confirmationCode})
            </div>
          ) : null}
        </DragOverlay>
      </DndContext>
    </div>
  );
}
