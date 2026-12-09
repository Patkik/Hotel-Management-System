import {
  PUBLIC_BOOKING_ADDON_CATALOG,
  type PublicBookingAddonCategory,
  type PublicPaymentOption,
} from './constants';
import type {
  AvailabilityDoc,
  PublicBookingAddonInput,
  RatePlanDoc,
  RoomCategoryDoc,
} from './contracts';
import { availabilityDocId } from './inventory';
import { assertCentavos, sumCentavos } from './money';
import { nightsOf, parseUtcDateKey } from './stay';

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

export interface ResolvedPublicBookingAddon {
  category: PublicBookingAddonCategory;
  label: string;
  unitPriceCentavos: number;
  quantity: number;
  totalCentavos: number;
}

export interface ResolvedPublicBookingAddonsSummary {
  items: ResolvedPublicBookingAddon[];
  extrasTotalCentavos: number;
}

/**
 * Resolves pre-booked storefront add-ons strictly against server/domain catalog prices
 * in integer centavos, sorted deterministically by catalog order.
 */
export function resolvePublicBookingAddons(
  addOns?: readonly PublicBookingAddonInput[],
): ResolvedPublicBookingAddonsSummary {
  if (!addOns || addOns.length === 0) {
    return { items: [], extrasTotalCentavos: 0 };
  }

  const specByCategory = new Map(
    PUBLIC_BOOKING_ADDON_CATALOG.map((spec, idx) => [spec.category, { spec, idx }] as const),
  );
  const seen = new Set<PublicBookingAddonCategory>();
  const resolved: Array<{ order: number; item: ResolvedPublicBookingAddon }> = [];

  for (const entry of addOns) {
    const found = specByCategory.get(entry.category);
    if (!found) {
      throw new RangeError(`Unsupported storefront add-on category '${String(entry.category)}'`);
    }
    if (seen.has(entry.category)) {
      throw new RangeError(`Duplicate storefront add-on category '${entry.category}'`);
    }
    seen.add(entry.category);

    const { spec, idx } = found;
    if (
      !Number.isSafeInteger(entry.quantity) ||
      entry.quantity < 1 ||
      entry.quantity > spec.maxQuantity
    ) {
      throw new RangeError(
        `Invalid quantity (${entry.quantity}) for add-on '${spec.category}' (expected 1..${spec.maxQuantity})`,
      );
    }

    const total = spec.unitPriceCentavos * entry.quantity;
    if (!Number.isSafeInteger(total)) {
      throw new RangeError(`Add-on total overflow for '${spec.category}'`);
    }

    resolved.push({
      order: idx,
      item: {
        category: spec.category,
        label: spec.label,
        unitPriceCentavos: assertCentavos(spec.unitPriceCentavos),
        quantity: entry.quantity,
        totalCentavos: assertCentavos(total),
      },
    });
  }

  resolved.sort((a, b) => a.order - b.order);
  const items = resolved.map((entry) => entry.item);
  const extrasTotalCentavos = sumCentavos(items.map((item) => item.totalCentavos));
  return { items, extrasTotalCentavos };
}

export interface RatePlanEligibilityResult {
  eligible: boolean;
  reason: string | null;
  adjustedTotalCentavos: number;
}

/**
 * Evaluates fare-tier eligibility and computes adjusted stay total in integer centavos
 * matching server logic (`Math.round((nightRate * rateAdjustmentBps) / 10000)` per night).
 */
export function evaluateRatePlanEligibility(input: {
  plan: Pick<RatePlanDoc, 'active' | 'minLengthOfStay' | 'minAdvanceDays' | 'rateAdjustmentBps'>;
  checkIn: string;
  nightlyRatesCentavos: readonly number[];
  businessDate?: string | null;
}): RatePlanEligibilityResult {
  const { plan, checkIn, nightlyRatesCentavos, businessDate } = input;
  const adjustedRates = nightlyRatesCentavos.map((rate) => {
    const safeRate = assertCentavos(rate);
    return assertCentavos(Math.round((safeRate * plan.rateAdjustmentBps) / 10000));
  });
  const adjustedTotalCentavos = sumCentavos(adjustedRates);

  if (!plan.active) {
    return { eligible: false, reason: 'Inactive rate plan', adjustedTotalCentavos };
  }

  const nightsCount = nightlyRatesCentavos.length;
  if (nightsCount < plan.minLengthOfStay) {
    return {
      eligible: false,
      reason: `Requires ${plan.minLengthOfStay}+ nights`,
      adjustedTotalCentavos,
    };
  }

  if (plan.minAdvanceDays > 0 && businessDate) {
    const advanceDays = Math.round(
      (parseUtcDateKey(checkIn) - parseUtcDateKey(businessDate)) / 86_400_000,
    );
    if (advanceDays < plan.minAdvanceDays) {
      return {
        eligible: false,
        reason: `Book ${plan.minAdvanceDays}+ days in advance`,
        adjustedTotalCentavos,
      };
    }
  }

  return { eligible: true, reason: null, adjustedTotalCentavos };
}
