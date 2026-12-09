import crypto from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import type {
  CancelHoldRequest,
  CancelHoldResponse,
  CreateBookingRequest,
  CreateBookingResponse,
  CreateHoldRequest,
  CreateHoldResponse,
  CreatePublicStayPaymentSessionRequest,
  CreatePublicStayPaymentSessionResponse,
  ExpireHoldsNowRequest,
  ExpireHoldsNowResponse,
  GetDevPaymentSessionRequest,
  GetDevPaymentSessionResponse,
  GetPublicStayRequest,
  GetPublicStayResponse,
  SeedDemoPropertyRequest,
  SeedDemoPropertyResponse,
  SimulateWebhookRequest,
  SimulateWebhookResponse,
} from '@hms/domain';
import {
  clearEmulatorFirestore,
  ensureAdminApp,
  FUNCTIONS_BASE_URL,
  getEmulatorIdToken,
  invokeCallable,
  seedMinimalProperty,
} from './helpers';

const PROP_ID = 'prop_test_paymongo';
const BUSINESS_DATE = '2026-12-08';

function signPaymongoPayload(rawBody: string, secret: string, timestampSec: number): string {
  const hmac = crypto
    .createHmac('sha256', secret)
    .update(`${timestampSec}.${rawBody}`)
    .digest('hex');
  return `t=${timestampSec},te=${hmac},li=`;
}

describe('Messenger holds, PayMongo v2 webhook, dev simulator, and public stay firewall', () => {
  let frontDeskToken: string;

  beforeEach(async () => {
    await clearEmulatorFirestore();
    await seedMinimalProperty(PROP_ID, BUSINESS_DATE);
    frontDeskToken = await getEmulatorIdToken('staff_fd_pay', {
      role: 'front_desk',
      propertyId: PROP_ID,
    });
  });

  it(
    'creates a hold, exposes unauthenticated dev payment session, and converts hold to confirmed booking via simulatePaymongoWebhook',
    { timeout: 60_000 },
    async () => {
    const hold = await invokeCallable<CreateHoldRequest, CreateHoldResponse>(
      'createHold',
      {
        propertyId: PROP_ID,
        categoryId: 'cat_std',
        roomId: 'room_101',
        checkIn: '2026-12-08',
        checkOut: '2026-12-10',
        channel: 'messenger',
        guestName: 'Liza Bautista',
        guestContact: 'fb:liza.bautista',
        ttlMinutes: 60,
        methodHint: 'qrph',
        idempotencyKey: 'idem-hold-1',
      },
      frontDeskToken,
    );

    expect(hold.status).toBe('active');
    expect(hold.amountCentavos).toBe(500000);
    expect(hold.checkoutUrl).toBe(`/dev/paymongo-simulator/${hold.paymentSessionId}`);

    // Unauthenticated dev simulator lookup works in emulator mode and omits PII / room fields
    const devSession = await invokeCallable<
      GetDevPaymentSessionRequest,
      GetDevPaymentSessionResponse
    >('getDevPaymentSession', { sessionId: hold.paymentSessionId });
    expect(devSession.amountCentavos).toBe(500000);
    expect(devSession.status).toBe('pending');
    expect(devSession.targetType).toBe('hold');
    expect(devSession.paymongoSessionId).toMatch(/^cs_dev_/);
    expect(devSession.propertyHeader?.propertyName).toBe('Test Mabini Hotel');
    expect(devSession.propertyHeader?.tin).toBeTruthy();
    expect(devSession.receiptNumber).toMatch(/^AR-CM-/);
    expect(devSession.guestName).toBe('Liza Bautista');
    expect(devSession.categoryName).toBe('Standard');
    expect(devSession.checkIn).toBe('2026-12-08');
    expect(devSession.checkOut).toBe('2026-12-10');
    expect(devSession.nights).toBe(2);
    expect(devSession.totalCentavos).toBe(500000);
    expect(devSession.paidCentavos).toBe(0);
    expect(devSession.balanceCentavos).toBe(500000);
    expect(devSession).not.toHaveProperty('email');
    expect(devSession).not.toHaveProperty('phone');
    expect(devSession).not.toHaveProperty('guestContact');
    expect(devSession).not.toHaveProperty('roomId');
    expect(devSession).not.toHaveProperty('roomNumber');
    expect(devSession).not.toHaveProperty('floorId');

    const sim = await invokeCallable<SimulateWebhookRequest, SimulateWebhookResponse>(
      'simulatePaymongoWebhook',
      {
        sessionId: hold.paymentSessionId,
        eventType: 'checkout_session.payment.paid',
      },
    );
    expect(sim.ok).toBe(true);
    expect(sim.status).toBe('paid');

    const devSessionPaid = await invokeCallable<
      GetDevPaymentSessionRequest,
      GetDevPaymentSessionResponse
    >('getDevPaymentSession', { sessionId: hold.paymentSessionId });
    expect(devSessionPaid.status).toBe('paid');
    expect(devSessionPaid.paymongoPaymentId).toMatch(/^pay_dev_/);
    expect(devSessionPaid.paidAtMs).toBeTypeOf('number');
    expect(devSessionPaid.receiptNumber).toMatch(/^OR-CM-/);
    expect(devSessionPaid.paidCentavos).toBe(500000);
    expect(devSessionPaid.balanceCentavos).toBe(0);
    expect(devSessionPaid).not.toHaveProperty('email');
    expect(devSessionPaid).not.toHaveProperty('phone');
    expect(devSessionPaid).not.toHaveProperty('guestContact');
    expect(devSessionPaid).not.toHaveProperty('roomId');
    expect(devSessionPaid).not.toHaveProperty('roomNumber');
    expect(devSessionPaid).not.toHaveProperty('floorId');

    const { db } = ensureAdminApp();
    const holdSnap = await db
      .collection('properties')
      .doc(PROP_ID)
      .collection('holds')
      .doc(hold.holdId)
      .get();
    expect(holdSnap.data()?.status).toBe('converted');
    const bookingId = holdSnap.data()?.bookingId as string;
    expect(bookingId).toBeTruthy();

    const bookingSnap = await db
      .collection('properties')
      .doc(PROP_ID)
      .collection('bookings')
      .doc(bookingId)
      .get();
    expect(bookingSnap.data()?.status).toBe('confirmed');
    expect(bookingSnap.data()?.paymentStatus).toBe('paid');

    const availSnap = await db
      .collection('properties')
      .doc(PROP_ID)
      .collection('availability')
      .doc('cat_std_2026-12-08')
      .get();
    expect(availSnap.data()?.activeHolds).toBe(0);
    expect(availSnap.data()?.sold).toBe(1);
  });

  it(
    'rejects invalid or expired HMAC-SHA256 signatures with 401 and safely handles late webhook after hold expiry',
    { timeout: 60_000 },
    async () => {
    const hold = await invokeCallable<CreateHoldRequest, CreateHoldResponse>(
      'createHold',
      {
        propertyId: PROP_ID,
        categoryId: 'cat_dlx',
        roomId: 'room_201',
        checkIn: '2026-12-08',
        checkOut: '2026-12-09',
        channel: 'viber',
        guestName: 'Marco Tan',
        guestContact: '+639178889999',
        ttlMinutes: 15,
        idempotencyKey: 'idem-hold-late',
      },
      frontDeskToken,
    );

    const { db } = ensureAdminApp();
    const sessionSnap = await db
      .collection('properties')
      .doc(PROP_ID)
      .collection('paymentSessions')
      .doc(hold.paymentSessionId)
      .get();
    const paymongoSessionId = sessionSnap.data()?.paymongoSessionId as string;

    const webhookPayload = JSON.stringify({
      data: {
        id: 'evt_test_sig_001',
        attributes: {
          type: 'checkout_session.payment.paid',
          data: {
            id: paymongoSessionId,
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

    const nowSec = Math.floor(Date.now() / 1000);
    // 1. Expired timestamp (>300s) -> 401
    const expiredSig = signPaymongoPayload(webhookPayload, 'whsec_dev_emulator', nowSec - 600);
    const resExpired = await fetch(`${FUNCTIONS_BASE_URL}/paymongoWebhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Paymongo-Signature': expiredSig,
      },
      body: webhookPayload,
    });
    expect(resExpired.status).toBe(401);

    // 2. Wrong HMAC -> 401
    const badSig = signPaymongoPayload(webhookPayload, 'wrong_secret', nowSec);
    const resBad = await fetch(`${FUNCTIONS_BASE_URL}/paymongoWebhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Paymongo-Signature': badSig,
      },
      body: webhookPayload,
    });
    expect(resBad.status).toBe(401);

    // 3. Force hold expiry BEFORE late webhook arrives
    await db
      .collection('properties')
      .doc(PROP_ID)
      .collection('holds')
      .doc(hold.holdId)
      .update({ expiresAt: new Date(Date.now() - 60_000) });

    const expiredRes = await invokeCallable<ExpireHoldsNowRequest, ExpireHoldsNowResponse>(
      'expireHoldsNow',
      { propertyId: PROP_ID },
      frontDeskToken,
    );
    expect(expiredRes.expiredCount).toBe(1);

    // 4. Valid signature arrives late after hold expired -> 200, logs payment.late_after_hold_expiry, activeHolds stays 0
    const goodSig = signPaymongoPayload(webhookPayload, 'whsec_dev_emulator', nowSec);
    const resLate = await fetch(`${FUNCTIONS_BASE_URL}/paymongoWebhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Paymongo-Signature': goodSig,
      },
      body: webhookPayload,
    });
    expect(resLate.status).toBe(200);

    const availSnap = await db
      .collection('properties')
      .doc(PROP_ID)
      .collection('availability')
      .doc('cat_dlx_2026-12-08')
      .get();
    expect(availSnap.data()?.activeHolds).toBe(0);
    expect(availSnap.data()?.sold).toBe(0);

    const logs = await db
      .collection('properties')
      .doc(PROP_ID)
      .collection('auditLogs')
      .where('action', '==', 'payment.late_after_hold_expiry')
      .get();
    expect(logs.size).toBe(1);
    expect(logs.docs[0]?.data().metadata?.requiresRefund).toBe(true);
  });

  it('cancels active hold and releases inventory', async () => {
    const hold = await invokeCallable<CreateHoldRequest, CreateHoldResponse>(
      'createHold',
      {
        propertyId: PROP_ID,
        categoryId: 'cat_std',
        roomId: 'room_102',
        checkIn: '2026-12-08',
        checkOut: '2026-12-09',
        channel: 'front_desk',
        guestName: 'Pedro Penduko',
        guestContact: '+639171112222',
        idempotencyKey: 'idem-hold-cancel',
      },
      frontDeskToken,
    );

    const cancelled = await invokeCallable<CancelHoldRequest, CancelHoldResponse>(
      'cancelHold',
      { propertyId: PROP_ID, holdId: hold.holdId },
      frontDeskToken,
    );
    expect(cancelled.status).toBe('cancelled');

    const { db } = ensureAdminApp();
    const avail = await db
      .collection('properties')
      .doc(PROP_ID)
      .collection('availability')
      .doc('cat_std_2026-12-08')
      .get();
    expect(avail.data()?.activeHolds).toBe(0);
  });

  it(
    'serves getPublicStayByToken without roomId/roomNumber/floorId and settles balance via PayMongo',
    { timeout: 60_000 },
    async () => {
    const booking = await invokeCallable<CreateBookingRequest, CreateBookingResponse>(
      'createBooking',
      {
        propertyId: PROP_ID,
        categoryId: 'cat_std',
        roomId: 'room_101',
        checkIn: '2026-12-08',
        checkOut: '2026-12-10',
        adults: 2,
        children: 0,
        guest: {
          fullName: 'Elena Ramos',
          email: 'elena@example.ph',
          phone: '+639187778888',
        },
        source: 'web_direct',
        pendingPayment: true,
        idempotencyKey: 'idem-public-stay',
      },
      frontDeskToken,
    );

    const stay = await invokeCallable<GetPublicStayRequest, GetPublicStayResponse>(
      'getPublicStayByToken',
      { stayToken: booking.stayToken },
    );

    expect(stay.confirmationCode).toBe(booking.confirmationCode);
    expect(stay.balanceCentavos).toBe(500000);
    expect(Object.keys(stay)).not.toContain('roomId');
    expect(Object.keys(stay)).not.toContain('roomNumber');
    expect(Object.keys(stay)).not.toContain('floorId');

    const session = await invokeCallable<
      CreatePublicStayPaymentSessionRequest,
      CreatePublicStayPaymentSessionResponse
    >('createPublicStayPaymentSession', {
      stayToken: booking.stayToken,
      methodHint: 'gcash',
      idempotencyKey: 'idem-public-pay',
    });

    expect(session.amountCentavos).toBe(500000);
    expect(session.checkoutUrl).toContain(session.sessionId);

    await invokeCallable<SimulateWebhookRequest, SimulateWebhookResponse>(
      'simulatePaymongoWebhook',
      { sessionId: session.sessionId, eventType: 'checkout_session.payment.paid' },
    );

    const stayAfter = await invokeCallable<GetPublicStayRequest, GetPublicStayResponse>(
      'getPublicStayByToken',
      { stayToken: booking.stayToken },
    );
    expect(stayAfter.status).toBe('confirmed');
    expect(stayAfter.paymentStatus).toBe('paid');
    expect(stayAfter.balanceCentavos).toBe(0);
  });

  it(
    'seedDemoProperty populates Philippine TIN/address and deterministic MAB101/MAB201 sessions & transactions',
    { timeout: 60_000 },
    async () => {
      const demoPropId = 'prop_demo_seed_receipts';
      const seeded = await invokeCallable<SeedDemoPropertyRequest, SeedDemoPropertyResponse>(
        'seedDemoProperty',
        { propertyId: demoPropId },
        frontDeskToken,
      );
      expect(seeded.propertyId).toBe(demoPropId);

      const { db } = ensureAdminApp();
      const propSnap = await db.collection('properties').doc(demoPropId).get();
      expect(propSnap.data()?.tin).toBe('009-482-715-000');
      expect(propSnap.data()?.address).toBe('1420 A. Mabini St., Ermita, Manila 1000');
      expect(propSnap.data()?.phone).toBe('+63 2 8555 0142');
      expect(propSnap.data()?.email).toBe('concierge@casamabini.ph');

      const [mab101Sessions, mab101Tx, mab201Sessions, mab201Tx] = await Promise.all([
        db
          .collection('properties')
          .doc(demoPropId)
          .collection('paymentSessions')
          .where('targetId', '==', 'booking_demo_checked_in')
          .get(),
        db
          .collection('properties')
          .doc(demoPropId)
          .collection('transactions')
          .where('bookingId', '==', 'booking_demo_checked_in')
          .get(),
        db
          .collection('properties')
          .doc(demoPropId)
          .collection('paymentSessions')
          .where('targetId', '==', 'booking_demo_arriving')
          .get(),
        db
          .collection('properties')
          .doc(demoPropId)
          .collection('transactions')
          .where('bookingId', '==', 'booking_demo_arriving')
          .get(),
      ]);

      expect(mab101Sessions.size).toBe(1);
      expect(mab101Sessions.docs[0]?.data()?.paymongoPaymentId).toMatch(/^pay_dev_/);
      expect(mab101Tx.docs.map((d) => d.data()?.type).sort()).toEqual([
        'paymongo_payment',
        'stay_charge',
      ]);

      expect(mab201Sessions.size).toBe(1);
      expect(mab201Sessions.docs[0]?.data()?.paymongoPaymentId).toMatch(/^pay_dev_/);
      expect(mab201Tx.docs.map((d) => d.data()?.type).sort()).toEqual([
        'paymongo_payment',
        'stay_charge',
      ]);
    },
  );
});
