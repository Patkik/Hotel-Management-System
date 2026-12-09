import '@testing-library/jest-dom/vitest';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { RoomCategoryDoc } from '@hms/domain';
import { LuxuryLandingClient } from './LuxuryLandingClient';

const mockCategories: RoomCategoryDoc[] = [
  {
    id: 'cat_standard',
    name: 'Standard Mabini',
    description: 'Cozy air-conditioned Queen room with local hardwood accents',
    maxGuests: 2,
    baseRateCentavos: 280000,
    physicalRoomCount: 6,
    amenities: ['wifi', 'ac', 'rain_shower', 'cable_tv'],
    sortOrder: 1,
  },
  {
    id: 'cat_deluxe',
    name: 'Deluxe Courtyard',
    description: 'Spacious Twin or King room overlooking the Mabini courtyard',
    maxGuests: 3,
    baseRateCentavos: 420000,
    physicalRoomCount: 5,
    amenities: ['wifi', 'ac', 'work_desk', 'mini_ref', 'balcony'],
    sortOrder: 2,
  },
  {
    id: 'cat_suite',
    name: 'Mabini Heritage Suite',
    description: 'Corner boutique suite with separate lounge and capiz window bay',
    maxGuests: 4,
    baseRateCentavos: 650000,
    physicalRoomCount: 3,
    amenities: ['wifi', 'ac', 'living_area', 'espresso_bar', 'bathtub'],
    sortOrder: 3,
  },
];

function mockMatchMedia(reducedMotion: boolean) {
  const listeners: Array<(e: MediaQueryListEvent) => void> = [];
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: query.includes('prefers-reduced-motion') ? reducedMotion : false,
      media: query,
      onchange: null,
      addEventListener: (_: string, cb: (e: MediaQueryListEvent) => void) => {
        listeners.push(cb);
      },
      removeEventListener: (_: string, cb: (e: MediaQueryListEvent) => void) => {
        const idx = listeners.indexOf(cb);
        if (idx >= 0) listeners.splice(idx, 1);
      },
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
}

describe('LuxuryLandingClient (Wave-Split Refactor & Motion)', () => {
  beforeEach(() => {
    mockMatchMedia(false);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('renders asymmetric wave-split hero, integrated nav, floating search dock, and Discover More carousel', () => {
    const { container } = render(
      <LuxuryLandingClient
        initialCategories={mockCategories}
        propertyName="Casa Mabini Boutique Hotel"
        checkInTime="14:00"
        checkOutTime="12:00"
      />,
    );

    // Skip link & integrated header navigation
    expect(screen.getByRole('link', { name: /Skip to main content/i })).toHaveAttribute(
      'href',
      '#main-content',
    );
    const nav = screen.getByRole('navigation', { name: 'Primary navigation' });
    expect(within(nav).getByRole('link', { name: 'Suites' })).toHaveAttribute('href', '#suites');
    expect(within(nav).getByRole('link', { name: 'Transparency' })).toHaveAttribute(
      'href',
      '#transparency',
    );
    expect(within(nav).getByRole('link', { name: 'Staff Sign In' })).toHaveAttribute(
      'href',
      '/login',
    );

    // Editorial wave hero & parallax visual frame
    expect(
      screen.getByRole('heading', { name: /Quiet Rooms on A\. Mabini Since 1938\./i }),
    ).toBeInTheDocument();
    expect(screen.getByTestId('hero-wave-divider')).toBeInTheDocument();
    expect(screen.getByTestId('hero-parallax-frame')).toBeInTheDocument();
    expect(screen.getByTestId('hero-corner-accent')).toBeInTheDocument();
    expect(container.querySelectorAll('.line-draw').length).toBeGreaterThanOrEqual(1);
    expect(container.querySelectorAll('.kinetic-reveal').length).toBeGreaterThanOrEqual(2);

    // Floating hero booking bar (role="search")
    const searchDock = screen.getByRole('search', { name: /Stay availability search/i });
    expect(searchDock).toBeInTheDocument();
    expect(within(searchDock).getByRole('button', { name: /Guests/i })).toHaveTextContent(
      /2 Adults/i,
    );
    const searchLink = within(searchDock).getByRole('link', {
      name: /Search Available Suites/i,
    });
    expect(searchLink.getAttribute('href')).toMatch(
      /^\/book\?checkIn=\d{4}-\d{2}-\d{2}&checkOut=\d{4}-\d{2}-\d{2}&adults=2&children=0$/,
    );

    // Discover More story carousel starts at 01 / 03
    const discoverRegion = screen.getByTestId('hero-discover-carousel');
    expect(within(discoverRegion).getByText('Discover More')).toBeInTheDocument();
    expect(within(discoverRegion).getByText('01 / 03')).toBeInTheDocument();
  });

  it('cycles Discover More slides cleanly via Next, Previous, and direct indicator buttons', () => {
    render(<LuxuryLandingClient initialCategories={mockCategories} />);

    const discoverRegion = screen.getByTestId('hero-discover-carousel');
    const nextBtn = within(discoverRegion).getByRole('button', {
      name: 'Next property highlight',
    });
    const prevBtn = within(discoverRegion).getByRole('button', {
      name: 'Previous property highlight',
    });

    expect(within(discoverRegion).getByText('01 / 03')).toBeInTheDocument();
    const initialTitle = screen.getByTestId('hero-discover-title').textContent;

    fireEvent.click(nextBtn);
    expect(within(discoverRegion).getByText('02 / 03')).toBeInTheDocument();
    const secondTitle = screen.getByTestId('hero-discover-title').textContent;
    expect(secondTitle).not.toBe(initialTitle);

    fireEvent.click(nextBtn);
    expect(within(discoverRegion).getByText('03 / 03')).toBeInTheDocument();

    // Wraps cleanly back to 01 / 03
    fireEvent.click(nextBtn);
    expect(within(discoverRegion).getByText('01 / 03')).toBeInTheDocument();

    // Wraps backward to 03 / 03
    fireEvent.click(prevBtn);
    expect(within(discoverRegion).getByText('03 / 03')).toBeInTheDocument();

    // Jump directly to slide 2
    const slide2Btn = within(discoverRegion).getByRole('button', {
      name: /Show highlight 2 of 3/i,
    });
    fireEvent.click(slide2Btn);
    expect(within(discoverRegion).getByText('02 / 03')).toBeInTheDocument();
  });

  it('updates guest counts via popover steppers, selects start/end dates via interactive calendar + Confirm, and forwards params to /book and Select Suite', () => {
    render(<LuxuryLandingClient initialCategories={mockCategories} />);

    const searchDock = screen.getByRole('search', { name: /Stay availability search/i });
    const guestsTrigger = within(searchDock).getByRole('button', { name: /Guests/i });

    // Open guests popover and adjust adults & children
    fireEvent.click(guestsTrigger);
    const incAdults = screen.getByRole('button', { name: 'Increase adults' });
    const decAdults = screen.getByRole('button', { name: 'Decrease adults' });
    const incChildren = screen.getByRole('button', { name: 'Increase children' });
    const decChildren = screen.getByRole('button', { name: 'Decrease children' });

    expect(decChildren).toBeDisabled();
    expect(decAdults).not.toBeDisabled();

    fireEvent.click(incAdults);
    fireEvent.click(incChildren);
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));

    expect(guestsTrigger).toHaveTextContent('3 Adults, 1 Child');

    // Open interactive calendar, pick Check-in -> Check-out -> Confirm Dates
    const checkInBtn = within(searchDock).getByRole('button', { name: /Check In/i });
    fireEvent.click(checkInBtn);
    const calendarDialog = screen.getByRole('dialog', { name: /Select stay dates/i });

    const enabledDays = within(calendarDialog)
      .getAllByRole('button')
      .filter(
        (btn) =>
          btn.getAttribute('data-testid')?.startsWith('calendar-day-') &&
          !(btn as HTMLButtonElement).disabled,
      );
    const startBtn = enabledDays[2]!;
    const endBtn = enabledDays[6]!;
    const expectedStart = startBtn.getAttribute('data-testid')!.replace('calendar-day-', '');
    const expectedEnd = endBtn.getAttribute('data-testid')!.replace('calendar-day-', '');

    fireEvent.click(startBtn);
    const confirmBtn = within(calendarDialog).getByRole('button', { name: /Confirm Dates/i });
    expect(confirmBtn).toBeDisabled();

    fireEvent.click(endBtn);
    expect(confirmBtn).toBeEnabled();
    fireEvent.click(confirmBtn);

    expect(within(searchDock).getByText('4 nights')).toBeInTheDocument();

    const searchLink = within(searchDock).getByRole('link', {
      name: /Search Available Suites/i,
    });
    expect(searchLink).toHaveAttribute(
      'href',
      `/book?checkIn=${expectedStart}&checkOut=${expectedEnd}&adults=3&children=1`,
    );

    const selectSuiteLinks = screen.getAllByRole('link', { name: 'Select Suite' });
    expect(selectSuiteLinks[0]).toHaveAttribute(
      'href',
      `/book?category=cat_standard&checkIn=${expectedStart}&checkOut=${expectedEnd}&adults=3&children=1`,
    );
  });

  it('renders an actionable empty state when no room categories are provided', () => {
    render(<LuxuryLandingClient initialCategories={[]} />);

    const suitesSection = screen.getByRole('region', {
      name: 'Signature Suite Categories',
    });
    expect(
      within(suitesSection).getByText(/Room categories are currently updating/i),
    ).toBeInTheDocument();
    expect(
      within(suitesSection).getByRole('link', { name: /Check Live Availability/i }),
    ).toHaveAttribute('href', expect.stringMatching(/^\/book\?/));
  });

  it('honors prefers-reduced-motion, Staff-Only Room Firewall, Flat PHP, and zero em dashes in UI copy', () => {
    mockMatchMedia(true);
    render(<LuxuryLandingClient initialCategories={mockCategories} />);

    fireEvent.scroll(window, { target: { scrollY: 320 } });
    const parallaxFrame = screen.getByTestId('hero-parallax-frame');
    expect(['none', 'translate3d(0, 0, 0)', 'translate3d(0px, 0px, 0px)']).toContain(
      parallaxFrame.style.transform,
    );

    const text = document.body.textContent ?? '';
    expect(text).not.toMatch(/\bRoom\s+\d+\b|\bFloor\s+\d+\b|\broomId\b|\broomNumber\b|\bfloorId\b/i);
    expect(text).not.toMatch(/senior citizen|pwd discount|12%\s*vat|vatable/i);
    expect(text).not.toContain('\u2014');
  });
});
