import '@testing-library/jest-dom/vitest';
import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { HousekeepingAdminClient } from './HousekeepingAdminClient';

const mockAssignHousekeeperRooms = vi.fn();
const mockSetRoomMaintenanceBlock = vi.fn();
const mockClearRoomMaintenanceBlock = vi.fn();
const mockUsePropertyLive = vi.fn();
const mockToastSuccess = vi.fn();
const mockToastError = vi.fn();

vi.mock('@/lib/callables', () => ({
  hmsCallables: {
    assignHousekeeperRooms: (...args: unknown[]) => mockAssignHousekeeperRooms(...args),
    setRoomMaintenanceBlock: (...args: unknown[]) => mockSetRoomMaintenanceBlock(...args),
    clearRoomMaintenanceBlock: (...args: unknown[]) => mockClearRoomMaintenanceBlock(...args),
  },
}));

vi.mock('@/hooks/usePropertyLive', async () => {
  const actual = await vi.importActual<typeof import('@/hooks/usePropertyLive')>(
    '@/hooks/usePropertyLive',
  );
  return {
    ...actual,
    usePropertyLive: (...args: unknown[]) => mockUsePropertyLive(...args),
  };
});

vi.mock('sonner', () => ({
  toast: {
    success: (...args: unknown[]) => mockToastSuccess(...args),
    error: (...args: unknown[]) => mockToastError(...args),
  },
}));

function renderBoard() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <HousekeepingAdminClient propertyId="prop_demo_manila" />
    </QueryClientProvider>,
  );
}

describe('HousekeepingAdminClient', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAssignHousekeeperRooms.mockResolvedValue({
      updatedRoomIds: ['room_102'],
      housekeeperUid: 'hk_demo_ana',
    });
    mockSetRoomMaintenanceBlock.mockResolvedValue({
      roomId: 'room_104',
      nightsBlocked: 2,
    });
    mockClearRoomMaintenanceBlock.mockResolvedValue({
      roomId: 'room_302',
      housekeepingStatus: 'dirty',
    });

    mockUsePropertyLive.mockReturnValue({
      property: {
        id: 'prop_demo_manila',
        name: 'Casa Mabini Boutique Hotel',
        timezone: 'Asia/Manila',
        currency: 'PHP',
        businessDate: '2026-12-08',
        overbookingBuffer: 0,
        useSubramanianDp: false,
        checkInTime: '14:00',
        checkOutTime: '12:00',
      },
      categories: [
        {
          id: 'cat_standard',
          name: 'Standard Mabini',
          description: 'Standard Queen',
          maxGuests: 2,
          baseRateCentavos: 280000,
          physicalRoomCount: 6,
          amenities: ['wifi'],
          sortOrder: 1,
        },
        {
          id: 'cat_deluxe',
          name: 'Deluxe Courtyard',
          description: 'Deluxe Twin',
          maxGuests: 3,
          baseRateCentavos: 420000,
          physicalRoomCount: 5,
          amenities: ['wifi'],
          sortOrder: 2,
        },
      ],
      rooms: [
        {
          id: 'room_102',
          roomNumber: '102',
          floorId: 'floor_1',
          floorNumber: 1,
          categoryId: 'cat_standard',
          housekeepingStatus: 'dirty',
          placementTags: ['ground_floor'],
          assignedHousekeeperUid: null,
          housekeepingUpdatedBy: 'fd_1',
          housekeepingUpdatedAt: new Date('2026-12-08T08:00:00Z'),
          notes: '',
        },
        {
          id: 'room_104',
          roomNumber: '104',
          floorId: 'floor_1',
          floorNumber: 1,
          categoryId: 'cat_deluxe',
          housekeepingStatus: 'ready',
          placementTags: ['ground_floor'],
          assignedHousekeeperUid: 'hk_demo_ana',
          housekeepingUpdatedBy: 'hk_demo_ana',
          housekeepingUpdatedAt: new Date('2026-12-08T07:30:00Z'),
          notes: '',
        },
        {
          id: 'room_302',
          roomNumber: '302',
          floorId: 'floor_3',
          floorNumber: 3,
          categoryId: 'cat_standard',
          housekeepingStatus: 'out_of_order',
          placementTags: ['quiet'],
          assignedHousekeeperUid: null,
          housekeepingUpdatedBy: 'admin_1',
          housekeepingUpdatedAt: new Date('2026-12-08T06:00:00Z'),
          notes: 'AC compressor maintenance',
        },
      ],
      bookings: [
        {
          id: 'bk_rush_102',
          confirmationCode: 'MAB102',
          propertyId: 'prop_demo_manila',
          categoryId: 'cat_standard',
          roomId: 'room_102',
          checkIn: '2026-12-08',
          checkOut: '2026-12-10',
          nights: 2,
          adults: 2,
          children: 0,
          guest: {
            fullName: 'Clara Villanueva',
            surnameLower: 'villanueva',
            email: 'clara@example.ph',
            phone: '+639171234567',
          },
          status: 'confirmed',
          paymentStatus: 'paid',
          totalCentavos: 560000,
          paidCentavos: 560000,
          balanceCentavos: 0,
          currency: 'PHP',
          source: 'front_desk',
          stayTokenHash: 'hash',
          createdByUid: 'fd_1',
          createdAt: new Date('2026-12-08T05:00:00Z'),
          updatedAt: new Date('2026-12-08T05:00:00Z'),
        },
      ],
      roomSchedules: [
        {
          roomId: 'room_302',
          dateKey: '2026-12-08',
          categoryId: 'cat_standard',
          lockType: 'out_of_order',
          bookingId: null,
          holdId: null,
          status: 'blocked',
        },
      ],
      auditLogs: [
        {
          id: 'log_1',
          actorUid: 'admin_1',
          actorRole: 'admin',
          action: 'housekeeping.maintenance_blocked',
          targetPath: 'properties/prop_demo_manila/rooms/room_302',
          metadata: { roomNumber: '302', checkIn: '2026-12-08', checkOut: '2026-12-09' },
          createdAt: new Date('2026-12-08T06:00:00Z'),
        },
      ],
      isLoading: false,
      isFromCache: false,
      error: null,
    });
  });

  it('renders KPI filter cards, filters table rows, and triggers bulk assignment', async () => {
    renderBoard();

    expect(screen.getByText('102')).toBeInTheDocument();
    expect(screen.getByText('104')).toBeInTheDocument();
    expect(screen.getByText('302')).toBeInTheDocument();
    expect(screen.getByText('AC compressor maintenance')).toBeInTheDocument();
    expect(screen.getByText(/housekeeping\.maintenance_blocked/i)).toBeInTheDocument();

    // Filter to Out of Order only via KPI strip button
    fireEvent.click(screen.getByRole('button', { name: /Out of Order/i }));
    expect(screen.queryByText('102')).not.toBeInTheDocument();
    expect(screen.getByText('302')).toBeInTheDocument();

    // Back to All Rooms
    fireEvent.click(screen.getByRole('button', { name: /All Rooms/i }));
    expect(screen.getByText('102')).toBeInTheDocument();

    // Select Room 102 and assign housekeeper
    const checkbox102 = screen.getByRole('checkbox', { name: /Select room 102/i });
    fireEvent.click(checkbox102);

    const assigneeSelect = screen.getByLabelText(/Assign housekeeper/i);
    expect(assigneeSelect).toHaveClass('border-border-strong');
    fireEvent.change(assigneeSelect, { target: { value: 'hk_demo_ana' } });

    fireEvent.click(screen.getByRole('button', { name: /Assign Selected/i }));

    await waitFor(() => {
      expect(mockAssignHousekeeperRooms).toHaveBeenCalledWith(
        expect.objectContaining({
          propertyId: 'prop_demo_manila',
          roomIds: ['room_102'],
          housekeeperUid: 'hk_demo_ana',
        }),
      );
    });
  });

  it('clears an OOO room and opens the maintenance Sheet to block a room', async () => {
    renderBoard();

    fireEvent.click(screen.getByRole('button', { name: /Clear OOO/i }));
    await waitFor(() => {
      expect(mockClearRoomMaintenanceBlock).toHaveBeenCalledWith(
        expect.objectContaining({
          propertyId: 'prop_demo_manila',
          roomId: 'room_302',
          targetStatus: 'dirty',
        }),
      );
    });

    // Open Schedule Maintenance sheet from Room 104 row
    const scheduleButtons = screen.getAllByRole('button', {
      name: /Schedule Maintenance/i,
    });
    fireEvent.click(scheduleButtons[1]!);

    const checkInInput = screen.getByLabelText(/Start Date/i);
    const checkOutInput = screen.getByLabelText(/End Date/i);
    const notesInput = screen.getByLabelText(/Maintenance Notes/i);

    fireEvent.change(checkInInput, { target: { value: '2026-12-08' } });
    fireEvent.change(checkOutInput, { target: { value: '2026-12-10' } });
    fireEvent.change(notesInput, { target: { value: '   ' } });

    fireEvent.click(screen.getByRole('button', { name: /Confirm Maintenance Block/i }));

    await waitFor(() => {
      expect(mockSetRoomMaintenanceBlock).toHaveBeenCalledTimes(1);
    });
    const payload = mockSetRoomMaintenanceBlock.mock.calls[0]![0] as Record<
      string,
      unknown
    >;
    expect(payload).toMatchObject({
      propertyId: 'prop_demo_manila',
      roomId: 'room_104',
      checkIn: '2026-12-08',
      checkOut: '2026-12-10',
    });
    expect(Object.hasOwn(payload, 'notes')).toBe(false);
  });
});
