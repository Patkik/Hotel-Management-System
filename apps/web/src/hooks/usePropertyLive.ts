'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  collection,
  doc,
  onSnapshot,
  type DocumentData,
  type QuerySnapshot,
} from 'firebase/firestore';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  AvailabilityDoc,
  BookingDoc,
  FloorDoc,
  HoldDoc,
  PaymentSessionDoc,
  PropertyDoc,
  RateCalendarDoc,
  RoomCategoryDoc,
  RoomDoc,
  RoomScheduleDoc,
  StaffRole,
} from '@hms/domain';
import { getFirebaseClient, isLocalSandboxMode } from '@/lib/firebase';
import { getSandboxPropertySnapshot, subscribeSandboxData } from '@/lib/localSandbox';

export const propertyQueryKeys = {
  property: (propertyId: string) => ['hms', propertyId, 'property'] as const,
  categories: (propertyId: string) => ['hms', propertyId, 'roomCategories'] as const,
  floors: (propertyId: string) => ['hms', propertyId, 'floors'] as const,
  rooms: (propertyId: string) => ['hms', propertyId, 'rooms'] as const,
  roomSchedules: (propertyId: string) => ['hms', propertyId, 'roomSchedules'] as const,
  availability: (propertyId: string) => ['hms', propertyId, 'availability'] as const,
  bookings: (propertyId: string) => ['hms', propertyId, 'bookings'] as const,
  holds: (propertyId: string) => ['hms', propertyId, 'holds'] as const,
  paymentSessions: (propertyId: string) =>
    ['hms', propertyId, 'paymentSessions'] as const,
  rateCalendars: (propertyId: string) => ['hms', propertyId, 'rateCalendars'] as const,
};

function mapCollectionDocs<T extends { id: string }>(
  snapshot: QuerySnapshot<DocumentData>,
): T[] {
  return snapshot.docs.map((d) => ({
    ...(d.data() as Omit<T, 'id'>),
    id: d.id,
  })) as T[];
}

export interface LivePropertyData {
  property: PropertyDoc | null;
  categories: RoomCategoryDoc[];
  floors: FloorDoc[];
  rooms: RoomDoc[];
  roomSchedules: RoomScheduleDoc[];
  availability: AvailabilityDoc[];
  bookings: BookingDoc[];
  holds: HoldDoc[];
  paymentSessions: PaymentSessionDoc[];
  rateCalendars: RateCalendarDoc[];
  isFromCache: boolean;
  isOffline: boolean;
  isLoading: boolean;
  syncError: string | null;
}

export function usePropertyLive(
  propertyId: string,
  role: StaffRole | null,
  enabled: boolean,
): LivePropertyData {
  const queryClient = useQueryClient();
  const [cacheFlags, setCacheFlags] = useState<Record<string, boolean>>({});
  const [isOffline, setIsOffline] = useState<boolean>(false);
  const [initialLoaded, setInitialLoaded] = useState<boolean>(false);
  const [syncError, setSyncError] = useState<string | null>(null);

  const canReadFrontDesk =
    role === 'owner' || role === 'admin' || role === 'front_desk';

  useEffect(() => {
    if (typeof window === 'undefined') return;
    setIsOffline(!window.navigator.onLine);
    const onOnline = () => setIsOffline(false);
    const onOffline = () => setIsOffline(true);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  useEffect(() => {
    if (!enabled || !role || !propertyId) {
      return;
    }

    if (isLocalSandboxMode()) {
      const syncSandbox = () => {
        const snap = getSandboxPropertySnapshot(propertyId);
        queryClient.setQueryData(propertyQueryKeys.property(propertyId), snap.property);
        queryClient.setQueryData(propertyQueryKeys.categories(propertyId), snap.categories);
        queryClient.setQueryData(propertyQueryKeys.floors(propertyId), snap.floors);
        queryClient.setQueryData(propertyQueryKeys.rooms(propertyId), snap.rooms);
        queryClient.setQueryData(propertyQueryKeys.roomSchedules(propertyId), snap.roomSchedules);
        queryClient.setQueryData(propertyQueryKeys.availability(propertyId), snap.availability);
        if (canReadFrontDesk) {
          queryClient.setQueryData(propertyQueryKeys.bookings(propertyId), snap.bookings);
          queryClient.setQueryData(propertyQueryKeys.holds(propertyId), snap.holds);
          queryClient.setQueryData(propertyQueryKeys.paymentSessions(propertyId), snap.paymentSessions);
          queryClient.setQueryData(propertyQueryKeys.rateCalendars(propertyId), snap.rateCalendars);
        }
        setInitialLoaded(true);
      };
      syncSandbox();
      return subscribeSandboxData(syncSandbox);
    }

    const { db } = getFirebaseClient();
    const unsubs: Array<() => void> = [];
    setSyncError(null);

    const markCache = (key: string, fromCache: boolean) => {
      setCacheFlags((prev) =>
        prev[key] === fromCache ? prev : { ...prev, [key]: fromCache },
      );
    };

    // 1. Property doc
    unsubs.push(
      onSnapshot(
        doc(db, 'properties', propertyId),
        { includeMetadataChanges: true },
        (snap) => {
          markCache('property', snap.metadata.fromCache);
          const data = snap.exists()
            ? ({ ...(snap.data() as Omit<PropertyDoc, 'id'>), id: snap.id } as PropertyDoc)
            : null;
          queryClient.setQueryData(propertyQueryKeys.property(propertyId), data);
          setInitialLoaded(true);
        },
        (err) => {
          setSyncError(err.message);
          setInitialLoaded(true);
        },
      ),
    );

    // 2. Categories
    unsubs.push(
      onSnapshot(
        collection(db, 'properties', propertyId, 'roomCategories'),
        { includeMetadataChanges: true },
        (snap) => {
          markCache('categories', snap.metadata.fromCache);
          const list = mapCollectionDocs<RoomCategoryDoc>(snap).sort(
            (a, b) => a.sortOrder - b.sortOrder,
          );
          queryClient.setQueryData(propertyQueryKeys.categories(propertyId), list);
        },
        (err) => setSyncError(err.message),
      ),
    );

    // 3. Floors (staff-only)
    unsubs.push(
      onSnapshot(
        collection(db, 'properties', propertyId, 'floors'),
        { includeMetadataChanges: true },
        (snap) => {
          markCache('floors', snap.metadata.fromCache);
          const list = mapCollectionDocs<FloorDoc>(snap).sort(
            (a, b) => a.floorNumber - b.floorNumber,
          );
          queryClient.setQueryData(propertyQueryKeys.floors(propertyId), list);
        },
        (err) => setSyncError(err.message),
      ),
    );

    // 4. Rooms (staff-only)
    unsubs.push(
      onSnapshot(
        collection(db, 'properties', propertyId, 'rooms'),
        { includeMetadataChanges: true },
        (snap) => {
          markCache('rooms', snap.metadata.fromCache);
          const list = mapCollectionDocs<RoomDoc>(snap).sort((a, b) => {
            if (a.floorNumber !== b.floorNumber) return a.floorNumber - b.floorNumber;
            return a.roomNumber.localeCompare(b.roomNumber, 'en', { numeric: true });
          });
          queryClient.setQueryData(propertyQueryKeys.rooms(propertyId), list);
        },
        (err) => setSyncError(err.message),
      ),
    );

    // 5. Room schedules (staff-only, zero PII)
    unsubs.push(
      onSnapshot(
        collection(db, 'properties', propertyId, 'roomSchedules'),
        { includeMetadataChanges: true },
        (snap) => {
          markCache('roomSchedules', snap.metadata.fromCache);
          const list = snap.docs.map((d) => d.data() as RoomScheduleDoc);
          queryClient.setQueryData(propertyQueryKeys.roomSchedules(propertyId), list);
        },
        (err) => setSyncError(err.message),
      ),
    );

    // 6. Availability
    unsubs.push(
      onSnapshot(
        collection(db, 'properties', propertyId, 'availability'),
        { includeMetadataChanges: true },
        (snap) => {
          markCache('availability', snap.metadata.fromCache);
          const list = snap.docs.map((d) => d.data() as AvailabilityDoc);
          queryClient.setQueryData(propertyQueryKeys.availability(propertyId), list);
        },
        (err) => setSyncError(err.message),
      ),
    );

    if (canReadFrontDesk) {
      // 7. Bookings
      unsubs.push(
        onSnapshot(
          collection(db, 'properties', propertyId, 'bookings'),
          { includeMetadataChanges: true },
          (snap) => {
            markCache('bookings', snap.metadata.fromCache);
            const list = mapCollectionDocs<BookingDoc>(snap);
            queryClient.setQueryData(propertyQueryKeys.bookings(propertyId), list);
          },
          (err) => setSyncError(err.message),
        ),
      );

      // 8. Holds
      unsubs.push(
        onSnapshot(
          collection(db, 'properties', propertyId, 'holds'),
          { includeMetadataChanges: true },
          (snap) => {
            markCache('holds', snap.metadata.fromCache);
            const list = mapCollectionDocs<HoldDoc>(snap);
            queryClient.setQueryData(propertyQueryKeys.holds(propertyId), list);
          },
          (err) => setSyncError(err.message),
        ),
      );

      // 9. Payment Sessions
      unsubs.push(
        onSnapshot(
          collection(db, 'properties', propertyId, 'paymentSessions'),
          { includeMetadataChanges: true },
          (snap) => {
            markCache('paymentSessions', snap.metadata.fromCache);
            const list = mapCollectionDocs<PaymentSessionDoc>(snap);
            queryClient.setQueryData(propertyQueryKeys.paymentSessions(propertyId), list);
          },
          (err) => setSyncError(err.message),
        ),
      );

      // 10. Rate Calendars
      unsubs.push(
        onSnapshot(
          collection(db, 'properties', propertyId, 'rateCalendars'),
          { includeMetadataChanges: true },
          (snap) => {
            markCache('rateCalendars', snap.metadata.fromCache);
            const list = mapCollectionDocs<RateCalendarDoc>(snap);
            queryClient.setQueryData(propertyQueryKeys.rateCalendars(propertyId), list);
          },
          (err) => setSyncError(err.message),
        ),
      );
    }

    return () => {
      for (const unsub of unsubs) {
        unsub();
      }
    };
  }, [canReadFrontDesk, enabled, propertyId, queryClient, role]);

  const { data: property = null } = useQuery<PropertyDoc | null>({
    queryKey: propertyQueryKeys.property(propertyId),
    queryFn: () =>
      queryClient.getQueryData<PropertyDoc | null>(
        propertyQueryKeys.property(propertyId),
      ) ?? null,
    enabled: false,
    initialData: null,
  });

  const { data: categories = [] } = useQuery<RoomCategoryDoc[]>({
    queryKey: propertyQueryKeys.categories(propertyId),
    queryFn: () =>
      queryClient.getQueryData<RoomCategoryDoc[]>(
        propertyQueryKeys.categories(propertyId),
      ) ?? [],
    enabled: false,
    initialData: [],
  });

  const { data: floors = [] } = useQuery<FloorDoc[]>({
    queryKey: propertyQueryKeys.floors(propertyId),
    queryFn: () =>
      queryClient.getQueryData<FloorDoc[]>(propertyQueryKeys.floors(propertyId)) ?? [],
    enabled: false,
    initialData: [],
  });

  const { data: rooms = [] } = useQuery<RoomDoc[]>({
    queryKey: propertyQueryKeys.rooms(propertyId),
    queryFn: () =>
      queryClient.getQueryData<RoomDoc[]>(propertyQueryKeys.rooms(propertyId)) ?? [],
    enabled: false,
    initialData: [],
  });

  const { data: roomSchedules = [] } = useQuery<RoomScheduleDoc[]>({
    queryKey: propertyQueryKeys.roomSchedules(propertyId),
    queryFn: () =>
      queryClient.getQueryData<RoomScheduleDoc[]>(
        propertyQueryKeys.roomSchedules(propertyId),
      ) ?? [],
    enabled: false,
    initialData: [],
  });

  const { data: availability = [] } = useQuery<AvailabilityDoc[]>({
    queryKey: propertyQueryKeys.availability(propertyId),
    queryFn: () =>
      queryClient.getQueryData<AvailabilityDoc[]>(
        propertyQueryKeys.availability(propertyId),
      ) ?? [],
    enabled: false,
    initialData: [],
  });

  const { data: bookings = [] } = useQuery<BookingDoc[]>({
    queryKey: propertyQueryKeys.bookings(propertyId),
    queryFn: () =>
      queryClient.getQueryData<BookingDoc[]>(propertyQueryKeys.bookings(propertyId)) ??
      [],
    enabled: false,
    initialData: [],
  });

  const { data: holds = [] } = useQuery<HoldDoc[]>({
    queryKey: propertyQueryKeys.holds(propertyId),
    queryFn: () =>
      queryClient.getQueryData<HoldDoc[]>(propertyQueryKeys.holds(propertyId)) ?? [],
    enabled: false,
    initialData: [],
  });

  const { data: paymentSessions = [] } = useQuery<PaymentSessionDoc[]>({
    queryKey: propertyQueryKeys.paymentSessions(propertyId),
    queryFn: () =>
      queryClient.getQueryData<PaymentSessionDoc[]>(
        propertyQueryKeys.paymentSessions(propertyId),
      ) ?? [],
    enabled: false,
    initialData: [],
  });

  const { data: rateCalendars = [] } = useQuery<RateCalendarDoc[]>({
    queryKey: propertyQueryKeys.rateCalendars(propertyId),
    queryFn: () =>
      queryClient.getQueryData<RateCalendarDoc[]>(
        propertyQueryKeys.rateCalendars(propertyId),
      ) ?? [],
    enabled: false,
    initialData: [],
  });

  const isFromCache = useMemo(
    () => Object.values(cacheFlags).some(Boolean),
    [cacheFlags],
  );

  return {
    property,
    categories,
    floors,
    rooms,
    roomSchedules,
    availability,
    bookings,
    holds,
    paymentSessions,
    rateCalendars,
    isFromCache,
    isOffline,
    isLoading: enabled && !initialLoaded,
    syncError,
  };
}
