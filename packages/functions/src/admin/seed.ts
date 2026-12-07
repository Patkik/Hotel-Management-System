import {
  addDays,
  CURRENCY,
  DEFAULT_PROPERTY_ID,
  nightsOf,
  SeedDemoPropertySchema,
  type FloorDoc,
  type HousekeepingStatus,
  type PlacementTag,
  type RoomCategoryDoc,
  type SeedDemoPropertyResponse,
} from '@hms/domain';
import { resolveNightlyRateCentavos, type RateRule } from '@hms/revenue';
import { onCall } from 'firebase-functions/v2/https';
import { isEmulatorOnly, requireStaff } from '../auth/rbac';
import { FieldValue, Timestamp, db } from '../firebase';
import { generateStayToken, hashStayToken, parseSchema } from '../transactions/slotLock';

function manilaTodayDateKey(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Manila',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

interface SeedRoomSpec {
  id: string;
  roomNumber: string;
  floorId: string;
  floorNumber: number;
  categoryId: string;
  housekeepingStatus: HousekeepingStatus;
  placementTags: PlacementTag[];
  x: number;
  y: number;
  width: number;
  height: number;
}

const DEMO_CATEGORIES: RoomCategoryDoc[] = [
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

const DEMO_ROOMS: SeedRoomSpec[] = [
  // Floor 1: 101-104
  {
    id: 'room_101',
    roomNumber: '101',
    floorId: 'floor_1',
    floorNumber: 1,
    categoryId: 'cat_standard',
    housekeepingStatus: 'ready',
    placementTags: ['ground_floor', 'quiet'],
    x: 40,
    y: 40,
    width: 140,
    height: 100,
  },
  {
    id: 'room_102',
    roomNumber: '102',
    floorId: 'floor_1',
    floorNumber: 1,
    categoryId: 'cat_standard',
    housekeepingStatus: 'dirty',
    placementTags: ['ground_floor', 'near_elevator'],
    x: 200,
    y: 40,
    width: 140,
    height: 100,
  },
  {
    id: 'room_103',
    roomNumber: '103',
    floorId: 'floor_1',
    floorNumber: 1,
    categoryId: 'cat_deluxe',
    housekeepingStatus: 'ready',
    placementTags: ['ground_floor', 'street_side'],
    x: 420,
    y: 40,
    width: 160,
    height: 100,
  },
  {
    id: 'room_104',
    roomNumber: '104',
    floorId: 'floor_1',
    floorNumber: 1,
    categoryId: 'cat_deluxe',
    housekeepingStatus: 'ready',
    placementTags: ['ground_floor', 'street_side'],
    x: 600,
    y: 40,
    width: 160,
    height: 100,
  },
  // Floor 2: 201-206
  {
    id: 'room_201',
    roomNumber: '201',
    floorId: 'floor_2',
    floorNumber: 2,
    categoryId: 'cat_standard',
    housekeepingStatus: 'ready',
    placementTags: ['quiet'],
    x: 40,
    y: 40,
    width: 120,
    height: 100,
  },
  {
    id: 'room_202',
    roomNumber: '202',
    floorId: 'floor_2',
    floorNumber: 2,
    categoryId: 'cat_standard',
    housekeepingStatus: 'cleaning',
    placementTags: ['near_elevator'],
    x: 180,
    y: 40,
    width: 120,
    height: 100,
  },
  {
    id: 'room_203',
    roomNumber: '203',
    floorId: 'floor_2',
    floorNumber: 2,
    categoryId: 'cat_deluxe',
    housekeepingStatus: 'ready',
    placementTags: ['street_side'],
    x: 340,
    y: 40,
    width: 140,
    height: 100,
  },
  {
    id: 'room_204',
    roomNumber: '204',
    floorId: 'floor_2',
    floorNumber: 2,
    categoryId: 'cat_deluxe',
    housekeepingStatus: 'ready',
    placementTags: ['quiet'],
    x: 500,
    y: 40,
    width: 140,
    height: 100,
  },
  {
    id: 'room_205',
    roomNumber: '205',
    floorId: 'floor_2',
    floorNumber: 2,
    categoryId: 'cat_suite',
    housekeepingStatus: 'ready',
    placementTags: ['quiet'],
    x: 40,
    y: 220,
    width: 200,
    height: 120,
  },
  {
    id: 'room_206',
    roomNumber: '206',
    floorId: 'floor_2',
    floorNumber: 2,
    categoryId: 'cat_suite',
    housekeepingStatus: 'ready',
    placementTags: ['street_side'],
    x: 260,
    y: 220,
    width: 200,
    height: 120,
  },
  // Floor 3: 301-304
  {
    id: 'room_301',
    roomNumber: '301',
    floorId: 'floor_3',
    floorNumber: 3,
    categoryId: 'cat_standard',
    housekeepingStatus: 'ready',
    placementTags: ['quiet'],
    x: 40,
    y: 40,
    width: 140,
    height: 100,
  },
  {
    id: 'room_302',
    roomNumber: '302',
    floorId: 'floor_3',
    floorNumber: 3,
    categoryId: 'cat_standard',
    housekeepingStatus: 'out_of_order',
    placementTags: ['near_elevator'],
    x: 200,
    y: 40,
    width: 140,
    height: 100,
  },
  {
    id: 'room_303',
    roomNumber: '303',
    floorId: 'floor_3',
    floorNumber: 3,
    categoryId: 'cat_deluxe',
    housekeepingStatus: 'ready',
    placementTags: ['street_side'],
    x: 400,
    y: 40,
    width: 160,
    height: 100,
  },
  {
    id: 'room_304',
    roomNumber: '304',
    floorId: 'floor_3',
    floorNumber: 3,
    categoryId: 'cat_suite',
    housekeepingStatus: 'ready',
    placementTags: ['quiet'],
    x: 40,
    y: 220,
    width: 240,
    height: 120,
  },
];

function buildFloorDocs(): FloorDoc[] {
  const byFloor = (floorId: string) =>
    DEMO_ROOMS.filter((r) => r.floorId === floorId).map((r) => ({
      roomId: r.id,
      roomNumber: r.roomNumber,
      categoryId: r.categoryId,
      x: r.x,
      y: r.y,
      width: r.width,
      height: r.height,
      placementTags: r.placementTags,
    }));

  return [
    {
      id: 'floor_1',
      floorNumber: 1,
      name: 'Ground Floor',
      gridWidth: 820,
      gridHeight: 400,
      gridSize: 20,
      rooms: byFloor('floor_1'),
      elements: [
        { id: 'el_f1_hallway', kind: 'hallway', label: 'Main Corridor', x: 40, y: 160, width: 720, height: 40 },
        { id: 'el_f1_lobby', kind: 'lobby', label: 'Front Desk & Lobby', x: 40, y: 220, width: 280, height: 120 },
        { id: 'el_f1_elevator', kind: 'elevator', label: 'Elevator', x: 340, y: 220, width: 80, height: 80 },
        { id: 'el_f1_stairs', kind: 'stairs', label: 'Stairs', x: 440, y: 220, width: 100, height: 80 },
        {
          id: 'el_f1_conn',
          kind: 'connecting_door',
          label: '103-104',
          x: 580,
          y: 80,
          width: 20,
          height: 20,
          connectedRoomIds: ['room_103', 'room_104'],
        },
      ],
    },
    {
      id: 'floor_2',
      floorNumber: 2,
      name: 'Second Floor',
      gridWidth: 820,
      gridHeight: 400,
      gridSize: 20,
      rooms: byFloor('floor_2'),
      elements: [
        { id: 'el_f2_hallway', kind: 'hallway', label: 'Second Floor Hallway', x: 40, y: 160, width: 720, height: 40 },
        { id: 'el_f2_elevator', kind: 'elevator', label: 'Elevator', x: 500, y: 220, width: 80, height: 80 },
        { id: 'el_f2_stairs', kind: 'stairs', label: 'Stairs', x: 600, y: 220, width: 100, height: 80 },
        {
          id: 'el_f2_conn',
          kind: 'connecting_door',
          label: '205-206',
          x: 240,
          y: 260,
          width: 20,
          height: 20,
          connectedRoomIds: ['room_205', 'room_206'],
        },
      ],
    },
    {
      id: 'floor_3',
      floorNumber: 3,
      name: 'Third Floor',
      gridWidth: 820,
      gridHeight: 400,
      gridSize: 20,
      rooms: byFloor('floor_3'),
      elements: [
        { id: 'el_f3_hallway', kind: 'hallway', label: 'Third Floor Hallway', x: 40, y: 160, width: 720, height: 40 },
        { id: 'el_f3_elevator', kind: 'elevator', label: 'Elevator', x: 340, y: 220, width: 80, height: 80 },
        { id: 'el_f3_stairs', kind: 'stairs', label: 'Stairs', x: 440, y: 220, width: 100, height: 80 },
      ],
    },
  ];
}

export const seedDemoProperty = onCall(async (request): Promise<SeedDemoPropertyResponse> => {
  const input = parseSchema(SeedDemoPropertySchema, request.data ?? {});
  const propertyId = input.propertyId ?? DEFAULT_PROPERTY_ID;

  if (!isEmulatorOnly()) {
    requireStaff(request, ['admin', 'owner'], propertyId);
  }

  const businessDate = manilaTodayDateKey();
  const propRef = db.collection('properties').doc(propertyId);
  const floors = buildFloorDocs();

  const rateRules: RateRule[] = [
    {
      id: 'rc_weekend_deluxe',
      categoryId: 'cat_deluxe',
      name: 'Weekend Courtyard Premium',
      startDate: addDays(businessDate, -7),
      endDate: addDays(businessDate, 90),
      daysOfWeek: [5, 6],
      multiplierBps: 11500,
      priority: 5,
    },
    {
      id: 'rc_weekend_suite',
      categoryId: 'cat_suite',
      name: 'Weekend Suite Premium',
      startDate: addDays(businessDate, -7),
      endDate: addDays(businessDate, 90),
      daysOfWeek: [5, 6],
      multiplierBps: 12000,
      priority: 5,
    },
  ];

  // Demo bookings & holds
  const b1CheckIn = addDays(businessDate, -1);
  const b1CheckOut = addDays(businessDate, 2);
  const b1Nights = nightsOf(b1CheckIn, b1CheckOut);

  const b2CheckIn = businessDate;
  const b2CheckOut = addDays(businessDate, 2);
  const b2Nights = nightsOf(b2CheckIn, b2CheckOut);

  const b3CheckIn = businessDate;
  const b3CheckOut = addDays(businessDate, 2);
  const b3Nights = nightsOf(b3CheckIn, b3CheckOut);

  const h1CheckIn = addDays(businessDate, 1);
  const h1CheckOut = addDays(businessDate, 3);
  const h1Nights = nightsOf(h1CheckIn, h1CheckOut);

  // Tally sold and activeHolds per (categoryId, dateKey)
  const soldCount = new Map<string, number>();
  const holdCount = new Map<string, number>();
  const bump = (map: Map<string, number>, catId: string, dateKey: string) => {
    const k = `${catId}_${dateKey}`;
    map.set(k, (map.get(k) ?? 0) + 1);
  };

  for (const d of b1Nights) bump(soldCount, 'cat_standard', d);
  for (const d of b2Nights) bump(soldCount, 'cat_standard', d);
  for (const d of b3Nights) bump(soldCount, 'cat_deluxe', d);
  for (const d of h1Nights) bump(holdCount, 'cat_suite', d);

  const batch = db.batch();

  batch.set(propRef, {
    id: propertyId,
    name: 'Casa Mabini Boutique Hotel',
    timezone: 'Asia/Manila',
    currency: CURRENCY,
    businessDate,
    overbookingBuffer: 0,
    useSubramanianDp: false,
    checkInTime: '14:00',
    checkOutTime: '12:00',
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });

  for (const cat of DEMO_CATEGORIES) {
    batch.set(propRef.collection('roomCategories').doc(cat.id), cat);
  }

  for (const floor of floors) {
    batch.set(propRef.collection('floors').doc(floor.id), floor);
  }

  for (const room of DEMO_ROOMS) {
    batch.set(propRef.collection('rooms').doc(room.id), {
      id: room.id,
      roomNumber: room.roomNumber,
      floorId: room.floorId,
      floorNumber: room.floorNumber,
      categoryId: room.categoryId,
      housekeepingStatus: room.housekeepingStatus,
      placementTags: room.placementTags,
      assignedHousekeeperUid: null,
      housekeepingUpdatedBy: null,
      housekeepingUpdatedAt: null,
      notes: room.housekeepingStatus === 'out_of_order' ? 'AC compressor maintenance' : '',
    });
  }

  for (const rule of rateRules) {
    batch.set(propRef.collection('rateCalendars').doc(rule.id), rule);
  }

  // Seed availability for [businessDate - 1, businessDate + 20) (21 days)
  for (let offset = -1; offset < 20; offset++) {
    const dateKey = addDays(businessDate, offset);
    for (const cat of DEMO_CATEGORIES) {
      const docId = `${cat.id}_${dateKey}`;
      const catRules = rateRules.filter((r) => r.categoryId === cat.id);
      const rateCentavos = resolveNightlyRateCentavos({
        baseRateCentavos: cat.baseRateCentavos,
        dateKey,
        rules: catRules,
      });
      batch.set(propRef.collection('availability').doc(docId), {
        categoryId: cat.id,
        dateKey,
        physicalRooms: cat.physicalRoomCount,
        overbookingBuffer: 0,
        sold: soldCount.get(docId) ?? 0,
        activeHolds: holdCount.get(docId) ?? 0,
        rateCentavos,
      });
    }
  }

  // Seed deterministic demo bookings & roomSchedules
  batch.set(propRef.collection('bookings').doc('booking_demo_checked_in'), {
    id: 'booking_demo_checked_in',
    confirmationCode: 'MAB101',
    propertyId,
    categoryId: 'cat_standard',
    roomId: 'room_101',
    checkIn: b1CheckIn,
    checkOut: b1CheckOut,
    nights: b1Nights.length,
    adults: 2,
    children: 0,
    guest: {
      fullName: 'Mateo Mendoza',
      surnameLower: 'mendoza',
      email: 'mateo.mendoza@example.ph',
      phone: '+639171010101',
    },
    status: 'checked_in',
    paymentStatus: 'paid',
    totalCentavos: 280000 * b1Nights.length,
    paidCentavos: 280000 * b1Nights.length,
    balanceCentavos: 0,
    currency: CURRENCY,
    source: 'front_desk',
    stayTokenHash: hashStayToken(generateStayToken()),
    placementPreference: ['ground_floor', 'quiet'],
    createdByUid: 'seed',
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });
  for (const d of b1Nights) {
    batch.set(propRef.collection('roomSchedules').doc(`room_101_${d}`), {
      roomId: 'room_101',
      dateKey: d,
      categoryId: 'cat_standard',
      lockType: 'booking',
      bookingId: 'booking_demo_checked_in',
      holdId: null,
      status: 'checked_in',
    });
  }

  batch.set(propRef.collection('bookings').doc('booking_demo_arriving'), {
    id: 'booking_demo_arriving',
    confirmationCode: 'MAB201',
    propertyId,
    categoryId: 'cat_standard',
    roomId: 'room_201',
    checkIn: b2CheckIn,
    checkOut: b2CheckOut,
    nights: b2Nights.length,
    adults: 2,
    children: 0,
    guest: {
      fullName: 'Clara Villanueva',
      surnameLower: 'villanueva',
      email: 'clara.v@example.ph',
      phone: '+639182010201',
    },
    status: 'confirmed',
    paymentStatus: 'partially_paid',
    totalCentavos: 560000,
    paidCentavos: 280000,
    balanceCentavos: 280000,
    currency: CURRENCY,
    source: 'web_direct',
    stayTokenHash: hashStayToken(generateStayToken()),
    placementPreference: ['quiet'],
    createdByUid: 'seed',
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });
  for (const d of b2Nights) {
    batch.set(propRef.collection('roomSchedules').doc(`room_201_${d}`), {
      roomId: 'room_201',
      dateKey: d,
      categoryId: 'cat_standard',
      lockType: 'booking',
      bookingId: 'booking_demo_arriving',
      holdId: null,
      status: 'confirmed',
    });
  }

  batch.set(propRef.collection('bookings').doc('booking_demo_unassigned'), {
    id: 'booking_demo_unassigned',
    confirmationCode: 'MAB300',
    propertyId,
    categoryId: 'cat_deluxe',
    roomId: null,
    checkIn: b3CheckIn,
    checkOut: b3CheckOut,
    nights: b3Nights.length,
    adults: 2,
    children: 1,
    guest: {
      fullName: 'Gabriel Soriano',
      surnameLower: 'soriano',
      email: 'gabriel.soriano@example.ph',
      phone: '+639193000300',
    },
    status: 'confirmed',
    paymentStatus: 'unpaid',
    totalCentavos: 840000,
    paidCentavos: 0,
    balanceCentavos: 840000,
    currency: CURRENCY,
    source: 'web_direct',
    stayTokenHash: hashStayToken(generateStayToken()),
    placementPreference: ['street_side'],
    createdByUid: 'seed',
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });

  // Active Messenger hold + pending payment session
  const holdAmount = 1300000;
  batch.set(propRef.collection('holds').doc('hold_demo_messenger'), {
    id: 'hold_demo_messenger',
    propertyId,
    categoryId: 'cat_suite',
    roomId: 'room_205',
    checkIn: h1CheckIn,
    checkOut: h1CheckOut,
    channel: 'messenger',
    guestName: 'Sofia Enriquez',
    guestContact: 'fb:sofia.enriquez',
    amountCentavos: holdAmount,
    currency: CURRENCY,
    status: 'active',
    paymentSessionId: 'session_demo_messenger',
    checkoutUrl: '/dev/paymongo-simulator/session_demo_messenger',
    bookingId: null,
    expiresAt: Timestamp.fromMillis(Date.now() + 120 * 60_000),
    createdByUid: 'seed',
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });

  batch.set(propRef.collection('paymentSessions').doc('session_demo_messenger'), {
    id: 'session_demo_messenger',
    propertyId,
    targetType: 'hold',
    targetId: 'hold_demo_messenger',
    provider: 'paymongo',
    paymongoSessionId: 'cs_dev_session_demo_messenger',
    methodHint: 'qrph',
    amountCentavos: holdAmount,
    currency: CURRENCY,
    status: 'pending',
    checkoutUrl: '/dev/paymongo-simulator/session_demo_messenger',
    idempotencyKey: 'seed_session_demo_messenger',
    paidAt: null,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });

  for (const d of h1Nights) {
    batch.set(propRef.collection('roomSchedules').doc(`room_205_${d}`), {
      roomId: 'room_205',
      dateKey: d,
      categoryId: 'cat_suite',
      lockType: 'hold',
      bookingId: null,
      holdId: 'hold_demo_messenger',
      status: 'held',
    });
  }

  // Out-of-order block on room_302 for today
  batch.set(propRef.collection('roomSchedules').doc(`room_302_${businessDate}`), {
    roomId: 'room_302',
    dateKey: businessDate,
    categoryId: 'cat_standard',
    lockType: 'out_of_order',
    bookingId: null,
    holdId: null,
    status: 'blocked',
  });

  await batch.commit();

  return {
    propertyId,
    floorCount: floors.length,
    roomCount: DEMO_ROOMS.length,
    categoryCount: DEMO_CATEGORIES.length,
  };
});
