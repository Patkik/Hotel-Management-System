import React from 'react';
import {
  addDays,
  DEFAULT_PROPERTY_ID,
  DEFAULT_PROPERTY_RECEIPT_HEADER,
  type RoomCategoryDoc,
} from '@hms/domain';
import { LuxuryLandingClient } from '@/components/landing/LuxuryLandingClient';

export const dynamic = 'force-dynamic';

const FALLBACK_CATEGORIES: RoomCategoryDoc[] = [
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

function resolveFunctionsBaseUrl(): string {
  if (process.env.HMS_FUNCTIONS_BASE_URL) {
    return process.env.HMS_FUNCTIONS_BASE_URL.replace(/\/$/, '');
  }
  const projectId = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID || 'demo-hms';
  const region = process.env.NEXT_PUBLIC_FIREBASE_FUNCTIONS_REGION || 'us-central1';
  if (process.env.NEXT_PUBLIC_USE_EMULATORS === 'true') {
    return `http://127.0.0.1:5001/${projectId}/${region}`;
  }
  return `https://${region}-${projectId}.cloudfunctions.net`;
}

function getManilaTodayKey(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Manila',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

interface PublicSnapshotPayload {
  property?: {
    name?: string;
    checkInTime?: string;
    checkOutTime?: string;
  };
  categories?: RoomCategoryDoc[];
}

async function loadInitialLandingData(): Promise<{
  categories: RoomCategoryDoc[];
  propertyName: string;
  checkInTime: string;
  checkOutTime: string;
}> {
  const fallback = {
    categories: FALLBACK_CATEGORIES,
    propertyName: DEFAULT_PROPERTY_RECEIPT_HEADER.propertyName,
    checkInTime: '14:00',
    checkOutTime: '12:00',
  };

  try {
    const checkIn = getManilaTodayKey();
    const checkOut = addDays(checkIn, 2);
    const baseUrl = resolveFunctionsBaseUrl();
    const targetUrl =
      `${baseUrl}/getPublicStorefrontSnapshot` +
      `?propertyId=${encodeURIComponent(DEFAULT_PROPERTY_ID)}` +
      `&checkIn=${encodeURIComponent(checkIn)}` +
      `&checkOut=${encodeURIComponent(checkOut)}`;

    const res = await fetch(targetUrl, {
      method: 'GET',
      cache: 'no-store',
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(2500),
    });

    if (!res.ok) {
      return fallback;
    }

    const payload = (await res.json()) as PublicSnapshotPayload;
    const rawCategories = Array.isArray(payload.categories)
      ? payload.categories
      : [];

    if (rawCategories.length === 0) {
      return fallback;
    }

    // Staff-Only Room Visualization Firewall: pick strictly public category fields
    const categories: RoomCategoryDoc[] = rawCategories.map((c) => ({
      id: c.id,
      name: c.name,
      description: c.description,
      maxGuests: c.maxGuests,
      baseRateCentavos: c.baseRateCentavos,
      physicalRoomCount: c.physicalRoomCount,
      amenities: Array.isArray(c.amenities) ? c.amenities : [],
      sortOrder: c.sortOrder,
    }));

    return {
      categories,
      propertyName:
        payload.property?.name?.trim() ||
        DEFAULT_PROPERTY_RECEIPT_HEADER.propertyName,
      checkInTime: payload.property?.checkInTime || '14:00',
      checkOutTime: payload.property?.checkOutTime || '12:00',
    };
  } catch {
    return fallback;
  }
}

export default async function HomePage() {
  const data = await loadInitialLandingData();

  return (
    <LuxuryLandingClient
      initialCategories={data.categories}
      propertyName={data.propertyName}
      checkInTime={data.checkInTime}
      checkOutTime={data.checkOutTime}
    />
  );
}
