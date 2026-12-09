import crypto from 'node:crypto';
import {
  assertCentavos,
  CancelPublicStaySchema,
  canSellCategoryNight,
  computeDepositCentavos,
  CreatePublicBookingCheckoutSchema,
  CURRENCY,
  DEFAULT_PROPERTY_ID,
  evaluateStayRestrictions,
  generateConfirmationCode,
  InvalidTransitionError,
  nightsOf,
  normalizeGuestEmailId,
  parseUtcDateKey,
  resolvePublicBookingAddons,
  sumCentavos,
  transitionBooking,
  type AvailabilityDoc,
  type BookingDoc,
  type BookingStatus,
  type CancelPublicStayResponse,
  type CreatePublicBookingCheckoutResponse,
  type FolioExtraItem,
  type GuestProfileDoc,
  type PaymentSessionDoc,
  type PromoCodeDoc,
  type PropertyDoc,
  type PublicFolioExtraEntry,
  type RatePlanDoc,
  type RoomCategoryDoc,
  type StayRestrictionDoc,
} from '@hms/domain';
import type { DocumentReference } from 'firebase-admin/firestore';
import { onCall, onRequest, HttpsError } from 'firebase-functions/v2/https';
import { ensureDemoPropertySeeded } from '../admin/seed';
import { isEmulatorOnly } from '../auth/rbac';
import { evaluatePromoDocForStay } from '../channels/distribution';
import { FieldValue, Timestamp, db } from '../firebase';
import { enqueueNotificationOutbox } from '../notifications/outbox';
import { logStructured } from '../observability/logger';
import { writeTransactionEntry } from '../payments/ledger';
import { defaultPaymentGateway } from '../payments/paymongoClient';
import { computeFreeCancelDeadlineMs, findBookingByStayToken } from '../payments/sessions';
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
  writeIdempotencyInProgress,
} from '../transactions/slotLock';

function extractSurnameLower(fullName: string): string {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  return (parts[parts.length - 1] ?? fullName).toLowerCase();
}

const shouldEnforceAppCheck =
  process.env.HMS_ENFORCE_APP_CHECK === 'true' && !isEmulatorOnly();

/**
 * Staff-Only Room Visualization Firewall:
 * Public HTTP snapshot returns ONLY safe property metadata, `roomCategories`, `availability`,
 * and active `ratePlans`. Never leaks `rooms`, `floors`, `roomSchedules`, `bookings`, or guest PII.
 */
export const getPublicStorefrontSnapshot = onRequest({ cors: true }, async (req, res) => {
  if (req.method !== 'GET') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  const propertyId =
    typeof req.query.propertyId === 'string' && req.query.propertyId.trim().length > 0
      ? req.query.propertyId.trim()
      : DEFAULT_PROPERTY_ID;
  if (
    propertyId.length > 128 ||
    propertyId.includes('/') ||
    propertyId.includes('\\') ||
    propertyId === '.' ||
    propertyId === '..'
  ) {
    res.status(400).json({ error: 'Invalid propertyId' });
    return;
  }
  const checkIn = typeof req.query.checkIn === 'string' ? req.query.checkIn.trim() : '';
  const checkOut = typeof req.query.checkOut === 'string' ? req.query.checkOut.trim() : '';

  try {
    nightsOf(checkIn, checkOut);
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Invalid checkIn/checkOut range',
    });
    return;
  }

  const propRef = db.collection('properties').doc(propertyId);
  const readSnapshotDocs = () =>
    Promise.all([
      propRef.get(),
      propRef.collection('roomCategories').orderBy('sortOrder').get(),
      propRef
        .collection('availability')
        .where('dateKey', '>=', checkIn)
        .where('dateKey', '<', checkOut)
        .get(),
      propRef.collection('ratePlans').where('active', '==', true).get(),
      propRef
        .collection('stayRestrictions')
        .where('dateKey', '>=', checkIn)
        .where('dateKey', '<=', checkOut)
        .get(),
    ]);

  let [propSnap, catsSnap, availSnap, plansSnap, restrictionsSnap] = await readSnapshotDocs();

  if (!propSnap.exists && isEmulatorOnly() && propertyId === DEFAULT_PROPERTY_ID) {
    await ensureDemoPropertySeeded(propertyId);
    [propSnap, catsSnap, availSnap, plansSnap, restrictionsSnap] = await readSnapshotDocs();
  }

  if (!propSnap.exists) {
    res.status(404).json({ error: `Property '${propertyId}' not found` });
    return;
  }

  const propData = propSnap.data() as PropertyDoc;
  const propertySummary = {
    id: propSnap.id,
    name: propData.name,
    timezone: propData.timezone,
    currency: propData.currency,
    businessDate: propData.businessDate,
    checkInTime: propData.checkInTime,
    checkOutTime: propData.checkOutTime,
    cancellationPolicy: propData.cancellationPolicy ?? {
      freeCancelHoursBeforeCheckIn: 0,
      allowGuestSelfCancelAfterCutoff: true,
    },
  };

  const categories: RoomCategoryDoc[] = catsSnap.docs.map((doc) => {
    const data = doc.data() as RoomCategoryDoc;
    return {
      id: doc.id,
      name: data.name,
      description: data.description,
      maxGuests: data.maxGuests,
      baseRateCentavos: data.baseRateCentavos,
      physicalRoomCount: data.physicalRoomCount,
      amenities: data.amenities ?? [],
      sortOrder: data.sortOrder,
    };
  });

  const availability: AvailabilityDoc[] = availSnap.docs.map((doc) => {
    const data = doc.data() as AvailabilityDoc;
    return {
      categoryId: data.categoryId,
      dateKey: data.dateKey,
      physicalRooms: data.physicalRooms,
      overbookingBuffer: data.overbookingBuffer ?? 0,
      sold: data.sold ?? 0,
      activeHolds: data.activeHolds ?? 0,
      rateCentavos: data.rateCentavos,
    };
  });

  const ratePlans: RatePlanDoc[] = plansSnap.docs
    .map((doc) => {
      const data = doc.data() as RatePlanDoc;
      return {
        id: doc.id,
        propertyId,
        categoryId: data.categoryId,
        name: data.name,
        code: data.code,
        refundable: data.refundable,
        freeCancelHoursBeforeCheckIn: data.freeCancelHoursBeforeCheckIn,
        minAdvanceDays: data.minAdvanceDays,
        minLengthOfStay: data.minLengthOfStay,
        rateAdjustmentBps: data.rateAdjustmentBps,
        active: data.active,
        sortOrder: data.sortOrder,
      };
    })
    .sort((a, b) => a.sortOrder - b.sortOrder);

  const stayRestrictions: StayRestrictionDoc[] = restrictionsSnap.docs.map((doc) => {
    const data = doc.data() as StayRestrictionDoc;
    return {
      id: doc.id,
      propertyId,
      categoryId: data.categoryId,
      dateKey: data.dateKey,
      stopSell: Boolean(data.stopSell),
      closedToArrival: Boolean(data.closedToArrival),
      closedToDeparture: Boolean(data.closedToDeparture),
      minLengthOfStay: data.minLengthOfStay ?? null,
      maxLengthOfStay: data.maxLengthOfStay ?? null,
      minFareCentavos: data.minFareCentavos ?? null,
    };
  });

  res.set('Cache-Control', 'public, max-age=15, s-maxage=20, stale-while-revalidate=30');
  res.status(200).json({
    property: propertySummary,
    categories,
    availability,
    ratePlans,
    stayRestrictions,
  });
});

/**
 * Staff-Only Room Visualization Firewall:
 * Creates a category-pooled pending_payment booking (`roomId: null`) and a PayMongo checkout session.
 * Never assigns or returns physical room numbers or floor identifiers.
 */
export const createPublicBookingCheckout = onCall(
  {
    enforceAppCheck: shouldEnforceAppCheck,
    consumeAppCheckToken: shouldEnforceAppCheck,
  },
  async (request): Promise<CreatePublicBookingCheckoutResponse> => {
    if (shouldEnforceAppCheck && request.app?.alreadyConsumed) {
      throw new HttpsError('failed-precondition', 'App Check token already consumed');
    }
    const input = parseSchema(CreatePublicBookingCheckoutSchema, request.data);
    const propertyId = input.propertyId ?? DEFAULT_PROPERTY_ID;
    const nights = computeNightsOrThrow(input.checkIn, input.checkOut);
    const resolvedAddons = resolvePublicBookingAddons(input.addOns);

    const propRef = db.collection('properties').doc(propertyId);
    const catRef = propRef.collection('roomCategories').doc(input.categoryId);
    const idemKey = `public_booking_${input.idempotencyKey}`;
    const idemRef = propRef.collection('idempotency').doc(idemKey);
    const requestHash = computeRequestHash({
      operation: 'createPublicBookingCheckout',
      propertyId,
      categoryId: input.categoryId,
      ratePlanId: input.ratePlanId ?? null,
      checkIn: input.checkIn,
      checkOut: input.checkOut,
      adults: input.adults,
      children: input.children,
      guestEmail: input.guest.email,
      addOns: resolvedAddons.items.map((item) => ({
        category: item.category,
        quantity: item.quantity,
      })),
      promoCode: input.promoCode?.trim().toUpperCase() ?? null,
      methodHint: input.methodHint,
      paymentOption: input.paymentOption,
    });

    const rules = await loadCategoryRateRules(propertyId, input.categoryId);
    const bookingRef = propRef.collection('bookings').doc();
    const sessionRef = propRef.collection('paymentSessions').doc();
    const stayToken = generateStayToken();
    const stayTokenHash = hashStayToken(stayToken);
    const confirmationCode = generateConfirmationCode(crypto.randomBytes(6));
    const paymentExpiresAt = Timestamp.fromMillis(Date.now() + 20 * 60_000);

    const appOrigin = process.env.APP_BASE_URL ?? 'http://127.0.0.1:3000';
    const returnTo = `/stay/${stayToken}?propertyId=${encodeURIComponent(propertyId)}`;

    const planRef = input.ratePlanId
      ? propRef.collection('ratePlans').doc(input.ratePlanId)
      : null;
    const normalizedPromo = input.promoCode?.trim().toUpperCase() ?? null;
    const promoRef = normalizedPromo ? propRef.collection('promoCodes').doc(normalizedPromo) : null;
    const guestProfileId = normalizeGuestEmailId(input.guest.email);
    const guestRef = propRef.collection('guests').doc(guestProfileId);
    const restrictionDateKeys = [...nights, input.checkOut];
    const restrictionRefs = restrictionDateKeys.map((dk) =>
      propRef.collection('stayRestrictions').doc(`${input.categoryId}_${dk}`),
    );

    const phase1 = await db.runTransaction(async (tx) => {
      const refsToRead: DocumentReference[] = [
        idemRef,
        propRef,
        auditDayRef(propRef, input.checkIn),
        catRef,
        guestRef,
        ...(planRef ? [planRef] : []),
        ...(promoRef ? [promoRef] : []),
        ...restrictionRefs,
        ...nights.map((dateKey) =>
          propRef.collection('availability').doc(`${input.categoryId}_${dateKey}`),
        ),
      ];

      const snaps = await txGetAllSorted(tx, refsToRead);
      const cached = checkIdempotencySnap<CreatePublicBookingCheckoutResponse>(
        snaps.get(idemRef.path)!,
        requestHash,
      );
      if (cached) {
        return { kind: 'cached' as const, response: cached };
      }

      await assertBusinessDayNotLocked(tx, propRef, input.checkIn, snaps);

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
      const totalGuests = input.adults + input.children;
      if (totalGuests > category.maxGuests) {
        throw new HttpsError(
          'invalid-argument',
          `Guest count (${totalGuests}) exceeds ${category.name} limit of ${category.maxGuests}`,
        );
      }

      let selectedRatePlan: RatePlanDoc | null = null;
      if (planRef) {
        const planSnap = snaps.get(planRef.path)!;
        if (!planSnap.exists) {
          throw new HttpsError('not-found', `Rate plan '${input.ratePlanId}' not found`);
        }
        selectedRatePlan = planSnap.data() as RatePlanDoc;
        if (!selectedRatePlan.active) {
          throw new HttpsError('failed-precondition', 'Selected rate plan is inactive');
        }
        if (selectedRatePlan.categoryId !== input.categoryId) {
          throw new HttpsError(
            'invalid-argument',
            'Selected rate plan does not match the chosen room category',
          );
        }
        if (nights.length < selectedRatePlan.minLengthOfStay) {
          throw new HttpsError(
            'failed-precondition',
            `Rate plan '${selectedRatePlan.name}' requires a minimum stay of ${selectedRatePlan.minLengthOfStay} nights`,
          );
        }
        const advanceDays = Math.round(
          (parseUtcDateKey(input.checkIn) - parseUtcDateKey(property.businessDate)) / 86_400_000,
        );
        if (advanceDays < selectedRatePlan.minAdvanceDays) {
          throw new HttpsError(
            'failed-precondition',
            `Rate plan '${selectedRatePlan.name}' requires booking at least ${selectedRatePlan.minAdvanceDays} days in advance`,
          );
        }
      }

      const quote = quoteStayNightsCentavos(category.baseRateCentavos, nights, rules);
      const effectiveNightlyRates = selectedRatePlan
        ? quote.nightlyRates.map((rate) =>
            assertCentavos(Math.round((rate * selectedRatePlan!.rateAdjustmentBps) / 10000)),
          )
        : quote.nightlyRates;
      const rawRoomSubtotalCentavos = sumCentavos(effectiveNightlyRates);
      const avgNightlyCentavos = Math.round(rawRoomSubtotalCentavos / nights.length);

      const loadedRestrictions: StayRestrictionDoc[] = [];
      for (const rRef of restrictionRefs) {
        const rSnap = snaps.get(rRef.path);
        if (rSnap?.exists) {
          loadedRestrictions.push(rSnap.data() as StayRestrictionDoc);
        }
      }
      if (loadedRestrictions.length > 0) {
        const evalRes = evaluateStayRestrictions({
          categoryId: input.categoryId,
          checkIn: input.checkIn,
          checkOut: input.checkOut,
          nightlyRateCentavos: avgNightlyCentavos,
          restrictions: loadedRestrictions,
        });
        if (!evalRes.allowed) {
          throw new HttpsError(
            'failed-precondition',
            `Stay restricted: ${evalRes.reasons.join('; ')}`,
          );
        }
      }

      let appliedPromoCode: string | null = null;
      let promoDiscountCentavos = 0;
      if (promoRef) {
        const pSnap = snaps.get(promoRef.path)!;
        if (!pSnap.exists) {
          throw new HttpsError('failed-precondition', `Promo code '${normalizedPromo}' not found`);
        }
        const promoDoc = pSnap.data() as PromoCodeDoc;
        const promoEval = evaluatePromoDocForStay(promoDoc, {
          categoryId: input.categoryId,
          checkIn: input.checkIn,
          nightsCount: nights.length,
          subtotalCentavos: rawRoomSubtotalCentavos,
        });
        if (!promoEval.valid) {
          throw new HttpsError(
            'failed-precondition',
            promoEval.reason ?? `Promo code '${normalizedPromo}' is not valid for this stay`,
          );
        }
        appliedPromoCode = promoDoc.code;
        promoDiscountCentavos = assertCentavos(promoEval.discountCentavos);
        tx.update(promoRef, {
          usedCount: FieldValue.increment(1),
          updatedAt: FieldValue.serverTimestamp(),
        });
      }

      const roomSubtotalCentavos = assertCentavos(
        Math.max(0, rawRoomSubtotalCentavos - promoDiscountCentavos),
      );
      const extrasTotalCentavos = assertCentavos(resolvedAddons.extrasTotalCentavos);
      if (!Number.isSafeInteger(roomSubtotalCentavos + extrasTotalCentavos)) {
        throw new HttpsError(
          'failed-precondition',
          'Booking total exceeds safe integer centavo limit',
        );
      }
      const totalCentavos = assertCentavos(roomSubtotalCentavos + extrasTotalCentavos);
      const checkoutAmountCentavos = computeDepositCentavos(totalCentavos, input.paymentOption);

      const nowMs = Date.now();
      const folioExtras: FolioExtraItem[] = resolvedAddons.items.map((item) => ({
        id: propRef.collection('transactions').doc().id,
        category: item.category,
        label: item.label,
        unitPriceCentavos: item.unitPriceCentavos,
        quantity: item.quantity,
        totalCentavos: item.totalCentavos,
        businessDate: property.businessDate,
        status: 'active',
        addedByUid: 'guest_public_storefront',
        createdAtMs: nowMs,
        updatedAtMs: nowMs,
      }));
      const publicFolioExtras: PublicFolioExtraEntry[] = folioExtras.map((extra) => ({
        id: extra.id,
        category: extra.category,
        label: extra.label,
        unitPriceCentavos: extra.unitPriceCentavos,
        quantity: extra.quantity,
        totalCentavos: extra.totalCentavos,
      }));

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
        paymentExpiresAt,
        ratePlanId: input.ratePlanId ?? null,
        placementPreference: input.placementPreference ?? [],
        folioExtras,
        extrasTotalCentavos,
        guestProfileId,
        promoCode: appliedPromoCode,
        promoDiscountCentavos,
        createdByUid: 'guest_public_storefront',
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });

      const existingGuest = snaps.get(guestRef.path)?.exists
        ? (snaps.get(guestRef.path)!.data() as GuestProfileDoc)
        : null;
      tx.set(
        guestRef,
        {
          id: guestProfileId,
          propertyId,
          fullName: input.guest.fullName,
          email: input.guest.email.toLowerCase(),
          phone: input.guest.phone,
          nationality: existingGuest?.nationality ?? 'PH',
          vipTier: existingGuest?.vipTier ?? 'standard',
          blacklisted: existingGuest?.blacklisted ?? false,
          blacklistReason: existingGuest?.blacklistReason ?? null,
          preferences: existingGuest?.preferences ?? [],
          notes: existingGuest?.notes ?? '',
          stayCount: (existingGuest?.stayCount ?? 0) + 1,
          lifetimeSpendCentavos: assertCentavos(
            (existingGuest?.lifetimeSpendCentavos ?? 0) + totalCentavos,
          ),
          lastStayDate: input.checkIn,
          createdAt: existingGuest?.createdAt ?? FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true },
      );

      tx.set(sessionRef, {
        id: sessionRef.id,
        propertyId,
        targetType: 'booking',
        targetId: bookingRef.id,
        provider: 'paymongo',
        paymongoSessionId: '',
        methodHint: input.methodHint,
        amountCentavos: checkoutAmountCentavos,
        currency: CURRENCY,
        status: 'creating',
        checkoutUrl: '',
        idempotencyKey: idemKey,
        paidAt: null,
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });

      writeIdempotencyInProgress(tx, idemRef, {
        key: idemKey,
        uid: 'guest_public_storefront',
        operation: 'createPublicBookingCheckout',
        requestHash,
      });

      writeTransactionEntry(tx, propertyId, {
        bookingId: bookingRef.id,
        paymentSessionId: sessionRef.id,
        type: 'stay_charge',
        direction: 'debit',
        amountCentavos: roomSubtotalCentavos,
        providerRef: null,
        reason: `Storefront booking charge (${input.checkIn} to ${input.checkOut})`,
        actorUid: 'guest_public_storefront',
        businessDate: property.businessDate,
      });

      for (const extra of folioExtras) {
        writeTransactionEntry(tx, propertyId, {
          id: extra.id,
          bookingId: bookingRef.id,
          paymentSessionId: sessionRef.id,
          type: 'folio_extra',
          direction: 'debit',
          amountCentavos: extra.totalCentavos,
          providerRef: null,
          reason: `${extra.label} (x${extra.quantity})`,
          actorUid: 'guest_public_storefront',
          businessDate: property.businessDate,
        });
      }

      enqueueNotificationOutbox(tx, propertyId, {
        eventType: 'booking_confirmed',
        recipientType: 'guest',
        bookingId: bookingRef.id,
        sessionId: sessionRef.id,
        confirmationCode,
        deliveryPayload: {
          stayPortalPath: returnTo,
        },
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
          roomSubtotalCentavos,
          extrasTotalCentavos,
          totalCentavos,
          checkoutAmountCentavos,
        },
      });

      return {
        kind: 'reserved' as const,
        categoryName: category.name,
        roomSubtotalCentavos,
        extrasTotalCentavos,
        folioExtras: publicFolioExtras,
        promoCode: appliedPromoCode,
        promoDiscountCentavos,
        totalCentavos,
        checkoutAmountCentavos,
      };
    });

    if (phase1.kind === 'cached') {
      return phase1.response;
    }

    let gatewayOutput: { paymongoSessionId: string; checkoutUrl: string };
    try {
      gatewayOutput = await defaultPaymentGateway.createCheckoutSession({
        propertyId,
        sessionId: sessionRef.id,
        targetType: 'booking',
        targetId: bookingRef.id,
        amountCentavos: phase1.checkoutAmountCentavos,
        currency: CURRENCY,
        methodHint: input.methodHint,
        description: `${phase1.categoryName} (${input.checkIn} to ${input.checkOut})`,
        successUrl: `${appOrigin}${returnTo}&payment=success`,
        cancelUrl: `${appOrigin}${returnTo}&payment=cancelled`,
      });
    } catch (err) {
      await db.runTransaction(async (tx) => {
        const refsToRead: DocumentReference[] = [
          bookingRef,
          sessionRef,
          idemRef,
          ...nights.map((dateKey) =>
            propRef.collection('availability').doc(`${input.categoryId}_${dateKey}`),
          ),
        ];
        const snaps = await txGetAllSorted(tx, refsToRead);
        const bkSnap = snaps.get(bookingRef.path);
        if (bkSnap?.exists && bkSnap.data()?.status === 'pending_payment') {
          for (const dateKey of nights) {
            const availRef = propRef.collection('availability').doc(`${input.categoryId}_${dateKey}`);
            const availSnap = snaps.get(availRef.path);
            if (availSnap?.exists) {
              const sold = Number(availSnap.data()?.sold ?? 0);
              tx.update(availRef, { sold: Math.max(0, sold - 1) });
            }
          }
          tx.update(bookingRef, {
            status: 'cancelled',
            updatedAt: FieldValue.serverTimestamp(),
          });
        }
        if (snaps.get(sessionRef.path)?.exists) {
          tx.update(sessionRef, {
            status: 'failed',
            updatedAt: FieldValue.serverTimestamp(),
          });
        }
        if (snaps.get(idemRef.path)?.exists) {
          tx.delete(idemRef);
        }
      });
      logStructured('error', 'Public checkout gateway failed; inventory released', {
        propertyId,
        operation: 'createPublicBookingCheckout',
        bookingId: bookingRef.id,
        sessionId: sessionRef.id,
        outcome: 'error',
        errorCode: err instanceof Error ? err.name : 'GATEWAY_ERROR',
      });
      throw new HttpsError(
        'unavailable',
        'Payment gateway unavailable; reservation was released',
      );
    }

    const checkoutUrl = gatewayOutput.checkoutUrl.startsWith('/dev/paymongo-simulator/')
      ? `${gatewayOutput.checkoutUrl}?propertyId=${encodeURIComponent(propertyId)}&returnTo=${encodeURIComponent(returnTo)}`
      : gatewayOutput.checkoutUrl;

    const response: CreatePublicBookingCheckoutResponse = {
      bookingId: bookingRef.id,
      confirmationCode,
      propertyId,
      categoryId: input.categoryId,
      categoryName: phase1.categoryName,
      checkIn: input.checkIn,
      checkOut: input.checkOut,
      nights: nights.length,
      status: 'pending_payment',
      paymentStatus: 'unpaid',
      roomSubtotalCentavos: phase1.roomSubtotalCentavos,
      extrasTotalCentavos: phase1.extrasTotalCentavos,
      folioExtras: phase1.folioExtras,
      promoCode: phase1.promoCode,
      promoDiscountCentavos: phase1.promoDiscountCentavos,
      totalCentavos: phase1.totalCentavos,
      checkoutAmountCentavos: phase1.checkoutAmountCentavos,
      balanceCentavos: phase1.totalCentavos,
      currency: CURRENCY,
      stayToken,
      sessionId: sessionRef.id,
      checkoutUrl,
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
        uid: 'guest_public_storefront',
        operation: 'createPublicBookingCheckout',
        requestHash,
        result: response,
      });
    });

    return response;
  },
);

export const cancelPublicStayByToken = onCall(
  {
    enforceAppCheck: shouldEnforceAppCheck,
    consumeAppCheckToken: shouldEnforceAppCheck,
  },
  async (request): Promise<CancelPublicStayResponse> => {
    if (shouldEnforceAppCheck && request.app?.alreadyConsumed) {
      throw new HttpsError('failed-precondition', 'App Check token already consumed');
    }
    const input = parseSchema(CancelPublicStaySchema, request.data);
    const { booking: preBooking, propertyId } = await findBookingByStayToken(
      input.stayToken,
      input.propertyId,
    );

    const propRef = db.collection('properties').doc(propertyId);
    const bookingRef = propRef.collection('bookings').doc(preBooking.id);
    const idemKey = `public_cancel_${input.idempotencyKey}`;
    const idemRef = propRef.collection('idempotency').doc(idemKey);
    const requestHash = computeRequestHash({
      operation: 'cancelPublicStayByToken',
      propertyId,
      bookingId: preBooking.id,
    });

    const nights = computeNightsOrThrow(preBooking.checkIn, preBooking.checkOut);
    const sessionsSnap = await propRef
      .collection('paymentSessions')
      .where('targetId', '==', preBooking.id)
      .get();

    const pendingSessionRefs = sessionsSnap.docs
      .filter((doc) => {
        const s = doc.data() as PaymentSessionDoc;
        return s.targetType === 'booking' && (s.status === 'pending' || s.status === 'creating');
      })
      .map((doc) => doc.ref);

    const ratePlanRef = preBooking.ratePlanId
      ? propRef.collection('ratePlans').doc(preBooking.ratePlanId)
      : null;

    return db.runTransaction(async (tx) => {
      const refsToRead: DocumentReference[] = [
        idemRef,
        propRef,
        bookingRef,
        ...(ratePlanRef ? [ratePlanRef] : []),
        ...pendingSessionRefs,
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
      const cached = checkIdempotencySnap<CancelPublicStayResponse>(
        snaps.get(idemRef.path)!,
        requestHash,
      );
      if (cached) {
        return cached;
      }

      const propSnap = snaps.get(propRef.path)!;
      const property = propSnap.exists ? (propSnap.data() as PropertyDoc) : null;
      const bookingSnap = snaps.get(bookingRef.path)!;
      if (!bookingSnap.exists) {
        throw new HttpsError('not-found', 'Stay not found');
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
          'Booking dates or room changed concurrently; please retry cancellation',
        );
      }

      const planSnap =
        booking.ratePlanId
          ? snaps.get(propRef.collection('ratePlans').doc(booking.ratePlanId).path)
          : undefined;
      const ratePlan = planSnap?.exists ? (planSnap.data() as RatePlanDoc) : null;
      if (ratePlan && !ratePlan.refundable) {
        throw new HttpsError(
          'failed-precondition',
          `Rate plan '${ratePlan.name}' is non-refundable and cannot be cancelled online`,
        );
      }

      const policy = property?.cancellationPolicy ?? {
        freeCancelHoursBeforeCheckIn: 0,
        allowGuestSelfCancelAfterCutoff: true,
      };
      const effectiveCutoffHours = ratePlan
        ? Math.max(ratePlan.freeCancelHoursBeforeCheckIn, policy.freeCancelHoursBeforeCheckIn)
        : policy.freeCancelHoursBeforeCheckIn;
      if (!policy.allowGuestSelfCancelAfterCutoff && effectiveCutoffHours > 0) {
        const deadlineMs = computeFreeCancelDeadlineMs(
          booking.checkIn,
          property?.checkInTime ?? '14:00',
          effectiveCutoffHours,
        );
        if (Date.now() > deadlineMs) {
          throw new HttpsError(
            'failed-precondition',
            'Free cancellation deadline has passed; please contact the hotel front desk',
          );
        }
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
        const sStatus = sSnap?.exists ? (sSnap.data() as PaymentSessionDoc).status : null;
        if (sStatus === 'pending' || sStatus === 'creating') {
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

      writeIdempotencyCompleted(tx, idemRef, {
        key: idemKey,
        uid: 'guest_stay_token',
        operation: 'cancelPublicStayByToken',
        requestHash,
        result: response,
      });

      enqueueNotificationOutbox(tx, propertyId, {
        eventType: 'booking_cancelled',
        recipientType: 'guest',
        bookingId: booking.id,
        confirmationCode: booking.confirmationCode,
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
