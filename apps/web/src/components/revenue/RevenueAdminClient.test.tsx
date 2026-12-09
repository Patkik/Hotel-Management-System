import '@testing-library/jest-dom/vitest';
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { StaffRole } from '@hms/domain';
import type { LivePropertyData } from '@/hooks/usePropertyLive';
import { RevenueAdminClient } from './RevenueAdminClient';

const mockUpsertRateCalendarRule = vi.fn();
const mockDeleteRateCalendarRule = vi.fn();
const mockUpsertRatePlan = vi.fn();
const mockDeleteRatePlan = vi.fn();
const mockEvaluateRevenueControls = vi.fn();
const mockGetRevenueAnalytics = vi.fn();
const mockToastSuccess = vi.fn();
const mockToastError = vi.fn();

vi.mock('@/lib/callables', () => ({
  hmsCallables: {
    upsertRateCalendarRule: (...args: unknown[]) => mockUpsertRateCalendarRule(...args),
    deleteRateCalendarRule: (...args: unknown[]) => mockDeleteRateCalendarRule(...args),
    upsertRatePlan: (...args: unknown[]) => mockUpsertRatePlan(...args),
    deleteRatePlan: (...args: unknown[]) => mockDeleteRatePlan(...args),
    evaluateRevenueControls: (...args: unknown[]) => mockEvaluateRevenueControls(...args),
    getRevenueAnalytics: (...args: unknown[]) => mockGetRevenueAnalytics(...args),
  },
}));

vi.mock('sonner', () => ({
  toast: {
    success: (...args: unknown[]) => mockToastSuccess(...args),
    error: (...args: unknown[]) => mockToastError(...args),
  },
}));

function buildMockLiveData(): LivePropertyData {
  return {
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
      createdAt: null,
      updatedAt: null,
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
    floors: [],
    rooms: [],
    roomSchedules: [],
    availability: [],
    bookings: [],
    holds: [],
    paymentSessions: [],
    transactions: [],
    rateCalendars: [
      {
        id: 'rc_holiday',
        categoryId: 'cat_standard',
        name: 'December Weekend Peak',
        startDate: '2026-12-18',
        endDate: '2026-12-20',
        rateCentavos: 340000,
        priority: 10,
      },
    ],
    ratePlans: [
      {
        id: 'rp_bar',
        propertyId: 'prop_demo_manila',
        categoryId: 'cat_standard',
        name: 'Best Available Rate',
        code: 'BAR',
        refundable: true,
        freeCancelHoursBeforeCheckIn: 24,
        minAdvanceDays: 0,
        minLengthOfStay: 1,
        rateAdjustmentBps: 10000,
        active: true,
        sortOrder: 1,
      },
    ],
    auditLogs: [],
    isFromCache: false,
    isOffline: false,
    isLoading: false,
    syncError: null,
  };
}

function renderClient(role: StaffRole | null = 'admin') {
  return render(
    <RevenueAdminClient
      propertyId="prop_demo_manila"
      role={role}
      liveData={buildMockLiveData()}
    />,
  );
}

function switchTab(label: RegExp) {
  const trigger = screen.getByRole('tab', { name: label });
  fireEvent.mouseDown(trigger, { button: 0, ctrlKey: false });
  fireEvent.click(trigger);
}

describe('RevenueAdminClient', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUpsertRateCalendarRule.mockResolvedValue({
      ruleId: 'rc_new_1',
      materializedDocs: 3,
    });
    mockDeleteRateCalendarRule.mockResolvedValue({
      ruleId: 'rc_holiday',
      deleted: true,
      materializedDocs: 3,
    });
    mockUpsertRatePlan.mockResolvedValue({ planId: 'rp_new_1' });
    mockDeleteRatePlan.mockResolvedValue({ planId: 'rp_bar', deleted: true });
    mockEvaluateRevenueControls.mockImplementation(
      async (req: { optInOverbooking?: boolean; capacity: number }) => ({
        categoryId: 'cat_standard',
        protectionLevels: [3],
        bookingLimits: [req.capacity, Math.max(0, req.capacity - 3)],
        multiNightBidPrice: {
          accepted: true,
          totalBidPriceCentavos: 560000,
          stayTotalCentavos: 560000,
          marginCentavos: 0,
        },
        subramanianOverbookingLimit: req.optInOverbooking ? req.capacity + 1 : req.capacity,
        phumchusriOverbookingLimit: req.optInOverbooking ? req.capacity + 2 : req.capacity,
        recommendedBuffer: req.optInOverbooking ? 2 : 0,
      }),
    );
    mockGetRevenueAnalytics.mockResolvedValue({
      propertyId: 'prop_demo_manila',
      startDate: '2026-12-02',
      endDate: '2026-12-15',
      rows: [
        {
          categoryId: 'cat_standard',
          categoryName: 'Standard Mabini',
          physicalRoomNights: 84,
          soldNights: 63,
          occupancyBps: 7500,
          revenueCentavos: 17640000,
          adrCentavos: 280000,
          revparCentavos: 210000,
        },
        {
          categoryId: 'cat_deluxe',
          categoryName: 'Deluxe Courtyard',
          physicalRoomNights: 70,
          soldNights: 35,
          occupancyBps: 5000,
          revenueCentavos: 14700000,
          adrCentavos: 420000,
          revparCentavos: 210000,
        },
      ],
      totals: {
        physicalRoomNights: 154,
        soldNights: 98,
        occupancyBps: 6364,
        revenueCentavos: 32340000,
        adrCentavos: 330000,
        revparCentavos: 210000,
      },
    });
  });

  it('enforces RBAC read-only view for front_desk and shows write controls for admin', () => {
    const { unmount } = renderClient('front_desk');

    expect(screen.getByRole('status')).toHaveTextContent(/Read-only view/i);
    expect(screen.getByText('December Weekend Peak')).toBeInTheDocument();
    expect(screen.getByText('Best Available Rate')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /Create Rate Rule/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /Delete rate rule/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /Create Rate Plan/i }),
    ).not.toBeInTheDocument();

    unmount();

    renderClient('admin');
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Category', { selector: '#rc-category' })).toHaveClass(
      'border-border-strong',
    );
    expect(
      screen.getByRole('button', { name: /Create Rate Rule/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /Delete rate rule December Weekend Peak/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /Create Rate Plan/i }),
    ).toBeInTheDocument();
  });

  it('creates a seasonal rate calendar rule via hmsCallables.upsertRateCalendarRule with integer centavos', async () => {
    renderClient('admin');

    fireEvent.change(screen.getByLabelText(/Rule Name/i), {
      target: { value: 'Sinulog Festival Surge' },
    });
    fireEvent.change(screen.getByLabelText(/Start Date/i), {
      target: { value: '2026-12-24' },
    });
    fireEvent.change(screen.getByLabelText(/End Date/i), {
      target: { value: '2026-12-26' },
    });
    fireEvent.change(screen.getByLabelText(/Nightly Rate \(PHP\)/i), {
      target: { value: '4500' },
    });
    fireEvent.change(screen.getByLabelText(/Priority/i), {
      target: { value: '50' },
    });

    fireEvent.click(screen.getByRole('button', { name: /Create Rate Rule/i }));

    await waitFor(() => {
      expect(mockUpsertRateCalendarRule).toHaveBeenCalledTimes(1);
    });

    expect(mockUpsertRateCalendarRule).toHaveBeenCalledWith(
      expect.objectContaining({
        propertyId: 'prop_demo_manila',
        categoryId: 'cat_standard',
        name: 'Sinulog Festival Surge',
        startDate: '2026-12-24',
        endDate: '2026-12-26',
        rateCentavos: 450000,
        priority: 50,
        idempotencyKey: expect.any(String),
      }),
    );
    expect(mockToastSuccess).toHaveBeenCalled();
  });

  it('evaluates deterministic OR controls with optInOverbooking default false and opt-in true', async () => {
    renderClient('front_desk');
    switchTab(/OR Controls/i);

    const optInCheckbox = screen.getByLabelText(
      /Enable Deterministic Overbooking Optimization \(Opt-In; Default Buffer = 0\)/i,
    ) as HTMLInputElement;
    expect(optInCheckbox.checked).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: /Evaluate OR Controls/i }));

    await waitFor(() => {
      expect(mockEvaluateRevenueControls).toHaveBeenCalledTimes(1);
    });
    expect(mockEvaluateRevenueControls).toHaveBeenLastCalledWith(
      expect.objectContaining({
        propertyId: 'prop_demo_manila',
        categoryId: 'cat_standard',
        capacity: 6,
        optInOverbooking: false,
      }),
    );

    expect(await screen.findByText('Deterministic Evaluation Output')).toBeInTheDocument();
    expect(screen.getByText('Recommended Overbooking Buffer')).toBeInTheDocument();
    expect(screen.getByText('Accepted')).toBeInTheDocument();
    expect(screen.getByText('Flexible BAR')).toBeInTheDocument();
    expect(screen.getByText('Early Bird Saver')).toBeInTheDocument();

    // Now opt in to overbooking and re-evaluate
    fireEvent.click(optInCheckbox);
    expect(optInCheckbox.checked).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: /Evaluate OR Controls/i }));

    await waitFor(() => {
      expect(mockEvaluateRevenueControls).toHaveBeenCalledTimes(2);
    });
    expect(mockEvaluateRevenueControls).toHaveBeenLastCalledWith(
      expect.objectContaining({
        optInOverbooking: true,
      }),
    );
    expect(await screen.findByText('8')).toBeInTheDocument();
  });

  it('switches to Analytics tab, auto-fetches KPIs, and renders TanStack Table category rows', async () => {
    renderClient('admin');
    switchTab(/Analytics/i);

    await waitFor(() => {
      expect(mockGetRevenueAnalytics).toHaveBeenCalledWith({
        propertyId: 'prop_demo_manila',
        startDate: '2026-12-02',
        endDate: '2026-12-15',
      });
    });

    expect(await screen.findByText('63.64%')).toBeInTheDocument();
    expect(screen.getByText('₱3,300.00')).toBeInTheDocument();
    expect(screen.getAllByText('₱2,100.00')).toHaveLength(3);
    expect(screen.getByText('₱323,400.00')).toBeInTheDocument();

    expect(screen.getByText('Standard Mabini')).toBeInTheDocument();
    expect(screen.getByText('Deluxe Courtyard')).toBeInTheDocument();
    expect(screen.getByText('75.00%')).toBeInTheDocument();
    expect(screen.getByText('50.00%')).toBeInTheDocument();
  });

  it('displays TRevPAR and F&B + Extras KPI cards when returned by analytics', async () => {
    mockGetRevenueAnalytics.mockResolvedValueOnce({
      propertyId: 'prop_demo_manila',
      startDate: '2026-12-02',
      endDate: '2026-12-15',
      rows: [],
      totals: {
        physicalRoomNights: 100,
        soldNights: 60,
        occupancyBps: 6000,
        revenueCentavos: 210_000_00,
        adrCentavos: 350_000,
        revparCentavos: 210_000,
        extrasRevenueCentavos: 20_000_00,
        fnbRevenueCentavos: 30_000_00,
        totalRevenueCentavos: 260_000_00,
        trevparCentavos: 260_000,
      },
    });

    renderClient('admin');
    switchTab(/Analytics/i);

    expect(await screen.findByText('TRevPAR')).toBeInTheDocument();
    expect(screen.getByText('₱2,600.00')).toBeInTheDocument();
    expect(screen.getByText('₱50,000.00')).toBeInTheDocument();
  });
});
