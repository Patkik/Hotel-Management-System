import { beforeEach, describe, expect, it } from 'vitest';
import type {
  BookingActionRequest,
  BookingActionResponse,
  CreateBookingRequest,
  CreateBookingResponse,
  ExtendStayRequest,
  ExtendStayResponse,
  MoveRoomRequest,
  MoveRoomResponse,
} from '@hms/domain';
import {
  CallableInvokeError,
  clearEmulatorFirestore,
  ensureAdminApp,
  getEmulatorIdToken,
  invokeCallable,
  seedMinimalProperty,
} from './helpers';

const PROP_ID = 'prop_test_bookings';
const BUSINESS_DATE = '2026-12-08';

describe('Booking lifecycle & two-level slot transactions', () => {
  let frontDeskToken: string;

  beforeEach(async () => {
    await clearEmulatorFirestore();
    await seedMinimalProperty(PROP_ID, BUSINESS_DATE);
    frontDeskToken = await getEmulatorIdToken('staff_fd_1', {
      role: 'front_desk',
      propertyId: PROP_ID,
    });
  });

  it('creates a confirmed booking, hashes stayToken, locks availability + roomSchedules, and deduplicates idempotencyKey', async () => {
    const req: CreateBookingRequest = {
      propertyId: PROP_ID,
      categoryId: 'cat_std',
      roomId: 'room_101',
      checkIn: '2026-12-08',
      checkOut: '2026-12-10',
      adults: 2,
      children: 0,
      guest: {
        fullName: 'Juan Dela Cruz',
        email: 'juan@example.ph',
        phone: '+639171234567',
      },
      source: 'front_desk',
      paidCentavos: 100000,
      idempotencyKey: 'idem-create-1',
    };

    const res1 = await invokeCallable<CreateBookingRequest, CreateBookingResponse>(
      'createBooking',
      req,
      frontDeskToken,
    );

    expect(res1.status).toBe('confirmed');
    expect(res1.paymentStatus).toBe('partially_paid');
    expect(res1.totalCentavos).toBe(500000);
    expect(res1.paidCentavos).toBe(100000);
    expect(res1.balanceCentavos).toBe(400000);
    expect(res1.confirmationCode).toMatch(/^[0-9A-HJKMNP-TV-Z]{6}$/);
    expect(res1.stayToken.length).toBeGreaterThanOrEqual(32);

    // Replay same idempotencyKey returns same result without double-selling
    const res2 = await invokeCallable<CreateBookingRequest, CreateBookingResponse>(
      'createBooking',
      req,
      frontDeskToken,
    );
    expect(res2.bookingId).toBe(res1.bookingId);

    const { db } = ensureAdminApp();
    const avail08 = await db
      .collection('properties')
      .doc(PROP_ID)
      .collection('availability')
      .doc('cat_std_2026-12-08')
      .get();
    expect(avail08.data()?.sold).toBe(1);

    const sched08 = await db
      .collection('properties')
      .doc(PROP_ID)
      .collection('roomSchedules')
      .doc('room_101_2026-12-08')
      .get();
    expect(sched08.exists).toBe(true);
    expect(sched08.data()?.bookingId).toBe(res1.bookingId);
  });

  it('prevents concurrent double-booking of the same room or exceeding category physicalRooms', async () => {
    const baseReq = (idx: number, roomId: string | null): CreateBookingRequest => ({
      propertyId: PROP_ID,
      categoryId: 'cat_dlx',
      roomId,
      checkIn: '2026-12-08',
      checkOut: '2026-12-09',
      adults: 2,
      children: 0,
      guest: {
        fullName: `Guest ${idx}`,
        email: `guest${idx}@example.ph`,
        phone: '+639170000000',
      },
      source: 'front_desk',
      idempotencyKey: `idem-race-${idx}`,
    });

    // cat_dlx has physicalRoomCount = 1 and overbookingBuffer = 0
    const results = await Promise.allSettled([
      invokeCallable<CreateBookingRequest, CreateBookingResponse>(
        'createBooking',
        baseReq(1, 'room_201'),
        frontDeskToken,
      ),
      invokeCallable<CreateBookingRequest, CreateBookingResponse>(
        'createBooking',
        baseReq(2, 'room_201'),
        frontDeskToken,
      ),
    ]);

    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);

    const { db } = ensureAdminApp();
    const avail = await db
      .collection('properties')
      .doc(PROP_ID)
      .collection('availability')
      .doc('cat_dlx_2026-12-08')
      .get();
    expect(avail.data()?.sold).toBe(1);
  });

  it(
    'enforces room readiness on checkInBooking and releases remaining nights on early checkOutBooking',
    { timeout: 60_000 },
    async () => {
    const { db } = ensureAdminApp();

    // Mark room_101 dirty first
    await db
      .collection('properties')
      .doc(PROP_ID)
      .collection('rooms')
      .doc('room_101')
      .update({ housekeepingStatus: 'dirty' });

    const created = await invokeCallable<CreateBookingRequest, CreateBookingResponse>(
      'createBooking',
      {
        propertyId: PROP_ID,
        categoryId: 'cat_std',
        roomId: 'room_101',
        checkIn: '2026-12-08',
        checkOut: '2026-12-11',
        adults: 1,
        children: 0,
        guest: {
          fullName: 'Maria Santos',
          email: 'maria@example.ph',
          phone: '+639181112222',
        },
        source: 'front_desk',
        idempotencyKey: 'idem-early-co',
      },
      frontDeskToken,
    );

    await expect(
      invokeCallable<BookingActionRequest, BookingActionResponse>(
        'checkInBooking',
        { propertyId: PROP_ID, bookingId: created.bookingId },
        frontDeskToken,
      ),
    ).rejects.toBeInstanceOf(CallableInvokeError);

    // Mark ready and check in
    await db
      .collection('properties')
      .doc(PROP_ID)
      .collection('rooms')
      .doc('room_101')
      .update({ housekeepingStatus: 'ready' });

    const checkedIn = await invokeCallable<BookingActionRequest, BookingActionResponse>(
      'checkInBooking',
      { propertyId: PROP_ID, bookingId: created.bookingId },
      frontDeskToken,
    );
    expect(checkedIn.status).toBe('checked_in');

    // Early check-out on businessDate 2026-12-08 (releases 2026-12-08, 2026-12-09, 2026-12-10)
    const checkedOut = await invokeCallable<BookingActionRequest, BookingActionResponse>(
      'checkOutBooking',
      { propertyId: PROP_ID, bookingId: created.bookingId },
      frontDeskToken,
    );
    expect(checkedOut.status).toBe('checked_out');
    expect(checkedOut.releasedNights).toBe(3);

    const roomSnap = await db
      .collection('properties')
      .doc(PROP_ID)
      .collection('rooms')
      .doc('room_101')
      .get();
    expect(roomSnap.data()?.housekeepingStatus).toBe('dirty');

    const sched09 = await db
      .collection('properties')
      .doc(PROP_ID)
      .collection('roomSchedules')
      .doc('room_101_2026-12-09')
      .get();
    expect(sched09.exists).toBe(false);

    const avail09 = await db
      .collection('properties')
      .doc(PROP_ID)
      .collection('availability')
      .doc('cat_std_2026-12-09')
      .get();
    expect(avail09.data()?.sold).toBe(0);
  });

  it(
    'supports moveRoom across categories and extendStay using seasonal rate calendars',
    { timeout: 60_000 },
    async () => {
    const created = await invokeCallable<CreateBookingRequest, CreateBookingResponse>(
      'createBooking',
      {
        propertyId: PROP_ID,
        categoryId: 'cat_std',
        roomId: null, // unassigned arrival
        checkIn: '2026-12-08',
        checkOut: '2026-12-10',
        adults: 2,
        children: 0,
        guest: {
          fullName: 'Carlos Reyes',
          email: 'carlos@example.ph',
          phone: '+639193334444',
        },
        source: 'web_direct',
        idempotencyKey: 'idem-move-extend',
      },
      frontDeskToken,
    );

    // Move unassigned cat_std booking to room_102 (same category)
    const moved1 = await invokeCallable<MoveRoomRequest, MoveRoomResponse>(
      'moveRoom',
      {
        propertyId: PROP_ID,
        bookingId: created.bookingId,
        targetRoomId: 'room_102',
      },
      frontDeskToken,
    );
    expect(moved1.roomId).toBe('room_102');
    expect(moved1.categoryId).toBe('cat_std');

    // Extend into Holiday Surge rate calendar (2026-12-10 costs 320000 centavos)
    const extended = await invokeCallable<ExtendStayRequest, ExtendStayResponse>(
      'extendStay',
      {
        propertyId: PROP_ID,
        bookingId: created.bookingId,
        newCheckOut: '2026-12-11',
      },
      frontDeskToken,
    );
    expect(extended.nights).toBe(3);
    expect(extended.totalCentavos).toBe(500000 + 320000);

    // Cross-category move from room_102 (cat_std) to room_201 (cat_dlx)
    const moved2 = await invokeCallable<MoveRoomRequest, MoveRoomResponse>(
      'moveRoom',
      {
        propertyId: PROP_ID,
        bookingId: created.bookingId,
        targetRoomId: 'room_201',
      },
      frontDeskToken,
    );
    expect(moved2.roomId).toBe('room_201');
    expect(moved2.categoryId).toBe('cat_dlx');

    const { db } = ensureAdminApp();
    const stdAvail = await db
      .collection('properties')
      .doc(PROP_ID)
      .collection('availability')
      .doc('cat_std_2026-12-08')
      .get();
    const dlxAvail = await db
      .collection('properties')
      .doc(PROP_ID)
      .collection('availability')
      .doc('cat_dlx_2026-12-08')
      .get();
    expect(stdAvail.data()?.sold).toBe(0);
    expect(dlxAvail.data()?.sold).toBe(1);
  });

  it('cancels confirmed booking and releases roomSchedules + availability', async () => {
    const created = await invokeCallable<CreateBookingRequest, CreateBookingResponse>(
      'createBooking',
      {
        propertyId: PROP_ID,
        categoryId: 'cat_std',
        roomId: 'room_101',
        checkIn: '2026-12-08',
        checkOut: '2026-12-10',
        adults: 1,
        children: 0,
        guest: {
          fullName: 'Ana Lim',
          email: 'ana@example.ph',
          phone: '+639175556666',
        },
        source: 'front_desk',
        idempotencyKey: 'idem-cancel-1',
      },
      frontDeskToken,
    );

    const cancelled = await invokeCallable<BookingActionRequest, BookingActionResponse>(
      'cancelBooking',
      { propertyId: PROP_ID, bookingId: created.bookingId },
      frontDeskToken,
    );
    expect(cancelled.status).toBe('cancelled');
    expect(cancelled.releasedNights).toBe(2);

    const { db } = ensureAdminApp();
    const avail = await db
      .collection('properties')
      .doc(PROP_ID)
      .collection('availability')
      .doc('cat_std_2026-12-08')
      .get();
    expect(avail.data()?.sold).toBe(0);
  });

  it(
    'rejects extendStay exceeding 30 total nights or invalid calendar dates with invalid-argument',
    { timeout: 60_000 },
    async () => {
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
            fullName: 'Lorna Tolentino',
            email: 'lorna@example.ph',
            phone: '+639179990000',
          },
          source: 'front_desk',
          idempotencyKey: 'idem-extend-invalid',
        },
        frontDeskToken,
      );

      // 31 nights total (2026-12-08 -> 2027-01-08) exceeds MAX_STAY_NIGHTS = 30
      await expect(
        invokeCallable<ExtendStayRequest, ExtendStayResponse>(
          'extendStay',
          {
            propertyId: PROP_ID,
            bookingId: created.bookingId,
            newCheckOut: '2027-01-08',
          },
          frontDeskToken,
        ),
      ).rejects.toMatchObject({ status: 'INVALID_ARGUMENT' });

      // Non-existent calendar date rejected by dateKeySchema
      await expect(
        invokeCallable<ExtendStayRequest, ExtendStayResponse>(
          'extendStay',
          {
            propertyId: PROP_ID,
            bookingId: created.bookingId,
            newCheckOut: '2026-02-30',
          },
          frontDeskToken,
        ),
      ).rejects.toMatchObject({ status: 'INVALID_ARGUMENT' });
    },
  );
});
