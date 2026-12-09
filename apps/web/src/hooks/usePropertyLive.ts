'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  collection,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  where,
  type DocumentData,
  type QuerySnapshot,
} from 'firebase/firestore';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  addDays,
  type AuditLogDoc,
  type AvailabilityDoc,
  type BookingDoc,
  type BreakfastRedemptionDoc,
  type FnbMenuItemDoc,
  type FnbOrderDoc,
  type FnbTableDoc,
  type FloorDoc,
  type HoldDoc,
  type KeyLogDoc,
  type NightAuditDayDoc,
  type PaymentSessionDoc,
  type PropertyDoc,
  type RateCalendarDoc,
  type RatePlanDoc,
  type RoomCategoryDoc,
  type RoomDoc,
  type RoomScheduleDoc,
  type StaffRole,
  type TransactionDoc,
} from '@hms/domain';
import { getFirebaseClient } from '@/lib/firebase';

function manilaTodayDateKey(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Manila',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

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
  transactions: (propertyId: string) => ['hms', propertyId, 'transactions'] as const,
  rateCalendars: (propertyId: string) => ['hms', propertyId, 'rateCalendars'] as const,
  ratePlans: (propertyId: string) => ['hms', propertyId, 'ratePlans'] as const,
  auditLogs: (propertyId: string) => ['hms', propertyId, 'auditLogs'] as const,
  auditDays: (propertyId: string) => ['hms', propertyId, 'auditDays'] as const,
  keyLogs: (propertyId: string) => ['hms', propertyId, 'keyLogs'] as const,
  fnbMenu: (propertyId: string) => ['hms', propertyId, 'fnbMenu'] as const,
  fnbTables: (propertyId: string) => ['hms', propertyId, 'fnbTables'] as const,
  fnbOrders: (propertyId: string) => ['hms', propertyId, 'fnbOrders'] as const,
  breakfastRedemptions: (propertyId: string) =>
    ['hms', propertyId, 'breakfastRedemptions'] as const,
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
  transactions: TransactionDoc[];
  rateCalendars: RateCalendarDoc[];
  ratePlans: RatePlanDoc[];
  auditLogs: AuditLogDoc[];
  auditDays?: NightAuditDayDoc[];
  keyLogs?: KeyLogDoc[];
  fnbMenu?: FnbMenuItemDoc[];
  fnbTables?: FnbTableDoc[];
  fnbOrders?: FnbOrderDoc[];
  breakfastRedemptions?: BreakfastRedemptionDoc[];
  isFromCache: boolean;
  isOffline: boolean;
  isLoading: boolean;
  syncError: string | null;
}

export function usePropertyLive(
  propertyId: string,
  role: StaffRole | null,
  enabled: boolean,
): LivePropertyData & {
  auditDays: NightAuditDayDoc[];
  keyLogs: KeyLogDoc[];
  fnbMenu: FnbMenuItemDoc[];
  fnbTables: FnbTableDoc[];
  fnbOrders: FnbOrderDoc[];
  breakfastRedemptions: BreakfastRedemptionDoc[];
} {
  const queryClient = useQueryClient();
  const [cacheFlags, setCacheFlags] = useState<Record<string, boolean>>({});
  const [isOffline, setIsOffline] = useState<boolean>(false);
  const [initialLoaded, setInitialLoaded] = useState<boolean>(false);
  const [syncError, setSyncError] = useState<string | null>(null);

  const canReadFrontDesk =
    role === 'owner' || role === 'admin' || role === 'front_desk';
  const canReadRooms =
    role === 'owner' ||
    role === 'admin' ||
    role === 'front_desk' ||
    role === 'housekeeping';
  const canReadFnb =
    role === 'owner' || role === 'admin' || role === 'front_desk' || role === 'fnb';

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

  const activeBookingsRef = useRef<BookingDoc[]>([]);
  const recentBookingsRef = useRef<BookingDoc[]>([]);
  const unsettledCheckedOutRef = useRef<BookingDoc[]>([]);

  const { data: property = null } = useQuery<PropertyDoc | null>({
    queryKey: propertyQueryKeys.property(propertyId),
    queryFn: () =>
      queryClient.getQueryData<PropertyDoc | null>(
        propertyQueryKeys.property(propertyId),
      ) ?? null,
    enabled: false,
    initialData: null,
  });

  const anchorDate = property?.businessDate ?? manilaTodayDateKey();
  const windowStart = useMemo(() => addDays(anchorDate, -7), [anchorDate]);
  const windowEnd = useMemo(() => addDays(anchorDate, 60), [anchorDate]);

  // 1. Property doc listener (separate effect so window bounds stabilize quickly)
  useEffect(() => {
    if (!enabled || !role || !propertyId) {
      return;
    }

    const { db } = getFirebaseClient();
    setSyncError(null);

    const markCache = (key: string, fromCache: boolean) => {
      setCacheFlags((prev) =>
        prev[key] === fromCache ? prev : { ...prev, [key]: fromCache },
      );
    };

    return onSnapshot(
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
    );
  }, [enabled, propertyId, queryClient, role]);

  useEffect(() => {
    if (!enabled || !role || !propertyId) {
      return;
    }

    const { db } = getFirebaseClient();
    const unsubs: Array<() => void> = [];
    activeBookingsRef.current = [];
    recentBookingsRef.current = [];
    unsettledCheckedOutRef.current = [];
    setSyncError(null);

    const markCache = (key: string, fromCache: boolean) => {
      setCacheFlags((prev) =>
        prev[key] === fromCache ? prev : { ...prev, [key]: fromCache },
      );
    };

    const publishMergedBookings = () => {
      const merged = new Map<string, BookingDoc>();
      for (const b of unsettledCheckedOutRef.current) merged.set(b.id, b);
      for (const b of recentBookingsRef.current) merged.set(b.id, b);
      for (const b of activeBookingsRef.current) merged.set(b.id, b);
      queryClient.setQueryData(
        propertyQueryKeys.bookings(propertyId),
        Array.from(merged.values()),
      );
    };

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

    if (canReadRooms) {
      // 3. Floors (staff room-visualization roles only — denied to fnb)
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

      // 4. Rooms (staff room-visualization roles only — denied to fnb)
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

      // 5. Room schedules (staff room-visualization roles only — denied to fnb)
      unsubs.push(
        onSnapshot(
          query(
            collection(db, 'properties', propertyId, 'roomSchedules'),
            where('dateKey', '>=', windowStart),
            where('dateKey', '<=', windowEnd),
          ),
          { includeMetadataChanges: true },
          (snap) => {
            markCache('roomSchedules', snap.metadata.fromCache);
            const list = snap.docs.map((d) => d.data() as RoomScheduleDoc);
            queryClient.setQueryData(propertyQueryKeys.roomSchedules(propertyId), list);
          },
          (err) => setSyncError(err.message),
        ),
      );
    }

    if (canReadFnb) {
      unsubs.push(
        onSnapshot(
          collection(db, 'properties', propertyId, 'fnbMenu'),
          { includeMetadataChanges: true },
          (snap) => {
            markCache('fnbMenu', snap.metadata.fromCache);
            const list = mapCollectionDocs<FnbMenuItemDoc>(snap).sort(
              (a, b) => a.sortOrder - b.sortOrder,
            );
            queryClient.setQueryData(propertyQueryKeys.fnbMenu(propertyId), list);
          },
          (err) => setSyncError(err.message),
        ),
      );

      unsubs.push(
        onSnapshot(
          collection(db, 'properties', propertyId, 'fnbTables'),
          { includeMetadataChanges: true },
          (snap) => {
            markCache('fnbTables', snap.metadata.fromCache);
            const list = mapCollectionDocs<FnbTableDoc>(snap).sort((a, b) =>
              a.tableNumber.localeCompare(b.tableNumber, 'en', { numeric: true }),
            );
            queryClient.setQueryData(propertyQueryKeys.fnbTables(propertyId), list);
          },
          (err) => setSyncError(err.message),
        ),
      );

      unsubs.push(
        onSnapshot(
          query(
            collection(db, 'properties', propertyId, 'fnbOrders'),
            where('businessDate', '>=', windowStart),
            where('businessDate', '<=', windowEnd),
          ),
          { includeMetadataChanges: true },
          (snap) => {
            markCache('fnbOrders', snap.metadata.fromCache);
            const list = mapCollectionDocs<FnbOrderDoc>(snap).sort((a, b) => {
              const aTime =
                typeof a.createdAt === 'number'
                  ? a.createdAt
                  : a.createdAt && typeof a.createdAt === 'object' && 'seconds' in a.createdAt
                    ? a.createdAt.seconds * 1000
                    : 0;
              const bTime =
                typeof b.createdAt === 'number'
                  ? b.createdAt
                  : b.createdAt && typeof b.createdAt === 'object' && 'seconds' in b.createdAt
                    ? b.createdAt.seconds * 1000
                    : 0;
              return bTime - aTime;
            });
            queryClient.setQueryData(propertyQueryKeys.fnbOrders(propertyId), list);
          },
          (err) => setSyncError(err.message),
        ),
      );

      unsubs.push(
        onSnapshot(
          query(
            collection(db, 'properties', propertyId, 'breakfastRedemptions'),
            where('dateKey', '>=', windowStart),
            where('dateKey', '<=', windowEnd),
          ),
          { includeMetadataChanges: true },
          (snap) => {
            markCache('breakfastRedemptions', snap.metadata.fromCache);
            const list = mapCollectionDocs<BreakfastRedemptionDoc>(snap);
            queryClient.setQueryData(
              propertyQueryKeys.breakfastRedemptions(propertyId),
              list,
            );
          },
          (err) => setSyncError(err.message),
        ),
      );
    }

    // 6. Availability (bounded [anchorDate - 7, anchorDate + 60])
    unsubs.push(
      onSnapshot(
        query(
          collection(db, 'properties', propertyId, 'availability'),
          where('dateKey', '>=', windowStart),
          where('dateKey', '<=', windowEnd),
        ),
        { includeMetadataChanges: true },
        (snap) => {
          markCache('availability', snap.metadata.fromCache);
          const list = snap.docs.map((d) => d.data() as AvailabilityDoc);
          queryClient.setQueryData(propertyQueryKeys.availability(propertyId), list);
        },
        (err) => setSyncError(err.message),
      ),
    );

    // 7. Rate Plans (active & admin plans)
    unsubs.push(
      onSnapshot(
        query(
          collection(db, 'properties', propertyId, 'ratePlans'),
          orderBy('sortOrder', 'asc'),
        ),
        { includeMetadataChanges: true },
        (snap) => {
          markCache('ratePlans', snap.metadata.fromCache);
          const list = mapCollectionDocs<RatePlanDoc>(snap);
          queryClient.setQueryData(propertyQueryKeys.ratePlans(propertyId), list);
        },
        (err) => setSyncError(err.message),
      ),
    );

    if (canReadFrontDesk) {
      // 8a. Active Bookings (pending_payment, confirmed, checked_in)
      unsubs.push(
        onSnapshot(
          query(
            collection(db, 'properties', propertyId, 'bookings'),
            where('status', 'in', ['pending_payment', 'confirmed', 'checked_in']),
          ),
          { includeMetadataChanges: true },
          (snap) => {
            markCache('bookingsActive', snap.metadata.fromCache);
            activeBookingsRef.current = mapCollectionDocs<BookingDoc>(snap);
            publishMergedBookings();
          },
          (err) => setSyncError(err.message),
        ),
      );

      // 8b. Recent Departures & Windowed Bookings (checkOut >= windowStart)
      unsubs.push(
        onSnapshot(
          query(
            collection(db, 'properties', propertyId, 'bookings'),
            where('checkOut', '>=', windowStart),
          ),
          { includeMetadataChanges: true },
          (snap) => {
            markCache('bookingsRecent', snap.metadata.fromCache);
            recentBookingsRef.current = mapCollectionDocs<BookingDoc>(snap);
            publishMergedBookings();
          },
          (err) => setSyncError(err.message),
        ),
      );

      // 8c. Unsettled Checked-Out Bookings (regardless of age for Night Audit / Folio settlement)
      unsubs.push(
        onSnapshot(
          query(
            collection(db, 'properties', propertyId, 'bookings'),
            where('status', '==', 'checked_out'),
            where('balanceCentavos', '>', 0),
          ),
          { includeMetadataChanges: true },
          (snap) => {
            markCache('bookingsUnsettled', snap.metadata.fromCache);
            unsettledCheckedOutRef.current = mapCollectionDocs<BookingDoc>(snap);
            publishMergedBookings();
          },
          (err) => setSyncError(err.message),
        ),
      );

      // 9. Holds (bounded recent 100)
      unsubs.push(
        onSnapshot(
          query(
            collection(db, 'properties', propertyId, 'holds'),
            orderBy('createdAt', 'desc'),
            limit(100),
          ),
          { includeMetadataChanges: true },
          (snap) => {
            markCache('holds', snap.metadata.fromCache);
            const list = mapCollectionDocs<HoldDoc>(snap);
            queryClient.setQueryData(propertyQueryKeys.holds(propertyId), list);
          },
          (err) => setSyncError(err.message),
        ),
      );

      // 10. Payment Sessions (bounded recent 100)
      unsubs.push(
        onSnapshot(
          query(
            collection(db, 'properties', propertyId, 'paymentSessions'),
            orderBy('createdAt', 'desc'),
            limit(100),
          ),
          { includeMetadataChanges: true },
          (snap) => {
            markCache('paymentSessions', snap.metadata.fromCache);
            const list = mapCollectionDocs<PaymentSessionDoc>(snap);
            queryClient.setQueryData(propertyQueryKeys.paymentSessions(propertyId), list);
          },
          (err) => setSyncError(err.message),
        ),
      );

      // 11. Financial Ledger Transactions (bounded recent 100)
      unsubs.push(
        onSnapshot(
          query(
            collection(db, 'properties', propertyId, 'transactions'),
            orderBy('createdAt', 'desc'),
            limit(100),
          ),
          { includeMetadataChanges: true },
          (snap) => {
            markCache('transactions', snap.metadata.fromCache);
            const list = mapCollectionDocs<TransactionDoc>(snap);
            queryClient.setQueryData(propertyQueryKeys.transactions(propertyId), list);
          },
          (err) => setSyncError(err.message),
        ),
      );

      // 12. Rate Calendars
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

      // 13. Audit Logs (Front Desk / Admin / Owner only)
      unsubs.push(
        onSnapshot(
          query(
            collection(db, 'properties', propertyId, 'auditLogs'),
            orderBy('createdAt', 'desc'),
            limit(50),
          ),
          { includeMetadataChanges: true },
          (snap) => {
            markCache('auditLogs', snap.metadata.fromCache);
            const list = mapCollectionDocs<AuditLogDoc>(snap);
            queryClient.setQueryData(propertyQueryKeys.auditLogs(propertyId), list);
          },
          (err) => setSyncError(err.message),
        ),
      );

      // 14. Night Audit Days (Front Desk / Admin / Owner only)
      unsubs.push(
        onSnapshot(
          query(
            collection(db, 'properties', propertyId, 'auditDays'),
            orderBy('businessDate', 'desc'),
            limit(30),
          ),
          { includeMetadataChanges: true },
          (snap) => {
            markCache('auditDays', snap.metadata.fromCache);
            const list = mapCollectionDocs<NightAuditDayDoc>(snap);
            queryClient.setQueryData(propertyQueryKeys.auditDays(propertyId), list);
          },
          (err) => setSyncError(err.message),
        ),
      );

      // 15. Physical Key Logs (Front Desk / Admin / Owner only)
      unsubs.push(
        onSnapshot(
          query(
            collection(db, 'properties', propertyId, 'keyLogs'),
            orderBy('createdAt', 'desc'),
            limit(100),
          ),
          { includeMetadataChanges: true },
          (snap) => {
            markCache('keyLogs', snap.metadata.fromCache);
            const list = mapCollectionDocs<KeyLogDoc>(snap);
            queryClient.setQueryData(propertyQueryKeys.keyLogs(propertyId), list);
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
  }, [canReadFnb, canReadFrontDesk, canReadRooms, enabled, propertyId, queryClient, role, windowEnd, windowStart]);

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

  const { data: transactions = [] } = useQuery<TransactionDoc[]>({
    queryKey: propertyQueryKeys.transactions(propertyId),
    queryFn: () =>
      queryClient.getQueryData<TransactionDoc[]>(
        propertyQueryKeys.transactions(propertyId),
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

  const { data: ratePlans = [] } = useQuery<RatePlanDoc[]>({
    queryKey: propertyQueryKeys.ratePlans(propertyId),
    queryFn: () =>
      queryClient.getQueryData<RatePlanDoc[]>(
        propertyQueryKeys.ratePlans(propertyId),
      ) ?? [],
    enabled: false,
    initialData: [],
  });

  const { data: auditLogs = [] } = useQuery<AuditLogDoc[]>({
    queryKey: propertyQueryKeys.auditLogs(propertyId),
    queryFn: () =>
      queryClient.getQueryData<AuditLogDoc[]>(
        propertyQueryKeys.auditLogs(propertyId),
      ) ?? [],
    enabled: false,
    initialData: [],
  });

  const { data: auditDays = [] } = useQuery<NightAuditDayDoc[]>({
    queryKey: propertyQueryKeys.auditDays(propertyId),
    queryFn: () =>
      queryClient.getQueryData<NightAuditDayDoc[]>(
        propertyQueryKeys.auditDays(propertyId),
      ) ?? [],
    enabled: false,
    initialData: [],
  });

  const { data: keyLogs = [] } = useQuery<KeyLogDoc[]>({
    queryKey: propertyQueryKeys.keyLogs(propertyId),
    queryFn: () =>
      queryClient.getQueryData<KeyLogDoc[]>(
        propertyQueryKeys.keyLogs(propertyId),
      ) ?? [],
    enabled: false,
    initialData: [],
  });

  const { data: fnbMenu = [] } = useQuery<FnbMenuItemDoc[]>({
    queryKey: propertyQueryKeys.fnbMenu(propertyId),
    queryFn: () =>
      queryClient.getQueryData<FnbMenuItemDoc[]>(
        propertyQueryKeys.fnbMenu(propertyId),
      ) ?? [],
    enabled: false,
    initialData: [],
  });

  const { data: fnbTables = [] } = useQuery<FnbTableDoc[]>({
    queryKey: propertyQueryKeys.fnbTables(propertyId),
    queryFn: () =>
      queryClient.getQueryData<FnbTableDoc[]>(
        propertyQueryKeys.fnbTables(propertyId),
      ) ?? [],
    enabled: false,
    initialData: [],
  });

  const { data: fnbOrders = [] } = useQuery<FnbOrderDoc[]>({
    queryKey: propertyQueryKeys.fnbOrders(propertyId),
    queryFn: () =>
      queryClient.getQueryData<FnbOrderDoc[]>(
        propertyQueryKeys.fnbOrders(propertyId),
      ) ?? [],
    enabled: false,
    initialData: [],
  });

  const { data: breakfastRedemptions = [] } = useQuery<BreakfastRedemptionDoc[]>({
    queryKey: propertyQueryKeys.breakfastRedemptions(propertyId),
    queryFn: () =>
      queryClient.getQueryData<BreakfastRedemptionDoc[]>(
        propertyQueryKeys.breakfastRedemptions(propertyId),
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
    transactions,
    rateCalendars,
    ratePlans,
    auditLogs,
    auditDays,
    keyLogs,
    fnbMenu,
    fnbTables,
    fnbOrders,
    breakfastRedemptions,
    isFromCache,
    isOffline,
    isLoading: enabled && !initialLoaded,
    syncError,
  };
}
