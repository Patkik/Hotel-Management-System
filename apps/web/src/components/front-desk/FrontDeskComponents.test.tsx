import '@testing-library/jest-dom/vitest';
import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { BookingDoc, FloorDoc, RoomCategoryDoc, RoomDoc } from '@hms/domain';
import { KpiFilterStrip } from './KpiFilterStrip';
import { FloorPlanMap } from './FloorPlanMap';
import { RoomStatusGrid } from './RoomStatusGrid';

const categories: RoomCategoryDoc[] = [
  {
    id: 'deluxe',
    name: 'Deluxe Queen',
    description: 'Cozy room',
    maxGuests: 2,
    baseRateCentavos: 350000,
    physicalRoomCount: 2,
    amenities: ['WiFi'],
    sortOrder: 1,
  },
];

const rooms: RoomDoc[] = [
  {
    id: 'room-101',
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
    id: 'room-102',
    roomNumber: '102',
    floorId: 'floor-1',
    floorNumber: 1,
    categoryId: 'deluxe',
    housekeepingStatus: 'dirty',
    placementTags: ['near_elevator'],
    assignedHousekeeperUid: null,
    housekeepingUpdatedBy: null,
    housekeepingUpdatedAt: null,
    notes: '',
  },
];

const floor: FloorDoc = {
  id: 'floor-1',
  floorNumber: 1,
  name: 'Ground Floor',
  gridWidth: 800,
  gridHeight: 400,
  gridSize: 20,
  rooms: [
    {
      roomId: 'room-101',
      roomNumber: '101',
      categoryId: 'deluxe',
      x: 40,
      y: 40,
      width: 120,
      height: 80,
      placementTags: ['ground_floor', 'quiet'],
    },
    {
      roomId: 'room-102',
      roomNumber: '102',
      categoryId: 'deluxe',
      x: 180,
      y: 40,
      width: 120,
      height: 80,
      placementTags: ['near_elevator'],
    },
  ],
  elements: [
    {
      id: 'el-lobby',
      kind: 'lobby',
      label: 'Lobby',
      x: 40,
      y: 200,
      width: 260,
      height: 80,
    },
  ],
};

const bookings: BookingDoc[] = [
  {
    id: 'bkg-1',
    confirmationCode: 'ABC123',
    propertyId: 'prop_demo_manila',
    categoryId: 'deluxe',
    roomId: 'room-101',
    checkIn: '2026-12-07',
    checkOut: '2026-12-09',
    nights: 2,
    adults: 2,
    children: 0,
    guest: {
      fullName: 'Juan Dela Cruz',
      surnameLower: 'cruz',
      email: 'juan@example.com',
      phone: '+639171234567',
    },
    status: 'checked_in',
    paymentStatus: 'paid',
    totalCentavos: 700000,
    paidCentavos: 700000,
    balanceCentavos: 0,
    currency: 'PHP',
    source: 'front_desk',
    stayTokenHash: 'hash',
    createdByUid: 'staff-1',
    createdAt: null,
    updatedAt: null,
  },
];

describe('Front Desk UI components', () => {
  it('renders KPI strip and toggles active filter on click', () => {
    const onToggle = vi.fn();
    render(
      <KpiFilterStrip
        rooms={rooms}
        bookings={bookings}
        businessDate="2026-12-07"
        activeFilter="all"
        onFilterChange={onToggle}
      />,
    );

    const occupiedBtn = screen.getByRole('button', { name: /occupied/i });
    fireEvent.click(occupiedBtn);
    expect(onToggle).toHaveBeenCalledWith('occupied');
  });

  it('renders SVG FloorPlanMap with keyboard-accessible room boxes and status labels', () => {
    const onSelectRoom = vi.fn();
    render(
      <FloorPlanMap
        floor={floor}
        rooms={rooms}
        filteredRoomIds={new Set(['room-101', 'room-102'])}
        categories={categories}
        bookings={bookings}
        businessDate="2026-12-07"
        onSelectRoom={onSelectRoom}
      />,
    );

    const room101 = screen.getByRole('button', { name: /Room 101.*Occupied/i });
    fireEvent.keyDown(room101, { key: 'Enter' });
    expect(onSelectRoom).toHaveBeenCalledWith('room-101');
  });

  it('renders RoomStatusGrid with room number, category, status label, and guest surname', () => {
    const onSelectRoom = vi.fn();
    render(
      <RoomStatusGrid
        floors={[floor]}
        rooms={rooms}
        categories={categories}
        bookings={bookings}
        businessDate="2026-12-07"
        onSelectRoom={onSelectRoom}
      />,
    );

    expect(screen.getByText('101')).toBeInTheDocument();
    expect(screen.getByText('Occupied')).toBeInTheDocument();
    expect(screen.getByText('Cruz')).toBeInTheDocument();
    expect(screen.getByText('102')).toBeInTheDocument();
    expect(screen.getByText('Dirty')).toBeInTheDocument();
  });
});
