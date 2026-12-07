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

let testEnv: RulesTestEnvironment;

async function seedPropertyData(propertyId: string): Promise<void> {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    const base = `properties/${propertyId}`;

    await db.doc(base).set({
      id: propertyId,
      name: propertyId === PROPERTY_ID ? 'Casa Mabini Boutique Hotel' : 'Other Property',
      timezone: 'Asia/Manila',
      currency: 'PHP',
      businessDate: '2026-12-10',
      overbookingBuffer: 0,
      useSubramanianDp: false,
    });

    await db.doc(`${base}/roomCategories/cat_deluxe`).set({
      id: 'cat_deluxe',
      name: 'Deluxe Queen',
      description: 'Quiet queen room',
      maxGuests: 2,
      baseRateCentavos: 350000,
      physicalRoomCount: 6,
      amenities: ['wifi', 'aircon'],
      sortOrder: 1,
    });

    await db.doc(`${base}/availability/cat_deluxe_2026-12-10`).set({
      categoryId: 'cat_deluxe',
      dateKey: '2026-12-10',
      physicalRooms: 6,
      overbookingBuffer: 0,
      sold: 1,
      activeHolds: 0,
      rateCentavos: 350000,
    });

    await db.doc(`${base}/floors/floor_1`).set({
      id: 'floor_1',
      floorNumber: 1,
      name: 'Ground Floor',
      gridWidth: 800,
      gridHeight: 400,
      gridSize: 20,
      rooms: [],
      elements: [],
    });

    await db.doc(`${base}/rooms/room_101`).set({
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
      notes: '',
    });

    await db.doc(`${base}/rooms/room_102`).set({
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

    await db.doc(`${base}/roomSchedules/room_101_2026-12-10`).set({
      roomId: 'room_101',
      dateKey: '2026-12-10',
      categoryId: 'cat_deluxe',
      lockType: 'booking',
      bookingId: 'bkg_1',
      holdId: null,
      status: 'confirmed',
    });

    await db.doc(`${base}/bookings/bkg_1`).set({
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

    await db.doc(`${base}/holds/hold_1`).set({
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

    await db.doc(`${base}/paymentSessions/ps_1`).set({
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

    await db.doc(`${base}/webhookEvents/evt_1`).set({
      eventId: 'evt_1',
      type: 'checkout_session.payment.paid',
      sessionId: 'ps_1',
      status: 'processed',
    });

    await db.doc(`${base}/idempotency/idem_1`).set({
      key: 'idem_1',
      uid: 'fd_1',
      operation: 'createBooking',
      result: { bookingId: 'bkg_1' },
    });

    await db.doc(`${base}/rateCalendars/rc_1`).set({
      id: 'rc_1',
      categoryId: 'cat_deluxe',
      name: 'December Peak',
      startDate: '2026-12-01',
      endDate: '2026-12-31',
      rateCentavos: 420000,
      priority: 10,
    });

    await db.doc(`${base}/auditLogs/log_1`).set({
      id: 'log_1',
      actorUid: 'fd_1',
      actorRole: 'front_desk',
      action: 'booking.create',
      targetPath: `${base}/bookings/bkg_1`,
      metadata: {},
    });
  });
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

  beforeEach(async () => {
    await testEnv.clearFirestore();
    await seedPropertyData(PROPERTY_ID);
    await seedPropertyData(OTHER_PROPERTY_ID);
  });

  describe('1. Staff-Only Room Visualization Firewall (unauthenticated & guest)', () => {
    it('allows unauthenticated users to read roomCategories and availability only', async () => {
      const db = testEnv.unauthenticatedContext().firestore();
      const base = `properties/${PROPERTY_ID}`;

      await assertSucceeds(db.doc(`${base}/roomCategories/cat_deluxe`).get());
      await assertSucceeds(db.collection(`${base}/roomCategories`).get());
      await assertSucceeds(db.doc(`${base}/availability/cat_deluxe_2026-12-10`).get());
      await assertSucceeds(db.collection(`${base}/availability`).get());
    });

    it('denies unauthenticated reads on staff-only and operational collections', async () => {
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
      ];

      for (const docPath of deniedPaths) {
        await assertFails(db.doc(docPath).get());
      }
      await assertFails(db.collection(`${base}/rooms`).get());
      await assertFails(db.collection(`${base}/floors`).get());
      await assertFails(db.collection(`${base}/roomSchedules`).get());
    });

    it('denies unauthenticated writes on all collections including roomCategories and availability', async () => {
      const db = testEnv.unauthenticatedContext().firestore();
      const base = `properties/${PROPERTY_ID}`;

      await assertFails(db.doc(`${base}/roomCategories/cat_new`).set({ id: 'cat_new' }));
      await assertFails(db.doc(`${base}/availability/cat_deluxe_2026-12-10`).update({ sold: 0 }));
      await assertFails(db.doc(`${base}/rooms/room_101`).update({ housekeepingStatus: 'ready' }));
      await assertFails(db.doc(`${base}/bookings/bkg_new`).set({ id: 'bkg_new' }));
      await assertFails(db.doc(`${base}/holds/hold_new`).set({ id: 'hold_new' }));
    });

    it('allows role: guest to read roomCategories and availability, and denies staff-only reads and all writes', async () => {
      const db = testEnv
        .authenticatedContext('guest_1', { role: 'guest', propertyId: PROPERTY_ID })
        .firestore();
      const base = `properties/${PROPERTY_ID}`;

      await assertSucceeds(db.doc(`${base}/roomCategories/cat_deluxe`).get());
      await assertSucceeds(db.doc(`${base}/availability/cat_deluxe_2026-12-10`).get());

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
      ];

      for (const docPath of deniedReads) {
        await assertFails(db.doc(docPath).get());
      }

      await assertFails(db.doc(`${base}/roomCategories/cat_deluxe`).update({ baseRateCentavos: 1 }));
      await assertFails(db.doc(`${base}/availability/cat_deluxe_2026-12-10`).update({ sold: 0 }));
      await assertFails(db.doc(`${base}/rooms/room_101`).update({ housekeepingStatus: 'ready' }));
      await assertFails(db.doc(`${base}/bookings/bkg_1`).delete());
    });
  });

  describe('2. Housekeeping RBAC & room status update guards', () => {
    it('allows housekeeping to read property metadata, roomCategories, availability, floors, rooms, and roomSchedules', async () => {
      const db = testEnv
        .authenticatedContext('hk_1', { role: 'housekeeping', propertyId: PROPERTY_ID })
        .firestore();
      const base = `properties/${PROPERTY_ID}`;

      await assertSucceeds(db.doc(base).get());
      await assertSucceeds(db.doc(`${base}/roomCategories/cat_deluxe`).get());
      await assertSucceeds(db.doc(`${base}/availability/cat_deluxe_2026-12-10`).get());
      await assertSucceeds(db.doc(`${base}/floors/floor_1`).get());
      await assertSucceeds(db.doc(`${base}/rooms/room_101`).get());
      await assertSucceeds(db.doc(`${base}/roomSchedules/room_101_2026-12-10`).get());
    });

    it('denies housekeeping reads on bookings, holds, paymentSessions, webhookEvents, auditLogs, idempotency, rateCalendars', async () => {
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
      ]) {
        await assertFails(db.doc(docPath).get());
      }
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

      // Cannot create or delete rooms
      await assertFails(
        db.doc(`properties/${PROPERTY_ID}/rooms/room_999`).set({ id: 'room_999' }),
      );
      await assertFails(roomRef.delete());
    });
  });

  describe('3. Front Desk, Admin, and Owner operational boundaries', () => {
    it('allows front_desk to read operational collections and update room housekeeping fields including out_of_order', async () => {
      const db = testEnv
        .authenticatedContext('fd_1', { role: 'front_desk', propertyId: PROPERTY_ID })
        .firestore();
      const base = `properties/${PROPERTY_ID}`;

      for (const docPath of [
        base,
        `${base}/roomCategories/cat_deluxe`,
        `${base}/availability/cat_deluxe_2026-12-10`,
        `${base}/floors/floor_1`,
        `${base}/rooms/room_101`,
        `${base}/roomSchedules/room_101_2026-12-10`,
        `${base}/bookings/bkg_1`,
        `${base}/holds/hold_1`,
        `${base}/paymentSessions/ps_1`,
        `${base}/rateCalendars/rc_1`,
        `${base}/auditLogs/log_1`,
      ]) {
        await assertSucceeds(db.doc(docPath).get());
      }

      // front_desk denied internal webhook/idempotency collections
      await assertFails(db.doc(`${base}/webhookEvents/evt_1`).get());
      await assertFails(db.doc(`${base}/idempotency/idem_1`).get());

      // front_desk can set out_of_order and clear out_of_order
      await assertSucceeds(
        db.doc(`${base}/rooms/room_101`).update({
          housekeepingStatus: 'out_of_order',
          housekeepingUpdatedBy: 'fd_1',
          housekeepingUpdatedAt: serverTimestamp(),
          assignedHousekeeperUid: 'hk_1',
          notes: 'Plumbing check',
        }),
      );
      await assertSucceeds(
        db.doc(`${base}/rooms/room_102`).update({
          housekeepingStatus: 'dirty',
          housekeepingUpdatedBy: 'fd_1',
          housekeepingUpdatedAt: serverTimestamp(),
        }),
      );
    });

    it('denies front_desk, admin, and owner from modifying immutable room fields or writing server-owned collections', async () => {
      for (const role of ['front_desk', 'admin', 'owner'] as const) {
        const db = testEnv
          .authenticatedContext(`${role}_1`, { role, propertyId: PROPERTY_ID })
          .firestore();
        const base = `properties/${PROPERTY_ID}`;

        // Immutable room fields rejected
        for (const badPatch of [
          { roomNumber: '999' },
          { floorId: 'floor_2' },
          { floorNumber: 2 },
          { categoryId: 'cat_suite' },
          { id: 'hacked' },
          { placementTags: ['quiet'] },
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
        ]) {
          await assertSucceeds(db.doc(docPath).get());
        }
      }
    });
  });

  describe('4. Cross-property & wildcard propertyId isolation', () => {
    it('denies staff assigned to prop_other from reading or writing prop_demo_manila', async () => {
      for (const role of ['owner', 'admin', 'front_desk', 'housekeeping'] as const) {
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
          await assertSucceeds(
            db.doc(`properties/${propId}/rooms/room_101`).update({
              housekeepingStatus: 'ready',
              housekeepingUpdatedBy: `${role}_wild`,
              housekeepingUpdatedAt: serverTimestamp(),
            }),
          );
        }
      }
    });

    it('explicitly denies propertyId: * wildcard access for front_desk and housekeeping', async () => {
      for (const role of ['front_desk', 'housekeeping'] as const) {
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
        await assertFails(
          db.doc(`${base}/rooms/room_101`).update({
            housekeepingStatus: 'cleaning',
            housekeepingUpdatedBy: `${role}_wild`,
            housekeepingUpdatedAt: serverTimestamp(),
          }),
        );
        // Literal '*' document path cannot bypass propertyId != '*' guard
        await assertFails(db.doc('properties/*/rooms/room_101').get());
      }
    });
  });

  describe('5. Default deny catch-all', () => {
    it('denies reads and writes to unmatched collections even for wildcard owner', async () => {
      const db = testEnv
        .authenticatedContext('owner_wild', { role: 'owner', propertyId: '*' })
        .firestore();

      await assertFails(db.doc('internalSecrets/key_1').get());
      await assertFails(db.doc('internalSecrets/key_1').set({ secret: 'nope' }));
      await assertFails(db.doc(`properties/${PROPERTY_ID}/unknownSub/doc_1`).get());
      await assertFails(db.doc(`properties/${PROPERTY_ID}/unknownSub/doc_1`).set({ x: 1 }));
    });
  });
});
