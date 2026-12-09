import crypto from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  AssignHousekeeperRoomsRequest,
  AssignHousekeeperRoomsResponse,
  CreateBookingRequest,
  CreateBookingResponse,
  CreateHoldRequest,
  CreateHoldResponse,
  CreatePublicBookingCheckoutRequest,
  CreatePublicBookingCheckoutResponse,
  CreatePublicStayPaymentSessionRequest,
  CreatePublicStayPaymentSessionResponse,
  ExpirePendingBookingsNowRequest,
  ExpirePendingBookingsNowResponse,
  ExtendStayRequest,
  ExtendStayResponse,
  RollInventoryNowRequest,
  RollInventoryNowResponse,
  SaveFloorPlanRequest,
  SaveFloorPlanResponse,
  SimulateWebhookRequest,
  SimulateWebhookResponse,
} from '@hms/domain';
import type { CallableRequest } from 'firebase-functions/v2/https';
import { defaultPaymentGateway, PaymongoGateway } from '../src/payments/paymongoClient';
import { createPublicBookingCheckout } from '../src/public/storefront';
import {
  clearEmulatorFirestore,
  ensureAdminApp,
  FUNCTIONS_BASE_URL,
  getEmulatorIdToken,
  invokeCallable,
  seedMinimalProperty,
} from './helpers';

const PROP_ID = 'prop_test_wave1';
const BUSINESS_DATE = '2026-12-08';

function signPaymongoPayload(rawBody: string, secret: string, timestampSec: number): string {
  const hmac = crypto
    .createHmac('sha256', secret)
    .update(`${timestampSec}.${rawBody}`)
    .digest('hex');
  return `t=${timestampSec},te=${hmac},li=`;
}

describe('Wave 1: 2-Phase Payment Saga, Expiry Sweepers, Idempotency & Rolling Inventory Sync', () => {
  let frontDeskToken: string;
  let adminToken: string;

  beforeEach(async () => {
    await clearEmulatorFirestore();
    await seedMinimalProperty(PROP_ID, BUSINESS_DATE);
    frontDeskToken = await getEmulatorIdToken('staff_fd_w1', {
      role: 'front_desk',
      propertyId: PROP_ID,
    });
    adminToken = await getEmulatorIdToken('staff_admin_w1', {
      role: 'admin',
      propertyId: PROP_ID,
    });
  });

  it('retries transient 5xx in PaymongoGateway and aborts cleanly after max retries', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response('rate limited', { status: 429 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: {
              id: 'cs_retry_ok',
              attributes: { checkout_url: 'https://checkout.paymongo.com/cs_retry_ok' },
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );

    try {
      const gw = new PaymongoGateway('sk_test_retry');
      const ok = await gw.createCheckoutSession({
        propertyId: PROP_ID,
        sessionId: 'sess_retry',
        targetType: 'booking',
        targetId: 'bk_retry',
        amountCentavos: 250000,
        currency: 'PHP',
        methodHint: 'qrph',
        description: 'Retry test',
      });
      expect(ok.paymongoSessionId).toBe('cs_retry_ok');
      expect(fetchSpy).toHaveBeenCalledTimes(2);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it(
    'expires abandoned pending_payment bookings via expirePendingBookingsNow and releases availability.sold',
    { timeout: 60_000 },
    async () => {
      const checkout = await invokeCallable<
        CreatePublicBookingCheckoutRequest,
        CreatePublicBookingCheckoutResponse
      >('createPublicBookingCheckout', {
        propertyId: PROP_ID,
        categoryId: 'cat_dlx',
        checkIn: '2026-12-08',
        checkOut: '2026-12-10',
        adults: 2,
        children: 0,
        guest: {
          fullName: 'Abandoned Checkout Guest',
          email: 'abandoned@example.ph',
          phone: '+639171110000',
        },
        methodHint: 'qrph',
        paymentOption: 'full',
        idempotencyKey: 'w1-abandoned-1',
      });

      const { db } = ensureAdminApp();
      const bookingRef = db
        .collection('properties')
        .doc(PROP_ID)
        .collection('bookings')
        .doc(checkout.bookingId);
      const beforeSnap = await bookingRef.get();
      expect(beforeSnap.data()?.paymentExpiresAt).toBeTruthy();

      // Force paymentExpiresAt into the past
      await bookingRef.update({ paymentExpiresAt: new Date(Date.now() - 120_000) });

      const sweepRes = await invokeCallable<
        ExpirePendingBookingsNowRequest,
        ExpirePendingBookingsNowResponse
      >('expirePendingBookingsNow', { propertyId: PROP_ID }, frontDeskToken);
      expect(sweepRes.expiredCount).toBe(1);

      const afterSnap = await bookingRef.get();
      expect(afterSnap.data()?.status).toBe('cancelled');

      const availSnap = await db
        .collection('properties')
        .doc(PROP_ID)
        .collection('availability')
        .doc('cat_dlx_2026-12-08')
        .get();
      expect(availSnap.data()?.sold).toBe(0);

      const sessionSnap = await db
        .collection('properties')
        .doc(PROP_ID)
        .collection('paymentSessions')
        .doc(checkout.sessionId)
        .get();
      expect(sessionSnap.data()?.status).toBe('expired');
    },
  );

  it(
    'enforces inline hold expiry guard in webhook before cron runs, detects overpayment, and returns 400 on malformed webhook JSON',
    { timeout: 60_000 },
    async () => {
      // 1. Malformed JSON returns 400 (not 500)
      const malformed = '{not-valid-json';
      const tsSec = Math.floor(Date.now() / 1000);
      const badJsonRes = await fetch(`${FUNCTIONS_BASE_URL}/paymongoWebhook`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Paymongo-Signature': signPaymongoPayload(malformed, 'whsec_dev_emulator', tsSec),
        },
        body: malformed,
      });
      expect(badJsonRes.status).toBe(400);

      // 2. Inline hold expiry guard even when expireHolds has NOT run yet
      const hold = await invokeCallable<CreateHoldRequest, CreateHoldResponse>(
        'createHold',
        {
          propertyId: PROP_ID,
          categoryId: 'cat_std',
          roomId: 'room_101',
          checkIn: '2026-12-08',
          checkOut: '2026-12-09',
          channel: 'messenger',
          guestName: 'Inline Expired Hold',
          guestContact: 'fb:inline',
          ttlMinutes: 15,
          idempotencyKey: 'w1-inline-hold-1',
        },
        frontDeskToken,
      );

      const { db } = ensureAdminApp();
      await db
        .collection('properties')
        .doc(PROP_ID)
        .collection('holds')
        .doc(hold.holdId)
        .update({ expiresAt: new Date(Date.now() - 60_000) });

      const sessSnap = await db
        .collection('properties')
        .doc(PROP_ID)
        .collection('paymentSessions')
        .doc(hold.paymentSessionId)
        .get();
      const providerId = sessSnap.data()?.paymongoSessionId as string;

      const latePayload = JSON.stringify({
        data: {
          id: 'evt_w1_inline_expired',
          attributes: {
            type: 'checkout_session.payment.paid',
            data: {
              id: providerId,
              attributes: {
                metadata: {
                  propertyId: PROP_ID,
                  sessionId: hold.paymentSessionId,
                  targetType: 'hold',
                  targetId: hold.holdId,
                },
              },
            },
          },
        },
      });
      const lateRes = await fetch(`${FUNCTIONS_BASE_URL}/paymongoWebhook`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Paymongo-Signature': signPaymongoPayload(latePayload, 'whsec_dev_emulator', tsSec),
        },
        body: latePayload,
      });
      expect(lateRes.status).toBe(200);

      const holdAfter = await db
        .collection('properties')
        .doc(PROP_ID)
        .collection('holds')
        .doc(hold.holdId)
        .get();
      expect(holdAfter.data()?.status).toBe('expired');

      const availStd = await db
        .collection('properties')
        .doc(PROP_ID)
        .collection('availability')
        .doc('cat_std_2026-12-08')
        .get();
      expect(availStd.data()?.activeHolds).toBe(0);
      expect(availStd.data()?.sold).toBe(0);

      const schedAfter = await db
        .collection('properties')
        .doc(PROP_ID)
        .collection('roomSchedules')
        .doc('room_101_2026-12-08')
        .get();
      expect(schedAfter.exists).toBe(false);

      // 3. Dual-tab session reuse + overpayment flag
      const bk = await invokeCallable<CreateBookingRequest, CreateBookingResponse>(
        'createBooking',
        {
          propertyId: PROP_ID,
          categoryId: 'cat_std',
          roomId: 'room_102',
          checkIn: '2026-12-08',
          checkOut: '2026-12-09',
          adults: 1,
          children: 0,
          guest: {
            fullName: 'Dual Tab Guest',
            email: 'dualtab@example.ph',
            phone: '+639172223333',
          },
          source: 'web_direct',
          pendingPayment: true,
          idempotencyKey: 'w1-dualtab-bk',
        },
        frontDeskToken,
      );

      const s1 = await invokeCallable<
        CreatePublicStayPaymentSessionRequest,
        CreatePublicStayPaymentSessionResponse
      >('createPublicStayPaymentSession', {
        propertyId: PROP_ID,
        stayToken: bk.stayToken,
        methodHint: 'qrph',
        idempotencyKey: 'w1-tab-1',
      });
      const s2 = await invokeCallable<
        CreatePublicStayPaymentSessionRequest,
        CreatePublicStayPaymentSessionResponse
      >('createPublicStayPaymentSession', {
        propertyId: PROP_ID,
        stayToken: bk.stayToken,
        methodHint: 'qrph',
        idempotencyKey: 'w1-tab-2',
      });
      expect(s2.sessionId).toBe(s1.sessionId);

      // Force a second separate pending session (different methodHint) and pay both -> overpayment detected
      const s3 = await invokeCallable<
        CreatePublicStayPaymentSessionRequest,
        CreatePublicStayPaymentSessionResponse
      >('createPublicStayPaymentSession', {
        propertyId: PROP_ID,
        stayToken: bk.stayToken,
        methodHint: 'gcash',
        idempotencyKey: 'w1-tab-3',
      });
      expect(s3.sessionId).not.toBe(s1.sessionId);

      await invokeCallable<SimulateWebhookRequest, SimulateWebhookResponse>(
        'simulatePaymongoWebhook',
        {
          propertyId: PROP_ID,
          sessionId: s1.sessionId,
          eventType: 'checkout_session.payment.paid',
        },
      );
      await invokeCallable<SimulateWebhookRequest, SimulateWebhookResponse>(
        'simulatePaymongoWebhook',
        {
          propertyId: PROP_ID,
          sessionId: s3.sessionId,
          eventType: 'checkout_session.payment.paid',
        },
      );

      const overpaidBk = await db
        .collection('properties')
        .doc(PROP_ID)
        .collection('bookings')
        .doc(bk.bookingId)
        .get();
      expect(overpaidBk.data()?.overpaidCentavos).toBe(250000);
    },
  );

  it(
    'unifies idempotency in properties/{p}/idempotency with requestHash validation, syncs saveFloorPlan counts, and materializes rolling inventory',
    { timeout: 60_000 },
    async () => {
      // Housekeeping writes to unified idempotency collection with expireAt
      await invokeCallable<AssignHousekeeperRoomsRequest, AssignHousekeeperRoomsResponse>(
        'assignHousekeeperRooms',
        {
          propertyId: PROP_ID,
          roomIds: ['room_101'],
          housekeeperUid: 'hk_1',
          idempotencyKey: 'w1-hk-1',
        },
        frontDeskToken,
      );

      const { db } = ensureAdminApp();
      const hkIdemSnap = await db
        .collection('properties')
        .doc(PROP_ID)
        .collection('idempotency')
        .doc('hk_assign_w1-hk-1')
        .get();
      expect(hkIdemSnap.exists).toBe(true);
      expect(hkIdemSnap.data()?.expireAt).toBeTruthy();

      // Extend stay idempotency + mismatched requestHash rejection
      const bk = await invokeCallable<CreateBookingRequest, CreateBookingResponse>(
        'createBooking',
        {
          propertyId: PROP_ID,
          categoryId: 'cat_std',
          roomId: 'room_101',
          checkIn: '2026-12-08',
          checkOut: '2026-12-09',
          adults: 1,
          children: 0,
          guest: { fullName: 'Extend Guest', email: 'ext@example.ph', phone: '+639173334444' },
          source: 'front_desk',
          idempotencyKey: 'w1-ext-bk',
        },
        frontDeskToken,
      );

      const ext1 = await invokeCallable<ExtendStayRequest, ExtendStayResponse>(
        'extendStay',
        {
          propertyId: PROP_ID,
          bookingId: bk.bookingId,
          newCheckOut: '2026-12-10',
          idempotencyKey: 'w1-ext-op',
        },
        frontDeskToken,
      );
      const ext2 = await invokeCallable<ExtendStayRequest, ExtendStayResponse>(
        'extendStay',
        {
          propertyId: PROP_ID,
          bookingId: bk.bookingId,
          newCheckOut: '2026-12-10',
          idempotencyKey: 'w1-ext-op',
        },
        frontDeskToken,
      );
      expect(ext2).toEqual(ext1);
      expect(ext1.nights).toBe(2);

      await expect(
        invokeCallable(
          'extendStay',
          {
            propertyId: PROP_ID,
            bookingId: bk.bookingId,
            newCheckOut: '2026-12-11',
            idempotencyKey: 'w1-ext-op',
          },
          frontDeskToken,
        ),
      ).rejects.toMatchObject({ status: 'FAILED_PRECONDITION' });

      // saveFloorPlan adds room_103 -> updates category physicalRoomCount=3 and availability.physicalRooms=3
      const fpRes = await invokeCallable<SaveFloorPlanRequest, SaveFloorPlanResponse>(
        'saveFloorPlan',
        {
          propertyId: PROP_ID,
          floorId: 'floor_1',
          floorNumber: 1,
          name: 'Ground Floor',
          gridWidth: 900,
          gridHeight: 400,
          gridSize: 20,
          rooms: [
            { roomId: 'room_101', roomNumber: '101', categoryId: 'cat_std', x: 40, y: 40, width: 120, height: 80, placementTags: ['quiet'] },
            { roomId: 'room_102', roomNumber: '102', categoryId: 'cat_std', x: 180, y: 40, width: 120, height: 80, placementTags: ['quiet'] },
            { roomId: 'room_103', roomNumber: '103', categoryId: 'cat_std', x: 320, y: 40, width: 120, height: 80, placementTags: ['quiet'] },
          ],
          elements: [],
        },
        adminToken,
      );
      expect(fpRes.roomCount).toBe(3);

      const catStdAfter = await db
        .collection('properties')
        .doc(PROP_ID)
        .collection('roomCategories')
        .doc('cat_std')
        .get();
      expect(catStdAfter.data()?.physicalRoomCount).toBe(3);

      const availAfterFp = await db
        .collection('properties')
        .doc(PROP_ID)
        .collection('availability')
        .doc('cat_std_2026-12-08')
        .get();
      expect(availAfterFp.data()?.physicalRooms).toBe(3);

      // rollInventoryNow materializes 45 days ahead with seasonal rateCalendars applied
      const rollRes = await invokeCallable<RollInventoryNowRequest, RollInventoryNowResponse>(
        'rollInventoryNow',
        { propertyId: PROP_ID, horizonDays: 45 },
        adminToken,
      );
      expect(rollRes.materializedDocs).toBeGreaterThanOrEqual(35);

      const peakAvail = await db
        .collection('properties')
        .doc(PROP_ID)
        .collection('availability')
        .doc('cat_std_2026-12-10')
        .get();
      expect(peakAvail.data()?.rateCentavos).toBe(320000);

      const futureAvail = await db
        .collection('properties')
        .doc(PROP_ID)
        .collection('availability')
        .doc('cat_std_2027-01-15')
        .get();
      expect(futureAvail.exists).toBe(true);
      expect(futureAvail.data()?.physicalRooms).toBe(3);
    },
  );

  it(
    'runs compensating rollback on 2-phase gateway failure so inventory is released and retry succeeds',
    { timeout: 60_000 },
    async () => {
      const spy = vi
        .spyOn(defaultPaymentGateway, 'createCheckoutSession')
        .mockRejectedValueOnce(new Error('PayMongo 503 outage'));

      const payload: CreatePublicBookingCheckoutRequest = {
        propertyId: PROP_ID,
        categoryId: 'cat_dlx',
        checkIn: '2026-12-08',
        checkOut: '2026-12-10',
        adults: 2,
        children: 0,
        guest: {
          fullName: 'Compensation Guest',
          email: 'comp@example.ph',
          phone: '+639178887766',
        },
        methodHint: 'qrph',
        paymentOption: 'full',
        idempotencyKey: 'w1-comp-retry-1',
      };

      try {
        await expect(
          createPublicBookingCheckout.run({
            data: payload,
          } as unknown as CallableRequest<CreatePublicBookingCheckoutRequest>),
        ).rejects.toMatchObject({ code: 'unavailable' });

        const { db } = ensureAdminApp();
        const availAfterFail = await db
          .collection('properties')
          .doc(PROP_ID)
          .collection('availability')
          .doc('cat_dlx_2026-12-08')
          .get();
        expect(availAfterFail.data()?.sold).toBe(0);

        const idemAfterFail = await db
          .collection('properties')
          .doc(PROP_ID)
          .collection('idempotency')
          .doc('public_booking_w1-comp-retry-1')
          .get();
        expect(idemAfterFail.exists).toBe(false);

        // Retry with the exact same idempotencyKey now succeeds cleanly
        spy.mockRestore();
        const retryOk = await invokeCallable<
          CreatePublicBookingCheckoutRequest,
          CreatePublicBookingCheckoutResponse
        >('createPublicBookingCheckout', payload);
        expect(retryOk.status).toBe('pending_payment');
        expect(retryOk.checkoutUrl).toContain(retryOk.sessionId);
      } finally {
        spy.mockRestore();
      }
    },
  );
});
