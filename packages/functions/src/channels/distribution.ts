import crypto from 'node:crypto';
import {
  assertCentavos,
  buildCategoryIcalFeed,
  canSellCategoryNight,
  CURRENCY,
  DEFAULT_PROPERTY_ID,
  generateConfirmationCode,
  IngestOtaReservationSchema,
  normalizeGuestEmailId,
  UpsertChannelConnectionSchema,
  UpsertPromoCodeSchema,
  ValidatePublicPromoCodeSchema,
  type AvailabilityDoc,
  type BookingDoc,
  type BookingSource,
  type ChannelConnectionDoc,
  type GuestProfileDoc,
  type HoldDoc,
  type IngestOtaReservationResponse,
  type OtaChannel,
  type PromoCodeDoc,
  type PropertyDoc,
  type RoomCategoryDoc,
  type RoomDoc,
  type UpsertChannelConnectionResponse,
  type UpsertPromoCodeResponse,
  type ValidatePublicPromoCodeResponse,
} from '@hms/domain';
import { applyPromoCodeCentavos } from '@hms/revenue';
import type { DocumentReference } from 'firebase-admin/firestore';
import { HttpsError, onCall, onRequest } from 'firebase-functions/v2/https';
import { requireStaff } from '../auth/rbac';
import { FieldValue, db } from '../firebase';
import { writeTransactionEntry } from '../payments/ledger';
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

function otaChannelToSource(channel: OtaChannel): BookingSource {
  switch (channel) {
    case 'booking_com':
      return 'ota_booking_com';
    case 'agoda':
      return 'ota_agoda';
    case 'airbnb':
      return 'ota_airbnb';
    case 'expedia':
      return 'ota_expedia';
  }
}

export const upsertChannelConnection = onCall(
  async (request): Promise<UpsertChannelConnectionResponse> => {
    const input = parseSchema(UpsertChannelConnectionSchema, request.data);
    const staff = requireStaff(request, ['admin', 'owner'], input.propertyId);

    const propRef = db.collection('properties').doc(input.propertyId);
    const connRef = propRef.collection('channelConnections').doc(input.channel);

    return db.runTransaction(async (tx) => {
      const snaps = await txGetAllSorted(tx, [propRef, connRef]);
      if (!snaps.get(propRef.path)?.exists) {
        throw new HttpsError('not-found', `Property '${input.propertyId}' not found`);
      }

      const connection: ChannelConnectionDoc = {
        id: input.channel,
        propertyId: input.propertyId,
        channel: input.channel,
        displayName: input.displayName,
        commissionBps: input.commissionBps,
        enabled: input.enabled,
        externalPropertyCode: input.externalPropertyCode ?? null,
        icalImportUrl: input.icalImportUrl ?? null,
        lastSyncedAt: null,
        updatedByUid: staff.uid,
        updatedAt: null,
      };

      tx.set(
        connRef,
        {
          ...connection,
          lastSyncedAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true },
      );
      writeAuditLog(tx, input.propertyId, {
        actorUid: staff.uid,
        actorRole: staff.role,
        action: 'channel.connection_upserted',
        targetPath: connRef.path,
        metadata: {
          channel: input.channel,
          commissionBps: input.commissionBps,
          enabled: input.enabled,
        },
      });

      return {
        connection: { ...connection, lastSyncedAt: null, updatedAt: null },
      };
    });
  },
);

export const ingestOtaReservation = onCall(
  async (request): Promise<IngestOtaReservationResponse> => {
    const input = parseSchema(IngestOtaReservationSchema, request.data);
    const staff = requireStaff(request, ['front_desk', 'admin', 'owner'], input.propertyId);
    const nights = computeNightsOrThrow(input.checkIn, input.checkOut);
    const rules = await loadCategoryRateRules(input.propertyId, input.categoryId);

    const propRef = db.collection('properties').doc(input.propertyId);
    const catRef = propRef.collection('roomCategories').doc(input.categoryId);
    const connRef = propRef.collection('channelConnections').doc(input.channel);
    const bookingRef = propRef.collection('bookings').doc();
    const roomRef = input.roomId ? propRef.collection('rooms').doc(input.roomId) : null;
    const guestId = normalizeGuestEmailId(input.guest.email);
    const guestRef = propRef.collection('guests').doc(guestId);
    const idemKey = `ota_ingest_${input.idempotencyKey}`;
    const idemRef = propRef.collection('idempotency').doc(idemKey);
    const requestHash = computeRequestHash({
      operation: 'ingestOtaReservation',
      propertyId: input.propertyId,
      channel: input.channel,
      externalRef: input.externalRef,
      categoryId: input.categoryId,
      checkIn: input.checkIn,
      checkOut: input.checkOut,
    });

    const prePropSnap = await propRef.get();
    if (!prePropSnap.exists) {
      throw new HttpsError('not-found', `Property '${input.propertyId}' not found`);
    }
    const preBusinessDate = (prePropSnap.data() as PropertyDoc).businessDate;

    return db.runTransaction(async (tx) => {
      const availRefs = nights.map((d) =>
        propRef.collection('availability').doc(`${input.categoryId}_${d}`),
      );
      const schedRefs = input.roomId
        ? nights.map((d) => propRef.collection('roomSchedules').doc(`${input.roomId}_${d}`))
        : [];
      const refs: DocumentReference[] = [
        idemRef,
        propRef,
        catRef,
        connRef,
        guestRef,
        auditDayRef(propRef, preBusinessDate),
        ...availRefs,
        ...schedRefs,
      ];
      if (roomRef) refs.push(roomRef);

      const snaps = await txGetAllSorted(tx, refs);
      const cached = checkIdempotencySnap<IngestOtaReservationResponse>(
        snaps.get(idemRef.path)!,
        requestHash,
      );
      if (cached) return cached;

      const property = snaps.get(propRef.path)!.data() as PropertyDoc;
      await assertBusinessDayNotLocked(tx, propRef, property.businessDate, snaps);

      const catSnap = snaps.get(catRef.path)!;
      if (!catSnap.exists) {
        throw new HttpsError('not-found', `Room category '${input.categoryId}' not found`);
      }
      const category = catSnap.data() as RoomCategoryDoc;

      const connSnap = snaps.get(connRef.path)!;
      const conn = connSnap.exists ? (connSnap.data() as ChannelConnectionDoc) : null;
      const commissionBps = conn?.commissionBps ?? 1500;

      if (roomRef) {
        const rSnap = snaps.get(roomRef.path)!;
        if (!rSnap.exists) {
          throw new HttpsError('not-found', `Room '${input.roomId}' not found`);
        }
        const room = rSnap.data() as RoomDoc;
        if (room.categoryId !== input.categoryId) {
          throw new HttpsError('failed-precondition', 'Room does not match target category');
        }
        if (room.housekeepingStatus === 'out_of_order') {
          throw new HttpsError('failed-precondition', `Room ${room.roomNumber} is out_of_order`);
        }
        for (const sRef of schedRefs) {
          if (snaps.get(sRef.path)?.exists) {
            throw new HttpsError('failed-precondition', `Room ${room.roomNumber} is already booked`);
          }
        }
      }

      const fallbackQuote = quoteStayNightsCentavos(category.baseRateCentavos, nights, rules);
      let computedTotal = 0;

      for (const [idx, dateKey] of nights.entries()) {
        const aRef = availRefs[idx]!;
        const aSnap = snaps.get(aRef.path)!;
        const avail: AvailabilityDoc = aSnap.exists
          ? (aSnap.data() as AvailabilityDoc)
          : {
              categoryId: input.categoryId,
              dateKey,
              physicalRooms: category.physicalRoomCount,
              overbookingBuffer: property.overbookingBuffer ?? 0,
              sold: 0,
              activeHolds: 0,
              rateCentavos: fallbackQuote.nightlyRates[idx] ?? category.baseRateCentavos,
            };
        if (!canSellCategoryNight(avail)) {
          throw new HttpsError('failed-precondition', `No availability on ${dateKey} for OTA ingest`);
        }
        computedTotal = assertCentavos(computedTotal + avail.rateCentavos);
      }

      const grossTotalCentavos = assertCentavos(input.grossTotalCentavos ?? computedTotal);
      const commissionCentavos = assertCentavos(
        Math.round((grossTotalCentavos * commissionBps) / 10_000),
      );
      const netRevenueCentavos = assertCentavos(grossTotalCentavos - commissionCentavos);

      for (const [idx, dateKey] of nights.entries()) {
        const aRef = availRefs[idx]!;
        const aSnap = snaps.get(aRef.path)!;
        if (aSnap.exists) {
          tx.update(aRef, { sold: FieldValue.increment(1) });
        } else {
          tx.set(aRef, {
            categoryId: input.categoryId,
            dateKey,
            physicalRooms: category.physicalRoomCount,
            overbookingBuffer: property.overbookingBuffer ?? 0,
            sold: 1,
            activeHolds: 0,
            rateCentavos: fallbackQuote.nightlyRates[idx] ?? category.baseRateCentavos,
          });
        }
      }

      if (input.roomId) {
        for (const [idx, dateKey] of nights.entries()) {
          tx.set(schedRefs[idx]!, {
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

      const confirmationCode = generateConfirmationCode(crypto.randomBytes(6));
      const stayToken = generateStayToken();
      const paidCentavos = input.prepaid ? grossTotalCentavos : 0;

      const booking: BookingDoc = {
        id: bookingRef.id,
        confirmationCode,
        propertyId: input.propertyId,
        categoryId: input.categoryId,
        roomId: input.roomId ?? null,
        checkIn: input.checkIn,
        checkOut: input.checkOut,
        nights: nights.length,
        adults: input.adults,
        children: input.children,
        guest: {
          fullName: input.guest.fullName,
          surnameLower: extractSurnameLower(input.guest.fullName),
          email: input.guest.email.toLowerCase(),
          phone: input.guest.phone,
        },
        status: 'confirmed',
        paymentStatus: input.prepaid ? 'paid' : 'unpaid',
        totalCentavos: grossTotalCentavos,
        paidCentavos,
        balanceCentavos: grossTotalCentavos - paidCentavos,
        currency: CURRENCY,
        source: otaChannelToSource(input.channel),
        stayTokenHash: hashStayToken(stayToken),
        guestProfileId: guestId,
        guestNationality: input.guest.nationality ?? 'PH',
        otaChannel: input.channel,
        otaCommissionBps: commissionBps,
        otaExternalRef: input.externalRef,
        createdByUid: staff.uid,
        createdAt: null,
        updatedAt: null,
      };
      tx.set(bookingRef, {
        ...booking,
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });

      const existingGuest = snaps.get(guestRef.path)?.exists
        ? (snaps.get(guestRef.path)!.data() as GuestProfileDoc)
        : null;
      tx.set(
        guestRef,
        {
          id: guestId,
          propertyId: input.propertyId,
          fullName: input.guest.fullName,
          email: input.guest.email.toLowerCase(),
          phone: input.guest.phone,
          nationality: input.guest.nationality ?? existingGuest?.nationality ?? 'PH',
          vipTier: existingGuest?.vipTier ?? 'standard',
          blacklisted: existingGuest?.blacklisted ?? false,
          blacklistReason: existingGuest?.blacklistReason ?? null,
          preferences: existingGuest?.preferences ?? [],
          notes: existingGuest?.notes ?? '',
          stayCount: (existingGuest?.stayCount ?? 0) + 1,
          lifetimeSpendCentavos: assertCentavos(
            (existingGuest?.lifetimeSpendCentavos ?? 0) + grossTotalCentavos,
          ),
          lastStayDate: input.checkIn,
          createdAt: existingGuest?.createdAt ?? FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true },
      );

      writeTransactionEntry(tx, input.propertyId, {
        bookingId: bookingRef.id,
        paymentSessionId: null,
        type: 'stay_charge',
        direction: 'debit',
        amountCentavos: grossTotalCentavos,
        providerRef: `${input.channel}:${input.externalRef}`,
        reason: `OTA ${input.channel} reservation ${input.externalRef} (${commissionBps} bps commission)`,
        actorUid: staff.uid,
        businessDate: property.businessDate,
      });

      writeAuditLog(tx, input.propertyId, {
        actorUid: staff.uid,
        actorRole: staff.role,
        action: 'channel.ota_reservation_ingested',
        targetPath: bookingRef.path,
        metadata: {
          channel: input.channel,
          externalRef: input.externalRef,
          confirmationCode,
          commissionBps,
        },
      });

      const response: IngestOtaReservationResponse = {
        bookingId: bookingRef.id,
        confirmationCode,
        otaChannel: input.channel,
        otaCommissionBps: commissionBps,
        grossTotalCentavos,
        commissionCentavos,
        netRevenueCentavos,
        currency: CURRENCY,
      };
      writeIdempotencyCompleted(tx, idemRef, {
        key: idemKey,
        uid: staff.uid,
        operation: 'ingestOtaReservation',
        requestHash,
        result: response,
      });
      return response;
    });
  },
);

/**
 * Staff-Only Room Visualization Firewall:
 * Public RFC 5545 category-level iCal availability feed.
 * Emits ONLY anonymized VEVENT date ranges ("Reserved - <CategoryName>").
 * ZERO room numbers, ZERO guest names/emails/phones.
 */
export const getCategoryIcalFeed = onRequest({ cors: true }, async (req, res) => {
  if (req.method !== 'GET') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }
  const propertyId =
    typeof req.query.propertyId === 'string' && req.query.propertyId.trim().length > 0
      ? req.query.propertyId.trim()
      : DEFAULT_PROPERTY_ID;
  const categoryId = typeof req.query.categoryId === 'string' ? req.query.categoryId.trim() : '';

  if (
    !categoryId ||
    categoryId.includes('/') ||
    propertyId.includes('/') ||
    categoryId.length > 128
  ) {
    res.status(400).json({ error: 'Valid categoryId is required' });
    return;
  }

  const propRef = db.collection('properties').doc(propertyId);
  const [propSnap, catSnap, bookingsSnap, holdsSnap] = await Promise.all([
    propRef.get(),
    propRef.collection('roomCategories').doc(categoryId).get(),
    propRef.collection('bookings').where('categoryId', '==', categoryId).get(),
    propRef.collection('holds').where('categoryId', '==', categoryId).get(),
  ]);

  if (!propSnap.exists || !catSnap.exists) {
    res.status(404).json({ error: 'Property or room category not found' });
    return;
  }

  const property = propSnap.data() as PropertyDoc;
  const category = catSnap.data() as RoomCategoryDoc;

  const blockedDateRanges: Array<{ id: string; checkIn: string; checkOut: string }> = [];
  for (const doc of bookingsSnap.docs) {
    const bk = doc.data() as BookingDoc;
    if (bk.status === 'confirmed' || bk.status === 'checked_in' || bk.status === 'pending_payment') {
      blockedDateRanges.push({ id: `bk-${bk.id}`, checkIn: bk.checkIn, checkOut: bk.checkOut });
    }
  }
  for (const doc of holdsSnap.docs) {
    const hold = doc.data() as HoldDoc;
    if (hold.status === 'active') {
      blockedDateRanges.push({
        id: `hd-${hold.id}`,
        checkIn: hold.checkIn,
        checkOut: hold.checkOut,
      });
    }
  }

  const ics = buildCategoryIcalFeed({
    propertyName: property.name,
    categoryId: category.id,
    categoryName: category.name,
    blockedDateRanges,
    generatedAtIso: new Date().toISOString(),
  });

  res.set('Content-Type', 'text/calendar; charset=utf-8');
  res.set('Content-Disposition', `inline; filename="${categoryId}.ics"`);
  res.status(200).send(ics);
});

export const upsertPromoCode = onCall(async (request): Promise<UpsertPromoCodeResponse> => {
  const input = parseSchema(UpsertPromoCodeSchema, request.data);
  const staff = requireStaff(request, ['admin', 'owner'], input.propertyId);

  const normalizedCode = input.code.trim().toUpperCase();
  const propRef = db.collection('properties').doc(input.propertyId);
  const promoRef = propRef.collection('promoCodes').doc(normalizedCode);

  return db.runTransaction(async (tx) => {
    const snaps = await txGetAllSorted(tx, [propRef, promoRef]);
    if (!snaps.get(propRef.path)?.exists) {
      throw new HttpsError('not-found', `Property '${input.propertyId}' not found`);
    }
    const existing = snaps.get(promoRef.path)?.exists
      ? (snaps.get(promoRef.path)!.data() as PromoCodeDoc)
      : null;

    const promo: PromoCodeDoc = {
      id: normalizedCode,
      propertyId: input.propertyId,
      code: normalizedCode,
      description: input.description,
      discountKind: input.discountKind,
      discountValue: input.discountValue,
      startDate: input.startDate,
      endDate: input.endDate,
      minNights: input.minNights,
      maxUses: input.maxUses,
      usedCount: existing?.usedCount ?? 0,
      applicableCategoryIds: input.applicableCategoryIds ?? [],
      active: input.active,
      updatedByUid: staff.uid,
      updatedAt: null,
    };

    tx.set(
      promoRef,
      {
        ...promo,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );
    writeAuditLog(tx, input.propertyId, {
      actorUid: staff.uid,
      actorRole: staff.role,
      action: 'promo.code_upserted',
      targetPath: promoRef.path,
      metadata: {
        code: normalizedCode,
        discountKind: input.discountKind,
        discountValue: input.discountValue,
        active: input.active,
      },
    });

    return { promo: { ...promo, updatedAt: null } };
  });
});

export function evaluatePromoDocForStay(
  promo: PromoCodeDoc,
  params: { categoryId: string; checkIn: string; nightsCount: number; subtotalCentavos: number },
): ValidatePublicPromoCodeResponse {
  if (!promo.active) {
    return {
      valid: false,
      code: promo.code,
      discountCentavos: 0,
      finalTotalCentavos: params.subtotalCentavos,
      reason: 'Promo code is inactive',
    };
  }
  if (params.checkIn < promo.startDate || params.checkIn > promo.endDate) {
    return {
      valid: false,
      code: promo.code,
      discountCentavos: 0,
      finalTotalCentavos: params.subtotalCentavos,
      reason: `Promo valid for check-in between ${promo.startDate} and ${promo.endDate}`,
    };
  }
  if (params.nightsCount < promo.minNights) {
    return {
      valid: false,
      code: promo.code,
      discountCentavos: 0,
      finalTotalCentavos: params.subtotalCentavos,
      reason: `Minimum ${promo.minNights} night(s) required`,
    };
  }
  if (promo.usedCount >= promo.maxUses) {
    return {
      valid: false,
      code: promo.code,
      discountCentavos: 0,
      finalTotalCentavos: params.subtotalCentavos,
      reason: 'Promo code usage limit reached',
    };
  }
  if (
    promo.applicableCategoryIds.length > 0 &&
    !promo.applicableCategoryIds.includes(params.categoryId)
  ) {
    return {
      valid: false,
      code: promo.code,
      discountCentavos: 0,
      finalTotalCentavos: params.subtotalCentavos,
      reason: 'Promo code does not apply to this room category',
    };
  }

  const calc =
    promo.discountKind === 'percent_bps'
      ? applyPromoCodeCentavos(params.subtotalCentavos, promo.discountValue)
      : (() => {
          const discountCentavos = Math.min(params.subtotalCentavos, promo.discountValue);
          return {
            discountCentavos,
            discountedTotalCentavos: params.subtotalCentavos - discountCentavos,
          };
        })();

  return {
    valid: true,
    code: promo.code,
    description: promo.description,
    discountCentavos: calc.discountCentavos,
    finalTotalCentavos: calc.discountedTotalCentavos,
  };
}

export const validatePublicPromoCode = onCall(
  async (request): Promise<ValidatePublicPromoCodeResponse> => {
    const input = parseSchema(ValidatePublicPromoCodeSchema, request.data);
    const propertyId = input.propertyId ?? DEFAULT_PROPERTY_ID;
    const normalizedCode = input.code.trim().toUpperCase();
    const nights = computeNightsOrThrow(input.checkIn, input.checkOut);

    const promoSnap = await db
      .collection('properties')
      .doc(propertyId)
      .collection('promoCodes')
      .doc(normalizedCode)
      .get();

    if (!promoSnap.exists) {
      return {
        valid: false,
        code: normalizedCode,
        discountCentavos: 0,
        finalTotalCentavos: input.subtotalCentavos,
        reason: 'Promo code not found',
      };
    }

    const promo = promoSnap.data() as PromoCodeDoc;
    return evaluatePromoDocForStay(promo, {
      categoryId: input.categoryId,
      checkIn: input.checkIn,
      nightsCount: nights.length,
      subtotalCentavos: input.subtotalCentavos,
    });
  },
);
