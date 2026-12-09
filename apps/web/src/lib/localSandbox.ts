'use client';

import {
  addDays,
  assertCentavos,
  availabilityDocId,
  BookingActionSchema,
  CancelHoldSchema,
  canSellCategoryNight,
  CreateBookingSchema,
  CreateHoldSchema,
  CreatePaymentSessionSchema,
  CreatePublicStayPaymentSessionSchema,
  CURRENCY,
  DEFAULT_PROPERTY_ID,
  DevSetEmulatorRoleSchema,
  ExpireHoldsNowSchema,
  ExtendStaySchema,
  generateConfirmationCode,
  GetDevPaymentSessionSchema,
  GetPublicStaySchema,
  MoveRoomSchema,
  nightsOf,
  parseUtcDateKey,
  SaveFloorPlanSchema,
  SeedDemoPropertySchema,
  SetStaffRoleSchema,
  SimulateWebhookInputSchema,
  transitionBooking,
  type AvailabilityDoc,
  type BookingActionRequest,
  type BookingActionResponse,
  type BookingDoc,
  type BookingSource,
  type BookingStatus,
  type CancelHoldRequest,
  type CancelHoldResponse,
  type CreateBookingRequest,
  type CreateBookingResponse,
  type CreateHoldRequest,
  type CreateHoldResponse,
  type CreatePaymentSessionRequest,
  type CreatePaymentSessionResponse,
  type CreatePublicStayPaymentSessionRequest,
  type CreatePublicStayPaymentSessionResponse,
  type DevSetEmulatorRoleRequest,
  type DevSetEmulatorRoleResponse,
  type ExpireHoldsNowRequest,
  type ExpireHoldsNowResponse,
  type ExtendStayRequest,
  type ExtendStayResponse,
  type FloorDoc,
  type GetDevPaymentSessionRequest,
  type GetDevPaymentSessionResponse,
  type GetPublicStayRequest,
  type GetPublicStayResponse,
  type HoldChannel,
  type HoldDoc,
  type HousekeepingStatus,
  type MoveRoomRequest,
  type MoveRoomResponse,
  type PaymentSessionDoc,
  type PaymentStatus,
  type PlacementTag,
  type PropertyDoc,
  type PublicStayPaymentEntry,
  type RateCalendarDoc,
  type RoomCategoryDoc,
  type RoomDoc,
  type RoomScheduleDoc,
  type SaveFloorPlanRequest,
  type SaveFloorPlanResponse,
  type SeedDemoPropertyRequest,
  type SeedDemoPropertyResponse,
  type SetStaffRoleRequest,
  type SetStaffRoleResponse,
  type SimulateWebhookRequest,
  type SimulateWebhookResponse,
  type StaffRole,
} from '@hms/domain';

const DATA_STORAGE_KEY = 'hms_local_sandbox_data_v1';
const AUTH_STORAGE_KEY = 'hms_local_sandbox_auth_v1';

export interface SandboxAuthSession {
  uid: string;
  email: string;
  role: StaffRole;
  propertyId: string;
}

export interface SandboxPropertyRecord {
  property: PropertyDoc;
  categories: RoomCategoryDoc[];
  floors: FloorDoc[];
  rooms: RoomDoc[];
  roomSchedules: RoomScheduleDoc[];
  availability: AvailabilityDoc[];
  bookings: BookingDoc[];
  holds: HoldDoc[];
  paymentSessions: PaymentSessionDoc[];
  rateCalendars: RateCalendarDoc[];
  idempotency: Record<string, unknown>;
  processedWebhooks: Record<string, boolean>;
  stayTokens: Record<string, string>;
}

interface SandboxDatabase {
  properties: Record<string, SandboxPropertyRecord>;
}

const dataListeners = new Set<() => void>();
const authListeners = new Set<() => void>();
let memoryDb: SandboxDatabase | null = null;

function manilaTodayDateKey(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Manila',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function randomBytes(length: number): Uint8Array {
  const arr = new Uint8Array(length);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(arr);
  } else {
    for (let i = 0; i < length; i++) {
      arr[i] = Math.floor(Math.random() * 256);
    }
  }
  return arr;
}

function randomId(prefix: string): string {
  const uuid =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 12)
      : Math.random().toString(36).slice(2, 14);
  return `${prefix}_${uuid}`;
}

function generateStayToken(): string {
  return Array.from(randomBytes(16), (b) => b.toString(16).padStart(2, '0')).join('');
}

function extractSurnameLower(fullName: string): string {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  return (parts[parts.length - 1] ?? fullName).toLowerCase();
}

function timestampToMsLocal(value: unknown): number | null {
  if (value == null) return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? null : parsed;
  }
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'object') {
    const obj = value as { seconds?: number; nanoseconds?: number };
    if (typeof obj.seconds === 'number') {
      return obj.seconds * 1000 + Math.floor((obj.nanoseconds ?? 0) / 1_000_000);
    }
  }
  return null;
}

function resolveNightlyRateCentavos(
  baseRateCentavos: number,
  dateKey: string,
  rules: readonly RateCalendarDoc[],
): number {
  const dayOfWeek = new Date(parseUtcDateKey(dateKey)).getUTCDay();
  const matching = rules
    .filter((r) => {
      if (dateKey < r.startDate || dateKey > r.endDate) return false;
      if (r.daysOfWeek && r.daysOfWeek.length > 0 && !r.daysOfWeek.includes(dayOfWeek)) {
        return false;
      }
      return true;
    })
    .sort((a, b) => b.priority - a.priority);

  const top = matching[0];
  if (!top) return assertCentavos(baseRateCentavos);
  if (typeof top.rateCentavos === 'number') return assertCentavos(top.rateCentavos);
  if (typeof top.multiplierBps === 'number') {
    return assertCentavos(Math.round((baseRateCentavos * top.multiplierBps) / 10000));
  }
  return assertCentavos(baseRateCentavos);
}

function quoteStay(
  baseRateCentavos: number,
  nights: readonly string[],
  rules: readonly RateCalendarDoc[],
): { nightlyRates: number[]; totalCentavos: number } {
  const nightlyRates = nights.map((d) => resolveNightlyRateCentavos(baseRateCentavos, d, rules));
  const totalCentavos = nightlyRates.reduce((acc, r) => assertCentavos(acc + r), 0);
  return { nightlyRates, totalCentavos };
}

function buildSeedProperty(propertyId: string): SandboxPropertyRecord {
  const businessDate = manilaTodayDateKey();
  const nowIso = new Date().toISOString();

  const categories: RoomCategoryDoc[] = [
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

  const roomSpecs: Array<{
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
  }> = [
    { id: 'room_101', roomNumber: '101', floorId: 'floor_1', floorNumber: 1, categoryId: 'cat_standard', housekeepingStatus: 'ready', placementTags: ['ground_floor', 'quiet'], x: 40, y: 40, width: 140, height: 100 },
    { id: 'room_102', roomNumber: '102', floorId: 'floor_1', floorNumber: 1, categoryId: 'cat_standard', housekeepingStatus: 'dirty', placementTags: ['ground_floor', 'near_elevator'], x: 200, y: 40, width: 140, height: 100 },
    { id: 'room_103', roomNumber: '103', floorId: 'floor_1', floorNumber: 1, categoryId: 'cat_deluxe', housekeepingStatus: 'ready', placementTags: ['ground_floor', 'street_side'], x: 420, y: 40, width: 160, height: 100 },
    { id: 'room_104', roomNumber: '104', floorId: 'floor_1', floorNumber: 1, categoryId: 'cat_deluxe', housekeepingStatus: 'ready', placementTags: ['ground_floor', 'street_side'], x: 600, y: 40, width: 160, height: 100 },
    { id: 'room_201', roomNumber: '201', floorId: 'floor_2', floorNumber: 2, categoryId: 'cat_standard', housekeepingStatus: 'ready', placementTags: ['quiet'], x: 40, y: 40, width: 120, height: 100 },
    { id: 'room_202', roomNumber: '202', floorId: 'floor_2', floorNumber: 2, categoryId: 'cat_standard', housekeepingStatus: 'cleaning', placementTags: ['near_elevator'], x: 180, y: 40, width: 120, height: 100 },
    { id: 'room_203', roomNumber: '203', floorId: 'floor_2', floorNumber: 2, categoryId: 'cat_deluxe', housekeepingStatus: 'ready', placementTags: ['street_side'], x: 340, y: 40, width: 140, height: 100 },
    { id: 'room_204', roomNumber: '204', floorId: 'floor_2', floorNumber: 2, categoryId: 'cat_deluxe', housekeepingStatus: 'ready', placementTags: ['quiet'], x: 500, y: 40, width: 140, height: 100 },
    { id: 'room_205', roomNumber: '205', floorId: 'floor_2', floorNumber: 2, categoryId: 'cat_suite', housekeepingStatus: 'ready', placementTags: ['quiet'], x: 40, y: 220, width: 200, height: 120 },
    { id: 'room_206', roomNumber: '206', floorId: 'floor_2', floorNumber: 2, categoryId: 'cat_suite', housekeepingStatus: 'ready', placementTags: ['street_side'], x: 260, y: 220, width: 200, height: 120 },
    { id: 'room_301', roomNumber: '301', floorId: 'floor_3', floorNumber: 3, categoryId: 'cat_standard', housekeepingStatus: 'ready', placementTags: ['quiet'], x: 40, y: 40, width: 140, height: 100 },
    { id: 'room_302', roomNumber: '302', floorId: 'floor_3', floorNumber: 3, categoryId: 'cat_standard', housekeepingStatus: 'out_of_order', placementTags: ['near_elevator'], x: 200, y: 40, width: 140, height: 100 },
    { id: 'room_303', roomNumber: '303', floorId: 'floor_3', floorNumber: 3, categoryId: 'cat_deluxe', housekeepingStatus: 'ready', placementTags: ['street_side'], x: 400, y: 40, width: 160, height: 100 },
    { id: 'room_304', roomNumber: '304', floorId: 'floor_3', floorNumber: 3, categoryId: 'cat_suite', housekeepingStatus: 'ready', placementTags: ['quiet'], x: 40, y: 220, width: 240, height: 120 },
  ];

  const byFloor = (floorId: string) =>
    roomSpecs
      .filter((r) => r.floorId === floorId)
      .map((r) => ({
        roomId: r.id,
        roomNumber: r.roomNumber,
        categoryId: r.categoryId,
        x: r.x,
        y: r.y,
        width: r.width,
        height: r.height,
        placementTags: r.placementTags,
      }));

  const floors: FloorDoc[] = [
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

  const rooms: RoomDoc[] = roomSpecs.map((r) => ({
    id: r.id,
    roomNumber: r.roomNumber,
    floorId: r.floorId,
    floorNumber: r.floorNumber,
    categoryId: r.categoryId,
    housekeepingStatus: r.housekeepingStatus,
    placementTags: r.placementTags,
    assignedHousekeeperUid: null,
    housekeepingUpdatedBy: null,
    housekeepingUpdatedAt: null,
    notes: r.housekeepingStatus === 'out_of_order' ? 'AC compressor maintenance' : '',
  }));

  const rateCalendars: RateCalendarDoc[] = [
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

  const soldCount = new Map<string, number>();
  const holdCount = new Map<string, number>();
  const bump = (map: Map<string, number>, catId: string, dateKey: string) => {
    const k = availabilityDocId(catId, dateKey);
    map.set(k, (map.get(k) ?? 0) + 1);
  };

  for (const d of b1Nights) bump(soldCount, 'cat_standard', d);
  for (const d of b2Nights) bump(soldCount, 'cat_standard', d);
  for (const d of b3Nights) bump(soldCount, 'cat_deluxe', d);
  for (const d of h1Nights) bump(holdCount, 'cat_suite', d);

  const availability: AvailabilityDoc[] = [];
  for (let offset = -1; offset < 20; offset++) {
    const dateKey = addDays(businessDate, offset);
    for (const cat of categories) {
      const docId = availabilityDocId(cat.id, dateKey);
      const catRules = rateCalendars.filter((r) => r.categoryId === cat.id);
      availability.push({
        categoryId: cat.id,
        dateKey,
        physicalRooms: cat.physicalRoomCount,
        overbookingBuffer: 0,
        sold: soldCount.get(docId) ?? 0,
        activeHolds: holdCount.get(docId) ?? 0,
        rateCentavos: resolveNightlyRateCentavos(cat.baseRateCentavos, dateKey, catRules),
      });
    }
  }

  const bookings: BookingDoc[] = [
    {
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
      stayTokenHash: 'demo_token_mab101_0001',
      placementPreference: ['ground_floor', 'quiet'],
      createdByUid: 'seed',
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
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
      stayTokenHash: 'demo_token_mab201_0002',
      placementPreference: ['quiet'],
      createdByUid: 'seed',
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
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
      stayTokenHash: 'demo_token_mab300_0003',
      placementPreference: ['street_side'],
      createdByUid: 'seed',
      createdAt: nowIso,
      updatedAt: nowIso,
    },
  ];

  const roomSchedules: RoomScheduleDoc[] = [
    ...b1Nights.map((d) => ({
      roomId: 'room_101',
      dateKey: d,
      categoryId: 'cat_standard',
      lockType: 'booking' as const,
      bookingId: 'booking_demo_checked_in',
      holdId: null,
      status: 'checked_in' as const,
    })),
    ...b2Nights.map((d) => ({
      roomId: 'room_201',
      dateKey: d,
      categoryId: 'cat_standard',
      lockType: 'booking' as const,
      bookingId: 'booking_demo_arriving',
      holdId: null,
      status: 'confirmed' as const,
    })),
    ...h1Nights.map((d) => ({
      roomId: 'room_205',
      dateKey: d,
      categoryId: 'cat_suite',
      lockType: 'hold' as const,
      bookingId: null,
      holdId: 'hold_demo_messenger',
      status: 'held' as const,
    })),
    {
      roomId: 'room_302',
      dateKey: businessDate,
      categoryId: 'cat_standard',
      lockType: 'out_of_order',
      bookingId: null,
      holdId: null,
      status: 'blocked',
    },
  ];

  const holdAmount = 1300000;
  const holds: HoldDoc[] = [
    {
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
      checkoutUrl: `/dev/paymongo-simulator/session_demo_messenger?propertyId=${encodeURIComponent(propertyId)}`,
      bookingId: null,
      expiresAt: Date.now() + 120 * 60_000,
      createdByUid: 'seed',
      createdAt: nowIso,
      updatedAt: nowIso,
    },
  ];

  const paymentSessions: PaymentSessionDoc[] = [
    {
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
      checkoutUrl: `/dev/paymongo-simulator/session_demo_messenger?propertyId=${encodeURIComponent(propertyId)}`,
      idempotencyKey: 'seed_session_demo_messenger',
      paidAt: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    },
  ];

  return {
    property: {
      id: propertyId,
      name: 'Casa Mabini Boutique Hotel',
      timezone: 'Asia/Manila',
      currency: CURRENCY,
      businessDate,
      overbookingBuffer: 0,
      useSubramanianDp: false,
      checkInTime: '14:00',
      checkOutTime: '12:00',
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    categories,
    floors,
    rooms,
    roomSchedules,
    availability,
    bookings,
    holds,
    paymentSessions,
    rateCalendars,
    idempotency: {},
    processedWebhooks: {},
    stayTokens: {
      demo_token_mab101_0001: 'booking_demo_checked_in',
      demo_token_mab201_0002: 'booking_demo_arriving',
      demo_token_mab300_0003: 'booking_demo_unassigned',
    },
  };
}

function loadDb(): SandboxDatabase {
  if (memoryDb) return memoryDb;
  if (typeof window !== 'undefined') {
    try {
      const raw = window.localStorage.getItem(DATA_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as SandboxDatabase;
        if (parsed && typeof parsed === 'object' && parsed.properties) {
          memoryDb = parsed;
          return memoryDb;
        }
      }
    } catch {
      // Fallback to fresh seed
    }
  }
  memoryDb = {
    properties: {
      [DEFAULT_PROPERTY_ID]: buildSeedProperty(DEFAULT_PROPERTY_ID),
    },
  };
  saveDb(memoryDb);
  return memoryDb;
}

function saveDb(db: SandboxDatabase): void {
  memoryDb = db;
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(DATA_STORAGE_KEY, JSON.stringify(db));
    } catch {
      // Ignore storage quota errors
    }
  }
  for (const listener of dataListeners) {
    listener();
  }
}

function ensureProperty(db: SandboxDatabase, propertyId: string): SandboxPropertyRecord {
  if (!db.properties[propertyId]) {
    db.properties[propertyId] = buildSeedProperty(propertyId);
  }
  return db.properties[propertyId]!;
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (ev) => {
    if (ev.key === DATA_STORAGE_KEY) {
      memoryDb = null;
      for (const listener of dataListeners) {
        listener();
      }
    }
    if (ev.key === AUTH_STORAGE_KEY) {
      for (const listener of authListeners) {
        listener();
      }
    }
  });
}

export function getSandboxAuthSnapshot(): SandboxAuthSession | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(AUTH_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SandboxAuthSession;
    return parsed?.uid && parsed?.role ? parsed : null;
  } catch {
    return null;
  }
}

function setSandboxAuthSnapshot(session: SandboxAuthSession | null): void {
  if (typeof window !== 'undefined') {
    try {
      if (session) {
        window.localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(session));
      } else {
        window.localStorage.removeItem(AUTH_STORAGE_KEY);
      }
    } catch {
      // Ignore
    }
  }
  for (const listener of authListeners) {
    listener();
  }
}

export function subscribeSandboxAuth(listener: () => void): () => void {
  authListeners.add(listener);
  return () => authListeners.delete(listener);
}

export function subscribeSandboxData(listener: () => void): () => void {
  dataListeners.add(listener);
  return () => dataListeners.delete(listener);
}

export function getSandboxPropertySnapshot(propertyId: string): SandboxPropertyRecord {
  const db = loadDb();
  const prop = ensureProperty(db, propertyId);
  return {
    ...prop,
    categories: [...prop.categories].sort((a, b) => a.sortOrder - b.sortOrder),
    floors: [...prop.floors].sort((a, b) => a.floorNumber - b.floorNumber),
    rooms: [...prop.rooms].sort((a, b) => {
      if (a.floorNumber !== b.floorNumber) return a.floorNumber - b.floorNumber;
      return a.roomNumber.localeCompare(b.roomNumber, 'en', { numeric: true });
    }),
    roomSchedules: [...prop.roomSchedules],
    availability: [...prop.availability],
    bookings: [...prop.bookings],
    holds: [...prop.holds],
    paymentSessions: [...prop.paymentSessions],
    rateCalendars: [...prop.rateCalendars],
  };
}

function inferRoleFromEmail(email: string): StaffRole {
  const lower = email.toLowerCase();
  if (lower.includes('owner')) return 'owner';
  if (lower.includes('admin')) return 'admin';
  if (lower.includes('hk') || lower.includes('housekeeping')) return 'housekeeping';
  return 'front_desk';
}

export async function signInSandboxEmail(
  email: string,
  password: string,
): Promise<SandboxAuthSession> {
  if (!email.trim() || !password) {
    throw new Error('Please enter both email and password.');
  }
  const session: SandboxAuthSession = {
    uid: `sandbox_${email.trim().toLowerCase().replace(/[^a-z0-9]/g, '_')}`,
    email: email.trim(),
    role: inferRoleFromEmail(email),
    propertyId: DEFAULT_PROPERTY_ID,
  };
  loadDb();
  setSandboxAuthSnapshot(session);
  return session;
}

export async function switchSandboxRole(
  role: StaffRole,
  propertyId = DEFAULT_PROPERTY_ID,
): Promise<SandboxAuthSession> {
  const session: SandboxAuthSession = {
    uid: `sandbox_${role}`,
    email: `${role}@casamabini.ph`,
    role,
    propertyId,
  };
  loadDb();
  setSandboxAuthSnapshot(session);
  return session;
}

export async function signOutSandbox(): Promise<void> {
  setSandboxAuthSnapshot(null);
}

export async function updateSandboxRoomHousekeeping(
  propertyId: string,
  roomId: string,
  nextStatus: HousekeepingStatus,
  actorUid: string,
): Promise<void> {
  const db = loadDb();
  const prop = ensureProperty(db, propertyId);
  const room = prop.rooms.find((r) => r.id === roomId);
  if (!room) {
    throw new Error(`Room '${roomId}' not found.`);
  }
  room.housekeepingStatus = nextStatus;
  room.housekeepingUpdatedBy = actorUid;
  room.housekeepingUpdatedAt = new Date().toISOString();
  saveDb(db);
}

function parseInput<T>(schema: { parse: (v: unknown) => T }, raw: unknown): T {
  try {
    return schema.parse(raw);
  } catch (err) {
    if (err && typeof err === 'object' && 'issues' in err) {
      const issues = (err as { issues: Array<{ path: (string | number)[]; message: string }> }).issues;
      throw new Error(issues.map((i) => `${i.path.join('.') || 'input'}: ${i.message}`).join('; '));
    }
    throw err;
  }
}

function holdChannelToBookingSource(channel: HoldChannel): BookingSource {
  if (channel === 'messenger') return 'messenger_hold';
  if (channel === 'viber') return 'viber_hold';
  return 'front_desk';
}

function findAvail(
  prop: SandboxPropertyRecord,
  categoryId: string,
  dateKey: string,
): AvailabilityDoc | undefined {
  return prop.availability.find(
    (a) => a.categoryId === categoryId && a.dateKey === dateKey,
  );
}

function findSchedule(
  prop: SandboxPropertyRecord,
  roomId: string,
  dateKey: string,
): RoomScheduleDoc | undefined {
  return prop.roomSchedules.find((s) => s.roomId === roomId && s.dateKey === dateKey);
}

function removeSchedulesForBooking(
  prop: SandboxPropertyRecord,
  bookingId: string,
  fromDateKey?: string,
): void {
  prop.roomSchedules = prop.roomSchedules.filter((s) => {
    if (s.bookingId !== bookingId) return true;
    if (fromDateKey && s.dateKey < fromDateKey) return true;
    return false;
  });
}

function resolveSessionInDb(
  db: SandboxDatabase,
  sessionId: string,
  propertyId?: string,
): { prop: SandboxPropertyRecord; session: PaymentSessionDoc } {
  if (propertyId) {
    const prop = ensureProperty(db, propertyId);
    const session = prop.paymentSessions.find((s) => s.id === sessionId);
    if (!session) throw new Error('Payment session not found.');
    return { prop, session };
  }
  for (const prop of Object.values(db.properties)) {
    const session = prop.paymentSessions.find((s) => s.id === sessionId);
    if (session) return { prop, session };
  }
  throw new Error('Payment session not found.');
}

function expireSingleHoldInProp(prop: SandboxPropertyRecord, holdId: string): boolean {
  const hold = prop.holds.find((h) => h.id === holdId);
  if (!hold || hold.status !== 'active') return false;
  const nights = nightsOf(hold.checkIn, hold.checkOut);
  for (const dateKey of nights) {
    const avail = findAvail(prop, hold.categoryId, dateKey);
    if (avail) {
      avail.activeHolds = Math.max(0, avail.activeHolds - 1);
    }
  }
  if (hold.roomId) {
    prop.roomSchedules = prop.roomSchedules.filter(
      (s) => !(s.holdId === hold.id && s.roomId === hold.roomId),
    );
  }
  hold.status = 'expired';
  hold.updatedAt = new Date().toISOString();
  if (hold.paymentSessionId) {
    const sess = prop.paymentSessions.find((s) => s.id === hold.paymentSessionId);
    if (sess && sess.status === 'pending') {
      sess.status = 'expired';
      sess.updatedAt = new Date().toISOString();
    }
  }
  return true;
}

export const sandboxCallables = {
  async seedDemoProperty(
    req: SeedDemoPropertyRequest = {},
  ): Promise<SeedDemoPropertyResponse> {
    const input = parseInput(SeedDemoPropertySchema, req);
    const propertyId = input.propertyId ?? DEFAULT_PROPERTY_ID;
    const db = loadDb();
    const seeded = buildSeedProperty(propertyId);
    db.properties[propertyId] = seeded;
    saveDb(db);
    return {
      propertyId,
      floorCount: seeded.floors.length,
      roomCount: seeded.rooms.length,
      categoryCount: seeded.categories.length,
    };
  },

  async devSetEmulatorRole(
    req: DevSetEmulatorRoleRequest,
  ): Promise<DevSetEmulatorRoleResponse> {
    const input = parseInput(DevSetEmulatorRoleSchema, req);
    const session = await switchSandboxRole(input.role, input.propertyId);
    return {
      uid: session.uid,
      role: session.role,
      propertyId: session.propertyId,
    };
  },

  async setStaffRole(req: SetStaffRoleRequest): Promise<SetStaffRoleResponse> {
    const input = parseInput(SetStaffRoleSchema, req);
    return {
      targetUid: input.targetUid,
      role: input.role,
      propertyId: input.propertyId,
    };
  },

  async createBooking(req: CreateBookingRequest): Promise<CreateBookingResponse> {
    const input = parseInput(CreateBookingSchema, req);
    const db = loadDb();
    const prop = ensureProperty(db, input.propertyId);
    const cached = prop.idempotency[`createBooking:${input.idempotencyKey}`];
    if (cached) return cached as CreateBookingResponse;

    const category = prop.categories.find((c) => c.id === input.categoryId);
    if (!category) throw new Error(`Room category '${input.categoryId}' not found.`);

    const nights = nightsOf(input.checkIn, input.checkOut);
    if (input.roomId) {
      const room = prop.rooms.find((r) => r.id === input.roomId);
      if (!room) throw new Error(`Room '${input.roomId}' not found.`);
      if (room.categoryId !== input.categoryId) {
        throw new Error(`Room ${room.roomNumber} belongs to '${room.categoryId}', not '${input.categoryId}'.`);
      }
      if (room.housekeepingStatus === 'out_of_order') {
        throw new Error(`Room ${room.roomNumber} is out of order and cannot be booked.`);
      }
      for (const dateKey of nights) {
        if (findSchedule(prop, input.roomId, dateKey)) {
          throw new Error(`Room ${room.roomNumber} is already locked on ${dateKey}.`);
        }
      }
    }

    const rules = prop.rateCalendars.filter((r) => r.categoryId === input.categoryId);
    const quote = quoteStay(category.baseRateCentavos, nights, rules);
    const totalCentavos = quote.totalCentavos;
    const paidCentavos = assertCentavos(input.paidCentavos ?? 0);
    if (paidCentavos > totalCentavos) {
      throw new Error('paidCentavos cannot exceed totalCentavos.');
    }

    for (let i = 0; i < nights.length; i++) {
      const dateKey = nights[i]!;
      const avail = findAvail(prop, input.categoryId, dateKey);
      if (avail) {
        if (
          !canSellCategoryNight({
            sold: avail.sold,
            activeHolds: avail.activeHolds,
            physicalRooms: avail.physicalRooms,
            overbookingBuffer: avail.overbookingBuffer,
          })
        ) {
          throw new Error(`Category '${category.name}' is sold out on ${dateKey}.`);
        }
      } else if (
        !canSellCategoryNight({
          sold: 0,
          activeHolds: 0,
          physicalRooms: category.physicalRoomCount,
          overbookingBuffer: prop.property.overbookingBuffer ?? 0,
        })
      ) {
        throw new Error(`Category '${category.name}' has no rooms available on ${dateKey}.`);
      }
    }

    const bookingId = randomId('bkg');
    const confirmationCode = generateConfirmationCode(randomBytes(6));
    const stayToken = generateStayToken();
    const balanceCentavos = totalCentavos - paidCentavos;
    const paymentStatus: PaymentStatus =
      paidCentavos >= totalCentavos
        ? 'paid'
        : paidCentavos > 0
          ? 'partially_paid'
          : 'unpaid';
    const status: BookingStatus = input.pendingPayment ? 'pending_payment' : 'confirmed';
    const nowIso = new Date().toISOString();

    for (let i = 0; i < nights.length; i++) {
      const dateKey = nights[i]!;
      const avail = findAvail(prop, input.categoryId, dateKey);
      if (avail) {
        avail.sold += 1;
      } else {
        prop.availability.push({
          categoryId: input.categoryId,
          dateKey,
          physicalRooms: category.physicalRoomCount,
          overbookingBuffer: prop.property.overbookingBuffer ?? 0,
          sold: 1,
          activeHolds: 0,
          rateCentavos: quote.nightlyRates[i]!,
        });
      }
      if (input.roomId) {
        prop.roomSchedules.push({
          roomId: input.roomId,
          dateKey,
          categoryId: input.categoryId,
          lockType: 'booking',
          bookingId,
          holdId: null,
          status: 'confirmed',
        });
      }
    }

    const auth = getSandboxAuthSnapshot();
    const booking: BookingDoc = {
      id: bookingId,
      confirmationCode,
      propertyId: input.propertyId,
      categoryId: input.categoryId,
      roomId: input.roomId,
      checkIn: input.checkIn,
      checkOut: input.checkOut,
      nights: nights.length,
      adults: input.adults,
      children: input.children,
      guest: {
        fullName: input.guest.fullName,
        surnameLower: extractSurnameLower(input.guest.fullName),
        email: input.guest.email,
        phone: input.guest.phone,
      },
      status,
      paymentStatus,
      totalCentavos,
      paidCentavos,
      balanceCentavos,
      currency: CURRENCY,
      source: input.source,
      stayTokenHash: stayToken,
      placementPreference: input.placementPreference,
      createdByUid: auth?.uid ?? 'sandbox_staff',
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    prop.bookings.push(booking);
    prop.stayTokens[stayToken] = bookingId;

    const response: CreateBookingResponse = {
      bookingId,
      confirmationCode,
      status,
      paymentStatus,
      totalCentavos,
      paidCentavos,
      balanceCentavos,
      stayToken,
    };
    prop.idempotency[`createBooking:${input.idempotencyKey}`] = response;
    saveDb(db);
    return response;
  },

  async checkInBooking(req: BookingActionRequest): Promise<BookingActionResponse> {
    const input = parseInput(BookingActionSchema, req);
    const db = loadDb();
    const prop = ensureProperty(db, input.propertyId);
    const booking = prop.bookings.find((b) => b.id === input.bookingId);
    if (!booking) throw new Error(`Booking '${input.bookingId}' not found.`);
    if (!booking.roomId) throw new Error('Assign a physical room before check-in.');
    const room = prop.rooms.find((r) => r.id === booking.roomId);
    if (!room) throw new Error(`Room '${booking.roomId}' not found.`);
    if (room.housekeepingStatus !== 'ready') {
      throw new Error(
        `Room ${room.roomNumber} is '${room.housekeepingStatus}' and must be 'ready' for check-in.`,
      );
    }

    const nextStatus = transitionBooking(booking.status, 'check_in');
    booking.status = nextStatus;
    booking.updatedAt = new Date().toISOString();

    for (const sched of prop.roomSchedules) {
      if (sched.bookingId === booking.id) {
        sched.status = 'checked_in';
      }
    }

    saveDb(db);
    return { bookingId: booking.id, status: nextStatus };
  },

  async checkOutBooking(req: BookingActionRequest): Promise<BookingActionResponse> {
    const input = parseInput(BookingActionSchema, req);
    const db = loadDb();
    const prop = ensureProperty(db, input.propertyId);
    const booking = prop.bookings.find((b) => b.id === input.bookingId);
    if (!booking) throw new Error(`Booking '${input.bookingId}' not found.`);

    const nextStatus = transitionBooking(booking.status, 'check_out');
    const nights = nightsOf(booking.checkIn, booking.checkOut);
    const releaseStart =
      booking.checkIn > prop.property.businessDate
        ? booking.checkIn
        : prop.property.businessDate;

    let releasedNights = 0;
    for (const dateKey of nights) {
      if (dateKey >= releaseStart) {
        const avail = findAvail(prop, booking.categoryId, dateKey);
        if (avail) avail.sold = Math.max(0, avail.sold - 1);
        releasedNights++;
      }
    }
    removeSchedulesForBooking(prop, booking.id, releaseStart);

    if (booking.roomId) {
      const room = prop.rooms.find((r) => r.id === booking.roomId);
      if (room) {
        room.housekeepingStatus = 'dirty';
        room.housekeepingUpdatedAt = new Date().toISOString();
      }
    }

    booking.status = nextStatus;
    booking.updatedAt = new Date().toISOString();
    saveDb(db);
    return { bookingId: booking.id, status: nextStatus, releasedNights };
  },

  async cancelBooking(req: BookingActionRequest): Promise<BookingActionResponse> {
    const input = parseInput(BookingActionSchema, req);
    const db = loadDb();
    const prop = ensureProperty(db, input.propertyId);
    const booking = prop.bookings.find((b) => b.id === input.bookingId);
    if (!booking) throw new Error(`Booking '${input.bookingId}' not found.`);

    const nextStatus = transitionBooking(booking.status, 'cancel');
    const nights = nightsOf(booking.checkIn, booking.checkOut);
    for (const dateKey of nights) {
      const avail = findAvail(prop, booking.categoryId, dateKey);
      if (avail) avail.sold = Math.max(0, avail.sold - 1);
    }
    removeSchedulesForBooking(prop, booking.id);
    booking.status = nextStatus;
    booking.updatedAt = new Date().toISOString();
    saveDb(db);
    return { bookingId: booking.id, status: nextStatus, releasedNights: nights.length };
  },

  async markNoShowBooking(req: BookingActionRequest): Promise<BookingActionResponse> {
    const input = parseInput(BookingActionSchema, req);
    const db = loadDb();
    const prop = ensureProperty(db, input.propertyId);
    const booking = prop.bookings.find((b) => b.id === input.bookingId);
    if (!booking) throw new Error(`Booking '${input.bookingId}' not found.`);

    const nextStatus = transitionBooking(booking.status, 'mark_no_show');
    const nights = nightsOf(booking.checkIn, booking.checkOut);
    for (const dateKey of nights) {
      const avail = findAvail(prop, booking.categoryId, dateKey);
      if (avail) avail.sold = Math.max(0, avail.sold - 1);
    }
    removeSchedulesForBooking(prop, booking.id);
    booking.status = nextStatus;
    booking.updatedAt = new Date().toISOString();
    saveDb(db);
    return { bookingId: booking.id, status: nextStatus, releasedNights: nights.length };
  },

  async moveRoom(req: MoveRoomRequest): Promise<MoveRoomResponse> {
    const input = parseInput(MoveRoomSchema, req);
    const db = loadDb();
    const prop = ensureProperty(db, input.propertyId);
    const booking = prop.bookings.find((b) => b.id === input.bookingId);
    if (!booking) throw new Error(`Booking '${input.bookingId}' not found.`);
    const targetRoom = prop.rooms.find((r) => r.id === input.targetRoomId);
    if (!targetRoom) throw new Error(`Target room '${input.targetRoomId}' not found.`);
    const targetCat = prop.categories.find((c) => c.id === targetRoom.categoryId);
    if (!targetCat) throw new Error(`Target category '${targetRoom.categoryId}' not found.`);

    if (
      booking.status !== 'pending_payment' &&
      booking.status !== 'confirmed' &&
      booking.status !== 'checked_in'
    ) {
      throw new Error(`Cannot move room when booking status is '${booking.status}'.`);
    }
    if (targetRoom.housekeepingStatus === 'out_of_order') {
      throw new Error(`Target room ${targetRoom.roomNumber} is out of order.`);
    }

    const allNights = nightsOf(booking.checkIn, booking.checkOut);
    const nightsToMove =
      booking.status === 'checked_in'
        ? allNights.filter(
            (d) =>
              d >=
              (booking.checkIn > prop.property.businessDate
                ? booking.checkIn
                : prop.property.businessDate),
          )
        : allNights;

    const categoryChanged = targetRoom.categoryId !== booking.categoryId;

    for (const dateKey of nightsToMove) {
      if (booking.roomId !== input.targetRoomId && findSchedule(prop, input.targetRoomId, dateKey)) {
        throw new Error(`Target room ${targetRoom.roomNumber} is already locked on ${dateKey}.`);
      }
      if (categoryChanged) {
        const targetAvail = findAvail(prop, targetRoom.categoryId, dateKey);
        if (targetAvail) {
          if (
            !canSellCategoryNight({
              sold: targetAvail.sold,
              activeHolds: targetAvail.activeHolds,
              physicalRooms: targetAvail.physicalRooms,
              overbookingBuffer: targetAvail.overbookingBuffer,
            })
          ) {
            throw new Error(`Target category '${targetCat.name}' has no availability on ${dateKey}.`);
          }
        } else if (
          !canSellCategoryNight({
            sold: 0,
            activeHolds: 0,
            physicalRooms: targetCat.physicalRoomCount,
            overbookingBuffer: prop.property.overbookingBuffer ?? 0,
          })
        ) {
          throw new Error(`Target category '${targetCat.name}' has no physical rooms on ${dateKey}.`);
        }
      }
    }

    if (booking.roomId !== input.targetRoomId) {
      if (booking.roomId) {
        const fromDate = booking.status === 'checked_in' ? nightsToMove[0] : undefined;
        removeSchedulesForBooking(prop, booking.id, fromDate);
      }
      for (const dateKey of nightsToMove) {
        prop.roomSchedules.push({
          roomId: input.targetRoomId,
          dateKey,
          categoryId: targetRoom.categoryId,
          lockType: 'booking',
          bookingId: booking.id,
          holdId: null,
          status: booking.status === 'checked_in' ? 'checked_in' : 'confirmed',
        });
      }
    }

    if (categoryChanged) {
      for (const dateKey of nightsToMove) {
        const oldAvail = findAvail(prop, booking.categoryId, dateKey);
        if (oldAvail) oldAvail.sold = Math.max(0, oldAvail.sold - 1);
        const newAvail = findAvail(prop, targetRoom.categoryId, dateKey);
        if (newAvail) {
          newAvail.sold += 1;
        } else {
          prop.availability.push({
            categoryId: targetRoom.categoryId,
            dateKey,
            physicalRooms: targetCat.physicalRoomCount,
            overbookingBuffer: prop.property.overbookingBuffer ?? 0,
            sold: 1,
            activeHolds: 0,
            rateCentavos: targetCat.baseRateCentavos,
          });
        }
      }
    }

    if (booking.status === 'checked_in' && booking.roomId && booking.roomId !== input.targetRoomId) {
      const oldRoom = prop.rooms.find((r) => r.id === booking.roomId);
      if (oldRoom) {
        oldRoom.housekeepingStatus = 'dirty';
        oldRoom.housekeepingUpdatedAt = new Date().toISOString();
      }
    }

    booking.roomId = input.targetRoomId;
    booking.categoryId = targetRoom.categoryId;
    booking.updatedAt = new Date().toISOString();
    saveDb(db);

    return {
      bookingId: booking.id,
      roomId: input.targetRoomId,
      categoryId: targetRoom.categoryId,
    };
  },

  async extendStay(req: ExtendStayRequest): Promise<ExtendStayResponse> {
    const input = parseInput(ExtendStaySchema, req);
    const db = loadDb();
    const prop = ensureProperty(db, input.propertyId);
    const booking = prop.bookings.find((b) => b.id === input.bookingId);
    if (!booking) throw new Error(`Booking '${input.bookingId}' not found.`);
    if (input.newCheckOut <= booking.checkOut) {
      throw new Error(`newCheckOut (${input.newCheckOut}) must be after ${booking.checkOut}.`);
    }
    if (
      booking.status !== 'pending_payment' &&
      booking.status !== 'confirmed' &&
      booking.status !== 'checked_in'
    ) {
      throw new Error(`Cannot extend stay with status '${booking.status}'.`);
    }

    const category = prop.categories.find((c) => c.id === booking.categoryId);
    if (!category) throw new Error(`Category '${booking.categoryId}' not found.`);

    const allNights = nightsOf(booking.checkIn, input.newCheckOut);
    const addedNights = nightsOf(booking.checkOut, input.newCheckOut);
    const rules = prop.rateCalendars.filter((r) => r.categoryId === booking.categoryId);
    const addedQuote = quoteStay(category.baseRateCentavos, addedNights, rules);

    for (const dateKey of addedNights) {
      if (booking.roomId && findSchedule(prop, booking.roomId, dateKey)) {
        throw new Error(`Room is already locked on ${dateKey}.`);
      }
      const avail = findAvail(prop, booking.categoryId, dateKey);
      if (avail) {
        if (
          !canSellCategoryNight({
            sold: avail.sold,
            activeHolds: avail.activeHolds,
            physicalRooms: avail.physicalRooms,
            overbookingBuffer: avail.overbookingBuffer,
          })
        ) {
          throw new Error(`Category '${category.name}' is sold out on ${dateKey}.`);
        }
      }
    }

    for (let i = 0; i < addedNights.length; i++) {
      const dateKey = addedNights[i]!;
      if (booking.roomId) {
        prop.roomSchedules.push({
          roomId: booking.roomId,
          dateKey,
          categoryId: booking.categoryId,
          lockType: 'booking',
          bookingId: booking.id,
          holdId: null,
          status: booking.status === 'checked_in' ? 'checked_in' : 'confirmed',
        });
      }
      const avail = findAvail(prop, booking.categoryId, dateKey);
      if (avail) {
        avail.sold += 1;
      } else {
        prop.availability.push({
          categoryId: booking.categoryId,
          dateKey,
          physicalRooms: category.physicalRoomCount,
          overbookingBuffer: prop.property.overbookingBuffer ?? 0,
          sold: 1,
          activeHolds: 0,
          rateCentavos: addedQuote.nightlyRates[i]!,
        });
      }
    }

    booking.checkOut = input.newCheckOut;
    booking.nights = allNights.length;
    booking.totalCentavos = assertCentavos(booking.totalCentavos + addedQuote.totalCentavos);
    booking.balanceCentavos = Math.max(0, booking.totalCentavos - booking.paidCentavos);
    booking.paymentStatus =
      booking.paidCentavos >= booking.totalCentavos
        ? 'paid'
        : booking.paidCentavos > 0
          ? 'partially_paid'
          : 'unpaid';
    booking.updatedAt = new Date().toISOString();

    saveDb(db);
    return {
      bookingId: booking.id,
      checkOut: booking.checkOut,
      nights: booking.nights,
      totalCentavos: booking.totalCentavos,
      balanceCentavos: booking.balanceCentavos,
      paymentStatus: booking.paymentStatus,
    };
  },

  async createHold(req: CreateHoldRequest): Promise<CreateHoldResponse> {
    const input = parseInput(CreateHoldSchema, req);
    const db = loadDb();
    const prop = ensureProperty(db, input.propertyId);
    const cached = prop.idempotency[`createHold:${input.idempotencyKey}`];
    if (cached) return cached as CreateHoldResponse;

    const category = prop.categories.find((c) => c.id === input.categoryId);
    if (!category) throw new Error(`Room category '${input.categoryId}' not found.`);
    const nights = nightsOf(input.checkIn, input.checkOut);

    if (input.roomId) {
      const room = prop.rooms.find((r) => r.id === input.roomId);
      if (!room) throw new Error(`Room '${input.roomId}' not found.`);
      if (room.categoryId !== input.categoryId) {
        throw new Error(`Room ${room.roomNumber} belongs to '${room.categoryId}', not '${input.categoryId}'.`);
      }
      if (room.housekeepingStatus === 'out_of_order') {
        throw new Error(`Room ${room.roomNumber} is out of order.`);
      }
      for (const dateKey of nights) {
        if (findSchedule(prop, input.roomId, dateKey)) {
          throw new Error(`Room ${room.roomNumber} is already locked on ${dateKey}.`);
        }
      }
    }

    const rules = prop.rateCalendars.filter((r) => r.categoryId === input.categoryId);
    const quote = quoteStay(category.baseRateCentavos, nights, rules);
    const amountCentavos = quote.totalCentavos;

    for (const dateKey of nights) {
      const avail = findAvail(prop, input.categoryId, dateKey);
      if (avail) {
        if (
          !canSellCategoryNight({
            sold: avail.sold,
            activeHolds: avail.activeHolds,
            physicalRooms: avail.physicalRooms,
            overbookingBuffer: avail.overbookingBuffer,
          })
        ) {
          throw new Error(`Category '${category.name}' has no available inventory on ${dateKey}.`);
        }
      }
    }

    const holdId = randomId('hold');
    const sessionId = randomId('sess');
    const methodHint = input.methodHint ?? 'qrph';
    const ttlMinutes = input.ttlMinutes ?? 60;
    const expiresAtMs = Date.now() + ttlMinutes * 60_000;
    const checkoutUrl = `/dev/paymongo-simulator/${sessionId}?propertyId=${encodeURIComponent(input.propertyId)}`;
    const nowIso = new Date().toISOString();

    for (let i = 0; i < nights.length; i++) {
      const dateKey = nights[i]!;
      const avail = findAvail(prop, input.categoryId, dateKey);
      if (avail) {
        avail.activeHolds += 1;
      } else {
        prop.availability.push({
          categoryId: input.categoryId,
          dateKey,
          physicalRooms: category.physicalRoomCount,
          overbookingBuffer: prop.property.overbookingBuffer ?? 0,
          sold: 0,
          activeHolds: 1,
          rateCentavos: quote.nightlyRates[i]!,
        });
      }
      if (input.roomId) {
        prop.roomSchedules.push({
          roomId: input.roomId,
          dateKey,
          categoryId: input.categoryId,
          lockType: 'hold',
          bookingId: null,
          holdId,
          status: 'held',
        });
      }
    }

    const auth = getSandboxAuthSnapshot();
    prop.holds.push({
      id: holdId,
      propertyId: input.propertyId,
      categoryId: input.categoryId,
      roomId: input.roomId,
      checkIn: input.checkIn,
      checkOut: input.checkOut,
      channel: input.channel,
      guestName: input.guestName,
      guestContact: input.guestContact,
      amountCentavos,
      currency: CURRENCY,
      status: 'active',
      paymentSessionId: sessionId,
      checkoutUrl,
      bookingId: null,
      expiresAt: expiresAtMs,
      createdByUid: auth?.uid ?? 'sandbox_staff',
      createdAt: nowIso,
      updatedAt: nowIso,
    });

    prop.paymentSessions.push({
      id: sessionId,
      propertyId: input.propertyId,
      targetType: 'hold',
      targetId: holdId,
      provider: 'paymongo',
      paymongoSessionId: `cs_dev_${sessionId}`,
      methodHint,
      amountCentavos,
      currency: CURRENCY,
      status: 'pending',
      checkoutUrl,
      idempotencyKey: `hold_${input.idempotencyKey}`,
      paidAt: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    });

    const response: CreateHoldResponse = {
      holdId,
      amountCentavos,
      currency: CURRENCY,
      status: 'active',
      expiresAtMs,
      paymentSessionId: sessionId,
      checkoutUrl,
    };
    prop.idempotency[`createHold:${input.idempotencyKey}`] = response;
    saveDb(db);
    return response;
  },

  async cancelHold(req: CancelHoldRequest): Promise<CancelHoldResponse> {
    const input = parseInput(CancelHoldSchema, req);
    const db = loadDb();
    const prop = ensureProperty(db, input.propertyId);
    const hold = prop.holds.find((h) => h.id === input.holdId);
    if (!hold) throw new Error(`Hold '${input.holdId}' not found.`);
    if (hold.status !== 'active') {
      throw new Error(`Cannot cancel hold with status '${hold.status}'.`);
    }

    const nights = nightsOf(hold.checkIn, hold.checkOut);
    for (const dateKey of nights) {
      const avail = findAvail(prop, hold.categoryId, dateKey);
      if (avail) avail.activeHolds = Math.max(0, avail.activeHolds - 1);
    }
    if (hold.roomId) {
      prop.roomSchedules = prop.roomSchedules.filter(
        (s) => !(s.holdId === hold.id && s.roomId === hold.roomId),
      );
    }
    hold.status = 'cancelled';
    hold.updatedAt = new Date().toISOString();

    if (hold.paymentSessionId) {
      const sess = prop.paymentSessions.find((s) => s.id === hold.paymentSessionId);
      if (sess && sess.status === 'pending') {
        sess.status = 'expired';
        sess.updatedAt = new Date().toISOString();
      }
    }

    saveDb(db);
    return { holdId: hold.id, status: 'cancelled' };
  },

  async expireHoldsNow(req: ExpireHoldsNowRequest): Promise<ExpireHoldsNowResponse> {
    const input = parseInput(ExpireHoldsNowSchema, req);
    const db = loadDb();
    const prop = ensureProperty(db, input.propertyId);
    const now = Date.now();
    let expiredCount = 0;

    for (const hold of prop.holds) {
      const expMs = timestampToMsLocal(hold.expiresAt);
      if (hold.status === 'active' && expMs !== null && expMs <= now) {
        if (expireSingleHoldInProp(prop, hold.id)) {
          expiredCount++;
        }
      }
    }
    if (expiredCount > 0) saveDb(db);
    return { expiredCount };
  },

  async createPaymentSession(
    req: CreatePaymentSessionRequest,
  ): Promise<CreatePaymentSessionResponse> {
    const input = parseInput(CreatePaymentSessionSchema, req);
    const db = loadDb();
    const prop = ensureProperty(db, input.propertyId);
    const cached = prop.idempotency[`createPaymentSession:${input.idempotencyKey}`];
    if (cached) return cached as CreatePaymentSessionResponse;

    let amountCentavos: number;
    if (input.targetType === 'hold') {
      const hold = prop.holds.find((h) => h.id === input.targetId);
      if (!hold) throw new Error('Hold not found.');
      if (hold.status !== 'active') {
        throw new Error(`Cannot pay for hold with status '${hold.status}'.`);
      }
      amountCentavos = assertCentavos(input.amountCentavos ?? hold.amountCentavos);
    } else {
      const booking = prop.bookings.find((b) => b.id === input.targetId);
      if (!booking) throw new Error('Booking not found.');
      if (booking.status === 'cancelled' || booking.status === 'no_show') {
        throw new Error(`Cannot collect payment for booking with status '${booking.status}'.`);
      }
      const fallbackAmt =
        booking.balanceCentavos > 0 ? booking.balanceCentavos : booking.totalCentavos;
      amountCentavos = assertCentavos(input.amountCentavos ?? fallbackAmt);
    }

    if (amountCentavos <= 0) {
      throw new Error('Payment amount must be greater than zero.');
    }

    const sessionId = randomId('sess');
    const paymongoSessionId = `cs_dev_${sessionId}`;
    const checkoutUrl = `/dev/paymongo-simulator/${sessionId}?propertyId=${encodeURIComponent(input.propertyId)}`;
    const nowIso = new Date().toISOString();

    prop.paymentSessions.push({
      id: sessionId,
      propertyId: input.propertyId,
      targetType: input.targetType,
      targetId: input.targetId,
      provider: 'paymongo',
      paymongoSessionId,
      methodHint: input.methodHint,
      amountCentavos,
      currency: CURRENCY,
      status: 'pending',
      checkoutUrl,
      idempotencyKey: input.idempotencyKey,
      paidAt: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    });

    const response: CreatePaymentSessionResponse = {
      sessionId,
      paymongoSessionId,
      checkoutUrl,
      amountCentavos,
      currency: CURRENCY,
      status: 'pending',
    };
    prop.idempotency[`createPaymentSession:${input.idempotencyKey}`] = response;
    saveDb(db);
    return response;
  },

  async getDevPaymentSession(
    req: GetDevPaymentSessionRequest,
  ): Promise<GetDevPaymentSessionResponse> {
    const input = parseInput(GetDevPaymentSessionSchema, req);
    const db = loadDb();
    const { session } = resolveSessionInDb(db, input.sessionId, input.propertyId);
    return {
      sessionId: session.id,
      propertyId: session.propertyId,
      targetType: session.targetType,
      targetId: session.targetId,
      amountCentavos: session.amountCentavos,
      currency: session.currency,
      status: session.status,
      methodHint: session.methodHint,
    };
  },

  async simulatePaymongoWebhook(
    req: SimulateWebhookRequest,
  ): Promise<SimulateWebhookResponse> {
    const input = parseInput(SimulateWebhookInputSchema, req);
    const db = loadDb();
    const { prop, session } = resolveSessionInDb(db, input.sessionId, input.propertyId);
    const eventId = randomId('evt_sim');
    const nowIso = new Date().toISOString();

    if (input.eventType === 'payment.failed') {
      session.status = 'failed';
      session.updatedAt = nowIso;
      saveDb(db);
      return {
        ok: true,
        eventId,
        sessionId: session.id,
        status: 'failed',
        targetType: session.targetType,
        targetId: session.targetId,
      };
    }

    if (session.targetType === 'hold') {
      const hold = prop.holds.find((h) => h.id === session.targetId);
      if (hold && hold.status === 'active') {
        const nights = nightsOf(hold.checkIn, hold.checkOut);
        const bookingId = randomId('bkg');
        const stayToken = generateStayToken();

        for (const dateKey of nights) {
          const avail = findAvail(prop, hold.categoryId, dateKey);
          if (avail) {
            avail.activeHolds = Math.max(0, avail.activeHolds - 1);
            avail.sold += 1;
          }
          if (hold.roomId) {
            const existing = findSchedule(prop, hold.roomId, dateKey);
            if (existing) {
              existing.lockType = 'booking';
              existing.bookingId = bookingId;
              existing.holdId = null;
              existing.status = 'confirmed';
            } else {
              prop.roomSchedules.push({
                roomId: hold.roomId,
                dateKey,
                categoryId: hold.categoryId,
                lockType: 'booking',
                bookingId,
                holdId: null,
                status: 'confirmed',
              });
            }
          }
        }

        const paidCentavos = assertCentavos(session.amountCentavos);
        const totalCentavos = assertCentavos(hold.amountCentavos);
        const balanceCentavos = Math.max(0, totalCentavos - paidCentavos);
        const paymentStatus: PaymentStatus =
          paidCentavos >= totalCentavos
            ? 'paid'
            : paidCentavos > 0
              ? 'partially_paid'
              : 'unpaid';

        prop.bookings.push({
          id: bookingId,
          confirmationCode: generateConfirmationCode(randomBytes(6)),
          propertyId: prop.property.id,
          categoryId: hold.categoryId,
          roomId: hold.roomId,
          checkIn: hold.checkIn,
          checkOut: hold.checkOut,
          nights: nights.length,
          adults: 2,
          children: 0,
          guest: {
            fullName: hold.guestName,
            surnameLower: extractSurnameLower(hold.guestName),
            email: hold.guestContact.includes('@') ? hold.guestContact : '',
            phone: hold.guestContact.includes('@') ? '' : hold.guestContact,
          },
          status: 'confirmed',
          paymentStatus,
          totalCentavos,
          paidCentavos,
          balanceCentavos,
          currency: CURRENCY,
          source: holdChannelToBookingSource(hold.channel),
          stayTokenHash: stayToken,
          createdByUid: hold.createdByUid,
          createdAt: nowIso,
          updatedAt: nowIso,
        });
        prop.stayTokens[stayToken] = bookingId;
        hold.status = 'converted';
        hold.bookingId = bookingId;
        hold.updatedAt = nowIso;
      }
    } else if (session.status !== 'paid') {
      const booking = prop.bookings.find((b) => b.id === session.targetId);
      if (booking && booking.status !== 'cancelled' && booking.status !== 'no_show') {
        const nextPaid = assertCentavos(booking.paidCentavos + session.amountCentavos);
        const nextBalance = Math.max(0, booking.totalCentavos - nextPaid);
        booking.paidCentavos = nextPaid;
        booking.balanceCentavos = nextBalance;
        booking.paymentStatus =
          nextPaid >= booking.totalCentavos
            ? 'paid'
            : nextPaid > 0
              ? 'partially_paid'
              : 'unpaid';
        if (booking.status === 'pending_payment') {
          booking.status = transitionBooking('pending_payment', 'confirm_payment');
        }
        booking.updatedAt = nowIso;
      }
    }

    session.status = 'paid';
    session.paidAt = nowIso;
    session.updatedAt = nowIso;
    saveDb(db);

    return {
      ok: true,
      eventId,
      sessionId: session.id,
      status: 'paid',
      targetType: session.targetType,
      targetId: session.targetId,
    };
  },

  async saveFloorPlan(req: SaveFloorPlanRequest): Promise<SaveFloorPlanResponse> {
    const input = parseInput(SaveFloorPlanSchema, req);
    const seenIds = new Set<string>();
    const seenNums = new Set<string>();
    for (const r of input.rooms) {
      if (seenIds.has(r.roomId)) throw new Error(`Duplicate roomId '${r.roomId}' in floor plan.`);
      if (seenNums.has(r.roomNumber)) throw new Error(`Duplicate roomNumber '${r.roomNumber}' in floor plan.`);
      seenIds.add(r.roomId);
      seenNums.add(r.roomNumber);
    }

    const db = loadDb();
    const prop = ensureProperty(db, input.propertyId);
    const existingFloorRooms = prop.rooms.filter((r) => r.floorId === input.floorId);
    const removedIds = existingFloorRooms
      .map((r) => r.id)
      .filter((id) => !seenIds.has(id));

    for (const removedId of removedIds) {
      const conflict = prop.roomSchedules.find(
        (s) => s.roomId === removedId && s.dateKey >= prop.property.businessDate,
      );
      if (conflict) {
        throw new Error(
          `Cannot remove room '${removedId}' because it has an active schedule on ${conflict.dateKey}.`,
        );
      }
    }

    const nextFloor: FloorDoc = {
      id: input.floorId,
      floorNumber: input.floorNumber,
      name: input.name,
      gridWidth: input.gridWidth,
      gridHeight: input.gridHeight,
      gridSize: input.gridSize,
      rooms: input.rooms,
      elements: input.elements,
    };

    const floorIdx = prop.floors.findIndex((f) => f.id === input.floorId);
    if (floorIdx >= 0) {
      prop.floors[floorIdx] = nextFloor;
    } else {
      prop.floors.push(nextFloor);
    }

    const auth = getSandboxAuthSnapshot();
    const removedSet = new Set(removedIds);
    prop.rooms = prop.rooms.filter((r) => !removedSet.has(r.id));

    for (const box of input.rooms) {
      const existing = prop.rooms.find((r) => r.id === box.roomId);
      if (existing) {
        existing.roomNumber = box.roomNumber;
        existing.floorId = input.floorId;
        existing.floorNumber = input.floorNumber;
        existing.categoryId = box.categoryId;
        existing.placementTags = [...box.placementTags];
      } else {
        prop.rooms.push({
          id: box.roomId,
          roomNumber: box.roomNumber,
          floorId: input.floorId,
          floorNumber: input.floorNumber,
          categoryId: box.categoryId,
          housekeepingStatus: 'ready',
          placementTags: [...box.placementTags],
          assignedHousekeeperUid: null,
          housekeepingUpdatedBy: auth?.uid ?? 'sandbox_admin',
          housekeepingUpdatedAt: new Date().toISOString(),
          notes: '',
        });
      }
    }

    saveDb(db);
    return { floorId: input.floorId, roomCount: input.rooms.length };
  },

  async getPublicStayByToken(req: GetPublicStayRequest): Promise<GetPublicStayResponse> {
    const input = parseInput(GetPublicStaySchema, req);
    const db = loadDb();

    let foundProp: SandboxPropertyRecord | null = null;
    let foundBooking: BookingDoc | null = null;

    const searchProps = input.propertyId
      ? [ensureProperty(db, input.propertyId)]
      : Object.values(db.properties);

    for (const prop of searchProps) {
      const bookingId = prop.stayTokens[input.stayToken];
      const match =
        (bookingId ? prop.bookings.find((b) => b.id === bookingId) : undefined) ??
        prop.bookings.find((b) => b.stayTokenHash === input.stayToken);
      if (match) {
        foundProp = prop;
        foundBooking = match;
        break;
      }
    }

    if (!foundProp || !foundBooking) {
      throw new Error('Stay not found.');
    }

    const category = foundProp.categories.find((c) => c.id === foundBooking.categoryId);
    const payments: PublicStayPaymentEntry[] = foundProp.paymentSessions
      .filter((s) => s.targetType === 'booking' && s.targetId === foundBooking.id)
      .map((s) => ({
        sessionId: s.id,
        methodHint: s.methodHint,
        amountCentavos: s.amountCentavos,
        currency: s.currency,
        status: s.status,
        paidAtMs: timestampToMsLocal(s.paidAt),
        createdAtMs: timestampToMsLocal(s.createdAt),
      }))
      .sort((a, b) => (b.createdAtMs ?? 0) - (a.createdAtMs ?? 0));

    return {
      bookingId: foundBooking.id,
      confirmationCode: foundBooking.confirmationCode,
      propertyId: foundProp.property.id,
      propertyName: foundProp.property.name,
      categoryId: foundBooking.categoryId,
      categoryName: category?.name ?? foundBooking.categoryId,
      checkIn: foundBooking.checkIn,
      checkOut: foundBooking.checkOut,
      nights: foundBooking.nights,
      adults: foundBooking.adults,
      children: foundBooking.children,
      checkInTime: foundProp.property.checkInTime,
      checkOutTime: foundProp.property.checkOutTime,
      placementPreference: foundBooking.placementPreference ?? [],
      guestName: foundBooking.guest.fullName,
      status: foundBooking.status,
      paymentStatus: foundBooking.paymentStatus,
      totalCentavos: foundBooking.totalCentavos,
      paidCentavos: foundBooking.paidCentavos,
      balanceCentavos: foundBooking.balanceCentavos,
      currency: CURRENCY,
      canCancel:
        foundBooking.status === 'pending_payment' || foundBooking.status === 'confirmed',
      payments,
    };
  },

  async createPublicStayPaymentSession(
    req: CreatePublicStayPaymentSessionRequest,
  ): Promise<CreatePublicStayPaymentSessionResponse> {
    const input = parseInput(CreatePublicStayPaymentSessionSchema, req);
    const stay = await sandboxCallables.getPublicStayByToken({
      propertyId: input.propertyId,
      stayToken: input.stayToken,
    });
    if (
      stay.status === 'cancelled' ||
      stay.status === 'no_show' ||
      stay.status === 'checked_out'
    ) {
      throw new Error(`Cannot pay for stay with status '${stay.status}'.`);
    }
    if (stay.balanceCentavos <= 0) {
      throw new Error('Stay balance is already paid in full.');
    }

    const session = await sandboxCallables.createPaymentSession({
      propertyId: stay.propertyId,
      targetType: 'booking',
      targetId: stay.bookingId,
      methodHint: input.methodHint,
      amountCentavos: stay.balanceCentavos,
      idempotencyKey: `public_${input.idempotencyKey}`,
    });

    return {
      sessionId: session.sessionId,
      checkoutUrl: session.checkoutUrl,
      amountCentavos: session.amountCentavos,
      currency: CURRENCY,
    };
  },
};
