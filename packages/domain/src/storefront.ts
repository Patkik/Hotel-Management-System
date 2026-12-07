import type { PublicPaymentOption } from './constants';
import type { AvailabilityDoc, RoomCategoryDoc } from './contracts';
import { availabilityDocId } from './inventory';
import { assertCentavos, sumCentavos } from './money';
import { nightsOf } from './stay';

export interface PublicNightlyBreakdown {
  dateKey: string;
  rateCentavos: number;
  remainingRooms: number;
}

export interface PublicCategoryOffer {
  category: RoomCategoryDoc;
  nights: number;
  availableRooms: number;
  meetsGuestCapacity: boolean;
  bookable: boolean;
  nightlyBreakdown: PublicNightlyBreakdown[];
  totalCentavos: number;
  depositCentavos: number;
}

/**
 * Computes PayMongo checkout amount in integer centavos without floating-point drift.
 */
export function computeDepositCentavos(
  totalCentavos: number,
  paymentOption: PublicPaymentOption,
): number {
  assertCentavos(totalCentavos);
  if (totalCentavos <= 0) {
    throw new RangeError(`totalCentavos must be positive (got ${totalCentavos})`);
  }
  if (paymentOption === 'full') {
    return totalCentavos;
  }
  return assertCentavos(Math.ceil(totalCentavos / 2));
}

/**
 * Derives category-only storefront offers from roomCategories and availability docs.
 * Preserves the Staff-Only Room Visualization Firewall (no room numbers or floor plans).
 */
export function computePublicCategoryOffers(input: {
  categories: readonly RoomCategoryDoc[];
  availability: readonly AvailabilityDoc[];
  checkIn: string;
  checkOut: string;
  guests: number;
}): PublicCategoryOffer[] {
  const { categories, availability, checkIn, checkOut, guests } = input;
  if (!Number.isSafeInteger(guests) || guests < 1) {
    throw new RangeError(`guests must be a positive safe integer (got ${guests})`);
  }

  const nights = nightsOf(checkIn, checkOut);
  const availMap = new Map<string, AvailabilityDoc>();
  for (const doc of availability) {
    availMap.set(availabilityDocId(doc.categoryId, doc.dateKey), doc);
  }

  return [...categories]
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((category) => {
      const nightlyBreakdown: PublicNightlyBreakdown[] = nights.map((dateKey) => {
        const doc = availMap.get(availabilityDocId(category.id, dateKey));
        if (doc) {
          const capacity = doc.physicalRooms + (doc.overbookingBuffer ?? 0);
          const remainingRooms = Math.max(0, capacity - doc.sold - doc.activeHolds);
          return {
            dateKey,
            rateCentavos: assertCentavos(doc.rateCentavos),
            remainingRooms,
          };
        }
        return {
          dateKey,
          rateCentavos: assertCentavos(category.baseRateCentavos),
          remainingRooms: Math.max(0, category.physicalRoomCount),
        };
      });

      const availableRooms = Math.min(...nightlyBreakdown.map((n) => n.remainingRooms));
      const totalCentavos = sumCentavos(nightlyBreakdown.map((n) => n.rateCentavos));
      const depositCentavos =
        totalCentavos > 0 ? computeDepositCentavos(totalCentavos, 'deposit_50') : 0;
      const meetsGuestCapacity = guests <= category.maxGuests;
      const bookable = meetsGuestCapacity && availableRooms > 0;

      return {
        category,
        nights: nights.length,
        availableRooms,
        meetsGuestCapacity,
        bookable,
        nightlyBreakdown,
        totalCentavos,
        depositCentavos,
      };
    });
}
