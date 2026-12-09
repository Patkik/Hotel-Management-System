import fs from 'node:fs';
import path from 'node:path';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import firebase from 'firebase/compat/app';
import 'firebase/compat/firestore';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';

// Ensure local Firestore Emulator traffic bypasses any sandbox HTTP proxy.
const noProxyEntries = new Set(
  (process.env.NO_PROXY ?? process.env.no_proxy ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean),
);
noProxyEntries.add('127.0.0.1');
noProxyEntries.add('localhost');
const mergedNoProxy = Array.from(noProxyEntries).join(',');
process.env.NO_PROXY = mergedNoProxy;
process.env.no_proxy = mergedNoProxy;

const PROJECT_ID = 'demo-hms';
const PROPERTY_ID = 'prop_demo_manila';
const OTHER_PROPERTY_ID = 'prop_other';

const serverTimestamp = () => firebase.firestore.FieldValue.serverTimestamp();

const WAVE_PUBLIC_DOCS = [
  { col: 'functionSpaces', docId: 'space_salon', newId: 'space_new', patch: { active: false } },
  { col: 'spaTreatments', docId: 'spa_hilot', newId: 'spa_new', patch: { priceCentavos: 1 } },
  {
    col: 'stayRestrictions',
    docId: 'cat_deluxe_2026-12-10',
    newId: 'cat_deluxe_2026-12-11',
    patch: { stopSell: true },
  },
] as const;

const WAVE_ROOM_ACCESS_DOCS = [
  { col: 'workOrders', docId: 'wo_1', newId: 'wo_new', patch: { status: 'closed' } },
  { col: 'lostFound', docId: 'lf_1', newId: 'lf_new', patch: { status: 'claimed' } },
] as const;

const WAVE_OPERATIONAL_DOCS = [
  { col: 'guests', docId: 'gst_juan', newId: 'gst_new', patch: { vipTier: 'platinum' } },
  { col: 'groupBlocks', docId: 'grp_1', newId: 'grp_new', patch: { status: 'released' } },
  { col: 'conciergeTickets', docId: 'ct_1', newId: 'ct_new', patch: { status: 'completed' } },
  {
    col: 'channelConnections',
    docId: 'booking_com',
    newId: 'agoda',
    patch: { enabled: false },
  },
  { col: 'promoCodes', docId: 'HOLIDAY10', newId: 'VIP50', patch: { active: false } },
  {
    col: 'eventBookings',
    docId: 'evt_bkg_1',
    newId: 'evt_bkg_new',
    patch: { status: 'cancelled' },
  },
  {
    col: 'functionSpaceSlots',
    docId: 'space_salon_2026-12-15_evening',
    newId: 'space_salon_2026-12-16_evening',
    patch: { slot: 'full_day' },
  },
  {
    col: 'spaTherapists',
    docId: 'therapist_1',
    newId: 'therapist_new',
    patch: { active: false },
  },
  {
    col: 'spaAppointments',
    docId: 'spa_appt_1',
    newId: 'spa_appt_new',
    patch: { status: 'completed' },
  },
  {
    col: 'spaSlotLocks',
    docId: 'therapist_therapist_1_2026-12-10_1500',
    newId: 'therapist_therapist_1_2026-12-10_1600',
    patch: { startTime: '16:00' },
  },
  { col: 'stockMovements', docId: 'sm_1', newId: 'sm_new', patch: { quantityDelta: 999 } },
  { col: 'shiftHandovers', docId: 'sh_1', newId: 'sh_new', patch: { summary: 'tampered' } },
  { col: 'ecoLogs', docId: '2026-12-10', newId: '2026-12-11', patch: { waterLiters: 0 } },
] as const;

let testEnv: RulesTestEnvironment;

async function seedPropertyData(propertyId: string): Promise<void> {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    const base = `properties/${propertyId}`;
    const batch = db.batch();

    batch.set(db.doc(base), {
      id: propertyId,
      name: propertyId === PROPERTY_ID ? 'Casa Mabini Boutique Hotel' : 'Other Property',
      timezone: 'Asia/Manila',
      currency: 'PHP',
      businessDate: '2026-12-10',
      overbookingBuffer: 0,
      useSubramanianDp: false,
    });

    batch.set(db.doc(`${base}/roomCategories/cat_deluxe`), {
      id: 'cat_deluxe',
      name: 'Deluxe Queen',
      description: 'Quiet queen room',
      maxGuests: 2,
      baseRateCentavos: 350000,
      physicalRoomCount: 6,
      amenities: ['wifi', 'aircon'],
      sortOrder: 1,
    });

    batch.set(db.doc(`${base}/availability/cat_deluxe_2026-12-10`), {
      categoryId: 'cat_deluxe',
      dateKey: '2026-12-10',
      physicalRooms: 6,
      overbookingBuffer: 0,
      sold: 1,
      activeHolds: 0,
      rateCentavos: 350000,
    });

    batch.set(db.doc(`${base}/floors/floor_1`), {
      id: 'floor_1',
      floorNumber: 1,
      name: 'Ground Floor',
      gridWidth: 800,
      gridHeight: 400,
      gridSize: 20,
      rooms: [],
      elements: [],
    });

    batch.set(db.doc(`${base}/rooms/room_101`), {
      id: 'room_101',
      roomNumber: '101',
      floorId: 'floor_1',
      floorNumber: 1,
      categoryId: 'cat_deluxe',
      housekeepingStatus: 'dirty',
      placementTags: ['ground_floor'],
      assignedHousekeeperUid: null,
      housekeepingUpdatedBy: null,
      housekeepingUpdatedAt: null,
      inspectionPending: true,
      inspectedByUid: null,
      inspectedAt: null,
      cleaningCreditMinutes: 30,
      notes: '',
    });

    batch.set(db.doc(`${base}/rooms/room_102`), {
      id: 'room_102',
      roomNumber: '102',
      floorId: 'floor_1',
      floorNumber: 1,
      categoryId: 'cat_deluxe',
      housekeepingStatus: 'out_of_order',
      placementTags: ['ground_floor', 'quiet'],
      assignedHousekeeperUid: null,
      housekeepingUpdatedBy: null,
      housekeepingUpdatedAt: null,
      notes: 'AC maintenance',
    });

    batch.set(db.doc(`${base}/roomSchedules/room_101_2026-12-10`), {
      roomId: 'room_101',
      dateKey: '2026-12-10',
      categoryId: 'cat_deluxe',
      lockType: 'booking',
      bookingId: 'bkg_1',
      holdId: null,
      status: 'confirmed',
    });

    batch.set(db.doc(`${base}/bookings/bkg_1`), {
      id: 'bkg_1',
      confirmationCode: 'ABC123',
      propertyId,
      categoryId: 'cat_deluxe',
      roomId: 'room_101',
      checkIn: '2026-12-10',
      checkOut: '2026-12-11',
      nights: 1,
      status: 'confirmed',
      paymentStatus: 'paid',
      totalCentavos: 350000,
      paidCentavos: 350000,
      balanceCentavos: 0,
      currency: 'PHP',
      guest: {
        fullName: 'Juan Dela Cruz',
        surnameLower: 'dela cruz',
        email: 'juan@example.ph',
        phone: '+639171234567',
      },
    });

    batch.set(db.doc(`${base}/holds/hold_1`), {
      id: 'hold_1',
      propertyId,
      categoryId: 'cat_deluxe',
      roomId: null,
      checkIn: '2026-12-12',
      checkOut: '2026-12-13',
      channel: 'messenger',
      guestName: 'Maria Santos',
      guestContact: '+639181112222',
      amountCentavos: 350000,
      currency: 'PHP',
      status: 'active',
    });

    batch.set(db.doc(`${base}/paymentSessions/ps_1`), {
      id: 'ps_1',
      propertyId,
      targetType: 'booking',
      targetId: 'bkg_1',
      provider: 'paymongo',
      paymongoSessionId: 'cs_test_1',
      methodHint: 'qrph',
      amountCentavos: 350000,
      currency: 'PHP',
      status: 'paid',
    });

    batch.set(db.doc(`${base}/webhookEvents/evt_1`), {
      eventId: 'evt_1',
      type: 'checkout_session.payment.paid',
      sessionId: 'ps_1',
      status: 'processed',
    });

    batch.set(db.doc(`${base}/idempotency/idem_1`), {
      key: 'idem_1',
      uid: 'fd_1',
      operation: 'createBooking',
      result: { bookingId: 'bkg_1' },
    });

    batch.set(db.doc(`${base}/rateCalendars/rc_1`), {
      id: 'rc_1',
      categoryId: 'cat_deluxe',
      name: 'December Peak',
      startDate: '2026-12-01',
      endDate: '2026-12-31',
      rateCentavos: 420000,
      priority: 10,
    });

    batch.set(db.doc(`${base}/auditLogs/log_1`), {
      id: 'log_1',
      actorUid: 'fd_1',
      actorRole: 'front_desk',
      action: 'booking.create',
      targetPath: `${base}/bookings/bkg_1`,
      metadata: {},
    });

    batch.set(db.doc(`${base}/ratePlans/rp_1`), {
      id: 'rp_1',
      name: 'Best Available Rate',
      categoryId: 'cat_deluxe',
      isPublic: true,
      baseRateCentavos: 350000,
      currency: 'PHP',
    });

    batch.set(db.doc(`${base}/transactions/tx_1`), {
      id: 'tx_1',
      propertyId,
      bookingId: 'bkg_1',
      type: 'payment',
      method: 'qrph',
      amountCentavos: 350000,
      currency: 'PHP',
      status: 'posted',
    });

    batch.set(db.doc(`${base}/notificationOutbox/outbox_1`), {
      id: 'outbox_1',
      propertyId,
      channel: 'email',
      recipient: 'juan@example.ph',
      template: 'booking_confirmed',
      status: 'pending',
    });

    batch.set(db.doc(`${base}/auditDays/2026-12-10`), {
      id: '2026-12-10',
      propertyId,
      businessDate: '2026-12-10',
      status: 'locked',
      cutoffTime: '18:00',
      flaggedNoShowBookingIds: [],
      autoMarkedNoShowBookingIds: [],
      unsettledCheckedOutBookingIds: [],
      unsettledCheckedOutTotalCentavos: 0,
      rolloverMaterializedDocs: 90,
      nextBusinessDate: '2026-12-11',
      closedByUid: 'fd_1',
    });

    batch.set(db.doc(`${base}/keyLogs/kl_1`), {
      id: 'kl_1',
      propertyId,
      bookingId: 'bkg_1',
      roomId: 'room_101',
      roomNumber: '101',
      guestName: 'Juan Dela Cruz',
      confirmationCode: 'ABC123',
      action: 'issued',
      keyCount: 2,
      actorUid: 'fd_1',
      businessDate: '2026-12-10',
    });

    batch.set(db.doc(`${base}/fnbMenu/menu_tapsilog`), {
      id: 'menu_tapsilog',
      propertyId,
      name: 'Heritage Beef Tapsilog',
      description: 'Cured beef tapa with garlic rice and fried egg',
      category: 'breakfast',
      priceCentavos: 35000,
      foodCostCentavos: 12000,
      prepMinutes: 12,
      available: true,
      roomServiceEligible: true,
      allergens: ['gluten'],
      sortOrder: 1,
    });

    batch.set(db.doc(`${base}/fnbTables/tbl_1`), {
      id: 'tbl_1',
      propertyId,
      tableNumber: 'C1',
      label: 'Courtyard Table 1',
      zone: 'courtyard',
      seats: 4,
      x: 40,
      y: 40,
      width: 80,
      height: 80,
      status: 'available',
      activeOrderId: null,
    });

    batch.set(db.doc(`${base}/fnbOrders/ord_1`), {
      id: 'ord_1',
      propertyId,
      orderNumber: 'FNB-20261210-001',
      channel: 'room_service',
      tableId: null,
      bookingId: 'bkg_1',
      confirmationCode: 'ABC123',
      roomNumber: '101',
      guestName: 'Juan Dela Cruz',
      items: [
        {
          menuItemId: 'menu_tapsilog',
          name: 'Heritage Beef Tapsilog',
          unitPriceCentavos: 35000,
          quantity: 1,
          lineTotalCentavos: 35000,
        },
      ],
      totalCentavos: 35000,
      currency: 'PHP',
      status: 'queued',
      settlementMode: 'charge_to_room',
      paymentStatus: 'unpaid',
      paymentSessionId: null,
      businessDate: '2026-12-10',
      trayPickupRequested: false,
      trayCollectedAt: null,
      createdByUid: 'fnb_1',
    });

    batch.set(db.doc(`${base}/breakfastRedemptions/bkg_1_2026-12-10`), {
      id: 'bkg_1_2026-12-10',
      propertyId,
      bookingId: 'bkg_1',
      confirmationCode: 'ABC123',
      roomNumber: '101',
      guestName: 'Juan Dela Cruz',
      dateKey: '2026-12-10',
      entitledPax: 2,
      redeemedPax: 1,
      updatedByUid: 'fnb_1',
    });

    // Wave B, C, and D seeded collections
    batch.set(db.doc(`${base}/functionSpaces/space_salon`), {
      id: 'space_salon',
      propertyId,
      name: 'Salon Mabini',
      description: 'Intimate heritage ballroom for weddings and executive meetings',
      areaSqm: 120,
      maxCapacityPax: 80,
      halfDayRateCentavos: 2500000,
      fullDayRateCentavos: 4500000,
      amenities: ['projector', 'pa_system'],
      active: true,
    });

    batch.set(db.doc(`${base}/spaTreatments/spa_hilot`), {
      id: 'spa_hilot',
      propertyId,
      name: 'Traditional Hilot Massage',
      description: '60-minute warm banana leaf massage with virgin coconut oil',
      durationMinutes: 60,
      priceCentavos: 180000,
      treatmentRoomId: 'spa_room_1',
      active: true,
      sortOrder: 1,
    });

    batch.set(db.doc(`${base}/stayRestrictions/cat_deluxe_2026-12-10`), {
      id: 'cat_deluxe_2026-12-10',
      propertyId,
      categoryId: 'cat_deluxe',
      dateKey: '2026-12-10',
      stopSell: false,
      closedToArrival: false,
      closedToDeparture: false,
      minLengthOfStay: 2,
      maxLengthOfStay: 14,
      minFareCentavos: 350000,
    });

    batch.set(db.doc(`${base}/stockItems/stk_towel`), {
      id: 'stk_towel',
      propertyId,
      sku: 'LIN-BTH-01',
      name: 'Bath Towel 600gsm',
      category: 'linen',
      unit: 'pcs',
      currentQty: 48,
      parLevel: 60,
      unitCostCentavos: 45000,
      updatedByUid: 'admin_1',
    });

    batch.set(db.doc(`${base}/workOrders/wo_1`), {
      id: 'wo_1',
      propertyId,
      ticketNumber: 'WO-20261210-001',
      roomId: 'room_102',
      roomNumber: '102',
      locationLabel: 'Room 102',
      title: 'AC condenser leak',
      description: 'Drip tray overflowing onto balcony',
      priority: 'high',
      status: 'open',
      outOfOrderTriggered: true,
      assignedToName: 'Engr. Ramon',
      reportedByUid: 'hk_1',
    });

    batch.set(db.doc(`${base}/lostFound/lf_1`), {
      id: 'lf_1',
      propertyId,
      itemNumber: 'LF-20261210-001',
      roomId: 'room_101',
      roomNumber: '101',
      foundLocation: 'Room 101 bedside drawer',
      description: 'Silver wristwatch',
      status: 'logged',
      claimedByName: null,
      loggedByUid: 'hk_1',
    });

    batch.set(db.doc(`${base}/guests/gst_juan`), {
      id: 'gst_juan',
      propertyId,
      fullName: 'Juan Dela Cruz',
      email: 'juan@example.ph',
      phone: '+639171234567',
      nationality: 'PH',
      vipTier: 'gold',
      blacklisted: false,
      preferences: ['extra_pillow'],
      notes: 'Returning corporate guest',
      stayCount: 4,
      lifetimeSpendCentavos: 1400000,
      lastStayDate: '2026-12-10',
    });

    batch.set(db.doc(`${base}/groupBlocks/grp_1`), {
      id: 'grp_1',
      propertyId,
      groupName: 'Manila Tech Summit',
      companyName: 'Bayan Tech Corp',
      contactName: 'Ana Reyes',
      contactEmail: 'ana@bayantech.ph',
      contactPhone: '+639179998888',
      categoryId: 'cat_deluxe',
      checkIn: '2026-12-15',
      checkOut: '2026-12-17',
      nights: 2,
      cutoffDate: '2026-12-12',
      allottedRooms: 4,
      pickedUpRooms: 1,
      negotiatedRateCentavos: 320000,
      folioRouting: 'master_room_only',
      status: 'active',
      masterFolioTotalCentavos: 640000,
      createdByUid: 'fd_1',
    });

    batch.set(db.doc(`${base}/conciergeTickets/ct_1`), {
      id: 'ct_1',
      propertyId,
      ticketNumber: 'CON-20261210-001',
      kind: 'airport_transfer',
      status: 'open',
      bookingId: 'bkg_1',
      confirmationCode: 'ABC123',
      roomNumber: '101',
      guestName: 'Juan Dela Cruz',
      title: 'NAIA Terminal 3 Pickup',
      details: 'PR102 arrival 14:00',
      flightNumber: 'PR102',
      chargeCentavos: 150000,
      chargedToFolio: false,
      slaMinutes: 30,
      createdByUid: 'fd_1',
    });

    batch.set(db.doc(`${base}/channelConnections/booking_com`), {
      id: 'booking_com',
      propertyId,
      channel: 'booking_com',
      displayName: 'Booking.com',
      commissionBps: 1500,
      enabled: true,
      externalPropertyCode: 'CM-9001',
      updatedByUid: 'admin_1',
    });

    batch.set(db.doc(`${base}/promoCodes/HOLIDAY10`), {
      id: 'HOLIDAY10',
      propertyId,
      code: 'HOLIDAY10',
      description: '10% Holiday Direct Discount',
      discountKind: 'percent_bps',
      discountValue: 1000,
      startDate: '2026-12-01',
      endDate: '2026-12-31',
      minNights: 2,
      maxUses: 100,
      usedCount: 5,
      applicableCategoryIds: ['cat_deluxe'],
      active: true,
      updatedByUid: 'admin_1',
    });

    batch.set(db.doc(`${base}/eventBookings/evt_bkg_1`), {
      id: 'evt_bkg_1',
      propertyId,
      eventNumber: 'EVT-20261215-001',
      spaceId: 'space_salon',
      spaceName: 'Salon Mabini',
      eventName: 'Reyes Anniversary Dinner',
      organizerName: 'Elena Reyes',
      organizerEmail: 'elena@example.ph',
      organizerPhone: '+639175551234',
      dateKey: '2026-12-15',
      slot: 'evening',
      guestCount: 60,
      spaceRentalCentavos: 2500000,
      beoItems: [],
      totalCentavos: 2500000,
      paidCentavos: 1000000,
      balanceCentavos: 1500000,
      currency: 'PHP',
      status: 'confirmed',
      paymentStatus: 'partial',
      paymentSessionId: null,
      createdByUid: 'fd_1',
    });

    batch.set(db.doc(`${base}/functionSpaceSlots/space_salon_2026-12-15_evening`), {
      id: 'space_salon_2026-12-15_evening',
      spaceId: 'space_salon',
      dateKey: '2026-12-15',
      slot: 'evening',
      eventBookingId: 'evt_bkg_1',
    });

    batch.set(db.doc(`${base}/spaTherapists/therapist_1`), {
      id: 'therapist_1',
      propertyId,
      fullName: 'Liza Bautista',
      specialties: ['hilot', 'aromatherapy'],
      active: true,
    });

    batch.set(db.doc(`${base}/spaAppointments/spa_appt_1`), {
      id: 'spa_appt_1',
      propertyId,
      appointmentNumber: 'SPA-20261210-001',
      treatmentId: 'spa_hilot',
      treatmentName: 'Traditional Hilot Massage',
      durationMinutes: 60,
      therapistId: 'therapist_1',
      therapistName: 'Liza Bautista',
      treatmentRoomId: 'spa_room_1',
      dateKey: '2026-12-10',
      startTime: '15:00',
      bookingId: 'bkg_1',
      confirmationCode: 'ABC123',
      roomNumber: '101',
      guestName: 'Juan Dela Cruz',
      priceCentavos: 180000,
      currency: 'PHP',
      settlementMode: 'charge_to_room',
      status: 'confirmed',
      paymentStatus: 'unpaid',
      paymentSessionId: null,
      createdByUid: 'fd_1',
    });

    batch.set(db.doc(`${base}/spaSlotLocks/therapist_therapist_1_2026-12-10_1500`), {
      id: 'therapist_therapist_1_2026-12-10_1500',
      kind: 'therapist',
      resourceId: 'therapist_1',
      dateKey: '2026-12-10',
      startTime: '15:00',
      appointmentId: 'spa_appt_1',
    });

    batch.set(db.doc(`${base}/stockMovements/sm_1`), {
      id: 'sm_1',
      propertyId,
      stockItemId: 'stk_towel',
      itemName: 'Bath Towel 600gsm',
      kind: 'restock',
      quantityDelta: 12,
      resultingQty: 48,
      reason: 'Laundry delivery',
      actorUid: 'fd_1',
    });

    batch.set(db.doc(`${base}/shiftHandovers/sh_1`), {
      id: 'sh_1',
      propertyId,
      businessDate: '2026-12-10',
      shift: 'morning',
      authorUid: 'fd_1',
      authorName: 'Carlo Mendoza',
      summary: 'All VIP arrivals pre-blocked',
      pendingIssues: ['Room 102 AC leak open'],
      vipNotes: 'Juan Dela Cruz late checkout inquiry',
      acknowledgedByUid: null,
    });

    batch.set(db.doc(`${base}/ecoLogs/2026-12-10`), {
      id: '2026-12-10',
      propertyId,
      dateKey: '2026-12-10',
      electricityKwhTenths: 4820,
      waterLiters: 18500,
      foodWasteGrams: 3200,
      linenReuseRoomsCount: 8,
      recordedByUid: 'fd_1',
    });

    batch.set(db.doc(`${base}/departmentExpenses/exp_1`), {
      id: 'exp_1',
      propertyId,
      department: 'undistributed_utilities',
      businessDate: '2026-12-10',
      description: 'Meralco monthly power bill',
      amountCentavos: 8500000,
      currency: 'PHP',
      vendorName: 'Meralco',
      recordedByUid: 'admin_1',
    });

    await batch.commit();
  });
}

async function resetAndSeedFirestore(): Promise<void> {
  await testEnv.clearFirestore();
  await Promise.all([seedPropertyData(PROPERTY_ID), seedPropertyData(OTHER_PROPERTY_ID)]);
}

describe('Firestore Security Rules (Staff-Only Room Visualization Firewall & RBAC)', () => {
  beforeAll(async () => {
    const rules = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
    const hasEnvEmulator = Boolean(
      process.env.FIRESTORE_EMULATOR_HOST || process.env.FIREBASE_EMULATOR_HUB,
    );

    testEnv = await initializeTestEnvironment({
      projectId: PROJECT_ID,
      firestore: hasEnvEmulator ? { rules } : { rules, host: '127.0.0.1', port: 8080 },
    });
  });

  afterAll(async () => {
    await testEnv.cleanup();
  });

  describe('1. Staff-Only Room Visualization Firewall (unauthenticated & guest)', () => {
    beforeAll(resetAndSeedFirestore);
    it('allows unauthenticated users to read roomCategories, availability, ratePlans, and fnbMenu only', async () => {
      const db = testEnv.unauthenticatedContext().firestore();
      const base = `properties/${PROPERTY_ID}`;

      await assertSucceeds(db.doc(`${base}/roomCategories/cat_deluxe`).get());
      await assertSucceeds(db.collection(`${base}/roomCategories`).get());
      await assertSucceeds(db.doc(`${base}/availability/cat_deluxe_2026-12-10`).get());
      await assertSucceeds(db.collection(`${base}/availability`).get());
      await assertSucceeds(db.doc(`${base}/ratePlans/rp_1`).get());
      await assertSucceeds(db.collection(`${base}/ratePlans`).get());
      await assertSucceeds(db.doc(`${base}/fnbMenu/menu_tapsilog`).get());
      await assertSucceeds(db.collection(`${base}/fnbMenu`).get());
    });

    it('allows unauthenticated /book and public dining queries while denying staff, operational, and F&B operational collection queries', async () => {
      const db = testEnv.unauthenticatedContext().firestore();
      const base = `properties/${PROPERTY_ID}`;

      await assertSucceeds(
        db.collection(`${base}/roomCategories`).orderBy('sortOrder').get(),
      );
      await assertSucceeds(
        db.collection(`${base}/fnbMenu`).orderBy('sortOrder').get(),
      );
      await assertSucceeds(
        db
          .collection(`${base}/availability`)
          .where('dateKey', '>=', '2026-12-10')
          .where('dateKey', '<', '2026-12-12')
          .get(),
      );

      await assertFails(db.collection(`${base}/rateCalendars`).get());
      await assertFails(db.collection(`${base}/floors`).get());
      await assertFails(db.collection(`${base}/rooms`).get());
      await assertFails(db.collection(`${base}/roomSchedules`).get());
      await assertFails(db.collection(`${base}/bookings`).get());
      await assertFails(db.collection(`${base}/transactions`).get());
      await assertFails(db.collection(`${base}/notificationOutbox`).get());
      await assertFails(db.collection(`${base}/auditDays`).get());
      await assertFails(db.collection(`${base}/keyLogs`).get());
      await assertFails(db.collection(`${base}/fnbTables`).get());
      await assertFails(db.collection(`${base}/fnbOrders`).get());
      await assertFails(db.collection(`${base}/breakfastRedemptions`).get());
    });

    it('denies unauthenticated reads on staff-only, operational, and F&B operational collections', async () => {
      const db = testEnv.unauthenticatedContext().firestore();
      const base = `properties/${PROPERTY_ID}`;

      const deniedPaths = [
        base,
        `${base}/floors/floor_1`,
        `${base}/rooms/room_101`,
        `${base}/roomSchedules/room_101_2026-12-10`,
        `${base}/bookings/bkg_1`,
        `${base}/holds/hold_1`,
        `${base}/paymentSessions/ps_1`,
        `${base}/webhookEvents/evt_1`,
        `${base}/auditLogs/log_1`,
        `${base}/idempotency/idem_1`,
        `${base}/rateCalendars/rc_1`,
        `${base}/transactions/tx_1`,
        `${base}/notificationOutbox/outbox_1`,
        `${base}/auditDays/2026-12-10`,
        `${base}/keyLogs/kl_1`,
        `${base}/fnbTables/tbl_1`,
        `${base}/fnbOrders/ord_1`,
        `${base}/breakfastRedemptions/bkg_1_2026-12-10`,
      ];

      for (const docPath of deniedPaths) {
        await assertFails(db.doc(docPath).get());
      }
      await assertFails(db.collection(`${base}/rooms`).get());
      await assertFails(db.collection(`${base}/floors`).get());
      await assertFails(db.collection(`${base}/roomSchedules`).get());
      await assertFails(db.collection(`${base}/fnbTables`).get());
      await assertFails(db.collection(`${base}/fnbOrders`).get());
      await assertFails(db.collection(`${base}/breakfastRedemptions`).get());
    });

    it('denies unauthenticated writes on all collections including roomCategories, availability, ratePlans, and fnbMenu', async () => {
      const db = testEnv.unauthenticatedContext().firestore();
      const base = `properties/${PROPERTY_ID}`;

      await assertFails(db.doc(`${base}/roomCategories/cat_new`).set({ id: 'cat_new' }));
      await assertFails(db.doc(`${base}/availability/cat_deluxe_2026-12-10`).update({ sold: 0 }));
      await assertFails(db.doc(`${base}/ratePlans/rp_new`).set({ id: 'rp_new' }));
      await assertFails(db.doc(`${base}/ratePlans/rp_1`).update({ baseRateCentavos: 1 }));
      await assertFails(db.doc(`${base}/fnbMenu/menu_new`).set({ id: 'menu_new' }));
      await assertFails(db.doc(`${base}/fnbMenu/menu_tapsilog`).update({ priceCentavos: 1 }));
      await assertFails(db.doc(`${base}/fnbMenu/menu_tapsilog`).delete());
      await assertFails(db.doc(`${base}/fnbTables/tbl_new`).set({ id: 'tbl_new' }));
      await assertFails(db.doc(`${base}/fnbTables/tbl_1`).update({ status: 'occupied' }));
      await assertFails(db.doc(`${base}/fnbOrders/ord_new`).set({ id: 'ord_new' }));
      await assertFails(db.doc(`${base}/fnbOrders/ord_1`).update({ status: 'served' }));
      await assertFails(
        db.doc(`${base}/breakfastRedemptions/br_new`).set({ id: 'br_new' }),
      );
      await assertFails(
        db.doc(`${base}/breakfastRedemptions/bkg_1_2026-12-10`).update({ redeemedPax: 2 }),
      );
      await assertFails(db.doc(`${base}/rooms/room_101`).update({ housekeepingStatus: 'ready' }));
      await assertFails(db.doc(`${base}/bookings/bkg_new`).set({ id: 'bkg_new' }));
      await assertFails(db.doc(`${base}/holds/hold_new`).set({ id: 'hold_new' }));
      await assertFails(db.doc(`${base}/transactions/tx_new`).set({ id: 'tx_new' }));
      await assertFails(db.doc(`${base}/notificationOutbox/outbox_new`).set({ id: 'outbox_new' }));
      await assertFails(db.doc(`${base}/auditDays/2026-12-11`).set({ id: '2026-12-11' }));
      await assertFails(db.doc(`${base}/auditDays/2026-12-10`).update({ status: 'open' }));
      await assertFails(db.doc(`${base}/keyLogs/kl_new`).set({ id: 'kl_new' }));
      await assertFails(db.doc(`${base}/keyLogs/kl_1`).update({ keyCount: 1 }));
    });

    it('allows role: guest to read roomCategories, availability, ratePlans, and fnbMenu, and denies staff-only/F&B operational reads and all writes', async () => {
      const db = testEnv
        .authenticatedContext('guest_1', { role: 'guest', propertyId: PROPERTY_ID })
        .firestore();
      const base = `properties/${PROPERTY_ID}`;

      await assertSucceeds(db.doc(`${base}/roomCategories/cat_deluxe`).get());
      await assertSucceeds(db.doc(`${base}/availability/cat_deluxe_2026-12-10`).get());
      await assertSucceeds(db.doc(`${base}/ratePlans/rp_1`).get());
      await assertSucceeds(db.collection(`${base}/ratePlans`).get());
      await assertSucceeds(db.doc(`${base}/fnbMenu/menu_tapsilog`).get());
      await assertSucceeds(db.collection(`${base}/fnbMenu`).get());

      const deniedReads = [
        base,
        `${base}/floors/floor_1`,
        `${base}/rooms/room_101`,
        `${base}/roomSchedules/room_101_2026-12-10`,
        `${base}/bookings/bkg_1`,
        `${base}/holds/hold_1`,
        `${base}/paymentSessions/ps_1`,
        `${base}/webhookEvents/evt_1`,
        `${base}/auditLogs/log_1`,
        `${base}/idempotency/idem_1`,
        `${base}/rateCalendars/rc_1`,
        `${base}/transactions/tx_1`,
        `${base}/notificationOutbox/outbox_1`,
        `${base}/auditDays/2026-12-10`,
        `${base}/keyLogs/kl_1`,
        `${base}/fnbTables/tbl_1`,
        `${base}/fnbOrders/ord_1`,
        `${base}/breakfastRedemptions/bkg_1_2026-12-10`,
      ];

      for (const docPath of deniedReads) {
        await assertFails(db.doc(docPath).get());
      }
      await assertFails(db.collection(`${base}/transactions`).get());
      await assertFails(db.collection(`${base}/notificationOutbox`).get());
      await assertFails(db.collection(`${base}/auditDays`).get());
      await assertFails(db.collection(`${base}/keyLogs`).get());
      await assertFails(db.collection(`${base}/fnbTables`).get());
      await assertFails(db.collection(`${base}/fnbOrders`).get());
      await assertFails(db.collection(`${base}/breakfastRedemptions`).get());

      await assertFails(db.doc(`${base}/roomCategories/cat_deluxe`).update({ baseRateCentavos: 1 }));
      await assertFails(db.doc(`${base}/availability/cat_deluxe_2026-12-10`).update({ sold: 0 }));
      await assertFails(db.doc(`${base}/ratePlans/rp_1`).update({ baseRateCentavos: 1 }));
      await assertFails(db.doc(`${base}/ratePlans/rp_new`).set({ id: 'rp_new' }));
      await assertFails(db.doc(`${base}/fnbMenu/menu_tapsilog`).update({ priceCentavos: 1 }));
      await assertFails(db.doc(`${base}/fnbMenu/menu_new`).set({ id: 'menu_new' }));
      await assertFails(db.doc(`${base}/fnbTables/tbl_1`).update({ status: 'occupied' }));
      await assertFails(db.doc(`${base}/fnbTables/tbl_new`).set({ id: 'tbl_new' }));
      await assertFails(db.doc(`${base}/fnbOrders/ord_1`).update({ status: 'served' }));
      await assertFails(db.doc(`${base}/fnbOrders/ord_new`).set({ id: 'ord_new' }));
      await assertFails(
        db.doc(`${base}/breakfastRedemptions/bkg_1_2026-12-10`).update({ redeemedPax: 2 }),
      );
      await assertFails(
        db.doc(`${base}/breakfastRedemptions/br_new`).set({ id: 'br_new' }),
      );
      await assertFails(db.doc(`${base}/rooms/room_101`).update({ housekeepingStatus: 'ready' }));
      await assertFails(db.doc(`${base}/bookings/bkg_1`).delete());
      await assertFails(db.doc(`${base}/transactions/tx_new`).set({ id: 'tx_new' }));
      await assertFails(db.doc(`${base}/notificationOutbox/outbox_new`).set({ id: 'outbox_new' }));
      await assertFails(db.doc(`${base}/auditDays/2026-12-11`).set({ id: '2026-12-11' }));
      await assertFails(db.doc(`${base}/auditDays/2026-12-10`).update({ status: 'open' }));
      await assertFails(db.doc(`${base}/keyLogs/kl_new`).set({ id: 'kl_new' }));
      await assertFails(db.doc(`${base}/keyLogs/kl_1`).update({ keyCount: 1 }));
    });
  });

  describe('2. Housekeeping RBAC & room status update guards', () => {
    beforeEach(resetAndSeedFirestore);
    it('allows housekeeping to read property metadata, public catalogs, floors, rooms, and roomSchedules', async () => {
      const db = testEnv
        .authenticatedContext('hk_1', { role: 'housekeeping', propertyId: PROPERTY_ID })
        .firestore();
      const base = `properties/${PROPERTY_ID}`;

      await assertSucceeds(db.doc(base).get());
      await assertSucceeds(db.doc(`${base}/roomCategories/cat_deluxe`).get());
      await assertSucceeds(db.doc(`${base}/availability/cat_deluxe_2026-12-10`).get());
      await assertSucceeds(db.doc(`${base}/fnbMenu/menu_tapsilog`).get());
      await assertSucceeds(db.doc(`${base}/floors/floor_1`).get());
      await assertSucceeds(db.doc(`${base}/rooms/room_101`).get());
      await assertSucceeds(db.doc(`${base}/roomSchedules/room_101_2026-12-10`).get());
    });

    it('denies housekeeping reads and writes on operational, internal, and F&B operational collections', async () => {
      const db = testEnv
        .authenticatedContext('hk_1', { role: 'housekeeping', propertyId: PROPERTY_ID })
        .firestore();
      const base = `properties/${PROPERTY_ID}`;

      for (const docPath of [
        `${base}/bookings/bkg_1`,
        `${base}/holds/hold_1`,
        `${base}/paymentSessions/ps_1`,
        `${base}/webhookEvents/evt_1`,
        `${base}/auditLogs/log_1`,
        `${base}/idempotency/idem_1`,
        `${base}/rateCalendars/rc_1`,
        `${base}/transactions/tx_1`,
        `${base}/notificationOutbox/outbox_1`,
        `${base}/auditDays/2026-12-10`,
        `${base}/keyLogs/kl_1`,
        `${base}/fnbTables/tbl_1`,
        `${base}/fnbOrders/ord_1`,
        `${base}/breakfastRedemptions/bkg_1_2026-12-10`,
      ]) {
        await assertFails(db.doc(docPath).get());
      }

      await assertFails(db.collection(`${base}/transactions`).get());
      await assertFails(db.collection(`${base}/notificationOutbox`).get());
      await assertFails(db.collection(`${base}/auditDays`).get());
      await assertFails(db.collection(`${base}/keyLogs`).get());
      await assertFails(db.collection(`${base}/fnbTables`).get());
      await assertFails(db.collection(`${base}/fnbOrders`).get());
      await assertFails(db.collection(`${base}/breakfastRedemptions`).get());
      await assertFails(db.doc(`${base}/transactions/tx_1`).update({ status: 'void' }));
      await assertFails(db.doc(`${base}/transactions/tx_new`).set({ id: 'tx_new' }));
      await assertFails(db.doc(`${base}/notificationOutbox/outbox_1`).update({ status: 'sent' }));
      await assertFails(db.doc(`${base}/notificationOutbox/outbox_new`).set({ id: 'outbox_new' }));
      await assertFails(db.doc(`${base}/auditDays/2026-12-10`).update({ status: 'open' }));
      await assertFails(db.doc(`${base}/auditDays/2026-12-11`).set({ id: '2026-12-11' }));
      await assertFails(db.doc(`${base}/keyLogs/kl_1`).update({ keyCount: 1 }));
      await assertFails(db.doc(`${base}/keyLogs/kl_new`).set({ id: 'kl_new' }));
      await assertFails(db.doc(`${base}/fnbMenu/menu_tapsilog`).update({ available: false }));
      await assertFails(db.doc(`${base}/fnbMenu/menu_new`).set({ id: 'menu_new' }));
      await assertFails(db.doc(`${base}/fnbTables/tbl_1`).update({ status: 'occupied' }));
      await assertFails(db.doc(`${base}/fnbTables/tbl_new`).set({ id: 'tbl_new' }));
      await assertFails(db.doc(`${base}/fnbOrders/ord_1`).update({ status: 'served' }));
      await assertFails(db.doc(`${base}/fnbOrders/ord_new`).set({ id: 'ord_new' }));
      await assertFails(
        db.doc(`${base}/breakfastRedemptions/bkg_1_2026-12-10`).update({ redeemedPax: 2 }),
      );
      await assertFails(
        db.doc(`${base}/breakfastRedemptions/br_new`).set({ id: 'br_new' }),
      );
    });

    it('allows housekeeping to transition non-OOO rooms across dirty, cleaning, ready with uid and request.time', async () => {
      const db = testEnv
        .authenticatedContext('hk_1', { role: 'housekeeping', propertyId: PROPERTY_ID })
        .firestore();
      const roomRef = db.doc(`properties/${PROPERTY_ID}/rooms/room_101`);

      await assertSucceeds(
        roomRef.update({
          housekeepingStatus: 'cleaning',
          housekeepingUpdatedBy: 'hk_1',
          housekeepingUpdatedAt: serverTimestamp(),
        }),
      );

      await assertSucceeds(
        roomRef.update({
          housekeepingStatus: 'ready',
          housekeepingUpdatedBy: 'hk_1',
          housekeepingUpdatedAt: serverTimestamp(),
        }),
      );

      await assertSucceeds(
        roomRef.update({
          housekeepingStatus: 'dirty',
          housekeepingUpdatedBy: 'hk_1',
          housekeepingUpdatedAt: serverTimestamp(),
        }),
      );
    });

    it('denies housekeeping updating out_of_order rooms, setting out_of_order, spoofing uid/time, or mutating structural fields', async () => {
      const db = testEnv
        .authenticatedContext('hk_1', { role: 'housekeeping', propertyId: PROPERTY_ID })
        .firestore();
      const roomRef = db.doc(`properties/${PROPERTY_ID}/rooms/room_101`);
      const oooRoomRef = db.doc(`properties/${PROPERTY_ID}/rooms/room_102`);

      // Cannot update a room currently out_of_order
      await assertFails(
        oooRoomRef.update({
          housekeepingStatus: 'ready',
          housekeepingUpdatedBy: 'hk_1',
          housekeepingUpdatedAt: serverTimestamp(),
        }),
      );

      // Cannot transition a room into out_of_order
      await assertFails(
        roomRef.update({
          housekeepingStatus: 'out_of_order',
          housekeepingUpdatedBy: 'hk_1',
          housekeepingUpdatedAt: serverTimestamp(),
        }),
      );

      // Cannot spoof housekeepingUpdatedBy
      await assertFails(
        roomRef.update({
          housekeepingStatus: 'cleaning',
          housekeepingUpdatedBy: 'hk_other',
          housekeepingUpdatedAt: serverTimestamp(),
        }),
      );

      // Cannot pass client timestamp instead of request.time
      await assertFails(
        roomRef.update({
          housekeepingStatus: 'cleaning',
          housekeepingUpdatedBy: 'hk_1',
          housekeepingUpdatedAt: new Date('2026-12-10T00:00:00Z'),
        }),
      );

      // Cannot modify structural or front-desk fields
      await assertFails(
        roomRef.update({
          housekeepingStatus: 'cleaning',
          housekeepingUpdatedBy: 'hk_1',
          housekeepingUpdatedAt: serverTimestamp(),
          roomNumber: '999',
        }),
      );
      await assertFails(
        roomRef.update({
          housekeepingStatus: 'cleaning',
          housekeepingUpdatedBy: 'hk_1',
          housekeepingUpdatedAt: serverTimestamp(),
          categoryId: 'cat_suite',
        }),
      );
      await assertFails(
        roomRef.update({
          housekeepingStatus: 'cleaning',
          housekeepingUpdatedBy: 'hk_1',
          housekeepingUpdatedAt: serverTimestamp(),
          notes: 'Tried to edit notes',
        }),
      );
      await assertFails(
        roomRef.update({
          housekeepingStatus: 'cleaning',
          housekeepingUpdatedBy: 'hk_1',
          housekeepingUpdatedAt: serverTimestamp(),
          assignedHousekeeperUid: 'hk_1',
        }),
      );

      // Cannot self-approve QA inspection fields or mutate cleaning credit minutes
      await assertFails(
        roomRef.update({
          housekeepingStatus: 'ready',
          housekeepingUpdatedBy: 'hk_1',
          housekeepingUpdatedAt: serverTimestamp(),
          inspectionPending: false,
        }),
      );
      await assertFails(
        roomRef.update({
          inspectionPending: false,
          inspectedByUid: 'hk_1',
          inspectedAt: serverTimestamp(),
        }),
      );
      await assertFails(
        roomRef.update({
          cleaningCreditMinutes: 90,
        }),
      );

      // Cannot create or delete rooms
      await assertFails(
        db.doc(`properties/${PROPERTY_ID}/rooms/room_999`).set({ id: 'room_999' }),
      );
      await assertFails(roomRef.delete());
    });
  });

  describe('3. Front Desk, Admin, and Owner operational boundaries', () => {
    beforeEach(resetAndSeedFirestore);
    it('allows front_desk to read operational collections and update non-OOO room housekeeping fields, notes, and assignedHousekeeperUid', async () => {
      const db = testEnv
        .authenticatedContext('fd_1', { role: 'front_desk', propertyId: PROPERTY_ID })
        .firestore();
      const base = `properties/${PROPERTY_ID}`;

      for (const docPath of [
        base,
        `${base}/roomCategories/cat_deluxe`,
        `${base}/availability/cat_deluxe_2026-12-10`,
        `${base}/ratePlans/rp_1`,
        `${base}/fnbMenu/menu_tapsilog`,
        `${base}/fnbTables/tbl_1`,
        `${base}/fnbOrders/ord_1`,
        `${base}/breakfastRedemptions/bkg_1_2026-12-10`,
        `${base}/floors/floor_1`,
        `${base}/rooms/room_101`,
        `${base}/roomSchedules/room_101_2026-12-10`,
        `${base}/bookings/bkg_1`,
        `${base}/holds/hold_1`,
        `${base}/paymentSessions/ps_1`,
        `${base}/rateCalendars/rc_1`,
        `${base}/auditLogs/log_1`,
        `${base}/transactions/tx_1`,
        `${base}/auditDays/2026-12-10`,
        `${base}/keyLogs/kl_1`,
      ]) {
        await assertSucceeds(db.doc(docPath).get());
      }
      await assertSucceeds(db.collection(`${base}/transactions`).get());
      await assertSucceeds(db.collection(`${base}/auditDays`).get());
      await assertSucceeds(db.collection(`${base}/keyLogs`).get());
      await assertSucceeds(db.collection(`${base}/fnbTables`).get());
      await assertSucceeds(db.collection(`${base}/fnbOrders`).get());
      await assertSucceeds(db.collection(`${base}/breakfastRedemptions`).get());

      // front_desk denied internal webhook/idempotency/outbox collections
      await assertFails(db.doc(`${base}/webhookEvents/evt_1`).get());
      await assertFails(db.doc(`${base}/idempotency/idem_1`).get());
      await assertFails(db.doc(`${base}/notificationOutbox/outbox_1`).get());
      await assertFails(db.collection(`${base}/notificationOutbox`).get());
      await assertFails(db.doc(`${base}/notificationOutbox/outbox_new`).set({ id: 'outbox_new' }));

      // front_desk can update non-OOO room housekeeping status, assignedHousekeeperUid, and notes
      await assertSucceeds(
        db.doc(`${base}/rooms/room_101`).update({
          housekeepingStatus: 'cleaning',
          housekeepingUpdatedBy: 'fd_1',
          housekeepingUpdatedAt: serverTimestamp(),
          assignedHousekeeperUid: 'hk_1',
          notes: 'Plumbing check',
        }),
      );
      await assertSucceeds(
        db.doc(`${base}/rooms/room_101`).update({
          housekeepingStatus: 'ready',
          housekeepingUpdatedBy: 'fd_1',
          housekeepingUpdatedAt: serverTimestamp(),
        }),
      );

      // front_desk can update assignedHousekeeperUid and notes even on an out_of_order room
      await assertSucceeds(
        db.doc(`${base}/rooms/room_102`).update({
          assignedHousekeeperUid: 'hk_1',
          notes: 'Waiting for AC technician',
        }),
      );

      // front_desk cannot set or clear out_of_order directly via client SDK (must use Cloud Functions)
      await assertFails(
        db.doc(`${base}/rooms/room_101`).update({
          housekeepingStatus: 'out_of_order',
          housekeepingUpdatedBy: 'fd_1',
          housekeepingUpdatedAt: serverTimestamp(),
        }),
      );
      await assertFails(
        db.doc(`${base}/rooms/room_102`).update({
          housekeepingStatus: 'dirty',
          housekeepingUpdatedBy: 'fd_1',
          housekeepingUpdatedAt: serverTimestamp(),
        }),
      );
    });

    it('denies front_desk, admin, and owner from transitioning rooms to/from out_of_order directly via client SDK', async () => {
      const targetStatuses = {
        front_desk: 'cleaning',
        admin: 'ready',
        owner: 'dirty',
      } as const;

      for (const role of ['front_desk', 'admin', 'owner'] as const) {
        const db = testEnv
          .authenticatedContext(`${role}_1`, { role, propertyId: PROPERTY_ID })
          .firestore();
        const base = `properties/${PROPERTY_ID}`;

        // Cannot set out_of_order directly via client updateDoc
        await assertFails(
          db.doc(`${base}/rooms/room_101`).update({
            housekeepingStatus: 'out_of_order',
            housekeepingUpdatedBy: `${role}_1`,
            housekeepingUpdatedAt: serverTimestamp(),
          }),
        );

        // Cannot transition out_of_order room back to dirty/cleaning/ready via client updateDoc
        for (const nextStatus of ['dirty', 'cleaning', 'ready'] as const) {
          await assertFails(
            db.doc(`${base}/rooms/room_102`).update({
              housekeepingStatus: nextStatus,
              housekeepingUpdatedBy: `${role}_1`,
              housekeepingUpdatedAt: serverTimestamp(),
            }),
          );
        }

        // Can still update notes and assignedHousekeeperUid on OOO rooms and non-OOO statuses
        await assertSucceeds(
          db.doc(`${base}/rooms/room_102`).update({
            assignedHousekeeperUid: 'hk_1',
            notes: `Updated by ${role}`,
          }),
        );
        await assertSucceeds(
          db.doc(`${base}/rooms/room_101`).update({
            housekeepingStatus: targetStatuses[role],
            housekeepingUpdatedBy: `${role}_1`,
            housekeepingUpdatedAt: serverTimestamp(),
            assignedHousekeeperUid: null,
            notes: `Checked by ${role}`,
          }),
        );
      }
    });

    it('denies front_desk, admin, and owner from modifying immutable room fields or writing server-owned collections', async () => {
      for (const role of ['front_desk', 'admin', 'owner'] as const) {
        const db = testEnv
          .authenticatedContext(`${role}_1`, { role, propertyId: PROPERTY_ID })
          .firestore();
        const base = `properties/${PROPERTY_ID}`;

        // Immutable room fields and server-managed QA inspection fields rejected
        for (const badPatch of [
          { roomNumber: '999' },
          { floorId: 'floor_2' },
          { floorNumber: 2 },
          { categoryId: 'cat_suite' },
          { id: 'hacked' },
          { placementTags: ['quiet'] },
          { inspectionPending: false },
          { inspectedByUid: `${role}_1` },
          { inspectedAt: serverTimestamp() },
          { cleaningCreditMinutes: 60 },
        ]) {
          await assertFails(db.doc(`${base}/rooms/room_101`).update(badPatch));
        }

        // Direct client writes to server-managed collections rejected
        await assertFails(db.doc(`${base}/bookings/bkg_1`).update({ status: 'checked_in' }));
        await assertFails(db.doc(`${base}/bookings/bkg_new`).set({ id: 'bkg_new' }));
        await assertFails(db.doc(`${base}/holds/hold_1`).update({ status: 'converted' }));
        await assertFails(db.doc(`${base}/availability/cat_deluxe_2026-12-10`).update({ sold: 0 }));
        await assertFails(
          db.doc(`${base}/roomSchedules/room_101_2026-12-10`).delete(),
        );
        await assertFails(db.doc(`${base}/paymentSessions/ps_1`).update({ status: 'paid' }));
        await assertFails(db.doc(`${base}/webhookEvents/evt_new`).set({ eventId: 'evt_new' }));
        await assertFails(db.doc(`${base}/idempotency/idem_new`).set({ key: 'idem_new' }));
        await assertFails(db.doc(`${base}/auditLogs/log_new`).set({ id: 'log_new' }));
        await assertFails(db.doc(`${base}/floors/floor_1`).update({ name: 'Renamed' }));
        await assertFails(db.doc(`${base}/rateCalendars/rc_1`).update({ rateCentavos: 100 }));
        await assertFails(db.doc(`${base}/roomCategories/cat_deluxe`).update({ baseRateCentavos: 100 }));
        await assertFails(db.doc(`${base}/ratePlans/rp_1`).update({ baseRateCentavos: 100 }));
        await assertFails(db.doc(`${base}/ratePlans/rp_new`).set({ id: 'rp_new' }));
        await assertFails(db.doc(`${base}/transactions/tx_1`).update({ status: 'void' }));
        await assertFails(db.doc(`${base}/transactions/tx_new`).set({ id: 'tx_new' }));
        await assertFails(db.doc(`${base}/notificationOutbox/outbox_1`).update({ status: 'sent' }));
        await assertFails(db.doc(`${base}/notificationOutbox/outbox_new`).set({ id: 'outbox_new' }));
        await assertFails(db.doc(`${base}/auditDays/2026-12-10`).update({ status: 'open' }));
        await assertFails(db.doc(`${base}/auditDays/2026-12-11`).set({ id: '2026-12-11' }));
        await assertFails(db.doc(`${base}/auditDays/2026-12-10`).delete());
        await assertFails(db.doc(`${base}/keyLogs/kl_1`).update({ keyCount: 1 }));
        await assertFails(db.doc(`${base}/keyLogs/kl_new`).set({ id: 'kl_new' }));
        await assertFails(db.doc(`${base}/keyLogs/kl_1`).delete());
        await assertFails(db.doc(`${base}/fnbMenu/menu_tapsilog`).update({ priceCentavos: 1 }));
        await assertFails(db.doc(`${base}/fnbMenu/menu_new`).set({ id: 'menu_new' }));
        await assertFails(db.doc(`${base}/fnbMenu/menu_tapsilog`).delete());
        await assertFails(db.doc(`${base}/fnbTables/tbl_1`).update({ status: 'occupied' }));
        await assertFails(db.doc(`${base}/fnbTables/tbl_new`).set({ id: 'tbl_new' }));
        await assertFails(db.doc(`${base}/fnbTables/tbl_1`).delete());
        await assertFails(db.doc(`${base}/fnbOrders/ord_1`).update({ status: 'served' }));
        await assertFails(db.doc(`${base}/fnbOrders/ord_new`).set({ id: 'ord_new' }));
        await assertFails(db.doc(`${base}/fnbOrders/ord_1`).delete());
        await assertFails(
          db.doc(`${base}/breakfastRedemptions/bkg_1_2026-12-10`).update({ redeemedPax: 2 }),
        );
        await assertFails(
          db.doc(`${base}/breakfastRedemptions/br_new`).set({ id: 'br_new' }),
        );
        await assertFails(
          db.doc(`${base}/breakfastRedemptions/bkg_1_2026-12-10`).delete(),
        );
        await assertFails(db.doc(base).update({ overbookingBuffer: 10 }));
      }
    });

    it('allows admin and owner to read all operational and internal audit collections for their property', async () => {
      for (const role of ['admin', 'owner'] as const) {
        const db = testEnv
          .authenticatedContext(`${role}_1`, { role, propertyId: PROPERTY_ID })
          .firestore();
        const base = `properties/${PROPERTY_ID}`;

        for (const docPath of [
          base,
          `${base}/ratePlans/rp_1`,
          `${base}/fnbMenu/menu_tapsilog`,
          `${base}/fnbTables/tbl_1`,
          `${base}/fnbOrders/ord_1`,
          `${base}/breakfastRedemptions/bkg_1_2026-12-10`,
          `${base}/floors/floor_1`,
          `${base}/rooms/room_101`,
          `${base}/roomSchedules/room_101_2026-12-10`,
          `${base}/bookings/bkg_1`,
          `${base}/holds/hold_1`,
          `${base}/paymentSessions/ps_1`,
          `${base}/webhookEvents/evt_1`,
          `${base}/idempotency/idem_1`,
          `${base}/rateCalendars/rc_1`,
          `${base}/auditLogs/log_1`,
          `${base}/transactions/tx_1`,
          `${base}/notificationOutbox/outbox_1`,
          `${base}/auditDays/2026-12-10`,
          `${base}/keyLogs/kl_1`,
        ]) {
          await assertSucceeds(db.doc(docPath).get());
        }
        await assertSucceeds(db.collection(`${base}/transactions`).get());
        await assertSucceeds(db.collection(`${base}/notificationOutbox`).get());
        await assertSucceeds(db.collection(`${base}/auditDays`).get());
        await assertSucceeds(db.collection(`${base}/keyLogs`).get());
        await assertSucceeds(db.collection(`${base}/fnbTables`).get());
        await assertSucceeds(db.collection(`${base}/fnbOrders`).get());
        await assertSucceeds(db.collection(`${base}/breakfastRedemptions`).get());
      }
    });
  });

  describe('4. Food & Beverage (fnb) RBAC & least-privilege firewall', () => {
    beforeEach(resetAndSeedFirestore);

    it('allows fnb to read property metadata, public catalogs, and F&B operational collections for its assigned property', async () => {
      const db = testEnv
        .authenticatedContext('fnb_1', { role: 'fnb', propertyId: PROPERTY_ID })
        .firestore();
      const base = `properties/${PROPERTY_ID}`;

      for (const docPath of [
        base,
        `${base}/roomCategories/cat_deluxe`,
        `${base}/availability/cat_deluxe_2026-12-10`,
        `${base}/ratePlans/rp_1`,
        `${base}/fnbMenu/menu_tapsilog`,
        `${base}/fnbTables/tbl_1`,
        `${base}/fnbOrders/ord_1`,
        `${base}/breakfastRedemptions/bkg_1_2026-12-10`,
      ]) {
        await assertSucceeds(db.doc(docPath).get());
      }

      await assertSucceeds(db.collection(`${base}/fnbMenu`).orderBy('sortOrder').get());
      await assertSucceeds(db.collection(`${base}/fnbTables`).get());
      await assertSucceeds(
        db.collection(`${base}/fnbOrders`).where('businessDate', '==', '2026-12-10').get(),
      );
      await assertSucceeds(
        db
          .collection(`${base}/breakfastRedemptions`)
          .where('dateKey', '==', '2026-12-10')
          .get(),
      );
    });

    it('denies fnb reads on physical room maps/schedules and front-desk/internal operational collections', async () => {
      const db = testEnv
        .authenticatedContext('fnb_1', { role: 'fnb', propertyId: PROPERTY_ID })
        .firestore();
      const base = `properties/${PROPERTY_ID}`;

      for (const docPath of [
        `${base}/floors/floor_1`,
        `${base}/rooms/room_101`,
        `${base}/roomSchedules/room_101_2026-12-10`,
        `${base}/bookings/bkg_1`,
        `${base}/holds/hold_1`,
        `${base}/paymentSessions/ps_1`,
        `${base}/rateCalendars/rc_1`,
        `${base}/auditLogs/log_1`,
        `${base}/transactions/tx_1`,
        `${base}/auditDays/2026-12-10`,
        `${base}/keyLogs/kl_1`,
        `${base}/webhookEvents/evt_1`,
        `${base}/idempotency/idem_1`,
        `${base}/notificationOutbox/outbox_1`,
      ]) {
        await assertFails(db.doc(docPath).get());
      }

      for (const colName of [
        'floors',
        'rooms',
        'roomSchedules',
        'bookings',
        'holds',
        'paymentSessions',
        'rateCalendars',
        'auditLogs',
        'transactions',
        'auditDays',
        'keyLogs',
        'webhookEvents',
        'idempotency',
        'notificationOutbox',
      ]) {
        await assertFails(db.collection(`${base}/${colName}`).get());
      }
    });

    it('denies fnb all client writes across F&B collections, rooms, and server-managed collections', async () => {
      const db = testEnv
        .authenticatedContext('fnb_1', { role: 'fnb', propertyId: PROPERTY_ID })
        .firestore();
      const base = `properties/${PROPERTY_ID}`;

      await assertFails(db.doc(base).update({ businessDate: '2026-12-11' }));
      await assertFails(db.doc(`${base}/fnbMenu/menu_tapsilog`).update({ available: false }));
      await assertFails(db.doc(`${base}/fnbMenu/menu_new`).set({ id: 'menu_new' }));
      await assertFails(db.doc(`${base}/fnbMenu/menu_tapsilog`).delete());
      await assertFails(db.doc(`${base}/fnbTables/tbl_1`).update({ status: 'occupied' }));
      await assertFails(db.doc(`${base}/fnbTables/tbl_new`).set({ id: 'tbl_new' }));
      await assertFails(db.doc(`${base}/fnbTables/tbl_1`).delete());
      await assertFails(db.doc(`${base}/fnbOrders/ord_1`).update({ status: 'preparing' }));
      await assertFails(db.doc(`${base}/fnbOrders/ord_new`).set({ id: 'ord_new' }));
      await assertFails(db.doc(`${base}/fnbOrders/ord_1`).delete());
      await assertFails(
        db.doc(`${base}/breakfastRedemptions/bkg_1_2026-12-10`).update({ redeemedPax: 2 }),
      );
      await assertFails(
        db.doc(`${base}/breakfastRedemptions/br_new`).set({ id: 'br_new' }),
      );
      await assertFails(
        db.doc(`${base}/breakfastRedemptions/bkg_1_2026-12-10`).delete(),
      );
      await assertFails(
        db.doc(`${base}/rooms/room_101`).update({
          housekeepingStatus: 'cleaning',
          housekeepingUpdatedBy: 'fnb_1',
          housekeepingUpdatedAt: serverTimestamp(),
        }),
      );
      await assertFails(db.doc(`${base}/bookings/bkg_1`).update({ status: 'checked_in' }));
      await assertFails(db.doc(`${base}/transactions/tx_new`).set({ id: 'tx_new' }));
    });
  });

  describe('5. Cross-property & wildcard propertyId isolation', () => {
    beforeEach(resetAndSeedFirestore);
    it('denies staff assigned to prop_other from reading or writing prop_demo_manila', async () => {
      for (const role of ['owner', 'admin', 'front_desk', 'housekeeping', 'fnb'] as const) {
        const db = testEnv
          .authenticatedContext(`${role}_other`, { role, propertyId: OTHER_PROPERTY_ID })
          .firestore();
        const base = `properties/${PROPERTY_ID}`;

        await assertFails(db.doc(base).get());
        await assertFails(db.doc(`${base}/floors/floor_1`).get());
        await assertFails(db.doc(`${base}/rooms/room_101`).get());
        await assertFails(db.doc(`${base}/roomSchedules/room_101_2026-12-10`).get());
        await assertFails(db.doc(`${base}/bookings/bkg_1`).get());
        await assertFails(db.doc(`${base}/holds/hold_1`).get());
        await assertFails(db.doc(`${base}/paymentSessions/ps_1`).get());
        await assertFails(db.doc(`${base}/auditLogs/log_1`).get());
        await assertFails(db.doc(`${base}/transactions/tx_1`).get());
        await assertFails(db.doc(`${base}/notificationOutbox/outbox_1`).get());
        await assertFails(db.doc(`${base}/auditDays/2026-12-10`).get());
        await assertFails(db.doc(`${base}/keyLogs/kl_1`).get());
        await assertFails(db.doc(`${base}/fnbTables/tbl_1`).get());
        await assertFails(db.doc(`${base}/fnbOrders/ord_1`).get());
        await assertFails(db.doc(`${base}/breakfastRedemptions/bkg_1_2026-12-10`).get());
        await assertFails(
          db.doc(`${base}/rooms/room_101`).update({
            housekeepingStatus: 'cleaning',
            housekeepingUpdatedBy: `${role}_other`,
            housekeepingUpdatedAt: serverTimestamp(),
          }),
        );
      }
    });

    it('allows propertyId: * wildcard access for owner and admin across properties', async () => {
      for (const role of ['owner', 'admin'] as const) {
        const db = testEnv
          .authenticatedContext(`${role}_wild`, { role, propertyId: '*' })
          .firestore();

        for (const propId of [PROPERTY_ID, OTHER_PROPERTY_ID]) {
          await assertSucceeds(db.doc(`properties/${propId}`).get());
          await assertSucceeds(db.doc(`properties/${propId}/rooms/room_101`).get());
          await assertSucceeds(db.doc(`properties/${propId}/bookings/bkg_1`).get());
          await assertSucceeds(db.doc(`properties/${propId}/transactions/tx_1`).get());
          await assertSucceeds(db.doc(`properties/${propId}/notificationOutbox/outbox_1`).get());
          await assertSucceeds(db.doc(`properties/${propId}/auditDays/2026-12-10`).get());
          await assertSucceeds(db.doc(`properties/${propId}/keyLogs/kl_1`).get());
          await assertSucceeds(db.doc(`properties/${propId}/fnbTables/tbl_1`).get());
          await assertSucceeds(db.doc(`properties/${propId}/fnbOrders/ord_1`).get());
          await assertSucceeds(
            db.doc(`properties/${propId}/breakfastRedemptions/bkg_1_2026-12-10`).get(),
          );
          await assertSucceeds(
            db.doc(`properties/${propId}/rooms/room_101`).update({
              housekeepingStatus: 'ready',
              housekeepingUpdatedBy: `${role}_wild`,
              housekeepingUpdatedAt: serverTimestamp(),
            }),
          );
        }

        // Literal '*' path segments remain denied even for wildcard owner/admin
        await assertFails(db.doc('properties/*/fnbTables/tbl_1').get());
        await assertFails(db.doc('properties/*/fnbOrders/ord_1').get());
        await assertFails(db.doc('properties/*/breakfastRedemptions/bkg_1_2026-12-10').get());
      }
    });

    it('explicitly denies propertyId: * wildcard access for front_desk, housekeeping, and fnb', async () => {
      for (const role of ['front_desk', 'housekeeping', 'fnb'] as const) {
        const db = testEnv
          .authenticatedContext(`${role}_wild`, { role, propertyId: '*' })
          .firestore();
        const base = `properties/${PROPERTY_ID}`;

        await assertFails(db.doc(base).get());
        await assertFails(db.doc(`${base}/floors/floor_1`).get());
        await assertFails(db.doc(`${base}/rooms/room_101`).get());
        await assertFails(db.doc(`${base}/roomSchedules/room_101_2026-12-10`).get());
        await assertFails(db.doc(`${base}/bookings/bkg_1`).get());
        await assertFails(db.doc(`${base}/holds/hold_1`).get());
        await assertFails(db.doc(`${base}/paymentSessions/ps_1`).get());
        await assertFails(db.doc(`${base}/auditLogs/log_1`).get());
        await assertFails(db.doc(`${base}/transactions/tx_1`).get());
        await assertFails(db.doc(`${base}/notificationOutbox/outbox_1`).get());
        await assertFails(db.doc(`${base}/auditDays/2026-12-10`).get());
        await assertFails(db.doc(`${base}/keyLogs/kl_1`).get());
        await assertFails(db.doc(`${base}/fnbTables/tbl_1`).get());
        await assertFails(db.doc(`${base}/fnbOrders/ord_1`).get());
        await assertFails(db.doc(`${base}/breakfastRedemptions/bkg_1_2026-12-10`).get());
        await assertFails(
          db.doc(`${base}/rooms/room_101`).update({
            housekeepingStatus: 'cleaning',
            housekeepingUpdatedBy: `${role}_wild`,
            housekeepingUpdatedAt: serverTimestamp(),
          }),
        );
        // Literal '*' document path cannot bypass propertyId != '*' guard
        await assertFails(db.doc('properties/*/rooms/room_101').get());
        await assertFails(db.doc('properties/*/auditDays/2026-12-10').get());
        await assertFails(db.doc('properties/*/keyLogs/kl_1').get());
        await assertFails(db.doc('properties/*/fnbTables/tbl_1').get());
        await assertFails(db.doc('properties/*/fnbOrders/ord_1').get());
        await assertFails(db.doc('properties/*/breakfastRedemptions/bkg_1_2026-12-10').get());
      }
    });
  });

  describe('6. Default deny catch-all', () => {
    beforeAll(resetAndSeedFirestore);
    it('denies reads and writes to unmatched collections even for wildcard owner', async () => {
      const db = testEnv
        .authenticatedContext('owner_wild', { role: 'owner', propertyId: '*' })
        .firestore();

      await assertFails(db.doc('internalSecrets/key_1').get());
      await assertFails(db.doc('internalSecrets/key_1').set({ secret: 'nope' }));
      await assertFails(db.doc(`properties/${PROPERTY_ID}/unknownSub/doc_1`).get());
      await assertFails(db.doc(`properties/${PROPERTY_ID}/unknownSub/doc_1`).set({ x: 1 }));
      await assertFails(
        db.doc(`properties/${PROPERTY_ID}/fnbOrders/ord_1/internalMeta/doc_1`).get(),
      );
      await assertFails(
        db.doc(`properties/${PROPERTY_ID}/fnbOrders/ord_1/internalMeta/doc_1`).set({ x: 1 }),
      );
      await assertFails(
        db.doc(`properties/${PROPERTY_ID}/guests/gst_juan/privateNotes/note_1`).get(),
      );
      await assertFails(
        db.doc(`properties/${PROPERTY_ID}/guests/gst_juan/privateNotes/note_1`).set({ x: 1 }),
      );
      await assertFails(
        db.doc(`properties/${PROPERTY_ID}/departmentExpenses/exp_1/receipts/r_1`).get(),
      );
      await assertFails(
        db.doc(`properties/${PROPERTY_ID}/workOrders/wo_1/comments/c_1`).set({ x: 1 }),
      );
    });
  });

  describe('7. Wave B, C, and D collections RBAC & trust boundaries', () => {
    beforeAll(resetAndSeedFirestore);

    it('allows public reads and queries on functionSpaces, spaTreatments, and stayRestrictions while denying client writes for all roles', async () => {
      const base = `properties/${PROPERTY_ID}`;
      const unauthDb = testEnv.unauthenticatedContext().firestore();
      const guestDb = testEnv
        .authenticatedContext('guest_1', { role: 'guest', propertyId: PROPERTY_ID })
        .firestore();

      for (const db of [unauthDb, guestDb]) {
        for (const item of WAVE_PUBLIC_DOCS) {
          await assertSucceeds(db.doc(`${base}/${item.col}/${item.docId}`).get());
          await assertSucceeds(db.collection(`${base}/${item.col}`).get());
        }
        await assertSucceeds(
          db.collection(`${base}/spaTreatments`).orderBy('sortOrder').get(),
        );
        await assertSucceeds(
          db
            .collection(`${base}/stayRestrictions`)
            .where('dateKey', '>=', '2026-12-10')
            .where('dateKey', '<=', '2026-12-15')
            .get(),
        );
      }

      const writeContexts = [
        unauthDb,
        guestDb,
        testEnv
          .authenticatedContext('hk_1', { role: 'housekeeping', propertyId: PROPERTY_ID })
          .firestore(),
        testEnv
          .authenticatedContext('fnb_1', { role: 'fnb', propertyId: PROPERTY_ID })
          .firestore(),
        testEnv
          .authenticatedContext('fd_1', { role: 'front_desk', propertyId: PROPERTY_ID })
          .firestore(),
        testEnv
          .authenticatedContext('admin_1', { role: 'admin', propertyId: PROPERTY_ID })
          .firestore(),
        testEnv
          .authenticatedContext('owner_wild', { role: 'owner', propertyId: '*' })
          .firestore(),
      ];

      for (const db of writeContexts) {
        for (const item of WAVE_PUBLIC_DOCS) {
          await assertFails(db.doc(`${base}/${item.col}/${item.newId}`).set({ id: item.newId }));
          await assertFails(db.doc(`${base}/${item.col}/${item.docId}`).update(item.patch));
          await assertFails(db.doc(`${base}/${item.col}/${item.docId}`).delete());
        }
      }
    });

    it('allows all property staff (including housekeeping and fnb) to read stockItems while denying guests, unauthenticated, cross-property, non-admin wildcards, and all client writes', async () => {
      const base = `properties/${PROPERTY_ID}`;

      for (const role of ['housekeeping', 'fnb', 'front_desk', 'admin', 'owner'] as const) {
        const db = testEnv
          .authenticatedContext(`${role}_1`, { role, propertyId: PROPERTY_ID })
          .firestore();

        await assertSucceeds(db.doc(`${base}/stockItems/stk_towel`).get());
        await assertSucceeds(
          db.collection(`${base}/stockItems`).where('category', '==', 'linen').get(),
        );
        await assertFails(db.doc(`${base}/stockItems/stk_new`).set({ id: 'stk_new' }));
        await assertFails(db.doc(`${base}/stockItems/stk_towel`).update({ currentQty: 999 }));
        await assertFails(db.doc(`${base}/stockItems/stk_towel`).delete());
      }

      // Wildcard owner/admin may read across valid properties, but not literal '*' path
      for (const role of ['admin', 'owner'] as const) {
        const wildDb = testEnv
          .authenticatedContext(`${role}_wild`, { role, propertyId: '*' })
          .firestore();
        await assertSucceeds(wildDb.doc(`${base}/stockItems/stk_towel`).get());
        await assertSucceeds(wildDb.doc(`properties/${OTHER_PROPERTY_ID}/stockItems/stk_towel`).get());
        await assertFails(wildDb.doc('properties/*/stockItems/stk_towel').get());
        await assertFails(wildDb.doc(`${base}/stockItems/stk_towel`).update({ currentQty: 0 }));
      }

      // Denied to unauthenticated and guest
      const unauthDb = testEnv.unauthenticatedContext().firestore();
      const guestDb = testEnv
        .authenticatedContext('guest_1', { role: 'guest', propertyId: PROPERTY_ID })
        .firestore();
      for (const db of [unauthDb, guestDb]) {
        await assertFails(db.doc(`${base}/stockItems/stk_towel`).get());
        await assertFails(db.collection(`${base}/stockItems`).get());
        await assertFails(db.doc(`${base}/stockItems/stk_new`).set({ id: 'stk_new' }));
      }

      // Denied to cross-property staff (all roles)
      for (const role of ['owner', 'admin', 'front_desk', 'housekeeping', 'fnb'] as const) {
        const otherDb = testEnv
          .authenticatedContext(`${role}_other`, { role, propertyId: OTHER_PROPERTY_ID })
          .firestore();
        await assertFails(otherDb.doc(`${base}/stockItems/stk_towel`).get());
        await assertFails(otherDb.collection(`${base}/stockItems`).get());
      }

      // Denied to wildcard non-admin roles
      for (const role of ['front_desk', 'housekeeping', 'fnb'] as const) {
        const badWildDb = testEnv
          .authenticatedContext(`${role}_wild`, { role, propertyId: '*' })
          .firestore();
        await assertFails(badWildDb.doc(`${base}/stockItems/stk_towel`).get());
        await assertFails(badWildDb.doc('properties/*/stockItems/stk_towel').get());
      }
    });

    it('restricts workOrders and lostFound reads to room-access staff (housekeeping, front_desk, admin, owner), denying fnb, guest, unauthenticated, cross-property, and all client writes', async () => {
      const base = `properties/${PROPERTY_ID}`;

      for (const role of ['housekeeping', 'front_desk', 'admin', 'owner'] as const) {
        const db = testEnv
          .authenticatedContext(`${role}_1`, { role, propertyId: PROPERTY_ID })
          .firestore();
        for (const item of WAVE_ROOM_ACCESS_DOCS) {
          await assertSucceeds(db.doc(`${base}/${item.col}/${item.docId}`).get());
          await assertSucceeds(db.collection(`${base}/${item.col}`).get());
          await assertFails(db.doc(`${base}/${item.col}/${item.newId}`).set({ id: item.newId }));
          await assertFails(db.doc(`${base}/${item.col}/${item.docId}`).update(item.patch));
          await assertFails(db.doc(`${base}/${item.col}/${item.docId}`).delete());
        }
      }

      // Wildcard owner/admin read allowed on real properties, denied on literal '*' and writes
      for (const role of ['admin', 'owner'] as const) {
        const wildDb = testEnv
          .authenticatedContext(`${role}_wild`, { role, propertyId: '*' })
          .firestore();
        for (const item of WAVE_ROOM_ACCESS_DOCS) {
          await assertSucceeds(wildDb.doc(`${base}/${item.col}/${item.docId}`).get());
          await assertSucceeds(
            wildDb.doc(`properties/${OTHER_PROPERTY_ID}/${item.col}/${item.docId}`).get(),
          );
          await assertFails(wildDb.doc(`properties/*/${item.col}/${item.docId}`).get());
          await assertFails(wildDb.doc(`${base}/${item.col}/${item.docId}`).update(item.patch));
        }
      }

      // Denied to fnb, guest, unauthenticated, cross-property staff, and non-admin wildcards
      const deniedContexts = [
        testEnv.unauthenticatedContext().firestore(),
        testEnv
          .authenticatedContext('guest_1', { role: 'guest', propertyId: PROPERTY_ID })
          .firestore(),
        testEnv
          .authenticatedContext('fnb_1', { role: 'fnb', propertyId: PROPERTY_ID })
          .firestore(),
        testEnv
          .authenticatedContext('hk_other', { role: 'housekeeping', propertyId: OTHER_PROPERTY_ID })
          .firestore(),
        testEnv
          .authenticatedContext('fd_other', { role: 'front_desk', propertyId: OTHER_PROPERTY_ID })
          .firestore(),
        testEnv
          .authenticatedContext('hk_wild', { role: 'housekeeping', propertyId: '*' })
          .firestore(),
        testEnv
          .authenticatedContext('fd_wild', { role: 'front_desk', propertyId: '*' })
          .firestore(),
      ];

      for (const db of deniedContexts) {
        for (const item of WAVE_ROOM_ACCESS_DOCS) {
          await assertFails(db.doc(`${base}/${item.col}/${item.docId}`).get());
          await assertFails(db.collection(`${base}/${item.col}`).get());
          await assertFails(db.doc(`${base}/${item.col}/${item.newId}`).set({ id: item.newId }));
        }
      }
    });

    it('restricts all 13 Wave B/C/D operational collections to front_desk, admin, and owner, denying housekeeping, fnb, guest, unauthenticated, cross-property, non-admin wildcards, and all client writes', async () => {
      const base = `properties/${PROPERTY_ID}`;

      for (const role of ['front_desk', 'admin', 'owner'] as const) {
        const db = testEnv
          .authenticatedContext(`${role}_1`, { role, propertyId: PROPERTY_ID })
          .firestore();
        for (const item of WAVE_OPERATIONAL_DOCS) {
          await assertSucceeds(db.doc(`${base}/${item.col}/${item.docId}`).get());
          await assertSucceeds(db.collection(`${base}/${item.col}`).get());
          await assertFails(db.doc(`${base}/${item.col}/${item.newId}`).set({ id: item.newId }));
          await assertFails(db.doc(`${base}/${item.col}/${item.docId}`).update(item.patch));
          await assertFails(db.doc(`${base}/${item.col}/${item.docId}`).delete());
        }
      }

      // Wildcard owner/admin read allowed on real properties, denied on literal '*' and writes
      for (const role of ['admin', 'owner'] as const) {
        const wildDb = testEnv
          .authenticatedContext(`${role}_wild`, { role, propertyId: '*' })
          .firestore();
        for (const item of WAVE_OPERATIONAL_DOCS) {
          await assertSucceeds(wildDb.doc(`${base}/${item.col}/${item.docId}`).get());
          await assertSucceeds(
            wildDb.doc(`properties/${OTHER_PROPERTY_ID}/${item.col}/${item.docId}`).get(),
          );
          await assertFails(wildDb.doc(`properties/*/${item.col}/${item.docId}`).get());
          await assertFails(wildDb.doc(`${base}/${item.col}/${item.docId}`).update(item.patch));
        }
      }

      // Denied to housekeeping, fnb, guest, unauthenticated, cross-property staff, and non-admin wildcards
      const deniedContexts = [
        testEnv.unauthenticatedContext().firestore(),
        testEnv
          .authenticatedContext('guest_1', { role: 'guest', propertyId: PROPERTY_ID })
          .firestore(),
        testEnv
          .authenticatedContext('hk_1', { role: 'housekeeping', propertyId: PROPERTY_ID })
          .firestore(),
        testEnv
          .authenticatedContext('fnb_1', { role: 'fnb', propertyId: PROPERTY_ID })
          .firestore(),
        testEnv
          .authenticatedContext('fd_other', { role: 'front_desk', propertyId: OTHER_PROPERTY_ID })
          .firestore(),
        testEnv
          .authenticatedContext('admin_other', { role: 'admin', propertyId: OTHER_PROPERTY_ID })
          .firestore(),
        testEnv
          .authenticatedContext('owner_other', { role: 'owner', propertyId: OTHER_PROPERTY_ID })
          .firestore(),
        testEnv
          .authenticatedContext('fd_wild', { role: 'front_desk', propertyId: '*' })
          .firestore(),
        testEnv
          .authenticatedContext('hk_wild', { role: 'housekeeping', propertyId: '*' })
          .firestore(),
        testEnv
          .authenticatedContext('fnb_wild', { role: 'fnb', propertyId: '*' })
          .firestore(),
      ];

      for (const db of deniedContexts) {
        for (const item of WAVE_OPERATIONAL_DOCS) {
          await assertFails(db.doc(`${base}/${item.col}/${item.docId}`).get());
          await assertFails(db.collection(`${base}/${item.col}`).get());
          await assertFails(db.doc(`${base}/${item.col}/${item.newId}`).set({ id: item.newId }));
        }
      }
    });

    it('restricts departmentExpenses strictly to admin and owner (read-only), denying front_desk, housekeeping, fnb, guest, unauthenticated, cross-property, and all client writes', async () => {
      const base = `properties/${PROPERTY_ID}`;

      for (const role of ['admin', 'owner'] as const) {
        const db = testEnv
          .authenticatedContext(`${role}_1`, { role, propertyId: PROPERTY_ID })
          .firestore();
        await assertSucceeds(db.doc(`${base}/departmentExpenses/exp_1`).get());
        await assertSucceeds(
          db
            .collection(`${base}/departmentExpenses`)
            .where('businessDate', '==', '2026-12-10')
            .get(),
        );
        await assertFails(db.doc(`${base}/departmentExpenses/exp_new`).set({ id: 'exp_new' }));
        await assertFails(
          db.doc(`${base}/departmentExpenses/exp_1`).update({ amountCentavos: 1 }),
        );
        await assertFails(db.doc(`${base}/departmentExpenses/exp_1`).delete());

        const wildDb = testEnv
          .authenticatedContext(`${role}_wild`, { role, propertyId: '*' })
          .firestore();
        await assertSucceeds(wildDb.doc(`${base}/departmentExpenses/exp_1`).get());
        await assertSucceeds(
          wildDb.doc(`properties/${OTHER_PROPERTY_ID}/departmentExpenses/exp_1`).get(),
        );
        await assertFails(wildDb.doc('properties/*/departmentExpenses/exp_1').get());
        await assertFails(
          wildDb.doc(`${base}/departmentExpenses/exp_1`).update({ amountCentavos: 1 }),
        );
      }

      const deniedContexts = [
        testEnv.unauthenticatedContext().firestore(),
        testEnv
          .authenticatedContext('guest_1', { role: 'guest', propertyId: PROPERTY_ID })
          .firestore(),
        testEnv
          .authenticatedContext('fd_1', { role: 'front_desk', propertyId: PROPERTY_ID })
          .firestore(),
        testEnv
          .authenticatedContext('hk_1', { role: 'housekeeping', propertyId: PROPERTY_ID })
          .firestore(),
        testEnv
          .authenticatedContext('fnb_1', { role: 'fnb', propertyId: PROPERTY_ID })
          .firestore(),
        testEnv
          .authenticatedContext('admin_other', { role: 'admin', propertyId: OTHER_PROPERTY_ID })
          .firestore(),
        testEnv
          .authenticatedContext('owner_other', { role: 'owner', propertyId: OTHER_PROPERTY_ID })
          .firestore(),
        testEnv
          .authenticatedContext('fd_wild', { role: 'front_desk', propertyId: '*' })
          .firestore(),
      ];

      for (const db of deniedContexts) {
        await assertFails(db.doc(`${base}/departmentExpenses/exp_1`).get());
        await assertFails(db.collection(`${base}/departmentExpenses`).get());
        await assertFails(db.doc(`${base}/departmentExpenses/exp_new`).set({ id: 'exp_new' }));
        await assertFails(
          db.doc(`${base}/departmentExpenses/exp_1`).update({ amountCentavos: 1 }),
        );
        await assertFails(db.doc(`${base}/departmentExpenses/exp_1`).delete());
      }
    });
  });
});
