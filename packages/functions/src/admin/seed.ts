import {
  addDays,
  CURRENCY,
  DEFAULT_PROPERTY_ID,
  DEFAULT_PROPERTY_RECEIPT_HEADER,
  EMULATOR_DEMO_PASSWORD,
  nightsOf,
  SEEDED_DEMO_STAFF_ACCOUNTS,
  SeedDemoPropertySchema,
  type FnbMenuItemDoc,
  type FnbTableDoc,
  type FloorDoc,
  type HousekeepingStatus,
  type PlacementTag,
  type RoomCategoryDoc,
  type SeedDemoPropertyResponse,
} from '@hms/domain';
import { resolveNightlyRateCentavos, type RateRule } from '@hms/revenue';
import type { DocumentReference, WriteBatch } from 'firebase-admin/firestore';
import { onCall } from 'firebase-functions/v2/https';
import { isEmulatorOnly, requireStaff } from '../auth/rbac';
import { auth, FieldValue, Timestamp, db } from '../firebase';
import { manilaTodayDateKey } from '../scheduled/rollover';
import { generateStayToken, hashStayToken, parseSchema } from '../transactions/slotLock';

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

const DEMO_FNB_MENU: Array<Omit<FnbMenuItemDoc, 'propertyId'>> = [
  {
    id: 'menu_tapsilog',
    name: 'Heritage Beef Tapsilog',
    description: 'Cured Batangas beef tapa, sinangag garlic rice, two free-range eggs, atchara',
    category: 'breakfast',
    priceCentavos: 38_000,
    foodCostCentavos: 13_000,
    prepMinutes: 12,
    available: true,
    roomServiceEligible: true,
    allergens: ['gluten'],
    sortOrder: 1,
  },
  {
    id: 'menu_longsilog',
    name: 'Vigan Longganisa Silog',
    description: 'Garlicky Ilocos longganisa, spiced sukang Iloko dip, sinangag, organic egg',
    category: 'breakfast',
    priceCentavos: 36_000,
    foodCostCentavos: 12_000,
    prepMinutes: 12,
    available: true,
    roomServiceEligible: true,
    allergens: ['pork'],
    sortOrder: 2,
  },
  {
    id: 'menu_arroz_caldo',
    name: 'Saffron Chicken Arroz Caldo',
    description: 'Slow-simmered ginger rice porridge with kasubha, toasted garlic, soft egg, calamansi',
    category: 'breakfast',
    priceCentavos: 32_000,
    foodCostCentavos: 9_500,
    prepMinutes: 10,
    available: true,
    roomServiceEligible: true,
    allergens: ['halal_friendly'],
    sortOrder: 3,
  },
  {
    id: 'menu_kare_kare',
    name: 'Casa Mabini Oxtail Kare-Kare',
    description: 'Braised oxtail in roasted peanut annatto sauce, native greens, house bagoong',
    category: 'all_day_dining',
    priceCentavos: 65_000,
    foodCostCentavos: 26_000,
    prepMinutes: 20,
    available: true,
    roomServiceEligible: true,
    allergens: ['nuts', 'shellfish'],
    sortOrder: 4,
  },
  {
    id: 'menu_adobo_heirloom',
    name: 'Heirloom Chicken & Pork Adobo',
    description: 'Twice-cooked soy-vinegar adobo glazed with muscovado and crispy shallots',
    category: 'all_day_dining',
    priceCentavos: 52_000,
    foodCostCentavos: 18_000,
    prepMinutes: 15,
    available: true,
    roomServiceEligible: true,
    allergens: ['pork', 'gluten'],
    sortOrder: 5,
  },
  {
    id: 'menu_sinigang_hipon',
    name: 'Tamarind Prawn Sinigang',
    description: 'Fresh tiger prawns in sour green-tamarind broth with kangkong and radish',
    category: 'all_day_dining',
    priceCentavos: 58_000,
    foodCostCentavos: 24_000,
    prepMinutes: 18,
    available: true,
    roomServiceEligible: true,
    allergens: ['shellfish', 'halal_friendly'],
    sortOrder: 6,
  },
  {
    id: 'menu_club_sandwich',
    name: 'Ermita Heritage Club Sandwich',
    description: 'Triple-decker toasted brioche, roast chicken, egg salad, cassava chips',
    category: 'in_room_dining',
    priceCentavos: 42_000,
    foodCostCentavos: 14_500,
    prepMinutes: 12,
    available: true,
    roomServiceEligible: true,
    allergens: ['gluten', 'dairy'],
    sortOrder: 7,
  },
  {
    id: 'menu_barako',
    name: 'Kapeng Barako Press',
    description: 'Single-origin Lipa Batangas Liberica French press coffee',
    category: 'coffee_bar',
    priceCentavos: 15_000,
    foodCostCentavos: 4_500,
    prepMinutes: 5,
    available: true,
    roomServiceEligible: true,
    allergens: ['vegetarian', 'halal_friendly'],
    sortOrder: 8,
  },
  {
    id: 'menu_tablea',
    name: 'Tsokolate de Batirol',
    description: 'Hand-whisked Davao cacao tablea with toasted ensaymada soldier',
    category: 'coffee_bar',
    priceCentavos: 19_000,
    foodCostCentavos: 6_500,
    prepMinutes: 7,
    available: true,
    roomServiceEligible: true,
    allergens: ['dairy', 'gluten', 'vegetarian'],
    sortOrder: 9,
  },
  {
    id: 'menu_calamansi',
    name: 'Fresh Calamansi & Honey Cooler',
    description: 'Cold-pressed Philippine calamansi with wild Cordilleran honey',
    category: 'coffee_bar',
    priceCentavos: 14_000,
    foodCostCentavos: 3_500,
    prepMinutes: 4,
    available: true,
    roomServiceEligible: true,
    allergens: ['vegetarian', 'halal_friendly'],
    sortOrder: 10,
  },
];

const DEMO_FNB_TABLES: Array<Omit<FnbTableDoc, 'propertyId'>> = [
  { id: 'tbl_courtyard_1', tableNumber: 'C1', label: 'Courtyard Arch 1', zone: 'courtyard', seats: 4, x: 40, y: 40, width: 130, height: 85, status: 'available', activeOrderId: null },
  { id: 'tbl_courtyard_2', tableNumber: 'C2', label: 'Courtyard Arch 2', zone: 'courtyard', seats: 4, x: 200, y: 40, width: 130, height: 85, status: 'available', activeOrderId: null },
  { id: 'tbl_courtyard_3', tableNumber: 'C3', label: 'Courtyard Pavilion', zone: 'courtyard', seats: 6, x: 360, y: 40, width: 170, height: 85, status: 'available', activeOrderId: null },
  { id: 'tbl_indoor_1', tableNumber: 'M1', label: 'Capiz Window 1', zone: 'cafe_indoor', seats: 2, x: 40, y: 170, width: 110, height: 80, status: 'available', activeOrderId: null },
  { id: 'tbl_indoor_2', tableNumber: 'M2', label: 'Capiz Window 2', zone: 'cafe_indoor', seats: 4, x: 180, y: 170, width: 130, height: 80, status: 'available', activeOrderId: null },
  { id: 'tbl_indoor_3', tableNumber: 'M3', label: 'Heritage Salon', zone: 'cafe_indoor', seats: 4, x: 340, y: 170, width: 140, height: 80, status: 'available', activeOrderId: null },
  { id: 'tbl_bar_1', tableNumber: 'B1', label: 'Espresso Bar East', zone: 'bar', seats: 2, x: 560, y: 60, width: 110, height: 70, status: 'available', activeOrderId: null },
  { id: 'tbl_bar_2', tableNumber: 'B2', label: 'Espresso Bar West', zone: 'bar', seats: 2, x: 560, y: 165, width: 110, height: 70, status: 'available', activeOrderId: null },
];

async function seedEmulatorStaffAccounts(propertyId: string): Promise<void> {
  if (!isEmulatorOnly()) {
    return;
  }

  for (const acct of SEEDED_DEMO_STAFF_ACCOUNTS) {
    try {
      await auth.getUser(acct.uid);
      await auth.updateUser(acct.uid, {
        email: acct.email,
        password: EMULATOR_DEMO_PASSWORD,
        displayName: acct.displayName,
        emailVerified: true,
        disabled: false,
      });
    } catch {
      try {
        await auth.createUser({
          uid: acct.uid,
          email: acct.email,
          password: EMULATOR_DEMO_PASSWORD,
          displayName: acct.displayName,
          emailVerified: true,
        });
      } catch {
        // Ignore race when another concurrent request creates the emulator user first
      }
    }
    await auth.setCustomUserClaims(acct.uid, {
      role: acct.role,
      propertyId,
    });
  }
}

const inFlightSeeds = new Map<string, Promise<SeedDemoPropertyResponse>>();

export async function seedDemoPropertyInternal(
  propertyId: string,
): Promise<SeedDemoPropertyResponse> {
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

  const SEED_BATCH_LIMIT = 250;
  const batches: WriteBatch[] = [];
  let currentBatch = db.batch();
  let currentBatchOps = 0;

  const queueSet = (ref: DocumentReference, data: Record<string, unknown>): void => {
    currentBatch.set(ref, data);
    currentBatchOps++;
    if (currentBatchOps >= SEED_BATCH_LIMIT) {
      batches.push(currentBatch);
      currentBatch = db.batch();
      currentBatchOps = 0;
    }
  };

  queueSet(propRef, {
    id: propertyId,
    name: DEFAULT_PROPERTY_RECEIPT_HEADER.propertyName,
    timezone: 'Asia/Manila',
    currency: CURRENCY,
    businessDate,
    overbookingBuffer: 0,
    useSubramanianDp: false,
    checkInTime: '14:00',
    checkOutTime: '12:00',
    tin: DEFAULT_PROPERTY_RECEIPT_HEADER.tin,
    address: DEFAULT_PROPERTY_RECEIPT_HEADER.address,
    phone: DEFAULT_PROPERTY_RECEIPT_HEADER.phone,
    email: DEFAULT_PROPERTY_RECEIPT_HEADER.email,
    cancellationPolicy: {
      freeCancelHoursBeforeCheckIn: 24,
      allowGuestSelfCancelAfterCutoff: true,
    },
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });

  for (const cat of DEMO_CATEGORIES) {
    queueSet(propRef.collection('roomCategories').doc(cat.id), { ...cat });

    queueSet(propRef.collection('ratePlans').doc(`plan_${cat.id}_flex`), {
      id: `plan_${cat.id}_flex`,
      propertyId,
      categoryId: cat.id,
      name: 'Flexible Best Available Rate',
      code: 'FLEX',
      refundable: true,
      freeCancelHoursBeforeCheckIn: 24,
      minAdvanceDays: 0,
      minLengthOfStay: 1,
      rateAdjustmentBps: 10000,
      mealPlanCode: 'BB',
      includedBreakfastPax: 2,
      active: true,
      sortOrder: 1,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });

    queueSet(propRef.collection('ratePlans').doc(`plan_${cat.id}_early`), {
      id: `plan_${cat.id}_early`,
      propertyId,
      categoryId: cat.id,
      name: 'Early Bird Saver (10% Off)',
      code: 'EARLY10',
      refundable: false,
      freeCancelHoursBeforeCheckIn: 0,
      minAdvanceDays: 7,
      minLengthOfStay: 2,
      rateAdjustmentBps: 9000,
      mealPlanCode: 'RO',
      includedBreakfastPax: 0,
      active: true,
      sortOrder: 2,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
  }

  for (const floor of floors) {
    queueSet(propRef.collection('floors').doc(floor.id), { ...floor });
  }

  for (const room of DEMO_ROOMS) {
    queueSet(propRef.collection('rooms').doc(room.id), {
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
    queueSet(propRef.collection('rateCalendars').doc(rule.id), { ...rule });
  }

  // Seed availability for [businessDate - 1, businessDate + 60) (61 days)
  for (let offset = -1; offset < 60; offset++) {
    const dateKey = addDays(businessDate, offset);
    for (const cat of DEMO_CATEGORIES) {
      const docId = `${cat.id}_${dateKey}`;
      const catRules = rateRules.filter((r) => r.categoryId === cat.id);
      const rateCentavos = resolveNightlyRateCentavos({
        baseRateCentavos: cat.baseRateCentavos,
        dateKey,
        rules: catRules,
      });
      // room_302 (cat_standard) is out_of_order on businessDate
      const oooCount = cat.id === 'cat_standard' && dateKey === businessDate ? 1 : 0;
      queueSet(propRef.collection('availability').doc(docId), {
        categoryId: cat.id,
        dateKey,
        physicalRooms: Math.max(0, cat.physicalRoomCount - oooCount),
        overbookingBuffer: 0,
        sold: soldCount.get(docId) ?? 0,
        activeHolds: holdCount.get(docId) ?? 0,
        rateCentavos,
      });
    }
  }

  // Seed deterministic demo bookings & roomSchedules
  const b1TotalCentavos = 280000 * b1Nights.length;
  queueSet(propRef.collection('bookings').doc('booking_demo_checked_in'), {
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
    totalCentavos: b1TotalCentavos,
    paidCentavos: b1TotalCentavos,
    balanceCentavos: 0,
    currency: CURRENCY,
    source: 'front_desk',
    stayTokenHash: hashStayToken(generateStayToken()),
    placementPreference: ['ground_floor', 'quiet'],
    createdByUid: 'seed',
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });
  queueSet(propRef.collection('paymentSessions').doc('session_demo_mab101'), {
    id: 'session_demo_mab101',
    propertyId,
    targetType: 'booking',
    targetId: 'booking_demo_checked_in',
    provider: 'paymongo',
    paymongoSessionId: 'cs_dev_session_demo_mab101',
    paymongoPaymentId: 'pay_dev_session_demo_mab101',
    methodHint: 'qrph',
    amountCentavos: b1TotalCentavos,
    currency: CURRENCY,
    status: 'paid',
    checkoutUrl: '/dev/paymongo-simulator/session_demo_mab101',
    idempotencyKey: 'seed_session_demo_mab101',
    paidAt: Timestamp.fromMillis(Date.now() - 86_400_000),
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });
  queueSet(propRef.collection('transactions').doc('tx_demo_mab101_charge'), {
    id: 'tx_demo_mab101_charge',
    propertyId,
    bookingId: 'booking_demo_checked_in',
    paymentSessionId: null,
    type: 'stay_charge',
    direction: 'debit',
    amountCentavos: b1TotalCentavos,
    currency: CURRENCY,
    providerRef: null,
    reason: `Standard Mabini stay charge (${b1CheckIn} to ${b1CheckOut})`,
    actorUid: 'seed',
    createdAt: FieldValue.serverTimestamp(),
  });
  queueSet(propRef.collection('transactions').doc('tx_demo_mab101_payment'), {
    id: 'tx_demo_mab101_payment',
    propertyId,
    bookingId: 'booking_demo_checked_in',
    paymentSessionId: 'session_demo_mab101',
    type: 'paymongo_payment',
    direction: 'credit',
    amountCentavos: b1TotalCentavos,
    currency: CURRENCY,
    providerRef: 'pay_dev_session_demo_mab101',
    reason: 'PayMongo QR Ph settlement',
    actorUid: 'paymongo',
    createdAt: FieldValue.serverTimestamp(),
  });
  for (const d of b1Nights) {
    queueSet(propRef.collection('roomSchedules').doc(`room_101_${d}`), {
      roomId: 'room_101',
      dateKey: d,
      categoryId: 'cat_standard',
      lockType: 'booking',
      bookingId: 'booking_demo_checked_in',
      holdId: null,
      status: 'checked_in',
    });
  }

  queueSet(propRef.collection('bookings').doc('booking_demo_arriving'), {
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
  queueSet(propRef.collection('paymentSessions').doc('session_demo_mab201'), {
    id: 'session_demo_mab201',
    propertyId,
    targetType: 'booking',
    targetId: 'booking_demo_arriving',
    provider: 'paymongo',
    paymongoSessionId: 'cs_dev_session_demo_mab201',
    paymongoPaymentId: 'pay_dev_session_demo_mab201',
    methodHint: 'gcash',
    amountCentavos: 280000,
    currency: CURRENCY,
    status: 'paid',
    checkoutUrl: '/dev/paymongo-simulator/session_demo_mab201',
    idempotencyKey: 'seed_session_demo_mab201',
    paidAt: Timestamp.fromMillis(Date.now() - 43_200_000),
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });
  queueSet(propRef.collection('transactions').doc('tx_demo_mab201_charge'), {
    id: 'tx_demo_mab201_charge',
    propertyId,
    bookingId: 'booking_demo_arriving',
    paymentSessionId: null,
    type: 'stay_charge',
    direction: 'debit',
    amountCentavos: 560000,
    currency: CURRENCY,
    providerRef: null,
    reason: `Standard Mabini stay charge (${b2CheckIn} to ${b2CheckOut})`,
    actorUid: 'seed',
    createdAt: FieldValue.serverTimestamp(),
  });
  queueSet(propRef.collection('transactions').doc('tx_demo_mab201_payment'), {
    id: 'tx_demo_mab201_payment',
    propertyId,
    bookingId: 'booking_demo_arriving',
    paymentSessionId: 'session_demo_mab201',
    type: 'paymongo_payment',
    direction: 'credit',
    amountCentavos: 280000,
    currency: CURRENCY,
    providerRef: 'pay_dev_session_demo_mab201',
    reason: 'PayMongo GCash 50% deposit',
    actorUid: 'paymongo',
    createdAt: FieldValue.serverTimestamp(),
  });
  for (const d of b2Nights) {
    queueSet(propRef.collection('roomSchedules').doc(`room_201_${d}`), {
      roomId: 'room_201',
      dateKey: d,
      categoryId: 'cat_standard',
      lockType: 'booking',
      bookingId: 'booking_demo_arriving',
      holdId: null,
      status: 'confirmed',
    });
  }

  queueSet(propRef.collection('bookings').doc('booking_demo_unassigned'), {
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
  queueSet(propRef.collection('holds').doc('hold_demo_messenger'), {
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

  queueSet(propRef.collection('paymentSessions').doc('session_demo_messenger'), {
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
    queueSet(propRef.collection('roomSchedules').doc(`room_205_${d}`), {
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
  queueSet(propRef.collection('roomSchedules').doc(`room_302_${businessDate}`), {
    roomId: 'room_302',
    dateKey: businessDate,
    categoryId: 'cat_standard',
    lockType: 'out_of_order',
    bookingId: null,
    holdId: null,
    status: 'blocked',
  });

  // Seed Food & Beverage menu, Café/Courtyard tables, and sample orders
  for (const menuItem of DEMO_FNB_MENU) {
    queueSet(propRef.collection('fnbMenu').doc(menuItem.id), {
      ...menuItem,
      propertyId,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
  }

  for (const table of DEMO_FNB_TABLES) {
    queueSet(propRef.collection('fnbTables').doc(table.id), {
      ...table,
      propertyId,
    });
  }

  // Demo served Courtyard Café order (so RevPASH & Menu Engineering render live data immediately)
  queueSet(propRef.collection('fnbOrders').doc('fnb_demo_courtyard_paid'), {
    id: 'fnb_demo_courtyard_paid',
    propertyId,
    orderNumber: 'FNB-DM01',
    channel: 'cafe_dine_in',
    tableId: 'tbl_courtyard_2',
    bookingId: null,
    confirmationCode: null,
    roomNumber: null,
    guestName: 'Isabela Reyes',
    items: [
      {
        menuItemId: 'menu_tapsilog',
        name: 'Heritage Beef Tapsilog',
        unitPriceCentavos: 38_000,
        quantity: 2,
        lineTotalCentavos: 76_000,
      },
      {
        menuItemId: 'menu_barako',
        name: 'Kapeng Barako Press',
        unitPriceCentavos: 15_000,
        quantity: 2,
        lineTotalCentavos: 30_000,
      },
    ],
    totalCentavos: 106_000,
    currency: CURRENCY,
    status: 'served',
    settlementMode: 'paymongo',
    paymentStatus: 'paid',
    paymentSessionId: null,
    checkoutUrl: null,
    businessDate,
    trayPickupRequested: false,
    trayCollectedAt: null,
    createdByUid: 'staff_demo_fnb',
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });

  // Demo queued room-service order for Mateo Mendoza (Room 101)
  queueSet(propRef.collection('fnbOrders').doc('fnb_demo_room_service'), {
    id: 'fnb_demo_room_service',
    propertyId,
    orderNumber: 'FNB-DM02',
    channel: 'room_service',
    tableId: null,
    bookingId: 'booking_demo_checked_in',
    confirmationCode: 'MAB101',
    roomNumber: '101',
    guestName: 'Mateo Mendoza',
    items: [
      {
        menuItemId: 'menu_tablea',
        name: 'Tsokolate de Batirol',
        unitPriceCentavos: 19_000,
        quantity: 2,
        lineTotalCentavos: 38_000,
      },
    ],
    totalCentavos: 38_000,
    currency: CURRENCY,
    status: 'queued',
    settlementMode: 'included_breakfast',
    paymentStatus: 'paid',
    paymentSessionId: null,
    checkoutUrl: null,
    businessDate,
    notes: 'Morning welcome cacao',
    trayPickupRequested: false,
    trayCollectedAt: null,
    createdByUid: 'staff_demo_fnb',
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });

  // --- Wave B Demo Fixtures: Guest CRM, Channel Connections, Promo Code & Concierge ---
  queueSet(propRef.collection('guests').doc('gst_demo_mateo'), {
    id: 'gst_demo_mateo',
    propertyId,
    fullName: 'Mateo Mendoza',
    email: 'mateo.mendoza@example.ph',
    phone: '+639171010101',
    nationality: 'PH',
    vipTier: 'gold',
    blacklisted: false,
    blacklistReason: null,
    preferences: ['Quiet Room', 'Ground Floor', 'Kapeng Barako AM'],
    notes: 'Returning Manila heritage patron.',
    stayCount: 4,
    lifetimeSpendCentavos: 2_840_000,
    lastStayDate: b1CheckIn,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });

  const demoChannels = [
    { id: 'booking_com', channel: 'booking_com', displayName: 'Booking.com', commissionBps: 1500, enabled: true },
    { id: 'agoda', channel: 'agoda', displayName: 'Agoda', commissionBps: 1800, enabled: true },
    { id: 'airbnb', channel: 'airbnb', displayName: 'Airbnb', commissionBps: 1400, enabled: true },
    { id: 'expedia', channel: 'expedia', displayName: 'Expedia', commissionBps: 1700, enabled: false },
  ] as const;
  for (const ch of demoChannels) {
    queueSet(propRef.collection('channelConnections').doc(ch.id), {
      ...ch,
      propertyId,
      externalPropertyCode: `CM-${ch.id.toUpperCase()}`,
      icalImportUrl: null,
      lastSyncedAt: FieldValue.serverTimestamp(),
      updatedByUid: 'seed',
      updatedAt: FieldValue.serverTimestamp(),
    });
  }

  queueSet(propRef.collection('promoCodes').doc('MABINIDIRECT'), {
    id: 'MABINIDIRECT',
    propertyId,
    code: 'MABINIDIRECT',
    description: 'Book Direct 10% Heritage Savings',
    discountKind: 'percent_bps',
    discountValue: 1000,
    startDate: addDays(businessDate, -30),
    endDate: addDays(businessDate, 180),
    minNights: 1,
    maxUses: 500,
    usedCount: 0,
    applicableCategoryIds: [],
    active: true,
    updatedByUid: 'seed',
    updatedAt: FieldValue.serverTimestamp(),
  });

  queueSet(propRef.collection('conciergeTickets').doc('conc_demo_transfer'), {
    id: 'conc_demo_transfer',
    propertyId,
    ticketNumber: 'CN-DM01',
    kind: 'airport_transfer',
    status: 'assigned',
    bookingId: 'booking_demo_checked_in',
    confirmationCode: 'MAB101',
    roomNumber: '101',
    guestName: 'Mateo Mendoza',
    title: 'NAIA T3 Departure Sedan Transfer',
    details: 'Confirm flight PR 2859 pickup 3 hours prior.',
    flightNumber: 'PR 2859',
    luggageTagNumber: 'TAG-101A',
    scheduledTimeIso: `${b1CheckOut}T11:30:00+08:00`,
    assignedStaffUid: 'staff_demo_front_desk',
    chargeCentavos: 120_000,
    chargedToFolio: false,
    slaMinutes: 30,
    createdByUid: 'seed',
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });

  // --- Wave C Demo Fixtures: Function Spaces, Spa, Stockroom, Work Orders & Lost/Found ---
  const demoSpaces = [
    {
      id: 'space_courtyard',
      propertyId,
      name: 'Courtyard Pavilion',
      description: 'Open-air Capiz-lit heritage courtyard ideal for weddings and gala dinners.',
      areaSqm: 180,
      maxCapacityPax: 90,
      halfDayRateCentavos: 2_500_000,
      fullDayRateCentavos: 4_500_000,
      amenities: ['PA System', 'Capiz Lighting', 'Banquet Kitchen Access'],
      active: true,
    },
    {
      id: 'space_boardroom',
      propertyId,
      name: 'Capiz Executive Boardroom',
      description: 'Intimate mahogany boardroom for executive retreats and corporate workshops.',
      areaSqm: 55,
      maxCapacityPax: 20,
      halfDayRateCentavos: 850_000,
      fullDayRateCentavos: 1_500_000,
      amenities: ['4K Display', 'Fiber Wi-Fi', 'Barako Coffee Station'],
      active: true,
    },
  ];
  for (const sp of demoSpaces) {
    queueSet(propRef.collection('functionSpaces').doc(sp.id), sp);
  }

  const demoSpaTreatments = [
    {
      id: 'spa_hilot',
      propertyId,
      name: 'Traditional Filipino Hilot (60 min)',
      description: 'Warm virgin coconut oil and banana leaf thermal therapy.',
      durationMinutes: 60,
      priceCentavos: 180_000,
      treatmentRoomId: 'spa_room_1',
      active: true,
      sortOrder: 1,
    },
    {
      id: 'spa_ventosa',
      propertyId,
      name: 'Warm Bentosa Cupping Therapy (75 min)',
      description: 'Restorative back tension release with calamansi aromatherapy.',
      durationMinutes: 75,
      priceCentavos: 220_000,
      treatmentRoomId: 'spa_room_2',
      active: true,
      sortOrder: 2,
    },
    {
      id: 'spa_foot_reflex',
      propertyId,
      name: 'Sampaguita Foot Reflexology (45 min)',
      description: 'Soothing sole pressure-point ritual after city exploration.',
      durationMinutes: 45,
      priceCentavos: 110_000,
      treatmentRoomId: 'spa_room_1',
      active: true,
      sortOrder: 3,
    },
  ];
  for (const tr of demoSpaTreatments) {
    queueSet(propRef.collection('spaTreatments').doc(tr.id), tr);
  }

  const demoTherapists = [
    {
      id: 'ther_ligaya',
      propertyId,
      fullName: 'Ligaya Bautista',
      specialties: ['Hilot', 'Aromatherapy'],
      active: true,
    },
    {
      id: 'ther_dante',
      propertyId,
      fullName: 'Dante Villanueva',
      specialties: ['Bentosa', 'Foot Reflexology'],
      active: true,
    },
  ];
  for (const th of demoTherapists) {
    queueSet(propRef.collection('spaTherapists').doc(th.id), th);
  }

  const demoStock = [
    {
      id: 'stk_bath_towels',
      sku: 'LIN-BTH-01',
      name: 'Egyptian Cotton Bath Towels',
      category: 'linen',
      unit: 'pcs',
      currentQty: 64,
      parLevel: 48,
      unitCostCentavos: 45_000,
    },
    {
      id: 'stk_minibar_water',
      sku: 'MB-WTR-01',
      name: 'Artisanal Sparkling Water (330ml)',
      category: 'minibar',
      unit: 'bottle',
      currentQty: 36,
      parLevel: 24,
      unitCostCentavos: 6_500,
      retailPriceCentavos: 15_000,
    },
    {
      id: 'stk_minibar_mango',
      sku: 'MB-MNG-01',
      name: 'Cebu Dried Mangoes (100g)',
      category: 'minibar',
      unit: 'pack',
      currentQty: 28,
      parLevel: 20,
      unitCostCentavos: 9_000,
      retailPriceCentavos: 22_000,
    },
    {
      id: 'stk_barako_beans',
      sku: 'FNB-BRK-01',
      name: 'Batangas Barako Whole Beans (1kg)',
      category: 'fnb_pantry',
      unit: 'bag',
      currentQty: 8,
      parLevel: 10,
      unitCostCentavos: 75_000,
    },
  ];
  for (const st of demoStock) {
    queueSet(propRef.collection('stockItems').doc(st.id), {
      ...st,
      propertyId,
      updatedByUid: 'seed',
      updatedAt: FieldValue.serverTimestamp(),
    });
  }

  queueSet(propRef.collection('workOrders').doc('wo_demo_ac'), {
    id: 'wo_demo_ac',
    propertyId,
    ticketNumber: 'WO-DM01',
    roomId: 'room_302',
    roomNumber: '302',
    locationLabel: 'Room 302',
    title: 'Split-type AC compressor noise',
    description: 'Technician scheduled to replace fan capacitor before evening arrivals.',
    priority: 'high',
    status: 'in_progress',
    outOfOrderTriggered: true,
    assignedToName: 'Engr. Ramon Silva',
    reportedByUid: 'hk_demo_ana',
    resolvedAt: null,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });

  queueSet(propRef.collection('lostFound').doc('lf_demo_charger'), {
    id: 'lf_demo_charger',
    propertyId,
    itemNumber: 'LF-DM01',
    roomId: 'room_201',
    roomNumber: '201',
    foundLocation: 'Room 201 bedside drawer',
    description: 'White 65W USB-C laptop power adapter in mesh pouch',
    status: 'logged',
    claimedByName: null,
    claimedAt: null,
    loggedByUid: 'hk_demo_ana',
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });

  // --- Wave D Demo Fixtures: Shift Handover, Sample USALI Expense & Eco Log ---
  queueSet(propRef.collection('shiftHandovers').doc('shift_demo_morning'), {
    id: 'shift_demo_morning',
    propertyId,
    businessDate,
    shift: 'morning',
    authorUid: 'staff_demo_front_desk',
    authorName: 'Marisol Cruz (Front Desk)',
    summary: 'All morning departures settled cleanly via PayMongo QR Ph. Room 302 under AC maintenance.',
    pendingIssues: ['Confirm NAIA transfer driver for Room 101', 'Inspect Room 202 after deep clean'],
    vipNotes: 'Gold VIP Mateo Mendoza in Room 101 prefers quiet mornings.',
    acknowledgedByUid: null,
    acknowledgedByName: null,
    acknowledgedAt: null,
    createdAt: FieldValue.serverTimestamp(),
  });

  queueSet(propRef.collection('departmentExpenses').doc('exp_demo_utilities'), {
    id: 'exp_demo_utilities',
    propertyId,
    department: 'undistributed_utilities',
    businessDate,
    description: 'Meralco daily prorated electricity accrual',
    amountCentavos: 185_000,
    currency: CURRENCY,
    vendorName: 'Meralco',
    recordedByUid: 'staff_demo_admin',
    createdAt: FieldValue.serverTimestamp(),
  });

  queueSet(propRef.collection('ecoLogs').doc(businessDate), {
    id: businessDate,
    propertyId,
    dateKey: businessDate,
    electricityKwhTenths: 1425,
    waterLiters: 4200,
    foodWasteGrams: 1850,
    linenReuseRoomsCount: 3,
    notes: 'Solar courtyard lights active; 3 stayover rooms opted into eco linen reuse.',
    recordedByUid: 'staff_demo_admin',
    createdAt: FieldValue.serverTimestamp(),
  });

  if (currentBatchOps > 0) {
    batches.push(currentBatch);
  }
  for (const b of batches) {
    await b.commit();
  }

  await seedEmulatorStaffAccounts(propertyId);

  return {
    propertyId,
    floorCount: floors.length,
    roomCount: DEMO_ROOMS.length,
    categoryCount: DEMO_CATEGORIES.length,
  };
}

/**
 * Single-flight emulator auto-seed helper so concurrent public storefront requests
 * safely initialize Casa Mabini once without interleaving batch commits.
 */
export async function ensureDemoPropertySeeded(
  propertyId: string = DEFAULT_PROPERTY_ID,
): Promise<SeedDemoPropertyResponse> {
  if (!isEmulatorOnly()) {
    throw new Error('ensureDemoPropertySeeded is strictly restricted to emulator mode');
  }
  const existing = inFlightSeeds.get(propertyId);
  if (existing) {
    return existing;
  }
  const task = seedDemoPropertyInternal(propertyId).finally(() => {
    inFlightSeeds.delete(propertyId);
  });
  inFlightSeeds.set(propertyId, task);
  return task;
}

export const seedDemoProperty = onCall(async (request): Promise<SeedDemoPropertyResponse> => {
  const input = parseSchema(SeedDemoPropertySchema, request.data ?? {});
  const propertyId = input.propertyId ?? DEFAULT_PROPERTY_ID;

  if (!isEmulatorOnly()) {
    requireStaff(request, ['admin', 'owner'], propertyId);
  }

  return seedDemoPropertyInternal(propertyId);
});
