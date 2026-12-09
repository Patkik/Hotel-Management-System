import '@testing-library/jest-dom/vitest';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { PublicCategoryOffer, RatePlanDoc, RoomCategoryDoc } from '@hms/domain';
import { LuxuryLandingClient } from '@/components/landing/LuxuryLandingClient';
import { StorefrontBookingClient } from './StorefrontBookingClient';

const mockCreatePublicBookingCheckout = vi.fn();

vi.mock('@/lib/callables', () => ({
  hmsCallables: {
    createPublicBookingCheckout: (...args: unknown[]) =>
      mockCreatePublicBookingCheckout(...args),
  },
}));

const mockCategories: RoomCategoryDoc[] = [
  {
    id: 'cat_standard',
    name: 'Standard Mabini',
    description: 'Cozy air-conditioned Queen room with local hardwood accents',
    maxGuests: 2,
    baseRateCentavos: 280000,
    physicalRoomCount: 6,
    amenities: ['wifi', 'ac', 'rain_shower'],
    sortOrder: 1,
  },
  {
    id: 'cat_deluxe',
    name: 'Deluxe Courtyard',
    description: 'Spacious Twin or King room overlooking the Mabini courtyard',
    maxGuests: 3,
    baseRateCentavos: 420000,
    physicalRoomCount: 5,
    amenities: ['wifi', 'ac', 'balcony'],
    sortOrder: 2,
  },
  {
    id: 'cat_suite',
    name: 'Mabini Heritage Suite',
    description: 'Corner boutique suite with separate lounge and capiz window bay',
    maxGuests: 4,
    baseRateCentavos: 650000,
    physicalRoomCount: 3,
    amenities: ['wifi', 'ac', 'bathtub'],
    sortOrder: 3,
  },
];

const mockOffers: PublicCategoryOffer[] = [
  {
    category: mockCategories[0]!,
    nights: 2,
    availableRooms: 3,
    meetsGuestCapacity: true,
    bookable: true,
    nightlyBreakdown: [
      { dateKey: '2026-12-10', rateCentavos: 280000, remainingRooms: 4 },
      { dateKey: '2026-12-11', rateCentavos: 280000, remainingRooms: 3 },
    ],
    totalCentavos: 560000,
    depositCentavos: 280000,
  },
  {
    category: mockCategories[2]!,
    nights: 2,
    availableRooms: 0,
    meetsGuestCapacity: true,
    bookable: false,
    nightlyBreakdown: [
      { dateKey: '2026-12-10', rateCentavos: 650000, remainingRooms: 0 },
      { dateKey: '2026-12-11', rateCentavos: 650000, remainingRooms: 2 },
    ],
    totalCentavos: 1300000,
    depositCentavos: 650000,
  },
];

const mockRatePlans: RatePlanDoc[] = [
  {
    id: 'plan_cat_standard_flex',
    propertyId: 'prop_demo_manila',
    categoryId: 'cat_standard',
    name: 'Flexible Best Available Rate',
    code: 'FLEX',
    refundable: true,
    freeCancelHoursBeforeCheckIn: 24,
    minAdvanceDays: 0,
    minLengthOfStay: 1,
    rateAdjustmentBps: 10000,
    active: true,
    sortOrder: 1,
  },
  {
    id: 'plan_cat_standard_early',
    propertyId: 'prop_demo_manila',
    categoryId: 'cat_standard',
    name: 'Early Bird Saver (10% Off)',
    code: 'EARLY10',
    refundable: false,
    freeCancelHoursBeforeCheckIn: 0,
    minAdvanceDays: 7,
    minLengthOfStay: 2,
    rateAdjustmentBps: 9000,
    active: true,
    sortOrder: 2,
  },
];

const mockUsePublicStorefront = vi.fn();

vi.mock('@/hooks/usePublicStorefront', () => ({
  usePublicStorefront: (...args: unknown[]) => mockUsePublicStorefront(...args),
}));

const ORIGINAL_EMULATOR_ENV = process.env.NEXT_PUBLIC_USE_EMULATORS;

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  process.env.NEXT_PUBLIC_USE_EMULATORS = ORIGINAL_EMULATOR_ENV;
});

describe('StorefrontBookingClient', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    process.env.NEXT_PUBLIC_USE_EMULATORS = ORIGINAL_EMULATOR_ENV;
    mockUsePublicStorefront.mockReturnValue({
      offers: mockOffers,
      ratePlans: mockRatePlans,
      propertySummary: {
        id: 'prop_demo_manila',
        name: 'Casa Mabini Boutique Hotel',
        timezone: 'Asia/Manila',
        currency: 'PHP',
        businessDate: '2026-12-08',
        checkInTime: '14:00',
        checkOutTime: '12:00',
      },
      isLoading: false,
      error: null,
    });
  });

  it('displays category availability counts without physical room numbers or floor maps and uses semantic theme tokens', () => {
    const { container } = render(
      <StorefrontBookingClient propertyId="prop_demo_manila" />,
    );

    expect(screen.getByRole('button', { name: 'Toggle color theme' })).toBeInTheDocument();
    expect(container.firstElementChild?.className).toContain('bg-canvas');

    expect(screen.getByText('Standard Mabini')).toBeInTheDocument();
    expect(screen.getByText('3 rooms left')).toBeInTheDocument();
    expect(screen.getAllByText('₱5,600.00').length).toBeGreaterThan(0);

    expect(screen.getByText('Mabini Heritage Suite')).toBeInTheDocument();
    expect(screen.getByText('Sold Out')).toBeInTheDocument();

    const soldOutBtn = screen.getByRole('button', {
      name: 'Unavailable',
    });
    expect(soldOutBtn).toBeDisabled();

    // Staff-Only Room Visualization Firewall check
    expect(document.body.textContent).not.toMatch(/Room\s+101/i);
    expect(document.body.textContent).not.toMatch(/Floor\s+1/i);
  });

  it('guides guest through 3-step airline flow with wing preference, add-ons, deposit checkout, and boarding pass confirmation', async () => {
    mockCreatePublicBookingCheckout.mockResolvedValue({
      bookingId: 'bk_pub_1',
      confirmationCode: 'MAB777',
      propertyId: 'prop_demo_manila',
      categoryId: 'cat_standard',
      categoryName: 'Standard Mabini',
      checkIn: '2026-12-10',
      checkOut: '2026-12-12',
      nights: 2,
      status: 'pending_payment',
      paymentStatus: 'unpaid',
      roomSubtotalCentavos: 560000,
      extrasTotalCentavos: 200000,
      folioExtras: [
        {
          id: 'ext_1',
          category: 'breakfast',
          label: 'Filipino / Continental Breakfast',
          unitPriceCentavos: 35000,
          quantity: 4,
          totalCentavos: 140000,
        },
        {
          id: 'ext_2',
          category: 'late_checkout',
          label: 'Late Check-Out Fee',
          unitPriceCentavos: 60000,
          quantity: 1,
          totalCentavos: 60000,
        },
      ],
      totalCentavos: 760000,
      checkoutAmountCentavos: 380000,
      balanceCentavos: 760000,
      currency: 'PHP',
      stayToken: 'stay_tok_1234567890abcdef',
      sessionId: 'sess_pub_1',
      checkoutUrl: '/dev/paymongo-simulator/sess_pub_1',
    });

    render(<StorefrontBookingClient propertyId="prop_demo_manila" />);

    // Step 1 -> Select Standard Mabini -> advances to Step 2
    fireEvent.click(
      screen.getByRole('button', { name: /Select Standard Mabini/i }),
    );

    // Step 2: Wing & Add-Ons (NAIA Airport Transfer / per trip must NOT appear)
    expect(screen.queryByText(/NAIA Airport Transfer/i)).toBeNull();
    expect(screen.queryByText(/Trip Summary/i)).toBeNull();
    expect(screen.getByRole('heading', { name: 'Stay Summary' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Quiet' }));
    fireEvent.click(screen.getByRole('button', { name: /Match 4 servings/i }));
    fireEvent.click(
      screen.getByRole('button', { name: /Increase Late Check-Out Fee/i }),
    );

    expect(screen.getAllByText('₱7,600.00').length).toBeGreaterThan(0);

    fireEvent.click(
      screen.getByRole('button', { name: /Continue to Guest Details/i }),
    );

    // Step 3: Guest Details & PayMongo
    const fullNameInput = screen.getByLabelText(/Full Name/i);
    const emailInput = screen.getByLabelText(/Email Address/i);
    const phoneInput = screen.getByLabelText(/Mobile Number/i);

    expect(fullNameInput).toHaveAttribute('autocomplete', 'name');
    expect(emailInput).toHaveAttribute('autocomplete', 'email');
    expect(phoneInput).toHaveAttribute('autocomplete', 'tel');

    fireEvent.click(screen.getByLabelText(/Pay 50% Deposit Now/i));
    const methodSelect = screen.getByLabelText(/Preferred PayMongo Channel/i);
    expect(methodSelect.className).toContain('border-border-strong');
    fireEvent.change(methodSelect, { target: { value: 'gcash' } });

    fireEvent.change(fullNameInput, {
      target: { value: 'Melchora Aquino' },
    });
    fireEvent.change(emailInput, {
      target: { value: 'melchora@example.ph' },
    });
    fireEvent.change(phoneInput, {
      target: { value: '+639179990011' },
    });

    fireEvent.click(
      screen.getByRole('button', { name: /Continue to PayMongo/i }),
    );

    await waitFor(() => {
      expect(mockCreatePublicBookingCheckout).toHaveBeenCalledTimes(1);
    });

    const callArg = mockCreatePublicBookingCheckout.mock.calls[0]?.[0] as Record<
      string,
      unknown
    >;
    expect(callArg.categoryId).toBe('cat_standard');
    expect(callArg.paymentOption).toBe('deposit_50');
    expect(callArg.methodHint).toBe('gcash');
    expect(callArg.placementPreference).toEqual(['quiet']);
    expect(callArg.addOns).toEqual([
      { category: 'breakfast', quantity: 4 },
      { category: 'late_checkout', quantity: 1 },
    ]);
    expect(typeof callArg.idempotencyKey).toBe('string');

    expect(await screen.findByText('MAB777')).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: /Proceed to PayMongo Checkout/i }),
    ).toHaveAttribute('href', '/dev/paymongo-simulator/sess_pub_1');
    expect(
      screen.getByRole('link', { name: /Open Guest Stay Portal/i }),
    ).toHaveAttribute(
      'href',
      '/stay/stay_tok_1234567890abcdef?propertyId=prop_demo_manila',
    );
  });

  it('pre-selects suite & dates from URL query props, enforces EARLY10 eligibility, and supports guest auto-fill + localStorage recall', () => {
    process.env.NEXT_PUBLIC_USE_EMULATORS = 'true';
    window.localStorage.setItem(
      'hms_guest_profile_v1',
      JSON.stringify({
        fullName: 'Apolinario Mabini',
        email: 'mabini@example.ph',
        phone: '+639171938000',
      }),
    );

    render(
      <StorefrontBookingClient
        propertyId="prop_demo_manila"
        initialCategoryId="cat_standard"
        initialCheckIn="2026-12-10"
        initialCheckOut="2026-12-12"
        initialAdults={2}
        initialChildren={0}
      />,
    );

    // Pre-selected suite starts on Step 2 with clear banner & Change Suite button
    expect(screen.getByText(/Pre-selected from Casa Mabini overview/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Change Suite/i })).toBeInTheDocument();

    // Advance to Step 3 and verify saved guest details were auto-filled + Demo Fill available
    fireEvent.click(screen.getByRole('button', { name: /Continue to Guest Details/i }));
    expect(screen.getByLabelText(/Full Name/i)).toHaveValue('Apolinario Mabini');
    expect(screen.getByText(/Autofilled from your saved details/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Fill Demo Guest/i }));
    expect(screen.getByLabelText(/Full Name/i)).toHaveValue('Clara Recto');

    fireEvent.click(screen.getByRole('button', { name: /Clear saved details/i }));
    expect(window.localStorage.getItem('hms_guest_profile_v1')).toBeNull();
    expect(screen.getByLabelText(/Full Name/i)).toHaveValue('');

    // Return to Step 1 to verify EARLY10 eligibility badge (2026-12-10 is 2 days after 2026-12-08 < 7 days)
    fireEvent.click(screen.getByRole('button', { name: /1\. Suite & Fare/i }));
    expect(screen.getByText(/Book 7\+ days in advance/i)).toBeInTheDocument();
  });
});

describe('LuxuryLandingClient', () => {
  it('renders Casa Mabini boutique layout, quick stay bar forwarding dates, 7-effect motion classes, PAID stamp motif, and enforces firewall & flat PHP rules', () => {
    const { container } = render(
      <LuxuryLandingClient initialCategories={mockCategories} />,
    );

    expect(screen.getByRole('button', { name: 'Toggle color theme' })).toBeInTheDocument();
    expect(screen.getByText('Quiet Rooms on')).toBeInTheDocument();
    expect(screen.getByText('A. Mabini Since 1938.')).toBeInTheDocument();

    // Quick stay search forwards check-in / check-out / adults / children to /book & suite links
    const checkAvailLink = screen.getByRole('link', { name: /Search Available Suites/i });
    expect(checkAvailLink.getAttribute('href')).toMatch(/^\/book\?checkIn=.*&checkOut=.*&adults=2&children=0/);

    const selectSuiteLinks = screen.getAllByRole('link', { name: 'Select Suite' });
    expect(selectSuiteLinks[0]?.getAttribute('href')).toMatch(/\/book\?category=cat_standard&checkIn=/);

    // Boutique metrics
    expect(screen.getByText('14')).toBeInTheDocument();
    expect(screen.getByText('3')).toBeInTheDocument();
    expect(screen.getByText('₱2,800')).toBeInTheDocument();
    expect(screen.getByText('100%')).toBeInTheDocument();

    // 3 signature suite cards
    expect(screen.getByText('Standard Mabini')).toBeInTheDocument();
    expect(screen.getByText('Deluxe Courtyard')).toBeInTheDocument();
    expect(screen.getByText('Mabini Heritage Suite')).toBeInTheDocument();

    // Curated motion CSS classes
    expect(container.querySelectorAll('.kinetic-reveal').length).toBeGreaterThanOrEqual(2);
    expect(container.querySelectorAll('.line-draw').length).toBeGreaterThanOrEqual(1);
    expect(container.querySelectorAll('.mask-reveal').length).toBe(3);
    expect(container.querySelectorAll('.light-sweep').length).toBeGreaterThanOrEqual(2);
    expect(screen.getByTestId('hero-parallax-frame')).toBeInTheDocument();

    // Stamped PAID receipt card motif + Replay Stamp
    const receiptCard = screen.getByTestId('landing-receipt-card');
    expect(within(receiptCard).getByText('TIN: 009-482-715-000')).toBeInTheDocument();
    expect(within(receiptCard).getByText('₱5,600.00')).toBeInTheDocument();
    const paidStamp = screen.getByTestId('landing-paid-stamp');
    expect(paidStamp.className).toContain('stamp-in');
    expect(within(paidStamp).getByText('PAID')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Replay Stamp/i }));
    expect(within(screen.getByTestId('landing-paid-stamp')).getByText('PAID')).toBeInTheDocument();

    // Firewall & zero VAT/SC/PWD
    expect(document.body.textContent).not.toMatch(/\bRoom\s+\d+\b/i);
    expect(document.body.textContent).not.toMatch(/\bFloor\s+\d+\b/i);
    expect(document.body.textContent).not.toMatch(/senior citizen|pwd discount|12% vat|vatable/i);
  });
});
