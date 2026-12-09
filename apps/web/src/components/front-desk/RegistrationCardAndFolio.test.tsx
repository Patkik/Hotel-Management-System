import '@testing-library/jest-dom/vitest';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import {
  buildGuestRegistrationCard,
  PHILIPPINE_HOTEL_STAY_TERMS,
  type BookingDoc,
  type KeyLogDoc,
  type NightAuditDayDoc,
  type PaymentSessionDoc,
  type RoomCategoryDoc,
  type RoomDoc,
  type TransactionDoc,
} from '@hms/domain';
import { PrintableRegistrationCard } from './PrintableRegistrationCard';
import { RegistrationCardModal } from './RegistrationCardModal';
import { FrontDeskDrawers } from './FrontDeskDrawers';

const mockAddFolioExtra = vi.fn();
const mockAdjustFolioExtra = vi.fn();
const mockRecordPhysicalKeyEvent = vi.fn();
const mockCreatePaymentSession = vi.fn();
const mockToastSuccess = vi.fn();
const mockToastError = vi.fn();

vi.mock('@/lib/callables', () => ({
  hmsCallables: {
    addFolioExtra: (...args: unknown[]) => mockAddFolioExtra(...args),
    adjustFolioExtra: (...args: unknown[]) => mockAdjustFolioExtra(...args),
    recordPhysicalKeyEvent: (...args: unknown[]) => mockRecordPhysicalKeyEvent(...args),
    createPaymentSession: (...args: unknown[]) => mockCreatePaymentSession(...args),
  },
}));

vi.mock('@/lib/firebase', () => ({
  getFirebaseClient: () => ({ db: {} }),
  isEmulatorMode: () => true,
}));

vi.mock('sonner', () => ({
  toast: {
    success: (...args: unknown[]) => mockToastSuccess(...args),
    error: (...args: unknown[]) => mockToastError(...args),
  },
}));

afterEach(() => {
  cleanup();
  document.getElementById('hms-print-portal')?.remove();
  vi.clearAllMocks();
});

const categories: RoomCategoryDoc[] = [
  {
    id: 'cat_standard',
    name: 'Standard Mabini',
    description: 'Cozy heritage room',
    maxGuests: 2,
    baseRateCentavos: 280_000,
    physicalRoomCount: 4,
    amenities: ['WiFi'],
    sortOrder: 1,
  },
];

const rooms: RoomDoc[] = [
  {
    id: 'room_101',
    roomNumber: '101',
    floorId: 'floor_1',
    floorNumber: 1,
    categoryId: 'cat_standard',
    housekeepingStatus: 'ready',
    placementTags: ['ground_floor', 'quiet'],
    assignedHousekeeperUid: null,
    housekeepingUpdatedBy: null,
    housekeepingUpdatedAt: null,
    notes: '',
  },
];

function makeBooking(overrides: Partial<BookingDoc> = {}): BookingDoc {
  return {
    id: 'bkg_mab101',
    confirmationCode: 'MAB101',
    propertyId: 'prop_demo_manila',
    categoryId: 'cat_standard',
    roomId: 'room_101',
    checkIn: '2026-12-07',
    checkOut: '2026-12-09',
    nights: 2,
    adults: 2,
    children: 0,
    placementPreference: ['quiet'],
    guest: {
      fullName: 'Mateo Mendoza',
      surnameLower: 'mendoza',
      email: 'mateo@example.ph',
      phone: '+639171010101',
    },
    status: 'checked_in',
    paymentStatus: 'partially_paid',
    totalCentavos: 640_000,
    paidCentavos: 560_000,
    balanceCentavos: 80_000,
    extrasTotalCentavos: 80_000,
    folioExtras: [
      {
        id: 'extra_1',
        category: 'extra_bed',
        label: 'Extra Bed (Per Night)',
        unitPriceCentavos: 80_000,
        quantity: 1,
        totalCentavos: 80_000,
        businessDate: '2026-12-07',
        status: 'active',
        addedByUid: 'staff_1',
        createdAtMs: 1_765_152_000_000,
        updatedAtMs: 1_765_152_000_000,
      },
    ],
    activeKeyCount: 1,
    lastKeyActionAtMs: 1_765_152_000_000,
    currency: 'PHP',
    source: 'front_desk',
    stayTokenHash: 'hash',
    createdByUid: 'staff_1',
    createdAt: null,
    updatedAt: null,
    ...overrides,
  };
}

const sampleKeyLogs: KeyLogDoc[] = [
  {
    id: 'kl_1',
    propertyId: 'prop_demo_manila',
    bookingId: 'bkg_mab101',
    roomId: 'room_101',
    roomNumber: '101',
    guestName: 'Mateo Mendoza',
    confirmationCode: 'MAB101',
    action: 'issued',
    keyCount: 1,
    keyTag: 'Brass Key #101A',
    notes: 'Check-in key handoff',
    actorUid: 'staff_1',
    businessDate: '2026-12-07',
    createdAt: 1_765_152_000_000,
  },
];

describe('PrintableRegistrationCard & RegistrationCardModal', () => {
  it('renders Philippine guest registration card with guest details, stay terms, key custody, and signature lines', () => {
    const booking = makeBooking();
    const dto = buildGuestRegistrationCard({
      booking,
      categoryName: 'Standard Mabini',
      roomNumber: '101',
      issuedAtMs: 1_765_152_000_000,
    });

    const { container } = render(<PrintableRegistrationCard card={dto} />);
    expect(screen.getByText('Casa Mabini Boutique Hotel')).toBeInTheDocument();
    expect(screen.getByText('RC-MAB101')).toBeInTheDocument();
    expect(screen.getByText('Mateo Mendoza')).toBeInTheDocument();
    expect(screen.getByText('Room 101')).toBeInTheDocument();
    expect(screen.getByText('Standard Mabini')).toBeInTheDocument();
    expect(screen.getByText(PHILIPPINE_HOTEL_STAY_TERMS[0]!)).toBeInTheDocument();
    expect(screen.getByText(/Guest Signature/i)).toBeInTheDocument();
    expect(screen.getByText(/Front Desk Clerk/i)).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/senior citizen|pwd discount|12% vat|vatable/i);
  });

  it('mounts RegistrationCardModal into #hms-print-portal as A4, prints, and cleans up on close', () => {
    const dto = buildGuestRegistrationCard({
      booking: makeBooking(),
      categoryName: 'Standard Mabini',
      roomNumber: '101',
      issuedAtMs: 1_765_152_000_000,
    });
    const onOpenChange = vi.fn();
    const printSpy = vi.spyOn(window, 'print').mockImplementation(() => {});

    const { rerender } = render(
      <RegistrationCardModal open={true} onOpenChange={onOpenChange} card={dto} />,
    );

    const dialog = screen.getByRole('dialog');
    expect(dialog).toBeInTheDocument();
    const portal = document.getElementById('hms-print-portal');
    expect(portal).not.toBeNull();
    expect(portal).toHaveAttribute('data-print-receipt-root', 'true');
    expect(portal).toHaveAttribute('data-print-format', 'a4');
    expect(within(portal!).getByText('RC-MAB101')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /print registration card/i }));
    expect(printSpy).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: /^close$/i }));
    expect(onOpenChange).toHaveBeenCalledWith(false);

    rerender(
      <RegistrationCardModal open={false} onOpenChange={onOpenChange} card={dto} />,
    );
    expect(document.getElementById('hms-print-portal')).toBeNull();
  });
});

describe('FrontDeskDrawers — Folio Extras, Physical Key Log, Registration Card & Checked-Out Settlement', () => {
  beforeEach(() => {
    mockAddFolioExtra.mockResolvedValue({
      bookingId: 'bkg_mab101',
      extrasTotalCentavos: 115_000,
      totalCentavos: 675_000,
      paidCentavos: 560_000,
      balanceCentavos: 115_000,
      balanceDueCentavos: 115_000,
      paymentStatus: 'partially_paid',
    });
    mockAdjustFolioExtra.mockResolvedValue({
      bookingId: 'bkg_mab101',
      extrasTotalCentavos: 0,
      totalCentavos: 560_000,
      paidCentavos: 560_000,
      balanceCentavos: 0,
      balanceDueCentavos: 0,
      paymentStatus: 'paid',
    });
    mockRecordPhysicalKeyEvent.mockResolvedValue({
      keyLogId: 'kl_2',
      bookingId: 'bkg_mab101',
      roomId: 'room_101',
      roomNumber: '101',
      action: 'issued',
      keyCount: 1,
      activeKeyCount: 2,
    });
    mockCreatePaymentSession.mockResolvedValue({
      sessionId: 'sess_new',
      paymongoSessionId: 'cs_dev_new',
      checkoutUrl: '/dev/paymongo-simulator/sess_new',
      amountCentavos: 80_000,
      currency: 'PHP',
      status: 'pending',
    });
  });

  it('adds a custom folio extra in integer PHP centavos, adjusts/voids existing extras, and issues/returns physical keys', async () => {
    const booking = makeBooking();
    const transactions: TransactionDoc[] = [];
    const paymentSessions: PaymentSessionDoc[] = [];

    render(
      <FrontDeskDrawers
        drawer={{ kind: 'booking', bookingId: booking.id }}
        onClose={vi.fn()}
        onOpenDrawerParam={vi.fn()}
        propertyId="prop_demo_manila"
        businessDate="2026-12-07"
        actorUid="staff_1"
        role="front_desk"
        rooms={rooms}
        categories={categories}
        bookings={[booking]}
        paymentSessions={paymentSessions}
        transactions={transactions}
        keyLogs={sampleKeyLogs}
        auditDays={[]}
        onMoveRoom={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    // Split folio summary displays Room Stay Charges + Extras & Incidentals
    expect(screen.getByText('Room Stay Charges')).toBeInTheDocument();
    expect(screen.getByText('Extras & Incidentals')).toBeInTheDocument();
    expect(screen.getAllByText('Extra Bed (Per Night)').length).toBeGreaterThan(0);

    // Add a custom folio extra with integer centavo parsing (₱350.50 -> 35050 centavos, qty 2)
    fireEvent.change(screen.getByLabelText(/Extra Category/i), {
      target: { value: 'other' },
    });
    fireEvent.change(screen.getByLabelText(/Description/i), {
      target: { value: 'Bottled Wine' },
    });
    fireEvent.change(screen.getByLabelText(/Unit Price \(PHP\)/i), {
      target: { value: '350.50' },
    });
    fireEvent.change(screen.getByLabelText(/^Quantity$/i), {
      target: { value: '2' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Add Extra/i }));

    await waitFor(() => {
      expect(mockAddFolioExtra).toHaveBeenCalledWith(
        expect.objectContaining({
          propertyId: 'prop_demo_manila',
          bookingId: 'bkg_mab101',
          category: 'other',
          label: 'Bottled Wine',
          unitPriceCentavos: 35050,
          quantity: 2,
          businessDate: '2026-12-07',
        }),
      );
    });

    // Adjust existing extra quantity +1
    fireEvent.click(screen.getByRole('button', { name: /\+1 Qty/i }));
    await waitFor(() => {
      expect(mockAdjustFolioExtra).toHaveBeenCalledWith(
        expect.objectContaining({
          propertyId: 'prop_demo_manila',
          bookingId: 'bkg_mab101',
          extraId: 'extra_1',
          action: 'update',
          quantity: 2,
        }),
      );
    });

    // Void existing extra
    fireEvent.click(screen.getByRole('button', { name: /Void Extra/i }));
    await waitFor(() => {
      expect(mockAdjustFolioExtra).toHaveBeenCalledWith(
        expect.objectContaining({
          propertyId: 'prop_demo_manila',
          bookingId: 'bkg_mab101',
          extraId: 'extra_1',
          action: 'void',
        }),
      );
    });

    // Physical Key Log section shows active key count & recent log entry
    expect(screen.getByText(/Brass Key #101A/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^Issue Key$/i }));
    await waitFor(() => {
      expect(mockRecordPhysicalKeyEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          propertyId: 'prop_demo_manila',
          bookingId: 'bkg_mab101',
          action: 'issued',
          keyCount: 1,
        }),
      );
    });

    // 1-click Registration Card button opens RegistrationCardModal
    fireEvent.click(screen.getByRole('button', { name: /Registration Card/i }));
    const cardNumberMatches = await screen.findAllByText('RC-MAB101');
    expect(cardNumberMatches.length).toBeGreaterThanOrEqual(1);
    const portal = document.getElementById('hms-print-portal');
    expect(portal).not.toBeNull();
    expect(within(portal!).getByText('RC-MAB101')).toBeInTheDocument();
  });

  it('locks folio extra mutations when current business day is locked and allows PayMongo settlement for checked_out balances', async () => {
    const checkedOutBooking = makeBooking({
      status: 'checked_out',
      balanceCentavos: 80_000,
    });
    const lockedAuditDay: NightAuditDayDoc = {
      id: '2026-12-07',
      propertyId: 'prop_demo_manila',
      businessDate: '2026-12-07',
      status: 'locked',
      cutoffTime: '18:00',
      flaggedNoShowBookingIds: [],
      autoMarkedNoShowBookingIds: [],
      unsettledCheckedOutBookingIds: [checkedOutBooking.id],
      unsettledCheckedOutTotalCentavos: 80_000,
      flashReport: {
        businessDate: '2026-12-07',
        zReadingNumber: 'Z-PROPDEMOMANILA-20261207',
        header: {
          propertyName: 'Casa Mabini Boutique Hotel',
          tin: '009-482-715-000',
          address: '1420 A. Mabini St., Ermita, Manila 1000',
          phone: '+63 2 8555 0142',
        },
        totalPhysicalRooms: 10,
        outOfOrderRooms: 0,
        occupiedRooms: 0,
        occupancyBps: 0,
        arrivalsCount: 0,
        departuresCount: 1,
        noShowCount: 0,
        roomChargesCentavos: 560_000,
        folioExtrasCentavos: 80_000,
        totalChargesCentavos: 640_000,
        paymentsByMethod: {
          qrph: 560_000,
          gcash: 0,
          maya: 0,
          card: 0,
          checkout_session: 0,
        },
        grossPaymentsCentavos: 560_000,
        refundsCentavos: 0,
        netCollectionsCentavos: 560_000,
        unsettledCheckedOutCount: 1,
        unsettledCheckedOutTotalCentavos: 80_000,
        openReceivablesCentavos: 80_000,
        generatedAtMs: 1_765_152_000_000,
      },
      rolloverMaterializedDocs: 90,
      nextBusinessDate: '2026-12-08',
      closedByUid: 'staff_1',
      closedAt: null,
      createdAt: null,
      updatedAt: null,
    };

    render(
      <FrontDeskDrawers
        drawer={{ kind: 'booking', bookingId: checkedOutBooking.id }}
        onClose={vi.fn()}
        onOpenDrawerParam={vi.fn()}
        propertyId="prop_demo_manila"
        businessDate="2026-12-07"
        actorUid="staff_1"
        role="front_desk"
        rooms={rooms}
        categories={categories}
        bookings={[checkedOutBooking]}
        paymentSessions={[]}
        transactions={[]}
        keyLogs={[]}
        auditDays={[lockedAuditDay]}
        onMoveRoom={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    expect(screen.getByText(/Business day 2026-12-07 is locked/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Add Extra/i })).toBeDisabled();

    // Switch to PayMongo tab and verify Create PayMongo Link is enabled on checked_out booking with balance > 0
    const paymongoTab = screen.getByRole('tab', { name: 'PayMongo' });
    fireEvent.mouseDown(paymongoTab);
    fireEvent.click(paymongoTab);

    const createLinkBtn = await screen.findByRole('button', {
      name: /Create PayMongo Link \(₱800\.00\)/i,
    });
    expect(createLinkBtn).toBeEnabled();
    fireEvent.click(createLinkBtn);

    await waitFor(() => {
      expect(mockCreatePaymentSession).toHaveBeenCalledWith(
        expect.objectContaining({
          propertyId: 'prop_demo_manila',
          targetType: 'booking',
          targetId: checkedOutBooking.id,
          amountCentavos: 80_000,
        }),
      );
    });
  });
});
