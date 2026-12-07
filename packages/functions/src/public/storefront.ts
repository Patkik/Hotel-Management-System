import crypto from 'node:crypto';
import {
  CancelPublicStaySchema,
  canSellCategoryNight,
  computeDepositCentavos,
  CreatePublicBookingCheckoutSchema,
  CURRENCY,
  DEFAULT_PROPERTY_ID,
  generateConfirmationCode,
  InvalidTransitionError,
  transitionBooking,
  type BookingDoc,
  type BookingStatus,
  type CancelPublicStayResponse,
  type CreatePublicBookingCheckoutResponse,
  type PaymentSessionDoc,
  type PropertyDoc,
  type RoomCategoryDoc,
} from '@hms/domain';
import type { DocumentReference } from 'firebase-admin/firestore';
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { FieldValue, db } from '../firebase';
import { defaultPaymentGateway } from '../payments/paymongoClient';
import { findBookingByStayToken } from '../payments/sessions';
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

/**
 * Staff-Only Room Visualization Firewall:
 * Creates a category-pooled pending_payment booking (`roomId: null`) and a PayMongo checkout session.
 * Never assigns or returns physical room numbers or floor identifiers.
 */
export const createPublicBookingCheckout = onCall(
  async (request): Promise<CreatePublicBookingCheckoutResponse> => {
    const input = parseSchema(CreatePublicBookingCheckoutSchema, request.data);
    const propertyId = input.propertyId ?? DEFAULT_PROPERTY_ID;
    const nights = computeNightsOrThrow(input.checkIn, input.checkOut);

    const propRef = db.collection('properties').doc(propertyId);
    const catRef = propRef.collection('roomCategories').doc(input.categoryId);
    const idemRef = propRef
      .collection('idempotency')
      .doc(`public_booking_${input.idempotencyKey}`);

    const existingIdem = await idemRef.get();
    if (existingIdem.exists) {
      return existingIdem.data()!.result as CreatePublicBookingCheckoutResponse;
    }

    const [prePropSnap, preCatSnap, rules] = await Promise.all([
      propRef.get(),
      catRef.get(),
      loadCategoryRateRules(propertyId, input.categoryId),
    ]);

    if (!prePropSnap.exists) {
      throw new HttpsError('not-found', `Property '${propertyId}' not found`);
    }
    if (!preCatSnap.exists) {
      throw new HttpsError('not-found', `Room category '${input.categoryId}' not found`);
    }

    const preProp = prePropSnap.data() as PropertyDoc;
    const preCat = preCatSnap.data() as RoomCategoryDoc;

    if (input.checkIn < preProp.businessDate) {
      throw new HttpsError('invalid-argument', 'Check-in date cannot be in the past');
    }

    const totalGuests = input.adults + input.children;
    if (totalGuests > preCat.maxGuests) {
      throw new HttpsError(
        'invalid-argument',
        `Guest count (${totalGuests}) exceeds ${preCat.name} limit of ${preCat.maxGuests}`,
      );
    }

    const quote = quoteStayNightsCentavos(preCat.baseRateCentavos, nights, rules);
    const totalCentavos = quote.totalCentavos;
    const checkoutAmountCentavos = computeDepositCentavos(totalCentavos, input.paymentOption);

    const bookingRef = propRef.collection('bookings').doc();
    const sessionRef = propRef.collection('paymentSessions').doc();
    const stayToken = generateStayToken();
    const stayTokenHash = hashStayToken(stayToken);
    const confirmationCode = generateConfirmationCode(crypto.randomBytes(6));

    const appOrigin = process.env.APP_BASE_URL ?? 'http://127.0.0.1:3000';
    const returnTo = `/stay/${stayToken}?propertyId=${encodeURIComponent(propertyId)}`;

    const gatewayOutput = await defaultPaymentGateway.createCheckoutSession({
      propertyId,
      sessionId: sessionRef.id,
      targetType: 'booking',
      targetId: bookingRef.id,
      amountCentavos: checkoutAmountCentavos,
      currency: CURRENCY,
      methodHint: input.methodHint,
      description: `${preCat.name} (${input.checkIn} to ${input.checkOut})`,
      successUrl: `${appOrigin}${returnTo}&payment=success`,
      cancelUrl: `${appOrigin}${returnTo}&payment=cancelled`,
    });

    const checkoutUrl = gatewayOutput.checkoutUrl.startsWith('/dev/paymongo-simulator/')
      ? `${gatewayOutput.checkoutUrl}?propertyId=${encodeURIComponent(propertyId)}&returnTo=${encodeURIComponent(returnTo)}`
      : gatewayOutput.checkoutUrl;

    return db.runTransaction(async (tx) => {
      const refsToRead: DocumentReference[] = [
        idemRef,
        propRef,
        catRef,
        ...nights.map((dateKey) =>
          propRef.collection('availability').doc(`${input.categoryId}_${dateKey}`),
        ),
      ];

      const snaps = await txGetAllSorted(tx, refsToRead);
      const idemSnap = snaps.get(idemRef.path)!;
      if (idemSnap.exists) {
        return idemSnap.data()!.result as CreatePublicBookingCheckoutResponse;
      }

      const propSnap = snaps.get(propRef.path)!;
      const catSnap = snaps.get(catRef.path)!;
      if (!propSnap.exists) {
        throw new HttpsError('not-found', `Property '${propertyId}' not found`);
      }
      if (!catSnap.exists) {
        throw new HttpsError('not-found', `Room category '${input.categoryId}' not found`);
      }

      const property = propSnap.data() as PropertyDoc;
      const category = catSnap.data() as RoomCategoryDoc;

      if (input.checkIn < property.businessDate) {
        throw new HttpsError('invalid-argument', 'Check-in date cannot be in the past');
      }
      if (totalGuests > category.maxGuests) {
        throw new HttpsError(
          'invalid-argument',
          `Guest count (${totalGuests}) exceeds ${category.name} limit of ${category.maxGuests}`,
        );
      }

      for (let i = 0; i < nights.length; i++) {
        const dateKey = nights[i]!;
        const availRef = propRef.collection('availability').doc(`${input.categoryId}_${dateKey}`);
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
              `Category '${category.name}' is sold out on ${dateKey}`,
            );
          }
          tx.update(availRef, { sold: sold + 1 });
        } else {
          const physicalRooms = category.physicalRoomCount;
          const overbookingBuffer = property.overbookingBuffer ?? 0;
          if (!canSellCategoryNight({ sold: 0, activeHolds: 0, physicalRooms, overbookingBuffer })) {
            throw new HttpsError(
              'failed-precondition',
              `Category '${category.name}' has no physical rooms available on ${dateKey}`,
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
      }

      tx.set(bookingRef, {
        id: bookingRef.id,
        confirmationCode,
        propertyId,
        categoryId: input.categoryId,
        roomId: null,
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
        status: 'pending_payment',
        paymentStatus: 'unpaid',
        totalCentavos,
        paidCentavos: 0,
        balanceCentavos: totalCentavos,
        currency: CURRENCY,
        source: 'web_direct',
        stayTokenHash,
        placementPreference: input.placementPreference ?? [],
        createdByUid: 'guest_public_storefront',
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });

      tx.set(sessionRef, {
        id: sessionRef.id,
        propertyId,
        targetType: 'booking',
        targetId: bookingRef.id,
        provider: 'paymongo',
        paymongoSessionId: gatewayOutput.paymongoSessionId,
        methodHint: input.methodHint,
        amountCentavos: checkoutAmountCentavos,
        currency: CURRENCY,
        status: 'pending',
        checkoutUrl,
        idempotencyKey: `public_booking_${input.idempotencyKey}`,
        paidAt: null,
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });

      const response: CreatePublicBookingCheckoutResponse = {
        bookingId: bookingRef.id,
        confirmationCode,
        propertyId,
        categoryId: input.categoryId,
        categoryName: category.name,
        checkIn: input.checkIn,
        checkOut: input.checkOut,
        nights: nights.length,
        status: 'pending_payment',
        paymentStatus: 'unpaid',
        totalCentavos,
        checkoutAmountCentavos,
        balanceCentavos: totalCentavos,
        currency: CURRENCY,
        stayToken,
        sessionId: sessionRef.id,
        checkoutUrl,
      };

      tx.set(idemRef, {
        key: `public_booking_${input.idempotencyKey}`,
        uid: 'guest_public_storefront',
        operation: 'createPublicBookingCheckout',
        result: response,
        createdAt: FieldValue.serverTimestamp(),
      });

      writeAuditLog(tx, propertyId, {
        actorUid: 'guest_public_storefront',
        actorRole: 'system',
        action: 'public_booking.created',
        targetPath: bookingRef.path,
        metadata: {
          bookingId: bookingRef.id,
          categoryId: input.categoryId,
          nights: nights.length,
          totalCentavos,
          checkoutAmountCentavos,
        },
      });

      return response;
    });
  },
);

export const cancelPublicStayByToken = onCall(
  async (request): Promise<CancelPublicStayResponse> => {
    const input = parseSchema(CancelPublicStaySchema, request.data);
    const { booking: preBooking, propertyId } = await findBookingByStayToken(
      input.stayToken,
      input.propertyId,
    );

    const propRef = db.collection('properties').doc(propertyId);
    const bookingRef = propRef.collection('bookings').doc(preBooking.id);
    const idemRef = propRef
      .collection('idempotency')
      .doc(`public_cancel_${input.idempotencyKey}`);

    const nights = computeNightsOrThrow(preBooking.checkIn, preBooking.checkOut);
    const sessionsSnap = await propRef
      .collection('paymentSessions')
      .where('targetId', '==', preBooking.id)
      .get();

    const pendingSessionRefs = sessionsSnap.docs
      .filter((doc) => {
        const s = doc.data() as PaymentSessionDoc;
        return s.targetType === 'booking' && s.status === 'pending';
      })
      .map((doc) => doc.ref);

    return db.runTransaction(async (tx) => {
      const refsToRead: DocumentReference[] = [idemRef, bookingRef, ...pendingSessionRefs];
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
      const idemSnap = snaps.get(idemRef.path)!;
      if (idemSnap.exists) {
        return idemSnap.data()!.result as CancelPublicStayResponse;
      }

      const bookingSnap = snaps.get(bookingRef.path)!;
      if (!bookingSnap.exists) {
        throw new HttpsError('not-found', 'Stay not found');
      }
      const booking = bookingSnap.data() as BookingDoc;

      if (booking.checkIn !== preBooking.checkIn || booking.checkOut !== preBooking.checkOut) {
        throw new HttpsError(
          'aborted',
          'Booking dates changed concurrently; please retry cancellation',
        );
      }

      let nextStatus: BookingStatus;
      try {
        nextStatus = transitionBooking(booking.status, 'cancel');
      } catch (err) {
        if (err instanceof InvalidTransitionError) {
          throw new HttpsError('failed-precondition', err.message);
        }
        throw err;
      }

      for (const dateKey of nights) {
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

      for (const sRef of pendingSessionRefs) {
        const sSnap = snaps.get(sRef.path);
        if (sSnap?.exists && (sSnap.data() as PaymentSessionDoc).status === 'pending') {
          tx.update(sRef, {
            status: 'expired',
            updatedAt: FieldValue.serverTimestamp(),
          });
        }
      }

      tx.update(bookingRef, {
        status: nextStatus,
        updatedAt: FieldValue.serverTimestamp(),
      });

      const refundRequired = booking.paidCentavos > 0;
      const response: CancelPublicStayResponse = {
        bookingId: booking.id,
        confirmationCode: booking.confirmationCode,
        status: nextStatus,
        releasedNights: nights.length,
        refundRequired,
      };

      tx.set(idemRef, {
        key: `public_cancel_${input.idempotencyKey}`,
        uid: 'guest_stay_token',
        operation: 'cancelPublicStayByToken',
        result: response,
        createdAt: FieldValue.serverTimestamp(),
      });

      writeAuditLog(tx, propertyId, {
        actorUid: 'guest_stay_token',
        actorRole: 'system',
        action: 'public_stay.cancelled',
        targetPath: bookingRef.path,
        metadata: {
          bookingId: booking.id,
          releasedNights: nights.length,
          paidCentavos: booking.paidCentavos,
          requiresRefund: refundRequired,
        },
      });

      return response;
    });
  },
);
