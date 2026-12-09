import {
  ExpirePendingBookingsNowSchema,
  transitionBooking,
  type BookingDoc,
  type ExpirePendingBookingsNowResponse,
} from '@hms/domain';
import type { DocumentReference } from 'firebase-admin/firestore';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { requireStaff } from '../auth/rbac';
import { FieldValue, Timestamp, db } from '../firebase';
import { logStructured } from '../observability/logger';
import {
  computeNightsOrThrow,
  parseSchema,
  txGetAllSorted,
  writeAuditLog,
} from '../transactions/slotLock';

export async function expireSinglePendingBooking(
  propertyId: string,
  bookingId: string,
  actorUid: string,
): Promise<boolean> {
  const propRef = db.collection('properties').doc(propertyId);
  const bookingRef = propRef.collection('bookings').doc(bookingId);
  const preSnap = await bookingRef.get();
  if (!preSnap.exists) return false;
  const preBooking = preSnap.data() as BookingDoc;
  if (preBooking.status !== 'pending_payment') return false;

  const nights = computeNightsOrThrow(preBooking.checkIn, preBooking.checkOut);
  const sessionsSnap = await propRef
    .collection('paymentSessions')
    .where('targetId', '==', bookingId)
    .get();
  const pendingSessionRefs = sessionsSnap.docs
    .filter((d) => d.data()?.targetType === 'booking' && (d.data()?.status === 'pending' || d.data()?.status === 'creating'))
    .map((d) => d.ref);

  return db.runTransaction(async (tx) => {
    const refsToRead: DocumentReference[] = [bookingRef, ...pendingSessionRefs];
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
    if (!bookingSnap.exists) return false;
    const booking = bookingSnap.data() as BookingDoc;
    if (booking.status !== 'pending_payment') return false;
    if (
      booking.checkIn !== preBooking.checkIn ||
      booking.checkOut !== preBooking.checkOut ||
      booking.roomId !== preBooking.roomId ||
      booking.categoryId !== preBooking.categoryId
    ) {
      throw new HttpsError(
        'aborted',
        'Booking dates or room changed concurrently; please retry expiry',
      );
    }

    const nextStatus = transitionBooking(booking.status, 'cancel');

    for (const dateKey of nights) {
      const availRef = propRef
        .collection('availability')
        .doc(`${booking.categoryId}_${dateKey}`);
      const availSnap = snaps.get(availRef.path);
      if (availSnap?.exists) {
        const sold = Number(availSnap.data()?.sold ?? 0);
        tx.update(availRef, { sold: Math.max(0, sold - 1) });
      }
      if (booking.roomId) {
        const schedRef = propRef
          .collection('roomSchedules')
          .doc(`${booking.roomId}_${dateKey}`);
        const schedSnap = snaps.get(schedRef.path);
        if (schedSnap?.exists && schedSnap.data()?.bookingId === booking.id) {
          tx.delete(schedRef);
        }
      }
    }

    for (const sessionRef of pendingSessionRefs) {
      const sSnap = snaps.get(sessionRef.path);
      const status = sSnap?.data()?.status;
      if (sSnap?.exists && (status === 'pending' || status === 'creating')) {
        tx.update(sessionRef, {
          status: 'expired',
          updatedAt: FieldValue.serverTimestamp(),
        });
      }
    }

    tx.update(bookingRef, {
      status: nextStatus,
      updatedAt: FieldValue.serverTimestamp(),
    });

    writeAuditLog(tx, propertyId, {
      actorUid,
      actorRole: 'system',
      action: 'booking.expired_unpaid',
      targetPath: bookingRef.path,
      metadata: {
        bookingId: booking.id,
        categoryId: booking.categoryId,
        releasedNights: nights.length,
      },
    });

    return true;
  });
}

export const expirePendingBookingsNow = onCall(
  async (request): Promise<ExpirePendingBookingsNowResponse> => {
    const input = parseSchema(ExpirePendingBookingsNowSchema, request.data);
    const staff = requireStaff(request, ['front_desk', 'admin', 'owner'], input.propertyId);

    const nowTs = Timestamp.now();
    const expiredSnap = await db
      .collection('properties')
      .doc(input.propertyId)
      .collection('bookings')
      .where('status', '==', 'pending_payment')
      .where('paymentExpiresAt', '<=', nowTs)
      .get();

    let expiredCount = 0;
    for (const doc of expiredSnap.docs) {
      const ok = await expireSinglePendingBooking(input.propertyId, doc.id, staff.uid);
      if (ok) expiredCount++;
    }

    logStructured('info', 'Pending bookings sweep completed', {
      propertyId: input.propertyId,
      operation: 'expirePendingBookingsNow',
      actorUid: staff.uid,
      actorRole: staff.role,
      count: expiredCount,
      outcome: 'ok',
    });

    return { expiredCount };
  },
);

export const expirePendingBookings = onSchedule(
  {
    schedule: 'every 2 minutes',
    retryCount: 2,
    minBackoffSeconds: 15,
    maxBackoffSeconds: 60,
  },
  async () => {
    const nowTs = Timestamp.now();
    const propsSnap = await db.collection('properties').get();

    for (const propDoc of propsSnap.docs) {
      const expiredSnap = await propDoc.ref
        .collection('bookings')
        .where('status', '==', 'pending_payment')
        .where('paymentExpiresAt', '<=', nowTs)
        .get();

      let expiredCount = 0;
      for (const bookingDoc of expiredSnap.docs) {
        const ok = await expireSinglePendingBooking(propDoc.id, bookingDoc.id, 'scheduler');
        if (ok) expiredCount++;
      }

      if (expiredCount > 0) {
        logStructured('info', 'Scheduled pending bookings expired', {
          propertyId: propDoc.id,
          operation: 'expirePendingBookings',
          count: expiredCount,
          outcome: 'ok',
        });
      }
    }
  },
);
