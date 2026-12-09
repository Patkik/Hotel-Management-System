import '@testing-library/jest-dom/vitest';
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type {
  BookingDoc,
  FloorDoc,
  HoldDoc,
  PaymentSessionDoc,
  RoomCategoryDoc,
  RoomDoc,
  RoomScheduleDoc,
  TransactionDoc,
} from '@hms/domain';
import { KpiFilterStrip } from './KpiFilterStrip';
import { FloorPlanMap } from './FloorPlanMap';
import { RoomStatusGrid } from './RoomStatusGrid';
import {
  ArrivalsCheckInDesk,
  getConflictFreeCandidateRooms,
} from './ArrivalsCheckInDesk';

const mockCheckInBooking = vi.fn();
const mockCheckOutBooking = vi.fn();
const mockExtendStay = vi.fn();
const mockRecordPhysicalKeyEvent = vi.fn();
const mockToastSuccess = vi.fn();
const mockToastError = vi.fn();

vi.mock('@/lib/callables', () => ({
  hmsCallables: {
    checkInBooking: (...args: unknown[]) => mockCheckInBooking(...args),
    checkOutBooking: (...args: unknown[]) => mockCheckOutBooking(...args),
    extendStay: (...args: unknown[]) => mockExtendStay(...args),
    recordPhysicalKeyEvent: (...args: unknown[]) => mockRecordPhysicalKeyEvent(...args),
  },
}));

vi.mock('@/lib/firebase', () => ({
  getFirebaseClient: () => ({ db: {} }),
}));

vi.mock('firebase/firestore', async () => {
  const actual = await vi.importActual<typeof import('firebase/firestore')>('firebase/firestore');
  return {
    ...actual,
    doc: vi.fn(() => ({})),
    updateDoc: vi.fn(() => Promise.resolve()),
    serverTimestamp: vi.fn(() => 'SERVER_TS'),
  };
});

vi.mock('sonner', () => ({
  toast: {
    success: (...args: unknown[]) => mockToastSuccess(...args),
    error: (...args: unknown[]) => mockToastError(...args),
  },
}));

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

  it('uses theme-aware SVG variables on FloorPlanMap room boxes and structural elements', () => {
    const { container } = render(
      <FloorPlanMap
        floor={floor}
        rooms={rooms}
        filteredRoomIds={new Set(['room-101', 'room-102'])}
        categories={categories}
        bookings={bookings}
        businessDate="2026-12-07"
        onSelectRoom={vi.fn()}
      />,
    );

    const svg = container.querySelector('svg');
    expect(svg).not.toBeNull();
    const roomTexts = Array.from(container.querySelectorAll('text')).map((t) =>
      t.getAttribute('fill'),
    );
    expect(roomTexts).toContain('var(--hms-svg-text)');
  });
});

describe('ArrivalsCheckInDesk', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCheckInBooking.mockResolvedValue({ bookingId: 'bkg-ready' });
    mockCheckOutBooking.mockResolvedValue({ bookingId: 'bkg-inhouse' });
    mockExtendStay.mockResolvedValue({ bookingId: 'bkg-inhouse' });
    mockRecordPhysicalKeyEvent.mockResolvedValue({
      keyLogId: 'kl-1',
      bookingId: 'bkg-inhouse',
      roomId: 'room-101',
      roomNumber: '101',
      action: 'issued',
      keyCount: 1,
      activeKeyCount: 1,
    });
  });

  const deskCategories: RoomCategoryDoc[] = [
    ...categories,
    {
      id: 'suite',
      name: 'Heritage Suite',
      description: 'Large suite',
      maxGuests: 4,
      baseRateCentavos: 650000,
      physicalRoomCount: 1,
      amenities: ['WiFi'],
      sortOrder: 2,
    },
  ];

  const deskRooms: RoomDoc[] = [
    {
      id: 'room-101',
      roomNumber: '101',
      floorId: 'floor-1',
      floorNumber: 1,
      categoryId: 'deluxe',
      housekeepingStatus: 'ready',
      placementTags: ['ground_floor'],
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
    {
      id: 'room-103',
      roomNumber: '103',
      floorId: 'floor-1',
      floorNumber: 1,
      categoryId: 'deluxe',
      housekeepingStatus: 'ready',
      placementTags: ['quiet'],
      assignedHousekeeperUid: null,
      housekeepingUpdatedBy: null,
      housekeepingUpdatedAt: null,
      notes: '',
    },
    {
      id: 'room-104',
      roomNumber: '104',
      floorId: 'floor-1',
      floorNumber: 1,
      categoryId: 'deluxe',
      housekeepingStatus: 'out_of_order',
      placementTags: [],
      assignedHousekeeperUid: null,
      housekeepingUpdatedBy: null,
      housekeepingUpdatedAt: null,
      notes: 'AC service',
    },
    {
      id: 'room-105',
      roomNumber: '105',
      floorId: 'floor-1',
      floorNumber: 1,
      categoryId: 'deluxe',
      housekeepingStatus: 'ready',
      placementTags: [],
      assignedHousekeeperUid: null,
      housekeepingUpdatedBy: null,
      housekeepingUpdatedAt: null,
      notes: '',
    },
    {
      id: 'room-201',
      roomNumber: '201',
      floorId: 'floor-2',
      floorNumber: 2,
      categoryId: 'suite',
      housekeepingStatus: 'ready',
      placementTags: [],
      assignedHousekeeperUid: null,
      housekeepingUpdatedBy: null,
      housekeepingUpdatedAt: null,
      notes: '',
    },
  ];

  const deskBookings: BookingDoc[] = [
    {
      id: 'bkg-unassigned',
      confirmationCode: 'MAB301',
      propertyId: 'prop_demo_manila',
      categoryId: 'deluxe',
      roomId: null,
      checkIn: '2026-12-07',
      checkOut: '2026-12-09',
      nights: 2,
      adults: 2,
      children: 0,
      guest: {
        fullName: 'Clara Villanueva',
        surnameLower: 'villanueva',
        email: 'clara@example.ph',
        phone: '+639171110001',
      },
      status: 'confirmed',
      paymentStatus: 'paid',
      totalCentavos: 700000,
      paidCentavos: 700000,
      balanceCentavos: 0,
      currency: 'PHP',
      source: 'web_direct',
      stayTokenHash: 'hash1',
      createdByUid: 'staff-1',
      createdAt: null,
      updatedAt: null,
    },
    {
      id: 'bkg-dirty',
      confirmationCode: 'MAB302',
      propertyId: 'prop_demo_manila',
      categoryId: 'deluxe',
      roomId: 'room-102',
      checkIn: '2026-12-07',
      checkOut: '2026-12-08',
      nights: 1,
      adults: 1,
      children: 0,
      guest: {
        fullName: 'Rafael Santos',
        surnameLower: 'santos',
        email: 'rafael@example.ph',
        phone: '+639171110002',
      },
      status: 'confirmed',
      paymentStatus: 'unpaid',
      totalCentavos: 350000,
      paidCentavos: 0,
      balanceCentavos: 350000,
      currency: 'PHP',
      source: 'front_desk',
      stayTokenHash: 'hash2',
      createdByUid: 'staff-1',
      createdAt: null,
      updatedAt: null,
    },
    {
      id: 'bkg-ready',
      confirmationCode: 'MAB303',
      propertyId: 'prop_demo_manila',
      categoryId: 'deluxe',
      roomId: 'room-105',
      checkIn: '2026-12-07',
      checkOut: '2026-12-08',
      nights: 1,
      adults: 2,
      children: 0,
      guest: {
        fullName: 'Elena Bautista',
        surnameLower: 'bautista',
        email: 'elena@example.ph',
        phone: '+639171110003',
      },
      status: 'confirmed',
      paymentStatus: 'paid',
      totalCentavos: 350000,
      paidCentavos: 350000,
      balanceCentavos: 0,
      currency: 'PHP',
      source: 'front_desk',
      stayTokenHash: 'hash3',
      createdByUid: 'staff-1',
      createdAt: null,
      updatedAt: null,
    },
    {
      id: 'bkg-inhouse',
      confirmationCode: 'MAB101',
      propertyId: 'prop_demo_manila',
      categoryId: 'deluxe',
      roomId: 'room-101',
      checkIn: '2026-12-06',
      checkOut: '2026-12-08',
      nights: 2,
      adults: 2,
      children: 0,
      guest: {
        fullName: 'Mateo Mendoza',
        surnameLower: 'mendoza',
        email: 'mateo@example.ph',
        phone: '+639171110004',
      },
      status: 'checked_in',
      paymentStatus: 'paid',
      totalCentavos: 700000,
      paidCentavos: 700000,
      balanceCentavos: 0,
      currency: 'PHP',
      source: 'front_desk',
      stayTokenHash: 'hash4',
      createdByUid: 'staff-1',
      createdAt: null,
      updatedAt: null,
    },
  ];

  const deskSchedules: RoomScheduleDoc[] = [
    // room-101 is occupied on 2026-12-07 by bkg-inhouse -> conflicts with bkg-unassigned
    {
      roomId: 'room-101',
      dateKey: '2026-12-07',
      categoryId: 'deluxe',
      lockType: 'booking',
      bookingId: 'bkg-inhouse',
      holdId: null,
      status: 'checked_in',
    },
    // room-105 has bkg-ready on 2026-12-07 -> conflicts with bkg-unassigned, but ignored for bkg-ready itself
    {
      roomId: 'room-105',
      dateKey: '2026-12-07',
      categoryId: 'deluxe',
      lockType: 'booking',
      bookingId: 'bkg-ready',
      holdId: null,
      status: 'confirmed',
    },
    // room-102 is held on 2026-12-08 -> conflicts with bkg-unassigned (checkIn 07, checkOut 09)
    {
      roomId: 'room-102',
      dateKey: '2026-12-08',
      categoryId: 'deluxe',
      lockType: 'booking',
      bookingId: 'bkg-other',
      holdId: null,
      status: 'confirmed',
    },
  ];

  const deskHolds: HoldDoc[] = [
    {
      id: 'hold_demo_1',
      propertyId: 'prop_demo_manila',
      categoryId: 'deluxe',
      roomId: null,
      checkIn: '2026-12-08',
      checkOut: '2026-12-10',
      channel: 'messenger',
      guestName: 'Andres Bonifacio',
      guestContact: '@andres.b',
      amountCentavos: 700000,
      currency: 'PHP',
      status: 'active',
      paymentSessionId: 'sess_hold_1',
      checkoutUrl: 'https://checkout.example/sess_hold_1',
      bookingId: null,
      expiresAt: Date.now() + 1_800_000,
      createdByUid: 'staff-1',
      createdAt: null,
      updatedAt: null,
    },
  ];

  const deskSessions: PaymentSessionDoc[] = [
    {
      id: 'sess_hold_1',
      propertyId: 'prop_demo_manila',
      targetType: 'hold',
      targetId: 'hold_demo_1',
      provider: 'paymongo',
      paymongoSessionId: 'cs_dev_hold1',
      paymongoPaymentId: null,
      methodHint: 'qrph',
      amountCentavos: 700000,
      currency: 'PHP',
      status: 'pending',
      checkoutUrl: 'https://checkout.example/sess_hold_1',
      idempotencyKey: 'idem_hold_1',
      paidAt: null,
      createdAt: null,
      updatedAt: null,
    },
    {
      id: 'sess_bkg_ready',
      propertyId: 'prop_demo_manila',
      targetType: 'booking',
      targetId: 'bkg-ready',
      provider: 'paymongo',
      paymongoSessionId: 'cs_dev_ready',
      paymongoPaymentId: 'pay_dev_ready123',
      methodHint: 'gcash',
      amountCentavos: 350000,
      currency: 'PHP',
      status: 'paid',
      checkoutUrl: 'https://checkout.example/sess_bkg_ready',
      idempotencyKey: 'idem_ready_1',
      paidAt: new Date('2026-12-07T04:00:00Z'),
      createdAt: null,
      updatedAt: null,
    },
  ];

  const deskTxs: TransactionDoc[] = [
    {
      id: 'tx_ready_1',
      propertyId: 'prop_demo_manila',
      bookingId: 'bkg-ready',
      paymentSessionId: 'sess_bkg_ready',
      type: 'paymongo_payment',
      direction: 'credit',
      amountCentavos: 350000,
      currency: 'PHP',
      providerRef: 'pay_dev_ready123',
      reason: 'PayMongo GCash settlement',
      actorUid: 'webhook',
      createdAt: new Date('2026-12-07T04:00:00Z'),
    },
  ];

  it('filters candidate rooms strictly by category, non-OOO status, and zero roomSchedules overlap', () => {
    const unassigned = deskBookings[0]!;
    const candidates = getConflictFreeCandidateRooms(unassigned, deskRooms, deskSchedules);

    // Only room-103 fits:
    // - room-101 conflicts on 2026-12-07 (bkg-inhouse)
    // - room-102 conflicts on 2026-12-08 (bkg-other)
    // - room-104 is out_of_order
    // - room-105 conflicts on 2026-12-07 (bkg-ready)
    // - room-201 is wrong category ('suite')
    expect(candidates.map((r) => r.id)).toEqual(['room-103']);

    // For bkg-ready (night 2026-12-07 only), its own schedule on room-105 is ignored,
    // room-102 is only scheduled on 2026-12-08 (and dirty, sorted after ready rooms)
    const readyBooking = deskBookings[2]!;
    const readyCandidates = getConflictFreeCandidateRooms(
      readyBooking,
      deskRooms,
      deskSchedules,
    );
    expect(readyCandidates.map((r) => r.id)).toEqual(['room-103', 'room-105', 'room-102']);
  });

  it('renders arrivals, enables Check In only when confirmed + assigned + ready, and opens ReceiptModal', async () => {
    const onOpenBooking = vi.fn();
    const onMoveRoom = vi.fn().mockResolvedValue(undefined);

    render(
      <ArrivalsCheckInDesk
        propertyId="prop_demo_manila"
        actorUid="staff-1"
        businessDate="2026-12-07"
        property={null}
        rooms={deskRooms}
        categories={deskCategories}
        bookings={deskBookings}
        holds={deskHolds}
        roomSchedules={deskSchedules}
        paymentSessions={deskSessions}
        transactions={deskTxs}
        onOpenBooking={onOpenBooking}
        onMoveRoom={onMoveRoom}
      />,
    );

    // Ready & Pending Arrivals section
    const arrivalsSection = screen.getByRole('region', {
      name: /Ready & Pending Arrivals/i,
    });
    expect(within(arrivalsSection).getByText('Clara Villanueva')).toBeInTheDocument();
    expect(within(arrivalsSection).getByText('Rafael Santos')).toBeInTheDocument();
    expect(within(arrivalsSection).getByText('Elena Bautista')).toBeInTheDocument();

    // Unassigned Clara Villanueva row has conflict-free Select with only Room 103
    const claraCard = screen.getByTestId('arrival-card-bkg-unassigned');
    const claraSelect = within(claraCard).getByLabelText(/Assign room for Clara Villanueva/i);
    const options = within(claraSelect)
      .getAllByRole('option')
      .map((opt) => (opt as HTMLOptionElement).value);
    expect(options).toContain('room-103');
    expect(options).not.toContain('room-101');
    expect(options).not.toContain('room-104');
    expect(options).not.toContain('room-201');
    expect(within(claraCard).getByRole('button', { name: 'Check In' })).toBeDisabled();

    // Dirty Rafael Santos row has Mark Ready button and disabled Check In
    const rafaelCard = screen.getByTestId('arrival-card-bkg-dirty');
    expect(within(rafaelCard).getByRole('button', { name: 'Mark Ready' })).toBeEnabled();
    expect(within(rafaelCard).getByRole('button', { name: 'Check In' })).toBeDisabled();

    // Ready Elena Bautista row has enabled Check In and invokes hmsCallables.checkInBooking
    const elenaCard = screen.getByTestId('arrival-card-bkg-ready');
    const checkInBtn = within(elenaCard).getByRole('button', { name: 'Check In' });
    expect(checkInBtn).toBeEnabled();
    fireEvent.click(checkInBtn);

    await waitFor(() => {
      expect(mockCheckInBooking).toHaveBeenCalledWith(
        expect.objectContaining({
          propertyId: 'prop_demo_manila',
          bookingId: 'bkg-ready',
        }),
      );
    });

    // Print Receipt opens ReceiptModal with Casa Mabini TIN and PayMongo reference
    fireEvent.click(within(elenaCard).getByRole('button', { name: 'Print Receipt' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/Philippine Transaction Receipt/i)).toBeInTheDocument();
    expect(within(dialog).getAllByText(/009-482-715-000/).length).toBeGreaterThan(0);
    expect(within(dialog).getAllByText(/pay_dev_ready123/).length).toBeGreaterThan(0);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));

    // In-House Guests section
    const inHouseSection = screen.getByRole('region', { name: /In-House Guests/i });
    expect(within(inHouseSection).getByText('Mateo Mendoza')).toBeInTheDocument();
    expect(within(inHouseSection).getByRole('button', { name: 'Extend +1N' })).toBeEnabled();
    expect(within(inHouseSection).getByRole('button', { name: 'Check Out' })).toBeEnabled();
    fireEvent.click(within(inHouseSection).getByRole('button', { name: 'Open Folio' }));
    expect(onOpenBooking).toHaveBeenCalledWith('bkg-inhouse');

    // Active Holds Awaiting Payment section
    const holdsSection = screen.getByRole('region', {
      name: /Active Holds Awaiting Payment/i,
    });
    expect(within(holdsSection).getByText('Andres Bonifacio')).toBeInTheDocument();
    expect(within(holdsSection).getByRole('link', { name: /Manage Holds/i })).toHaveAttribute(
      'href',
      '/admin/holds',
    );
    fireEvent.click(within(holdsSection).getByRole('button', { name: 'Print Hold Receipt' }));
    const holdDialog = await screen.findByRole('dialog');
    expect(within(holdDialog).getByText(/Andres Bonifacio/)).toBeInTheDocument();
    expect(within(holdDialog).getByText(/cs_dev_hold1/)).toBeInTheDocument();
  });

  it('supports 1-click Registration Card modal and Physical Key Issue/Return actions in ArrivalsCheckInDesk', async () => {
    const bookingsWithKeys: BookingDoc[] = deskBookings.map((b) =>
      b.id === 'bkg-inhouse' ? { ...b, activeKeyCount: 1 } : b,
    );

    render(
      <ArrivalsCheckInDesk
        propertyId="prop_demo_manila"
        actorUid="staff-1"
        businessDate="2026-12-07"
        property={null}
        rooms={deskRooms}
        categories={deskCategories}
        bookings={bookingsWithKeys}
        holds={deskHolds}
        roomSchedules={deskSchedules}
        paymentSessions={deskSessions}
        transactions={deskTxs}
        keyLogs={[]}
        onOpenBooking={vi.fn()}
        onMoveRoom={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    const elenaCard = screen.getByTestId('arrival-card-bkg-ready');
    expect(within(elenaCard).getByText('No Keys Issued')).toBeInTheDocument();
    expect(within(elenaCard).getByRole('button', { name: 'Return Key' })).toBeDisabled();
    fireEvent.click(within(elenaCard).getByRole('button', { name: 'Issue Key' }));

    await waitFor(() => {
      expect(mockRecordPhysicalKeyEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          propertyId: 'prop_demo_manila',
          bookingId: 'bkg-ready',
          action: 'issued',
          keyCount: 1,
        }),
      );
    });

    const mateoCard = screen.getByTestId('inhouse-card-bkg-inhouse');
    expect(within(mateoCard).getByText('Keys Out: 1')).toBeInTheDocument();
    fireEvent.click(within(mateoCard).getByRole('button', { name: 'Return Key' }));

    await waitFor(() => {
      expect(mockRecordPhysicalKeyEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          propertyId: 'prop_demo_manila',
          bookingId: 'bkg-inhouse',
          action: 'returned',
          keyCount: 1,
        }),
      );
    });

    fireEvent.click(within(mateoCard).getByRole('button', { name: 'Registration Card' }));
    const regDialog = await screen.findByRole('dialog');
    expect(
      within(regDialog).getByRole('heading', { name: /Philippine Guest Registration Card/i }),
    ).toBeInTheDocument();
    expect(within(regDialog).getByText('Mateo Mendoza')).toBeInTheDocument();
    expect(within(regDialog).getByText(/Guest Signature/i)).toBeInTheDocument();

    const portal = document.getElementById('hms-print-portal');
    expect(portal).not.toBeNull();
    expect(portal).toHaveAttribute('data-print-receipt-root', 'true');
    expect(portal).toHaveAttribute('data-print-format', 'a4');
  });
});
