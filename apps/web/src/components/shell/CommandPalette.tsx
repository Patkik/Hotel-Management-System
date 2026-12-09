'use client';

import React, { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Command } from 'cmdk';
import {
  BedDouble,
  CalendarPlus,
  ClipboardCheck,
  Clock,
  LayoutGrid,
  Map as MapIcon,
  Search,
} from 'lucide-react';
import type { BookingDoc, RoomDoc } from '@hms/domain';

interface CommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  rooms: readonly RoomDoc[];
  bookings: readonly BookingDoc[];
  canEditFloorPlan: boolean;
  onSelectRoom: (roomId: string) => void;
  onSelectBooking: (bookingId: string) => void;
  onNewBooking: () => void;
}

export function CommandPalette({
  open,
  onOpenChange,
  rooms,
  bookings,
  canEditFloorPlan,
  onSelectRoom,
  onSelectBooking,
  onNewBooking,
}: CommandPaletteProps) {
  const router = useRouter();

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        onOpenChange(!open);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open, onOpenChange]);

  return (
    <Command.Dialog
      open={open}
      onOpenChange={onOpenChange}
      label="Front Desk Command Palette"
      overlayClassName="fixed inset-0 z-50 bg-black/45"
      contentClassName="fixed left-1/2 top-24 z-50 w-[92vw] max-w-lg -translate-x-1/2 overflow-hidden rounded-xl border border-border-card bg-surface text-ink shadow-xl"
    >
      <div className="flex items-center border-b border-border-divider px-3">
        <Search className="mr-2 h-4 w-4 text-ink-muted" aria-hidden="true" />
        <Command.Input
          placeholder="Search room number, confirmation code, guest surname, or action..."
          className="h-11 w-full bg-transparent text-sm text-ink placeholder:text-ink-placeholder focus:outline-none"
        />
      </div>

      <Command.List className="max-h-80 overflow-y-auto p-2 text-sm">
        <Command.Empty className="px-3 py-6 text-center text-sm text-ink-muted">
          No matching rooms, bookings, or actions.
        </Command.Empty>

        <Command.Group
          heading="Quick Actions"
          className="px-2 py-1 text-xs font-medium text-ink-muted"
        >
          <Command.Item
            value="action new booking"
            onSelect={() => {
              onOpenChange(false);
              onNewBooking();
            }}
            className="flex cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-2 text-ink aria-selected:bg-surface-hover aria-selected:text-brand-ink"
          >
            <CalendarPlus className="h-4 w-4" aria-hidden="true" />
            <span>New Booking</span>
          </Command.Item>
          <Command.Item
            value="action front desk board"
            onSelect={() => {
              onOpenChange(false);
              router.push('/admin/front-desk');
            }}
            className="flex cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-2 text-ink aria-selected:bg-surface-hover aria-selected:text-brand-ink"
          >
            <LayoutGrid className="h-4 w-4" aria-hidden="true" />
            <span>Go to Front Desk</span>
          </Command.Item>
          <Command.Item
            value="action holds messenger viber"
            onSelect={() => {
              onOpenChange(false);
              router.push('/admin/holds');
            }}
            className="flex cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-2 text-ink aria-selected:bg-surface-hover aria-selected:text-brand-ink"
          >
            <Clock className="h-4 w-4" aria-hidden="true" />
            <span>Go to Holds Board</span>
          </Command.Item>
          <Command.Item
            value="action night audit shift close z-reading"
            onSelect={() => {
              onOpenChange(false);
              router.push('/admin/audit');
            }}
            className="flex cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-2 text-ink aria-selected:bg-surface-hover aria-selected:text-brand-ink"
          >
            <ClipboardCheck className="h-4 w-4" aria-hidden="true" />
            <span>Go to Night Audit</span>
          </Command.Item>
          {canEditFloorPlan ? (
            <Command.Item
              value="action setup floor plan editor"
              onSelect={() => {
                onOpenChange(false);
                router.push('/admin/setup/floor-plan');
              }}
              className="flex cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-2 text-ink aria-selected:bg-surface-hover aria-selected:text-brand-ink"
            >
              <MapIcon className="h-4 w-4" aria-hidden="true" />
              <span>Go to Floor-Plan Editor</span>
            </Command.Item>
          ) : null}
        </Command.Group>

        {rooms.length > 0 ? (
          <Command.Group
            heading="Rooms"
            className="mt-1 px-2 py-1 text-xs font-medium text-ink-muted"
          >
            {rooms.map((room) => (
              <Command.Item
                key={room.id}
                value={`room ${room.roomNumber} ${room.placementTags.join(' ')}`}
                onSelect={() => {
                  onOpenChange(false);
                  onSelectRoom(room.id);
                }}
                className="flex cursor-pointer items-center justify-between rounded-md px-2.5 py-2 text-ink aria-selected:bg-surface-hover aria-selected:text-brand-ink"
              >
                <span className="flex items-center gap-2">
                  <BedDouble className="h-4 w-4" aria-hidden="true" />
                  <span className="tabular-nums font-medium">Room {room.roomNumber}</span>
                </span>
                <span className="text-xs text-ink-muted">
                  Floor <span className="tabular-nums">{room.floorNumber}</span>
                </span>
              </Command.Item>
            ))}
          </Command.Group>
        ) : null}

        {bookings.length > 0 ? (
          <Command.Group
            heading="Bookings"
            className="mt-1 px-2 py-1 text-xs font-medium text-ink-muted"
          >
            {bookings.slice(0, 25).map((booking) => (
              <Command.Item
                key={booking.id}
                value={`booking ${booking.confirmationCode} ${booking.guest.fullName}`}
                onSelect={() => {
                  onOpenChange(false);
                  onSelectBooking(booking.id);
                }}
                className="flex cursor-pointer items-center justify-between rounded-md px-2.5 py-2 text-ink aria-selected:bg-surface-hover aria-selected:text-brand-ink"
              >
                <span>
                  <span className="font-medium">{booking.guest.fullName}</span>
                  <span className="ml-2 tabular-nums text-xs text-ink-muted">
                    {booking.confirmationCode}
                  </span>
                </span>
                <span className="tabular-nums text-xs text-ink-muted">
                  {booking.checkIn}
                </span>
              </Command.Item>
            ))}
          </Command.Group>
        ) : null}
      </Command.List>
    </Command.Dialog>
  );
}
