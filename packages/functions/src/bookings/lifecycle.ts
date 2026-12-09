import crypto from 'node:crypto';
import {
  assertCentavos,
  BookingActionSchema,
  CreateBookingSchema,
  CURRENCY,
  ExtendStaySchema,
  generateConfirmationCode,
  InvalidTransitionError,
  ModifyBookingDatesSchema,
  MoveRoomSchema,
  transitionBooking,
  type BookingActionResponse,
  type BookingDoc,
  type BookingStatus,
  type CreateBookingResponse,
  type ExtendStayResponse,
  type ModifyBookingDatesResponse,
  type MoveRoomResponse,
  type PaymentStatus,
  type PropertyDoc,
  type RoomCategoryDoc,
  type RoomDoc,
  type StaffRole,
} from '@hms/domain';
import { canSellCategoryNight } from '@hms/domain';
import type { DocumentReference } from 'firebase-admin/firestore';
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { requireStaff } from '../auth/rbac';
import { FieldValue, Timestamp, db } from '../firebase';
import { enqueueNotificationOutbox } from '../notifications/outbox';
import { computeBookingPaymentSummary, writeTransactionEntry } from '../payments/ledger';
import {
  assertBusinessDayNotLocked,
  auditDayRef,
  checkIdempotencySnap,
  computeNightsOrThrow,
  computeRequestHash,
  generateStayToken,
  hashStayToken,
  loadCategoryRateRules,
  parseSchema,
  quoteStayNightsCentavos,
  txGetAllSorted,
  writeAuditLog,
  writeIdempotencyCompleted,
} from '../transactions/slotLock';

function extractSurnameLower(fullName: string): string {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  return (parts[parts.length - 1] ?? fullName).toLowerCase();
}

function mapTransitionError(err: unknown): never {
  if (err instanceof InvalidTransitionError) {
    throw new HttpsError('failed-precondition', err.message);
  }
  throw err;
}

export const createBooking = onCall(async (request): Promise<CreateBookingResponse> => {
  const input = parseSchema(CreateBookingSchema, request.data);
  const staff = requireStaff(request, ['front_desk', 'admin', 'owner'], input.propertyId);
  const nights = computeNightsOrThrow(input.checkIn, input.checkOut);
  const rules = await loadCategoryRateRules(input.propertyId, input.categoryId);

  const propRef = db.collection('properties').doc(input.propertyId);
  const catRef = propRef.collection('roomCategories').doc(input.categoryId);
  const roomRef = input.roomId ? propRef.collection('rooms').doc(input.roomId) : null;
  const idemRef = propRef.collection('idempotency').doc(input.idempotencyKey);
  const requestHash = computeRequestHash({
    operation: 'createBooking',
    propertyId: input.propertyId,
    categoryId: input.categoryId,
    roomId: input.roomId,
    checkIn: input.checkIn,
    checkOut: input.checkOut,
    adults: input.adults,
    children: input.children,
    guestEmail: input.guest.email,
    source: input.source,
    pendingPayment: input.pendingPayment ?? false,
    paidCentavos: input.paidCentavos ?? 0,
  });
  const bookingRef = propRef.collection('bookings').doc();
  const prePropSnap = await propRef.get();
  if (!prePropSnap.exists) {
    throw new HttpsError('not-found', `Property '${input.propertyId}' not found`);
  }
  const preBusinessDate = (prePropSnap.data() as PropertyDoc).businessDate;

  return db.runTransaction(async (tx) => {
    const refsToRead: DocumentReference[] = [
      idemRef,
      propRef,
      catRef,
      auditDayRef(propRef, preBusinessDate),
      auditDayRef(propRef, input.checkIn),
    ];
    if (roomRef) {
      refsToRead.push(roomRef);
    }
    for (const dateKey of nights) {
      refsToRead.push(propRef.collection('availability').doc(`${input.categoryId}_${dateKey}`));
      if (input.roomId) {
        refsToRead.push(propRef.collection('roomSchedules').doc(`${input.roomId}_${dateKey}`));
      }
    }

    const snaps = await txGetAllSorted(tx, refsToRead);
    const cached = checkIdempotencySnap<CreateBookingResponse>(
      snaps.get(idemRef.path)!,
      requestHash,
    );
    if (cached) {
      return cached;
    }

    const propSnap = snaps.get(propRef.path)!;
    if (!propSnap.exists) {
      throw new HttpsError('not-found', `Property '${input.propertyId}' not found`);
    }
    const property = propSnap.data() as PropertyDoc;
    if (property.businessDate !== preBusinessDate) {
      throw new HttpsError(
        'aborted',
        'Property business date changed concurrently; please retry createBooking',
      );
    }
    await assertBusinessDayNotLocked(tx, propRef, preBusinessDate, snaps);
    await assertBusinessDayNotLocked(tx, propRef, input.checkIn, snaps);

    const catSnap = snaps.get(catRef.path)!;
    if (!catSnap.exists) {
      throw new HttpsError('not-found', `Room category '${input.categoryId}' not found`);
    }
    const category = catSnap.data() as RoomCategoryDoc;

    if (roomRef) {
      const roomSnap = snaps.get(roomRef.path)!;
      if (!roomSnap.exists) {
        throw new HttpsError('not-found', `Room '${input.roomId}' not found`);
      }
      const room = roomSnap.data() as RoomDoc;
      if (room.categoryId !== input.categoryId) {
        throw new HttpsError(
          'failed-precondition',
          `Room ${room.roomNumber} belongs to category '${room.categoryId}', not '${input.categoryId}'`,
        );
      }
      if (room.housekeepingStatus === 'out_of_order') {
        throw new HttpsError(
          'failed-precondition',
          `Room ${room.roomNumber} is out_of_order and cannot be booked`,
        );
      }
      for (const dateKey of nights) {
        const schedRef = propRef.collection('roomSchedules').doc(`${input.roomId}_${dateKey}`);
        const schedSnap = snaps.get(schedRef.path)!;
        if (schedSnap.exists) {
          throw new HttpsError(
            'already-exists',
            `Room ${room.roomNumber} is already locked on ${dateKey}`,
          );
        }
      }
    }

    const quote = quoteStayNightsCentavos(category.baseRateCentavos, nights, rules);
    const totalCentavos = quote.totalCentavos;
    const paidCentavos = assertCentavos(input.paidCentavos ?? 0);
    if (paidCentavos > totalCentavos) {
      throw new HttpsError('invalid-argument', 'paidCentavos cannot exceed totalCentavos');
    }
    const balanceCentavos = totalCentavos - paidCentavos;
    const paymentStatus: PaymentStatus =
      paidCentavos >= totalCentavos
        ? 'paid'
        : paidCentavos > 0
          ? 'partially_paid'
          : 'unpaid';
    const status: BookingStatus = input.pendingPayment ? 'pending_payment' : 'confirmed';

    for (let i = 0; i < nights.length; i++) {
      const dateKey = nights[i]!;
      const availRef = propRef.collection('availability').doc(`${input.categoryId}_${dateKey}`);
      const availSnap = snaps.get(availRef.path)!;

      if (availSnap.exists) {
        const avail = availSnap.data()!;
        const sold = Number(avail.sold ?? 0);
        const activeHolds = Number(avail.activeHolds ?? 0);
        const physicalRooms = Number(avail.physicalRooms ?? category.physicalRoomCount);
        const overbookingBuffer = Number(avail.overbookingBuffer ?? property.overbookingBuffer ?? 0);

        if (!canSellCategoryNight({ sold, activeHolds, physicalRooms, overbookingBuffer })) {
          throw new HttpsError(
            'failed-precondition',
            `Category '${input.categoryId}' is sold out on ${dateKey}`,
          );
        }
        tx.update(availRef, { sold: sold + 1 });
      } else {
        const physicalRooms = category.physicalRoomCount;
        const overbookingBuffer = property.overbookingBuffer ?? 0;
        if (!canSellCategoryNight({ sold: 0, activeHolds: 0, physicalRooms, overbookingBuffer })) {
          throw new HttpsError(
            'failed-precondition',
            `Category '${input.categoryId}' has no physical rooms available on ${dateKey}`,
          );
        }
        tx.set(availRef, {
          categoryId: input.categoryId,
          dateKey,
          physicalRooms,
          overbookingBuffer,
          sold: 1,
          activeHolds: 0,
          rateCentavos: quote.nightlyRates[i]!,
        });
      }

      if (input.roomId) {
        const schedRef = propRef.collection('roomSchedules').doc(`${input.roomId}_${dateKey}`);
        tx.set(schedRef, {
          roomId: input.roomId,
          dateKey,
          categoryId: input.categoryId,
          lockType: 'booking',
          bookingId: bookingRef.id,
          holdId: null,
          status: 'confirmed',
        });
      }
    }

    const stayToken = generateStayToken();
    const stayTokenHash = hashStayToken(stayToken);
    const confirmationCode = generateConfirmationCode(crypto.randomBytes(6));

    const bookingDoc: Record<string, unknown> = {
      id: bookingRef.id,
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
      stayTokenHash,
      paymentExpiresAt: input.pendingPayment
        ? Timestamp.fromMillis(Date.now() + 20 * 60_000)
        : null,
      ...(input.placementPreference ? { placementPreference: input.placementPreference } : {}),
      createdByUid: staff.uid,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    };
    tx.set(bookingRef, bookingDoc);

    writeTransactionEntry(tx, input.propertyId, {
      bookingId: bookingRef.id,
      paymentSessionId: null,
      type: 'stay_charge',
      direction: 'debit',
      amountCentavos: totalCentavos,
      providerRef: null,
      reason: `Room stay charge (${input.checkIn} to ${input.checkOut})`,
      actorUid: staff.uid,
      businessDate: property.businessDate,
    });

    if (!input.pendingPayment) {
      enqueueNotificationOutbox(tx, input.propertyId, {
        eventType: 'booking_confirmed',
        recipientType: 'guest',
        bookingId: bookingRef.id,
        confirmationCode,
        deliveryPayload: {
          stayPortalPath: `/stay/${stayToken}?propertyId=${encodeURIComponent(input.propertyId)}`,
        },
      });
    }

    const response: CreateBookingResponse = {
      bookingId: bookingRef.id,
      confirmationCode,
      status,
      paymentStatus,
      totalCentavos,
      paidCentavos,
      balanceCentavos,
      stayToken,
    };

    writeIdempotencyCompleted(tx, idemRef, {
      key: input.idempotencyKey,
      uid: staff.uid,
      operation: 'createBooking',
      requestHash,
      result: response,
    });

    writeAuditLog(tx, input.propertyId, {
      actorUid: staff.uid,
      actorRole: staff.role,
      action: 'booking.created',
      targetPath: bookingRef.path,
      metadata: {
        bookingId: bookingRef.id,
        categoryId: input.categoryId,
        roomId: input.roomId,
        totalCentavos,
        status,
      },
    });

    return response;
  });
});

export const checkInBooking = onCall(async (request): Promise<BookingActionResponse> => {
  const input = parseSchema(BookingActionSchema, request.data);
  const staff = requireStaff(request, ['front_desk', 'admin', 'owner'], input.propertyId);

  const propRef = db.collection('properties').doc(input.propertyId);
  const bookingRef = propRef.collection('bookings').doc(input.bookingId);
  const [prePropSnap, preBookingSnap] = await Promise.all([propRef.get(), bookingRef.get()]);
  if (!prePropSnap.exists) {
    throw new HttpsError('not-found', `Property '${input.propertyId}' not found`);
  }
  if (!preBookingSnap.exists) {
    throw new HttpsError('not-found', `Booking '${input.bookingId}' not found`);
  }
  const preBusinessDate = (prePropSnap.data() as PropertyDoc).businessDate;
  const preBooking = preBookingSnap.data() as BookingDoc;
  if (!preBooking.roomId) {
    throw new HttpsError('failed-precondition', 'Assign a physical room before check-in');
  }
  const nights = computeNightsOrThrow(preBooking.checkIn, preBooking.checkOut);
  const roomRef = propRef.collection('rooms').doc(preBooking.roomId);
  const idemKey = input.idempotencyKey ? `checkin_${input.idempotencyKey}` : null;
  const idemRef = idemKey ? propRef.collection('idempotency').doc(idemKey) : null;
  const requestHash = computeRequestHash({
    operation: 'checkInBooking',
    propertyId: input.propertyId,
    bookingId: input.bookingId,
  });

  return db.runTransaction(async (tx) => {
    const refsToRead: DocumentReference[] = [
      ...(idemRef ? [idemRef] : []),
      propRef,
      auditDayRef(propRef, preBusinessDate),
      bookingRef,
      roomRef,
      ...nights.map((d) => propRef.collection('roomSchedules').doc(`${preBooking.roomId}_${d}`)),
    ];
    const snaps = await txGetAllSorted(tx, refsToRead);
    if (idemRef) {
      const cached = checkIdempotencySnap<BookingActionResponse>(
        snaps.get(idemRef.path)!,
        requestHash,
      );
      if (cached) return cached;
    }
    const propSnap = snaps.get(propRef.path)!;
    if (!propSnap.exists) {
      throw new HttpsError('not-found', `Property '${input.propertyId}' not found`);
    }
    const property = propSnap.data() as PropertyDoc;
    if (property.businessDate !== preBusinessDate) {
      throw new HttpsError(
        'aborted',
        'Property business date changed concurrently; please retry checkInBooking',
      );
    }
    await assertBusinessDayNotLocked(tx, propRef, preBusinessDate, snaps);

    const bookingSnap = snaps.get(bookingRef.path)!;
    const roomSnap = snaps.get(roomRef.path)!;

    if (!bookingSnap.exists) {
      throw new HttpsError('not-found', `Booking '${input.bookingId}' not found`);
    }
    const booking = bookingSnap.data() as BookingDoc;

    if (
      booking.checkIn !== preBooking.checkIn ||
      booking.checkOut !== preBooking.checkOut ||
      booking.roomId !== preBooking.roomId ||
      booking.categoryId !== preBooking.categoryId
    ) {
      throw new HttpsError(
        'aborted',
        'Booking dates or room changed concurrently; please retry checkInBooking',
      );
    }
    if (!booking.roomId) {
      throw new HttpsError('failed-precondition', 'Assign a physical room before check-in');
    }
    if (!roomSnap.exists) {
      throw new HttpsError('not-found', `Room '${booking.roomId}' not found`);
    }
    const room = roomSnap.data() as RoomDoc;
    if (room.housekeepingStatus !== 'ready') {
      throw new HttpsError(
        'failed-precondition',
        `Room ${room.roomNumber} is '${room.housekeepingStatus}' and must be 'ready' for check-in`,
      );
    }

    let nextStatus: BookingStatus;
    try {
      nextStatus = transitionBooking(booking.status, 'check_in');
    } catch (err) {
      mapTransitionError(err);
    }

    tx.update(bookingRef, {
      status: nextStatus,
      updatedAt: FieldValue.serverTimestamp(),
    });

    for (const dateKey of nights) {
      const schedRef = propRef.collection('roomSchedules').doc(`${booking.roomId}_${dateKey}`);
      const schedSnap = snaps.get(schedRef.path);
      if (schedSnap?.exists) {
        tx.update(schedRef, { status: 'checked_in' });
      }
    }

    writeAuditLog(tx, input.propertyId, {
      actorUid: staff.uid,
      actorRole: staff.role,
      action: 'booking.checked_in',
      targetPath: bookingRef.path,
      metadata: {
        bookingId: booking.id,
        roomId: booking.roomId,
      },
    });

    const response: BookingActionResponse = {
      bookingId: booking.id,
      status: nextStatus,
    };

    if (idemRef && idemKey) {
      writeIdempotencyCompleted(tx, idemRef, {
        key: idemKey,
        uid: staff.uid,
        operation: 'checkInBooking',
        requestHash,
        result: response,
      });
    }

    return response;
  });
});

export const checkOutBooking = onCall(async (request): Promise<BookingActionResponse> => {
  const input = parseSchema(BookingActionSchema, request.data);
  const staff = requireStaff(request, ['front_desk', 'admin', 'owner'], input.propertyId);

  const propRef = db.collection('properties').doc(input.propertyId);
  const bookingRef = propRef.collection('bookings').doc(input.bookingId);
  const [prePropSnap, preBookingSnap] = await Promise.all([propRef.get(), bookingRef.get()]);
  if (!prePropSnap.exists) {
    throw new HttpsError('not-found', `Property '${input.propertyId}' not found`);
  }
  if (!preBookingSnap.exists) {
    throw new HttpsError('not-found', `Booking '${input.bookingId}' not found`);
  }
  const preBusinessDate = (prePropSnap.data() as PropertyDoc).businessDate;
  const preBooking = preBookingSnap.data() as BookingDoc;
  const nights = computeNightsOrThrow(preBooking.checkIn, preBooking.checkOut);
  const roomRef = preBooking.roomId ? propRef.collection('rooms').doc(preBooking.roomId) : null;
  const idemKey = input.idempotencyKey ? `checkout_${input.idempotencyKey}` : null;
  const idemRef = idemKey ? propRef.collection('idempotency').doc(idemKey) : null;
  const requestHash = computeRequestHash({
    operation: 'checkOutBooking',
    propertyId: input.propertyId,
    bookingId: input.bookingId,
  });

  return db.runTransaction(async (tx) => {
    const refsToRead: DocumentReference[] = [
      ...(idemRef ? [idemRef] : []),
      propRef,
      auditDayRef(propRef, preBusinessDate),
      bookingRef,
    ];
    if (roomRef) refsToRead.push(roomRef);
    for (const dateKey of nights) {
      refsToRead.push(
        propRef.collection('availability').doc(`${preBooking.categoryId}_${dateKey}`),
      );
      if (preBooking.roomId) {
        refsToRead.push(
          propRef.collection('roomSchedules').doc(`${preBooking.roomId}_${dateKey}`),
        );
      }
    }

    const snaps = await txGetAllSorted(tx, refsToRead);
    if (idemRef) {
      const cached = checkIdempotencySnap<BookingActionResponse>(
        snaps.get(idemRef.path)!,
        requestHash,
      );
      if (cached) return cached;
    }
    const propSnap = snaps.get(propRef.path)!;
    const bookingSnap = snaps.get(bookingRef.path)!;
    if (!propSnap.exists) {
      throw new HttpsError('not-found', `Property '${input.propertyId}' not found`);
    }
    if (!bookingSnap.exists) {
      throw new HttpsError('not-found', `Booking '${input.bookingId}' not found`);
    }

    const property = propSnap.data() as PropertyDoc;
    if (property.businessDate !== preBusinessDate) {
      throw new HttpsError(
        'aborted',
        'Property business date changed concurrently; please retry checkOutBooking',
      );
    }
    await assertBusinessDayNotLocked(tx, propRef, preBusinessDate, snaps);

    const booking = bookingSnap.data() as BookingDoc;

    if (
      booking.checkIn !== preBooking.checkIn ||
      booking.checkOut !== preBooking.checkOut ||
      booking.roomId !== preBooking.roomId ||
      booking.categoryId !== preBooking.categoryId
    ) {
      throw new HttpsError(
        'aborted',
        'Booking dates or room changed concurrently; please retry checkOutBooking',
      );
    }

    let nextStatus: BookingStatus;
    try {
      nextStatus = transitionBooking(booking.status, 'check_out');
    } catch (err) {
      mapTransitionError(err);
    }

    const releaseStart =
      booking.checkIn > property.businessDate ? booking.checkIn : property.businessDate;
    let releasedNights = 0;

    for (const dateKey of nights) {
      if (dateKey >= releaseStart) {
        if (booking.roomId) {
          const schedRef = propRef
            .collection('roomSchedules')
            .doc(`${booking.roomId}_${dateKey}`);
          const schedSnap = snaps.get(schedRef.path);
          if (schedSnap?.exists) {
            tx.delete(schedRef);
          }
        }
        const availRef = propRef
          .collection('availability')
          .doc(`${booking.categoryId}_${dateKey}`);
        const availSnap = snaps.get(availRef.path);
        if (availSnap?.exists) {
          const sold = Number(availSnap.data()?.sold ?? 0);
          tx.update(availRef, { sold: Math.max(0, sold - 1) });
        }
        releasedNights++;
      }
    }

    if (roomRef && snaps.get(roomRef.path)?.exists) {
      tx.update(roomRef, {
        housekeepingStatus: 'dirty',
        housekeepingUpdatedBy: staff.uid,
        housekeepingUpdatedAt: FieldValue.serverTimestamp(),
      });
    }

    tx.update(bookingRef, {
      status: nextStatus,
      updatedAt: FieldValue.serverTimestamp(),
    });

    writeAuditLog(tx, input.propertyId, {
      actorUid: staff.uid,
      actorRole: staff.role,
      action: 'booking.checked_out',
      targetPath: bookingRef.path,
      metadata: {
        bookingId: booking.id,
        roomId: booking.roomId,
        releasedNights,
      },
    });

    const response: BookingActionResponse = {
      bookingId: booking.id,
      status: nextStatus,
      releasedNights,
    };

    if (idemRef && idemKey) {
      writeIdempotencyCompleted(tx, idemRef, {
        key: idemKey,
        uid: staff.uid,
        operation: 'checkOutBooking',
        requestHash,
        result: response,
      });
    }

    return response;
  });
});

async function releaseBookingWithEvent(
  event: 'cancel' | 'mark_no_show',
  propertyId: string,
  bookingId: string,
  actorUid: string,
  actorRole: StaffRole,
  idempotencyKey?: string,
): Promise<BookingActionResponse> {
  const propRef = db.collection('properties').doc(propertyId);
  const bookingRef = propRef.collection('bookings').doc(bookingId);
  const [prePropSnap, preBookingSnap] = await Promise.all([propRef.get(), bookingRef.get()]);
  if (!prePropSnap.exists) {
    throw new HttpsError('not-found', `Property '${propertyId}' not found`);
  }
  if (!preBookingSnap.exists) {
    throw new HttpsError('not-found', `Booking '${bookingId}' not found`);
  }
  const preBusinessDate = (prePropSnap.data() as PropertyDoc).businessDate;
  const preBooking = preBookingSnap.data() as BookingDoc;
  const nights = computeNightsOrThrow(preBooking.checkIn, preBooking.checkOut);
  const idemKey = idempotencyKey ? `${event}_${idempotencyKey}` : null;
  const idemRef = idemKey ? propRef.collection('idempotency').doc(idemKey) : null;
  const requestHash = computeRequestHash({
    operation: event,
    propertyId,
    bookingId,
  });

  return db.runTransaction(async (tx) => {
    const refsToRead: DocumentReference[] = [
      ...(idemRef ? [idemRef] : []),
      propRef,
      auditDayRef(propRef, preBusinessDate),
      bookingRef,
    ];
    for (const dateKey of nights) {
      refsToRead.push(
        propRef.collection('availability').doc(`${preBooking.categoryId}_${dateKey}`),
      );
      if (preBooking.roomId) {
        refsToRead.push(
          propRef.collection('roomSchedules').doc(`${preBooking.roomId}_${dateKey}`),
        );
      }
    }

    const snaps = await txGetAllSorted(tx, refsToRead);
    if (idemRef) {
      const cached = checkIdempotencySnap<BookingActionResponse>(
        snaps.get(idemRef.path)!,
        requestHash,
      );
      if (cached) return cached;
    }
    const propSnap = snaps.get(propRef.path)!;
    if (!propSnap.exists) {
      throw new HttpsError('not-found', `Property '${propertyId}' not found`);
    }
    const property = propSnap.data() as PropertyDoc;
    if (property.businessDate !== preBusinessDate) {
      throw new HttpsError(
        'aborted',
        `Property business date changed concurrently; please retry ${event}`,
      );
    }
    await assertBusinessDayNotLocked(tx, propRef, preBusinessDate, snaps);

    const bookingSnap = snaps.get(bookingRef.path)!;
    if (!bookingSnap.exists) {
      throw new HttpsError('not-found', `Booking '${bookingId}' not found`);
    }
    const booking = bookingSnap.data() as BookingDoc;

    if (
      booking.checkIn !== preBooking.checkIn ||
      booking.checkOut !== preBooking.checkOut ||
      booking.roomId !== preBooking.roomId ||
      booking.categoryId !== preBooking.categoryId
    ) {
      throw new HttpsError(
        'aborted',
        `Booking dates or room changed concurrently; please retry ${event}`,
      );
    }

    let nextStatus: BookingStatus;
    try {
      nextStatus = transitionBooking(booking.status, event);
    } catch (err) {
      mapTransitionError(err);
    }

    for (const dateKey of nights) {
      if (booking.roomId) {
        const schedRef = propRef
          .collection('roomSchedules')
          .doc(`${booking.roomId}_${dateKey}`);
        const schedSnap = snaps.get(schedRef.path);
        if (schedSnap?.exists) {
          tx.delete(schedRef);
        }
      }
      const availRef = propRef
        .collection('availability')
        .doc(`${booking.categoryId}_${dateKey}`);
      const availSnap = snaps.get(availRef.path);
      if (availSnap?.exists) {
        const sold = Number(availSnap.data()?.sold ?? 0);
        tx.update(availRef, { sold: Math.max(0, sold - 1) });
      }
    }

    tx.update(bookingRef, {
      status: nextStatus,
      updatedAt: FieldValue.serverTimestamp(),
    });

    if (event === 'cancel') {
      enqueueNotificationOutbox(tx, propertyId, {
        eventType: 'booking_cancelled',
        recipientType: 'guest',
        bookingId: booking.id,
        confirmationCode: booking.confirmationCode,
      });
    }

    writeAuditLog(tx, propertyId, {
      actorUid,
      actorRole,
      action: event === 'cancel' ? 'booking.cancelled' : 'booking.no_show',
      targetPath: bookingRef.path,
      metadata: {
        bookingId: booking.id,
        releasedNights: nights.length,
      },
    });

    const response: BookingActionResponse = {
      bookingId: booking.id,
      status: nextStatus,
      releasedNights: nights.length,
    };

    if (idemRef && idemKey) {
      writeIdempotencyCompleted(tx, idemRef, {
        key: idemKey,
        uid: actorUid,
        operation: event,
        requestHash,
        result: response,
      });
    }

    return response;
  });
}

export const cancelBooking = onCall(async (request): Promise<BookingActionResponse> => {
  const input = parseSchema(BookingActionSchema, request.data);
  const staff = requireStaff(request, ['front_desk', 'admin', 'owner'], input.propertyId);
  return releaseBookingWithEvent(
    'cancel',
    input.propertyId,
    input.bookingId,
    staff.uid,
    staff.role,
    input.idempotencyKey,
  );
});

export const markNoShowBooking = onCall(async (request): Promise<BookingActionResponse> => {
  const input = parseSchema(BookingActionSchema, request.data);
  const staff = requireStaff(request, ['front_desk', 'admin', 'owner'], input.propertyId);
  return releaseBookingWithEvent(
    'mark_no_show',
    input.propertyId,
    input.bookingId,
    staff.uid,
    staff.role,
    input.idempotencyKey,
  );
});

export const moveRoom = onCall(async (request): Promise<MoveRoomResponse> => {
  const input = parseSchema(MoveRoomSchema, request.data);
  const staff = requireStaff(request, ['front_desk', 'admin', 'owner'], input.propertyId);

  const propRef = db.collection('properties').doc(input.propertyId);
  const bookingRef = propRef.collection('bookings').doc(input.bookingId);
  const targetRoomRef = propRef.collection('rooms').doc(input.targetRoomId);

  const [prePropSnap, preBookingSnap, preTargetRoomSnap] = await Promise.all([
    propRef.get(),
    bookingRef.get(),
    targetRoomRef.get(),
  ]);
  if (!prePropSnap.exists) {
    throw new HttpsError('not-found', `Property '${input.propertyId}' not found`);
  }
  if (!preBookingSnap.exists) {
    throw new HttpsError('not-found', `Booking '${input.bookingId}' not found`);
  }
  if (!preTargetRoomSnap.exists) {
    throw new HttpsError('not-found', `Target room '${input.targetRoomId}' not found`);
  }
  const preMoveBusinessDate = (prePropSnap.data() as PropertyDoc).businessDate;
  const preBooking = preBookingSnap.data() as BookingDoc;
  const preTargetRoom = preTargetRoomSnap.data() as RoomDoc;
  const allNights = computeNightsOrThrow(preBooking.checkIn, preBooking.checkOut);
  const oldRoomRef = preBooking.roomId ? propRef.collection('rooms').doc(preBooking.roomId) : null;
  const oldCatRef = propRef.collection('roomCategories').doc(preBooking.categoryId);
  const targetCatRef = propRef.collection('roomCategories').doc(preTargetRoom.categoryId);
  const pricingMode = input.pricingMode ?? 'complimentary_upgrade';
  const idemKey = input.idempotencyKey ? `move_${input.idempotencyKey}` : null;
  const idemRef = idemKey ? propRef.collection('idempotency').doc(idemKey) : null;
  const requestHash = computeRequestHash({
    operation: 'moveRoom',
    propertyId: input.propertyId,
    bookingId: input.bookingId,
    targetRoomId: input.targetRoomId,
    pricingMode,
  });

  if (idemRef) {
    const preIdemSnap = await idemRef.get();
    const cached = checkIdempotencySnap<MoveRoomResponse>(preIdemSnap, requestHash);
    if (cached) return cached;
  }

  const [oldCatRules, targetCatRules] =
    preTargetRoom.categoryId !== preBooking.categoryId && pricingMode === 'reprice'
      ? await Promise.all([
          loadCategoryRateRules(input.propertyId, preBooking.categoryId),
          loadCategoryRateRules(input.propertyId, preTargetRoom.categoryId),
        ])
      : [[], []];

  return db.runTransaction(async (tx) => {
    const refsToRead: DocumentReference[] = [
      ...(idemRef ? [idemRef] : []),
      propRef,
      auditDayRef(propRef, preMoveBusinessDate),
      bookingRef,
      oldCatRef,
      targetRoomRef,
      targetCatRef,
    ];
    if (oldRoomRef) refsToRead.push(oldRoomRef);
    for (const dateKey of allNights) {
      refsToRead.push(
        propRef.collection('roomSchedules').doc(`${input.targetRoomId}_${dateKey}`),
      );
      if (preBooking.roomId) {
        refsToRead.push(
          propRef.collection('roomSchedules').doc(`${preBooking.roomId}_${dateKey}`),
        );
      }
      if (preTargetRoom.categoryId !== preBooking.categoryId) {
        refsToRead.push(
          propRef.collection('availability').doc(`${preBooking.categoryId}_${dateKey}`),
        );
        refsToRead.push(
          propRef.collection('availability').doc(`${preTargetRoom.categoryId}_${dateKey}`),
        );
      }
    }

    const snaps = await txGetAllSorted(tx, refsToRead);
    if (idemRef) {
      const cached = checkIdempotencySnap<MoveRoomResponse>(
        snaps.get(idemRef.path)!,
        requestHash,
      );
      if (cached) return cached;
    }
    const propSnap = snaps.get(propRef.path)!;
    const bookingSnap = snaps.get(bookingRef.path)!;
    const oldCatSnap = snaps.get(oldCatRef.path)!;
    const targetRoomSnap = snaps.get(targetRoomRef.path)!;
    const targetCatSnap = snaps.get(targetCatRef.path)!;

    if (!propSnap.exists || !bookingSnap.exists || !targetRoomSnap.exists || !targetCatSnap.exists) {
      throw new HttpsError('not-found', 'Booking, property, room, or category not found');
    }

    const property = propSnap.data() as PropertyDoc;
    if (property.businessDate !== preMoveBusinessDate) {
      throw new HttpsError(
        'aborted',
        'Property business date changed concurrently; please retry moveRoom',
      );
    }
    await assertBusinessDayNotLocked(tx, propRef, preMoveBusinessDate, snaps);
    const booking = bookingSnap.data() as BookingDoc;

    if (
      booking.checkIn !== preBooking.checkIn ||
      booking.checkOut !== preBooking.checkOut ||
      booking.roomId !== preBooking.roomId ||
      booking.categoryId !== preBooking.categoryId
    ) {
      throw new HttpsError(
        'aborted',
        'Booking dates or room changed concurrently; please retry moveRoom',
      );
    }
    const targetRoom = targetRoomSnap.data() as RoomDoc;
    const targetCat = targetCatSnap.data() as RoomCategoryDoc;

    if (
      booking.status !== 'pending_payment' &&
      booking.status !== 'confirmed' &&
      booking.status !== 'checked_in'
    ) {
      throw new HttpsError(
        'failed-precondition',
        `Cannot move room when booking status is '${booking.status}'`,
      );
    }

    if (targetRoom.housekeepingStatus === 'out_of_order') {
      throw new HttpsError(
        'failed-precondition',
        `Target room ${targetRoom.roomNumber} is out_of_order`,
      );
    }

    const nightsToMove =
      booking.status === 'checked_in'
        ? allNights.filter(
            (d) => d >= (booking.checkIn > property.businessDate ? booking.checkIn : property.businessDate),
          )
        : allNights;

    const categoryChanged = targetRoom.categoryId !== booking.categoryId;

    for (const dateKey of nightsToMove) {
      if (booking.roomId !== input.targetRoomId) {
        const targetSchedRef = propRef
          .collection('roomSchedules')
          .doc(`${input.targetRoomId}_${dateKey}`);
        const targetSchedSnap = snaps.get(targetSchedRef.path)!;
        if (targetSchedSnap.exists) {
          throw new HttpsError(
            'already-exists',
            `Target room ${targetRoom.roomNumber} is already locked on ${dateKey}`,
          );
        }

        if (booking.roomId) {
          const oldSchedRef = propRef
            .collection('roomSchedules')
            .doc(`${booking.roomId}_${dateKey}`);
          if (snaps.get(oldSchedRef.path)?.exists) {
            tx.delete(oldSchedRef);
          }
        }

        tx.set(targetSchedRef, {
          roomId: input.targetRoomId,
          dateKey,
          categoryId: targetRoom.categoryId,
          lockType: 'booking',
          bookingId: booking.id,
          holdId: null,
          status: booking.status === 'checked_in' ? 'checked_in' : 'confirmed',
        });
      }

      if (categoryChanged) {
        const oldAvailRef = propRef
          .collection('availability')
          .doc(`${booking.categoryId}_${dateKey}`);
        const oldAvailSnap = snaps.get(oldAvailRef.path);
        if (oldAvailSnap?.exists) {
          const oldSold = Number(oldAvailSnap.data()?.sold ?? 0);
          tx.update(oldAvailRef, { sold: Math.max(0, oldSold - 1) });
        }

        const newAvailRef = propRef
          .collection('availability')
          .doc(`${targetRoom.categoryId}_${dateKey}`);
        const newAvailSnap = snaps.get(newAvailRef.path);
        if (newAvailSnap?.exists) {
          const avail = newAvailSnap.data()!;
          const sold = Number(avail.sold ?? 0);
          const activeHolds = Number(avail.activeHolds ?? 0);
          const physicalRooms = Number(avail.physicalRooms ?? targetCat.physicalRoomCount);
          const overbookingBuffer = Number(
            avail.overbookingBuffer ?? property.overbookingBuffer ?? 0,
          );
          if (!canSellCategoryNight({ sold, activeHolds, physicalRooms, overbookingBuffer })) {
            throw new HttpsError(
              'failed-precondition',
              `Target category '${targetRoom.categoryId}' has no availability on ${dateKey}`,
            );
          }
          tx.update(newAvailRef, { sold: sold + 1 });
        } else {
          const physicalRooms = targetCat.physicalRoomCount;
          const overbookingBuffer = property.overbookingBuffer ?? 0;
          if (!canSellCategoryNight({ sold: 0, activeHolds: 0, physicalRooms, overbookingBuffer })) {
            throw new HttpsError(
              'failed-precondition',
              `Target category '${targetRoom.categoryId}' has no physical rooms on ${dateKey}`,
            );
          }
          tx.set(newAvailRef, {
            categoryId: targetRoom.categoryId,
            dateKey,
            physicalRooms,
            overbookingBuffer,
            sold: 1,
            activeHolds: 0,
            rateCentavos: targetCat.baseRateCentavos,
          });
        }
      }
    }

    if (
      booking.status === 'checked_in' &&
      oldRoomRef &&
      booking.roomId !== input.targetRoomId &&
      snaps.get(oldRoomRef.path)?.exists
    ) {
      tx.update(oldRoomRef, {
        housekeepingStatus: 'dirty',
        housekeepingUpdatedBy: staff.uid,
        housekeepingUpdatedAt: FieldValue.serverTimestamp(),
      });
    }

    let nextTotalCentavos = booking.totalCentavos;
    let nextBalanceCentavos = booking.balanceCentavos;
    let nextPaymentStatus = booking.paymentStatus;
    let nextOverpaidCentavos = booking.overpaidCentavos ?? 0;

    if (categoryChanged) {
      if (pricingMode === 'reprice' && oldCatSnap.exists) {
        const oldCat = oldCatSnap.data() as RoomCategoryDoc;
        const oldSlice = quoteStayNightsCentavos(oldCat.baseRateCentavos, nightsToMove, oldCatRules);
        const newSlice = quoteStayNightsCentavos(
          targetCat.baseRateCentavos,
          nightsToMove,
          targetCatRules,
        );
        const delta = newSlice.totalCentavos - oldSlice.totalCentavos;
        nextTotalCentavos = assertCentavos(Math.max(0, booking.totalCentavos + delta));
        const moveSummary = computeBookingPaymentSummary({
          totalCentavos: nextTotalCentavos,
          paidCentavos: booking.paidCentavos,
          refundedCentavos: booking.refundedCentavos ?? 0,
        });
        nextBalanceCentavos = moveSummary.balanceCentavos;
        nextOverpaidCentavos = moveSummary.overpaidCentavos;
        nextPaymentStatus = moveSummary.paymentStatus;

        if (delta !== 0) {
          writeTransactionEntry(tx, input.propertyId, {
            bookingId: booking.id,
            paymentSessionId: null,
            type: 'upgrade_delta',
            direction: delta > 0 ? 'debit' : 'credit',
            amountCentavos: Math.abs(delta),
            providerRef: null,
            reason: `Room category move repriced (${booking.categoryId} -> ${targetRoom.categoryId})`,
            actorUid: staff.uid,
            businessDate: property.businessDate,
          });
        }
      } else {
        writeTransactionEntry(tx, input.propertyId, {
          bookingId: booking.id,
          paymentSessionId: null,
          type: 'complimentary_upgrade',
          direction: 'debit',
          amountCentavos: 0,
          providerRef: null,
          reason: `Complimentary move (${booking.categoryId} -> ${targetRoom.categoryId})`,
          actorUid: staff.uid,
          businessDate: property.businessDate,
        });
      }
    }

    tx.update(bookingRef, {
      roomId: input.targetRoomId,
      categoryId: targetRoom.categoryId,
      totalCentavos: nextTotalCentavos,
      balanceCentavos: nextBalanceCentavos,
      paymentStatus: nextPaymentStatus,
      overpaidCentavos: nextOverpaidCentavos,
      updatedAt: FieldValue.serverTimestamp(),
    });

    writeAuditLog(tx, input.propertyId, {
      actorUid: staff.uid,
      actorRole: staff.role,
      action: 'booking.room_moved',
      targetPath: bookingRef.path,
      metadata: {
        bookingId: booking.id,
        fromRoomId: booking.roomId,
        toRoomId: input.targetRoomId,
        fromCategoryId: booking.categoryId,
        toCategoryId: targetRoom.categoryId,
        pricingMode,
      },
    });

    const response: MoveRoomResponse = {
      bookingId: booking.id,
      roomId: input.targetRoomId,
      categoryId: targetRoom.categoryId,
      totalCentavos: nextTotalCentavos,
      balanceCentavos: nextBalanceCentavos,
    };

    if (idemRef && idemKey) {
      writeIdempotencyCompleted(tx, idemRef, {
        key: idemKey,
        uid: staff.uid,
        operation: 'moveRoom',
        requestHash,
        result: response,
      });
    }

    return response;
  });
});

export const extendStay = onCall(async (request): Promise<ExtendStayResponse> => {
  const input = parseSchema(ExtendStaySchema, request.data);
  const staff = requireStaff(request, ['front_desk', 'admin', 'owner'], input.propertyId);

  const propRef = db.collection('properties').doc(input.propertyId);
  const bookingRef = propRef.collection('bookings').doc(input.bookingId);
  const idemKey = input.idempotencyKey ? `extend_${input.idempotencyKey}` : null;
  const idemRef = idemKey ? propRef.collection('idempotency').doc(idemKey) : null;
  const requestHash = computeRequestHash({
    operation: 'extendStay',
    propertyId: input.propertyId,
    bookingId: input.bookingId,
    newCheckOut: input.newCheckOut,
  });

  if (idemRef) {
    const preIdemSnap = await idemRef.get();
    const cached = checkIdempotencySnap<ExtendStayResponse>(preIdemSnap, requestHash);
    if (cached) return cached;
  }

  const [preExtendPropSnap, preBookingSnap] = await Promise.all([propRef.get(), bookingRef.get()]);
  if (!preExtendPropSnap.exists) {
    throw new HttpsError('not-found', `Property '${input.propertyId}' not found`);
  }
  if (!preBookingSnap.exists) {
    throw new HttpsError('not-found', `Booking '${input.bookingId}' not found`);
  }
  const preExtendBusinessDate = (preExtendPropSnap.data() as PropertyDoc).businessDate;
  const preBooking = preBookingSnap.data() as BookingDoc;

  if (input.newCheckOut <= preBooking.checkOut) {
    throw new HttpsError(
      'invalid-argument',
      `newCheckOut (${input.newCheckOut}) must be strictly after current checkOut (${preBooking.checkOut})`,
    );
  }

  const allNights = computeNightsOrThrow(preBooking.checkIn, input.newCheckOut);
  const addedNights = computeNightsOrThrow(preBooking.checkOut, input.newCheckOut);
  const rules = await loadCategoryRateRules(input.propertyId, preBooking.categoryId);
  const catRef = propRef.collection('roomCategories').doc(preBooking.categoryId);

  return db.runTransaction(async (tx) => {
    const refsToRead: DocumentReference[] = [
      ...(idemRef ? [idemRef] : []),
      propRef,
      auditDayRef(propRef, preExtendBusinessDate),
      catRef,
      bookingRef,
    ];
    for (const dateKey of addedNights) {
      refsToRead.push(
        propRef.collection('availability').doc(`${preBooking.categoryId}_${dateKey}`),
      );
      if (preBooking.roomId) {
        refsToRead.push(
          propRef.collection('roomSchedules').doc(`${preBooking.roomId}_${dateKey}`),
        );
      }
    }

    const snaps = await txGetAllSorted(tx, refsToRead);
    if (idemRef) {
      const cached = checkIdempotencySnap<ExtendStayResponse>(
        snaps.get(idemRef.path)!,
        requestHash,
      );
      if (cached) return cached;
    }
    const propSnap = snaps.get(propRef.path)!;
    const catSnap = snaps.get(catRef.path)!;
    const bookingSnap = snaps.get(bookingRef.path)!;

    if (!propSnap.exists || !catSnap.exists || !bookingSnap.exists) {
      throw new HttpsError('not-found', 'Property, category, or booking not found');
    }

    const property = propSnap.data() as PropertyDoc;
    if (property.businessDate !== preExtendBusinessDate) {
      throw new HttpsError(
        'aborted',
        'Property business date changed concurrently; please retry extendStay',
      );
    }
    await assertBusinessDayNotLocked(tx, propRef, preExtendBusinessDate, snaps);
    const category = catSnap.data() as RoomCategoryDoc;
    const booking = bookingSnap.data() as BookingDoc;

    if (
      booking.checkIn !== preBooking.checkIn ||
      booking.checkOut !== preBooking.checkOut ||
      booking.roomId !== preBooking.roomId ||
      booking.categoryId !== preBooking.categoryId
    ) {
      throw new HttpsError(
        'aborted',
        'Booking dates or room changed concurrently; please retry extendStay',
      );
    }

    if (
      booking.status !== 'pending_payment' &&
      booking.status !== 'confirmed' &&
      booking.status !== 'checked_in'
    ) {
      throw new HttpsError(
        'failed-precondition',
        `Cannot extend stay with status '${booking.status}'`,
      );
    }

    const addedQuote = quoteStayNightsCentavos(category.baseRateCentavos, addedNights, rules);

    for (let i = 0; i < addedNights.length; i++) {
      const dateKey = addedNights[i]!;
      if (booking.roomId) {
        const schedRef = propRef
          .collection('roomSchedules')
          .doc(`${booking.roomId}_${dateKey}`);
        const schedSnap = snaps.get(schedRef.path)!;
        if (schedSnap.exists) {
          throw new HttpsError(
            'already-exists',
            `Room is already locked on ${dateKey}`,
          );
        }
        tx.set(schedRef, {
          roomId: booking.roomId,
          dateKey,
          categoryId: booking.categoryId,
          lockType: 'booking',
          bookingId: booking.id,
          holdId: null,
          status: booking.status === 'checked_in' ? 'checked_in' : 'confirmed',
        });
      }

      const availRef = propRef
        .collection('availability')
        .doc(`${booking.categoryId}_${dateKey}`);
      const availSnap = snaps.get(availRef.path)!;
      if (availSnap.exists) {
        const avail = availSnap.data()!;
        const sold = Number(avail.sold ?? 0);
        const activeHolds = Number(avail.activeHolds ?? 0);
        const physicalRooms = Number(avail.physicalRooms ?? category.physicalRoomCount);
        const overbookingBuffer = Number(avail.overbookingBuffer ?? property.overbookingBuffer ?? 0);
        if (!canSellCategoryNight({ sold, activeHolds, physicalRooms, overbookingBuffer })) {
          throw new HttpsError(
            'failed-precondition',
            `Category '${booking.categoryId}' is sold out on ${dateKey}`,
          );
        }
        tx.update(availRef, { sold: sold + 1 });
      } else {
        const physicalRooms = category.physicalRoomCount;
        const overbookingBuffer = property.overbookingBuffer ?? 0;
        if (!canSellCategoryNight({ sold: 0, activeHolds: 0, physicalRooms, overbookingBuffer })) {
          throw new HttpsError(
            'failed-precondition',
            `Category '${booking.categoryId}' has no physical rooms on ${dateKey}`,
          );
        }
        tx.set(availRef, {
          categoryId: booking.categoryId,
          dateKey,
          physicalRooms,
          overbookingBuffer,
          sold: 1,
          activeHolds: 0,
          rateCentavos: addedQuote.nightlyRates[i]!,
        });
      }
    }

    const totalCentavos = assertCentavos(booking.totalCentavos + addedQuote.totalCentavos);
    const extendSummary = computeBookingPaymentSummary({
      totalCentavos,
      paidCentavos: booking.paidCentavos,
      refundedCentavos: booking.refundedCentavos ?? 0,
    });
    const balanceCentavos = extendSummary.balanceCentavos;
    const paymentStatus: PaymentStatus = extendSummary.paymentStatus;

    tx.update(bookingRef, {
      checkOut: input.newCheckOut,
      nights: allNights.length,
      totalCentavos,
      balanceCentavos,
      overpaidCentavos: extendSummary.overpaidCentavos,
      paymentStatus,
      updatedAt: FieldValue.serverTimestamp(),
    });

    writeTransactionEntry(tx, input.propertyId, {
      bookingId: booking.id,
      paymentSessionId: null,
      type: 'stay_modification_delta',
      direction: 'debit',
      amountCentavos: addedQuote.totalCentavos,
      providerRef: null,
      reason: `Stay extended to ${input.newCheckOut}`,
      actorUid: staff.uid,
      businessDate: property.businessDate,
    });

    writeAuditLog(tx, input.propertyId, {
      actorUid: staff.uid,
      actorRole: staff.role,
      action: 'booking.stay_extended',
      targetPath: bookingRef.path,
      metadata: {
        bookingId: booking.id,
        newCheckOut: input.newCheckOut,
        addedCentavos: addedQuote.totalCentavos,
      },
    });

    const response: ExtendStayResponse = {
      bookingId: booking.id,
      checkOut: input.newCheckOut,
      nights: allNights.length,
      totalCentavos,
      balanceCentavos,
      paymentStatus,
    };

    if (idemRef && idemKey) {
      writeIdempotencyCompleted(tx, idemRef, {
        key: idemKey,
        uid: staff.uid,
        operation: 'extendStay',
        requestHash,
        result: response,
      });
    }

    return response;
  });
});

export const modifyBookingDates = onCall(
  async (request): Promise<ModifyBookingDatesResponse> => {
    const input = parseSchema(ModifyBookingDatesSchema, request.data);
    const staff = requireStaff(request, ['front_desk', 'admin', 'owner'], input.propertyId);

    const propRef = db.collection('properties').doc(input.propertyId);
    const bookingRef = propRef.collection('bookings').doc(input.bookingId);
    const idemKey = input.idempotencyKey ? `modify_${input.idempotencyKey}` : null;
    const idemRef = idemKey ? propRef.collection('idempotency').doc(idemKey) : null;
    const requestHash = computeRequestHash({
      operation: 'modifyBookingDates',
      propertyId: input.propertyId,
      bookingId: input.bookingId,
      newCheckIn: input.newCheckIn,
      newCheckOut: input.newCheckOut,
    });

    if (idemRef) {
      const preIdemSnap = await idemRef.get();
      const cached = checkIdempotencySnap<ModifyBookingDatesResponse>(preIdemSnap, requestHash);
      if (cached) return cached;
    }

    const [preModifyPropSnap, preBookingSnap] = await Promise.all([
      propRef.get(),
      bookingRef.get(),
    ]);
    if (!preModifyPropSnap.exists) {
      throw new HttpsError('not-found', `Property '${input.propertyId}' not found`);
    }
    if (!preBookingSnap.exists) {
      throw new HttpsError('not-found', `Booking '${input.bookingId}' not found`);
    }
    const preModifyBusinessDate = (preModifyPropSnap.data() as PropertyDoc).businessDate;
    const preBooking = preBookingSnap.data() as BookingDoc;
    const oldNights = computeNightsOrThrow(preBooking.checkIn, preBooking.checkOut);
    const newNights = computeNightsOrThrow(input.newCheckIn, input.newCheckOut);
    const oldSet = new Set(oldNights);
    const newSet = new Set(newNights);
    const droppedNights = oldNights.filter((d) => !newSet.has(d));
    const addedNights = newNights.filter((d) => !oldSet.has(d));

    const rules = await loadCategoryRateRules(input.propertyId, preBooking.categoryId);
    const catRef = propRef.collection('roomCategories').doc(preBooking.categoryId);

    return db.runTransaction(async (tx) => {
      const refsToRead: DocumentReference[] = [
        ...(idemRef ? [idemRef] : []),
        propRef,
        auditDayRef(propRef, preModifyBusinessDate),
        ...(input.newCheckIn !== preBooking.checkIn
          ? [
              auditDayRef(propRef, preBooking.checkIn),
              auditDayRef(propRef, input.newCheckIn),
            ]
          : []),
        catRef,
        bookingRef,
      ];
      const touchedNights = [...new Set([...droppedNights, ...addedNights])];
      for (const dateKey of touchedNights) {
        refsToRead.push(
          propRef.collection('availability').doc(`${preBooking.categoryId}_${dateKey}`),
        );
        if (preBooking.roomId) {
          refsToRead.push(
            propRef.collection('roomSchedules').doc(`${preBooking.roomId}_${dateKey}`),
          );
        }
      }

      const snaps = await txGetAllSorted(tx, refsToRead);
      if (idemRef) {
        const cached = checkIdempotencySnap<ModifyBookingDatesResponse>(
          snaps.get(idemRef.path)!,
          requestHash,
        );
        if (cached) return cached;
      }

      const propSnap = snaps.get(propRef.path)!;
      const catSnap = snaps.get(catRef.path)!;
      const bookingSnap = snaps.get(bookingRef.path)!;
      if (!propSnap.exists || !catSnap.exists || !bookingSnap.exists) {
        throw new HttpsError('not-found', 'Property, category, or booking not found');
      }

      const property = propSnap.data() as PropertyDoc;
      if (property.businessDate !== preModifyBusinessDate) {
        throw new HttpsError(
          'aborted',
          'Property business date changed concurrently; please retry modifyBookingDates',
        );
      }
      const category = catSnap.data() as RoomCategoryDoc;
      const booking = bookingSnap.data() as BookingDoc;

      if (
        booking.checkIn !== preBooking.checkIn ||
        booking.checkOut !== preBooking.checkOut ||
        booking.roomId !== preBooking.roomId ||
        booking.categoryId !== preBooking.categoryId
      ) {
        throw new HttpsError(
          'aborted',
          'Booking dates or room changed concurrently; please retry modifyBookingDates',
        );
      }

      await assertBusinessDayNotLocked(tx, propRef, preModifyBusinessDate, snaps);
      if (input.newCheckIn !== booking.checkIn) {
        await assertBusinessDayNotLocked(tx, propRef, booking.checkIn, snaps);
        await assertBusinessDayNotLocked(tx, propRef, input.newCheckIn, snaps);
      }

      if (
        booking.status !== 'pending_payment' &&
        booking.status !== 'confirmed' &&
        booking.status !== 'checked_in'
      ) {
        throw new HttpsError(
          'failed-precondition',
          `Cannot modify dates with status '${booking.status}'`,
        );
      }

      if (booking.status === 'checked_in' && input.newCheckIn !== booking.checkIn) {
        throw new HttpsError(
          'failed-precondition',
          'Cannot change check-in date after check-in',
        );
      }

      if (booking.status === 'checked_in' && input.newCheckOut <= property.businessDate) {
        throw new HttpsError(
          'failed-precondition',
          `Checked-in check-out (${input.newCheckOut}) must be after business date (${property.businessDate})`,
        );
      }

      // Release dropped nights
      for (const dateKey of droppedNights) {
        if (booking.roomId) {
          const schedRef = propRef
            .collection('roomSchedules')
            .doc(`${booking.roomId}_${dateKey}`);
          if (snaps.get(schedRef.path)?.exists) {
            tx.delete(schedRef);
          }
        }
        const availRef = propRef
          .collection('availability')
          .doc(`${booking.categoryId}_${dateKey}`);
        const availSnap = snaps.get(availRef.path);
        if (availSnap?.exists) {
          const sold = Number(availSnap.data()?.sold ?? 0);
          tx.update(availRef, { sold: Math.max(0, sold - 1) });
        }
      }

      // Acquire added nights
      const fullQuote = quoteStayNightsCentavos(category.baseRateCentavos, newNights, rules);
      const rateByNight = new Map<string, number>();
      newNights.forEach((d, idx) => rateByNight.set(d, fullQuote.nightlyRates[idx]!));

      for (const dateKey of addedNights) {
        if (booking.roomId) {
          const schedRef = propRef
            .collection('roomSchedules')
            .doc(`${booking.roomId}_${dateKey}`);
          if (snaps.get(schedRef.path)?.exists) {
            throw new HttpsError('already-exists', `Room is already locked on ${dateKey}`);
          }
          tx.set(schedRef, {
            roomId: booking.roomId,
            dateKey,
            categoryId: booking.categoryId,
            lockType: 'booking',
            bookingId: booking.id,
            holdId: null,
            status: booking.status === 'checked_in' ? 'checked_in' : 'confirmed',
          });
        }

        const availRef = propRef
          .collection('availability')
          .doc(`${booking.categoryId}_${dateKey}`);
        const availSnap = snaps.get(availRef.path)!;
        if (availSnap.exists) {
          const avail = availSnap.data()!;
          const sold = Number(avail.sold ?? 0);
          const activeHolds = Number(avail.activeHolds ?? 0);
          const physicalRooms = Number(avail.physicalRooms ?? category.physicalRoomCount);
          const overbookingBuffer = Number(
            avail.overbookingBuffer ?? property.overbookingBuffer ?? 0,
          );
          if (!canSellCategoryNight({ sold, activeHolds, physicalRooms, overbookingBuffer })) {
            throw new HttpsError(
              'failed-precondition',
              `Category '${booking.categoryId}' is sold out on ${dateKey}`,
            );
          }
          tx.update(availRef, { sold: sold + 1 });
        } else {
          const physicalRooms = category.physicalRoomCount;
          const overbookingBuffer = property.overbookingBuffer ?? 0;
          if (!canSellCategoryNight({ sold: 0, activeHolds: 0, physicalRooms, overbookingBuffer })) {
            throw new HttpsError(
              'failed-precondition',
              `Category '${booking.categoryId}' has no physical rooms on ${dateKey}`,
            );
          }
          tx.set(availRef, {
            categoryId: booking.categoryId,
            dateKey,
            physicalRooms,
            overbookingBuffer,
            sold: 1,
            activeHolds: 0,
            rateCentavos: rateByNight.get(dateKey) ?? category.baseRateCentavos,
          });
        }
      }

      const extrasTotalCentavos = assertCentavos(booking.extrasTotalCentavos ?? 0);
      const totalCentavos = assertCentavos(fullQuote.totalCentavos + extrasTotalCentavos);
      const modifySummary = computeBookingPaymentSummary({
        totalCentavos,
        paidCentavos: booking.paidCentavos,
        refundedCentavos: booking.refundedCentavos ?? 0,
      });
      const balanceCentavos = modifySummary.balanceCentavos;
      const overpaidCentavos = modifySummary.overpaidCentavos;
      const paymentStatus: PaymentStatus = modifySummary.paymentStatus;
      const delta = totalCentavos - booking.totalCentavos;

      tx.update(bookingRef, {
        checkIn: input.newCheckIn,
        checkOut: input.newCheckOut,
        nights: newNights.length,
        totalCentavos,
        balanceCentavos,
        overpaidCentavos,
        paymentStatus,
        updatedAt: FieldValue.serverTimestamp(),
      });

      if (delta !== 0) {
        writeTransactionEntry(tx, input.propertyId, {
          bookingId: booking.id,
          paymentSessionId: null,
          type: 'stay_modification_delta',
          direction: delta > 0 ? 'debit' : 'credit',
          amountCentavos: Math.abs(delta),
          providerRef: null,
          reason: `Dates modified (${booking.checkIn}..${booking.checkOut} -> ${input.newCheckIn}..${input.newCheckOut})`,
          actorUid: staff.uid,
          businessDate: property.businessDate,
        });
      }

      writeAuditLog(tx, input.propertyId, {
        actorUid: staff.uid,
        actorRole: staff.role,
        action: 'booking.dates_modified',
        targetPath: bookingRef.path,
        metadata: {
          bookingId: booking.id,
          newCheckIn: input.newCheckIn,
          newCheckOut: input.newCheckOut,
          totalCentavos,
        },
      });

      const response: ModifyBookingDatesResponse = {
        bookingId: booking.id,
        checkIn: input.newCheckIn,
        checkOut: input.newCheckOut,
        nights: newNights.length,
        totalCentavos,
        balanceCentavos,
        paymentStatus,
      };

      if (idemRef && idemKey) {
        writeIdempotencyCompleted(tx, idemRef, {
          key: idemKey,
          uid: staff.uid,
          operation: 'modifyBookingDates',
          requestHash,
          result: response,
        });
      }

      return response;
    });
  },
);
