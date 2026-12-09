import { describe, expect, it } from 'vitest';
import { CURRENCY, DEFAULT_PROPERTY_RECEIPT_HEADER, type BookingDoc } from './index';
import {
  buildGuestRegistrationCard,
  PHILIPPINE_HOTEL_STAY_TERMS,
} from './registrationCard';

describe('Printable Guest Registration Card builder', () => {
  it('builds a staff-only Philippine registration card with guest details, room label, and stay terms', () => {
    const booking: BookingDoc = {
      id: 'bk_reg_1',
      confirmationCode: 'MAB205',
      propertyId: 'prop_demo_manila',
      categoryId: 'cat_suite',
      roomId: 'room_205',
      checkIn: '2026-12-10',
      checkOut: '2026-12-13',
      nights: 3,
      adults: 2,
      children: 1,
      guest: {
        fullName: 'Gabriela Silang',
        surnameLower: 'silang',
        email: 'gabriela@example.ph',
        phone: '+639175551234',
      },
      status: 'checked_in',
      paymentStatus: 'partially_paid',
      totalCentavos: 1_950_000,
      paidCentavos: 1_000_000,
      balanceCentavos: 950_000,
      currency: CURRENCY,
      source: 'front_desk',
      stayTokenHash: 'hash',
      placementPreference: ['quiet', 'near_elevator'],
      activeKeyCount: 2,
      createdByUid: 'staff_1',
      createdAt: 1_765_324_800_000,
      updatedAt: 1_765_324_800_000,
    };

    const card = buildGuestRegistrationCard({
      booking,
      categoryName: 'Mabini Heritage Suite',
      roomNumber: '205',
      issuedAtMs: 1_765_324_800_000,
    });

    expect(card.cardNumber).toBe('RC-MAB205');
    expect(card.header).toEqual(DEFAULT_PROPERTY_RECEIPT_HEADER);
    expect(card.roomNumberLabel).toBe('Room 205');
    expect(card.guestName).toBe('Gabriela Silang');
    expect(card.guestEmail).toBe('gabriela@example.ph');
    expect(card.guestPhone).toBe('+639175551234');
    expect(card.adults).toBe(2);
    expect(card.children).toBe(1);
    expect(card.checkInTime).toBe('14:00');
    expect(card.checkOutTime).toBe('12:00');
    expect(card.activeKeyCount).toBe(2);
    expect(card.placementPreference).toEqual(['quiet', 'near_elevator']);
    expect(card.totalCentavos).toBe(1_950_000);
    expect(card.balanceCentavos).toBe(950_000);
    expect(card.stayTerms).toEqual(PHILIPPINE_HOTEL_STAY_TERMS);
    expect(PHILIPPINE_HOTEL_STAY_TERMS.join(' ')).toMatch(/RA 10173|Data Privacy/i);
    expect(JSON.stringify(card)).not.toMatch(
      /\bvat\b|vatable|12% vat|vat amount|zero-rated|senior citizen|pwd discount|sc\/pwd/i,
    );
  });

  it('defaults unassigned roomNumber to Unassigned and validates centavos', () => {
    const booking: BookingDoc = {
      id: 'bk_reg_2',
      confirmationCode: 'MAB206',
      propertyId: 'prop_demo_manila',
      categoryId: 'cat_standard',
      roomId: null,
      checkIn: '2026-12-10',
      checkOut: '2026-12-11',
      nights: 1,
      adults: 1,
      children: 0,
      guest: {
        fullName: 'Andres Bonifacio',
        surnameLower: 'bonifacio',
        email: 'andres@example.ph',
        phone: '+639170001111',
      },
      status: 'confirmed',
      paymentStatus: 'unpaid',
      totalCentavos: 280_000,
      paidCentavos: 0,
      balanceCentavos: 280_000,
      currency: CURRENCY,
      source: 'walk_in',
      stayTokenHash: 'hash',
      createdByUid: 'staff_1',
      createdAt: 1_765_324_800_000,
      updatedAt: 1_765_324_800_000,
    };

    const card = buildGuestRegistrationCard({
      booking,
      categoryName: 'Standard Mabini',
      roomNumber: null,
      property: {
        name: 'Hotel Mabini',
        checkInTime: '15:00',
        checkOutTime: '11:00',
      },
    });
    expect(card.roomNumberLabel).toBe('Unassigned');
    expect(card.header.propertyName).toBe('Hotel Mabini');
    expect(card.checkInTime).toBe('15:00');
    expect(card.checkOutTime).toBe('11:00');
    expect(card.activeKeyCount).toBe(0);

    expect(() =>
      buildGuestRegistrationCard({
        booking: { ...booking, totalCentavos: 280.5 },
        categoryName: 'Standard Mabini',
      }),
    ).toThrow(RangeError);
  });
});
