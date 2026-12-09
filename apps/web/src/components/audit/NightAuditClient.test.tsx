import '@testing-library/jest-dom/vitest';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type {
  CloseNightAuditResponse,
  GetNightAuditPreviewResponse,
  NightAuditDayDoc,
  NightAuditFlashSummary,
  PropertyDoc,
} from '@hms/domain';
import type { LivePropertyData } from '@/hooks/usePropertyLive';
import { PrintableZReading } from './PrintableZReading';
import { ZReadingModal } from './ZReadingModal';
import { NightAuditClient } from './NightAuditClient';

const mockGetNightAuditPreview = vi.fn();
const mockCloseNightAudit = vi.fn();
const mockMarkNoShowBooking = vi.fn();
const mockCreatePaymentSession = vi.fn();
const mockToastSuccess = vi.fn();
const mockToastError = vi.fn();

vi.mock('@/lib/callables', () => ({
  hmsCallables: {
    getNightAuditPreview: (...args: unknown[]) => mockGetNightAuditPreview(...args),
    closeNightAudit: (...args: unknown[]) => mockCloseNightAudit(...args),
    markNoShowBooking: (...args: unknown[]) => mockMarkNoShowBooking(...args),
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

function makeFlashSummary(
  overrides: Partial<NightAuditFlashSummary> = {},
): NightAuditFlashSummary {
  return {
    businessDate: '2026-12-07',
    zReadingNumber: 'Z-PROPDEMOMANILA-20261207',
    header: {
      propertyName: 'Casa Mabini Boutique Hotel',
      tin: '009-482-715-000',
      address: '1420 A. Mabini St., Ermita, Manila 1000',
      phone: '+63 2 8555 0142',
      email: 'concierge@casamabini.ph',
    },
    totalPhysicalRooms: 10,
    outOfOrderRooms: 1,
    occupiedRooms: 7,
    occupancyBps: 7000,
    arrivalsCount: 4,
    departuresCount: 3,
    noShowCount: 1,
    roomChargesCentavos: 1_450_000,
    folioExtrasCentavos: 195_000,
    totalChargesCentavos: 1_645_000,
    paymentsByMethod: {
      qrph: 800_000,
      gcash: 350_000,
      maya: 150_000,
      card: 200_000,
      checkout_session: 50_000,
    },
    grossPaymentsCentavos: 1_550_000,
    refundsCentavos: 50_000,
    netCollectionsCentavos: 1_500_000,
    unsettledCheckedOutCount: 1,
    unsettledCheckedOutTotalCentavos: 80_000,
    openReceivablesCentavos: 180_000,
    generatedAtMs: 1_765_152_000_000,
    ...overrides,
  };
}

function makeProperty(businessDate = '2026-12-07'): PropertyDoc {
  return {
    id: 'prop_demo_manila',
    name: 'Casa Mabini Boutique Hotel',
    timezone: 'Asia/Manila',
    currency: 'PHP',
    businessDate,
    overbookingBuffer: 0,
    useSubramanianDp: false,
    nightAuditCutoffTime: '18:00',
    checkInTime: '14:00',
    checkOutTime: '12:00',
    tin: '009-482-715-000',
    address: '1420 A. Mabini St., Ermita, Manila 1000',
    phone: '+63 2 8555 0142',
    email: 'concierge@casamabini.ph',
    createdAt: null,
    updatedAt: null,
  };
}

function makeLiveData(
  overrides: Partial<LivePropertyData> = {},
): LivePropertyData {
  return {
    property: makeProperty(),
    categories: [
      {
        id: 'cat_standard',
        name: 'Standard Mabini',
        description: 'Heritage room',
        maxGuests: 2,
        baseRateCentavos: 280_000,
        physicalRoomCount: 6,
        amenities: ['WiFi'],
        sortOrder: 1,
      },
    ],
    floors: [],
    rooms: [
      {
        id: 'room_101',
        roomNumber: '101',
        floorId: 'floor_1',
        floorNumber: 1,
        categoryId: 'cat_standard',
        housekeepingStatus: 'ready',
        placementTags: ['quiet'],
        assignedHousekeeperUid: null,
        housekeepingUpdatedBy: null,
        housekeepingUpdatedAt: null,
        notes: '',
      },
    ],
    roomSchedules: [],
    availability: [],
    bookings: [],
    holds: [],
    paymentSessions: [],
    transactions: [],
    rateCalendars: [],
    ratePlans: [],
    auditLogs: [],
    auditDays: [],
    keyLogs: [],
    isFromCache: false,
    isOffline: false,
    isLoading: false,
    syncError: null,
    ...overrides,
  };
}

function makePreview(
  overrides: Partial<GetNightAuditPreviewResponse> = {},
): GetNightAuditPreviewResponse {
  return {
    propertyId: 'prop_demo_manila',
    businessDate: '2026-12-07',
    status: 'open',
    cutoffTime: '18:00',
    currentManilaTime: '21:15',
    isPastCutoff: true,
    noShowCandidates: [
      {
        bookingId: 'bkg_noshow_1',
        confirmationCode: 'MAB201',
        guestName: 'Clara Santos',
        categoryId: 'cat_standard',
        roomId: 'room_101',
        checkIn: '2026-12-07',
        checkOut: '2026-12-09',
        totalCentavos: 560_000,
        paidCentavos: 280_000,
        balanceCentavos: 280_000,
        pastCutoff: true,
      },
      {
        bookingId: 'bkg_future_cutoff',
        confirmationCode: 'MAB209',
        guestName: 'Diego Reyes',
        categoryId: 'cat_standard',
        roomId: null,
        checkIn: '2026-12-07',
        checkOut: '2026-12-08',
        totalCentavos: 280_000,
        paidCentavos: 0,
        balanceCentavos: 280_000,
        pastCutoff: false,
      },
    ],
    unsettledCheckedOuts: [
      {
        bookingId: 'bkg_unsettled_1',
        confirmationCode: 'MAB104',
        guestName: 'Elena Cruz',
        categoryId: 'cat_standard',
        roomId: 'room_101',
        checkIn: '2026-12-05',
        checkOut: '2026-12-07',
        totalCentavos: 640_000,
        paidCentavos: 560_000,
        balanceCentavos: 80_000,
        paymentStatus: 'partially_paid',
      },
    ],
    flashReport: makeFlashSummary(),
    lockedAuditDay: null,
    ...overrides,
  };
}

function makeLockedDay(businessDate = '2026-12-06'): NightAuditDayDoc {
  return {
    id: businessDate,
    propertyId: 'prop_demo_manila',
    businessDate,
    status: 'locked',
    cutoffTime: '18:00',
    flaggedNoShowBookingIds: ['bkg_old_ns'],
    autoMarkedNoShowBookingIds: ['bkg_old_ns'],
    unsettledCheckedOutBookingIds: [],
    unsettledCheckedOutTotalCentavos: 0,
    flashReport: makeFlashSummary({
      businessDate,
      zReadingNumber: `Z-PROPDEMOMANILA-${businessDate.replace(/-/g, '')}`,
      roomChargesCentavos: 900_000,
      folioExtrasCentavos: 60_000,
      totalChargesCentavos: 960_000,
      grossPaymentsCentavos: 960_000,
      refundsCentavos: 0,
      netCollectionsCentavos: 960_000,
      unsettledCheckedOutCount: 0,
      unsettledCheckedOutTotalCentavos: 0,
      occupancyBps: 6000,
    }),
    rolloverMaterializedDocs: 90,
    nextBusinessDate: '2026-12-07',
    closedByUid: 'staff_owner',
    closedAt: 1_765_065_600_000,
    createdAt: 1_765_065_600_000,
    updatedAt: 1_765_065_600_000,
  };
}

describe('PrintableZReading & ZReadingModal', () => {
  it('renders integer-PHP reconciliation totals on A4 and 80mm thermal layouts without VAT/SC/PWD text', () => {
    const flash = makeFlashSummary();

    const { container, rerender } = render(
      <PrintableZReading flash={flash} format="a4" status="open" />,
    );

    expect(screen.getByText('Casa Mabini Boutique Hotel')).toBeInTheDocument();
    expect(screen.getByText('Z-PROPDEMOMANILA-20261207')).toBeInTheDocument();
    expect(screen.getByText('₱14,500.00')).toBeInTheDocument();
    expect(screen.getByText('₱1,950.00')).toBeInTheDocument();
    expect(screen.getByText('₱16,450.00')).toBeInTheDocument();
    expect(screen.getByText('₱8,000.00')).toBeInTheDocument();
    expect(screen.getByText('₱15,000.00')).toBeInTheDocument();
    expect(screen.getByText('₱800.00')).toBeInTheDocument();
    expect(screen.getByText(/70\.00%/)).toBeInTheDocument();
    expect(screen.getByText(/Shift Auditor/i)).toBeInTheDocument();
    expect(screen.getByText(/Hotel Manager/i)).toBeInTheDocument();
    expect(container.textContent).not.toMatch(
      /senior citizen|pwd discount|sc\/pwd|12% vat|vatable|zero-rated/i,
    );

    rerender(<PrintableZReading flash={flash} format="thermal_80mm" status="locked" />);
    expect(screen.getByRole('article')).toHaveAttribute(
      'data-zreading-format',
      'thermal_80mm',
    );
    expect(screen.getByText('₱15,000.00')).toBeInTheDocument();
    expect(container.textContent).not.toMatch(
      /senior citizen|pwd discount|sc\/pwd|12% vat|vatable|zero-rated/i,
    );
  });

  it('mounts ZReadingModal into #hms-print-portal, toggles A4/80mm, prints, and cleans up on close', () => {
    const flash = makeFlashSummary();
    const onOpenChange = vi.fn();
    const printSpy = vi.spyOn(window, 'print').mockImplementation(() => {});

    const { rerender } = render(
      <ZReadingModal open={true} onOpenChange={onOpenChange} flash={flash} status="open" />,
    );

    expect(screen.getByRole('dialog')).toBeInTheDocument();
    const portal = document.getElementById('hms-print-portal');
    expect(portal).not.toBeNull();
    expect(portal).toHaveAttribute('data-print-receipt-root', 'true');
    expect(portal).toHaveAttribute('data-print-format', 'a4');
    expect(within(portal!).getByText('Z-PROPDEMOMANILA-20261207')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /80mm Thermal POS/i }));
    expect(portal).toHaveAttribute('data-print-format', 'thermal_80mm');

    fireEvent.click(screen.getByRole('button', { name: /Print Z-Reading/i }));
    expect(printSpy).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: /^Close$/i }));
    expect(onOpenChange).toHaveBeenCalledWith(false);

    rerender(
      <ZReadingModal open={false} onOpenChange={onOpenChange} flash={flash} status="open" />,
    );
    expect(document.getElementById('hms-print-portal')).toBeNull();
  });
});

describe('NightAuditClient — 4-Step End-of-Day Audit & Locked History', () => {
  beforeEach(() => {
    mockGetNightAuditPreview.mockResolvedValue(makePreview());
    mockMarkNoShowBooking.mockResolvedValue({
      bookingId: 'bkg_noshow_1',
      status: 'no_show',
      releasedNights: 2,
    });
    mockCreatePaymentSession.mockResolvedValue({
      sessionId: 'sess_unsettled_1',
      paymongoSessionId: 'cs_dev_unsettled_1',
      checkoutUrl: '/dev/paymongo-simulator/sess_unsettled_1',
      amountCentavos: 80_000,
      currency: 'PHP',
      status: 'pending',
    });
    const closeResponse: CloseNightAuditResponse = {
      propertyId: 'prop_demo_manila',
      closedBusinessDate: '2026-12-07',
      nextBusinessDate: '2026-12-08',
      status: 'locked',
      markedNoShowBookingIds: ['bkg_noshow_1'],
      unsettledCheckedOutCount: 1,
      unsettledCheckedOutTotalCentavos: 80_000,
      rolloverMaterializedDocs: 90,
      auditDay: makeLockedDay('2026-12-07'),
    };
    mockCloseNightAudit.mockResolvedValue(closeResponse);
  });

  it('loads preview, displays cutoff status, handles individual no-show, PayMongo settlement, Z-Reading modal, and shift close rollover', async () => {
    render(
      <NightAuditClient
        propertyId="prop_demo_manila"
        role="front_desk"
        liveData={makeLiveData()}
      />,
    );

    await waitFor(() => {
      expect(mockGetNightAuditPreview).toHaveBeenCalledWith({
        propertyId: 'prop_demo_manila',
        businessDate: '2026-12-07',
      });
    });

    // Step 1: Cutoff display + pre-selected pastCutoff candidate
    expect(screen.getByText(/18:00/i)).toBeInTheDocument();
    expect(screen.getByText(/21:15/i)).toBeInTheDocument();
    const claraCheckbox = screen.getByRole('checkbox', {
      name: /Select Clara Santos \(MAB201\) for no-show/i,
    });
    const diegoCheckbox = screen.getByRole('checkbox', {
      name: /Select Diego Reyes \(MAB209\) for no-show/i,
    });
    expect(claraCheckbox).toBeChecked();
    expect(diegoCheckbox).not.toBeChecked();

    // Individual Mark No-Show button
    const markNoShowBtns = screen.getAllByRole('button', { name: /Mark No-Show/i });
    fireEvent.click(markNoShowBtns[0]!);
    await waitFor(() => {
      expect(mockMarkNoShowBooking).toHaveBeenCalledWith(
        expect.objectContaining({
          propertyId: 'prop_demo_manila',
          bookingId: 'bkg_noshow_1',
        }),
      );
    });

    // Step 2: Unsettled checked-out balance + Open Folio link + Collect via PayMongo
    const step2 = screen.getByRole('region', {
      name: /Unsettled Checked-Out Balances/i,
    });
    expect(within(step2).getByText('Elena Cruz')).toBeInTheDocument();
    expect(within(step2).getAllByText(/₱800\.00/).length).toBeGreaterThanOrEqual(1);
    const openFolioLink = within(step2).getByRole('link', { name: /Open Folio/i });
    expect(openFolioLink).toHaveAttribute(
      'href',
      '/admin/front-desk?drawer=booking:bkg_unsettled_1',
    );

    fireEvent.change(
      within(step2).getByLabelText(/PayMongo method for Elena Cruz/i),
      { target: { value: 'gcash' } },
    );
    fireEvent.click(within(step2).getByRole('button', { name: /Collect via PayMongo/i }));
    await waitFor(() => {
      expect(mockCreatePaymentSession).toHaveBeenCalledWith(
        expect.objectContaining({
          propertyId: 'prop_demo_manila',
          targetType: 'booking',
          targetId: 'bkg_unsettled_1',
          methodHint: 'gcash',
          amountCentavos: 80_000,
        }),
      );
    });

    expect(
      await within(step2).findByRole('link', { name: /Open Payment Simulator/i }),
    ).toHaveAttribute(
      'href',
      '/dev/paymongo-simulator/sess_unsettled_1?propertyId=prop_demo_manila',
    );

    // Step 3: Daily Flash / Z-Reading preview + printable modal
    const step3 = screen.getByRole('region', {
      name: /Daily Flash \/ Shift Z-Reading Preview/i,
    });
    fireEvent.click(
      within(step3).getByRole('button', { name: /Print Daily Flash \/ Z-Reading/i }),
    );
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(document.getElementById('hms-print-portal')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /^Close$/i }));

    // Step 4: Close Business Day & Roll Inventory confirmation flow
    fireEvent.click(
      screen.getByRole('button', { name: /Close Business Day & Roll Inventory/i }),
    );
    expect(
      screen.getByText(/Confirm Shift Close & Rollover \(2026-12-07 → 2026-12-08\)/i),
    ).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole('button', { name: /Confirm Close & Lock Day/i }),
    );
    await waitFor(() => {
      expect(mockCloseNightAudit).toHaveBeenCalledWith(
        expect.objectContaining({
          propertyId: 'prop_demo_manila',
          businessDate: '2026-12-07',
          markNoShowBookingIds: ['bkg_noshow_1'],
          idempotencyKey: expect.any(String),
        }),
      );
    });
  });

  it('switches to a locked historical auditDay in read-only mode, disables mutations, and permits re-printing Z-Reading', async () => {
    const lockedPrev = makeLockedDay('2026-12-06');
    const lockedPreview = makePreview({
      businessDate: '2026-12-06',
      status: 'locked',
      noShowCandidates: [],
      unsettledCheckedOuts: [],
      flashReport: lockedPrev.flashReport,
      lockedAuditDay: lockedPrev,
    });

    mockGetNightAuditPreview.mockImplementation(
      async ({ businessDate }: { businessDate?: string }) => {
        if (businessDate === '2026-12-06') return lockedPreview;
        return makePreview();
      },
    );

    render(
      <NightAuditClient
        propertyId="prop_demo_manila"
        role="admin"
        liveData={makeLiveData({ auditDays: [lockedPrev] })}
      />,
    );

    await waitFor(() => {
      expect(mockGetNightAuditPreview).toHaveBeenCalledWith({
        propertyId: 'prop_demo_manila',
        businessDate: '2026-12-07',
      });
    });

    fireEvent.click(
      screen.getByRole('button', { name: /2026-12-06.*Locked/i }),
    );

    await waitFor(() => {
      expect(screen.getByText(/Locked Business Day/i)).toBeInTheDocument();
    });

    expect(screen.getAllByText('₱9,600.00').length).toBeGreaterThanOrEqual(1);
    expect(
      screen.getByRole('button', { name: /Business Day Locked/i }),
    ).toBeDisabled();

    // Re-printing historical Z-Reading still works
    const step3 = screen.getByRole('region', {
      name: /Daily Flash \/ Shift Z-Reading Preview/i,
    });
    fireEvent.click(
      within(step3).getByRole('button', { name: /Print Daily Flash \/ Z-Reading/i }),
    );
    const portal = document.getElementById('hms-print-portal');
    expect(portal).not.toBeNull();
    expect(within(portal!).getByText('Z-PROPDEMOMANILA-20261206')).toBeInTheDocument();
  });

  it('ignores stale out-of-order getNightAuditPreview responses during rapid date switching', async () => {
    const locked20261207 = makeLockedDay('2026-12-07');
    const open20261208 = makePreview({
      businessDate: '2026-12-08',
      status: 'open',
      lockedAuditDay: null,
      flashReport: makeFlashSummary({
        businessDate: '2026-12-08',
        zReadingNumber: 'Z-PROPDEMOMANILA-20261208',
        totalChargesCentavos: 1_234_500,
      }),
    });
    const locked20261207Preview = makePreview({
      businessDate: '2026-12-07',
      status: 'locked',
      noShowCandidates: [],
      unsettledCheckedOuts: [],
      flashReport: locked20261207.flashReport,
      lockedAuditDay: locked20261207,
    });

    let resolveLocked20261207: ((val: GetNightAuditPreviewResponse) => void) | null = null;
    let callCount = 0;

    mockGetNightAuditPreview.mockImplementation(
      ({ businessDate }: { businessDate?: string }) => {
        callCount += 1;
        if (businessDate === '2026-12-07') {
          return new Promise<GetNightAuditPreviewResponse>((resolve) => {
            resolveLocked20261207 = resolve;
          });
        }
        return Promise.resolve(open20261208);
      },
    );

    render(
      <NightAuditClient
        propertyId="prop_demo_manila"
        role="admin"
        liveData={makeLiveData({
          property: makeProperty('2026-12-08'),
          auditDays: [locked20261207],
        })}
      />,
    );

    // Wait for initial 2026-12-08 open preview
    await waitFor(() => {
      expect(screen.getAllByText('₱12,345.00').length).toBeGreaterThanOrEqual(1);
    });
    expect(callCount).toBe(1);

    // Rapidly switch: 2026-12-08 (open) -> 2026-12-07 (slow locked) -> 2026-12-08 (fast open)
    fireEvent.click(screen.getByRole('button', { name: /2026-12-07 · Locked/i }));
    fireEvent.click(screen.getByRole('button', { name: /2026-12-08 · Active/i }));

    await waitFor(() => {
      expect(callCount).toBe(3);
    });
    expect(resolveLocked20261207).not.toBeNull();

    // Now the stale 2026-12-07 locked response resolves LAST
    await act(async () => {
      resolveLocked20261207!(locked20261207Preview);
      await Promise.resolve();
    });

    // Active 2026-12-08 open state must remain!
    expect(screen.getAllByText('₱12,345.00').length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByText(/Locked Business Day/i)).not.toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /Close Business Day & Roll Inventory/i }),
    ).toBeEnabled();
  });
});
