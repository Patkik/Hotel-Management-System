import { describe, expect, it } from 'vitest';
import type { AvailabilityDoc, RoomCategoryDoc } from './contracts';
import { computeDepositCentavos, computePublicCategoryOffers } from './storefront';

const CATEGORIES: RoomCategoryDoc[] = [
  {
    id: 'cat_deluxe',
    name: 'Deluxe Courtyard',
    description: 'Twin or King room',
    maxGuests: 3,
    baseRateCentavos: 420000,
    physicalRoomCount: 5,
    amenities: ['wifi', 'ac'],
    sortOrder: 2,
  },
  {
    id: 'cat_standard',
    name: 'Standard Mabini',
    description: 'Cozy Queen room',
    maxGuests: 2,
    baseRateCentavos: 280000,
    physicalRoomCount: 6,
    amenities: ['wifi', 'ac'],
    sortOrder: 1,
  },
];

describe('computeDepositCentavos', () => {
  it('computes exact full and 50% ceiling integer centavos', () => {
    expect(computeDepositCentavos(560000, 'full')).toBe(560000);
    expect(computeDepositCentavos(560000, 'deposit_50')).toBe(280000);
    expect(computeDepositCentavos(280001, 'deposit_50')).toBe(140001);
  });

  it('throws RangeError for non-positive, negative, or float centavos', () => {
    expect(() => computeDepositCentavos(0, 'full')).toThrow(RangeError);
    expect(() => computeDepositCentavos(-100, 'deposit_50')).toThrow(RangeError);
    expect(() => computeDepositCentavos(12.5, 'full')).toThrow(RangeError);
  });
});

describe('computePublicCategoryOffers', () => {
  it('sorts by sortOrder, uses bottleneck night availability, and applies seeded rates', () => {
    const availability: AvailabilityDoc[] = [
      {
        categoryId: 'cat_standard',
        dateKey: '2026-12-10',
        physicalRooms: 6,
        overbookingBuffer: 0,
        sold: 2,
        activeHolds: 1,
        rateCentavos: 280000,
      },
      {
        categoryId: 'cat_standard',
        dateKey: '2026-12-11',
        physicalRooms: 6,
        overbookingBuffer: 0,
        sold: 4,
        activeHolds: 1,
        rateCentavos: 310000,
      },
      {
        categoryId: 'cat_deluxe',
        dateKey: '2026-12-10',
        physicalRooms: 5,
        overbookingBuffer: 1,
        sold: 5,
        activeHolds: 1,
        rateCentavos: 420000,
      },
    ];

    const offers = computePublicCategoryOffers({
      categories: CATEGORIES,
      availability,
      checkIn: '2026-12-10',
      checkOut: '2026-12-12',
      guests: 2,
    });

    expect(offers.map((o) => o.category.id)).toEqual(['cat_standard', 'cat_deluxe']);

    const standard = offers[0]!;
    expect(standard.nights).toBe(2);
    expect(standard.availableRooms).toBe(1);
    expect(standard.meetsGuestCapacity).toBe(true);
    expect(standard.bookable).toBe(true);
    expect(standard.totalCentavos).toBe(590000);
    expect(standard.depositCentavos).toBe(295000);
    expect(standard.nightlyBreakdown).toEqual([
      { dateKey: '2026-12-10', rateCentavos: 280000, remainingRooms: 3 },
      { dateKey: '2026-12-11', rateCentavos: 310000, remainingRooms: 1 },
    ]);

    const deluxe = offers[1]!;
    expect(deluxe.availableRooms).toBe(0);
    expect(deluxe.bookable).toBe(false);
    // 2026-12-11 falls back to category baseRateCentavos & physicalRoomCount
    expect(deluxe.totalCentavos).toBe(840000);
    expect(deluxe.nightlyBreakdown[1]).toEqual({
      dateKey: '2026-12-11',
      rateCentavos: 420000,
      remainingRooms: 5,
    });
  });

  it('marks categories exceeding maxGuests as non-bookable and clamps negative availability to 0', () => {
    const availability: AvailabilityDoc[] = [
      {
        categoryId: 'cat_standard',
        dateKey: '2026-12-10',
        physicalRooms: 6,
        overbookingBuffer: 0,
        sold: 7,
        activeHolds: 1,
        rateCentavos: 280000,
      },
    ];

    const offers = computePublicCategoryOffers({
      categories: CATEGORIES,
      availability,
      checkIn: '2026-12-10',
      checkOut: '2026-12-11',
      guests: 3,
    });

    const standard = offers.find((o) => o.category.id === 'cat_standard')!;
    expect(standard.availableRooms).toBe(0);
    expect(standard.meetsGuestCapacity).toBe(false);
    expect(standard.bookable).toBe(false);

    const deluxe = offers.find((o) => o.category.id === 'cat_deluxe')!;
    expect(deluxe.meetsGuestCapacity).toBe(true);
    expect(deluxe.bookable).toBe(true);
  });

  it('rejects invalid guest count or stay ranges exceeding 30 nights', () => {
    expect(() =>
      computePublicCategoryOffers({
        categories: CATEGORIES,
        availability: [],
        checkIn: '2026-12-10',
        checkOut: '2026-12-11',
        guests: 0,
      }),
    ).toThrow(RangeError);

    expect(() =>
      computePublicCategoryOffers({
        categories: CATEGORIES,
        availability: [],
        checkIn: '2026-12-01',
        checkOut: '2027-01-05',
        guests: 2,
      }),
    ).toThrow(RangeError);
  });
});
