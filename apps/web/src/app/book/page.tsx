import React from 'react';
import { DEFAULT_PROPERTY_ID, nightsOf, parseUtcDateKey } from '@hms/domain';
import { StorefrontBookingClient } from '@/components/storefront/StorefrontBookingClient';

type SearchParamValue = string | string[] | undefined;

function firstParam(val: SearchParamValue): string | undefined {
  if (typeof val === 'string') {
    const trimmed = val.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  }
  if (Array.isArray(val) && typeof val[0] === 'string') {
    const trimmed = val[0].trim();
    return trimmed.length > 0 ? trimmed : undefined;
  }
  return undefined;
}

function parseBoundedInt(
  raw: string | undefined,
  min: number,
  max: number,
): number | undefined {
  if (!raw) return undefined;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    return undefined;
  }
  return parsed;
}

function isValidDateKey(raw: string | undefined): raw is string {
  if (!raw) return false;
  try {
    parseUtcDateKey(raw);
    return true;
  } catch {
    return false;
  }
}

export default async function PublicBookPage({
  searchParams,
}: {
  searchParams: Promise<{
    category?: SearchParamValue;
    checkIn?: SearchParamValue;
    checkOut?: SearchParamValue;
    adults?: SearchParamValue;
    children?: SearchParamValue;
  }>;
}) {
  const resolved = await searchParams;
  const rawCategory = firstParam(resolved.category);
  const rawCheckIn = firstParam(resolved.checkIn);
  const rawCheckOut = firstParam(resolved.checkOut);
  const initialAdults = parseBoundedInt(firstParam(resolved.adults), 1, 10);
  const initialChildren = parseBoundedInt(firstParam(resolved.children), 0, 10);

  let initialCheckIn: string | undefined;
  let initialCheckOut: string | undefined;
  if (isValidDateKey(rawCheckIn) && isValidDateKey(rawCheckOut)) {
    try {
      nightsOf(rawCheckIn, rawCheckOut);
      initialCheckIn = rawCheckIn;
      initialCheckOut = rawCheckOut;
    } catch {
      initialCheckIn = undefined;
      initialCheckOut = undefined;
    }
  }

  const initialCategoryId =
    rawCategory &&
    rawCategory.length <= 128 &&
    !rawCategory.includes('/') &&
    !rawCategory.includes('\\')
      ? rawCategory
      : undefined;

  return (
    <StorefrontBookingClient
      propertyId={DEFAULT_PROPERTY_ID}
      initialCategoryId={initialCategoryId}
      initialCheckIn={initialCheckIn}
      initialCheckOut={initialCheckOut}
      initialAdults={initialAdults}
      initialChildren={initialChildren}
    />
  );
}
