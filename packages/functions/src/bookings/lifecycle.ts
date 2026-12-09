import crypto from 'node:crypto';
import {
  assertCentavos,
  BookingActionSchema,
  CreateBookingSchema,
  CURRENCY,
  ExtendStaySchema,
  generateConfirmationCode,
  InvalidTransitionError,
  MoveRoomSchema,
  transitionBooking,
  type BookingActionResponse,
  type BookingDoc,
  type BookingStatus,
  type CreateBookingResponse,
  type ExtendStayResponse,
  type MoveRoomResponse,
  type PaymentStatus,
  type PropertyDoc,
  type RoomCategoryDoc,
  type RoomDoc,
} from '@hms/domain';
import { canSellCategoryNight } from '@hms/domain';
import type { DocumentReference } from 'firebase-admin/firestore';
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { requireStaff } from '../auth/rbac';
import { FieldValue, db } from '../firebase';
import {
  computeNightsOrThrow,
  generateStayToken,
  hashStayToken,
  loadCategoryRateRules,
  parseSchema,
  quoteStayNightsCentavos,
  txGetAllSorted,
  writeAuditLog,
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
  const bookingRef = propRef.collection('bookings').doc();

  return db.runTransaction(async (tx) => {
    const refsToRead: DocumentReference[] = [idemRef, propRef, catRef];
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
    const idemSnap = snaps.get(idemRef.path)!;
    if (idemSnap.exists) {
      return idemSnap.data()!.result as CreateBookingResponse;
    }

    const propSnap = snaps.get(propRef.path)!;
    if (!propSnap.exists) {
      throw new HttpsError('not-found', `Property '${input.propertyId}' not found`);
    }
    const property = propSnap.data() as PropertyDoc;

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
      ...(input.placementPreference ? { placementPreference: input.placementPreference } : {}),
      createdByUid: staff.uid,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    };
    tx.set(bookingRef, bookingDoc);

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

    tx.set(idemRef, {
      key: input.idempotencyKey,
      uid: staff.uid,
      operation: 'createBooking',
      result: response,
      createdAt: FieldValue.serverTimestamp(),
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
  const preBookingSnap = await bookingRef.get();
  if (!preBookingSnap.exists) {
    throw new HttpsError('not-found', `Booking '${input.bookingId}' not found`);
  }
  const preBooking = preBookingSnap.data() as BookingDoc;
  if (!preBooking.roomId) {
    throw new HttpsError('failed-precondition', 'Assign a physical room before check-in');
  }
  const nights = computeNightsOrThrow(preBooking.checkIn, preBooking.checkOut);
  const roomRef = propRef.collection('rooms').doc(preBooking.roomId);

  return db.runTransaction(async (tx) => {
    const refsToRead: DocumentReference[] = [
      bookingRef,
      roomRef,
      ...nights.map((d) => propRef.collection('roomSchedules').doc(`${preBooking.roomId}_${d}`)),
    ];
    const snaps = await txGetAllSorted(tx, refsToRead);
    const bookingSnap = snaps.get(bookingRef.path)!;
    const roomSnap = snaps.get(roomRef.path)!;

    if (!bookingSnap.exists) {
      throw new HttpsError('not-found', `Booking '${input.bookingId}' not found`);
    }
    const booking = bookingSnap.data() as BookingDoc;

    if (booking.checkIn !== preBooking.checkIn || booking.checkOut !== preBooking.checkOut) {
      throw new HttpsError(
        'aborted',
        'Booking dates changed concurrently; please retry extendStay',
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

    return {
      bookingId: booking.id,
      status: nextStatus,
    };
  });
});

export const checkOutBooking = onCall(async (request): Promise<BookingActionResponse> => {
  const input = parseSchema(BookingActionSchema, request.data);
  const staff = requireStaff(request, ['front_desk', 'admin', 'owner'], input.propertyId);

  const propRef = db.collection('properties').doc(input.propertyId);
  const bookingRef = propRef.collection('bookings').doc(input.bookingId);
  const preBookingSnap = await bookingRef.get();
  if (!preBookingSnap.exists) {
    throw new HttpsError('not-found', `Booking '${input.bookingId}' not found`);
  }
  const preBooking = preBookingSnap.data() as BookingDoc;
  const nights = computeNightsOrThrow(preBooking.checkIn, preBooking.checkOut);
  const roomRef = preBooking.roomId ? propRef.collection('rooms').doc(preBooking.roomId) : null;

  return db.runTransaction(async (tx) => {
    const refsToRead: DocumentReference[] = [propRef, bookingRef];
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
    const propSnap = snaps.get(propRef.path)!;
    const bookingSnap = snaps.get(bookingRef.path)!;
    if (!propSnap.exists) {
      throw new HttpsError('not-found', `Property '${input.propertyId}' not found`);
    }
    if (!bookingSnap.exists) {
      throw new HttpsError('not-found', `Booking '${input.bookingId}' not found`);
    }

    const property = propSnap.data() as PropertyDoc;
    const booking = bookingSnap.data() as BookingDoc;

    if (booking.checkIn !== preBooking.checkIn || booking.checkOut !== preBooking.checkOut) {
      throw new HttpsError(
        'aborted',
        'Booking dates changed concurrently; please retry extendStay',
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

    return {
      bookingId: booking.id,
      status: nextStatus,
      releasedNights,
    };
  });
});

async function releaseBookingWithEvent(
  event: 'cancel' | 'mark_no_show',
  propertyId: string,
  bookingId: string,
  actorUid: string,
  actorRole: 'front_desk' | 'admin' | 'owner' | 'housekeeping',
): Promise<BookingActionResponse> {
  const propRef = db.collection('properties').doc(propertyId);
  const bookingRef = propRef.collection('bookings').doc(bookingId);
  const preBookingSnap = await bookingRef.get();
  if (!preBookingSnap.exists) {
    throw new HttpsError('not-found', `Booking '${bookingId}' not found`);
  }
  const preBooking = preBookingSnap.data() as BookingDoc;
  const nights = computeNightsOrThrow(preBooking.checkIn, preBooking.checkOut);

  return db.runTransaction(async (tx) => {
    const refsToRead: DocumentReference[] = [bookingRef];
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
    const bookingSnap = snaps.get(bookingRef.path)!;
    if (!bookingSnap.exists) {
      throw new HttpsError('not-found', `Booking '${bookingId}' not found`);
    }
    const booking = bookingSnap.data() as BookingDoc;

    if (booking.checkIn !== preBooking.checkIn || booking.checkOut !== preBooking.checkOut) {
      throw new HttpsError(
        'aborted',
        'Booking dates changed concurrently; please retry extendStay',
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

    return {
      bookingId: booking.id,
      status: nextStatus,
      releasedNights: nights.length,
    };
  });
}

export const cancelBooking = onCall(async (request): Promise<BookingActionResponse> => {
  const input = parseSchema(BookingActionSchema, request.data);
  const staff = requireStaff(request, ['front_desk', 'admin', 'owner'], input.propertyId);
  return releaseBookingWithEvent('cancel', input.propertyId, input.bookingId, staff.uid, staff.role);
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
  );
});

export const moveRoom = onCall(async (request): Promise<MoveRoomResponse> => {
  const input = parseSchema(MoveRoomSchema, request.data);
  const staff = requireStaff(request, ['front_desk', 'admin', 'owner'], input.propertyId);

  const propRef = db.collection('properties').doc(input.propertyId);
  const bookingRef = propRef.collection('bookings').doc(input.bookingId);
  const targetRoomRef = propRef.collection('rooms').doc(input.targetRoomId);

  const [preBookingSnap, preTargetRoomSnap] = await Promise.all([
    bookingRef.get(),
    targetRoomRef.get(),
  ]);
  if (!preBookingSnap.exists) {
    throw new HttpsError('not-found', `Booking '${input.bookingId}' not found`);
  }
  if (!preTargetRoomSnap.exists) {
    throw new HttpsError('not-found', `Target room '${input.targetRoomId}' not found`);
  }
  const preBooking = preBookingSnap.data() as BookingDoc;
  const preTargetRoom = preTargetRoomSnap.data() as RoomDoc;
  const allNights = computeNightsOrThrow(preBooking.checkIn, preBooking.checkOut);
  const oldRoomRef = preBooking.roomId ? propRef.collection('rooms').doc(preBooking.roomId) : null;
  const targetCatRef = propRef.collection('roomCategories').doc(preTargetRoom.categoryId);

  return db.runTransaction(async (tx) => {
    const refsToRead: DocumentReference[] = [propRef, bookingRef, targetRoomRef, targetCatRef];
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
    const propSnap = snaps.get(propRef.path)!;
    const bookingSnap = snaps.get(bookingRef.path)!;
    const targetRoomSnap = snaps.get(targetRoomRef.path)!;
    const targetCatSnap = snaps.get(targetCatRef.path)!;

    if (!propSnap.exists || !bookingSnap.exists || !targetRoomSnap.exists || !targetCatSnap.exists) {
      throw new HttpsError('not-found', 'Booking, property, room, or category not found');
    }

    const property = propSnap.data() as PropertyDoc;
    const booking = bookingSnap.data() as BookingDoc;

    if (booking.checkIn !== preBooking.checkIn || booking.checkOut !== preBooking.checkOut) {
      throw new HttpsError(
        'aborted',
        'Booking dates changed concurrently; please retry extendStay',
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

    tx.update(bookingRef, {
      roomId: input.targetRoomId,
      categoryId: targetRoom.categoryId,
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
      },
    });

    return {
      bookingId: booking.id,
      roomId: input.targetRoomId,
      categoryId: targetRoom.categoryId,
    };
  });
});

export const extendStay = onCall(async (request): Promise<ExtendStayResponse> => {
  const input = parseSchema(ExtendStaySchema, request.data);
  const staff = requireStaff(request, ['front_desk', 'admin', 'owner'], input.propertyId);

  const propRef = db.collection('properties').doc(input.propertyId);
  const bookingRef = propRef.collection('bookings').doc(input.bookingId);
  const preBookingSnap = await bookingRef.get();
  if (!preBookingSnap.exists) {
    throw new HttpsError('not-found', `Booking '${input.bookingId}' not found`);
  }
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
    const refsToRead: DocumentReference[] = [propRef, catRef, bookingRef];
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
    const propSnap = snaps.get(propRef.path)!;
    const catSnap = snaps.get(catRef.path)!;
    const bookingSnap = snaps.get(bookingRef.path)!;

    if (!propSnap.exists || !catSnap.exists || !bookingSnap.exists) {
      throw new HttpsError('not-found', 'Property, category, or booking not found');
    }

    const property = propSnap.data() as PropertyDoc;
    const category = catSnap.data() as RoomCategoryDoc;
    const booking = bookingSnap.data() as BookingDoc;

    if (booking.checkIn !== preBooking.checkIn || booking.checkOut !== preBooking.checkOut) {
      throw new HttpsError(
        'aborted',
        'Booking dates changed concurrently; please retry extendStay',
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
    const balanceCentavos = Math.max(0, totalCentavos - booking.paidCentavos);
    const paymentStatus: PaymentStatus =
      booking.paidCentavos >= totalCentavos
        ? 'paid'
        : booking.paidCentavos > 0
          ? 'partially_paid'
          : 'unpaid';

    tx.update(bookingRef, {
      checkOut: input.newCheckOut,
      nights: allNights.length,
      totalCentavos,
      balanceCentavos,
      paymentStatus,
      updatedAt: FieldValue.serverTimestamp(),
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

    return {
      bookingId: booking.id,
      checkOut: input.newCheckOut,
      nights: allNights.length,
      totalCentavos,
      balanceCentavos,
      paymentStatus,
    };
  });
});
