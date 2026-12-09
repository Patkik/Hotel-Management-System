import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { LocaleProvider, LocaleToggle, useLocale } from '@/components/i18n/LocaleProvider';
import { GuestsCrmClient } from '@/components/crm/GuestsCrmClient';
import { GroupsBlocksClient } from '@/components/groups/GroupsBlocksClient';
import { ConciergeDeskClient } from '@/components/concierge/ConciergeDeskClient';
import { ChannelsDistributionClient } from '@/components/channels/ChannelsDistributionClient';
import { EventsBanquetsClient } from '@/components/events/EventsBanquetsClient';
import { SpaWellnessClient } from '@/components/spa/SpaWellnessClient';
import { StockroomClient } from '@/components/stockroom/StockroomClient';
import { AdminSettingsClient } from '@/components/settings/AdminSettingsClient';

vi.mock('@/lib/callables', () => ({
  hmsCallables: {
    upsertGuestProfile: vi.fn(),
    exportGuestData: vi.fn(),
    anonymizeGuestPii: vi.fn(),
    createGroupBlock: vi.fn(),
    pickUpGroupRoom: vi.fn(),
    releaseGroupBlock: vi.fn(),
    createConciergeTicket: vi.fn(),
    advanceConciergeTicket: vi.fn(),
    upsertChannelConnection: vi.fn(),
    ingestOtaReservation: vi.fn(),
    upsertPromoCode: vi.fn(),
    createEventBooking: vi.fn(),
    updateEventBookingStatus: vi.fn(),
    getEventYieldAnalytics: vi.fn(),
    createSpaAppointment: vi.fn(),
    advanceSpaAppointmentStatus: vi.fn(),
    getSpaYieldAnalytics: vi.fn(),
    upsertStockItem: vi.fn(),
    recordStockMovement: vi.fn(),
    updatePropertySettings: vi.fn(),
    listStaffDirectory: vi.fn(),
    createShiftHandover: vi.fn(),
    acknowledgeShiftHandover: vi.fn(),
    recordEcoUtilityLog: vi.fn(),
    getGovernanceReports: vi.fn(),
  },
}));

const MOCK_CATEGORIES = [
  {
    id: 'cat_deluxe',
    name: 'Deluxe Heritage King',
    description: 'Heritage room',
    maxGuests: 2,
    baseRateCentavos: 420_000,
    physicalRoomCount: 4,
    amenities: ['Wi-Fi'],
    sortOrder: 1,
  },
];

describe('Waves B, C & D Web Workspaces & EN/FIL i18n', () => {
  it('renders Guest CRM directory with VIP tier and DPA RA 10173 admin controls', () => {
    render(
      <GuestsCrmClient
        propertyId="prop_demo_manila"
        role="admin"
        guestsOverride={[
          {
            id: 'gst_1',
            propertyId: 'prop_demo_manila',
            fullName: 'Mateo Mendoza',
            email: 'mateo@example.ph',
            phone: '+63 917 101 0101',
            nationality: 'PH',
            vipTier: 'gold',
            blacklisted: false,
            preferences: ['Quiet Room'],
            notes: '',
            stayCount: 4,
            lifetimeSpendCentavos: 2_840_000,
            createdAt: null,
            updatedAt: null,
          },
        ]}
      />,
    );

    expect(screen.getByText('Guest CRM & DPA Compliance')).toBeTruthy();
    expect(screen.getByText('Mateo Mendoza')).toBeTruthy();
    expect(screen.getByText('₱28,400.00')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Export/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Anonymize/i })).toBeTruthy();
  });

  it('renders Group Blocks with deterministic displacement recommendation', () => {
    render(
      <GroupsBlocksClient
        propertyId="prop_demo_manila"
        businessDate="2026-12-08"
        categories={MOCK_CATEGORIES}
        blocksOverride={[]}
      />,
    );

    expect(screen.getByText('Group Blocks & Split Folio Routing')).toBeTruthy();
    expect(screen.getByText('RECOMMEND ACCEPT')).toBeTruthy();
  });

  it('renders Concierge Dispatch queue and Channels/iCal/Promos console', () => {
    render(
      <ConciergeDeskClient
        propertyId="prop_demo_manila"
        bookings={[]}
        ticketsOverride={[
          {
            id: 't1',
            propertyId: 'prop_demo_manila',
            ticketNumber: 'CN-DM01',
            kind: 'airport_transfer',
            status: 'assigned',
            bookingId: 'bk1',
            confirmationCode: 'MAB101',
            roomNumber: '101',
            guestName: 'Mateo Mendoza',
            title: 'NAIA T3 Sedan Pickup',
            details: 'Terminal 3 bay 4',
            flightNumber: 'PR 102',
            chargeCentavos: 120_000,
            chargedToFolio: false,
            slaMinutes: 30,
            createdByUid: 'seed',
            createdAt: null,
            updatedAt: null,
          },
        ]}
      />,
    );
    expect(screen.getByText('NAIA T3 Sedan Pickup')).toBeTruthy();
    expect(screen.getByText(/Flight PR 102/)).toBeTruthy();

    render(
      <ChannelsDistributionClient
        propertyId="prop_demo_manila"
        role="admin"
        businessDate="2026-12-08"
        categories={MOCK_CATEGORIES}
        bookings={[]}
        channelsOverride={[
          {
            id: 'agoda',
            propertyId: 'prop_demo_manila',
            channel: 'agoda',
            displayName: 'Agoda',
            commissionBps: 1800,
            enabled: true,
            updatedByUid: 'seed',
            updatedAt: null,
          },
        ]}
        promosOverride={[
          {
            id: 'MABINIDIRECT',
            propertyId: 'prop_demo_manila',
            code: 'MABINIDIRECT',
            description: 'Direct 10% savings',
            discountKind: 'percent_bps',
            discountValue: 1000,
            startDate: '2026-12-01',
            endDate: '2027-01-31',
            minNights: 1,
            maxUses: 100,
            usedCount: 2,
            applicableCategoryIds: [],
            active: true,
            updatedByUid: 'seed',
            updatedAt: null,
          },
        ]}
      />,
    );
    expect(screen.getByText('MABINIDIRECT')).toBeTruthy();
    expect(screen.getByText(/10% OFF/)).toBeTruthy();
  });

  it('renders Wave C Events/BEO, Spa/RevPATH, and Stockroom Par Inventory', () => {
    render(
      <EventsBanquetsClient
        propertyId="prop_demo_manila"
        businessDate="2026-12-08"
        spacesOverride={[
          {
            id: 'space_courtyard',
            propertyId: 'prop_demo_manila',
            name: 'Courtyard Pavilion',
            description: 'Heritage courtyard',
            areaSqm: 180,
            maxCapacityPax: 90,
            halfDayRateCentavos: 2_500_000,
            fullDayRateCentavos: 4_500_000,
            amenities: ['PA'],
            active: true,
          },
        ]}
        eventsOverride={[]}
      />,
    );
    expect(screen.getByText('Courtyard Pavilion')).toBeTruthy();

    render(
      <SpaWellnessClient
        propertyId="prop_demo_manila"
        businessDate="2026-12-08"
        bookings={[]}
        treatmentsOverride={[
          {
            id: 'spa_hilot',
            propertyId: 'prop_demo_manila',
            name: 'Traditional Filipino Hilot (60 min)',
            description: 'Coconut oil therapy',
            durationMinutes: 60,
            priceCentavos: 180_000,
            treatmentRoomId: 'spa_room_1',
            active: true,
            sortOrder: 1,
          },
        ]}
        therapistsOverride={[
          {
            id: 'ther_ligaya',
            propertyId: 'prop_demo_manila',
            fullName: 'Ligaya Bautista',
            specialties: ['Hilot'],
            active: true,
          },
        ]}
        appointmentsOverride={[]}
      />,
    );
    expect(screen.getByText(/Spa & Wellness Scheduling/)).toBeTruthy();

    render(
      <StockroomClient
        propertyId="prop_demo_manila"
        itemsOverride={[
          {
            id: 'stk_barako',
            propertyId: 'prop_demo_manila',
            sku: 'FNB-BRK-01',
            name: 'Batangas Barako Beans',
            category: 'fnb_pantry',
            unit: 'bag',
            currentQty: 5,
            parLevel: 10,
            unitCostCentavos: 75_000,
            updatedByUid: 'seed',
            updatedAt: null,
          },
        ]}
        movementsOverride={[]}
      />,
    );
    expect(screen.getByText('Batangas Barako Beans')).toBeTruthy();
    expect(screen.getByText('Reorder')).toBeTruthy();
  });

  it('renders Wave D Settings/Muster workspace and toggles EN/FIL locale cleanly', () => {
    render(
      <AdminSettingsClient
        propertyId="prop_demo_manila"
        role="admin"
        property={null}
        handoversOverride={[]}
      />,
    );
    expect(screen.getByText(/Emergency Evacuation Muster Manifest/)).toBeTruthy();

    function LocaleProbe() {
      const { t } = useLocale();
      return (
        <div>
          <span data-testid="book-label">{t('nav.bookNow')}</span>
          <LocaleToggle />
        </div>
      );
    }

    render(
      <LocaleProvider>
        <LocaleProbe />
      </LocaleProvider>,
    );
    expect(screen.getByTestId('book-label').textContent).toBe('Book Direct');
    fireEvent.click(screen.getByRole('button', { name: /Toggle language/i }));
    expect(screen.getByTestId('book-label').textContent).toBe('Mag-book Direkta');
  });
});
