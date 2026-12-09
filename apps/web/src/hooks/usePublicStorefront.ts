'use client';

import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  computePublicCategoryOffers,
  nightsOf,
  type AvailabilityDoc,
  type CancellationPolicy,
  type PublicCategoryOffer,
  type RatePlanDoc,
  type RoomCategoryDoc,
} from '@hms/domain';
import { isEmulatorMode } from '@/lib/firebase';

export interface PublicPropertySummary {
  id: string;
  name: string;
  timezone: string;
  currency: string;
  businessDate?: string;
  checkInTime: string;
  checkOutTime: string;
  cancellationPolicy?: CancellationPolicy;
}

interface StorefrontSnapshotResponse {
  property: PublicPropertySummary;
  categories: RoomCategoryDoc[];
  availability: AvailabilityDoc[];
  ratePlans: RatePlanDoc[];
}

export const publicStorefrontQueryKeys = {
  snapshot: (propertyId: string, checkIn: string, checkOut: string) =>
    ['public', propertyId, 'storefront', checkIn, checkOut] as const,
};

export interface UsePublicStorefrontResult {
  categories: RoomCategoryDoc[];
  offers: PublicCategoryOffer[];
  ratePlans: RatePlanDoc[];
  propertySummary: PublicPropertySummary | null;
  dateRangeError: string | null;
  isLoading: boolean;
  error: string | null;
}

/**
 * Staff-Only Room Visualization Firewall:
 * Reads public availability via the short-TTL cached `/api/public/storefront` endpoint.
 * Never opens direct Firestore listeners or reads `rooms`, `floors`, or `roomSchedules`.
 */
export function usePublicStorefront(params: {
  propertyId: string;
  checkIn: string;
  checkOut: string;
  guests: number;
}): UsePublicStorefrontResult {
  const { propertyId, checkIn, checkOut, guests } = params;

  const dateValidation = useMemo(() => {
    try {
      nightsOf(checkIn, checkOut);
      return { valid: true as const, message: null };
    } catch (err) {
      return {
        valid: false as const,
        message: err instanceof Error ? err.message : 'Invalid stay date range',
      };
    }
  }, [checkIn, checkOut]);

  const emulator = isEmulatorMode();
  const { data, isLoading, error } = useQuery<StorefrontSnapshotResponse, Error>({
    queryKey: publicStorefrontQueryKeys.snapshot(propertyId, checkIn, checkOut),
    enabled: Boolean(propertyId) && dateValidation.valid,
    staleTime: emulator ? 0 : 15_000,
    refetchOnWindowFocus: true,
    refetchOnMount: 'always',
    queryFn: async () => {
      const url =
        `/api/public/storefront?propertyId=${encodeURIComponent(propertyId)}` +
        `&checkIn=${encodeURIComponent(checkIn)}` +
        `&checkOut=${encodeURIComponent(checkOut)}`;
      const res = await fetch(url, {
        cache: emulator ? 'no-store' : 'default',
      });
      if (!res.ok) {
        let message = `Failed to load availability (${res.status})`;
        try {
          const errJson = (await res.json()) as { error?: string };
          if (errJson?.error) message = errJson.error;
        } catch {
          // ignore parse errors
        }
        throw new Error(message);
      }
      return (await res.json()) as StorefrontSnapshotResponse;
    },
  });

  const categories = useMemo(() => data?.categories ?? [], [data?.categories]);
  const availability = useMemo(() => data?.availability ?? [], [data?.availability]);
  const ratePlans = useMemo(() => data?.ratePlans ?? [], [data?.ratePlans]);
  const propertySummary = data?.property ?? null;

  const offers = useMemo(() => {
    if (!dateValidation.valid || categories.length === 0) {
      return [];
    }
    const safeGuests = Number.isSafeInteger(guests) && guests >= 1 ? guests : 1;
    return computePublicCategoryOffers({
      categories,
      availability,
      checkIn,
      checkOut,
      guests: safeGuests,
    });
  }, [availability, categories, checkIn, checkOut, dateValidation.valid, guests]);

  return {
    categories,
    offers,
    ratePlans,
    propertySummary,
    dateRangeError: dateValidation.message,
    isLoading: Boolean(propertyId) && dateValidation.valid && isLoading,
    error: error ? error.message : null,
  };
}
