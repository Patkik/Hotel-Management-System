import { describe, expect, it } from 'vitest';
import {
  buildDotTourismSummary,
  buildEmergencyMusterList,
  buildUsaliReportCsv,
  buildUsaliSummary,
  evaluateStayRestrictions,
  UpsertStayRestrictionSchema,
} from './waveD';
import { t } from './i18n';

describe('Wave D domain helpers, USALI, restrictions, muster & i18n', () => {
  it('evaluates CTA, CTD, stopSell, min/max LOS, and EMSR-b floor fare restrictions', () => {
    const restrictions = [
      {
        id: 'cat_deluxe_2026-12-24',
        propertyId: 'prop_demo_manila',
        categoryId: 'cat_deluxe',
        dateKey: '2026-12-24',
        stopSell: false,
        closedToArrival: true,
        closedToDeparture: false,
        minLengthOfStay: 2,
        maxLengthOfStay: 5,
        minFareCentavos: 500_000,
      },
      {
        id: 'cat_deluxe_2026-12-25',
        propertyId: 'prop_demo_manila',
        categoryId: 'cat_deluxe',
        dateKey: '2026-12-25',
        stopSell: false,
        closedToArrival: false,
        closedToDeparture: true,
        minLengthOfStay: null,
        maxLengthOfStay: null,
        minFareCentavos: null,
      },
    ];

    const blocked = evaluateStayRestrictions({
      categoryId: 'cat_deluxe',
      checkIn: '2026-12-24',
      checkOut: '2026-12-25',
      nightlyRateCentavos: 450_000,
      restrictions,
    });

    expect(blocked.allowed).toBe(false);
    expect(blocked.reasons.some((r) => r.includes('Closed to arrival'))).toBe(true);
    expect(blocked.reasons.some((r) => r.includes('Closed to departure'))).toBe(true);
    expect(blocked.reasons.some((r) => r.includes('Minimum length of stay'))).toBe(true);
    expect(blocked.reasons.some((r) => r.includes('floor fare'))).toBe(true);

    const allowed = evaluateStayRestrictions({
      categoryId: 'cat_deluxe',
      checkIn: '2026-12-23',
      checkOut: '2026-12-26',
      nightlyRateCentavos: 550_000,
      restrictions,
    });
    expect(allowed.allowed).toBe(true);
    expect(allowed.reasons).toHaveLength(0);
  });

  it('builds USALI P&L summary and formula-safe RFC 4180 CSV', () => {
    const summary = buildUsaliSummary({
      propertyId: 'prop_demo_manila',
      startDate: '2026-12-01',
      endDate: '2026-12-07',
      availableRoomNights: 84,
      revenues: {
        roomsCentavos: 20_000_000,
        fnbCentavos: 4_000_000,
        spaCentavos: 1_500_000,
        eventsCentavos: 3_000_000,
        otherCentavos: 500_000,
      },
      expenses: [
        { department: 'rooms', amountCentavos: 4_000_000 },
        { department: 'fnb', amountCentavos: 1_500_000 },
        { department: 'undistributed_utilities', amountCentavos: 1_200_000 },
        { department: 'undistributed_admin', amountCentavos: 1_800_000 },
      ],
    });

    expect(summary.totalRevenueCentavos).toBe(29_000_000);
    expect(summary.totalExpenseCentavos).toBe(8_500_000);
    expect(summary.grossOperatingProfitCentavos).toBe(20_500_000);
    expect(summary.trevparCentavos).toBe(Math.round(29_000_000 / 84));
    expect(summary.gopparCentavos).toBe(Math.round(20_500_000 / 84));

    const csv = buildUsaliReportCsv(summary);
    expect(csv).toContain('Department,Revenue (PHP),Expenses (PHP),Departmental Profit (PHP)');
    expect(csv).toContain('Gross Operating Profit (GOP)');
  });

  it('builds sorted emergency muster manifest and PH DOT tourism summary', () => {
    const muster = buildEmergencyMusterList([
      {
        bookingId: 'bk_2',
        confirmationCode: 'CM-202',
        roomNumber: '202',
        floorNumber: 2,
        guestName: 'Pedro Penduko',
        phone: '+63 917 222 2222',
        adults: 2,
        children: 1,
        checkOut: '2026-12-10',
      },
      {
        bookingId: 'bk_1',
        confirmationCode: 'CM-101',
        roomNumber: '101',
        floorNumber: 1,
        guestName: 'Maria Clara',
        phone: '+63 917 111 1111',
        adults: 1,
        children: 0,
        checkOut: '2026-12-09',
      },
    ]);

    expect(muster.entries[0]?.roomNumber).toBe('101');
    expect(muster.totalOccupiedRooms).toBe(2);
    expect(muster.totalPersonsOnPremise).toBe(4);

    const dot = buildDotTourismSummary({
      startDate: '2026-12-01',
      endDate: '2026-12-31',
      availableRoomNights: 372,
      bookings: [
        { nights: 3, adults: 2, children: 0, nationality: 'PH' },
        { nights: 2, adults: 1, children: 1, nationality: 'JP' },
      ],
    });
    expect(dot.totalGuestArrivals).toBe(4);
    expect(dot.domesticArrivals).toBe(2);
    expect(dot.foreignArrivals).toBe(2);
    expect(dot.roomNightsSold).toBe(5);
  });

  it('validates StayRestriction schema and supports EN/FIL i18n keys', () => {
    expect(
      UpsertStayRestrictionSchema.safeParse({
        propertyId: 'prop_demo_manila',
        categoryId: 'cat_deluxe',
        dateKey: '2026-12-24',
        stopSell: false,
        closedToArrival: true,
        closedToDeparture: false,
        minLengthOfStay: 2,
        maxLengthOfStay: 7,
        minFareCentavos: 450_000,
      }).success,
    ).toBe(true);

    expect(t('en', 'nav.bookNow')).toBe('Book Direct');
    expect(t('tl', 'nav.bookNow')).toBe('Mag-book Direkta');
  });
});
