import { beforeEach, describe, expect, it } from 'vitest';
import type {
  AddFolioExtraRequest,
  AddFolioExtraResponse,
  AdjustFolioExtraRequest,
  AdjustFolioExtraResponse,
  BookingActionRequest,
  BookingActionResponse,
  CreateBookingRequest,
  CreateBookingResponse,
  CreatePaymentSessionRequest,
  CreatePaymentSessionResponse,
  GetDevPaymentSessionRequest,
  GetDevPaymentSessionResponse,
  GetPublicStayRequest,
  GetPublicStayResponse,
  ModifyBookingDatesRequest,
  ModifyBookingDatesResponse,
  RecordPhysicalKeyEventRequest,
  RecordPhysicalKeyEventResponse,
  SimulateWebhookRequest,
  SimulateWebhookResponse,
} from '@hms/domain';
import {
  CallableInvokeError,
  clearEmulatorFirestore,
  ensureAdminApp,
  getEmulatorIdToken,
  invokeCallable,
  seedMinimalProperty,
} from './helpers';

const PROP_ID = 'prop_test_folio_keys';
const BUSINESS_DATE = '2026-12-08';

describe('R1 Folio Extras & R3 Physical Key Log', () => {
  let frontDeskToken: string;
  let adminToken: string;
  let housekeepingToken: string;
  let guestToken: string;

  beforeEach(async () => {
    await clearEmulatorFirestore();
    await seedMinimalProperty(PROP_ID, BUSINESS_DATE);
    frontDeskToken = await getEmulatorIdToken('staff_fd_fk', {
      role: 'front_desk',
      propertyId: PROP_ID,
    });
    adminToken = await getEmulatorIdToken('staff_admin_fk', {
      role: 'admin',
      propertyId: PROP_ID,
    });
    housekeepingToken = await getEmulatorIdToken('staff_hk_fk', {
      role: 'housekeeping',
      propertyId: PROP_ID,
    });
    guestToken = await getEmulatorIdToken('guest_fk', {
      role: 'guest',
    });
  });

  it('adds, updates, and voids folio extras with integer PHP centavos, preserves extras on modifyBookingDates, and settles via PayMongo', async () => {
    const created = await invokeCallable<CreateBookingRequest, CreateBookingResponse>(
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
          fullName: 'Elena Santos',
          email: 'elena@casamabini.ph',
          phone: '+639175551010',
        },
        source: 'front_desk',
        paidCentavos: 500000,
        idempotencyKey: 'idem-fk-create-1',
      },
      frontDeskToken,
    );

    expect(created.totalCentavos).toBe(500000);
    expect(created.balanceCentavos).toBe(0);
    expect(created.paymentStatus).toBe('paid');

    // Add Extra 1: Breakfast x2 @ ₱350.00 = ₱700.00 (70_000 centavos)
    const addRes1 = await invokeCallable<AddFolioExtraRequest, AddFolioExtraResponse>(
      'addFolioExtra',
      {
        propertyId: PROP_ID,
        bookingId: created.bookingId,
        category: 'breakfast',
        label: 'Filipino Breakfast',
        unitPriceCentavos: 35_000,
        quantity: 2,
        notes: 'Room service 7am',
        idempotencyKey: 'idem-extra-add-1',
      },
      frontDeskToken,
    );

    expect(addRes1.extrasTotalCentavos).toBe(70_000);
    expect(addRes1.totalCentavos).toBe(570_000);
    expect(addRes1.balanceCentavos).toBe(70_000);
    expect(addRes1.balanceDueCentavos).toBe(70_000);
    expect(addRes1.paymentStatus).toBe('partially_paid');
    expect(addRes1.extra.status).toBe('active');
    expect(addRes1.extra.businessDate).toBe(BUSINESS_DATE);

    // Idempotent replay
    const addReplay = await invokeCallable<AddFolioExtraRequest, AddFolioExtraResponse>(
      'addFolioExtra',
      {
        propertyId: PROP_ID,
        bookingId: created.bookingId,
        category: 'breakfast',
        label: 'Filipino Breakfast',
        unitPriceCentavos: 35_000,
        quantity: 2,
        notes: 'Room service 7am',
        idempotencyKey: 'idem-extra-add-1',
      },
      frontDeskToken,
    );
    expect(addReplay.extra.id).toBe(addRes1.extra.id);
    expect(addReplay.balanceDueCentavos).toBe(70_000);

    // Add Extra 2: Airport transfer ₱1,200.00
    const addRes2 = await invokeCallable<AddFolioExtraRequest, AddFolioExtraResponse>(
      'addFolioExtra',
      {
        propertyId: PROP_ID,
        bookingId: created.bookingId,
        category: 'airport_transfer',
        label: 'NAIA Airport Transfer',
        unitPriceCentavos: 120_000,
        quantity: 1,
        idempotencyKey: 'idem-extra-add-2',
      },
      frontDeskToken,
    );
    expect(addRes2.extrasTotalCentavos).toBe(190_000);
    expect(addRes2.totalCentavos).toBe(690_000);
    expect(addRes2.balanceDueCentavos).toBe(190_000);

    // Update Extra 1 quantity 2 -> 3 (+35_000)
    const updateRes = await invokeCallable<AdjustFolioExtraRequest, AdjustFolioExtraResponse>(
      'adjustFolioExtra',
      {
        propertyId: PROP_ID,
        bookingId: created.bookingId,
        extraId: addRes1.extra.id,
        action: 'update',
        quantity: 3,
        idempotencyKey: 'idem-extra-upd-1',
      },
      frontDeskToken,
    );
    expect(updateRes.extra.totalCentavos).toBe(105_000);
    expect(updateRes.extrasTotalCentavos).toBe(225_000);
    expect(updateRes.totalCentavos).toBe(725_000);
    expect(updateRes.balanceDueCentavos).toBe(225_000);

    // Void Extra 2 (-120_000)
    const voidRes = await invokeCallable<AdjustFolioExtraRequest, AdjustFolioExtraResponse>(
      'adjustFolioExtra',
      {
        propertyId: PROP_ID,
        bookingId: created.bookingId,
        extraId: addRes2.extra.id,
        action: 'void',
        reason: 'Guest arranged own grab',
        idempotencyKey: 'idem-extra-void-2',
      },
      frontDeskToken,
    );
    expect(voidRes.extra.status).toBe('voided');
    expect(voidRes.extrasTotalCentavos).toBe(105_000);
    expect(voidRes.totalCentavos).toBe(605_000);
    expect(voidRes.balanceDueCentavos).toBe(105_000);

    // Double-void rejected
    await expect(
      invokeCallable<AdjustFolioExtraRequest, AdjustFolioExtraResponse>(
        'adjustFolioExtra',
        {
          propertyId: PROP_ID,
          bookingId: created.bookingId,
          extraId: addRes2.extra.id,
          action: 'void',
          reason: 'Retry void',
          idempotencyKey: 'idem-extra-void-2-dup',
        },
        frontDeskToken,
      ),
    ).rejects.toMatchObject({ status: 'FAILED_PRECONDITION' });

    // modifyBookingDates preserves extrasTotalCentavos (2026-12-08..11: 2 nights @250k + 1 peak night 2026-12-10 @320k = 820k room + 105k extras = 925k)
    const modRes = await invokeCallable<ModifyBookingDatesRequest, ModifyBookingDatesResponse>(
      'modifyBookingDates',
      {
        propertyId: PROP_ID,
        bookingId: created.bookingId,
        newCheckIn: '2026-12-08',
        newCheckOut: '2026-12-11',
        idempotencyKey: 'idem-mod-with-extras',
      },
      frontDeskToken,
    );
    expect(modRes.totalCentavos).toBe(925_000);
    expect(modRes.balanceCentavos).toBe(425_000);

    // Public stay & dev simulator expose sanitized folioExtras without room/staff PII
    const publicStay = await invokeCallable<GetPublicStayRequest, GetPublicStayResponse>(
      'getPublicStayByToken',
      { propertyId: PROP_ID, stayToken: created.stayToken },
    );
    expect(publicStay.extrasTotalCentavos).toBe(105_000);
    expect(publicStay.folioExtras).toHaveLength(1);
    expect(publicStay.folioExtras?.[0]).toEqual({
      id: addRes1.extra.id,
      category: 'breakfast',
      label: 'Filipino Breakfast',
      unitPriceCentavos: 35_000,
      quantity: 3,
      totalCentavos: 105_000,
    });
    expect(publicStay).not.toHaveProperty('roomId');
    expect(publicStay).not.toHaveProperty('roomNumber');
    expect(publicStay).not.toHaveProperty('floorId');
    expect(publicStay).not.toHaveProperty('activeKeyCount');
    expect(publicStay).not.toHaveProperty('keyLogs');
    expect(publicStay.folioExtras?.[0]).not.toHaveProperty('addedByUid');
    expect(publicStay.folioExtras?.[0]).not.toHaveProperty('notes');

    // Check in and check out with balance still outstanding, then settle via PayMongo
    await invokeCallable<BookingActionRequest, BookingActionResponse>(
      'checkInBooking',
      { propertyId: PROP_ID, bookingId: created.bookingId, idempotencyKey: 'idem-fk-ci-1' },
      frontDeskToken,
    );
    await invokeCallable<BookingActionRequest, BookingActionResponse>(
      'checkOutBooking',
      { propertyId: PROP_ID, bookingId: created.bookingId, idempotencyKey: 'idem-fk-co-1' },
      frontDeskToken,
    );

    const session = await invokeCallable<
      CreatePaymentSessionRequest,
      CreatePaymentSessionResponse
    >(
      'createPaymentSession',
      {
        propertyId: PROP_ID,
        targetType: 'booking',
        targetId: created.bookingId,
        methodHint: 'qrph',
        idempotencyKey: 'idem-settle-co-1',
      },
      frontDeskToken,
    );
    expect(session.amountCentavos).toBe(425_000);

    const devSession = await invokeCallable<
      GetDevPaymentSessionRequest,
      GetDevPaymentSessionResponse
    >('getDevPaymentSession', { sessionId: session.sessionId, propertyId: PROP_ID });
    expect(devSession.extrasTotalCentavos).toBe(105_000);
    expect(devSession.folioExtras).toHaveLength(1);
    expect(devSession.folioExtras?.[0]).not.toHaveProperty('addedByUid');
    expect(devSession.folioExtras?.[0]).not.toHaveProperty('notes');
    expect(devSession).not.toHaveProperty('roomId');

    await invokeCallable<SimulateWebhookRequest, SimulateWebhookResponse>(
      'simulatePaymongoWebhook',
      {
        sessionId: session.sessionId,
        propertyId: PROP_ID,
        eventType: 'checkout_session.payment.paid',
      },
    );

    const { db } = ensureAdminApp();
    const bookingSnap = await db
      .collection('properties')
      .doc(PROP_ID)
      .collection('bookings')
      .doc(created.bookingId)
      .get();
    expect(bookingSnap.data()?.balanceCentavos).toBe(0);
    expect(bookingSnap.data()?.paymentStatus).toBe('paid');

    const txSnaps = await db
      .collection('properties')
      .doc(PROP_ID)
      .collection('transactions')
      .where('bookingId', '==', created.bookingId)
      .get();
    const txDocs = txSnaps.docs.map((d) => d.data());
    expect(txDocs.some((t) => t.type === 'folio_extra' && t.businessDate === BUSINESS_DATE)).toBe(true);
    expect(
      txDocs.some((t) => t.type === 'folio_extra_adjustment' && t.businessDate === BUSINESS_DATE),
    ).toBe(true);
    expect(
      txDocs.some((t) => t.type === 'paymongo_payment' && t.businessDate === BUSINESS_DATE),
    ).toBe(true);
  });

  it('rejects folio extras on cancelled/no_show bookings and enforces RBAC', async () => {
    const created = await invokeCallable<CreateBookingRequest, CreateBookingResponse>(
      'createBooking',
      {
        propertyId: PROP_ID,
        categoryId: 'cat_std',
        roomId: 'room_102',
        checkIn: '2026-12-08',
        checkOut: '2026-12-10',
        adults: 1,
        children: 0,
        guest: {
          fullName: 'Cancel Test',
          email: 'cancel@casamabini.ph',
          phone: '+639175551011',
        },
        source: 'front_desk',
        idempotencyKey: 'idem-fk-create-cancel',
      },
      frontDeskToken,
    );

    await invokeCallable<BookingActionRequest, BookingActionResponse>(
      'cancelBooking',
      { propertyId: PROP_ID, bookingId: created.bookingId },
      frontDeskToken,
    );

    await expect(
      invokeCallable<AddFolioExtraRequest, AddFolioExtraResponse>(
        'addFolioExtra',
        {
          propertyId: PROP_ID,
          bookingId: created.bookingId,
          category: 'minibar',
          label: 'Minibar',
          unitPriceCentavos: 20_000,
          quantity: 1,
          idempotencyKey: 'idem-extra-cancelled',
        },
        frontDeskToken,
      ),
    ).rejects.toMatchObject({ status: 'FAILED_PRECONDITION' });

    await expect(
      invokeCallable<AddFolioExtraRequest, AddFolioExtraResponse>(
        'addFolioExtra',
        {
          propertyId: PROP_ID,
          bookingId: created.bookingId,
          category: 'minibar',
          label: 'Minibar',
          unitPriceCentavos: 20_000,
          quantity: 1,
          idempotencyKey: 'idem-extra-hk',
        },
        housekeepingToken,
      ),
    ).rejects.toBeInstanceOf(CallableInvokeError);
  });

  it('records physical key issuance and return across check-in/check-out, enforces limits, and respects RBAC', async () => {
    const unassigned = await invokeCallable<CreateBookingRequest, CreateBookingResponse>(
      'createBooking',
      {
        propertyId: PROP_ID,
        categoryId: 'cat_std',
        roomId: null,
        checkIn: '2026-12-08',
        checkOut: '2026-12-10',
        adults: 1,
        children: 0,
        guest: {
          fullName: 'Unassigned Guest',
          email: 'unassigned@casamabini.ph',
          phone: '+639175551020',
        },
        source: 'front_desk',
        idempotencyKey: 'idem-key-unassigned',
      },
      frontDeskToken,
    );

    // Unassigned room cannot issue key
    await expect(
      invokeCallable<RecordPhysicalKeyEventRequest, RecordPhysicalKeyEventResponse>(
        'recordPhysicalKeyEvent',
        {
          propertyId: PROP_ID,
          bookingId: unassigned.bookingId,
          action: 'issued',
          keyCount: 1,
          idempotencyKey: 'idem-key-unassigned-issue',
        },
        frontDeskToken,
      ),
    ).rejects.toMatchObject({ status: 'FAILED_PRECONDITION' });

    const assigned = await invokeCallable<CreateBookingRequest, CreateBookingResponse>(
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
          fullName: 'Carlo Mendoza',
          email: 'carlo@casamabini.ph',
          phone: '+639175551021',
        },
        source: 'walk_in',
        idempotencyKey: 'idem-key-assigned',
      },
      frontDeskToken,
    );

    // RBAC: housekeeping and guest denied
    await expect(
      invokeCallable<RecordPhysicalKeyEventRequest, RecordPhysicalKeyEventResponse>(
        'recordPhysicalKeyEvent',
        {
          propertyId: PROP_ID,
          bookingId: assigned.bookingId,
          action: 'issued',
          keyCount: 1,
          idempotencyKey: 'idem-key-hk',
        },
        housekeepingToken,
      ),
    ).rejects.toMatchObject({ status: 'PERMISSION_DENIED' });

    await expect(
      invokeCallable<RecordPhysicalKeyEventRequest, RecordPhysicalKeyEventResponse>(
        'recordPhysicalKeyEvent',
        {
          propertyId: PROP_ID,
          bookingId: assigned.bookingId,
          action: 'issued',
          keyCount: 1,
          idempotencyKey: 'idem-key-guest',
        },
        guestToken,
      ),
    ).rejects.toMatchObject({ status: 'PERMISSION_DENIED' });

    // Issue 2 keys while confirmed
    const issueRes = await invokeCallable<
      RecordPhysicalKeyEventRequest,
      RecordPhysicalKeyEventResponse
    >(
      'recordPhysicalKeyEvent',
      {
        propertyId: PROP_ID,
        bookingId: assigned.bookingId,
        action: 'issued',
        keyCount: 2,
        keyTag: 'FOB-201A/B',
        idempotencyKey: 'idem-key-issue-1',
      },
      frontDeskToken,
    );
    expect(issueRes.activeKeyCount).toBe(2);
    expect(issueRes.roomId).toBe('room_201');
    expect(issueRes.roomNumber).toBe('201');

    // Over-return rejected (3 > 2)
    await expect(
      invokeCallable<RecordPhysicalKeyEventRequest, RecordPhysicalKeyEventResponse>(
        'recordPhysicalKeyEvent',
        {
          propertyId: PROP_ID,
          bookingId: assigned.bookingId,
          action: 'returned',
          keyCount: 3,
          idempotencyKey: 'idem-key-overreturn',
        },
        frontDeskToken,
      ),
    ).rejects.toMatchObject({ status: 'FAILED_PRECONDITION' });

    // Exceeding > 10 active keys rejected
    await expect(
      invokeCallable<RecordPhysicalKeyEventRequest, RecordPhysicalKeyEventResponse>(
        'recordPhysicalKeyEvent',
        {
          propertyId: PROP_ID,
          bookingId: assigned.bookingId,
          action: 'issued',
          keyCount: 9,
          idempotencyKey: 'idem-key-overcap',
        },
        adminToken,
      ),
    ).rejects.toMatchObject({ status: 'FAILED_PRECONDITION' });

    // Check in, check out, and still allow returning keys post-checkout
    await invokeCallable<BookingActionRequest, BookingActionResponse>(
      'checkInBooking',
      { propertyId: PROP_ID, bookingId: assigned.bookingId, idempotencyKey: 'idem-key-ci' },
      frontDeskToken,
    );
    await invokeCallable<BookingActionRequest, BookingActionResponse>(
      'checkOutBooking',
      { propertyId: PROP_ID, bookingId: assigned.bookingId, idempotencyKey: 'idem-key-co' },
      frontDeskToken,
    );

    const returnRes = await invokeCallable<
      RecordPhysicalKeyEventRequest,
      RecordPhysicalKeyEventResponse
    >(
      'recordPhysicalKeyEvent',
      {
        propertyId: PROP_ID,
        bookingId: assigned.bookingId,
        action: 'returned',
        keyCount: 2,
        notes: 'Returned at checkout',
        idempotencyKey: 'idem-key-return-1',
      },
      frontDeskToken,
    );
    expect(returnRes.activeKeyCount).toBe(0);

    const { db } = ensureAdminApp();
    const keyLogsSnap = await db
      .collection('properties')
      .doc(PROP_ID)
      .collection('keyLogs')
      .get();
    expect(keyLogsSnap.size).toBe(2);

    const publicStay = await invokeCallable<GetPublicStayRequest, GetPublicStayResponse>(
      'getPublicStayByToken',
      { propertyId: PROP_ID, stayToken: assigned.stayToken },
    );
    expect(publicStay).not.toHaveProperty('activeKeyCount');
    expect(publicStay).not.toHaveProperty('keyLogs');
    expect(publicStay).not.toHaveProperty('roomId');
    expect(publicStay).not.toHaveProperty('roomNumber');
  });

  it('rejects safe-integer overflow on addFolioExtra and partial adjustFolioExtra with INVALID_ARGUMENT / FAILED_PRECONDITION instead of INTERNAL', async () => {
    const created = await invokeCallable<CreateBookingRequest, CreateBookingResponse>(
      'createBooking',
      {
        propertyId: PROP_ID,
        categoryId: 'cat_std',
        roomId: 'room_101',
        checkIn: '2026-12-08',
        checkOut: '2026-12-09',
        adults: 1,
        children: 0,
        guest: {
          fullName: 'Overflow Guard Guest',
          email: 'overflow@casamabini.ph',
          phone: '+639175551099',
        },
        source: 'front_desk',
        idempotencyKey: 'idem-ovf-create',
      },
      frontDeskToken,
    );

    // 1. Huge single-quantity extra near MAX_SAFE_INTEGER -> succeeds initially
    const nearMaxUnit = Number.MAX_SAFE_INTEGER - 500_000;
    const hugeExtra = await invokeCallable<AddFolioExtraRequest, AddFolioExtraResponse>(
      'addFolioExtra',
      {
        propertyId: PROP_ID,
        bookingId: created.bookingId,
        category: 'other',
        label: 'Huge Deposit Extra',
        unitPriceCentavos: nearMaxUnit,
        quantity: 1,
        idempotencyKey: 'idem-ovf-add-1',
      },
      frontDeskToken,
    );
    expect(hugeExtra.extra.totalCentavos).toBe(nearMaxUnit);

    // 2. Partial adjustFolioExtra updating ONLY quantity: 2 -> unitPrice * 2 overflows MAX_SAFE_INTEGER -> INVALID_ARGUMENT
    await expect(
      invokeCallable<AdjustFolioExtraRequest, AdjustFolioExtraResponse>(
        'adjustFolioExtra',
        {
          propertyId: PROP_ID,
          bookingId: created.bookingId,
          extraId: hugeExtra.extra.id,
          action: 'update',
          quantity: 2,
          idempotencyKey: 'idem-ovf-adj-qty',
        },
        frontDeskToken,
      ),
    ).rejects.toMatchObject({ status: 'INVALID_ARGUMENT' });

    // 3. Adding another extra whose line total is valid, but booking.totalCentavos + lineTotal overflows MAX_SAFE_INTEGER -> FAILED_PRECONDITION
    await expect(
      invokeCallable<AddFolioExtraRequest, AddFolioExtraResponse>(
        'addFolioExtra',
        {
          propertyId: PROP_ID,
          bookingId: created.bookingId,
          category: 'other',
          label: 'Second Extra Overflow',
          unitPriceCentavos: 1_000_000,
          quantity: 1,
          idempotencyKey: 'idem-ovf-add-2',
        },
        frontDeskToken,
      ),
    ).rejects.toMatchObject({ status: 'FAILED_PRECONDITION' });

    // 4. Schema-rejected multiplication overflow on addFolioExtra -> INVALID_ARGUMENT
    await expect(
      invokeCallable<AddFolioExtraRequest, AddFolioExtraResponse>(
        'addFolioExtra',
        {
          propertyId: PROP_ID,
          bookingId: created.bookingId,
          category: 'other',
          label: 'Direct Mult Overflow',
          unitPriceCentavos: Math.floor(Number.MAX_SAFE_INTEGER / 2) + 10,
          quantity: 2,
          idempotencyKey: 'idem-ovf-add-3',
        },
        frontDeskToken,
      ),
    ).rejects.toMatchObject({ status: 'INVALID_ARGUMENT' });
  });
});
