import { beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  CancelPublicStayRequest,
  CancelPublicStayResponse,
  CreateBookingRequest,
  CreateBookingResponse,
  CreateHoldRequest,
  CreateHoldResponse,
  CreatePaymentSessionRequest,
  CreatePaymentSessionResponse,
  CreatePublicBookingCheckoutRequest,
  CreatePublicBookingCheckoutResponse,
  GetPublicStayRequest,
  GetPublicStayResponse,
  ModifyBookingDatesRequest,
  ModifyBookingDatesResponse,
  MoveRoomRequest,
  MoveRoomResponse,
  RefundBookingPaymentRequest,
  RefundBookingPaymentResponse,
  SimulateWebhookRequest,
  SimulateWebhookResponse,
} from '@hms/domain';
import { deliverOutboxItem } from '../src/notifications/outbox';
import {
  clearEmulatorFirestore,
  ensureAdminApp,
  getEmulatorIdToken,
  invokeCallable,
  seedMinimalProperty,
} from './helpers';

const PROP_ID = 'prop_test_wave2';
const BUSINESS_DATE = '2026-12-08';

describe('Wave 2: PayMongo Financial Ledger, Refunds, Date Modifications, Policies & Outbox', () => {
  let frontDeskToken: string;
  let adminToken: string;

  beforeEach(async () => {
    await clearEmulatorFirestore();
    await seedMinimalProperty(PROP_ID, BUSINESS_DATE);
    frontDeskToken = await getEmulatorIdToken('staff_fd_w2', {
      role: 'front_desk',
      propertyId: PROP_ID,
    });
    adminToken = await getEmulatorIdToken('staff_admin_w2', {
      role: 'admin',
      propertyId: PROP_ID,
    });
  });

  it(
    'records integer-centavo ledger entries on booking, payment, moveRoom (complimentary vs reprice), modifyBookingDates, and refunds',
    { timeout: 120_000 },
    async () => {
      const bk1 = await invokeCallable<CreateBookingRequest, CreateBookingResponse>(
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
            fullName: 'Ledger Guest',
            email: 'ledger@example.ph',
            phone: '+639171112233',
          },
          source: 'front_desk',
          pendingPayment: true,
          idempotencyKey: 'w2-bk-1',
        },
        frontDeskToken,
      );

      const sess1 = await invokeCallable<CreatePaymentSessionRequest, CreatePaymentSessionResponse>(
        'createPaymentSession',
        {
          propertyId: PROP_ID,
          targetType: 'booking',
          targetId: bk1.bookingId,
          methodHint: 'qrph',
          idempotencyKey: 'w2-sess-1',
        },
        frontDeskToken,
      );

      await invokeCallable<SimulateWebhookRequest, SimulateWebhookResponse>(
        'simulatePaymongoWebhook',
        {
          propertyId: PROP_ID,
          sessionId: sess1.sessionId,
          eventType: 'checkout_session.payment.paid',
        },
      );

      // Complimentary upgrade to cat_dlx keeps totalCentavos = 500000
      const moveComp = await invokeCallable<MoveRoomRequest, MoveRoomResponse>(
        'moveRoom',
        {
          propertyId: PROP_ID,
          bookingId: bk1.bookingId,
          targetRoomId: 'room_201',
          pricingMode: 'complimentary_upgrade',
          idempotencyKey: 'w2-move-comp',
        },
        frontDeskToken,
      );
      expect(moveComp.categoryId).toBe('cat_dlx');

      const { db } = ensureAdminApp();
      const txSnap1 = await db
        .collection('properties')
        .doc(PROP_ID)
        .collection('transactions')
        .where('bookingId', '==', bk1.bookingId)
        .get();
      const types1 = txSnap1.docs.map((d) => d.data().type);
      expect(types1).toContain('stay_charge');
      expect(types1).toContain('paymongo_payment');
      expect(types1).toContain('complimentary_upgrade');

      // Reprice moveRoom on a separate booking updates totalCentavos and adds upgrade_delta
      const bk2 = await invokeCallable<CreateBookingRequest, CreateBookingResponse>(
        'createBooking',
        {
          propertyId: PROP_ID,
          categoryId: 'cat_std',
          roomId: 'room_102',
          checkIn: '2026-12-10',
          checkOut: '2026-12-11',
          adults: 2,
          children: 0,
          guest: {
            fullName: 'Reprice Guest',
            email: 'reprice@example.ph',
            phone: '+639172223344',
          },
          source: 'front_desk',
          idempotencyKey: 'w2-bk-2',
        },
        frontDeskToken,
      );
      // 2026-12-10 is rc_peak_std (320,000) -> cat_dlx (400,000), delta = +80,000
      const moveReprice = await invokeCallable<MoveRoomRequest, MoveRoomResponse>(
        'moveRoom',
        {
          propertyId: PROP_ID,
          bookingId: bk2.bookingId,
          targetRoomId: 'room_201',
          pricingMode: 'reprice',
          idempotencyKey: 'w2-move-reprice',
        },
        frontDeskToken,
      );
      expect(moveReprice.totalCentavos).toBe(400000);
      expect(moveReprice.balanceCentavos).toBe(400000);

      // modifyBookingDates on bk1: shift & extend from 2026-12-08..10 -> 2026-12-09..12
      // Wait: room_201 on 2026-12-10 is occupied by bk2! Move bk2 off or test modifyBookingDates on a clean room:
      // Cancel bk2 first so room_201 is free on 2026-12-10..12
      await invokeCallable(
        'cancelBooking',
        { propertyId: PROP_ID, bookingId: bk2.bookingId },
        frontDeskToken,
      );

      // Roll inventory for 12-11..12 so cat_dlx exists, or fallback handles it
      const mod1 = await invokeCallable<ModifyBookingDatesRequest, ModifyBookingDatesResponse>(
        'modifyBookingDates',
        {
          propertyId: PROP_ID,
          bookingId: bk1.bookingId,
          newCheckIn: '2026-12-09',
          newCheckOut: '2026-12-12',
          idempotencyKey: 'w2-mod-1',
        },
        frontDeskToken,
      );
      expect(mod1.nights).toBe(3);
      expect(mod1.totalCentavos).toBe(1200000);
      expect(mod1.balanceCentavos).toBe(700000);

      // Idempotent replay of modifyBookingDates
      const modReplay = await invokeCallable<ModifyBookingDatesRequest, ModifyBookingDatesResponse>(
        'modifyBookingDates',
        {
          propertyId: PROP_ID,
          bookingId: bk1.bookingId,
          newCheckIn: '2026-12-09',
          newCheckOut: '2026-12-12',
          idempotencyKey: 'w2-mod-1',
        },
        frontDeskToken,
      );
      expect(modReplay).toEqual(mod1);

      // Dropped night 2026-12-08 must be released
      const sched08 = await db
        .doc(`properties/${PROP_ID}/roomSchedules/room_201_2026-12-08`)
        .get();
      expect(sched08.exists).toBe(false);

      // Shorten back to 1 night (2026-12-10..11, 400000) -> credit delta 800000
      const modShort = await invokeCallable<ModifyBookingDatesRequest, ModifyBookingDatesResponse>(
        'modifyBookingDates',
        {
          propertyId: PROP_ID,
          bookingId: bk1.bookingId,
          newCheckIn: '2026-12-10',
          newCheckOut: '2026-12-11',
          idempotencyKey: 'w2-mod-short',
        },
        frontDeskToken,
      );
      expect(modShort.totalCentavos).toBe(400000);
      expect(modShort.balanceCentavos).toBe(0);

      // Refunds: front_desk denied, admin allowed (partial -> full -> over-refund rejected)
      await expect(
        invokeCallable<RefundBookingPaymentRequest, RefundBookingPaymentResponse>(
          'refundBookingPayment',
          {
            propertyId: PROP_ID,
            bookingId: bk1.bookingId,
            paymentSessionId: sess1.sessionId,
            amountCentavos: 200000,
            reason: 'Shortened stay partial refund',
            idempotencyKey: 'w2-ref-denied',
          },
          frontDeskToken,
        ),
      ).rejects.toMatchObject({ status: 'PERMISSION_DENIED' });

      const ref1 = await invokeCallable<RefundBookingPaymentRequest, RefundBookingPaymentResponse>(
        'refundBookingPayment',
        {
          propertyId: PROP_ID,
          bookingId: bk1.bookingId,
          paymentSessionId: sess1.sessionId,
          amountCentavos: 200000,
          reason: 'Shortened stay partial refund',
          idempotencyKey: 'w2-ref-1',
        },
        adminToken,
      );
      expect(ref1.refundedCentavos).toBe(200000);
      expect(ref1.paymentStatus).toBe('partially_paid');

      const refundTxSnap = await db
        .collection('properties')
        .doc(PROP_ID)
        .collection('transactions')
        .where('bookingId', '==', bk1.bookingId)
        .where('type', '==', 'paymongo_refund')
        .get();
      expect(refundTxSnap.empty).toBe(false);
      expect(refundTxSnap.docs.every((d) => d.data().direction === 'debit')).toBe(true);

      const ref1Replay = await invokeCallable<
        RefundBookingPaymentRequest,
        RefundBookingPaymentResponse
      >(
        'refundBookingPayment',
        {
          propertyId: PROP_ID,
          bookingId: bk1.bookingId,
          paymentSessionId: sess1.sessionId,
          amountCentavos: 200000,
          reason: 'Shortened stay partial refund',
          idempotencyKey: 'w2-ref-1',
        },
        adminToken,
      );
      expect(ref1Replay).toEqual(ref1);

      const ref2 = await invokeCallable<RefundBookingPaymentRequest, RefundBookingPaymentResponse>(
        'refundBookingPayment',
        {
          propertyId: PROP_ID,
          bookingId: bk1.bookingId,
          paymentSessionId: sess1.sessionId,
          amountCentavos: 300000,
          reason: 'Full remainder refund',
          idempotencyKey: 'w2-ref-2',
        },
        adminToken,
      );
      expect(ref2.refundedCentavos).toBe(500000);
      expect(ref2.paymentStatus).toBe('refunded');

      await expect(
        invokeCallable<RefundBookingPaymentRequest, RefundBookingPaymentResponse>(
          'refundBookingPayment',
          {
            propertyId: PROP_ID,
            bookingId: bk1.bookingId,
            paymentSessionId: sess1.sessionId,
            amountCentavos: 10000,
            reason: 'Exceeds net paid',
            idempotencyKey: 'w2-ref-over',
          },
          adminToken,
        ),
      ).rejects.toMatchObject({ status: 'FAILED_PRECONDITION' });
    },
  );

  it(
    'enforces property cancellationPolicy cutoff in cancelPublicStayByToken and processes hold_converted outbox items with claim fencing',
    { timeout: 120_000 },
    async () => {
      const { db } = ensureAdminApp();
      await db
        .collection('properties')
        .doc(PROP_ID)
        .update({
          cancellationPolicy: {
            freeCancelHoursBeforeCheckIn: 24,
            allowGuestSelfCancelAfterCutoff: false,
          },
        });

      // Same-day check-in (inside 24h cutoff relative to Manila 2026-12-08 14:00) -> blocked
      // Use far-past check-in? Wait: businessDate is 2026-12-08, real wall clock is 2026-12-08T09:xx+08:00,
      // so 2026-12-08 14:00 Manila is only ~4-5 hours away (< 24h)!
      const sameDayCheckout = await invokeCallable<
        CreatePublicBookingCheckoutRequest,
        CreatePublicBookingCheckoutResponse
      >('createPublicBookingCheckout', {
        propertyId: PROP_ID,
        categoryId: 'cat_dlx',
        checkIn: '2026-12-08',
        checkOut: '2026-12-09',
        adults: 2,
        children: 0,
        guest: {
          fullName: 'Cutoff Blocked Guest',
          email: 'cutoff@example.ph',
          phone: '+639174445566',
        },
        methodHint: 'qrph',
        paymentOption: 'full',
        idempotencyKey: 'w2-cutoff-1',
      });

      const stayBlocked = await invokeCallable<GetPublicStayRequest, GetPublicStayResponse>(
        'getPublicStayByToken',
        { propertyId: PROP_ID, stayToken: sameDayCheckout.stayToken },
      );
      expect(stayBlocked.canCancel).toBe(false);
      expect(stayBlocked.cancellationPolicy?.freeCancelHoursBeforeCheckIn).toBe(24);
      expect(typeof stayBlocked.freeCancelDeadlineMs).toBe('number');

      await expect(
        invokeCallable<CancelPublicStayRequest, CancelPublicStayResponse>(
          'cancelPublicStayByToken',
          {
            propertyId: PROP_ID,
            stayToken: sameDayCheckout.stayToken,
            idempotencyKey: 'w2-cancel-blocked',
          },
        ),
      ).rejects.toMatchObject({ status: 'FAILED_PRECONDITION' });

      // Future check-in (2026-12-12 -> > 24h away) -> self-cancel allowed
      const futureCheckout = await invokeCallable<
        CreatePublicBookingCheckoutRequest,
        CreatePublicBookingCheckoutResponse
      >('createPublicBookingCheckout', {
        propertyId: PROP_ID,
        categoryId: 'cat_std',
        checkIn: '2026-12-12',
        checkOut: '2026-12-13',
        adults: 1,
        children: 0,
        guest: {
          fullName: 'Future Cancel Guest',
          email: 'future@example.ph',
          phone: '+639175556677',
        },
        methodHint: 'qrph',
        paymentOption: 'full',
        idempotencyKey: 'w2-future-1',
      });

      const stayAllowed = await invokeCallable<GetPublicStayRequest, GetPublicStayResponse>(
        'getPublicStayByToken',
        { propertyId: PROP_ID, stayToken: futureCheckout.stayToken },
      );
      expect(stayAllowed.canCancel).toBe(true);

      const cancelOk = await invokeCallable<CancelPublicStayRequest, CancelPublicStayResponse>(
        'cancelPublicStayByToken',
        {
          propertyId: PROP_ID,
          stayToken: futureCheckout.stayToken,
          idempotencyKey: 'w2-cancel-ok',
        },
      );
      expect(cancelOk.status).toBe('cancelled');

      // Transactional outbox on hold conversion + claim fencing
      const hold = await invokeCallable<CreateHoldRequest, CreateHoldResponse>(
        'createHold',
        {
          propertyId: PROP_ID,
          categoryId: 'cat_std',
          roomId: 'room_101',
          checkIn: '2026-12-14',
          checkOut: '2026-12-15',
          channel: 'messenger',
          guestName: 'Outbox Hold Guest',
          guestContact: 'fb:outbox.guest',
          ttlMinutes: 30,
          idempotencyKey: 'w2-hold-outbox',
        },
        frontDeskToken,
      );

      await invokeCallable<SimulateWebhookRequest, SimulateWebhookResponse>(
        'simulatePaymongoWebhook',
        {
          propertyId: PROP_ID,
          sessionId: hold.paymentSessionId,
          eventType: 'checkout_session.payment.paid',
        },
      );

      const outboxSnap = await db
        .collection('properties')
        .doc(PROP_ID)
        .collection('notificationOutbox')
        .where('eventType', '==', 'hold_converted')
        .get();
      expect(outboxSnap.empty).toBe(false);
      const outboxDoc = outboxSnap.docs[0]!;
      expect(outboxDoc.data().confirmationCode).toMatch(/^[0-9A-HJKMNP-TV-Z]{6}$/);

      const [r1, r2] = await Promise.all([
        deliverOutboxItem(PROP_ID, outboxDoc.id),
        deliverOutboxItem(PROP_ID, outboxDoc.id),
      ]);
      expect([r1, r2].every((r) => r === 'sent' || r === 'skipped')).toBe(true);
      expect([r1, r2].filter((r) => r === 'sent').length).toBeLessThanOrEqual(1);

      await vi.waitFor(
        async () => {
          const snap = await outboxDoc.ref.get();
          expect(snap.data()?.status).toBe('sent');
        },
        { timeout: 5000, interval: 100 },
      );

      const outboxAfter = await outboxDoc.ref.get();
      expect(outboxAfter.data()?.attemptCount).toBe(1);
      expect(outboxAfter.data()?.deliveryPayload).toBeNull();
      expect(await deliverOutboxItem(PROP_ID, outboxDoc.id)).toBe('skipped');
    },
  );

  it(
    'enforces per-session refund cap, guards booking_confirmed outbox until paid, and keeps late cancelled payments refundable',
    { timeout: 120_000 },
    async () => {
      const { db } = ensureAdminApp();

      // 1. pendingPayment booking must not emit booking_confirmed until webhook marks paid
      const pendingBk = await invokeCallable<CreateBookingRequest, CreateBookingResponse>(
        'createBooking',
        {
          propertyId: PROP_ID,
          categoryId: 'cat_std',
          roomId: 'room_101',
          checkIn: '2026-12-10',
          checkOut: '2026-12-12',
          adults: 2,
          children: 0,
          guest: {
            fullName: 'Two Session Guest',
            email: 'twosess@example.ph',
            phone: '+639171112233',
          },
          source: 'front_desk',
          pendingPayment: true,
          idempotencyKey: 'w2-rem-pending-bk',
        },
        frontDeskToken,
      );
      expect(pendingBk.status).toBe('pending_payment');

      const outboxWhilePending = await db
        .collection('properties')
        .doc(PROP_ID)
        .collection('notificationOutbox')
        .where('bookingId', '==', pendingBk.bookingId)
        .where('eventType', '==', 'booking_confirmed')
        .get();
      expect(outboxWhilePending.empty).toBe(true);

      // Split total (500000) across two PayMongo sessions: 200000 and 300000
      const sessA = await invokeCallable<CreatePaymentSessionRequest, CreatePaymentSessionResponse>(
        'createPaymentSession',
        {
          propertyId: PROP_ID,
          targetType: 'booking',
          targetId: pendingBk.bookingId,
          methodHint: 'qrph',
          amountCentavos: 200000,
          idempotencyKey: 'w2-rem-sess-a',
        },
        frontDeskToken,
      );
      const sessB = await invokeCallable<CreatePaymentSessionRequest, CreatePaymentSessionResponse>(
        'createPaymentSession',
        {
          propertyId: PROP_ID,
          targetType: 'booking',
          targetId: pendingBk.bookingId,
          methodHint: 'gcash',
          amountCentavos: 300000,
          idempotencyKey: 'w2-rem-sess-b',
        },
        frontDeskToken,
      );

      await invokeCallable<SimulateWebhookRequest, SimulateWebhookResponse>(
        'simulatePaymongoWebhook',
        {
          propertyId: PROP_ID,
          sessionId: sessA.sessionId,
          eventType: 'checkout_session.payment.paid',
        },
      );

      const outboxAfterFirstPay = await db
        .collection('properties')
        .doc(PROP_ID)
        .collection('notificationOutbox')
        .where('bookingId', '==', pendingBk.bookingId)
        .where('eventType', '==', 'booking_confirmed')
        .get();
      expect(outboxAfterFirstPay.empty).toBe(false);

      await invokeCallable<SimulateWebhookRequest, SimulateWebhookResponse>(
        'simulatePaymongoWebhook',
        {
          propertyId: PROP_ID,
          sessionId: sessB.sessionId,
          eventType: 'checkout_session.payment.paid',
        },
      );

      // 2. Per-session refund cap: sessA only captured 200000, so 250000 must fail
      await expect(
        invokeCallable<RefundBookingPaymentRequest, RefundBookingPaymentResponse>(
          'refundBookingPayment',
          {
            propertyId: PROP_ID,
            bookingId: pendingBk.bookingId,
            paymentSessionId: sessA.sessionId,
            amountCentavos: 250000,
            reason: 'Exceeds session A capture',
            idempotencyKey: 'w2-rem-cap-fail',
          },
          adminToken,
        ),
      ).rejects.toMatchObject({ status: 'FAILED_PRECONDITION' });

      const refA = await invokeCallable<RefundBookingPaymentRequest, RefundBookingPaymentResponse>(
        'refundBookingPayment',
        {
          propertyId: PROP_ID,
          bookingId: pendingBk.bookingId,
          paymentSessionId: sessA.sessionId,
          amountCentavos: 200000,
          reason: 'Refund session A',
          idempotencyKey: 'w2-rem-cap-ok',
        },
        adminToken,
      );
      expect(refA.refundedCentavos).toBe(200000);
      expect(refA.paymentStatus).toBe('partially_paid');

      const sessAAfter = await db
        .collection('properties')
        .doc(PROP_ID)
        .collection('paymentSessions')
        .doc(sessA.sessionId)
        .get();
      expect(sessAAfter.data()?.refundedCentavos).toBe(200000);
      expect(sessAAfter.data()?.paymongoPaymentId).toMatch(/^pay_dev_/);

      // 3. Late webhook on cancelled booking preserves cancelled status but records paidCentavos + paymongo_payment and allows refund
      const lateCheckout = await invokeCallable<
        CreatePublicBookingCheckoutRequest,
        CreatePublicBookingCheckoutResponse
      >('createPublicBookingCheckout', {
        propertyId: PROP_ID,
        categoryId: 'cat_std',
        checkIn: '2026-12-13',
        checkOut: '2026-12-14',
        adults: 2,
        children: 0,
        guest: {
          fullName: 'Late Cancelled Guest',
          email: 'latecancel@example.ph',
          phone: '+639179998877',
        },
        methodHint: 'qrph',
        paymentOption: 'full',
        idempotencyKey: 'w2-rem-late-pub',
      });

      await invokeCallable<CancelPublicStayRequest, CancelPublicStayResponse>(
        'cancelPublicStayByToken',
        {
          propertyId: PROP_ID,
          stayToken: lateCheckout.stayToken,
          idempotencyKey: 'w2-rem-late-cancel',
        },
      );

      await invokeCallable<SimulateWebhookRequest, SimulateWebhookResponse>(
        'simulatePaymongoWebhook',
        {
          propertyId: PROP_ID,
          sessionId: lateCheckout.sessionId,
          eventType: 'checkout_session.payment.paid',
        },
      );

      const cancelledSnap = await db
        .collection('properties')
        .doc(PROP_ID)
        .collection('bookings')
        .doc(lateCheckout.bookingId)
        .get();
      expect(cancelledSnap.data()?.status).toBe('cancelled');
      expect(cancelledSnap.data()?.paidCentavos).toBe(lateCheckout.checkoutAmountCentavos);

      const lateRefund = await invokeCallable<
        RefundBookingPaymentRequest,
        RefundBookingPaymentResponse
      >(
        'refundBookingPayment',
        {
          propertyId: PROP_ID,
          bookingId: lateCheckout.bookingId,
          paymentSessionId: lateCheckout.sessionId,
          amountCentavos: lateCheckout.checkoutAmountCentavos,
          reason: 'Refund late capture after cancel',
          idempotencyKey: 'w2-rem-late-refund',
        },
        adminToken,
      );
      expect(lateRefund.refundedCentavos).toBe(lateCheckout.checkoutAmountCentavos);
      expect(lateRefund.paymentStatus).toBe('refunded');
    },
  );
});
