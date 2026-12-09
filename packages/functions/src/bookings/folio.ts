import {
  AddFolioExtraSchema,
  AdjustFolioExtraSchema,
  assertCentavos,
  RecordPhysicalKeyEventSchema,
  type AddFolioExtraResponse,
  type AdjustFolioExtraResponse,
  type BookingDoc,
  type BookingStatus,
  type FolioExtraItem,
  type KeyLogDoc,
  type PropertyDoc,
  type RecordPhysicalKeyEventResponse,
  type RoomDoc,
} from '@hms/domain';
import type { DocumentReference } from 'firebase-admin/firestore';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { requireStaff } from '../auth/rbac';
import { FieldValue, db } from '../firebase';
import { logStructured } from '../observability/logger';
import { computeBookingPaymentSummary, writeTransactionEntry } from '../payments/ledger';
import {
  assertBusinessDayNotLocked,
  auditDayRef,
  checkIdempotencySnap,
  computeRequestHash,
  parseSchema,
  txGetAllSorted,
  writeAuditLog,
  writeIdempotencyCompleted,
} from '../transactions/slotLock';

const FOLIO_EXTRA_ELIGIBLE_STATUSES: readonly BookingStatus[] = [
  'pending_payment',
  'confirmed',
  'checked_in',
  'checked_out',
];

const MAX_FOLIO_EXTRAS_PER_BOOKING = 100;
const MAX_ACTIVE_PHYSICAL_KEYS = 10;

export const addFolioExtra = onCall(async (request): Promise<AddFolioExtraResponse> => {
  const startedAt = Date.now();
  const input = parseSchema(AddFolioExtraSchema, request.data);
  const staff = requireStaff(request, ['front_desk', 'admin', 'owner'], input.propertyId);

  const propRef = db.collection('properties').doc(input.propertyId);
  const bookingRef = propRef.collection('bookings').doc(input.bookingId);
  const idemKey = `extra_${input.idempotencyKey}`;
  const idemRef = propRef.collection('idempotency').doc(idemKey);

  const requestHash = computeRequestHash({
    operation: 'addFolioExtra',
    propertyId: input.propertyId,
    bookingId: input.bookingId,
    category: input.category,
    label: input.label,
    unitPriceCentavos: input.unitPriceCentavos,
    quantity: input.quantity,
    businessDate: input.businessDate ?? null,
    notes: input.notes ?? null,
  });

  let preBusinessDate: string | null = null;
  if (!input.businessDate) {
    const prePropSnap = await propRef.get();
    if (!prePropSnap.exists) {
      throw new HttpsError('not-found', `Property '${input.propertyId}' not found`);
    }
    preBusinessDate = (prePropSnap.data() as PropertyDoc).businessDate;
  }
  const preTargetDate = input.businessDate ?? preBusinessDate!;

  const response = await db.runTransaction(async (tx): Promise<AddFolioExtraResponse> => {
    const auditRef = auditDayRef(propRef, preTargetDate);
    const snaps = await txGetAllSorted(tx, [idemRef, propRef, bookingRef, auditRef]);

    const cached = checkIdempotencySnap<AddFolioExtraResponse>(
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
    if (!input.businessDate && property.businessDate !== preBusinessDate) {
      throw new HttpsError(
        'aborted',
        'Property business date changed concurrently; please retry addFolioExtra',
      );
    }

    await assertBusinessDayNotLocked(tx, propRef, preTargetDate, snaps);

    const bookingSnap = snaps.get(bookingRef.path)!;
    if (!bookingSnap.exists) {
      throw new HttpsError('not-found', `Booking '${input.bookingId}' not found`);
    }
    const booking = bookingSnap.data() as BookingDoc;

    if (!FOLIO_EXTRA_ELIGIBLE_STATUSES.includes(booking.status)) {
      throw new HttpsError(
        'failed-precondition',
        `Cannot add folio extra to booking with status '${booking.status}'`,
      );
    }

    const currentExtras = booking.folioExtras ?? [];
    if (currentExtras.length >= MAX_FOLIO_EXTRAS_PER_BOOKING) {
      throw new HttpsError(
        'failed-precondition',
        `Booking cannot exceed ${MAX_FOLIO_EXTRAS_PER_BOOKING} folio extra items`,
      );
    }

    const unitPriceCentavos = assertCentavos(input.unitPriceCentavos);
    if (!Number.isSafeInteger(unitPriceCentavos * input.quantity)) {
      throw new HttpsError(
        'invalid-argument',
        'Folio extra total exceeds safe integer limit',
      );
    }
    const lineTotalCentavos = assertCentavos(unitPriceCentavos * input.quantity);
    const nowMs = Date.now();
    const extraId = propRef.collection('transactions').doc().id;

    const extra: FolioExtraItem = {
      id: extraId,
      category: input.category,
      label: input.label,
      unitPriceCentavos,
      quantity: input.quantity,
      totalCentavos: lineTotalCentavos,
      businessDate: preTargetDate,
      ...(input.notes !== undefined ? { notes: input.notes } : {}),
      status: 'active',
      addedByUid: staff.uid,
      createdAtMs: nowMs,
      updatedAtMs: nowMs,
    };

    const nextExtras = [...currentExtras, extra];
    let activeExtrasTotal = 0;
    for (const item of nextExtras) {
      if (item.status === 'active') {
        if (!Number.isSafeInteger(activeExtrasTotal + item.totalCentavos)) {
          throw new HttpsError(
            'failed-precondition',
            'Booking folio total exceeds safe integer limit',
          );
        }
        activeExtrasTotal += item.totalCentavos;
      }
    }
    const extrasTotalCentavos = assertCentavos(activeExtrasTotal);
    if (!Number.isSafeInteger(booking.totalCentavos + lineTotalCentavos)) {
      throw new HttpsError(
        'failed-precondition',
        'Booking folio total exceeds safe integer limit',
      );
    }
    const totalCentavos = assertCentavos(booking.totalCentavos + lineTotalCentavos);
    const summary = computeBookingPaymentSummary({
      totalCentavos,
      paidCentavos: booking.paidCentavos,
      refundedCentavos: booking.refundedCentavos ?? 0,
    });

    tx.update(bookingRef, {
      folioExtras: nextExtras,
      extrasTotalCentavos,
      totalCentavos,
      balanceCentavos: summary.balanceCentavos,
      overpaidCentavos: summary.overpaidCentavos,
      paymentStatus: summary.paymentStatus,
      updatedAt: FieldValue.serverTimestamp(),
    });

    writeTransactionEntry(tx, input.propertyId, {
      id: extraId,
      bookingId: booking.id,
      paymentSessionId: null,
      type: 'folio_extra',
      direction: 'debit',
      amountCentavos: lineTotalCentavos,
      providerRef: null,
      reason: `${input.label} (x${input.quantity})`,
      actorUid: staff.uid,
      businessDate: preTargetDate,
    });

    writeAuditLog(tx, input.propertyId, {
      actorUid: staff.uid,
      actorRole: staff.role,
      action: 'folio.extra_added',
      targetPath: bookingRef.path,
      metadata: {
        bookingId: booking.id,
        extraId,
        category: input.category,
        amountCentavos: lineTotalCentavos,
        businessDate: preTargetDate,
      },
    });

    const result: AddFolioExtraResponse = {
      bookingId: booking.id,
      extra,
      extrasTotalCentavos,
      totalCentavos,
      paidCentavos: summary.paidCentavos,
      balanceCentavos: summary.balanceCentavos,
      balanceDueCentavos: summary.balanceCentavos,
      paymentStatus: summary.paymentStatus,
    };

    writeIdempotencyCompleted(tx, idemRef, {
      key: idemKey,
      uid: staff.uid,
      operation: 'addFolioExtra',
      requestHash,
      result,
    });

    return result;
  });

  logStructured('info', 'addFolioExtra completed', {
    propertyId: input.propertyId,
    operation: 'addFolioExtra',
    actorUid: staff.uid,
    actorRole: staff.role,
    bookingId: input.bookingId,
    amountCentavos: response.extra.totalCentavos,
    outcome: 'ok',
    durationMs: Date.now() - startedAt,
  });

  return response;
});

export const adjustFolioExtra = onCall(async (request): Promise<AdjustFolioExtraResponse> => {
  const startedAt = Date.now();
  const input = parseSchema(AdjustFolioExtraSchema, request.data);
  const staff = requireStaff(request, ['front_desk', 'admin', 'owner'], input.propertyId);

  const propRef = db.collection('properties').doc(input.propertyId);
  const bookingRef = propRef.collection('bookings').doc(input.bookingId);
  const idemKey = `extra_adj_${input.idempotencyKey}`;
  const idemRef = propRef.collection('idempotency').doc(idemKey);

  const requestHash = computeRequestHash({
    operation: 'adjustFolioExtra',
    propertyId: input.propertyId,
    bookingId: input.bookingId,
    extraId: input.extraId,
    action: input.action,
    label: input.label ?? null,
    unitPriceCentavos: input.unitPriceCentavos ?? null,
    quantity: input.quantity ?? null,
    notes: input.notes ?? null,
    reason: input.reason ?? null,
    businessDate: input.businessDate ?? null,
  });

  let preBusinessDate: string | null = null;
  if (!input.businessDate) {
    const prePropSnap = await propRef.get();
    if (!prePropSnap.exists) {
      throw new HttpsError('not-found', `Property '${input.propertyId}' not found`);
    }
    preBusinessDate = (prePropSnap.data() as PropertyDoc).businessDate;
  }
  const preTargetDate = input.businessDate ?? preBusinessDate!;

  const response = await db.runTransaction(async (tx): Promise<AdjustFolioExtraResponse> => {
    const auditRef = auditDayRef(propRef, preTargetDate);
    const snaps = await txGetAllSorted(tx, [idemRef, propRef, bookingRef, auditRef]);

    const cached = checkIdempotencySnap<AdjustFolioExtraResponse>(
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
    if (!input.businessDate && property.businessDate !== preBusinessDate) {
      throw new HttpsError(
        'aborted',
        'Property business date changed concurrently; please retry adjustFolioExtra',
      );
    }

    await assertBusinessDayNotLocked(tx, propRef, preTargetDate, snaps);

    const bookingSnap = snaps.get(bookingRef.path)!;
    if (!bookingSnap.exists) {
      throw new HttpsError('not-found', `Booking '${input.bookingId}' not found`);
    }
    const booking = bookingSnap.data() as BookingDoc;

    if (!FOLIO_EXTRA_ELIGIBLE_STATUSES.includes(booking.status)) {
      throw new HttpsError(
        'failed-precondition',
        `Cannot adjust folio extra for booking with status '${booking.status}'`,
      );
    }

    const currentExtras = booking.folioExtras ?? [];
    const existingIdx = currentExtras.findIndex((e) => e.id === input.extraId);
    if (existingIdx === -1) {
      throw new HttpsError('not-found', `Folio extra '${input.extraId}' not found`);
    }
    const existing = currentExtras[existingIdx]!;
    if (existing.status === 'voided') {
      throw new HttpsError(
        'failed-precondition',
        `Folio extra '${input.extraId}' is already voided`,
      );
    }

    const nowMs = Date.now();
    let updatedExtra: FolioExtraItem;
    let delta: number;

    if (input.action === 'void') {
      const voidReason = input.reason ?? 'Voided by staff';
      updatedExtra = {
        ...existing,
        status: 'voided',
        voidedByUid: staff.uid,
        voidReason,
        updatedAtMs: nowMs,
      };
      delta = -existing.totalCentavos;
    } else {
      const nextLabel = input.label ?? existing.label;
      const nextUnitPrice = assertCentavos(
        input.unitPriceCentavos ?? existing.unitPriceCentavos,
      );
      const nextQty = input.quantity ?? existing.quantity;
      if (!Number.isSafeInteger(nextUnitPrice * nextQty)) {
        throw new HttpsError(
          'invalid-argument',
          'Folio extra total exceeds safe integer limit',
        );
      }
      const nextLineTotal = assertCentavos(nextUnitPrice * nextQty);
      const nextNotes = input.notes !== undefined ? input.notes : existing.notes;
      updatedExtra = {
        ...existing,
        label: nextLabel,
        unitPriceCentavos: nextUnitPrice,
        quantity: nextQty,
        totalCentavos: nextLineTotal,
        ...(nextNotes !== undefined ? { notes: nextNotes } : {}),
        updatedAtMs: nowMs,
      };
      delta = nextLineTotal - existing.totalCentavos;
    }

    const nextExtras = currentExtras.map((e, idx) => (idx === existingIdx ? updatedExtra : e));
    let activeExtrasTotal = 0;
    for (const item of nextExtras) {
      if (item.status === 'active') {
        if (!Number.isSafeInteger(activeExtrasTotal + item.totalCentavos)) {
          throw new HttpsError(
            'failed-precondition',
            'Booking folio total exceeds safe integer limit',
          );
        }
        activeExtrasTotal += item.totalCentavos;
      }
    }
    const extrasTotalCentavos = assertCentavos(activeExtrasTotal);
    if (!Number.isSafeInteger(booking.totalCentavos + delta)) {
      throw new HttpsError(
        'failed-precondition',
        'Booking folio total exceeds safe integer limit',
      );
    }
    const totalCentavos = assertCentavos(Math.max(0, booking.totalCentavos + delta));
    const summary = computeBookingPaymentSummary({
      totalCentavos,
      paidCentavos: booking.paidCentavos,
      refundedCentavos: booking.refundedCentavos ?? 0,
    });

    tx.update(bookingRef, {
      folioExtras: nextExtras,
      extrasTotalCentavos,
      totalCentavos,
      balanceCentavos: summary.balanceCentavos,
      overpaidCentavos: summary.overpaidCentavos,
      paymentStatus: summary.paymentStatus,
      updatedAt: FieldValue.serverTimestamp(),
    });

    if (delta !== 0) {
      writeTransactionEntry(tx, input.propertyId, {
        bookingId: booking.id,
        paymentSessionId: null,
        type: 'folio_extra_adjustment',
        direction: delta > 0 ? 'debit' : 'credit',
        amountCentavos: Math.abs(delta),
        providerRef: null,
        reason:
          input.action === 'void'
            ? `Voided extra: ${existing.label} (${updatedExtra.voidReason ?? 'Voided by staff'})`
            : `Adjusted extra: ${updatedExtra.label} (x${updatedExtra.quantity})`,
        actorUid: staff.uid,
        businessDate: preTargetDate,
      });
    }

    writeAuditLog(tx, input.propertyId, {
      actorUid: staff.uid,
      actorRole: staff.role,
      action: input.action === 'void' ? 'folio.extra_voided' : 'folio.extra_adjusted',
      targetPath: bookingRef.path,
      metadata: {
        bookingId: booking.id,
        extraId: existing.id,
        deltaCentavos: delta,
        businessDate: preTargetDate,
      },
    });

    const result: AdjustFolioExtraResponse = {
      bookingId: booking.id,
      extra: updatedExtra,
      extrasTotalCentavos,
      totalCentavos,
      paidCentavos: summary.paidCentavos,
      balanceCentavos: summary.balanceCentavos,
      balanceDueCentavos: summary.balanceCentavos,
      paymentStatus: summary.paymentStatus,
    };

    writeIdempotencyCompleted(tx, idemRef, {
      key: idemKey,
      uid: staff.uid,
      operation: 'adjustFolioExtra',
      requestHash,
      result,
    });

    return result;
  });

  logStructured('info', 'adjustFolioExtra completed', {
    propertyId: input.propertyId,
    operation: 'adjustFolioExtra',
    actorUid: staff.uid,
    actorRole: staff.role,
    bookingId: input.bookingId,
    outcome: 'ok',
    durationMs: Date.now() - startedAt,
  });

  return response;
});

export const recordPhysicalKeyEvent = onCall(
  async (request): Promise<RecordPhysicalKeyEventResponse> => {
    const startedAt = Date.now();
    const input = parseSchema(RecordPhysicalKeyEventSchema, request.data);
    const staff = requireStaff(request, ['front_desk', 'admin', 'owner'], input.propertyId);

    const propRef = db.collection('properties').doc(input.propertyId);
    const bookingRef = propRef.collection('bookings').doc(input.bookingId);
    const idemKey = `key_event_${input.idempotencyKey}`;
    const idemRef = propRef.collection('idempotency').doc(idemKey);

    const requestHash = computeRequestHash({
      operation: 'recordPhysicalKeyEvent',
      propertyId: input.propertyId,
      bookingId: input.bookingId,
      action: input.action,
      keyCount: input.keyCount,
      keyTag: input.keyTag ?? null,
      notes: input.notes ?? null,
    });

    const [prePropSnap, preBookingSnap] = await Promise.all([propRef.get(), bookingRef.get()]);
    if (!prePropSnap.exists) {
      throw new HttpsError('not-found', `Property '${input.propertyId}' not found`);
    }
    if (!preBookingSnap.exists) {
      throw new HttpsError('not-found', `Booking '${input.bookingId}' not found`);
    }
    const preBusinessDate = (prePropSnap.data() as PropertyDoc).businessDate;
    const preBooking = preBookingSnap.data() as BookingDoc;
    const roomRef = preBooking.roomId ? propRef.collection('rooms').doc(preBooking.roomId) : null;

    const response = await db.runTransaction(
      async (tx): Promise<RecordPhysicalKeyEventResponse> => {
        const refsToRead: DocumentReference[] = [
          idemRef,
          propRef,
          bookingRef,
          ...(roomRef ? [roomRef] : []),
          auditDayRef(propRef, preBusinessDate),
        ];
        const snaps = await txGetAllSorted(tx, refsToRead);

        const cached = checkIdempotencySnap<RecordPhysicalKeyEventResponse>(
          snaps.get(idemRef.path)!,
          requestHash,
        );
        if (cached) {
          return cached;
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
        const booking = bookingSnap.data() as BookingDoc;

        if (
          property.businessDate !== preBusinessDate ||
          booking.roomId !== preBooking.roomId
        ) {
          throw new HttpsError(
            'aborted',
            'Property businessDate or booking room changed concurrently; please retry recordPhysicalKeyEvent',
          );
        }

        await assertBusinessDayNotLocked(tx, propRef, preBusinessDate, snaps);

        const currentActiveKeys = assertCentavos(booking.activeKeyCount ?? 0);
        const roomSnap = roomRef ? snaps.get(roomRef.path) : undefined;
        let nextActiveKeyCount: number;
        let roomId: string;
        let roomNumber: string;

        if (input.action === 'issued') {
          if (!booking.roomId || !roomSnap?.exists) {
            throw new HttpsError(
              'failed-precondition',
              'Assign a physical room before issuing keys',
            );
          }
          if (booking.status !== 'confirmed' && booking.status !== 'checked_in') {
            throw new HttpsError(
              'failed-precondition',
              `Cannot issue keys for booking with status '${booking.status}'`,
            );
          }
          if (currentActiveKeys + input.keyCount > MAX_ACTIVE_PHYSICAL_KEYS) {
            throw new HttpsError(
              'failed-precondition',
              `Cannot exceed ${MAX_ACTIVE_PHYSICAL_KEYS} active physical keys per booking (current: ${currentActiveKeys})`,
            );
          }
          nextActiveKeyCount = currentActiveKeys + input.keyCount;
          roomId = booking.roomId;
          roomNumber = (roomSnap.data() as RoomDoc).roomNumber;
        } else {
          if (currentActiveKeys <= 0 || input.keyCount > currentActiveKeys) {
            throw new HttpsError(
              'failed-precondition',
              `Cannot return ${input.keyCount} key(s); only ${currentActiveKeys} active key(s) currently issued`,
            );
          }
          nextActiveKeyCount = currentActiveKeys - input.keyCount;
          roomId = booking.roomId ?? 'unassigned';
          roomNumber = roomSnap?.exists
            ? (roomSnap.data() as RoomDoc).roomNumber
            : (booking.roomId ?? 'N/A');
        }

        const nowMs = Date.now();
        const keyLogRef = propRef.collection('keyLogs').doc();
        const keyLogDoc: Omit<KeyLogDoc, 'createdAt'> & { createdAt: unknown } = {
          id: keyLogRef.id,
          propertyId: input.propertyId,
          bookingId: booking.id,
          roomId,
          roomNumber,
          guestName: booking.guest.fullName,
          confirmationCode: booking.confirmationCode,
          action: input.action,
          keyCount: input.keyCount,
          ...(input.keyTag !== undefined ? { keyTag: input.keyTag } : {}),
          ...(input.notes !== undefined ? { notes: input.notes } : {}),
          actorUid: staff.uid,
          businessDate: preBusinessDate,
          createdAt: FieldValue.serverTimestamp(),
        };

        tx.set(keyLogRef, keyLogDoc);
        tx.update(bookingRef, {
          activeKeyCount: nextActiveKeyCount,
          lastKeyActionAtMs: nowMs,
          updatedAt: FieldValue.serverTimestamp(),
        });

        writeAuditLog(tx, input.propertyId, {
          actorUid: staff.uid,
          actorRole: staff.role,
          action: input.action === 'issued' ? 'key.issued' : 'key.returned',
          targetPath: keyLogRef.path,
          metadata: {
            bookingId: booking.id,
            roomId,
            roomNumber,
            keyCount: input.keyCount,
            activeKeyCount: nextActiveKeyCount,
          },
        });

        const result: RecordPhysicalKeyEventResponse = {
          keyLogId: keyLogRef.id,
          bookingId: booking.id,
          roomId,
          roomNumber,
          action: input.action,
          keyCount: input.keyCount,
          activeKeyCount: nextActiveKeyCount,
        };

        writeIdempotencyCompleted(tx, idemRef, {
          key: idemKey,
          uid: staff.uid,
          operation: 'recordPhysicalKeyEvent',
          requestHash,
          result,
        });

        return result;
      },
    );

    logStructured('info', 'recordPhysicalKeyEvent completed', {
      propertyId: input.propertyId,
      operation: 'recordPhysicalKeyEvent',
      actorUid: staff.uid,
      actorRole: staff.role,
      bookingId: input.bookingId,
      outcome: 'ok',
      durationMs: Date.now() - startedAt,
    });

    return response;
  },
);
