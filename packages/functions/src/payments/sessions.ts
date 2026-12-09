import {
  assertCentavos,
  buildReceiptNumber,
  CreatePaymentSessionSchema,
  CreatePublicStayPaymentSessionSchema,
  CURRENCY,
  GetPublicStaySchema,
  resolvePropertyReceiptHeader,
  type BookingDoc,
  type ConciergeTicketDoc,
  type CreatePaymentSessionResponse,
  type CreatePublicStayPaymentSessionResponse,
  type EventBookingDoc,
  type FnbMenuItemDoc,
  type FnbOrderDoc,
  type GetPublicStayResponse,
  type HoldDoc,
  type PaymentSessionDoc,
  type PropertyDoc,
  type PublicFnbMenuItem,
  type PublicFnbOrderSummary,
  type PublicSpaTreatmentItem,
  type PublicStayPaymentEntry,
  type RatePlanDoc,
  type RoomCategoryDoc,
  type SpaAppointmentDoc,
  type SpaTreatmentDoc,
} from '@hms/domain';
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { isEmulatorOnly, requireStaff } from '../auth/rbac';
import { toPublicConciergeSummary } from '../concierge/tickets';
import { FieldValue, db } from '../firebase';
import { toPublicSpaSummary } from '../spa/wellness';
import { logStructured } from '../observability/logger';
import {
  assertBusinessDayNotLocked,
  auditDayRef,
  checkIdempotencySnap,
  computeRequestHash,
  hashStayToken,
  parseSchema,
  txGetAllSorted,
  writeAuditLog,
  writeIdempotencyCompleted,
  writeIdempotencyInProgress,
} from '../transactions/slotLock';
import type { CheckoutSessionOutput } from './gateway';
import { defaultPaymentGateway } from './paymongoClient';

export function computeFreeCancelDeadlineMs(
  checkIn: string,
  checkInTime: string,
  freeCancelHoursBeforeCheckIn: number,
): number {
  const safeTime = /^\d{2}:\d{2}$/.test(checkInTime) ? checkInTime : '14:00';
  const checkInMs = Date.parse(`${checkIn}T${safeTime}:00+08:00`);
  return checkInMs - Math.max(0, freeCancelHoursBeforeCheckIn) * 3_600_000;
}

export function timestampLikeToMs(value: unknown): number | null {
  if (value == null) return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? null : parsed;
  }
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'object') {
    const obj = value as { toMillis?: () => number; seconds?: number; nanoseconds?: number };
    if (typeof obj.toMillis === 'function') {
      return obj.toMillis();
    }
    if (typeof obj.seconds === 'number') {
      return obj.seconds * 1000 + Math.floor((obj.nanoseconds ?? 0) / 1_000_000);
    }
  }
  return null;
}

export async function findBookingByStayToken(
  stayToken: string,
  propertyId?: string,
): Promise<{ booking: BookingDoc; propertyId: string }> {
  const tokenHash = hashStayToken(stayToken);

  if (propertyId) {
    const snap = await db
      .collection('properties')
      .doc(propertyId)
      .collection('bookings')
      .where('stayTokenHash', '==', tokenHash)
      .limit(1)
      .get();
    if (snap.empty) {
      throw new HttpsError('not-found', 'Stay not found');
    }
    const booking = snap.docs[0]!.data() as BookingDoc;
    return { booking, propertyId };
  }

  const cg = await db
    .collectionGroup('bookings')
    .where('stayTokenHash', '==', tokenHash)
    .limit(1)
    .get();
  if (cg.empty) {
    throw new HttpsError('not-found', 'Stay not found');
  }
  const booking = cg.docs[0]!.data() as BookingDoc;
  return { booking, propertyId: booking.propertyId };
}

export const createPaymentSession = onCall(
  async (request): Promise<CreatePaymentSessionResponse> => {
    const startedAt = Date.now();
    const input = parseSchema(CreatePaymentSessionSchema, request.data);
    const allowedRoles =
      input.targetType === 'fnb_order'
        ? (['front_desk', 'admin', 'owner', 'fnb'] as const)
        : (['front_desk', 'admin', 'owner'] as const);
    const staff = requireStaff(request, allowedRoles, input.propertyId);

    const propRef = db.collection('properties').doc(input.propertyId);
    const idemRef = propRef.collection('idempotency').doc(input.idempotencyKey);
    const targetRef =
      input.targetType === 'hold'
        ? propRef.collection('holds').doc(input.targetId)
        : input.targetType === 'fnb_order'
          ? propRef.collection('fnbOrders').doc(input.targetId)
          : input.targetType === 'event_booking'
            ? propRef.collection('eventBookings').doc(input.targetId)
            : input.targetType === 'spa_appointment'
              ? propRef.collection('spaAppointments').doc(input.targetId)
              : propRef.collection('bookings').doc(input.targetId);
    const sessionRef = propRef.collection('paymentSessions').doc();

    const requestHash = computeRequestHash({
      operation: 'createPaymentSession',
      propertyId: input.propertyId,
      targetType: input.targetType,
      targetId: input.targetId,
      methodHint: input.methodHint,
      amountCentavos: input.amountCentavos ?? null,
    });

    const prePropSnap = await propRef.get();
    if (!prePropSnap.exists) {
      throw new HttpsError('not-found', `Property '${input.propertyId}' not found`);
    }
    const preBusinessDate = (prePropSnap.data() as PropertyDoc).businessDate;

    const phase1 = await db.runTransaction(async (tx) => {
      const snaps = await txGetAllSorted(tx, [
        idemRef,
        propRef,
        auditDayRef(propRef, preBusinessDate),
        targetRef,
      ]);
      const cached = checkIdempotencySnap<CreatePaymentSessionResponse>(
        snaps.get(idemRef.path)!,
        requestHash,
      );
      if (cached) {
        return { kind: 'cached' as const, response: cached };
      }

      const propSnap = snaps.get(propRef.path)!;
      if (!propSnap.exists) {
        throw new HttpsError('not-found', `Property '${input.propertyId}' not found`);
      }
      const property = propSnap.data() as PropertyDoc;
      if (property.businessDate !== preBusinessDate) {
        throw new HttpsError(
          'aborted',
          'Property business date changed concurrently; please retry createPaymentSession',
        );
      }
      await assertBusinessDayNotLocked(tx, propRef, preBusinessDate, snaps);

      const targetSnap = snaps.get(targetRef.path)!;
      let amountCentavos: number;
      let description: string;

      if (input.targetType === 'hold') {
        if (!targetSnap.exists) {
          throw new HttpsError('not-found', 'Hold not found');
        }
        const hold = targetSnap.data() as HoldDoc;
        if (hold.status !== 'active') {
          throw new HttpsError(
            'failed-precondition',
            `Cannot pay for hold with status '${hold.status}'`,
          );
        }
        amountCentavos = assertCentavos(input.amountCentavos ?? hold.amountCentavos);
        description = `Hold deposit (${hold.checkIn} to ${hold.checkOut})`;
      } else if (input.targetType === 'fnb_order') {
        if (!targetSnap.exists) {
          throw new HttpsError('not-found', 'F&B order not found');
        }
        const order = targetSnap.data() as FnbOrderDoc;
        if (order.status === 'cancelled') {
          throw new HttpsError('failed-precondition', 'Cannot collect payment for cancelled order');
        }
        if (order.paymentStatus === 'paid') {
          throw new HttpsError('failed-precondition', 'F&B order is already paid');
        }
        amountCentavos = assertCentavos(input.amountCentavos ?? order.totalCentavos);
        description = `Casa Mabini Café ${order.orderNumber}`;
      } else if (input.targetType === 'event_booking') {
        if (!targetSnap.exists) {
          throw new HttpsError('not-found', 'Event booking not found');
        }
        const ev = targetSnap.data() as EventBookingDoc;
        if (ev.status === 'cancelled') {
          throw new HttpsError('failed-precondition', 'Cannot pay for cancelled event booking');
        }
        if (ev.balanceCentavos <= 0) {
          throw new HttpsError('failed-precondition', 'Event booking is already paid in full');
        }
        amountCentavos = assertCentavos(input.amountCentavos ?? ev.balanceCentavos);
        description = `Event ${ev.eventNumber}: ${ev.eventName}`;
      } else if (input.targetType === 'spa_appointment') {
        if (!targetSnap.exists) {
          throw new HttpsError('not-found', 'Spa appointment not found');
        }
        const app = targetSnap.data() as SpaAppointmentDoc;
        if (app.status === 'cancelled' || app.status === 'no_show') {
          throw new HttpsError('failed-precondition', 'Cannot pay for cancelled spa appointment');
        }
        if (app.paymentStatus === 'paid') {
          throw new HttpsError('failed-precondition', 'Spa appointment is already paid');
        }
        amountCentavos = assertCentavos(input.amountCentavos ?? app.priceCentavos);
        description = `Spa ${app.appointmentNumber}: ${app.treatmentName}`;
      } else {
        if (!targetSnap.exists) {
          throw new HttpsError('not-found', 'Booking not found');
        }
        const booking = targetSnap.data() as BookingDoc;
        if (booking.status === 'cancelled' || booking.status === 'no_show') {
          throw new HttpsError(
            'failed-precondition',
            `Cannot collect payment for booking with status '${booking.status}'`,
          );
        }
        const balanceCentavos = assertCentavos(booking.balanceCentavos);
        if (balanceCentavos <= 0) {
          throw new HttpsError(
            'failed-precondition',
            'Booking balance is already paid in full',
          );
        }
        amountCentavos = assertCentavos(input.amountCentavos ?? balanceCentavos);
        if (amountCentavos > balanceCentavos) {
          throw new HttpsError(
            'failed-precondition',
            `Payment amount (${amountCentavos}) exceeds remaining booking balance (${balanceCentavos})`,
          );
        }
        description = `Booking ${booking.confirmationCode} (${booking.checkIn} to ${booking.checkOut})`;
      }

      if (amountCentavos <= 0) {
        throw new HttpsError('failed-precondition', 'Payment amount must be greater than zero');
      }

      const reservedSession: Omit<PaymentSessionDoc, 'paidAt' | 'createdAt' | 'updatedAt'> & {
        paidAt: null;
        createdAt: unknown;
        updatedAt: unknown;
      } = {
        id: sessionRef.id,
        propertyId: input.propertyId,
        targetType: input.targetType,
        targetId: input.targetId,
        provider: 'paymongo',
        paymongoSessionId: '',
        methodHint: input.methodHint,
        amountCentavos,
        currency: CURRENCY,
        status: 'creating',
        checkoutUrl: '',
        idempotencyKey: input.idempotencyKey,
        paidAt: null,
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      };
      tx.set(sessionRef, reservedSession);
      writeIdempotencyInProgress(tx, idemRef, {
        key: input.idempotencyKey,
        uid: staff.uid,
        operation: 'createPaymentSession',
        requestHash,
      });

      return { kind: 'reserved' as const, amountCentavos, description };
    });

    if (phase1.kind === 'cached') {
      logStructured('info', 'createPaymentSession idempotent replay', {
        propertyId: input.propertyId,
        operation: 'createPaymentSession',
        actorUid: staff.uid,
        actorRole: staff.role,
        sessionId: phase1.response.sessionId,
        amountCentavos: phase1.response.amountCentavos,
        outcome: 'replayed',
        durationMs: Date.now() - startedAt,
      });
      return phase1.response;
    }

    let gatewayOutput: CheckoutSessionOutput;
    try {
      gatewayOutput = await defaultPaymentGateway.createCheckoutSession({
        propertyId: input.propertyId,
        sessionId: sessionRef.id,
        targetType: input.targetType,
        targetId: input.targetId,
        amountCentavos: phase1.amountCentavos,
        currency: CURRENCY,
        methodHint: input.methodHint,
        description: phase1.description,
      });
    } catch {
      await db.runTransaction(async (tx) => {
        tx.update(sessionRef, {
          status: 'failed',
          updatedAt: FieldValue.serverTimestamp(),
        });
        tx.delete(idemRef);
      });
      logStructured('error', 'createPaymentSession gateway failed', {
        propertyId: input.propertyId,
        operation: 'createPaymentSession',
        actorUid: staff.uid,
        actorRole: staff.role,
        sessionId: sessionRef.id,
        amountCentavos: phase1.amountCentavos,
        outcome: 'error',
        errorCode: 'unavailable',
        durationMs: Date.now() - startedAt,
      });
      throw new HttpsError('unavailable', 'Payment gateway unavailable; please retry');
    }

    const response: CreatePaymentSessionResponse = {
      sessionId: sessionRef.id,
      paymongoSessionId: gatewayOutput.paymongoSessionId,
      checkoutUrl: gatewayOutput.checkoutUrl,
      amountCentavos: phase1.amountCentavos,
      currency: CURRENCY,
      status: 'pending',
    };

    await db.runTransaction(async (tx) => {
      tx.update(sessionRef, {
        status: 'pending',
        paymongoSessionId: gatewayOutput.paymongoSessionId,
        checkoutUrl: gatewayOutput.checkoutUrl,
        updatedAt: FieldValue.serverTimestamp(),
      });
      writeIdempotencyCompleted(tx, idemRef, {
        key: input.idempotencyKey,
        uid: staff.uid,
        operation: 'createPaymentSession',
        requestHash,
        result: response,
      });
      writeAuditLog(tx, input.propertyId, {
        actorUid: staff.uid,
        actorRole: staff.role,
        action: 'payment_session.created',
        targetPath: sessionRef.path,
        metadata: {
          sessionId: sessionRef.id,
          targetType: input.targetType,
          targetId: input.targetId,
          amountCentavos: phase1.amountCentavos,
        },
      });
    });

    logStructured('info', 'createPaymentSession created', {
      propertyId: input.propertyId,
      operation: 'createPaymentSession',
      actorUid: staff.uid,
      actorRole: staff.role,
      sessionId: sessionRef.id,
      amountCentavos: phase1.amountCentavos,
      outcome: 'ok',
      durationMs: Date.now() - startedAt,
    });

    return response;
  },
);

/**
 * Staff-Only Room Visualization Firewall:
 * Public stay response explicitly omits roomId, roomNumber, and floorId.
 */
export const getPublicStayByToken = onCall(async (request): Promise<GetPublicStayResponse> => {
  const input = parseSchema(GetPublicStaySchema, request.data);
  const { booking, propertyId } = await findBookingByStayToken(input.stayToken, input.propertyId);

  const propRef = db.collection('properties').doc(propertyId);
  const [
    propSnap,
    catSnap,
    sessionsSnap,
    planSnap,
    fnbMenuSnap,
    fnbOrdersSnap,
    conciergeSnap,
    spaTreatmentsSnap,
    spaAppsSnap,
  ] = await Promise.all([
    propRef.get(),
    propRef.collection('roomCategories').doc(booking.categoryId).get(),
    propRef.collection('paymentSessions').where('targetId', '==', booking.id).get(),
    booking.ratePlanId
      ? propRef.collection('ratePlans').doc(booking.ratePlanId).get()
      : Promise.resolve(null),
    booking.status === 'checked_in'
      ? propRef.collection('fnbMenu').get()
      : Promise.resolve(null),
    propRef.collection('fnbOrders').where('bookingId', '==', booking.id).get(),
    propRef.collection('conciergeTickets').where('bookingId', '==', booking.id).get(),
    propRef.collection('spaTreatments').get(),
    propRef.collection('spaAppointments').where('bookingId', '==', booking.id).get(),
  ]);

  const propData = propSnap.exists ? (propSnap.data() as PropertyDoc) : null;
  const ratePlan = planSnap?.exists ? (planSnap.data() as RatePlanDoc) : null;
  const propertyName = propData?.name ?? 'Hotel Property';
  const propertyHeader = resolvePropertyReceiptHeader(
    propData ?? { name: propertyName },
  );
  const checkInTime = propData?.checkInTime ?? '14:00';
  const checkOutTime = propData?.checkOutTime ?? '12:00';
  const categoryName = catSnap.exists
    ? ((catSnap.data() as RoomCategoryDoc).name ?? booking.categoryId)
    : booking.categoryId;

  const payments: PublicStayPaymentEntry[] = sessionsSnap.docs
    .map((doc) => doc.data() as PaymentSessionDoc)
    .filter((session) => session.targetType === 'booking')
    .map((session) => ({
      sessionId: session.id,
      methodHint: session.methodHint,
      amountCentavos: session.amountCentavos,
      currency: session.currency,
      status: session.status,
      providerRef:
        session.paymongoPaymentId ??
        (session.paymongoSessionId ? session.paymongoSessionId : null),
      receiptNumber: buildReceiptNumber(
        session.status === 'paid' ? 'OR' : 'AR',
        booking.confirmationCode,
        session.id,
      ),
      paidAtMs: timestampLikeToMs(session.paidAt),
      createdAtMs: timestampLikeToMs(session.createdAt),
    }))
    .sort((a, b) => (b.createdAtMs ?? 0) - (a.createdAtMs ?? 0));

  const cancellationPolicy = propData?.cancellationPolicy ?? {
    freeCancelHoursBeforeCheckIn: 0,
    allowGuestSelfCancelAfterCutoff: true,
  };
  const effectiveCutoffHours = ratePlan
    ? Math.max(ratePlan.freeCancelHoursBeforeCheckIn, cancellationPolicy.freeCancelHoursBeforeCheckIn)
    : cancellationPolicy.freeCancelHoursBeforeCheckIn;
  const freeCancelDeadlineMs = computeFreeCancelDeadlineMs(
    booking.checkIn,
    checkInTime,
    effectiveCutoffHours,
  );
  const withinCancelWindow =
    (ratePlan === null || ratePlan.refundable) &&
    (cancellationPolicy.allowGuestSelfCancelAfterCutoff ||
      effectiveCutoffHours <= 0 ||
      Date.now() <= freeCancelDeadlineMs);

  return {
    bookingId: booking.id,
    confirmationCode: booking.confirmationCode,
    propertyId,
    propertyName,
    propertyHeader,
    categoryId: booking.categoryId,
    categoryName,
    checkIn: booking.checkIn,
    checkOut: booking.checkOut,
    nights: booking.nights,
    adults: booking.adults,
    children: booking.children,
    checkInTime,
    checkOutTime,
    placementPreference: booking.placementPreference ?? [],
    guestName: booking.guest.fullName,
    status: booking.status,
    paymentStatus: booking.paymentStatus,
    totalCentavos: booking.totalCentavos,
    paidCentavos: booking.paidCentavos,
    balanceCentavos: booking.balanceCentavos,
    currency: CURRENCY,
    canCancel:
      (booking.status === 'pending_payment' || booking.status === 'confirmed') &&
      withinCancelWindow,
    payments,
    paymentExpiresAtMs: timestampLikeToMs(booking.paymentExpiresAt ?? null),
    refundedCentavos: booking.refundedCentavos ?? 0,
    overpaidCentavos: booking.overpaidCentavos ?? 0,
    extrasTotalCentavos: booking.extrasTotalCentavos ?? 0,
    folioExtras: (booking.folioExtras ?? [])
      .filter((e) => e.status === 'active')
      .map((e) => ({
        id: e.id,
        category: e.category,
        label: e.label,
        unitPriceCentavos: e.unitPriceCentavos,
        quantity: e.quantity,
        totalCentavos: e.totalCentavos,
      })),
    cancellationPolicy,
    freeCancelDeadlineMs,
    inRoomDiningEnabled: booking.status === 'checked_in',
    roomServiceMenu: fnbMenuSnap
      ? (fnbMenuSnap.docs
          .map((d) => ({ ...(d.data() as Omit<FnbMenuItemDoc, 'id'>), id: d.id }))
          .filter((item) => item.available && item.roomServiceEligible)
          .sort((a, b) => a.sortOrder - b.sortOrder)
          .map(
            (item): PublicFnbMenuItem => ({
              id: item.id,
              name: item.name,
              description: item.description,
              category: item.category,
              priceCentavos: item.priceCentavos,
              prepMinutes: item.prepMinutes,
              available: item.available,
              roomServiceEligible: item.roomServiceEligible,
              allergens: item.allergens,
              sortOrder: item.sortOrder,
            }),
          ))
      : [],
    fnbOrders: fnbOrdersSnap.docs
      .map((d) => ({ ...(d.data() as Omit<FnbOrderDoc, 'id'>), id: d.id }))
      .map(
        (order): PublicFnbOrderSummary => ({
          id: order.id,
          orderNumber: order.orderNumber,
          channel: order.channel,
          status: order.status,
          settlementMode: order.settlementMode,
          paymentStatus: order.paymentStatus,
          totalCentavos: order.totalCentavos,
          items: order.items,
          checkoutUrl: order.checkoutUrl ?? null,
          trayPickupRequested: Boolean(order.trayPickupRequested),
          trayCollected: order.trayCollectedAt != null,
          createdAtMs: timestampLikeToMs(order.createdAt),
        }),
      )
      .sort((a, b) => (b.createdAtMs ?? 0) - (a.createdAtMs ?? 0)),
    conciergeTickets: conciergeSnap.docs
      .map((d) => toPublicConciergeSummary({ ...(d.data() as Omit<ConciergeTicketDoc, 'id'>), id: d.id }))
      .sort((a, b) => (b.createdAtMs ?? 0) - (a.createdAtMs ?? 0)),
    spaTreatments: spaTreatmentsSnap.docs
      .map((d) => ({ ...(d.data() as Omit<SpaTreatmentDoc, 'id'>), id: d.id }))
      .filter((tr) => tr.active)
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map(
        (tr): PublicSpaTreatmentItem => ({
          id: tr.id,
          name: tr.name,
          description: tr.description,
          durationMinutes: tr.durationMinutes,
          priceCentavos: tr.priceCentavos,
        }),
      ),
    spaAppointments: spaAppsSnap.docs
      .map((d) => toPublicSpaSummary({ ...(d.data() as Omit<SpaAppointmentDoc, 'id'>), id: d.id }))
      .sort((a, b) => b.dateKey.localeCompare(a.dateKey) || b.startTime.localeCompare(a.startTime)),
  };
});

const REUSABLE_PUBLIC_SESSION_MAX_AGE_MS = 15 * 60_000;

const shouldEnforceAppCheck =
  process.env.HMS_ENFORCE_APP_CHECK === 'true' && !isEmulatorOnly();

export const createPublicStayPaymentSession = onCall(
  { enforceAppCheck: shouldEnforceAppCheck, consumeAppCheckToken: shouldEnforceAppCheck },
  async (request): Promise<CreatePublicStayPaymentSessionResponse> => {
    const startedAt = Date.now();
    const input = parseSchema(CreatePublicStayPaymentSessionSchema, request.data);
    const { booking: preBooking, propertyId } = await findBookingByStayToken(
      input.stayToken,
      input.propertyId,
    );

    const propRef = db.collection('properties').doc(propertyId);
    const bookingRef = propRef.collection('bookings').doc(preBooking.id);
    const idemKey = `public_${input.idempotencyKey}`;
    const idemRef = propRef.collection('idempotency').doc(idemKey);
    const sessionRef = propRef.collection('paymentSessions').doc();

    const requestHash = computeRequestHash({
      operation: 'createPublicStayPaymentSession',
      propertyId,
      bookingId: preBooking.id,
      methodHint: input.methodHint,
    });

    const phase1 = await db.runTransaction(async (tx) => {
      const snaps = await txGetAllSorted(tx, [idemRef, bookingRef]);
      const existingSessionsSnap = await tx.get(
        propRef.collection('paymentSessions').where('targetId', '==', preBooking.id),
      );

      const cached = checkIdempotencySnap<CreatePublicStayPaymentSessionResponse>(
        snaps.get(idemRef.path)!,
        requestHash,
      );
      if (cached) {
        return { kind: 'cached' as const, response: cached, reused: false };
      }

      const bookingSnap = snaps.get(bookingRef.path)!;
      if (!bookingSnap.exists) {
        throw new HttpsError('not-found', 'Stay not found');
      }
      const booking = bookingSnap.data() as BookingDoc;

      if (
        booking.status === 'cancelled' ||
        booking.status === 'no_show' ||
        booking.status === 'checked_out'
      ) {
        throw new HttpsError(
          'failed-precondition',
          `Cannot pay for stay with status '${booking.status}'`,
        );
      }

      if (booking.balanceCentavos <= 0) {
        throw new HttpsError('failed-precondition', 'Stay balance is already paid in full');
      }

      const nowMs = Date.now();
      let reusableSession: PaymentSessionDoc | null = null;
      let reusableCreatedAtMs = -1;
      for (const doc of existingSessionsSnap.docs) {
        const candidate = doc.data() as PaymentSessionDoc;
        if (
          candidate.targetType === 'booking' &&
          candidate.status === 'pending' &&
          candidate.amountCentavos === booking.balanceCentavos &&
          candidate.methodHint === input.methodHint
        ) {
          const createdAtMs = timestampLikeToMs(candidate.createdAt);
          if (
            createdAtMs !== null &&
            nowMs - createdAtMs < REUSABLE_PUBLIC_SESSION_MAX_AGE_MS &&
            createdAtMs > reusableCreatedAtMs
          ) {
            reusableSession = candidate;
            reusableCreatedAtMs = createdAtMs;
          }
        }
      }

      if (reusableSession) {
        const reusedResponse: CreatePublicStayPaymentSessionResponse = {
          sessionId: reusableSession.id,
          checkoutUrl: reusableSession.checkoutUrl,
          amountCentavos: reusableSession.amountCentavos,
          currency: CURRENCY,
        };
        writeIdempotencyCompleted(tx, idemRef, {
          key: idemKey,
          uid: 'guest_stay_token',
          operation: 'createPublicStayPaymentSession',
          requestHash,
          result: reusedResponse,
        });
        return { kind: 'cached' as const, response: reusedResponse, reused: true };
      }

      const amountCentavos = assertCentavos(booking.balanceCentavos);
      tx.set(sessionRef, {
        id: sessionRef.id,
        propertyId,
        targetType: 'booking',
        targetId: booking.id,
        provider: 'paymongo',
        paymongoSessionId: '',
        methodHint: input.methodHint,
        amountCentavos,
        currency: CURRENCY,
        status: 'creating',
        checkoutUrl: '',
        idempotencyKey: input.idempotencyKey,
        paidAt: null,
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });
      writeIdempotencyInProgress(tx, idemRef, {
        key: idemKey,
        uid: 'guest_stay_token',
        operation: 'createPublicStayPaymentSession',
        requestHash,
      });

      return {
        kind: 'reserved' as const,
        amountCentavos,
        bookingId: booking.id,
        confirmationCode: booking.confirmationCode,
      };
    });

    if (phase1.kind === 'cached') {
      logStructured('info', 'createPublicStayPaymentSession reused or replayed', {
        propertyId,
        operation: 'createPublicStayPaymentSession',
        actorUid: 'guest_stay_token',
        actorRole: 'system',
        bookingId: preBooking.id,
        sessionId: phase1.response.sessionId,
        amountCentavos: phase1.response.amountCentavos,
        outcome: 'replayed',
        durationMs: Date.now() - startedAt,
      });
      return phase1.response;
    }

    const appOrigin = process.env.APP_BASE_URL ?? 'http://127.0.0.1:3000';
    const returnTo = `/stay/${input.stayToken}?propertyId=${encodeURIComponent(propertyId)}`;

    let gatewayOutput: CheckoutSessionOutput;
    try {
      gatewayOutput = await defaultPaymentGateway.createCheckoutSession({
        propertyId,
        sessionId: sessionRef.id,
        targetType: 'booking',
        targetId: phase1.bookingId,
        amountCentavos: phase1.amountCentavos,
        currency: CURRENCY,
        methodHint: input.methodHint,
        description: `Stay balance ${phase1.confirmationCode}`,
        successUrl: `${appOrigin}${returnTo}&payment=success`,
        cancelUrl: `${appOrigin}${returnTo}&payment=cancelled`,
      });
    } catch {
      await db.runTransaction(async (tx) => {
        tx.update(sessionRef, {
          status: 'failed',
          updatedAt: FieldValue.serverTimestamp(),
        });
        tx.delete(idemRef);
      });
      logStructured('error', 'createPublicStayPaymentSession gateway failed', {
        propertyId,
        operation: 'createPublicStayPaymentSession',
        actorUid: 'guest_stay_token',
        actorRole: 'system',
        bookingId: phase1.bookingId,
        sessionId: sessionRef.id,
        amountCentavos: phase1.amountCentavos,
        outcome: 'error',
        errorCode: 'unavailable',
        durationMs: Date.now() - startedAt,
      });
      throw new HttpsError('unavailable', 'Payment gateway unavailable; please retry');
    }

    const checkoutUrl = gatewayOutput.checkoutUrl.startsWith('/dev/paymongo-simulator/')
      ? `${gatewayOutput.checkoutUrl}?propertyId=${encodeURIComponent(propertyId)}&returnTo=${encodeURIComponent(returnTo)}`
      : gatewayOutput.checkoutUrl;

    const response: CreatePublicStayPaymentSessionResponse = {
      sessionId: sessionRef.id,
      checkoutUrl,
      amountCentavos: phase1.amountCentavos,
      currency: CURRENCY,
    };

    await db.runTransaction(async (tx) => {
      tx.update(sessionRef, {
        status: 'pending',
        paymongoSessionId: gatewayOutput.paymongoSessionId,
        checkoutUrl,
        updatedAt: FieldValue.serverTimestamp(),
      });
      writeIdempotencyCompleted(tx, idemRef, {
        key: idemKey,
        uid: 'guest_stay_token',
        operation: 'createPublicStayPaymentSession',
        requestHash,
        result: response,
      });
      writeAuditLog(tx, propertyId, {
        actorUid: 'guest_stay_token',
        actorRole: 'system',
        action: 'public_stay.payment_session_created',
        targetPath: sessionRef.path,
        metadata: {
          bookingId: phase1.bookingId,
          sessionId: sessionRef.id,
          amountCentavos: phase1.amountCentavos,
        },
      });
    });

    logStructured('info', 'createPublicStayPaymentSession created', {
      propertyId,
      operation: 'createPublicStayPaymentSession',
      actorUid: 'guest_stay_token',
      actorRole: 'system',
      bookingId: phase1.bookingId,
      sessionId: sessionRef.id,
      amountCentavos: phase1.amountCentavos,
      outcome: 'ok',
      durationMs: Date.now() - startedAt,
    });

    return response;
  },
);
