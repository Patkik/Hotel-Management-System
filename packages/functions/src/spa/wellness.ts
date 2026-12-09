import crypto from 'node:crypto';
import {
  AdvanceSpaAppointmentStatusSchema,
  assertCentavos,
  CreatePublicSpaBookingSchema,
  CreateSpaAppointmentSchema,
  CURRENCY,
  DEFAULT_PROPERTY_ID,
  GetSpaYieldAnalyticsSchema,
  parseUtcDateKey,
  spaSlotLockDocId,
  transitionSpaAppointment,
  type AdvanceSpaAppointmentStatusResponse,
  type BookingDoc,
  type CreatePublicSpaBookingResponse,
  type CreateSpaAppointmentResponse,
  type FolioExtraItem,
  type GetSpaYieldAnalyticsResponse,
  type PaymentMethodHint,
  type PaymentSessionDoc,
  type PropertyDoc,
  type PublicSpaAppointmentSummary,
  type RoomDoc,
  type SpaAppointmentDoc,
  type SpaTherapistDoc,
  type SpaTreatmentDoc,
} from '@hms/domain';
import { computeRevPath } from '@hms/revenue';
import type { DocumentReference } from 'firebase-admin/firestore';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { requireStaff } from '../auth/rbac';
import { FieldValue, db } from '../firebase';
import { enqueueNotificationOutbox } from '../notifications/outbox';
import type { CheckoutSessionOutput } from '../payments/gateway';
import { computeBookingPaymentSummary, writeTransactionEntry } from '../payments/ledger';
import { defaultPaymentGateway } from '../payments/paymongoClient';
import { findBookingByStayToken } from '../payments/sessions';
import {
  assertBusinessDayNotLocked,
  auditDayRef,
  checkIdempotencySnap,
  computeRequestHash,
  parseSchema,
  txGetAllSorted,
  writeAuditLog,
  writeIdempotencyCompleted,
  writeIdempotencyInProgress,
} from '../transactions/slotLock';

function makeAppointmentNumber(): string {
  return `SP-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

export function toPublicSpaSummary(doc: SpaAppointmentDoc): PublicSpaAppointmentSummary {
  return {
    id: doc.id,
    appointmentNumber: doc.appointmentNumber,
    treatmentName: doc.treatmentName,
    durationMinutes: doc.durationMinutes,
    dateKey: doc.dateKey,
    startTime: doc.startTime,
    priceCentavos: doc.priceCentavos,
    status: doc.status,
    paymentStatus: doc.paymentStatus,
    checkoutUrl: doc.checkoutUrl ?? null,
  };
}

async function createSpaAppointmentInternal(params: {
  propertyId: string;
  treatmentId: string;
  therapistId: string;
  dateKey: string;
  startTime: string;
  guestName: string;
  bookingId: string | null;
  settlementMode: 'charge_to_room' | 'paymongo';
  methodHint: PaymentMethodHint;
  notes?: string;
  idempotencyKey: string;
  actorUid: string;
  actorRole: 'front_desk' | 'admin' | 'owner' | 'system';
}): Promise<CreateSpaAppointmentResponse> {
  const propRef = db.collection('properties').doc(params.propertyId);
  const treatmentRef = propRef.collection('spaTreatments').doc(params.treatmentId);
  const therapistRef = propRef.collection('spaTherapists').doc(params.therapistId);
  const appointmentRef = propRef.collection('spaAppointments').doc();
  const bookingRef = params.bookingId
    ? propRef.collection('bookings').doc(params.bookingId)
    : null;
  const sessionRef =
    params.settlementMode === 'paymongo' ? propRef.collection('paymentSessions').doc() : null;
  const idemKey = `spa_create_${params.idempotencyKey}`;
  const idemRef = propRef.collection('idempotency').doc(idemKey);

  const requestHash = computeRequestHash({
    operation: 'createSpaAppointment',
    propertyId: params.propertyId,
    treatmentId: params.treatmentId,
    therapistId: params.therapistId,
    dateKey: params.dateKey,
    startTime: params.startTime,
    bookingId: params.bookingId,
    settlementMode: params.settlementMode,
  });

  const [prePropSnap, preTreatmentSnap] = await Promise.all([propRef.get(), treatmentRef.get()]);
  if (!prePropSnap.exists) {
    throw new HttpsError('not-found', `Property '${params.propertyId}' not found`);
  }
  if (!preTreatmentSnap.exists) {
    throw new HttpsError('not-found', `Spa treatment '${params.treatmentId}' not found`);
  }
  const preBusinessDate = (prePropSnap.data() as PropertyDoc).businessDate;
  const preTreatment = preTreatmentSnap.data() as SpaTreatmentDoc;

  const therapistLockRef = propRef
    .collection('spaSlotLocks')
    .doc(spaSlotLockDocId('therapist', params.therapistId, params.dateKey, params.startTime));
  const roomLockRef = propRef
    .collection('spaSlotLocks')
    .doc(
      spaSlotLockDocId('room', preTreatment.treatmentRoomId, params.dateKey, params.startTime),
    );

  let preRoomRef: DocumentReference | null = null;
  if (bookingRef) {
    const preBookingSnap = await bookingRef.get();
    if (preBookingSnap.exists) {
      const bk = preBookingSnap.data() as BookingDoc;
      if (bk.roomId) {
        preRoomRef = propRef.collection('rooms').doc(bk.roomId);
      }
    }
  }

  const phase1 = await db.runTransaction(async (tx) => {
    const refs: DocumentReference[] = [
      idemRef,
      propRef,
      treatmentRef,
      therapistRef,
      therapistLockRef,
      roomLockRef,
      auditDayRef(propRef, preBusinessDate),
    ];
    if (bookingRef) refs.push(bookingRef);
    if (preRoomRef) refs.push(preRoomRef);

    const snaps = await txGetAllSorted(tx, refs);
    const cached = checkIdempotencySnap<CreateSpaAppointmentResponse>(
      snaps.get(idemRef.path)!,
      requestHash,
    );
    if (cached) return { kind: 'cached' as const, response: cached };

    const property = snaps.get(propRef.path)!.data() as PropertyDoc;
    await assertBusinessDayNotLocked(tx, propRef, property.businessDate, snaps);

    const treatmentSnap = snaps.get(treatmentRef.path)!;
    if (!treatmentSnap.exists) {
      throw new HttpsError('not-found', `Spa treatment '${params.treatmentId}' not found`);
    }
    const treatment = treatmentSnap.data() as SpaTreatmentDoc;
    if (!treatment.active) {
      throw new HttpsError('failed-precondition', `Treatment '${treatment.name}' is inactive`);
    }

    const therapistSnap = snaps.get(therapistRef.path)!;
    if (!therapistSnap.exists) {
      throw new HttpsError('not-found', `Spa therapist '${params.therapistId}' not found`);
    }
    const therapist = therapistSnap.data() as SpaTherapistDoc;
    if (!therapist.active) {
      throw new HttpsError('failed-precondition', `Therapist '${therapist.fullName}' is inactive`);
    }

    if (snaps.get(therapistLockRef.path)?.exists) {
      throw new HttpsError(
        'failed-precondition',
        `${therapist.fullName} is already booked on ${params.dateKey} at ${params.startTime}`,
      );
    }
    if (snaps.get(roomLockRef.path)?.exists) {
      throw new HttpsError(
        'failed-precondition',
        `Treatment room '${treatment.treatmentRoomId}' is already booked on ${params.dateKey} at ${params.startTime}`,
      );
    }

    let confirmationCode: string | null = null;
    let roomNumber: string | null = null;
    let bookingDoc: BookingDoc | null = null;

    if (bookingRef) {
      const bSnap = snaps.get(bookingRef.path)!;
      if (!bSnap.exists) {
        throw new HttpsError('not-found', `Booking '${params.bookingId}' not found`);
      }
      bookingDoc = bSnap.data() as BookingDoc;
      confirmationCode = bookingDoc.confirmationCode;
      if (preRoomRef) {
        const rSnap = snaps.get(preRoomRef.path);
        if (rSnap?.exists) {
          roomNumber = (rSnap.data() as RoomDoc).roomNumber;
        }
      }
    }

    const appointmentNumber = makeAppointmentNumber();
    const priceCentavos = assertCentavos(treatment.priceCentavos);

    if (params.settlementMode === 'charge_to_room') {
      if (!bookingRef || !bookingDoc) {
        throw new HttpsError('invalid-argument', 'bookingId is required for charge_to_room');
      }
      if (bookingDoc.status !== 'confirmed' && bookingDoc.status !== 'checked_in') {
        throw new HttpsError(
          'failed-precondition',
          `Cannot charge spa appointment to booking in status '${bookingDoc.status}'`,
        );
      }

      const nowMs = Date.now();
      const extraItem: FolioExtraItem = {
        id: `spa_${appointmentRef.id}`,
        category: 'other',
        label: `Spa: ${treatment.name} (${appointmentNumber})`,
        unitPriceCentavos: priceCentavos,
        quantity: 1,
        totalCentavos: priceCentavos,
        businessDate: property.businessDate,
        notes: params.notes ?? `${params.dateKey} ${params.startTime}`,
        status: 'active',
        addedByUid: params.actorUid,
        createdAtMs: nowMs,
        updatedAtMs: nowMs,
      };
      const nextExtras = [...(bookingDoc.folioExtras ?? []), extraItem];
      const nextExtrasTotal = assertCentavos((bookingDoc.extrasTotalCentavos ?? 0) + priceCentavos);
      const nextTotal = assertCentavos(bookingDoc.totalCentavos + priceCentavos);
      const paySummary = computeBookingPaymentSummary({
        totalCentavos: nextTotal,
        paidCentavos: bookingDoc.paidCentavos,
        refundedCentavos: bookingDoc.refundedCentavos ?? 0,
      });

      tx.update(bookingRef, {
        folioExtras: nextExtras,
        extrasTotalCentavos: nextExtrasTotal,
        totalCentavos: nextTotal,
        balanceCentavos: paySummary.balanceCentavos,
        overpaidCentavos: paySummary.overpaidCentavos,
        paymentStatus: paySummary.paymentStatus,
        updatedAt: FieldValue.serverTimestamp(),
      });

      writeTransactionEntry(tx, params.propertyId, {
        bookingId: bookingDoc.id,
        paymentSessionId: null,
        type: 'spa_charge',
        direction: 'debit',
        amountCentavos: priceCentavos,
        providerRef: appointmentNumber,
        reason: `Spa ${treatment.name} (${appointmentNumber})`,
        actorUid: params.actorUid,
        businessDate: property.businessDate,
      });
    }

    const appointment: SpaAppointmentDoc = {
      id: appointmentRef.id,
      propertyId: params.propertyId,
      appointmentNumber,
      treatmentId: treatment.id,
      treatmentName: treatment.name,
      durationMinutes: treatment.durationMinutes,
      therapistId: therapist.id,
      therapistName: therapist.fullName,
      treatmentRoomId: treatment.treatmentRoomId,
      dateKey: params.dateKey,
      startTime: params.startTime,
      bookingId: params.bookingId,
      confirmationCode,
      roomNumber,
      guestName: params.guestName,
      priceCentavos,
      currency: CURRENCY,
      settlementMode: params.settlementMode,
      status: params.settlementMode === 'charge_to_room' ? 'confirmed' : 'requested',
      paymentStatus: params.settlementMode === 'charge_to_room' ? 'paid' : 'unpaid',
      paymentSessionId: sessionRef?.id ?? null,
      checkoutUrl: null,
      notes: params.notes ?? '',
      createdByUid: params.actorUid,
      createdAt: null,
      updatedAt: null,
    };

    tx.set(appointmentRef, {
      ...appointment,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
    tx.set(therapistLockRef, {
      id: therapistLockRef.id,
      kind: 'therapist',
      resourceId: therapist.id,
      dateKey: params.dateKey,
      startTime: params.startTime,
      appointmentId: appointmentRef.id,
    });
    tx.set(roomLockRef, {
      id: roomLockRef.id,
      kind: 'room',
      resourceId: treatment.treatmentRoomId,
      dateKey: params.dateKey,
      startTime: params.startTime,
      appointmentId: appointmentRef.id,
    });

    if (sessionRef) {
      const sessionDoc: Omit<PaymentSessionDoc, 'paidAt' | 'createdAt' | 'updatedAt'> & {
        paidAt: null;
        createdAt: unknown;
        updatedAt: unknown;
      } = {
        id: sessionRef.id,
        propertyId: params.propertyId,
        targetType: 'spa_appointment',
        targetId: appointmentRef.id,
        provider: 'paymongo',
        paymongoSessionId: '',
        methodHint: params.methodHint,
        amountCentavos: priceCentavos,
        currency: CURRENCY,
        status: 'creating',
        checkoutUrl: '',
        idempotencyKey: idemKey,
        paidAt: null,
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      };
      tx.set(sessionRef, sessionDoc);
      writeIdempotencyInProgress(tx, idemRef, {
        key: idemKey,
        uid: params.actorUid,
        operation: 'createSpaAppointment',
        requestHash,
      });
      return {
        kind: 'needs_gateway' as const,
        appointment: { ...appointment, createdAt: null, updatedAt: null },
        priceCentavos,
        description: `Spa ${appointmentNumber}: ${treatment.name}`,
      };
    }

    if (params.bookingId) {
      enqueueNotificationOutbox(tx, params.propertyId, {
        eventType: 'spa_appointment_confirmed',
        recipientType: 'guest',
        bookingId: params.bookingId,
        confirmationCode,
        deliveryPayload: {
          appointmentNumber,
          treatmentName: treatment.name,
          dateKey: params.dateKey,
          startTime: params.startTime,
        },
      });
    }

    writeAuditLog(tx, params.propertyId, {
      actorUid: params.actorUid,
      actorRole: params.actorRole,
      action: 'spa.appointment_created',
      targetPath: appointmentRef.path,
      metadata: {
        appointmentNumber,
        treatmentId: treatment.id,
        therapistId: therapist.id,
        settlementMode: params.settlementMode,
      },
    });

    const response: CreateSpaAppointmentResponse = {
      appointment: { ...appointment, createdAt: null, updatedAt: null },
      paymentSessionId: null,
      checkoutUrl: null,
    };
    writeIdempotencyCompleted(tx, idemRef, {
      key: idemKey,
      uid: params.actorUid,
      operation: 'createSpaAppointment',
      requestHash,
      result: response,
    });
    return { kind: 'done' as const, response };
  });

  if (phase1.kind === 'cached' || phase1.kind === 'done') {
    return phase1.response;
  }

  let gatewayOut: CheckoutSessionOutput;
  try {
    gatewayOut = await defaultPaymentGateway.createCheckoutSession({
      propertyId: params.propertyId,
      sessionId: sessionRef!.id,
      targetType: 'spa_appointment',
      targetId: appointmentRef.id,
      amountCentavos: phase1.priceCentavos,
      currency: CURRENCY,
      methodHint: params.methodHint,
      description: phase1.description,
    });
  } catch (err) {
    await db.runTransaction(async (tx) => {
      tx.update(sessionRef!, { status: 'failed', updatedAt: FieldValue.serverTimestamp() });
      tx.delete(idemRef);
    });
    throw new HttpsError(
      'unavailable',
      err instanceof Error ? err.message : 'Failed to create PayMongo checkout for spa appointment',
    );
  }

  const finalResponse: CreateSpaAppointmentResponse = {
    appointment: {
      ...phase1.appointment,
      paymentSessionId: sessionRef!.id,
      checkoutUrl: gatewayOut.checkoutUrl,
    },
    paymentSessionId: sessionRef!.id,
    checkoutUrl: gatewayOut.checkoutUrl,
  };

  await db.runTransaction(async (tx) => {
    tx.update(sessionRef!, {
      paymongoSessionId: gatewayOut.paymongoSessionId,
      checkoutUrl: gatewayOut.checkoutUrl,
      status: 'pending',
      updatedAt: FieldValue.serverTimestamp(),
    });
    tx.update(appointmentRef, {
      checkoutUrl: gatewayOut.checkoutUrl,
      updatedAt: FieldValue.serverTimestamp(),
    });
    writeAuditLog(tx, params.propertyId, {
      actorUid: params.actorUid,
      actorRole: params.actorRole,
      action: 'spa.appointment_created',
      targetPath: appointmentRef.path,
      metadata: {
        appointmentNumber: phase1.appointment.appointmentNumber,
        settlementMode: 'paymongo',
        paymentSessionId: sessionRef!.id,
      },
    });
    writeIdempotencyCompleted(tx, idemRef, {
      key: idemKey,
      uid: params.actorUid,
      operation: 'createSpaAppointment',
      requestHash,
      result: finalResponse,
    });
  });

  return finalResponse;
}

export const createSpaAppointment = onCall(
  async (request): Promise<CreateSpaAppointmentResponse> => {
    const input = parseSchema(CreateSpaAppointmentSchema, request.data);
    const staff = requireStaff(request, ['front_desk', 'admin', 'owner'], input.propertyId);
    return createSpaAppointmentInternal({
      propertyId: input.propertyId,
      treatmentId: input.treatmentId,
      therapistId: input.therapistId,
      dateKey: input.dateKey,
      startTime: input.startTime,
      guestName: input.guestName,
      bookingId: input.bookingId ?? null,
      settlementMode: input.settlementMode,
      methodHint: input.methodHint ?? 'qrph',
      notes: input.notes,
      idempotencyKey: input.idempotencyKey,
      actorUid: staff.uid,
      actorRole: staff.role as 'front_desk' | 'admin' | 'owner',
    });
  },
);

export const createPublicSpaBooking = onCall(
  async (request): Promise<CreatePublicSpaBookingResponse> => {
    const input = parseSchema(CreatePublicSpaBookingSchema, request.data);
    const { booking, propertyId } = await findBookingByStayToken(
      input.stayToken,
      input.propertyId ?? DEFAULT_PROPERTY_ID,
    );

    if (booking.status !== 'confirmed' && booking.status !== 'checked_in') {
      throw new HttpsError(
        'failed-precondition',
        `Spa self-booking requires an active reservation (status: '${booking.status}')`,
      );
    }

    const propRef = db.collection('properties').doc(propertyId);
    const therapistsSnap = await propRef
      .collection('spaTherapists')
      .where('active', '==', true)
      .get();
    if (therapistsSnap.empty) {
      throw new HttpsError('failed-precondition', 'No active spa therapists available');
    }

    // Pick first therapist without an existing slot lock at (dateKey, startTime)
    let chosenTherapistId: string | null = null;
    for (const doc of therapistsSnap.docs) {
      const lockSnap = await propRef
        .collection('spaSlotLocks')
        .doc(spaSlotLockDocId('therapist', doc.id, input.dateKey, input.startTime))
        .get();
      if (!lockSnap.exists) {
        chosenTherapistId = doc.id;
        break;
      }
    }
    if (!chosenTherapistId) {
      throw new HttpsError(
        'failed-precondition',
        `All spa therapists are booked on ${input.dateKey} at ${input.startTime}`,
      );
    }

    const res = await createSpaAppointmentInternal({
      propertyId,
      treatmentId: input.treatmentId,
      therapistId: chosenTherapistId,
      dateKey: input.dateKey,
      startTime: input.startTime,
      guestName: booking.guest.fullName,
      bookingId: booking.id,
      settlementMode: input.settlementMode,
      methodHint: input.methodHint ?? 'qrph',
      notes: input.notes,
      idempotencyKey: `pub_${input.idempotencyKey}`,
      actorUid: 'guest_portal',
      actorRole: 'system',
    });

    return {
      appointment: toPublicSpaSummary(res.appointment),
      paymentSessionId: res.paymentSessionId,
      checkoutUrl: res.checkoutUrl,
    };
  },
);

export const advanceSpaAppointmentStatus = onCall(
  async (request): Promise<AdvanceSpaAppointmentStatusResponse> => {
    const input = parseSchema(AdvanceSpaAppointmentStatusSchema, request.data);
    const staff = requireStaff(request, ['front_desk', 'admin', 'owner'], input.propertyId);

    const propRef = db.collection('properties').doc(input.propertyId);
    const appRef = propRef.collection('spaAppointments').doc(input.appointmentId);
    const preSnap = await appRef.get();
    if (!preSnap.exists) {
      throw new HttpsError('not-found', `Spa appointment '${input.appointmentId}' not found`);
    }
    const preApp = preSnap.data() as SpaAppointmentDoc;
    const therapistLockRef = propRef
      .collection('spaSlotLocks')
      .doc(spaSlotLockDocId('therapist', preApp.therapistId, preApp.dateKey, preApp.startTime));
    const roomLockRef = propRef
      .collection('spaSlotLocks')
      .doc(spaSlotLockDocId('room', preApp.treatmentRoomId, preApp.dateKey, preApp.startTime));

    return db.runTransaction(async (tx) => {
      const snaps = await txGetAllSorted(tx, [appRef, therapistLockRef, roomLockRef]);
      const snap = snaps.get(appRef.path)!;
      if (!snap.exists) {
        throw new HttpsError('not-found', `Spa appointment '${input.appointmentId}' not found`);
      }
      const existing = snap.data() as SpaAppointmentDoc;
      let nextStatus = existing.status;
      if (input.status !== existing.status) {
        try {
          nextStatus = transitionSpaAppointment(existing.status, input.status);
        } catch (err) {
          throw new HttpsError(
            'failed-precondition',
            err instanceof Error ? err.message : 'Invalid spa status transition',
          );
        }
      }

      if (nextStatus === 'cancelled' || nextStatus === 'no_show') {
        if (snaps.get(therapistLockRef.path)?.exists) tx.delete(therapistLockRef);
        if (snaps.get(roomLockRef.path)?.exists) tx.delete(roomLockRef);
      }

      const nextNotes = input.notes
        ? `${existing.notes ?? ''}\n${input.notes}`.trim()
        : (existing.notes ?? '');

      tx.update(appRef, {
        status: nextStatus,
        notes: nextNotes,
        updatedAt: FieldValue.serverTimestamp(),
      });

      writeAuditLog(tx, input.propertyId, {
        actorUid: staff.uid,
        actorRole: staff.role,
        action: 'spa.status_advanced',
        targetPath: appRef.path,
        metadata: {
          appointmentNumber: existing.appointmentNumber,
          fromStatus: existing.status,
          toStatus: nextStatus,
        },
      });

      return {
        appointment: {
          ...existing,
          status: nextStatus,
          notes: nextNotes,
          createdAt: null,
          updatedAt: null,
        },
      };
    });
  },
);

export const getSpaYieldAnalytics = onCall(
  async (request): Promise<GetSpaYieldAnalyticsResponse> => {
    const input = parseSchema(GetSpaYieldAnalyticsSchema, request.data);
    requireStaff(request, ['front_desk', 'admin', 'owner'], input.propertyId);

    const propRef = db.collection('properties').doc(input.propertyId);
    const [treatmentsSnap, appointmentsSnap] = await Promise.all([
      propRef.collection('spaTreatments').get(),
      propRef
        .collection('spaAppointments')
        .where('dateKey', '>=', input.startDate)
        .where('dateKey', '<=', input.endDate)
        .get(),
    ]);

    const roomIds = new Set<string>();
    for (const doc of treatmentsSnap.docs) {
      const tr = doc.data() as SpaTreatmentDoc;
      if (tr.active) roomIds.add(tr.treatmentRoomId);
    }
    const treatmentRoomCount = Math.max(1, roomIds.size);

    const startMs = parseUtcDateKey(input.startDate);
    const endMs = parseUtcDateKey(input.endDate);
    const daysCount = Math.max(1, Math.round((endMs - startMs) / 86_400_000) + 1);
    const operatingHoursPerDay = input.operatingHoursPerDay ?? 10;
    const availableTreatmentHours = treatmentRoomCount * operatingHoursPerDay * daysCount;

    let appointmentCount = 0;
    let totalSpaRevenueCentavos = 0;
    let bookedTreatmentMinutes = 0;

    for (const doc of appointmentsSnap.docs) {
      const app = doc.data() as SpaAppointmentDoc;
      if (app.status === 'cancelled' || app.status === 'no_show') continue;
      appointmentCount += 1;
      totalSpaRevenueCentavos = assertCentavos(totalSpaRevenueCentavos + app.priceCentavos);
      bookedTreatmentMinutes += app.durationMinutes;
    }

    const metrics = computeRevPath({
      spaRevenueCentavos: totalSpaRevenueCentavos,
      treatmentRooms: treatmentRoomCount,
      operatingHours: operatingHoursPerDay * daysCount,
      bookedTreatmentMinutes,
    });

    return {
      propertyId: input.propertyId,
      startDate: input.startDate,
      endDate: input.endDate,
      treatmentRoomCount,
      availableTreatmentHours,
      appointmentCount,
      totalSpaRevenueCentavos,
      revPathCentavos: metrics.revPathCentavos,
      utilizationBps: metrics.treatmentUtilizationBps,
    };
  },
);
