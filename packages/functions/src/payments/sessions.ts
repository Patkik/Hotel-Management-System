import {
  assertCentavos,
  CreatePaymentSessionSchema,
  CreatePublicStayPaymentSessionSchema,
  CURRENCY,
  GetPublicStaySchema,
  type BookingDoc,
  type CreatePaymentSessionResponse,
  type CreatePublicStayPaymentSessionResponse,
  type GetPublicStayResponse,
  type HoldDoc,
  type PaymentSessionDoc,
  type PropertyDoc,
  type PublicStayPaymentEntry,
  type RoomCategoryDoc,
} from '@hms/domain';
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { requireStaff } from '../auth/rbac';
import { FieldValue, db } from '../firebase';
import { hashStayToken, parseSchema, writeAuditLog } from '../transactions/slotLock';
import { defaultPaymentGateway } from './paymongoClient';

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
    const input = parseSchema(CreatePaymentSessionSchema, request.data);
    const staff = requireStaff(request, ['front_desk', 'admin', 'owner'], input.propertyId);

    const propRef = db.collection('properties').doc(input.propertyId);
    const idemRef = propRef.collection('idempotency').doc(input.idempotencyKey);
    const existingIdem = await idemRef.get();
    if (existingIdem.exists) {
      return existingIdem.data()!.result as CreatePaymentSessionResponse;
    }

    let amountCentavos: number;
    let description: string;

    if (input.targetType === 'hold') {
      const holdSnap = await propRef.collection('holds').doc(input.targetId).get();
      if (!holdSnap.exists) {
        throw new HttpsError('not-found', 'Hold not found');
      }
      const hold = holdSnap.data() as HoldDoc;
      if (hold.status !== 'active') {
        throw new HttpsError('failed-precondition', `Cannot pay for hold with status '${hold.status}'`);
      }
      amountCentavos = assertCentavos(input.amountCentavos ?? hold.amountCentavos);
      description = `Hold deposit (${hold.checkIn} to ${hold.checkOut})`;
    } else {
      const bookingSnap = await propRef.collection('bookings').doc(input.targetId).get();
      if (!bookingSnap.exists) {
        throw new HttpsError('not-found', 'Booking not found');
      }
      const booking = bookingSnap.data() as BookingDoc;
      if (booking.status === 'cancelled' || booking.status === 'no_show') {
        throw new HttpsError(
          'failed-precondition',
          `Cannot collect payment for booking with status '${booking.status}'`,
        );
      }
      const defaultAmount = booking.balanceCentavos > 0 ? booking.balanceCentavos : booking.totalCentavos;
      amountCentavos = assertCentavos(input.amountCentavos ?? defaultAmount);
      description = `Booking ${booking.confirmationCode} (${booking.checkIn} to ${booking.checkOut})`;
    }

    if (amountCentavos <= 0) {
      throw new HttpsError('failed-precondition', 'Payment amount must be greater than zero');
    }

    const sessionRef = propRef.collection('paymentSessions').doc();
    const gatewayOutput = await defaultPaymentGateway.createCheckoutSession({
      propertyId: input.propertyId,
      sessionId: sessionRef.id,
      targetType: input.targetType,
      targetId: input.targetId,
      amountCentavos,
      currency: CURRENCY,
      methodHint: input.methodHint,
      description,
    });

    const response: CreatePaymentSessionResponse = {
      sessionId: sessionRef.id,
      paymongoSessionId: gatewayOutput.paymongoSessionId,
      checkoutUrl: gatewayOutput.checkoutUrl,
      amountCentavos,
      currency: CURRENCY,
      status: 'pending',
    };

    await db.runTransaction(async (tx) => {
      const idemSnap = await tx.get(idemRef);
      if (idemSnap.exists) {
        return;
      }
      const sessionDoc: Omit<PaymentSessionDoc, 'paidAt' | 'createdAt' | 'updatedAt'> & {
        paidAt: null;
        createdAt: unknown;
        updatedAt: unknown;
      } = {
        id: sessionRef.id,
        propertyId: input.propertyId,
        targetType: input.targetType,
        targetId: input.targetId,
        provider: 'paymongo',
        paymongoSessionId: gatewayOutput.paymongoSessionId,
        methodHint: input.methodHint,
        amountCentavos,
        currency: CURRENCY,
        status: 'pending',
        checkoutUrl: gatewayOutput.checkoutUrl,
        idempotencyKey: input.idempotencyKey,
        paidAt: null,
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      };
      tx.set(sessionRef, sessionDoc);
      tx.set(idemRef, {
        key: input.idempotencyKey,
        uid: staff.uid,
        operation: 'createPaymentSession',
        result: response,
        createdAt: FieldValue.serverTimestamp(),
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
          amountCentavos,
        },
      });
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
  const [propSnap, catSnap, sessionsSnap] = await Promise.all([
    propRef.get(),
    propRef.collection('roomCategories').doc(booking.categoryId).get(),
    propRef.collection('paymentSessions').where('targetId', '==', booking.id).get(),
  ]);

  const propData = propSnap.exists ? (propSnap.data() as PropertyDoc) : null;
  const propertyName = propData?.name ?? 'Hotel Property';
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
      paidAtMs: timestampLikeToMs(session.paidAt),
      createdAtMs: timestampLikeToMs(session.createdAt),
    }))
    .sort((a, b) => (b.createdAtMs ?? 0) - (a.createdAtMs ?? 0));

  return {
    bookingId: booking.id,
    confirmationCode: booking.confirmationCode,
    propertyId,
    propertyName,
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
    canCancel: booking.status === 'pending_payment' || booking.status === 'confirmed',
    payments,
  };
});

export const createPublicStayPaymentSession = onCall(
  async (request): Promise<CreatePublicStayPaymentSessionResponse> => {
    const input = parseSchema(CreatePublicStayPaymentSessionSchema, request.data);
    const { booking, propertyId } = await findBookingByStayToken(input.stayToken, input.propertyId);

    if (booking.status === 'cancelled' || booking.status === 'no_show' || booking.status === 'checked_out') {
      throw new HttpsError(
        'failed-precondition',
        `Cannot pay for stay with status '${booking.status}'`,
      );
    }

    if (booking.balanceCentavos <= 0) {
      throw new HttpsError('failed-precondition', 'Stay balance is already paid in full');
    }

    const propRef = db.collection('properties').doc(propertyId);
    const idemRef = propRef.collection('idempotency').doc(`public_${input.idempotencyKey}`);
    const existingIdem = await idemRef.get();
    if (existingIdem.exists) {
      return existingIdem.data()!.result as CreatePublicStayPaymentSessionResponse;
    }

    const amountCentavos = assertCentavos(booking.balanceCentavos);
    const sessionRef = propRef.collection('paymentSessions').doc();
    const appOrigin = process.env.APP_BASE_URL ?? 'http://127.0.0.1:3000';
    const returnTo = `/stay/${input.stayToken}?propertyId=${encodeURIComponent(propertyId)}`;
    const gatewayOutput = await defaultPaymentGateway.createCheckoutSession({
      propertyId,
      sessionId: sessionRef.id,
      targetType: 'booking',
      targetId: booking.id,
      amountCentavos,
      currency: CURRENCY,
      methodHint: input.methodHint,
      description: `Stay balance ${booking.confirmationCode}`,
      successUrl: `${appOrigin}${returnTo}&payment=success`,
      cancelUrl: `${appOrigin}${returnTo}&payment=cancelled`,
    });

    const checkoutUrl = gatewayOutput.checkoutUrl.startsWith('/dev/paymongo-simulator/')
      ? `${gatewayOutput.checkoutUrl}?propertyId=${encodeURIComponent(propertyId)}&returnTo=${encodeURIComponent(returnTo)}`
      : gatewayOutput.checkoutUrl;

    const response: CreatePublicStayPaymentSessionResponse = {
      sessionId: sessionRef.id,
      checkoutUrl,
      amountCentavos,
      currency: CURRENCY,
    };

    await db.runTransaction(async (tx) => {
      const idemSnap = await tx.get(idemRef);
      if (idemSnap.exists) {
        return;
      }
      tx.set(sessionRef, {
        id: sessionRef.id,
        propertyId,
        targetType: 'booking',
        targetId: booking.id,
        provider: 'paymongo',
        paymongoSessionId: gatewayOutput.paymongoSessionId,
        methodHint: input.methodHint,
        amountCentavos,
        currency: CURRENCY,
        status: 'pending',
        checkoutUrl,
        idempotencyKey: input.idempotencyKey,
        paidAt: null,
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });
      tx.set(idemRef, {
        key: `public_${input.idempotencyKey}`,
        uid: 'guest_stay_token',
        operation: 'createPublicStayPaymentSession',
        result: response,
        createdAt: FieldValue.serverTimestamp(),
      });
      writeAuditLog(tx, propertyId, {
        actorUid: 'guest_stay_token',
        actorRole: 'system',
        action: 'public_stay.payment_session_created',
        targetPath: sessionRef.path,
        metadata: {
          bookingId: booking.id,
          sessionId: sessionRef.id,
          amountCentavos,
        },
      });
    });

    return response;
  },
);
