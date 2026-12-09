import '@testing-library/jest-dom/vitest';
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type {
  FnbMenuItemDoc,
  FnbOrderDoc,
  FnbTableDoc,
  PropertyDoc,
} from '@hms/domain';
import { FnbWorkspaceClient } from './FnbWorkspaceClient';

const mockCreateFnbOrder = vi.fn();
const mockAdvanceFnbOrderStatus = vi.fn();
const mockUpsertFnbMenuItem = vi.fn();
const mockRedeemBreakfastEntitlement = vi.fn();
const mockListCheckedInRoomCharges = vi.fn();
const mockGetFnbAnalytics = vi.fn();
const mockToastSuccess = vi.fn();
const mockToastError = vi.fn();

vi.mock('@/lib/callables', () => ({
  hmsCallables: {
    createFnbOrder: (...args: unknown[]) => mockCreateFnbOrder(...args),
    advanceFnbOrderStatus: (...args: unknown[]) => mockAdvanceFnbOrderStatus(...args),
    upsertFnbMenuItem: (...args: unknown[]) => mockUpsertFnbMenuItem(...args),
    redeemBreakfastEntitlement: (...args: unknown[]) =>
      mockRedeemBreakfastEntitlement(...args),
    listCheckedInRoomCharges: (...args: unknown[]) =>
      mockListCheckedInRoomCharges(...args),
    getFnbAnalytics: (...args: unknown[]) => mockGetFnbAnalytics(...args),
  },
}));

vi.mock('sonner', () => ({
  toast: {
    success: (...args: unknown[]) => mockToastSuccess(...args),
    error: (...args: unknown[]) => mockToastError(...args),
  },
}));

const property: PropertyDoc = {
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
};

const menu: FnbMenuItemDoc[] = [
  {
    id: 'menu_tapsilog',
    propertyId: 'prop_demo_manila',
    name: 'Heritage Beef Tapsilog',
    description: 'Cured beef tapa and garlic rice',
    category: 'breakfast',
    priceCentavos: 38_000,
    foodCostCentavos: 13_000,
    prepMinutes: 12,
    available: true,
    roomServiceEligible: true,
    allergens: ['gluten'],
    sortOrder: 1,
  },
  {
    id: 'menu_barako',
    propertyId: 'prop_demo_manila',
    name: 'Kapeng Barako Press',
    description: 'Batangas press coffee',
    category: 'coffee_bar',
    priceCentavos: 15_000,
    foodCostCentavos: 4_500,
    prepMinutes: 5,
    available: true,
    roomServiceEligible: true,
    allergens: ['vegetarian'],
    sortOrder: 2,
  },
];

const tables: FnbTableDoc[] = [
  {
    id: 'tbl_courtyard_1',
    propertyId: 'prop_demo_manila',
    tableNumber: 'C1',
    label: 'Courtyard Arch 1',
    zone: 'courtyard',
    seats: 4,
    x: 40,
    y: 40,
    width: 130,
    height: 85,
    status: 'available',
    activeOrderId: null,
  },
];

const orders: FnbOrderDoc[] = [
  {
    id: 'fnb_order_queued',
    propertyId: 'prop_demo_manila',
    orderNumber: 'FNB-1001',
    channel: 'room_service',
    tableId: null,
    bookingId: 'booking_demo_checked_in',
    confirmationCode: 'MAB101',
    roomNumber: '101',
    guestName: 'Mateo Mendoza',
    items: [
      {
        menuItemId: 'menu_tapsilog',
        name: 'Heritage Beef Tapsilog',
        unitPriceCentavos: 38_000,
        quantity: 2,
        lineTotalCentavos: 76_000,
      },
    ],
    totalCentavos: 76_000,
    currency: 'PHP',
    status: 'queued',
    settlementMode: 'charge_to_room',
    paymentStatus: 'unpaid',
    paymentSessionId: null,
    businessDate: '2026-12-08',
    trayPickupRequested: false,
    trayCollectedAt: null,
    createdByUid: 'staff_demo_fnb',
    createdAt: 1_796_700_000_000,
    updatedAt: 1_796_700_000_000,
  },
];

describe('FnbWorkspaceClient', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockListCheckedInRoomCharges.mockResolvedValue({
      businessDate: '2026-12-08',
      targets: [
        {
          bookingId: 'booking_demo_checked_in',
          confirmationCode: 'MAB101',
          roomNumber: '101',
          guestLastName: 'Mendoza',
          adults: 2,
          children: 0,
          entitledBreakfastPax: 2,
          redeemedBreakfastPax: 0,
        },
      ],
      totalEntitledBreakfastPax: 2,
      totalRedeemedBreakfastPax: 0,
    });
    mockGetFnbAnalytics.mockResolvedValue({
      propertyId: 'prop_demo_manila',
      startDate: '2026-12-08',
      endDate: '2026-12-08',
      totalSeats: 28,
      availableSeatHours: 392,
      orderCount: 2,
      coversServed: 4,
      fnbRevenueCentavos: 182_000,
      roomChargeRevenueCentavos: 76_000,
      paymongoRevenueCentavos: 106_000,
      revPashCentavos: 464,
      averageCheckCentavos: 45_500,
      seatUtilizationBps: 102,
      averageContributionMarginCentavos: 20_000,
      popularityThresholdBps: 3500,
      menuEngineering: [
        {
          id: 'menu_tapsilog',
          name: 'Heritage Beef Tapsilog',
          priceCentavos: 38_000,
          foodCostCentavos: 13_000,
          unitsSold: 4,
          unitContributionMarginCentavos: 25_000,
          totalRevenueCentavos: 152_000,
          totalFoodCostCentavos: 52_000,
          totalContributionMarginCentavos: 100_000,
          popularityShareBps: 6667,
          quadrant: 'star',
        },
      ],
    });
    mockCreateFnbOrder.mockResolvedValue({
      order: orders[0],
      paymentSessionId: 'sess_fnb_1',
      checkoutUrl: '/dev/paymongo-simulator/sess_fnb_1',
    });
    mockAdvanceFnbOrderStatus.mockResolvedValue({
      orderId: 'fnb_order_queued',
      status: 'preparing',
      trayPickupRequested: false,
      trayCollected: false,
    });
    mockUpsertFnbMenuItem.mockResolvedValue({
      item: { ...menu[0], available: false },
      created: false,
    });
    mockRedeemBreakfastEntitlement.mockResolvedValue({
      redemption: {
        id: 'booking_demo_checked_in_2026-12-08',
        propertyId: 'prop_demo_manila',
        bookingId: 'booking_demo_checked_in',
        confirmationCode: 'MAB101',
        roomNumber: '101',
        guestName: 'Mateo Mendoza',
        dateKey: '2026-12-08',
        entitledPax: 2,
        redeemedPax: 1,
        updatedByUid: 'staff_demo_fnb',
        updatedAt: Date.now(),
      },
      remainingPax: 1,
    });
  });

  it('builds a Café POS order and calls createFnbOrder with integer centavos', async () => {
    render(
      <FnbWorkspaceClient
        propertyId="prop_demo_manila"
        role="fnb"
        property={property}
        menu={menu}
        tables={tables}
        orders={orders}
      />,
    );

    await waitFor(() => expect(mockListCheckedInRoomCharges).toHaveBeenCalled());

    fireEvent.click(screen.getByRole('button', { name: /Add Heritage Beef Tapsilog/i }));
    fireEvent.change(screen.getByLabelText(/Guest \/ Diner Name/i), {
      target: { value: 'Walk-In Diner' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Place Order/i }));

    await waitFor(() => expect(mockCreateFnbOrder).toHaveBeenCalledTimes(1));
    expect(mockCreateFnbOrder).toHaveBeenCalledWith(
      expect.objectContaining({
        propertyId: 'prop_demo_manila',
        guestName: 'Walk-In Diner',
        items: [{ menuItemId: 'menu_tapsilog', quantity: 1 }],
      }),
    );
  });

  it('advances KDS order status, redeems breakfast entitlement, and toggles 86 menu item with RevPASH display', async () => {
    render(
      <FnbWorkspaceClient
        propertyId="prop_demo_manila"
        role="fnb"
        property={property}
        menu={menu}
        tables={tables}
        orders={orders}
      />,
    );

    await waitFor(() => expect(mockListCheckedInRoomCharges).toHaveBeenCalled());

    const activateTab = (pattern: RegExp) => {
      const tab = screen.getByRole('tab', { name: pattern });
      fireEvent.mouseDown(tab, { button: 0, ctrlKey: false });
      fireEvent.focus(tab);
      fireEvent.click(tab);
    };

    // KDS tab
    activateTab(/Kitchen Display/i);
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /Start Prep/i })).toBeInTheDocument(),
    );
    fireEvent.click(screen.getByRole('button', { name: /Start Prep/i }));
    await waitFor(() =>
      expect(mockAdvanceFnbOrderStatus).toHaveBeenCalledWith(
        expect.objectContaining({
          orderId: 'fnb_order_queued',
          event: 'start_prep',
        }),
      ),
    );

    // Breakfast Roster tab
    activateTab(/Breakfast Roster/i);
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /Check Off 1 Pax/i })).toBeInTheDocument(),
    );
    fireEvent.click(screen.getByRole('button', { name: /Check Off 1 Pax/i }));
    await waitFor(() =>
      expect(mockRedeemBreakfastEntitlement).toHaveBeenCalledWith(
        expect.objectContaining({
          bookingId: 'booking_demo_checked_in',
          paxToRedeem: 1,
        }),
      ),
    );

    // Menu & Yield tab
    activateTab(/Menu & Yield/i);
    await waitFor(() => expect(mockGetFnbAnalytics).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByText('RevPASH')).toBeInTheDocument());
    expect(screen.getByText('Star')).toBeInTheDocument();

    const toggleButtons = screen.getAllByRole('button', { name: /Mark 86 \(Sold Out\)/i });
    fireEvent.click(toggleButtons[0]!);
    await waitFor(() =>
      expect(mockUpsertFnbMenuItem).toHaveBeenCalledWith(
        expect.objectContaining({
          itemId: 'menu_tapsilog',
          available: false,
        }),
      ),
    );
  });
});
