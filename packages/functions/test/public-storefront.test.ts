import crypto from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_PROPERTY_ID,
  type CancelPublicStayRequest,
  type CancelPublicStayResponse,
  type CreatePublicBookingCheckoutRequest,
  type CreatePublicBookingCheckoutResponse,
  type CreatePublicStayPaymentSessionRequest,
  type CreatePublicStayPaymentSessionResponse,
  type GetDevPaymentSessionRequest,
  type GetDevPaymentSessionResponse,
  type GetPublicStayRequest,
  type GetPublicStayResponse,
  type SimulateWebhookRequest,
  type SimulateWebhookResponse,
} from '@hms/domain';
import {
  CallableInvokeError,
  clearEmulatorFirestore,
  ensureAdminApp,
  FUNCTIONS_BASE_URL,
  getEmulatorIdToken,
  invokeCallable,
  seedMinimalProperty,
} from './helpers';

const PROP_ID = 'prop_test_storefront';
const BUSINESS_DATE = '2026-12-08';

function signPaymongoPayload(rawBody: string, secret: string, timestampSec: number): string {
  const hmac = crypto
    .createHmac('sha256', secret)
    .update(`${timestampSec}.${rawBody}`)
    .digest('hex');
  return `t=${timestampSec},te=${hmac},li=`;
}

describe('Public storefront checkout, stay portal ledger & guest cancellation', () => {
  beforeEach(async () => {
    await clearEmulatorFirestore();
    await seedMinimalProperty(PROP_ID, BUSINESS_DATE);
  });

  it(
    'creates 50% deposit checkout unauthenticated, omits physical room fields, replays idempotently, and settles balance via PayMongo',
    { timeout: 60_000 },
    async () => {
      const req: CreatePublicBookingCheckoutRequest = {
        propertyId: PROP_ID,
        categoryId: 'cat_std',
        checkIn: '2026-12-08',
        checkOut: '2026-12-10',
        adults: 2,
        children: 0,
        guest: {
          fullName: 'Teresa Magbanua',
          email: 'teresa@example.ph',
          phone: '+639178889900',
        },
        placementPreference: ['quiet', 'ground_floor'],
        methodHint: 'qrph',
        paymentOption: 'deposit_50',
        idempotencyKey: 'pub-checkout-1',
      };

      const checkout = await invokeCallable<
        CreatePublicBookingCheckoutRequest,
        CreatePublicBookingCheckoutResponse
      >('createPublicBookingCheckout', req);

      expect(checkout.propertyId).toBe(PROP_ID);
      expect(checkout.categoryId).toBe('cat_std');
      expect(checkout.nights).toBe(2);
      expect(checkout.totalCentavos).toBe(500000);
      expect(checkout.checkoutAmountCentavos).toBe(250000);
      expect(checkout.balanceCentavos).toBe(500000);
      expect(checkout.status).toBe('pending_payment');
      expect(checkout.paymentStatus).toBe('unpaid');
      expect(checkout.confirmationCode).toMatch(/^[0-9A-HJKMNP-TV-Z]{6}$/);
      expect(checkout.stayToken.length).toBeGreaterThanOrEqual(16);
      expect(checkout.checkoutUrl).toContain(`/dev/paymongo-simulator/${checkout.sessionId}`);
      expect(checkout).not.toHaveProperty('roomId');
      expect(checkout).not.toHaveProperty('roomNumber');
      expect(checkout).not.toHaveProperty('floorId');

      // Idempotent replay
      const replay = await invokeCallable<
        CreatePublicBookingCheckoutRequest,
        CreatePublicBookingCheckoutResponse
      >('createPublicBookingCheckout', req);
      expect(replay.bookingId).toBe(checkout.bookingId);
      expect(replay.sessionId).toBe(checkout.sessionId);

      // Verify inventory sold === 1 (not 2)
      const { db } = ensureAdminApp();
      const availDay1 = await db
        .collection('properties')
        .doc(PROP_ID)
        .collection('availability')
        .doc('cat_std_2026-12-08')
        .get();
      expect(availDay1.data()?.sold).toBe(1);

      // Pay 50% deposit via simulator
      const depositPaid = await invokeCallable<SimulateWebhookRequest, SimulateWebhookResponse>(
        'simulatePaymongoWebhook',
        {
          sessionId: checkout.sessionId,
          propertyId: PROP_ID,
          eventType: 'checkout_session.payment.paid',
        },
      );
      expect(depositPaid.status).toBe('paid');

      // Inspect stay portal ledger (unauthenticated)
      const stayAfterDeposit = await invokeCallable<GetPublicStayRequest, GetPublicStayResponse>(
        'getPublicStayByToken',
        {
          propertyId: PROP_ID,
          stayToken: checkout.stayToken,
        },
      );
      expect(stayAfterDeposit.status).toBe('confirmed');
      expect(stayAfterDeposit.paymentStatus).toBe('partially_paid');
      expect(stayAfterDeposit.paidCentavos).toBe(250000);
      expect(stayAfterDeposit.balanceCentavos).toBe(250000);
      expect(stayAfterDeposit.adults).toBe(2);
      expect(stayAfterDeposit.children).toBe(0);
      expect(stayAfterDeposit.checkInTime).toBe('14:00');
      expect(stayAfterDeposit.checkOutTime).toBe('12:00');
      expect(stayAfterDeposit.placementPreference).toEqual(['quiet', 'ground_floor']);
      expect(stayAfterDeposit.canCancel).toBe(true);
      expect(stayAfterDeposit.payments).toHaveLength(1);
      expect(stayAfterDeposit.payments[0]?.status).toBe('paid');
      expect(stayAfterDeposit.payments[0]?.amountCentavos).toBe(250000);
      expect(stayAfterDeposit.payments[0]?.providerRef).toBeTruthy();
      expect(stayAfterDeposit.payments[0]?.receiptNumber).toMatch(/^OR-CM-/);
      expect(stayAfterDeposit.propertyHeader?.propertyName).toBe('Test Mabini Hotel');
      expect(stayAfterDeposit.propertyHeader?.tin).toBeTruthy();
      expect(stayAfterDeposit).not.toHaveProperty('roomId');
      expect(stayAfterDeposit).not.toHaveProperty('roomNumber');
      expect(stayAfterDeposit).not.toHaveProperty('floorId');

      // Settle remaining balance via public stay payment session
      const balanceSession = await invokeCallable<
        CreatePublicStayPaymentSessionRequest,
        CreatePublicStayPaymentSessionResponse
      >('createPublicStayPaymentSession', {
        propertyId: PROP_ID,
        stayToken: checkout.stayToken,
        methodHint: 'gcash',
        idempotencyKey: 'pub-balance-1',
      });
      expect(balanceSession.amountCentavos).toBe(250000);
      expect(balanceSession.checkoutUrl).toContain('returnTo=');

      await invokeCallable<SimulateWebhookRequest, SimulateWebhookResponse>(
        'simulatePaymongoWebhook',
        {
          sessionId: balanceSession.sessionId,
          propertyId: PROP_ID,
          eventType: 'checkout_session.payment.paid',
        },
      );

      const stayFullyPaid = await invokeCallable<GetPublicStayRequest, GetPublicStayResponse>(
        'getPublicStayByToken',
        {
          propertyId: PROP_ID,
          stayToken: checkout.stayToken,
        },
      );
      expect(stayFullyPaid.paymentStatus).toBe('paid');
      expect(stayFullyPaid.paidCentavos).toBe(500000);
      expect(stayFullyPaid.balanceCentavos).toBe(0);
      expect(stayFullyPaid.payments).toHaveLength(2);
      expect(stayFullyPaid.payments.every((p) => p.status === 'paid')).toBe(true);
    },
  );

  it(
    'enforces maxGuests, past checkIn, and concurrent last-room contention via Promise.allSettled',
    { timeout: 60_000 },
    async () => {
      // Past checkIn rejected
      await expect(
        invokeCallable('createPublicBookingCheckout', {
          propertyId: PROP_ID,
          categoryId: 'cat_std',
          checkIn: '2026-12-07',
          checkOut: '2026-12-08',
          adults: 2,
          children: 0,
          guest: {
            fullName: 'Past Guest',
            email: 'past@example.ph',
            phone: '+639171111111',
          },
          methodHint: 'qrph',
          paymentOption: 'full',
          idempotencyKey: 'pub-past-1',
        }),
      ).rejects.toMatchObject({ status: 'INVALID_ARGUMENT' });

      // Exceeds maxGuests (cat_std maxGuests = 2)
      await expect(
        invokeCallable('createPublicBookingCheckout', {
          propertyId: PROP_ID,
          categoryId: 'cat_std',
          checkIn: '2026-12-08',
          checkOut: '2026-12-09',
          adults: 2,
          children: 1,
          guest: {
            fullName: 'Group Guest',
            email: 'group@example.ph',
            phone: '+639172222222',
          },
          methodHint: 'qrph',
          paymentOption: 'full',
          idempotencyKey: 'pub-cap-1',
        }),
      ).rejects.toMatchObject({ status: 'INVALID_ARGUMENT' });

      // Concurrent contention for cat_dlx (physicalRoomCount = 1)
      const [resA, resB] = await Promise.allSettled([
        invokeCallable<CreatePublicBookingCheckoutRequest, CreatePublicBookingCheckoutResponse>(
          'createPublicBookingCheckout',
          {
            propertyId: PROP_ID,
            categoryId: 'cat_dlx',
            checkIn: '2026-12-09',
            checkOut: '2026-12-10',
            adults: 2,
            children: 0,
            guest: {
              fullName: 'Guest Alpha',
              email: 'alpha@example.ph',
              phone: '+639173333333',
            },
            methodHint: 'qrph',
            paymentOption: 'full',
            idempotencyKey: 'pub-race-a',
          },
        ),
        invokeCallable<CreatePublicBookingCheckoutRequest, CreatePublicBookingCheckoutResponse>(
          'createPublicBookingCheckout',
          {
            propertyId: PROP_ID,
            categoryId: 'cat_dlx',
            checkIn: '2026-12-09',
            checkOut: '2026-12-10',
            adults: 2,
            children: 0,
            guest: {
              fullName: 'Guest Beta',
              email: 'beta@example.ph',
              phone: '+639174444444',
            },
            methodHint: 'gcash',
            paymentOption: 'full',
            idempotencyKey: 'pub-race-b',
          },
        ),
      ]);

      const fulfilled = [resA, resB].filter((r) => r.status === 'fulfilled');
      const rejected = [resA, resB].filter((r) => r.status === 'rejected');
      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      const err = (rejected[0] as PromiseRejectedResult).reason;
      expect(err).toBeInstanceOf(CallableInvokeError);
      expect((err as CallableInvokeError).status).toBe('FAILED_PRECONDITION');
    },
  );

  it(
    'cancels stay by token, releases availability, ignores late webhook on cancelled booking, and blocks checked-in cancellation',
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
          fullName: 'Cancel Guest',
          email: 'cancel@example.ph',
          phone: '+639175555555',
        },
        methodHint: 'qrph',
        paymentOption: 'full',
        idempotencyKey: 'pub-cancel-checkout',
      });

      const cancelRes = await invokeCallable<CancelPublicStayRequest, CancelPublicStayResponse>(
        'cancelPublicStayByToken',
        {
          propertyId: PROP_ID,
          stayToken: checkout.stayToken,
          idempotencyKey: 'pub-cancel-op-1',
        },
      );
      expect(cancelRes.status).toBe('cancelled');
      expect(cancelRes.releasedNights).toBe(2);
      expect(cancelRes.refundRequired).toBe(false);

      // Idempotent replay of cancel
      const cancelReplay = await invokeCallable<
        CancelPublicStayRequest,
        CancelPublicStayResponse
      >('cancelPublicStayByToken', {
        propertyId: PROP_ID,
        stayToken: checkout.stayToken,
        idempotencyKey: 'pub-cancel-op-1',
      });
      expect(cancelReplay.status).toBe('cancelled');
      expect(cancelReplay.releasedNights).toBe(2);

      // Availability sold is restored to 0
      const { db } = ensureAdminApp();
      const availSnap = await db
        .collection('properties')
        .doc(PROP_ID)
        .collection('availability')
        .doc('cat_dlx_2026-12-08')
        .get();
      expect(availSnap.data()?.sold).toBe(0);

      // Late paid webhook must NOT resurrect cancelled booking; logs audit entry
      const webhookBody = JSON.stringify({
        data: {
          id: 'evt_late_cancelled_booking',
          attributes: {
            type: 'checkout_session.payment.paid',
            data: {
              id: `cs_dev_${checkout.sessionId}`,
              attributes: {
                metadata: {
                  propertyId: PROP_ID,
                  sessionId: checkout.sessionId,
                  targetType: 'booking',
                  targetId: checkout.bookingId,
                },
              },
            },
          },
        },
      });
      const tsSec = Math.floor(Date.now() / 1000);
      const webhookRes = await fetch(`${FUNCTIONS_BASE_URL}/paymongoWebhook`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Paymongo-Signature': signPaymongoPayload(webhookBody, 'whsec_dev_emulator', tsSec),
        },
        body: webhookBody,
      });
      expect(webhookRes.status).toBe(200);

      const bookingSnap = await db
        .collection('properties')
        .doc(PROP_ID)
        .collection('bookings')
        .doc(checkout.bookingId)
        .get();
      expect(bookingSnap.data()?.status).toBe('cancelled');

      const lateAuditSnap = await db
        .collection('properties')
        .doc(PROP_ID)
        .collection('auditLogs')
        .where('action', '==', 'payment.late_after_booking_cancelled')
        .get();
      expect(lateAuditSnap.empty).toBe(false);

      // Checked-in booking cannot be cancelled via public stay token
      const frontDeskToken = await getEmulatorIdToken('staff_fd_pub', {
        role: 'front_desk',
        propertyId: PROP_ID,
      });
      const stay2 = await invokeCallable<
        CreatePublicBookingCheckoutRequest,
        CreatePublicBookingCheckoutResponse
      >('createPublicBookingCheckout', {
        propertyId: PROP_ID,
        categoryId: 'cat_dlx',
        checkIn: '2026-12-08',
        checkOut: '2026-12-09',
        adults: 1,
        children: 0,
        guest: {
          fullName: 'CheckedIn Guest',
          email: 'checkedin@example.ph',
          phone: '+639176666666',
        },
        methodHint: 'qrph',
        paymentOption: 'full',
        idempotencyKey: 'pub-checkin-checkout',
      });
      await invokeCallable<SimulateWebhookRequest, SimulateWebhookResponse>(
        'simulatePaymongoWebhook',
        {
          sessionId: stay2.sessionId,
          propertyId: PROP_ID,
          eventType: 'checkout_session.payment.paid',
        },
      );
      await invokeCallable(
        'moveRoom',
        { propertyId: PROP_ID, bookingId: stay2.bookingId, targetRoomId: 'room_201' },
        frontDeskToken,
      );
      await invokeCallable(
        'checkInBooking',
        { propertyId: PROP_ID, bookingId: stay2.bookingId },
        frontDeskToken,
      );

      await expect(
        invokeCallable('cancelPublicStayByToken', {
          propertyId: PROP_ID,
          stayToken: stay2.stayToken,
          idempotencyKey: 'pub-cancel-checkedin',
        }),
      ).rejects.toMatchObject({ status: 'FAILED_PRECONDITION' });

      // Public HTTP snapshot endpoint enforces Cache-Control + Staff-Only Room Visualization Firewall
      const snapshotRes = await fetch(
        `${FUNCTIONS_BASE_URL}/getPublicStorefrontSnapshot?propertyId=${PROP_ID}&checkIn=2026-12-08&checkOut=2026-12-10`,
      );
      expect(snapshotRes.status).toBe(200);
      expect(snapshotRes.headers.get('cache-control')).toContain('s-maxage=20');
      const snapshotBody = (await snapshotRes.json()) as {
        property: { id: string; name: string };
        categories: unknown[];
        availability: unknown[];
        ratePlans: unknown[];
      };
      expect(snapshotBody.property.id).toBe(PROP_ID);
      expect(snapshotBody.categories.length).toBeGreaterThanOrEqual(2);
      expect(snapshotBody.availability.length).toBeGreaterThan(0);
      const serializedSnapshot = JSON.stringify(snapshotBody);
      expect(serializedSnapshot).not.toMatch(/roomNumber|floorId|roomSchedules|stayTokenHash/i);
      expect(serializedSnapshot).not.toContain('checkedin@example.ph');
    },
  );

  it(
    'auto-seeds prop_demo_manila on an empty emulator in getPublicStorefrontSnapshot while keeping unknown property 404',
    { timeout: 60_000 },
    async () => {
      await clearEmulatorFirestore();

      const unknownRes = await fetch(
        `${FUNCTIONS_BASE_URL}/getPublicStorefrontSnapshot?propertyId=prop_does_not_exist&checkIn=2026-12-08&checkOut=2026-12-10`,
      );
      expect(unknownRes.status).toBe(404);

      const seededRes = await fetch(
        `${FUNCTIONS_BASE_URL}/getPublicStorefrontSnapshot?propertyId=${DEFAULT_PROPERTY_ID}&checkIn=2026-12-08&checkOut=2026-12-10`,
      );
      expect(seededRes.status).toBe(200);
      const body = (await seededRes.json()) as {
        property: { id: string; name: string; businessDate?: string };
        categories: unknown[];
        availability: unknown[];
        ratePlans: unknown[];
      };
      expect(body.property.id).toBe(DEFAULT_PROPERTY_ID);
      expect(body.property.businessDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(body.categories).toHaveLength(3);
      expect(body.ratePlans.length).toBeGreaterThanOrEqual(6);

      const serialized = JSON.stringify(body);
      expect(serialized).not.toMatch(/roomNumber|floorId|roomSchedules|stayTokenHash/i);
    },
  );

  it(
    'prices pre-booked add-ons authoritatively on the server, enforces idempotency hash, and propagates to stay portal & dev receipt',
    { timeout: 60_000 },
    async () => {
      const reqWithAddons: CreatePublicBookingCheckoutRequest = {
        propertyId: PROP_ID,
        categoryId: 'cat_std',
        checkIn: '2026-12-08',
        checkOut: '2026-12-10',
        adults: 2,
        children: 0,
        guest: {
          fullName: 'Gabriela Silang',
          email: 'gabriela@example.ph',
          phone: '+639179991122',
        },
        addOns: [
          { category: 'breakfast', quantity: 4 },
          { category: 'late_checkout', quantity: 1 },
        ],
        methodHint: 'gcash',
        paymentOption: 'deposit_50',
        idempotencyKey: 'pub-addons-checkout-1',
      };

      // airport_transfer must be rejected by server boundary validation
      await expect(
        invokeCallable('createPublicBookingCheckout', {
          ...reqWithAddons,
          addOns: [
            {
              category: 'airport_transfer' as unknown as 'breakfast',
              quantity: 1,
            },
          ],
          idempotencyKey: 'pub-addons-rejected-trip',
        }),
      ).rejects.toMatchObject({ status: 'INVALID_ARGUMENT' });

      const checkout = await invokeCallable<
        CreatePublicBookingCheckoutRequest,
        CreatePublicBookingCheckoutResponse
      >('createPublicBookingCheckout', reqWithAddons);

      expect(checkout.roomSubtotalCentavos).toBe(500000);
      expect(checkout.extrasTotalCentavos).toBe(200000);
      expect(checkout.totalCentavos).toBe(700000);
      expect(checkout.checkoutAmountCentavos).toBe(350000);
      expect(checkout.folioExtras).toHaveLength(2);

      // Mismatched add-ons on the same idempotencyKey must be rejected
      await expect(
        invokeCallable('createPublicBookingCheckout', {
          ...reqWithAddons,
          addOns: [{ category: 'breakfast', quantity: 1 }],
        }),
      ).rejects.toMatchObject({ status: 'FAILED_PRECONDITION' });

      const { db } = ensureAdminApp();
      const txSnap = await db
        .collection('properties')
        .doc(PROP_ID)
        .collection('transactions')
        .where('bookingId', '==', checkout.bookingId)
        .get();
      const txs = txSnap.docs.map((d) => d.data());
      expect(txs.some((t) => t.type === 'stay_charge' && t.amountCentavos === 500000)).toBe(true);
      expect(txs.filter((t) => t.type === 'folio_extra')).toHaveLength(2);

      await invokeCallable<SimulateWebhookRequest, SimulateWebhookResponse>(
        'simulatePaymongoWebhook',
        {
          sessionId: checkout.sessionId,
          propertyId: PROP_ID,
          eventType: 'checkout_session.payment.paid',
        },
      );

      const stay = await invokeCallable<GetPublicStayRequest, GetPublicStayResponse>(
        'getPublicStayByToken',
        { propertyId: PROP_ID, stayToken: checkout.stayToken },
      );
      expect(stay.extrasTotalCentavos).toBe(200000);
      expect(stay.totalCentavos).toBe(700000);
      expect(stay.paidCentavos).toBe(350000);
      expect(stay.folioExtras).toHaveLength(2);

      const devSession = await invokeCallable<
        GetDevPaymentSessionRequest,
        GetDevPaymentSessionResponse
      >('getDevPaymentSession', { propertyId: PROP_ID, sessionId: checkout.sessionId });
      expect(devSession.extrasTotalCentavos).toBe(200000);
      expect(devSession.folioExtras).toHaveLength(2);
    },
  );
});
