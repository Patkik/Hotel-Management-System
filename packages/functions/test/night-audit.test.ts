import { beforeEach, describe, expect, it } from 'vitest';
import type {
  AddFolioExtraRequest,
  AddFolioExtraResponse,
  AdjustFolioExtraRequest,
  AdjustFolioExtraResponse,
  BookingActionRequest,
  BookingActionResponse,
  CloseNightAuditRequest,
  CloseNightAuditResponse,
  CreateBookingRequest,
  CreateBookingResponse,
  CreateHoldRequest,
  CreateHoldResponse,
  CreatePaymentSessionRequest,
  CreatePaymentSessionResponse,
  CreatePublicBookingCheckoutRequest,
  CreatePublicBookingCheckoutResponse,
  ExtendStayRequest,
  ExtendStayResponse,
  GetNightAuditPreviewRequest,
  GetNightAuditPreviewResponse,
  ModifyBookingDatesRequest,
  ModifyBookingDatesResponse,
  MoveRoomRequest,
  MoveRoomResponse,
  RecordPhysicalKeyEventRequest,
  RecordPhysicalKeyEventResponse,
  RefundBookingPaymentRequest,
  RefundBookingPaymentResponse,
  SetRoomMaintenanceBlockRequest,
  SetRoomMaintenanceBlockResponse,
  SimulateWebhookRequest,
  SimulateWebhookResponse,
} from '@hms/domain';
import {
  clearEmulatorFirestore,
  ensureAdminApp,
  getEmulatorIdToken,
  invokeCallable,
  seedMinimalProperty,
} from './helpers';

const PROP_ID = 'prop_test_night_audit';
const BUSINESS_DATE = '2026-12-08';

describe('R2 Night Audit, Shift Close & Locked Business Day Guard', () => {
  let frontDeskToken: string;
  let adminToken: string;
  let housekeepingToken: string;

  beforeEach(async () => {
    await clearEmulatorFirestore();
    await seedMinimalProperty(PROP_ID, BUSINESS_DATE);
    frontDeskToken = await getEmulatorIdToken('staff_fd_na', {
      role: 'front_desk',
      propertyId: PROP_ID,
    });
    adminToken = await getEmulatorIdToken('staff_admin_na', {
      role: 'admin',
      propertyId: PROP_ID,
    });
    housekeepingToken = await getEmulatorIdToken('staff_hk_na', {
      role: 'housekeeping',
      propertyId: PROP_ID,
    });
  });

  it('generates preview with no-shows, unsettled check-outs, and complete Z-reading totals, then closes & locks business day with inventory rollover', async () => {
    // 1. Confirmed arrival on 2026-12-08 (will be marked no-show at close)
    const noShowBooking = await invokeCallable<CreateBookingRequest, CreateBookingResponse>(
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
          fullName: 'NoShow Arrival',
          email: 'noshow@casamabini.ph',
          phone: '+639171110001',
        },
        source: 'front_desk',
        idempotencyKey: 'idem-na-bk1',
      },
      frontDeskToken,
    );

    // 2. Checked-in & checked-out booking with unpaid extra (unsettled checked-out balance)
    const unsettledBooking = await invokeCallable<CreateBookingRequest, CreateBookingResponse>(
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
          fullName: 'Unsettled Guest',
          email: 'unsettled@casamabini.ph',
          phone: '+639171110002',
        },
        source: 'walk_in',
        idempotencyKey: 'idem-na-bk2',
      },
      frontDeskToken,
    );

    const session = await invokeCallable<CreatePaymentSessionRequest, CreatePaymentSessionResponse>(
      'createPaymentSession',
      {
        propertyId: PROP_ID,
        targetType: 'booking',
        targetId: unsettledBooking.bookingId,
        methodHint: 'gcash',
        amountCentavos: 250_000,
        idempotencyKey: 'idem-na-pay-2',
      },
      frontDeskToken,
    );
    await invokeCallable<SimulateWebhookRequest, SimulateWebhookResponse>(
      'simulatePaymongoWebhook',
      {
        sessionId: session.sessionId,
        propertyId: PROP_ID,
        eventType: 'checkout_session.payment.paid',
      },
    );

    await invokeCallable<AddFolioExtraRequest, AddFolioExtraResponse>(
      'addFolioExtra',
      {
        propertyId: PROP_ID,
        bookingId: unsettledBooking.bookingId,
        category: 'minibar',
        label: 'Minibar',
        unitPriceCentavos: 20_000,
        quantity: 1,
        idempotencyKey: 'idem-na-extra-2',
      },
      frontDeskToken,
    );

    await invokeCallable<BookingActionRequest, BookingActionResponse>(
      'checkInBooking',
      { propertyId: PROP_ID, bookingId: unsettledBooking.bookingId, idempotencyKey: 'idem-na-ci-2' },
      frontDeskToken,
    );
    await invokeCallable<BookingActionRequest, BookingActionResponse>(
      'checkOutBooking',
      { propertyId: PROP_ID, bookingId: unsettledBooking.bookingId, idempotencyKey: 'idem-na-co-2' },
      frontDeskToken,
    );

    // 3. In-house checked-in guest on Deluxe room_201
    const inHouseBooking = await invokeCallable<CreateBookingRequest, CreateBookingResponse>(
      'createBooking',
      {
        propertyId: PROP_ID,
        categoryId: 'cat_dlx',
        roomId: 'room_201',
        checkIn: '2026-12-08',
        checkOut: '2026-12-10',
        adults: 2,
        children: 0,
        guest: {
          fullName: 'InHouse Guest',
          email: 'inhouse@casamabini.ph',
          phone: '+639171110003',
        },
        source: 'front_desk',
        idempotencyKey: 'idem-na-bk3',
      },
      frontDeskToken,
    );
    await invokeCallable<BookingActionRequest, BookingActionResponse>(
      'checkInBooking',
      { propertyId: PROP_ID, bookingId: inHouseBooking.bookingId, idempotencyKey: 'idem-na-ci-3' },
      frontDeskToken,
    );

    // Preview Night Audit
    const preview = await invokeCallable<GetNightAuditPreviewRequest, GetNightAuditPreviewResponse>(
      'getNightAuditPreview',
      { propertyId: PROP_ID, businessDate: BUSINESS_DATE },
      frontDeskToken,
    );

    expect(preview.status).toBe('open');
    expect(preview.businessDate).toBe(BUSINESS_DATE);
    expect(preview.noShowCandidates.map((c) => c.bookingId)).toContain(noShowBooking.bookingId);
    expect(preview.unsettledCheckedOuts.map((u) => u.bookingId)).toEqual([
      unsettledBooking.bookingId,
    ]);
    expect(preview.unsettledCheckedOuts[0]?.balanceCentavos).toBe(20_000);
    expect(preview.flashReport.roomChargesCentavos).toBe(500_000 + 250_000 + 800_000);
    expect(preview.flashReport.folioExtrasCentavos).toBe(20_000);
    expect(preview.flashReport.totalChargesCentavos).toBe(1_570_000);
    expect(preview.flashReport.paymentsByMethod.gcash).toBe(250_000);
    expect(preview.flashReport.grossPaymentsCentavos).toBe(250_000);
    expect(preview.flashReport.netCollectionsCentavos).toBe(250_000);
    expect(preview.flashReport.occupiedRooms).toBe(1);
    expect(preview.flashReport.unsettledCheckedOutCount).toBe(1);
    expect(preview.flashReport.unsettledCheckedOutTotalCentavos).toBe(20_000);

    // Close Night Audit marking noShowBooking as no_show (even with duplicate ID in request)
    const closed = await invokeCallable<CloseNightAuditRequest, CloseNightAuditResponse>(
      'closeNightAudit',
      {
        propertyId: PROP_ID,
        businessDate: BUSINESS_DATE,
        markNoShowBookingIds: [noShowBooking.bookingId, noShowBooking.bookingId],
        horizonDays: 15,
        idempotencyKey: 'idem-na-close-1',
      },
      frontDeskToken,
    );

    expect(closed.status).toBe('locked');
    expect(closed.closedBusinessDate).toBe('2026-12-08');
    expect(closed.nextBusinessDate).toBe('2026-12-09');
    expect(closed.markedNoShowBookingIds).toEqual([noShowBooking.bookingId]);
    expect(closed.unsettledCheckedOutCount).toBe(1);
    expect(closed.unsettledCheckedOutTotalCentavos).toBe(20_000);
    expect(closed.rolloverMaterializedDocs).toBeGreaterThan(0);
    expect(closed.auditDay.flashReport.noShowCount).toBe(1);

    // Idempotent replay returns exact same response
    const replay = await invokeCallable<CloseNightAuditRequest, CloseNightAuditResponse>(
      'closeNightAudit',
      {
        propertyId: PROP_ID,
        businessDate: BUSINESS_DATE,
        markNoShowBookingIds: [noShowBooking.bookingId, noShowBooking.bookingId],
        horizonDays: 15,
        idempotencyKey: 'idem-na-close-1',
      },
      frontDeskToken,
    );
    expect(replay.nextBusinessDate).toBe('2026-12-09');

    // Verify Firestore state: property.businessDate advanced, roomSchedules released for no-show, availability.sold decremented, rollover docs created
    const { db } = ensureAdminApp();
    const propSnap = await db.collection('properties').doc(PROP_ID).get();
    expect(propSnap.data()?.businessDate).toBe('2026-12-09');

    const nsSnap = await db
      .collection('properties')
      .doc(PROP_ID)
      .collection('bookings')
      .doc(noShowBooking.bookingId)
      .get();
    expect(nsSnap.data()?.status).toBe('no_show');

    const nsSched = await db
      .collection('properties')
      .doc(PROP_ID)
      .collection('roomSchedules')
      .doc('room_101_2026-12-08')
      .get();
    expect(nsSched.exists).toBe(false);

    const avail08 = await db
      .collection('properties')
      .doc(PROP_ID)
      .collection('availability')
      .doc('cat_std_2026-12-08')
      .get();
    expect(avail08.data()?.sold).toBe(0);

    const rolledAvail = await db
      .collection('properties')
      .doc(PROP_ID)
      .collection('availability')
      .doc('cat_std_2026-12-23')
      .get();
    expect(rolledAvail.exists).toBe(true);

    // Re-closing locked day fails
    await expect(
      invokeCallable<CloseNightAuditRequest, CloseNightAuditResponse>(
        'closeNightAudit',
        {
          propertyId: PROP_ID,
          businessDate: BUSINESS_DATE,
          idempotencyKey: 'idem-na-close-2',
        },
        frontDeskToken,
      ),
    ).rejects.toMatchObject({ status: 'FAILED_PRECONDITION' });

    // Preview on locked day returns persisted lockedAuditDay
    const lockedPreview = await invokeCallable<
      GetNightAuditPreviewRequest,
      GetNightAuditPreviewResponse
    >('getNightAuditPreview', { propertyId: PROP_ID, businessDate: BUSINESS_DATE }, frontDeskToken);
    expect(lockedPreview.status).toBe('locked');
    expect(lockedPreview.lockedAuditDay?.businessDate).toBe(BUSINESS_DATE);

    // Housekeeping denied on night audit endpoints
    await expect(
      invokeCallable<GetNightAuditPreviewRequest, GetNightAuditPreviewResponse>(
        'getNightAuditPreview',
        { propertyId: PROP_ID, businessDate: '2026-12-09' },
        housekeepingToken,
      ),
    ).rejects.toMatchObject({ status: 'PERMISSION_DENIED' });
  });

  it('enforces locked business day guard across folio extras, bookings, holds, maintenance, lifecycle, payments, refunds, and public checkout', async () => {
    // Seed a booking + paid session on 2026-12-08 before locking 2026-12-08
    const bk = await invokeCallable<CreateBookingRequest, CreateBookingResponse>(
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
          fullName: 'Lock Guard Guest',
          email: 'lock@casamabini.ph',
          phone: '+639171110099',
        },
        source: 'front_desk',
        idempotencyKey: 'idem-lock-bk1',
      },
      frontDeskToken,
    );

    const extra = await invokeCallable<AddFolioExtraRequest, AddFolioExtraResponse>(
      'addFolioExtra',
      {
        propertyId: PROP_ID,
        bookingId: bk.bookingId,
        category: 'breakfast',
        label: 'Breakfast',
        unitPriceCentavos: 35_000,
        quantity: 1,
        idempotencyKey: 'idem-lock-extra1',
      },
      frontDeskToken,
    );

    const paySess = await invokeCallable<CreatePaymentSessionRequest, CreatePaymentSessionResponse>(
      'createPaymentSession',
      {
        propertyId: PROP_ID,
        targetType: 'booking',
        targetId: bk.bookingId,
        methodHint: 'qrph',
        amountCentavos: 100_000,
        idempotencyKey: 'idem-lock-pay1',
      },
      frontDeskToken,
    );
    await invokeCallable<SimulateWebhookRequest, SimulateWebhookResponse>(
      'simulatePaymongoWebhook',
      {
        sessionId: paySess.sessionId,
        propertyId: PROP_ID,
        eventType: 'checkout_session.payment.paid',
      },
    );

    // Lock 2026-12-08 via closeNightAudit (advances property.businessDate to 2026-12-09)
    await invokeCallable<CloseNightAuditRequest, CloseNightAuditResponse>(
      'closeNightAudit',
      {
        propertyId: PROP_ID,
        businessDate: '2026-12-08',
        idempotencyKey: 'idem-lock-close-08',
      },
      frontDeskToken,
    );

    // 1. Explicit businessDate='2026-12-08' on addFolioExtra / adjustFolioExtra -> FAILED_PRECONDITION
    await expect(
      invokeCallable<AddFolioExtraRequest, AddFolioExtraResponse>(
        'addFolioExtra',
        {
          propertyId: PROP_ID,
          bookingId: bk.bookingId,
          category: 'laundry',
          label: 'Laundry',
          unitPriceCentavos: 25_000,
          quantity: 1,
          businessDate: '2026-12-08',
          idempotencyKey: 'idem-locked-add-extra',
        },
        frontDeskToken,
      ),
    ).rejects.toMatchObject({ status: 'FAILED_PRECONDITION' });

    await expect(
      invokeCallable<AdjustFolioExtraRequest, AdjustFolioExtraResponse>(
        'adjustFolioExtra',
        {
          propertyId: PROP_ID,
          bookingId: bk.bookingId,
          extraId: extra.extra.id,
          action: 'void',
          reason: 'Should fail on locked day',
          businessDate: '2026-12-08',
          idempotencyKey: 'idem-locked-void-extra',
        },
        frontDeskToken,
      ),
    ).rejects.toMatchObject({ status: 'FAILED_PRECONDITION' });

    // 2. Booking/Hold/Maintenance/PublicCheckout targeting locked checkIn='2026-12-08' -> FAILED_PRECONDITION
    await expect(
      invokeCallable<CreateBookingRequest, CreateBookingResponse>(
        'createBooking',
        {
          propertyId: PROP_ID,
          categoryId: 'cat_std',
          roomId: 'room_102',
          checkIn: '2026-12-08',
          checkOut: '2026-12-10',
          adults: 1,
          children: 0,
          guest: { fullName: 'Past', email: 'p@x.ph', phone: '+639171110010' },
          source: 'front_desk',
          idempotencyKey: 'idem-locked-create-bk',
        },
        frontDeskToken,
      ),
    ).rejects.toMatchObject({ status: 'FAILED_PRECONDITION' });

    await expect(
      invokeCallable<CreateHoldRequest, CreateHoldResponse>(
        'createHold',
        {
          propertyId: PROP_ID,
          categoryId: 'cat_std',
          roomId: 'room_102',
          checkIn: '2026-12-08',
          checkOut: '2026-12-10',
          channel: 'messenger',
          guestName: 'Hold Past',
          guestContact: 'fb:past',
          idempotencyKey: 'idem-locked-hold',
        },
        frontDeskToken,
      ),
    ).rejects.toMatchObject({ status: 'FAILED_PRECONDITION' });

    // 3. Also lock 2026-12-09 manually via auditDays/2026-12-09 (while property.businessDate is 2026-12-09) to verify current businessDate lock across all remaining mutations
    const { db } = ensureAdminApp();
    await db
      .collection('properties')
      .doc(PROP_ID)
      .collection('auditDays')
      .doc('2026-12-09')
      .set({
        id: '2026-12-09',
        propertyId: PROP_ID,
        businessDate: '2026-12-09',
        status: 'locked',
      });

    await expect(
      invokeCallable<SetRoomMaintenanceBlockRequest, SetRoomMaintenanceBlockResponse>(
        'setRoomMaintenanceBlock',
        {
          propertyId: PROP_ID,
          roomId: 'room_102',
          checkIn: '2026-12-09',
          checkOut: '2026-12-10',
          idempotencyKey: 'idem-locked-ooo',
        },
        frontDeskToken,
      ),
    ).rejects.toMatchObject({ status: 'FAILED_PRECONDITION' });

    await expect(
      invokeCallable<CreatePublicBookingCheckoutRequest, CreatePublicBookingCheckoutResponse>(
        'createPublicBookingCheckout',
        {
          propertyId: PROP_ID,
          categoryId: 'cat_std',
          checkIn: '2026-12-09',
          checkOut: '2026-12-10',
          adults: 1,
          children: 0,
          guest: { fullName: 'Web Guest', email: 'w@x.ph', phone: '+639171110022' },
          methodHint: 'qrph',
          paymentOption: 'full',
          idempotencyKey: 'idem-locked-pub',
        },
      ),
    ).rejects.toMatchObject({ status: 'FAILED_PRECONDITION' });

    await expect(
      invokeCallable<BookingActionRequest, BookingActionResponse>(
        'checkInBooking',
        { propertyId: PROP_ID, bookingId: bk.bookingId },
        frontDeskToken,
      ),
    ).rejects.toMatchObject({ status: 'FAILED_PRECONDITION' });

    await expect(
      invokeCallable<BookingActionRequest, BookingActionResponse>(
        'cancelBooking',
        { propertyId: PROP_ID, bookingId: bk.bookingId },
        frontDeskToken,
      ),
    ).rejects.toMatchObject({ status: 'FAILED_PRECONDITION' });

    await expect(
      invokeCallable<BookingActionRequest, BookingActionResponse>(
        'markNoShowBooking',
        { propertyId: PROP_ID, bookingId: bk.bookingId },
        frontDeskToken,
      ),
    ).rejects.toMatchObject({ status: 'FAILED_PRECONDITION' });

    await expect(
      invokeCallable<MoveRoomRequest, MoveRoomResponse>(
        'moveRoom',
        { propertyId: PROP_ID, bookingId: bk.bookingId, targetRoomId: 'room_102' },
        frontDeskToken,
      ),
    ).rejects.toMatchObject({ status: 'FAILED_PRECONDITION' });

    await expect(
      invokeCallable<ExtendStayRequest, ExtendStayResponse>(
        'extendStay',
        { propertyId: PROP_ID, bookingId: bk.bookingId, newCheckOut: '2026-12-11' },
        frontDeskToken,
      ),
    ).rejects.toMatchObject({ status: 'FAILED_PRECONDITION' });

    await expect(
      invokeCallable<ModifyBookingDatesRequest, ModifyBookingDatesResponse>(
        'modifyBookingDates',
        {
          propertyId: PROP_ID,
          bookingId: bk.bookingId,
          newCheckIn: '2026-12-09',
          newCheckOut: '2026-12-11',
        },
        frontDeskToken,
      ),
    ).rejects.toMatchObject({ status: 'FAILED_PRECONDITION' });

    await expect(
      invokeCallable<CreatePaymentSessionRequest, CreatePaymentSessionResponse>(
        'createPaymentSession',
        {
          propertyId: PROP_ID,
          targetType: 'booking',
          targetId: bk.bookingId,
          methodHint: 'qrph',
          idempotencyKey: 'idem-locked-paysess',
        },
        frontDeskToken,
      ),
    ).rejects.toMatchObject({ status: 'FAILED_PRECONDITION' });

    await expect(
      invokeCallable<RefundBookingPaymentRequest, RefundBookingPaymentResponse>(
        'refundBookingPayment',
        {
          propertyId: PROP_ID,
          bookingId: bk.bookingId,
          paymentSessionId: paySess.sessionId,
          amountCentavos: 50_000,
          reason: 'Locked day refund test',
          idempotencyKey: 'idem-locked-refund',
        },
        adminToken,
      ),
    ).rejects.toMatchObject({ status: 'FAILED_PRECONDITION' });

    await expect(
      invokeCallable<RecordPhysicalKeyEventRequest, RecordPhysicalKeyEventResponse>(
        'recordPhysicalKeyEvent',
        {
          propertyId: PROP_ID,
          bookingId: bk.bookingId,
          action: 'issued',
          keyCount: 1,
          idempotencyKey: 'idem-locked-key',
        },
        frontDeskToken,
      ),
    ).rejects.toMatchObject({ status: 'FAILED_PRECONDITION' });
  });

  it('allows modifyBookingDates shortening checkOut on Day 2 for a Day-1 checked-in guest after Day 1 is locked, while blocking checkIn changes targeting locked Day 1', async () => {
    // Day 1 (2026-12-08): check in a multi-night guest staying 2026-12-08..11
    const inHouse = await invokeCallable<CreateBookingRequest, CreateBookingResponse>(
      'createBooking',
      {
        propertyId: PROP_ID,
        categoryId: 'cat_std',
        roomId: 'room_101',
        checkIn: '2026-12-08',
        checkOut: '2026-12-11',
        adults: 2,
        children: 0,
        guest: {
          fullName: 'Shorten Stay Guest',
          email: 'shorten@casamabini.ph',
          phone: '+639171110055',
        },
        source: 'front_desk',
        idempotencyKey: 'idem-bug1-bk',
      },
      frontDeskToken,
    );
    await invokeCallable<BookingActionRequest, BookingActionResponse>(
      'checkInBooking',
      { propertyId: PROP_ID, bookingId: inHouse.bookingId, idempotencyKey: 'idem-bug1-ci' },
      frontDeskToken,
    );

    // Lock Day 1 (2026-12-08) -> advances property.businessDate to Day 2 (2026-12-09)
    await invokeCallable<CloseNightAuditRequest, CloseNightAuditResponse>(
      'closeNightAudit',
      {
        propertyId: PROP_ID,
        businessDate: '2026-12-08',
        idempotencyKey: 'idem-bug1-close',
      },
      frontDeskToken,
    );

    // On Day 2 (unlocked), shortening checkOut from 2026-12-11 -> 2026-12-10 with same checkIn (2026-12-08) MUST succeed
    const shortened = await invokeCallable<ModifyBookingDatesRequest, ModifyBookingDatesResponse>(
      'modifyBookingDates',
      {
        propertyId: PROP_ID,
        bookingId: inHouse.bookingId,
        newCheckIn: '2026-12-08',
        newCheckOut: '2026-12-10',
        idempotencyKey: 'idem-bug1-shorten',
      },
      frontDeskToken,
    );
    expect(shortened.checkIn).toBe('2026-12-08');
    expect(shortened.checkOut).toBe('2026-12-10');
    expect(shortened.nights).toBe(2);

    // Meanwhile, creating or modifying a booking's checkIn to target locked Day 1 (2026-12-08) still fails
    const futureBk = await invokeCallable<CreateBookingRequest, CreateBookingResponse>(
      'createBooking',
      {
        propertyId: PROP_ID,
        categoryId: 'cat_std',
        roomId: 'room_102',
        checkIn: '2026-12-09',
        checkOut: '2026-12-11',
        adults: 1,
        children: 0,
        guest: {
          fullName: 'Future Guest',
          email: 'future@casamabini.ph',
          phone: '+639171110056',
        },
        source: 'front_desk',
        idempotencyKey: 'idem-bug1-future',
      },
      frontDeskToken,
    );

    await expect(
      invokeCallable<ModifyBookingDatesRequest, ModifyBookingDatesResponse>(
        'modifyBookingDates',
        {
          propertyId: PROP_ID,
          bookingId: futureBk.bookingId,
          newCheckIn: '2026-12-08',
          newCheckOut: '2026-12-11',
          idempotencyKey: 'idem-bug1-move-to-locked',
        },
        frontDeskToken,
      ),
    ).rejects.toMatchObject({ status: 'FAILED_PRECONDITION' });
  });
});
