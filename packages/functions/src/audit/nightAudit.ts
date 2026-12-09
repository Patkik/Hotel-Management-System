import {
  addDays,
  CloseNightAuditSchema,
  computeNightAuditFlashSummary,
  DEFAULT_NIGHT_AUDIT_CUTOFF_TIME,
  findNoShowCandidates,
  findUnsettledCheckedOuts,
  formatManilaTimeHHMM,
  GetNightAuditPreviewSchema,
  isPastNightAuditCutoff,
  sumCentavos,
  type BookingDoc,
  type CloseNightAuditResponse,
  type GetNightAuditPreviewResponse,
  type NightAuditDayDoc,
  type PaymentSessionDoc,
  type PropertyDoc,
  type RoomDoc,
  type TransactionDoc,
} from '@hms/domain';
import type { DocumentReference } from 'firebase-admin/firestore';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { requireStaff } from '../auth/rbac';
import { FieldValue, Timestamp, db } from '../firebase';
import { logStructured } from '../observability/logger';
import { materializePropertyAvailability } from '../scheduled/rollover';
import {
  auditDayRef,
  checkIdempotencySnap,
  computeNightsOrThrow,
  computeRequestHash,
  parseSchema,
  txGetAllSorted,
  writeAuditLog,
  writeIdempotencyCompleted,
} from '../transactions/slotLock';

const SESSION_READ_CHUNK_SIZE = 200;
const MAX_SAFE_TRANSACTION_WRITES = 450;

interface LoadedAuditDataset {
  rooms: RoomDoc[];
  bookingsById: Map<string, BookingDoc>;
  transactions: TransactionDoc[];
  paymentSessions: Map<string, PaymentSessionDoc>;
}

async function loadAuditDataset(
  propRef: DocumentReference,
  targetDate: string,
): Promise<LoadedAuditDataset> {
  const manilaDayStartMs = Date.parse(`${targetDate}T00:00:00+08:00`);
  const manilaDayEndMs = Date.parse(`${addDays(targetDate, 1)}T00:00:00+08:00`);
  const manilaDayStartTs = Timestamp.fromMillis(manilaDayStartMs);
  const manilaDayEndTs = Timestamp.fromMillis(manilaDayEndMs);

  const [
    roomsSnap,
    activeBookingsSnap,
    unsettledCheckedOutSnap,
    recentBookingsSnap,
    txByBusinessDateSnap,
    txByManilaCreatedSnap,
  ] = await Promise.all([
    propRef.collection('rooms').get(),
    propRef
      .collection('bookings')
      .where('status', 'in', ['pending_payment', 'confirmed', 'checked_in'])
      .get(),
    propRef
      .collection('bookings')
      .where('status', '==', 'checked_out')
      .where('balanceCentavos', '>', 0)
      .get(),
    propRef.collection('bookings').where('checkOut', '>=', targetDate).get(),
    propRef.collection('transactions').where('businessDate', '==', targetDate).get(),
    propRef
      .collection('transactions')
      .where('createdAt', '>=', manilaDayStartTs)
      .where('createdAt', '<', manilaDayEndTs)
      .get(),
  ]);

  const rooms: RoomDoc[] = roomsSnap.docs.map((doc) => {
    const data = doc.data() as RoomDoc;
    return { ...data, id: data.id ?? doc.id };
  });

  const bookingsById = new Map<string, BookingDoc>();
  for (const snap of [activeBookingsSnap, unsettledCheckedOutSnap, recentBookingsSnap]) {
    for (const doc of snap.docs) {
      const data = doc.data() as BookingDoc;
      bookingsById.set(doc.id, { ...data, id: data.id ?? doc.id });
    }
  }

  const txsById = new Map<string, TransactionDoc>();
  for (const snap of [txByBusinessDateSnap, txByManilaCreatedSnap]) {
    for (const doc of snap.docs) {
      const data = doc.data() as TransactionDoc;
      txsById.set(doc.id, { ...data, id: data.id ?? doc.id });
    }
  }
  const transactions = [...txsById.values()];

  const sessionIds = [
    ...new Set(
      transactions
        .map((t) => t.paymentSessionId)
        .filter((id): id is string => typeof id === 'string' && id.length > 0),
    ),
  ];

  const paymentSessions = new Map<string, PaymentSessionDoc>();
  for (let i = 0; i < sessionIds.length; i += SESSION_READ_CHUNK_SIZE) {
    const chunk = sessionIds.slice(i, i + SESSION_READ_CHUNK_SIZE);
    const refs = chunk.map((id) => propRef.collection('paymentSessions').doc(id));
    const snaps = await db.getAll(...refs);
    for (const snap of snaps) {
      if (snap.exists) {
        const data = snap.data() as PaymentSessionDoc;
        paymentSessions.set(snap.id, { ...data, id: data.id ?? snap.id });
      }
    }
  }

  return { rooms, bookingsById, transactions, paymentSessions };
}

export const getNightAuditPreview = onCall(
  async (request): Promise<GetNightAuditPreviewResponse> => {
    const input = parseSchema(GetNightAuditPreviewSchema, request.data);
    requireStaff(request, ['front_desk', 'admin', 'owner'], input.propertyId);

    const propRef = db.collection('properties').doc(input.propertyId);
    const propSnap = await propRef.get();
    if (!propSnap.exists) {
      throw new HttpsError('not-found', `Property '${input.propertyId}' not found`);
    }
    const property = propSnap.data() as PropertyDoc;
    const targetDate = input.businessDate ?? property.businessDate;
    const cutoffTime =
      input.cutoffTime ?? property.nightAuditCutoffTime ?? DEFAULT_NIGHT_AUDIT_CUTOFF_TIME;
    const nowMs = Date.now();

    const [auditSnap, dataset] = await Promise.all([
      auditDayRef(propRef, targetDate).get(),
      loadAuditDataset(propRef, targetDate),
    ]);

    const bookings = [...dataset.bookingsById.values()];
    const noShowCandidates = findNoShowCandidates({
      bookings,
      businessDate: targetDate,
      cutoffTime,
      nowMs,
    });
    const unsettledCheckedOuts = findUnsettledCheckedOuts(bookings);

    const lockedDoc =
      auditSnap.exists && (auditSnap.data() as NightAuditDayDoc).status === 'locked'
        ? (auditSnap.data() as NightAuditDayDoc)
        : null;

    const flashReport = lockedDoc
      ? lockedDoc.flashReport
      : computeNightAuditFlashSummary({
          propertyId: input.propertyId,
          businessDate: targetDate,
          property,
          rooms: dataset.rooms,
          bookings,
          transactions: dataset.transactions,
          paymentSessions: dataset.paymentSessions,
          generatedAtMs: nowMs,
        });

    return {
      propertyId: input.propertyId,
      businessDate: targetDate,
      status: lockedDoc ? 'locked' : 'open',
      cutoffTime,
      currentManilaTime: formatManilaTimeHHMM(nowMs),
      isPastCutoff: isPastNightAuditCutoff({ businessDate: targetDate, cutoffTime, nowMs }),
      noShowCandidates,
      unsettledCheckedOuts,
      flashReport,
      lockedAuditDay: lockedDoc,
    };
  },
);

export const closeNightAudit = onCall(async (request): Promise<CloseNightAuditResponse> => {
  const startedAt = Date.now();
  const input = parseSchema(CloseNightAuditSchema, request.data);
  const staff = requireStaff(request, ['front_desk', 'admin', 'owner'], input.propertyId);

  const propRef = db.collection('properties').doc(input.propertyId);
  const targetAuditRef = auditDayRef(propRef, input.businessDate);
  const dedupedNoShowIds = Array.from(new Set(input.markNoShowBookingIds ?? []));
  const idemKey = `night_audit_close_${input.idempotencyKey}`;
  const idemRef = propRef.collection('idempotency').doc(idemKey);

  const requestHash = computeRequestHash({
    operation: 'closeNightAudit',
    propertyId: input.propertyId,
    businessDate: input.businessDate,
    markNoShowBookingIds: dedupedNoShowIds,
    cutoffTime: input.cutoffTime ?? null,
    horizonDays: input.horizonDays ?? 90,
  });

  const [preIdemSnap, prePropSnap, preAuditSnap] = await Promise.all([
    idemRef.get(),
    propRef.get(),
    targetAuditRef.get(),
  ]);
  const preCached = checkIdempotencySnap<CloseNightAuditResponse>(preIdemSnap, requestHash);
  if (preCached) {
    return preCached;
  }

  if (!prePropSnap.exists) {
    throw new HttpsError('not-found', `Property '${input.propertyId}' not found`);
  }
  const preProperty = prePropSnap.data() as PropertyDoc;
  if (preAuditSnap.exists && (preAuditSnap.data() as NightAuditDayDoc).status === 'locked') {
    throw new HttpsError(
      'failed-precondition',
      `Business day '${input.businessDate}' is already locked by Night Audit`,
    );
  }
  if (preProperty.businessDate !== input.businessDate) {
    throw new HttpsError(
      'failed-precondition',
      `Cannot close business day '${input.businessDate}'; active businessDate is '${preProperty.businessDate}'`,
    );
  }

  const dataset = await loadAuditDataset(propRef, input.businessDate);

  // Pre-fetch any no-show booking IDs not already in dataset so we know all avail/schedule refs to lock.
  const missingNoShowRefs = dedupedNoShowIds
    .filter((id) => !dataset.bookingsById.has(id))
    .map((id) => propRef.collection('bookings').doc(id));
  if (missingNoShowRefs.length > 0) {
    const missingSnaps = await db.getAll(...missingNoShowRefs);
    for (const snap of missingSnaps) {
      if (!snap.exists) {
        throw new HttpsError(
          'failed-precondition',
          `No-show booking '${snap.id}' not found`,
        );
      }
      const data = snap.data() as BookingDoc;
      dataset.bookingsById.set(snap.id, { ...data, id: data.id ?? snap.id });
    }
  }

  for (const bookingId of dedupedNoShowIds) {
    const preBooking = dataset.bookingsById.get(bookingId);
    if (!preBooking) {
      throw new HttpsError('failed-precondition', `No-show booking '${bookingId}' not found`);
    }
    if (preBooking.status !== 'confirmed') {
      throw new HttpsError(
        'failed-precondition',
        `Booking '${bookingId}' has status '${preBooking.status}' and cannot be marked no-show`,
      );
    }
    if (preBooking.checkIn > input.businessDate) {
      throw new HttpsError(
        'failed-precondition',
        `Booking '${bookingId}' check-in (${preBooking.checkIn}) is after '${input.businessDate}'`,
      );
    }
  }

  // Step A: Idempotent pre-rollover for nextBusinessDate before locking transaction
  const nextBusinessDate = addDays(input.businessDate, 1);
  const rolloverMaterializedDocs = await materializePropertyAvailability({
    propertyId: input.propertyId,
    startDate: nextBusinessDate,
    horizonDays: input.horizonDays ?? 90,
  });

  // Step B: Single atomic locking transaction
  const response = await db.runTransaction(async (tx): Promise<CloseNightAuditResponse> => {
    const refsToRead: DocumentReference[] = [idemRef, propRef, targetAuditRef];
    for (const bookingId of dedupedNoShowIds) {
      const preBooking = dataset.bookingsById.get(bookingId)!;
      refsToRead.push(propRef.collection('bookings').doc(bookingId));
      const nights = computeNightsOrThrow(preBooking.checkIn, preBooking.checkOut);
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
    }

    const snaps = await txGetAllSorted(tx, refsToRead);
    const cached = checkIdempotencySnap<CloseNightAuditResponse>(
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
    if (property.businessDate !== input.businessDate) {
      throw new HttpsError(
        'failed-precondition',
        `Cannot close business day '${input.businessDate}'; active businessDate is '${property.businessDate}'`,
      );
    }

    const auditSnap = snaps.get(targetAuditRef.path)!;
    if (auditSnap.exists && (auditSnap.data() as NightAuditDayDoc).status === 'locked') {
      throw new HttpsError(
        'failed-precondition',
        `Business day '${input.businessDate}' is already locked by Night Audit`,
      );
    }

    const soldDecrementByPath = new Map<string, number>();
    const schedRefsToDelete: DocumentReference[] = [];
    const noShowBookingMap = new Map<string, BookingDoc>();

    for (const bookingId of dedupedNoShowIds) {
      const bookingRef = propRef.collection('bookings').doc(bookingId);
      const bookingSnap = snaps.get(bookingRef.path);
      if (!bookingSnap?.exists) {
        throw new HttpsError('failed-precondition', `No-show booking '${bookingId}' not found`);
      }
      const booking = bookingSnap.data() as BookingDoc;
      const preBooking = dataset.bookingsById.get(bookingId)!;
      if (
        booking.checkIn !== preBooking.checkIn ||
        booking.checkOut !== preBooking.checkOut ||
        booking.roomId !== preBooking.roomId ||
        booking.categoryId !== preBooking.categoryId
      ) {
        throw new HttpsError(
          'aborted',
          `Booking '${bookingId}' changed concurrently; please retry closeNightAudit`,
        );
      }
      if (booking.status !== 'confirmed' || booking.checkIn > input.businessDate) {
        throw new HttpsError(
          'failed-precondition',
          `Booking '${bookingId}' is not eligible to be marked no-show on '${input.businessDate}'`,
        );
      }

      noShowBookingMap.set(bookingId, booking);
      const nights = computeNightsOrThrow(booking.checkIn, booking.checkOut);
      for (const dateKey of nights) {
        const availPath = propRef
          .collection('availability')
          .doc(`${booking.categoryId}_${dateKey}`).path;
        soldDecrementByPath.set(availPath, (soldDecrementByPath.get(availPath) ?? 0) + 1);
        if (booking.roomId) {
          const schedRef = propRef
            .collection('roomSchedules')
            .doc(`${booking.roomId}_${dateKey}`);
          if (snaps.get(schedRef.path)?.exists) {
            schedRefsToDelete.push(schedRef);
          }
        }
      }
    }

    const availUpdatesCount = [...soldDecrementByPath.keys()].filter(
      (p) => snaps.get(p)?.exists,
    ).length;
    const totalWrites =
      dedupedNoShowIds.length * 2 +
      schedRefsToDelete.length +
      availUpdatesCount +
      4; // targetAuditRef + propRef + night_audit.closed auditLog + idemRef
    if (totalWrites > MAX_SAFE_TRANSACTION_WRITES) {
      throw new HttpsError(
        'failed-precondition',
        `Night audit transaction requires ${totalWrites} writes (limit ${MAX_SAFE_TRANSACTION_WRITES}); mark fewer no-shows per batch`,
      );
    }

    for (const [availPath, decrement] of soldDecrementByPath.entries()) {
      const availSnap = snaps.get(availPath);
      if (availSnap?.exists) {
        const currentSold = Number(availSnap.data()?.sold ?? 0);
        tx.update(availSnap.ref, { sold: Math.max(0, currentSold - decrement) });
      }
    }

    for (const schedRef of schedRefsToDelete) {
      tx.delete(schedRef);
    }

    for (const bookingId of dedupedNoShowIds) {
      const bookingRef = propRef.collection('bookings').doc(bookingId);
      tx.update(bookingRef, {
        status: 'no_show',
        updatedAt: FieldValue.serverTimestamp(),
      });
      writeAuditLog(tx, input.propertyId, {
        actorUid: staff.uid,
        actorRole: staff.role,
        action: 'booking.no_show',
        targetPath: bookingRef.path,
        metadata: {
          bookingId,
          viaNightAudit: true,
          businessDate: input.businessDate,
        },
      });
    }

    const nowMs = Date.now();
    const cutoffTime =
      input.cutoffTime ?? property.nightAuditCutoffTime ?? DEFAULT_NIGHT_AUDIT_CUTOFF_TIME;
    const preNoShowBookings = [...dataset.bookingsById.values()];
    const flaggedNoShowBookingIds = findNoShowCandidates({
      bookings: preNoShowBookings,
      businessDate: input.businessDate,
      cutoffTime,
      nowMs,
    })
      .filter((c) => c.pastCutoff)
      .map((c) => c.bookingId);

    const postNoShowBookings = preNoShowBookings.map((b) =>
      noShowBookingMap.has(b.id) ? { ...b, status: 'no_show' as const } : b,
    );
    const unsettledList = findUnsettledCheckedOuts(postNoShowBookings);
    const unsettledCheckedOutBookingIds = unsettledList.map((u) => u.bookingId);
    const unsettledCheckedOutTotalCentavos = sumCentavos(
      unsettledList.map((u) => u.balanceCentavos),
    );

    const flashReport = computeNightAuditFlashSummary({
      propertyId: input.propertyId,
      businessDate: input.businessDate,
      property,
      rooms: dataset.rooms,
      bookings: postNoShowBookings,
      transactions: dataset.transactions,
      paymentSessions: dataset.paymentSessions,
      generatedAtMs: nowMs,
    });

    const auditDayResponse: NightAuditDayDoc = {
      id: input.businessDate,
      propertyId: input.propertyId,
      businessDate: input.businessDate,
      status: 'locked',
      cutoffTime,
      flaggedNoShowBookingIds,
      autoMarkedNoShowBookingIds: dedupedNoShowIds,
      unsettledCheckedOutBookingIds,
      unsettledCheckedOutTotalCentavos,
      flashReport,
      rolloverMaterializedDocs,
      nextBusinessDate,
      closedByUid: staff.uid,
      closedAt: nowMs,
      createdAt: nowMs,
      updatedAt: nowMs,
    };

    tx.set(targetAuditRef, {
      ...auditDayResponse,
      closedAt: FieldValue.serverTimestamp(),
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });

    tx.update(propRef, {
      businessDate: nextBusinessDate,
      updatedAt: FieldValue.serverTimestamp(),
    });

    writeAuditLog(tx, input.propertyId, {
      actorUid: staff.uid,
      actorRole: staff.role,
      action: 'night_audit.closed',
      targetPath: targetAuditRef.path,
      metadata: {
        closedBusinessDate: input.businessDate,
        nextBusinessDate,
        markedNoShowCount: dedupedNoShowIds.length,
        unsettledCheckedOutCount: unsettledList.length,
        unsettledCheckedOutTotalCentavos,
        rolloverMaterializedDocs,
      },
    });

    const result: CloseNightAuditResponse = {
      propertyId: input.propertyId,
      closedBusinessDate: input.businessDate,
      nextBusinessDate,
      status: 'locked',
      markedNoShowBookingIds: dedupedNoShowIds,
      unsettledCheckedOutCount: unsettledList.length,
      unsettledCheckedOutTotalCentavos,
      rolloverMaterializedDocs,
      auditDay: auditDayResponse,
    };

    writeIdempotencyCompleted(tx, idemRef, {
      key: idemKey,
      uid: staff.uid,
      operation: 'closeNightAudit',
      requestHash,
      result,
    });

    return result;
  });

  logStructured('info', 'closeNightAudit completed', {
    propertyId: input.propertyId,
    operation: 'closeNightAudit',
    actorUid: staff.uid,
    actorRole: staff.role,
    count: response.markedNoShowBookingIds.length,
    amountCentavos: response.unsettledCheckedOutTotalCentavos,
    outcome: 'ok',
    durationMs: Date.now() - startedAt,
  });

  return response;
});
